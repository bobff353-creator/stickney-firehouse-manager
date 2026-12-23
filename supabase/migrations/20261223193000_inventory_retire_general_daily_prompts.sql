-- Remove only the six daily assignments. Keep the underlying equipment,
-- whole weekly checklist, individual tool selections and recorded history.
do $$
declare
  dept constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  target constant uuid := 'a0099808-a6bc-467e-a6be-2278ef16180c';
  changed integer;
begin
  update public.inventory_equipment e
    set check_types=array_remove(e.check_types,'daily'), updated_at=now()
    from public.inventory_apparatus_profiles a,
      (values ('1201','form-256-024','form-256-025'),
              ('1203','form-254-024','form-254-025'),
              ('1204','form-431-027','form-431-028')) as expected(rig,power,visual)
    where a.name=expected.rig and a.department_id=dept and e.department_id=dept and e.apparatus_id=a.id
      and e.retired_at is null and e.daily_setup is null and 'daily'=any(e.check_types)
      and e.updated_at='2026-08-25 05:25:55.41337+00'::timestamptz
      and ((e.source_key=expected.power and e.name='Run and operate all power tools')
        or (e.source_key=expected.visual and e.name='Visually check all other hose, tools and equipment'));
  get diagnostics changed=row_count;
  if changed<>6 then raise exception 'Review daily tool prompts before changing assignments'; end if;

  perform 1 from public.inventory_checks c join public.inventory_apparatus_profiles a
    on a.id=c.apparatus_id and a.department_id=c.department_id
    where c.id=target and c.department_id=dept and c.check_type='daily' and c.status='in_progress'
      and a.name='1204' for update of c;
  if not found then return; end if;

  with untouched as (
    delete from public.inventory_check_items i using public.inventory_equipment e
      where i.department_id=dept and i.check_id=target and e.department_id=dept and i.equipment_id=e.id
        and ((i.id='7cc2c601-162b-436f-8914-80fd00f5bc5e' and e.source_key='form-431-027')
          or (i.id='878946d3-b416-45cb-8739-c525fd6a4918' and e.source_key='form-431-028'))
        and i.result='pending' and i.checked_by is null and i.checked_at is null
        and i.notes is null and i.numeric_reading is null and i.drug_response is null
        and i.drug_photo_id is null and i.meter_response is null and i.meter_photo_id is null
        and i.daily_setup is null
    returning i.*
  )
  insert into private.inventory_excluded_check_items(department_id,check_id,item_id,original_item,reason)
    select department_id,check_id,id,to_jsonb(untouched),'1204 daily check. General tool prompt removed by department request.'
    from untouched;
end $$;
