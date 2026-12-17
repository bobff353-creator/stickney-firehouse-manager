-- Opt-in in-app alerts. No delivery queue, backfill or change to a saved check.
alter table public.inventory_equipment
  add column check_alert jsonb,
  add column check_alert_since timestamptz;

-- Preserve the existing failed outcome used by reports and crew routing.
alter table public.inventory_scba_check_entries add column issue_kind text
  check (issue_kind is null or (result='failed' and issue_kind in ('missing','damaged')));

create table firehouse.check_alert_defaults (
  department_id uuid not null references public.departments(id),
  scope text not null check (scope in ('all','equipment','daily','weekly','inventory','drug','air_pack')),
  rule jsonb,
  version integer not null default 1,
  changed_at timestamptz not null default now(),
  changed_by uuid not null,
  primary key (department_id, scope)
);
revoke all on firehouse.check_alert_defaults from public, anon, authenticated;

create function firehouse.validate_check_alert(d uuid, r jsonb) returns void
language plpgsql security invoker set search_path='' as $$
begin
  if r is null then return; end if;
  if jsonb_typeof(r) <> 'object' or octet_length(r::text)>1024 or
    jsonb_typeof(r->'targets') is distinct from 'array' or jsonb_array_length(r->'targets')=0 or
    not (r->'targets' <@ '["duty","signout","group","board"]'::jsonb) or
    not (coalesce(r->>'psiBelow' ~ '^[1-9][0-9]{0,3}$',false) or r @> '{"missing":true}' or r @> '{"broken":true}' or r @> '{"failed":true}' or r @> '{"expired":true}' or
         coalesce(r->>'op' in ('lt','lte','eq','gte','gt') and r->>'level' in ('0','1','2','3','4'),false)) then
    raise exception 'Choose a destination and a check condition.';
  end if;
  if r->'targets' ? 'group' and not exists (
    select 1 from firehouse.crew_groups where department_id=d and active and id::text=r->>'groupId'
  ) then raise exception 'Choose an active group in this department.'; end if;
end $$;
revoke all on function firehouse.validate_check_alert(uuid,jsonb) from public, anon, authenticated;

create function firehouse.guard_item_alert() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.check_alert is distinct from old.check_alert then
    perform firehouse.validate_check_alert(new.department_id,new.check_alert);
    new.check_alert_since:=case when new.check_alert is not null then now() end;
  else
    new.check_alert_since:=old.check_alert_since;
  end if;
  return new;
end $$;
revoke all on function firehouse.guard_item_alert() from public, anon, authenticated;
create trigger guard_item_alert before insert or update of check_alert,check_alert_since
on public.inventory_equipment for each row execute function firehouse.guard_item_alert();

create function firehouse.save_check_default(d uuid, k text, r jsonb, v integer, actor uuid)
returns integer language plpgsql security invoker set search_path='' as $$
declare saved integer;
begin
  perform firehouse.validate_check_alert(d,r);
  if v=0 then
    insert into firehouse.check_alert_defaults(department_id,scope,rule,changed_by)
    values(d,k,r,actor) on conflict do nothing returning version into saved;
  else
    update firehouse.check_alert_defaults set rule=r,changed_by=actor,
      version=version+1,changed_at=case when rule is distinct from r then now() else changed_at end
    where department_id=d and scope=k and version=v returning version into saved;
  end if;
  return saved;
end $$;
revoke all on function firehouse.save_check_default(uuid,text,jsonb,integer,uuid) from public, anon, authenticated;

-- Only a manager may see names. Everyone editing setup can see whether the group has a working login.
create function firehouse.check_alert_setup(d uuid, manager boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  with eligible as materialized (
    select distinct firehouse.employee_id_for_login(u.email) as id from auth.users u
    where firehouse.crew_recipient(d,firehouse.employee_id_for_login(u.email),u.id)
  )
  select jsonb_build_object(
    'groups',coalesce((select jsonb_agg(jsonb_build_object(
      'id',g.id,'name',g.name,'eligible',counts.n,'names',case when manager then counts.names end
    ) order by g.name) from firehouse.crew_groups g cross join lateral (
      select count(*) n,array_agg(e.name order by e.name) as names
      from firehouse.crew_group_members m join eligible on eligible.id=m.employee_id
      join firehouse.employees e on e.id=m.employee_id
      where m.department_id=d and m.group_id=g.id
    ) counts where g.department_id=d and g.active),'[]'::jsonb),
    'defaults',coalesce((select jsonb_object_agg(scope,jsonb_build_object('version',version,'rule',rule))
      from firehouse.check_alert_defaults where department_id=d),'{}'::jsonb)
  )
$$;
revoke all on function firehouse.check_alert_setup(uuid,boolean) from public, anon, authenticated;

create index inventory_alert_latest on public.inventory_check_items(department_id,equipment_id,checked_at desc)
  where checked_at is not null and result in ('pass','failed','missing','damaged');

-- Read the latest confirmed result per checklist and item. A later pass clears the matching
-- condition. No check notes, photos, member names or unrelated readings leave this projection.
create function firehouse.check_alerts(d uuid, destination text, employee text) returns jsonb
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
  select id,item,check_type,checked_at,unnest(array[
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
  select id,item,checked_at,check_type,string_agg(distinct reason,' · ' order by reason) detail
  from reasons where reason is not null group by id,item,checked_at,check_type
)
select coalesce(jsonb_agg(jsonb_build_object('id',coalesce((select x.id::text from public.inventory_readiness_exceptions x where x.department_id=d and x.check_item_id=alerts.id and x.status<>'resolved' order by x.id limit 1),'check-'||id),'item',item,
  'status',case check_type when 'drug' then 'Drug inventory' when 'air_pack' then 'Air pack' else initcap(check_type) end||' alert',
  'detail',detail||' · '||to_char(checked_at at time zone 'America/Chicago','MM/DD HH24:MI')) order by checked_at desc),'[]'::jsonb)
from alerts
$$;
revoke all on function firehouse.check_alerts(uuid,text,text) from public, anon, authenticated;
