-- Move the six redundant Daily prompts only after all seven Drug windows are in place.
-- Keep the 1201 drug template, bag contents, quantities, and history unchanged.
do $$
declare
  d uuid;
  target_rig uuid;
  source_rig uuid;
  changed integer;
  audit_label constant text := '1201 Drug schedule matched to 1203';
begin
  select id into strict d from public.departments where slug='stickney-fire-department';
  select id into strict target_rig from public.inventory_apparatus_profiles where department_id=d and name='1201';
  select id into strict source_rig from public.inventory_apparatus_profiles where department_id=d and name='1203';

  if exists (select 1 from public.inventory_inspection_schedules
             where department_id=d and apparatus_id=target_rig and check_type='drug') then
    raise exception '1201 already has a Drug schedule. Review it before changing any checks.';
  end if;

  perform 1 from public.inventory_equipment
    where department_id=d and apparatus_id=target_rig and retired_at is null
      and check_types=array['drug']::text[] and response_type='medication'
    for share;
  get diagnostics changed=row_count;
  if changed<>8 then raise exception 'Review the eight 1201 Drug items before scheduling.'; end if;

  insert into public.inventory_inspection_schedules
    (department_id,apparatus_id,check_type,day_of_week,start_time,end_time,active,
     feeds_daily_duties,feeds_operations_board,require_officer_signoff,created_by,updated_by)
  select d,target_rig,'drug',day_of_week,start_time,end_time,active,
         feeds_daily_duties,feeds_operations_board,require_officer_signoff,audit_label,audit_label
  from public.inventory_inspection_schedules
  where department_id=d and apparatus_id=source_rig and check_type='drug'
    and day_of_week between 0 and 6 and active and start_time=time '06:00' and end_time=time '12:00'
    and feeds_daily_duties and feeds_operations_board and require_officer_signoff;
  get diagnostics changed=row_count;
  if changed<>7 or (select count(distinct day_of_week) from public.inventory_inspection_schedules
    where department_id=d and apparatus_id=target_rig and check_type='drug')<>7 then
    raise exception '1203 must have seven active 06:00-12:00 Drug checks with sign-off.';
  end if;

  update public.inventory_equipment e
  set check_types=array_remove(e.check_types,'daily'),updated_at=clock_timestamp()
  from public.inventory_apparatus_profiles a
  where a.department_id=d and e.department_id=d and e.apparatus_id=a.id
    and e.retired_at is null and e.check_types=array['daily']::text[]
    and a.id=target_rig and e.name in (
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

end $$;
