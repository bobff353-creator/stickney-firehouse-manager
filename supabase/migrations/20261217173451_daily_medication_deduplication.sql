-- Remove checklist membership only. Preserve the EMS bag, child IDs, quantities,
-- expiration records, past reports, and the item lists of in-progress checks.
do $$
declare
  d uuid;
  changed integer;
begin
  select id into strict d from public.departments where slug='stickney-fire-department';

  update public.inventory_equipment e
  set check_types=array_remove(e.check_types,'daily'),updated_at=clock_timestamp()
  from public.inventory_apparatus_profiles a
  where a.department_id=d and e.department_id=d and e.apparatus_id=a.id
    and e.retired_at is null and e.check_types=array['daily']::text[]
    and a.name='1201' and e.name in (
      'Aspirin','Epinephrine','Atrovent - verify quantity and expiration',
      'Oral Glucose - verify quantity and expiration','Glucagon - verify quantity and expiration',
      'Zofran - verify quantity and expiration')
    and exists(select 1 from public.inventory_equipment p where p.department_id=d and p.apparatus_id=a.id
      and p.id=e.parent_equipment_id and p.retired_at is null and p.name='EMS Bag')
    and exists(select 1 from public.inventory_equipment m where m.department_id=d and m.apparatus_id=a.id
      and m.retired_at is null and m.name=split_part(e.name,' - verify quantity and expiration',1)
      and m.response_type='medication' and m.check_types=array['drug']::text[]);
  get diagnostics changed=row_count;
  if changed<>6 then raise exception 'Review changed 1201 medication assignments before removing Daily checks.'; end if;

  -- These two reminder lines ask crews to repeat a separately scheduled task.
  update public.inventory_equipment e
  set check_types=array_remove(e.check_types,'daily'),updated_at=clock_timestamp()
  from public.inventory_apparatus_profiles a
  where a.department_id=d and e.department_id=d and e.apparatus_id=a.id
    and e.retired_at is null and e.check_types=array['daily']::text[]
    and a.name in ('1205','1207') and e.name='Perform morning ambulance / engine medication checklist'
    and exists(select 1 from public.inventory_equipment m where m.department_id=d and m.apparatus_id=a.id
      and m.retired_at is null and m.response_type='medication' and 'drug'=any(m.check_types))
    and (select count(distinct s.day_of_week) from public.inventory_inspection_schedules s
      where s.department_id=d and s.apparatus_id=a.id and s.check_type='drug' and s.active)=7;
  get diagnostics changed=row_count;
  if changed<>2 then raise exception 'Review medication schedules and Daily reminders before changing them.'; end if;
end $$;
