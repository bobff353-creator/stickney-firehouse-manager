-- No backfill. Preserve existing apparatus keys, service status, files and submitted results.
alter table public.inventory_apparatus_profiles add column rig_references jsonb, add column service_plans jsonb;
alter table public.inventory_equipment add column model_year smallint check (model_year between 1900 and 2100);
alter table public.inventory_work_orders add column crew_log jsonb, add column verification text
 check (verification in ('pending','verified','returned'));

create function public.inventory_queue_verification() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.status::text in ('closed','completed') and old.status::text not in ('closed','completed')
    and coalesce(new.service_type,'repair')='repair' then new.verification:='pending';
 elsif new.status::text not in ('closed','completed') then new.verification:=null; end if;
 return new;
end;$$;
revoke all on function public.inventory_queue_verification() from public,anon;
create trigger inventory_verify_return before update of status on public.inventory_work_orders
for each row execute function public.inventory_queue_verification();

-- A reassignment, copy or swap is one transaction. Changes require the same
-- equipment versions and compartment memberships that the administrator reviewed.
create function public.inventory_rig_action(p_department uuid,p_request uuid,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 op text:=p_input->>'op'; actor uuid:=auth.uid(); who text:=coalesce(auth.jwt()->>'email',actor::text);
 src uuid:=(p_input->>'rig')::uuid; dest uuid:=(p_input->>'to')::uuid;
 v public.inventory_apparatus_profiles%rowtype; w public.inventory_work_orders%rowtype;
 rec public.inventory_operation_receipts%rowtype;
 a public.inventory_equipment%rowtype; b public.inventory_equipment%rowtype;
 note text:=btrim(coalesce(p_input->>'note','')); meta jsonb:=p_input->'refs';
 moves jsonb:=p_input->'moves'; ids jsonb; bays jsonb; n integer; reply jsonb;
begin
 if actor is null or private.portal_server_request() is not true or private.inventory_can_write(p_department) is not true
    or private.portal_has_permission(case when op in ('verify','return','observe') then 'inventory.check' when op='plans' then 'inventory.repairs.manage' else 'inventory.setup.manage' end) is not true
    then raise exception 'Department permission required.' using errcode='42501'; end if;
 if p_request is null or src is null then raise exception 'Choose an apparatus.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_department::text||'rig-workspace',0));
 select * into rec from public.inventory_operation_receipts where department_id=p_department and request_id=p_request;
 if found then
  if rec.actor_id<>actor or rec.input is distinct from p_input or rec.action<>'rig_workspace' then raise exception 'Save reference already used.'; end if;
  return rec.result;
 end if;
 select * into v from public.inventory_apparatus_profiles where department_id=p_department and id=src for update;
 if not found then raise exception 'Unknown apparatus.'; end if;
 reply:=jsonb_build_object('saved',true,'request',p_request);
 if op='references' then
   if coalesce(v.rig_references,'{}') is distinct from p_input->'base' then raise exception 'Identifiers changed. Reload before saving.'; end if;
   if jsonb_typeof(meta) is distinct from 'object' or length(meta::text)>4000 or exists(
     select 1 from jsonb_each(meta) where jsonb_typeof(value)<>'string' or length(value::text)>162 or
     key not in ('fleet','unit','department','api','neris','nerisType','cad','dispatch','nfirs','nfirsType','nfirsUse','samsara','associated'))
   then raise exception 'Invalid reference fields.'; end if;
   update public.inventory_apparatus_profiles set rig_references=meta,updated_at=now() where id=src and department_id=p_department;
   if not found then raise exception 'Unable to update this apparatus.';end if;
 elsif op='year' then
   update public.inventory_equipment set model_year=(p_input->>'year')::smallint,updated_at=now()
    where department_id=p_department and apparatus_id=src and id=(p_input->>'equipment')::uuid
     and retired_at is null and updated_at=(p_input->>'version')::timestamptz;
   if not found then raise exception 'Equipment changed. Reload before saving.';end if;
 elsif op='plans' then
   if coalesce(v.service_plans,'[]') is distinct from p_input->'base' then raise exception 'Service schedule changed. Reload and review.';end if;
   if jsonb_typeof(p_input->'plans') is distinct from 'array' or jsonb_array_length(p_input->'plans')>100 then raise exception 'Review the vehicle schedules.';end if;
   update public.inventory_apparatus_profiles set service_plans=p_input->'plans',updated_at=now() where department_id=p_department and id=src;
   if not found then raise exception 'Vehicle schedule permission required.';end if;
 elsif op in ('verify','return','observe') then
   select * into w from public.inventory_work_orders where department_id=p_department and apparatus_id=src and id=(p_input->>'order')::uuid for update;
   if not found or (op<>'observe' and (w.verification is distinct from 'pending' or w.status::text not in ('completed','closed')))
      or (op='observe' and w.status::text in ('completed','closed','cancelled')) then raise exception 'Order changed. Refresh and review.'; end if;
   if (op<>'verify' and length(note)=0) or length(note)>1000 then raise exception 'Enter a note of up to 1000 characters.'; end if;
   if op='return' then
    reply:=reply||public.inventory_report_problem(p_department,gen_random_uuid(),src,w.equipment_id,w.stock_item_id,'high',left('Follow-up to '||w.id::text||' · '||note,1000));
   end if;
   update public.inventory_work_orders set verification=case when op='verify' then 'verified' when op='return' then 'returned' else verification end,
    crew_log=coalesce(crew_log,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('by',who,'at',now(),'action',op,'note',note,'followUp',reply->>'workOrderId'))
   where department_id=p_department and id=w.id;
 elsif op in ('copy','move','transfer','swap') then
   if dest is null or (op in ('copy','transfer') and dest=src) then raise exception 'Choose a destination.'; end if;
   perform 1 from public.inventory_apparatus_profiles where id=dest and department_id=p_department for update;
   if not found then raise exception 'Invalid destination.'; end if;
   if exists(select 1 from public.inventory_checks where department_id=p_department and apparatus_id in(src,dest) and status='in_progress') then raise exception 'Finish active checks on both rigs first.'; end if;
   perform 1 from public.inventory_equipment where department_id=p_department and apparatus_id in(src,dest) and retired_at is null order by id for update;
   if jsonb_typeof(moves) is distinct from 'object' then raise exception 'Review the inventory.'; end if;
   select count(*) into n from jsonb_object_keys(moves);
   if n=0 and op<>'copy' or n<>(select count(*) from public.inventory_equipment e where e.department_id=p_department and e.retired_at is null and e.id::text in (select jsonb_object_keys(moves))
     and (op='copy' or e.equipment_category<>'vehicle') and (e.apparatus_id=src or (op='swap' and e.apparatus_id=dest))
     and e.updated_at=(moves->e.id::text->>'version')::timestamptz and e.compartment_id=(moves->e.id::text->>'from')::uuid)
   then raise exception 'Inventory changed. Refresh and review.'; end if;
   if op in ('transfer','copy') and n<>(select count(*) from public.inventory_equipment where department_id=p_department and apparatus_id=src and retired_at is null and (op='copy' or equipment_category<>'vehicle'))
    then raise exception 'Review all active items first.'; end if;
   if op='copy' then
     if exists(select 1 from public.inventory_compartments where department_id=p_department and apparatus_id=dest)
        or exists(select 1 from public.inventory_equipment where department_id=p_department and apparatus_id=dest)
        or exists(select 1 from public.inventory_inspection_schedules where department_id=p_department and apparatus_id=dest)
        or exists(select 1 from public.inventory_scba_templates where department_id=p_department and apparatus_id=dest)
       then raise exception 'Copy only to an empty apparatus with no schedules.'; end if;
     select jsonb_object_agg(id::text,gen_random_uuid()) into bays from public.inventory_compartments where department_id=p_department and apparatus_id=src;
     if bays is null then raise exception 'No compartments to copy.'; end if;
     insert into public.inventory_compartments(id,department_id,apparatus_id,label,side,sort_order)
       select (bays->>id::text)::uuid,p_department,dest,label,side,sort_order from public.inventory_compartments where department_id=p_department and apparatus_id=src;
     select jsonb_object_agg(id::text,gen_random_uuid()) into ids from public.inventory_equipment where department_id=p_department and apparatus_id=src and retired_at is null;
     insert into public.inventory_equipment(id,department_id,apparatus_id,compartment_id,name,quantity_required,equipment_category,check_types,item_order,item_type,parent_equipment_id,response_type,check_fields,service_status,meter_template,meter_template_version,weekly_recurrence)
      select (ids->>id::text)::uuid,p_department,dest,(bays->>compartment_id::text)::uuid,name,quantity_required,equipment_category,check_types,item_order,item_type,(ids->>parent_equipment_id::text)::uuid,response_type,check_fields,'out_of_service',meter_template,meter_template_version,weekly_recurrence
      from public.inventory_equipment where department_id=p_department and apparatus_id=src and retired_at is null;
     insert into public.inventory_inspection_schedules(department_id,apparatus_id,check_type,day_of_week,start_time,end_time,active,feeds_daily_duties,feeds_operations_board,require_officer_signoff,created_by,updated_by)
      select p_department,dest,check_type,day_of_week,start_time,end_time,false,feeds_daily_duties,feeds_operations_board,require_officer_signoff,who,who from public.inventory_inspection_schedules where department_id=p_department and apparatus_id=src;
     insert into public.inventory_scba_templates(department_id,apparatus_id,pack_positions,include_rit,spare_bottle_count,spare_bottle_labels,active,updated_by)
      select p_department,dest,pack_positions,include_rit,spare_bottle_count,spare_bottle_labels,false,who from public.inventory_scba_templates where department_id=p_department and apparatus_id=src;
   else
     if op='swap' then
      select * into a from public.inventory_equipment where department_id=p_department and apparatus_id=src and id=(p_input->>'first')::uuid and retired_at is null;
      select * into b from public.inventory_equipment where department_id=p_department and apparatus_id=dest and id=(p_input->>'second')::uuid and retired_at is null;
      if n<>2 or a.id is null or b.id is null or a.id=b.id or not (moves?a.id::text and moves?b.id::text)
       or a.parent_equipment_id is not null or b.parent_equipment_id is not null or a.quantity_required<>1 or b.quantity_required<>1
       or a.equipment_category is distinct from b.equipment_category or a.scba_asset_kind is distinct from b.scba_asset_kind
       or a.response_type<>b.response_type or a.item_type<>'individual' or b.item_type<>'individual'
       or (moves->a.id::text->>'bay')::uuid is distinct from b.compartment_id or (moves->b.id::text->>'bay')::uuid is distinct from a.compartment_id
       then raise exception 'Choose compatible individual items to swap.'; end if;
     end if;
     if exists(select 1 from public.inventory_equipment e where e.department_id=p_department and e.retired_at is null and e.parent_equipment_id is not null and
       ((moves?e.id::text) is distinct from (moves?e.parent_equipment_id::text) or (moves?e.id::text and moves->e.id::text->>'bay' is distinct from moves->e.parent_equipment_id::text->>'bay')))
       then raise exception 'Keep containers with all their contents.'; end if;
     if exists(select 1 from public.inventory_equipment e where e.department_id=p_department and moves?e.id::text and not exists(
       select 1 from public.inventory_compartments c where c.department_id=p_department and c.id=(moves->e.id::text->>'bay')::uuid and c.apparatus_id=case when op='swap' and e.id=b.id then src else dest end))
       then raise exception 'Choose a matching compartment on the destination.'; end if;
     if exists(select 1 from public.inventory_location_change_requests where department_id=p_department and status='pending' and moves?equipment_id::text)
       then raise exception 'Review pending location requests first.'; end if;
     if op='swap' then update public.inventory_equipment set scba_check_slot=null where department_id=p_department and id in(a.id,b.id);end if;
     insert into public.inventory_location_change_requests(department_id,equipment_id,from_apparatus_id,from_compartment_id,proposed_apparatus_id,proposed_compartment_id,status,request_notes,requested_by,requested_by_email)
      select p_department,e.id,e.apparatus_id,e.compartment_id,case when op='swap' and e.id=b.id then src else dest end,(moves->e.id::text->>'bay')::uuid,'pending','Apparatus setup · '||op,actor,who
      from public.inventory_equipment e where e.department_id=p_department and moves?e.id::text;
     update public.inventory_location_change_requests set status='approved',reviewed_by=actor,reviewed_by_email=who,reviewed_at=now(),review_notes='Administrator confirmed locations'
      where department_id=p_department and status='pending' and requested_by=actor and moves?equipment_id::text and requested_at=now();
     get diagnostics n=row_count;
     if n<>(select count(*) from jsonb_object_keys(moves)) then raise exception 'Unable to approve the assignment changes.';end if;
     if exists(select 1 from public.inventory_equipment e where e.department_id=p_department and moves?e.id::text and e.compartment_id is distinct from (moves->e.id::text->>'bay')::uuid)
       then raise exception 'Unable to confirm every location.'; end if;
     -- The existing approval trigger applies the move and records the audit trail.
     update public.inventory_equipment e set updated_at=now(),
      scba_check_slot=case when op='swap' then case when e.id=a.id then b.scba_check_slot else a.scba_check_slot end else e.scba_check_slot end
      where e.department_id=p_department and moves?e.id::text;
   end if;
 else raise exception 'Unknown apparatus operation.'; end if;
 insert into public.inventory_operation_receipts(department_id,request_id,actor_id,action,input,result)
 values(p_department,p_request,actor,'rig_workspace',p_input,reply);
 return reply;
end;$$;
revoke all on function public.inventory_rig_action(uuid,uuid,jsonb) from public,anon;
grant execute on function public.inventory_rig_action(uuid,uuid,jsonb) to authenticated;

-- Lock in the same order as the existing authoritative item writer.
create function public.inventory_record_reviewed_item(
 p_department_id uuid,p_check_item_id uuid,p_result text,p_notes text,p_numeric_reading numeric,
 p_evidence_photo_id uuid,p_categories text[],p_assigned_ids text[],p_assigned_names text[],p_seen timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare inspection uuid; actual timestamptz;
begin
 if auth.uid() is null or private.portal_server_request() is not true
    or private.inventory_can_write(p_department_id) is not true or private.portal_has_permission('inventory.check') is not true
    then raise exception 'Check permission required.' using errcode='42501'; end if;
 select check_id into inspection from public.inventory_check_items where id=p_check_item_id and department_id=p_department_id;
 perform 1 from public.inventory_checks where department_id=p_department_id and id=inspection and status='in_progress' for update;
 if not found then raise exception 'Check closed. Refresh before continuing.';end if;
 select checked_at into actual from public.inventory_check_items where department_id=p_department_id and check_id=inspection and id=p_check_item_id for update;
 if not found or actual is distinct from p_seen then raise exception 'Crew result changed. Refresh and review the saved result.' using errcode='40001';end if;
 return public.inventory_record_item_atomic(p_department_id,p_check_item_id,p_result,p_notes,p_numeric_reading,p_evidence_photo_id,p_categories,p_assigned_ids,p_assigned_names);
end;$$;
revoke all on function public.inventory_record_reviewed_item(uuid,uuid,text,text,numeric,uuid,text[],text[],text[],timestamptz) from public,anon;
grant execute on function public.inventory_record_reviewed_item(uuid,uuid,text,text,numeric,uuid,text[],text[],text[],timestamptz) to authenticated;
