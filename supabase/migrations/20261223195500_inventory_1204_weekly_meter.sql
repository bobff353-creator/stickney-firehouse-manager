-- Reuse 1204's exact Form 458 on its active cab meter. Retired records
-- and snapshots of checks already opened stay on the original equipment ID.
do $$
declare
  dept constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  form458 text;
  rig uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('engine-weekly:' || dept::text, 0));
  select e.apparatus_id,e.meter_template into rig,form458
    from public.inventory_equipment e
    join public.inventory_apparatus_profiles a on a.department_id=e.department_id and a.id=e.apparatus_id
    where e.department_id=dept and a.name='1204'
      and e.id='a7a753cb-6783-40b3-8666-84bc6665ffaa' and e.source_key='form-439-023'
      and e.retired_at is not null and 'weekly'=any(e.check_types)
      and e.meter_template_version=1 for update of e;
  if form458::jsonb->>'source' is distinct from 'Aladtec Meter Weekly Inspection · Form 458'
     or form458::jsonb->>'version' is distinct from '1' then
    raise exception 'Review the original 1204 weekly meter form';
  end if;
  if exists (select 1 from public.inventory_equipment where department_id=dept
    and apparatus_id=rig and retired_at is null and 'weekly'=any(check_types)
    and (meter_template is not null or name ~* 'gas meter|altair|sensit|gas detector')) then
    raise exception '1204 already has an active weekly meter';
  end if;
  update public.inventory_equipment e set check_types=array_append(e.check_types,'weekly'),
    meter_template=form458, meter_template_version=1, updated_at=now()
    from public.inventory_compartments c
    where e.department_id=dept and e.apparatus_id=rig
      and c.department_id=dept and c.apparatus_id=rig and c.id=e.compartment_id and c.label='Cab'
      and e.id='367cb6e1-f076-494d-82bd-15a1e1a9310a' and e.source_key='form-431-020'
      and e.retired_at is null and e.name='5 gas meter - fully charged'
      and e.response_type='pass_fail' and e.check_types=array['daily']::text[]
      and e.daily_meter_role='always' and e.weekly_engine_role is null
      and e.weekly_recurrence='every_week' and e.meter_template is null and e.meter_template_version=0;
  if not found then raise exception 'Review the active 1204 cab meter'; end if;
end;
$$;
