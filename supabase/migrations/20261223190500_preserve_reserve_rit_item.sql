-- One department-authorized correction to an already open check. Keep the
-- original unanswered row, including its ID, outside the active checklist.
create table private.inventory_excluded_check_items (
  department_id uuid not null,
  check_id uuid not null,
  item_id uuid primary key,
  original_item jsonb not null,
  reason text not null,
  excluded_at timestamptz not null default now()
);
alter table private.inventory_excluded_check_items enable row level security;
revoke all on private.inventory_excluded_check_items from public, anon, authenticated;

do $$
declare
  dept constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  target constant uuid := '35bb7520-6266-4393-a0cc-32001458044d';
begin
  perform pg_advisory_xact_lock(hashtextextended('engine-weekly:' || dept::text,0));
  perform 1 from public.inventory_checks c
    join public.inventory_apparatus_profiles a on a.id=c.apparatus_id and a.department_id=c.department_id
    join public.inventory_engine_weekly_roles r on r.department_id=c.department_id
    where c.id=target and c.department_id=dept and c.check_type='daily' and c.status='in_progress'
      and a.name='1201' and r.first_out='1203' for update of c,r;
  if not found then return; end if;

  with untouched as (
    delete from public.inventory_check_items i
      where i.department_id=dept and i.check_id=target
        and i.id='c066d60a-0b72-4370-aa14-fced0e1ffd46'
        and i.equipment_id='ef9b4637-bbbc-4200-802f-e8e6fc99955d'
        and i.result='pending' and i.checked_by is null and i.checked_at is null
        and i.notes is null and i.numeric_reading is null and i.drug_response is null
        and i.drug_photo_id is null and i.meter_response is null and i.meter_photo_id is null
        and exists (select 1 from public.inventory_equipment e
          where e.department_id=dept and e.id=i.equipment_id and e.daily_first_out_only
            and e.source_key='engine-weekly:r.i.t. bag - 60 minute scba bottle')
    returning i.*
  )
  insert into private.inventory_excluded_check_items(department_id,check_id,item_id,original_item,reason)
    select department_id,check_id,id,to_jsonb(untouched),'1201 second out. Unanswered first-out RIT bottle excluded from daily check.'
    from untouched;
end $$;
