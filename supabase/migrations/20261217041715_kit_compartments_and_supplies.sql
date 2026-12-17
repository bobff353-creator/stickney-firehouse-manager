-- Pouches belong to a single kit. Keep the original equipment and check IDs.
alter table public.inventory_equipment
  add column kit_pouches jsonb not null default '[]',
  add column kit_pouch_id uuid,
  add column supply_batches jsonb,
  add constraint kit_pouches_array check (jsonb_typeof(kit_pouches)='array' and jsonb_array_length(kit_pouches)<=100),
  add constraint kit_supply_batches check (supply_batches is null or
    (item_type='consumable' and jsonb_typeof(supply_batches)='array' and jsonb_array_length(supply_batches) between 1 and 100));

-- Serialize pouch removal with placements. Never cascade a removal to children.
create function firehouse.check_kit_contents() returns trigger
language plpgsql security invoker set search_path='' as $$
declare batch jsonb; first_date date; label_date date;
begin
  if new.kit_pouches <> '[]'::jsonb and (
    new.item_type not in ('bag','kit','toolbox','container') or
    exists (select from jsonb_array_elements(new.kit_pouches) x
      where nullif(trim(x->>'name'),'') is null or length(x->>'name')>80 or (x->>'id')::uuid is null) or
    (select count(distinct lower(trim(x->>'name'))) from jsonb_array_elements(new.kit_pouches) x) <> jsonb_array_length(new.kit_pouches) or
    (select count(distinct (x->>'id')::uuid) from jsonb_array_elements(new.kit_pouches) x) <> jsonb_array_length(new.kit_pouches)
  ) then raise exception 'Invalid kit compartments'; end if;
  if tg_op='UPDATE' and (old.kit_pouches<>new.kit_pouches or new.retired_at is not null or old.item_type<>new.item_type) and exists (
    select from public.inventory_equipment c where c.department_id=new.department_id and c.parent_equipment_id=new.id
    and c.retired_at is null and c.kit_pouch_id is not null and (new.retired_at is not null or not exists (
      select from jsonb_array_elements(new.kit_pouches) p where (p->>'id')::uuid=c.kit_pouch_id
    ))
  ) then raise exception 'Move the contents before removing this compartment'; end if;
  if new.parent_equipment_id is null then new.kit_pouch_id:=null;
  elsif new.retired_at is null and (new.kit_pouch_id is not null or new.supply_batches is not null) and
    (tg_op='INSERT' or new.parent_equipment_id is distinct from old.parent_equipment_id or new.kit_pouch_id is distinct from old.kit_pouch_id or new.supply_batches is distinct from old.supply_batches) then
    perform 1 from public.inventory_equipment e where e.department_id=new.department_id and e.id=new.parent_equipment_id
      and e.retired_at is null and e.apparatus_id=new.apparatus_id and e.compartment_id=new.compartment_id
      and e.item_type in ('kit','bag','toolbox','container')
      and (new.kit_pouch_id is null or exists(select from jsonb_array_elements(e.kit_pouches) p where (p->>'id')::uuid=new.kit_pouch_id))
      for share;
    if not found then raise exception 'Refresh the saved kit compartment'; end if;
  end if;
  if new.supply_batches is not null then
    for batch in select value from jsonb_array_elements(new.supply_batches) loop
      if jsonb_typeof(batch->'quantity') is distinct from 'number' or (batch->>'quantity') !~ '^[0-9]{1,7}$'
        or jsonb_typeof(batch->'date') is distinct from 'string' or (batch->>'date') !~ '^([0-9]{4}-[0-9]{2}-[0-9]{2})?$'
        then raise exception 'Invalid supply batch'; end if;
      label_date:=nullif(batch->>'date','')::date;
      if (batch->>'quantity')::int>0 then first_date:=least(first_date,label_date); end if;
    end loop;
    new.expiration_date:=first_date;
  end if;
  return new;
end $$;
revoke all on function firehouse.check_kit_contents() from public,anon,authenticated;
create trigger validate_kit_placement before insert or update of kit_pouches,kit_pouch_id,supply_batches,parent_equipment_id,item_type,retired_at,expiration_date
 on public.inventory_equipment for each row execute function firehouse.check_kit_contents();

-- Current in-app work only. Dates roll forward without an edit or a delivery job.
create function firehouse.kit_expirations(p_department uuid,p_employee text,p_manage boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  with local_day as (select (now() at time zone 'America/Chicago')::date as today),
  recipients as (
    select distinct m.employee_id from firehouse.crew_groups g join firehouse.crew_group_members m
    on m.department_id=g.department_id and m.group_id=g.id
    where g.department_id=p_department and g.active and 'ems'=any(g.topics) and firehouse.crew_current_employee(m.employee_id)
  ), due as (
    select e.id,e.name,a.name as rig,c.label as location,k.name as kit,p->>'name' as pouch,
      (b->>'date')::date as expires, (b->>'date')::date-today as days, (b->>'quantity')::int as quantity
    from public.inventory_equipment e
    join public.inventory_equipment k on k.department_id=e.department_id and k.id=e.parent_equipment_id and k.retired_at is null
    left join public.inventory_apparatus_profiles a on a.department_id=e.department_id and a.id=e.apparatus_id
    left join public.inventory_compartments c on c.department_id=e.department_id and c.id=e.compartment_id
    left join lateral jsonb_array_elements(k.kit_pouches) p on p->>'id'=e.kit_pouch_id::text
    cross join lateral jsonb_array_elements(coalesce(e.supply_batches,jsonb_build_array(jsonb_build_object('date',e.expiration_date)))) b
    cross join local_day
    where e.department_id=p_department and e.retired_at is null and e.expiration_date<=today+30
      and nullif(b->>'date','')::date<=today+30 and (e.supply_batches is null or (b->>'quantity')::int>0)
  )
  select case when p_manage or exists(select from recipients where employee_id=p_employee) then
    jsonb_build_object('staffed',exists(select from recipients),
      'datedItems',(select count(*) from public.inventory_equipment e
        join public.inventory_equipment k on k.id=e.parent_equipment_id and k.department_id=e.department_id and k.retired_at is null
        where e.department_id=p_department and e.retired_at is null and e.expiration_date is not null),
      'items',coalesce((select jsonb_agg(to_jsonb(d) order by expires,rig,kit,name) from due d),'[]'::jsonb))
    end
$$;
revoke all on function firehouse.kit_expirations(uuid,text,boolean) from public,anon,authenticated;
