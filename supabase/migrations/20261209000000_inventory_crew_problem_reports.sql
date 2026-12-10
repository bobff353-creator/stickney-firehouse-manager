-- Crew reports enter the existing work-order queue without changing asset status or sending alerts.
alter table public.inventory_work_orders
  add column if not exists stock_item_id uuid references public.inventory_stock_items(id) on delete restrict;

create function public.inventory_report_problem(
  p_department_id uuid, p_request_id uuid, p_apparatus_id uuid,
  p_equipment_id uuid, p_stock_item_id uuid, p_priority text, p_notes text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  saved public.inventory_operation_receipts%rowtype;
  subject text;
  order_id uuid := gen_random_uuid();
  actor uuid := auth.uid();
  notes text := btrim(coalesce(p_notes,''));
  payload jsonb;
  result jsonb;
begin
  if actor is null or private.portal_server_request() is not true
     or private.inventory_can_write(p_department_id) is not true
     or private.portal_has_permission('inventory.check') is not true then
    raise exception 'Inventory check permission required.' using errcode='42501';
  end if;
  if p_request_id is null or p_apparatus_id is null or p_priority is null
     or p_priority not in ('routine','medium','high','critical')
     or length(notes) not between 1 and 1000
     or (p_equipment_id is not null and p_stock_item_id is not null) then
    raise exception 'Choose a rig, one item if applicable, a priority, and problem details.' using errcode='22023';
  end if;

  payload := jsonb_build_object('apparatusId',p_apparatus_id,'equipmentId',p_equipment_id,
    'stockItemId',p_stock_item_id,'priority',p_priority,'notes',notes);
  perform pg_advisory_xact_lock(hashtextextended(p_department_id::text || p_request_id::text,0));
  select * into saved from public.inventory_operation_receipts
  where department_id=p_department_id and request_id=p_request_id;
  if found then
    if saved.actor_id <> actor or saved.action <> 'report_problem' or saved.input <> payload then
      raise exception 'This save reference belongs to different report details.' using errcode='40001';
    end if;
    return saved.result || jsonb_build_object('replayed',true);
  end if;

  select name into subject from public.inventory_apparatus_profiles
  where department_id=p_department_id and id=p_apparatus_id;
  if not found then raise exception 'Choose a saved department rig.' using errcode='P0002'; end if;

  if p_equipment_id is not null then
    select name into subject from public.inventory_equipment
    where department_id=p_department_id and apparatus_id=p_apparatus_id
      and id=p_equipment_id and retired_at is null for update;
    if not found then raise exception 'Choose active equipment on this rig.' using errcode='P0002'; end if;
  elsif p_stock_item_id is not null then
    select name into subject from public.inventory_stock_items
    where department_id=p_department_id and id=p_stock_item_id;
    if not found then raise exception 'Choose a saved department supply.' using errcode='P0002'; end if;
  end if;

  insert into public.inventory_work_orders
    (id,department_id,apparatus_id,equipment_id,stock_item_id,status,priority,summary,details,opened_by,service_type)
  values (order_id,p_department_id,p_apparatus_id,p_equipment_id,p_stock_item_id,'new',p_priority,
    left(subject || ' · Crew report',240),notes,coalesce(auth.jwt()->>'email',actor::text),'repair');
  result := jsonb_build_object('requestId',p_request_id,'workOrderId',order_id);
  insert into public.inventory_operation_receipts(department_id,request_id,actor_id,action,input,result)
  values (p_department_id,p_request_id,actor,'report_problem',payload,result);
  return result;
end;
$$;
revoke all on function public.inventory_report_problem(uuid,uuid,uuid,uuid,uuid,text,text) from public,anon;
grant execute on function public.inventory_report_problem(uuid,uuid,uuid,uuid,uuid,text,text) to authenticated;
