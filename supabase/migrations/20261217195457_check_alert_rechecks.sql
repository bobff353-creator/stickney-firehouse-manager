-- Preserve the existing check rules and return the source IDs for a verified recheck.
create or replace function firehouse.check_alerts(d uuid, destination text, employee text) returns jsonb
language sql stable security invoker set search_path='' as $$
with rules as materialized (
  select * from (
    select id as item_id, 'all'::text as scope, check_alert as r, check_alert_since as since
    from public.inventory_equipment where department_id=d and check_alert is not null and retired_at is null
    union all
    select null,scope,rule,changed_at from firehouse.check_alert_defaults where department_id=d and rule is not null
  ) a where r->'targets' ? destination and (
    destination in ('board','duty','signout') or (destination='group' and exists (
      select 1 from firehouse.crew_groups g join firehouse.crew_group_members m on m.department_id=g.department_id and m.group_id=g.id
      where g.department_id=d and g.active and g.id::text=r->>'groupId' and m.employee_id=employee
        and firehouse.crew_current_employee(employee)
    ))
  )
), latest_air as (
  select distinct on (c.apparatus_id,i.equipment_id,
    case when i.equipment_id is null then i.section||'/'||i.label end)
    i.id,i.equipment_id,i.mounted_equipment_id,c.check_type,i.checked_at,coalesce(i.issue_kind,i.result) as result,
    i.psi,a.name||' · '||i.label||coalesce(' · '||i.asset_number,'')||coalesce(' / '||i.mounted_asset_number,'') as item
  from public.inventory_scba_check_entries i
  join public.inventory_checks c on c.department_id=d and c.id=i.check_id and c.check_type='air_pack' and c.status in ('in_progress','completed')
  join public.inventory_apparatus_profiles a on a.department_id=d and a.id=c.apparatus_id
  where i.department_id=d and i.checked_at >= (select min(since) from rules)
    and i.result in ('pass','failed') and (i.equipment_id is null or exists(
      select 1 from public.inventory_equipment e where e.department_id=d and e.id=i.equipment_id
        and e.retired_at is null and e.apparatus_id=c.apparatus_id))
  order by c.apparatus_id,i.equipment_id,case when i.equipment_id is null then i.section||'/'||i.label end,i.checked_at desc,i.id desc
), latest as materialized (
  select distinct on (i.equipment_id,c.check_type) i.id,i.equipment_id,c.check_type,i.checked_at,i.result,
    i.drug_response::jsonb as response,i.drug_schema::jsonb as s,i.numeric_reading,
    e.response_type,e.quantity_required, a.name||' · '||e.name as item
  from public.inventory_check_items i
  join public.inventory_checks c on c.department_id=d and c.id=i.check_id and c.status in ('in_progress','completed')
  join public.inventory_equipment e on e.department_id=d and e.id=i.equipment_id and e.retired_at is null and e.apparatus_id=c.apparatus_id
  join public.inventory_apparatus_profiles a on a.department_id=d and a.id=c.apparatus_id
  where i.department_id=d and i.checked_at >= (select min(since) from rules)
    and i.result in ('pass','failed','missing','damaged')
  order by i.equipment_id,c.check_type,i.checked_at desc,i.id desc
), readings as (
  select l.*,null::uuid as mounted_equipment_id,null::integer as psi from latest l
  union all
  select id,equipment_id,check_type,checked_at,result,null,null,null,null,null,item,mounted_equipment_id,psi from latest_air
), observed as (
  select l.*,r,case when s->>'mode' in ('quantity','medication','equipment_readings') then nullif(response->>'count','')::numeric
    when s is null and response_type='quantity' then numeric_reading end as actual,
    coalesce((s->>'expectedQuantity')::int,quantity_required) as needed
  from readings l join rules on (item_id is null or item_id=l.equipment_id or item_id=l.mounted_equipment_id)
    and (scope='all' or scope=l.check_type or (scope='equipment' and l.check_type in ('inventory','drug','air_pack')))
    and l.checked_at>=since
), reasons as (
  select id,item,check_type,checked_at,
    case when r->>'psiBelow' is not null then (r->>'psiBelow')::int end as pressure_limit,
    case when r->>'op' is not null then
      (case r->>'op' when 'lt' then 'below' when 'lte' then 'at or below' when 'eq' then 'equal to' when 'gt' then 'above' when 'gte' then 'at or above' end)
      ||' '||(array['Empty','¼','½','¾','Full'])[(r->>'level')::int+1] end as fill_limit,
    unnest(array[
    case when r @> '{"missing":true}' then case when result='missing' then 'Missing'
      when actual<needed then 'Short · '||actual||' of '||needed end end,
    case when r @> '{"broken":true}' and result='damaged' then 'Broken / damaged' end,
    case when r @> '{"failed":true}' and result='failed' then 'Failed check' end,
    case when r @> '{"expired":true}' and exists (
      select 1 from jsonb_array_elements_text(case
        when s->>'mode'='expiration_date' then jsonb_build_array(response->>'value')
        when s->>'mode'='medication' or (s->>'mode'='equipment_readings' and s->'requiredFields' ? 'expiration_date')
          then response->'expirations' end) x
      where x ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and x<to_char(checked_at at time zone 'America/Chicago','YYYY-MM-DD')
    ) then 'Expired' end,
    (select 'Fill '||string_agg(distinct (array['Empty','¼','½','¾','Full'])[n+1],', ') from (
       select array_position(array['empty','quarter','half','three_quarters','full'],x)-1 as n
       from jsonb_array_elements_text(case
         when s->>'mode'='fill_level' then jsonb_build_array(response->>'value')
         when s->>'mode'='equipment_readings' and s->'requiredFields' ? 'fill_level' then response->'fillLevels' end) x
     ) vals where case r->>'op' when 'lt' then n<(r->>'level')::int when 'lte' then n<=(r->>'level')::int
       when 'eq' then n=(r->>'level')::int when 'gt' then n>(r->>'level')::int when 'gte' then n>=(r->>'level')::int end)
    ,(select string_agg(distinct x||' PSI',', ') from jsonb_array_elements_text(case
      when check_type='air_pack' and psi is not null then jsonb_build_array(psi)
      when s->>'mode'='psi' then jsonb_build_array(response->>'value')
      when s->>'mode'='equipment_readings' and s->'requiredFields' ? 'psi' then response->'pressures' end) x
      where case when x ~ '^[0-9]+([.][0-9]+)?$' then x::numeric<(r->>'psiBelow')::numeric else false end)
  ]) reason from observed
), alerts as (
  select id,item,checked_at,check_type,string_agg(distinct reason,' · ' order by reason) detail,
    max(pressure_limit) filter (where reason like '% PSI') as pressure_limit,
    string_agg(distinct fill_limit, ' or ' order by fill_limit) filter (where reason like 'Fill %') as fill_limit
  from reasons where reason is not null group by id,item,checked_at,check_type
)
select coalesce(jsonb_agg(jsonb_build_object(
  'id',coalesce(x.id::text,'check-'||a.id),'item',a.item,
  'status',case a.check_type when 'drug' then 'Drug inventory' when 'air_pack' then 'Air pack' else initcap(a.check_type) end||' alert',
  'detail',a.detail||' · '||to_char(a.checked_at at time zone 'America/Chicago','MM/DD HH24:MI'),
  'recheck',jsonb_build_object('type',a.check_type,'apparatus',c.apparatus_id,'check',c.id,
    'open',c.status='in_progress','equipment',coalesce(i.equipment_id,s.equipment_id),'row',a.id,
    'at',a.checked_at,'pressure',a.pressure_limit,'fill',a.fill_limit,'finding',x.id,
    'repair',(select w.id from public.inventory_work_orders w where w.department_id=d
      and w.linked_exception_id=x.id and w.status not in ('closed','completed','cancelled') order by w.opened_at desc,w.id limit 1))
  ) order by a.checked_at desc),'[]'::jsonb)
from alerts a
left join public.inventory_check_items i on i.department_id=d and a.check_type<>'air_pack' and i.id=a.id
left join public.inventory_scba_check_entries s on s.department_id=d and a.check_type='air_pack' and s.id=a.id
join public.inventory_checks c on c.department_id=d and c.id=coalesce(i.check_id,s.check_id)
left join lateral (select e.id from public.inventory_readiness_exceptions e where e.department_id=d
  and e.check_item_id=a.id and e.status<>'resolved' order by e.id limit 1) x on true
$$;
revoke all on function firehouse.check_alerts(uuid,text,text) from public, anon, authenticated;

-- The legacy dashboard,duties trigger deliberately skips per-item edits.
-- Refresh only the dashboard for saved readings and issue changes. Ordinary
-- pending rows and bulk pass/fail check creation do not fan out board reads.
create trigger check_alert_reading_refresh after update on public.inventory_check_items
for each row when (
  (new.checked_at is not null or old.checked_at is not null)
  and (new.result in ('missing','damaged','failed') or old.result in ('missing','damaged','failed')
       or new.drug_schema is not null or new.numeric_reading is not null or old.numeric_reading is not null)
  and (new.result is distinct from old.result or new.checked_at is distinct from old.checked_at
    or new.numeric_reading is distinct from old.numeric_reading or new.drug_response is distinct from old.drug_response)
) execute function firehouse.notify_operational_change('dashboard');

create trigger check_alert_air_refresh after update on public.inventory_scba_check_entries
for each row when ((new.checked_at is not null or old.checked_at is not null)
  and (new.checked_at is distinct from old.checked_at or new.result is distinct from old.result
    or new.psi is distinct from old.psi or new.issue_kind is distinct from old.issue_kind))
execute function firehouse.notify_operational_change('dashboard');
