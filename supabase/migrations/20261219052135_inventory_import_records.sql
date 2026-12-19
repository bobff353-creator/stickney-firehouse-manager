-- One transaction. Preview reads only. Confirm re-resolves names and compares every row before inserting.
create function public.inventory_import_records(p_department uuid, p_kind text, p_rows jsonb, p_expected jsonb default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  actor text := coalesce(auth.jwt()->>'email',auth.uid()::text);
  line int := 1;
  r jsonb;
  entry jsonb;
  plan jsonb := '[]'::jsonb;
  seen text[] := '{}';
  identifiers text[];
  matches uuid[];
  rig uuid;
  place uuid;
  parent uuid;
  asset uuid;
  title text;
  reason text;
  state text;
  added int := 0;
  maintenance boolean := p_kind='maintenance';
  medication boolean := p_kind='medication';
begin
  if auth.uid() is null or private.inventory_can_admin(p_department) is not true
    or private.portal_has_permission('inventory.setup.manage') is not true
    or (maintenance and (private.inventory_can_write(p_department) is not true or private.portal_has_permission('inventory.repairs.manage') is not true))
  then raise exception 'Import permission required' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('equipment','medication','air','maintenance')
    or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 250
  then raise exception 'Invalid file'; end if;
  if p_expected is not null then perform pg_advisory_xact_lock(hashtextextended(p_department::text,731)); end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    line:=line+1; rig:=null; place:=null; parent:=null; asset:=null; reason:=''; state:='ready';
    title:=case when maintenance then r->>'summary' else r->>'name' end;
    if nullif(btrim(title),'') is null or length(title)>180 then raise exception 'Invalid name'; end if;
    select array_agg(a.id) into matches from public.inventory_apparatus_profiles a
      where a.department_id=p_department and lower(trim(a.name))=lower(r->>'rig');
    if cardinality(matches) is distinct from 1 then reason:='Use one exact saved rig name.';
    else rig:=matches[1]; end if;

    if rig is not null and not maintenance then
      select array_agg(c.id) into matches from public.inventory_compartments c
        where c.department_id=p_department and c.apparatus_id=rig and lower(trim(c.label))=lower(r->>'compartment');
      if cardinality(matches) is distinct from 1 then reason:='Check the compartment name on this rig.';
      else place:=matches[1]; end if;
      if place is not null and r ? 'container' then
        select array_agg(e.id) into matches from public.inventory_equipment e
          where e.department_id=p_department and e.apparatus_id=rig and e.compartment_id=place
          and e.retired_at is null and e.parent_equipment_id is null and e.item_type in ('kit','container','bag','toolbox')
          and lower(trim(e.name))=lower(r->>'container');
        if cardinality(matches) is distinct from 1 then reason:='Use a saved container in this compartment.';
        else parent:=matches[1]; end if;
      end if;
    end if;

    if maintenance then
      if nullif(trim(r->>'work_performed'),'') is null or r->>'repair_date' is null
        or (r->>'repair_date')::date > (now() at time zone 'America/Chicago')::date then reason:='Enter completed work and a repair date through today.';
      elsif rig is not null and (r ? 'asset_id' or r ? 'barcode') then
        select array_agg(e.id) into matches from public.inventory_equipment e
          where e.department_id=p_department and e.apparatus_id=rig and
          (lower(e.asset_number)=lower(r->>'asset_id') or lower(e.barcode)=lower(r->>'barcode'));
        if cardinality(matches) is distinct from 1 then reason:='Match one asset on this rig by barcode or asset ID.';
        else asset:=matches[1]; end if;
      end if;
      identifiers:=array[jsonb_build_array(rig,r->>'repair_date',lower(title),asset)::text];
      if r ? 'invoice' then identifiers:=array_append(identifiers,jsonb_build_array(rig,lower(r->>'invoice'))::text); end if;
      if reason='' and exists(select from public.inventory_work_orders w where w.department_id=p_department and w.apparatus_id=rig
        and ((w.repair_date=(r->>'repair_date')::date and lower(trim(w.summary))=lower(title) and w.equipment_id is not distinct from asset)
          or lower(trim(w.invoice_number))=lower(r->>'invoice'))) then state:='skip';reason:='Matching repair or invoice already saved.'; end if;
    else
      if p_kind='air' then
        if nullif(trim(r->>'asset_id'),'') is null or coalesce(r->>'kind','') not in ('pack','bottle') or
          exists(select from public.inventory_apparatus_profiles a where a.id=rig and a.department_id=p_department
            and (a.name='1211' or lower(a.name) like '%utv%' or lower(a.asset_type)='utv'))
        then reason:='Use a pack or bottle ID on an air-check rig.'; end if;
        identifiers:=array['asset:'||lower(r->>'asset_id')];
      else
        if coalesce((r->>'quantity_needed')::integer,0) not between 1 and (case when medication then 100 else 9999999 end)
          or (r ? 'quantity_on_hand' and (not medication or parent is null))
          or coalesce(r->>'checklist','inventory') not in ('daily','weekly','inventory')
          or (parent is not null and coalesce(r->>'item_kind','individual')<>'individual')
        then reason:=coalesce(nullif(reason,''),'Review the item kind, checklist, container and quantity.'); end if;
        identifiers:=array[jsonb_build_array(rig,place,parent,lower(title))::text];
      end if;
      if r ? 'barcode' then identifiers:=array_append(identifiers,'barcode:'||lower(r->>'barcode')); end if;
      if r ? 'serial_number' then identifiers:=array_append(identifiers,'serial:'||lower(r->>'serial_number')); end if;
      if reason='' and exists(select from public.inventory_equipment e where e.department_id=p_department and
        (lower(trim(e.barcode))=lower(r->>'barcode') or lower(trim(e.serial_number))=lower(r->>'serial_number')
         or lower(trim(e.asset_number))=lower(r->>'asset_id')
         or (p_kind<>'air' and e.apparatus_id=rig and e.compartment_id=place and e.parent_equipment_id is not distinct from parent and lower(trim(e.name))=lower(title))))
      then state:='skip'; reason:='Matching item or identifier already saved.'; end if;
    end if;
    if state='ready' and reason<>'' then state:='error';
    elsif state='ready' and identifiers && seen then state:='error';reason:='Repeated item or ID in this file. Keep one row.'; end if;
    seen:=seen||identifiers;
    plan:=plan||jsonb_build_array(jsonb_build_object('line',line,'status',state,'reason',reason,'name',title,
      'rig',r->>'rig','location',concat_ws(' / ',r->>'compartment',r->>'container'),'rigId',rig,'placeId',place,'parentId',parent,'assetId',asset,'kind',p_kind,'fields',r));
  end loop;
  if p_expected is null then return jsonb_build_object('rows',plan); end if;
  if plan is distinct from p_expected or plan @> '[{"status":"error"}]'::jsonb then
    raise exception 'Preview changed. Review the file again.' using errcode='PT409';
  end if;
  for entry in select value from jsonb_array_elements(plan) loop
    if entry->>'status'<>'ready' then continue; end if;
    r:=entry->'fields'; rig:=(entry->>'rigId')::uuid; place:=(entry->>'placeId')::uuid;
    parent:=(entry->>'parentId')::uuid; asset:=(entry->>'assetId')::uuid;
    if maintenance then
      insert into public.inventory_work_orders(department_id,apparatus_id,equipment_id,status,priority,summary,
        opened_by,opened_at,closed_by,closed_at,repair_date,resolution_notes,service_type,repair_cost,vendor,invoice_number,
        performed_by,labor_hours,odometer,parts_used,next_service_due_date,next_service_due_mileage)
      values(p_department,rig,asset,'closed','routine',r->>'summary',actor,(r->>'repair_date')::date::timestamp at time zone 'America/Chicago',
        actor,(r->>'repair_date')::date::timestamp at time zone 'America/Chicago',(r->>'repair_date')::date,r->>'work_performed',
        coalesce(r->>'service_type','repair'),(r->>'cost')::numeric,r->>'vendor',r->>'invoice',r->>'technician',
        (r->>'labor_hours')::numeric,(r->>'mileage')::integer,r->>'parts',(r->>'next_service_date')::date,(r->>'next_service_mileage')::integer);
    elsif p_kind='air' then
      perform public.inventory_save_air_asset(p_department,gen_random_uuid(),null,jsonb_build_object(
        'name',r->>'name','compartment_id',place,'scba_asset_kind',r->>'kind','asset_number',r->>'asset_id','sku',r->>'sku',
        'manufacturer',r->>'manufacturer','model',r->>'model','serial_number',r->>'serial_number','barcode',r->>'barcode',
        'purchase_date',r->>'purchase_date','in_service_date',r->>'in_service_date','expiration_date',r->>'expiration_date',
        'hydro_test_date',r->>'hydro_test_date','hydro_due_date',r->>'hydro_due_date','scba_notes',r->>'notes'));
    else
      insert into public.inventory_equipment(department_id,apparatus_id,compartment_id,parent_equipment_id,name,
        quantity_required,equipment_category,equipment_group,item_type,check_types,response_type,manufacturer,model,
        model_year,serial_number,barcode,purchase_date,in_service_date,expiration_date,service_notes,supply_batches)
      values(p_department,rig,place,parent,r->>'name',(r->>'quantity_needed')::integer,'equipment',
        case when medication then 'medical' else r->>'group' end,
        case when r ? 'quantity_on_hand' then 'consumable' when r->>'item_kind'='case' then 'container' else coalesce(r->>'item_kind','individual') end,
        array[case when medication then 'drug' else coalesce(r->>'checklist','inventory') end],
        case when medication then 'medication' else 'pass_fail' end,r->>'manufacturer',r->>'model',(r->>'model_year')::int,
        r->>'serial_number',r->>'barcode',(r->>'purchase_date')::date,(r->>'in_service_date')::date,(r->>'expiration_date')::date,
        r->>'notes',case when r ? 'quantity_on_hand' then jsonb_build_array(jsonb_build_object('quantity',(r->>'quantity_on_hand')::int,
          'date',coalesce(r->>'expiration_date',''))) end);
    end if;
    added:=added+1;
  end loop;
  return jsonb_build_object('added',added);
end $$;
revoke all on function public.inventory_import_records(uuid,text,jsonb,jsonb) from public,anon;
grant execute on function public.inventory_import_records(uuid,text,jsonb,jsonb) to authenticated;
