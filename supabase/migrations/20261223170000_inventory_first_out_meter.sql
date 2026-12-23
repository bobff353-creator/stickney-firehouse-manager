-- Use existing cab assets and the department's existing Form 458.
-- The weekly start RPC filters by role before saving the inspection snapshot.
do $$
declare
  dept constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  engine_a constant uuid := '73f50dda-16c8-469b-869c-70079b3ea35b';
  engine_b constant uuid := '141b52d1-4596-4cbc-a0a2-9d8df49769a1';
  truck constant uuid := 'a7a753cb-6783-40b3-8666-84bc6665ffaa';
  source_template text;
  matched integer := 0;
  asset record;
begin
  perform pg_advisory_xact_lock(hashtextextended('engine-weekly:' || dept::text, 0));
  if not exists (select 1 from public.inventory_engine_weekly_roles
    where department_id = dept and first_out in ('1201','1203')) then
    raise exception 'Check first-out configuration before enabling the weekly meter';
  end if;
  for asset in
    select e.id,e.meter_template,e.meter_template_version,e.check_types,e.weekly_engine_role
    from public.inventory_equipment e
    join public.inventory_apparatus_profiles a on a.id=e.apparatus_id and a.department_id=e.department_id
    join public.inventory_compartments c on c.id=e.compartment_id and c.department_id=e.department_id and c.apparatus_id=a.id
    where e.department_id=dept and e.retired_at is null and c.label='Cab'
      and e.name='5 gas meter (fully charged)' and e.response_type='pass_fail'
      and e.weekly_recurrence='every_week' and 'inventory'=any(e.check_types)
      and ((e.id=engine_a and a.name='1201' and e.source_key='form-248-022')
        or (e.id=engine_b and a.name='1203' and e.source_key='frontline-251-023')
        or (e.id=truck and a.name='1204' and e.source_key='form-439-023'))
    order by e.id for update of e
  loop
    matched := matched + 1;
    if asset.id=engine_a then
      if asset.meter_template is not null or asset.meter_template_version<>0
        or 'weekly'=any(asset.check_types) or asset.weekly_engine_role is not null then
        raise exception 'Review changed 1201 meter settings';
      end if;
    else
      if asset.meter_template::jsonb->>'source' is distinct from 'Aladtec Meter Weekly Inspection · Form 458'
        or asset.meter_template::jsonb->>'version' is distinct from '1'
        or not ('weekly'=any(asset.check_types)) or asset.weekly_engine_role is not null then
        raise exception 'Review changed weekly meter assignments';
      end if;
      if asset.id=engine_b then source_template := asset.meter_template; end if;
    end if;
  end loop;
  if matched<>3 or source_template is null then raise exception 'Expected three verified cab meters'; end if;

  update public.inventory_equipment
    set weekly_engine_role='frontline',
        check_types=case when id=engine_a then array_append(check_types,'weekly') else check_types end,
        meter_template=source_template,
        meter_template_version=case when id=engine_a then 1 else meter_template_version end,
        updated_at=now()
    where department_id=dept and id in (engine_a,engine_b);
  get diagnostics matched = row_count;
  if matched<>2 then raise exception 'Both engine meters must be updated together'; end if;
end $$;
