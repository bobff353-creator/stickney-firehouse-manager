-- Group the nine tools identified by Form 251 without adding a checklist item.
do $migration$
declare
  stickney constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  engine constant uuid := '221ef2ce-2a51-4450-bc2a-62d6b6ecefe6';
  compartment constant uuid := 'fadf648c-0f4f-4a35-acca-c118d7383edd';
  bag_id uuid;
  child_ids uuid[];
begin
  -- Fresh installations do not have these production record IDs.
  perform 1 from public.inventory_apparatus_profiles
    where department_id = stickney and id = engine and name = '1203' for update;
  if not found then return; end if;

  perform 1 from public.inventory_compartments
    where department_id = stickney and apparatus_id = engine
      and id = compartment and label = 'Compartment 1 (Bottom)' for update;
  if not found then raise exception 'Expected Engine 1203 compartment is missing'; end if;

  select array_agg(id) into child_ids from (
    select id from public.inventory_equipment
      where department_id = stickney and apparatus_id = engine
        and compartment_id = compartment and retired_at is null
        and source_key in ('frontline-251-174', 'frontline-251-175', 'frontline-251-176',
          'frontline-251-177', 'frontline-251-178', 'frontline-251-179',
          'frontline-251-180', 'frontline-251-181', 'frontline-251-182')
        and name ilike 'Hydrant bag - %'
      for update
  ) as children;
  if coalesce(cardinality(child_ids), 0) <> 9 then
    raise exception 'Expected nine active Hydrant bag tools in Engine 1203';
  end if;

  begin
    select id into strict bag_id from public.inventory_equipment
      where department_id = stickney and apparatus_id = engine and compartment_id = compartment
        and retired_at is null and lower(btrim(name)) = 'hydrant bag' for update;
  exception when no_data_found then
    insert into public.inventory_equipment
      (department_id, apparatus_id, compartment_id, name, item_type, check_types)
    values (stickney, engine, compartment, 'Hydrant bag', 'bag', array[]::text[])
    returning id into bag_id;
  end;
  if exists (select 1 from public.inventory_equipment where id = bag_id
    and (item_type <> 'bag' or parent_equipment_id is not null)) then
    raise exception 'Existing Hydrant bag has unexpected grouping';
  end if;

  if exists (select 1 from public.inventory_equipment where id = any(child_ids)
    and parent_equipment_id is not null and parent_equipment_id is distinct from bag_id) then
    raise exception 'A Hydrant bag tool already has a different container';
  end if;

  update public.inventory_equipment set parent_equipment_id = bag_id
    where department_id = stickney and apparatus_id = engine and compartment_id = compartment
      and id = any(child_ids) and parent_equipment_id is null;
end;
$migration$;
