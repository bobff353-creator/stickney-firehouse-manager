-- One handoff per confirmed observation. A new reading is a new decision.
create table firehouse.check_repair_handoffs (
 department_id uuid not null references public.departments(id),
 row_id uuid not null,
 checked_at timestamptz not null,
 check_type text not null,
 check_id uuid not null,
 apparatus_id uuid not null,
 equipment_id uuid,
 finding_id uuid,
 work_order_id uuid not null references public.inventory_work_orders(id) on delete restrict,
 actor uuid not null,
 note text not null check (length(btrim(note)) between 1 and 1000),
 original_alert jsonb not null,
 reused boolean not null,
 created_at timestamptz not null default now(),
 primary key (department_id,row_id,checked_at)
);
create index check_repair_finding on firehouse.check_repair_handoffs(department_id,finding_id) where finding_id is not null;
create index check_repair_order on firehouse.check_repair_handoffs(work_order_id);
create index check_repair_equipment on firehouse.check_repair_handoffs(department_id,apparatus_id,equipment_id,check_type);
alter table firehouse.check_repair_handoffs enable row level security;
revoke all on firehouse.check_repair_handoffs from public,anon,authenticated;
create trigger check_repair_refresh after insert on firehouse.check_repair_handoffs
 for each row execute function firehouse.notify_operational_change('dashboard');

-- A linked readiness finding is also returned by the dashboard's independent
-- equipment feed. Remove only the matching occurrence from the board.
create function firehouse.handed_off_findings(d uuid) returns uuid[]
language sql stable security invoker set search_path='' as $$
 select coalesce(array_agg(h.finding_id),'{}'::uuid[])
 from firehouse.check_repair_handoffs h
 join public.inventory_check_items i on i.department_id=d and i.id=h.row_id and i.checked_at=h.checked_at
 join public.inventory_readiness_exceptions x on x.department_id=d and x.check_item_id=i.id and x.id=h.finding_id
 where h.department_id=d and h.finding_id is not null and x.status<>'resolved'
$$;
revoke all on function firehouse.handed_off_findings(uuid) from public,anon,authenticated;

-- Same alert evaluation as the previous release. Only mask the exact reading
-- after its write-up is durable. Groups retain a link to the active repair.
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
    'transferred',h.work_order_id, 'repair',(select w.id from public.inventory_work_orders w where w.department_id=d
      and w.linked_exception_id=x.id and w.status not in ('closed','completed','cancelled') order by w.opened_at desc,w.id limit 1))
  ) order by a.checked_at desc),'[]'::jsonb)
from alerts a
left join public.inventory_check_items i on i.department_id=d and a.check_type<>'air_pack' and i.id=a.id
left join public.inventory_scba_check_entries s on s.department_id=d and a.check_type='air_pack' and s.id=a.id
join public.inventory_checks c on c.department_id=d and c.id=coalesce(i.check_id,s.check_id)
left join lateral (select e.id from public.inventory_readiness_exceptions e where e.department_id=d
  and e.check_item_id=a.id and e.status<>'resolved' order by e.id limit 1) x on true
left join firehouse.check_repair_handoffs h on h.department_id=d and h.row_id=a.id and h.checked_at=a.checked_at
where h.row_id is null or (destination='group' and exists(
 select 1 from public.inventory_work_orders w where w.id=h.work_order_id and w.department_id=d
 and (w.status not in ('closed','completed','cancelled') or w.verification='pending')))
$$;
revoke all on function firehouse.check_alerts(uuid,text,text) from public, anon, authenticated;


-- Called via the authenticated portal SQL gateway. Both the app and database
-- check access. Rig, item, fault, author and linked order come from the database.
create function firehouse.transfer_check_alert(d uuid, encoded text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
 input jsonb:=convert_from(decode(encoded,'base64'),'UTF8')::jsonb;
 source_id uuid:=(input->>'row')::uuid;
 observed timestamptz:=(input->>'at')::timestamptz;
 inspection uuid:=(input->>'check')::uuid;
 note_text text:=btrim(input->>'note');
 author uuid:=auth.uid();
 who text;
 kind text;
 rig uuid;
 asset uuid;
 finding uuid;
 work uuid;
 existing boolean;
 previous firehouse.check_repair_handoffs%rowtype;
 alert jsonb;
 destination text;
 detail text;
 priority_value text;
 conflict_result constant jsonb:='{"conflict":true}';
begin
 if author is null or private.portal_server_request() is not true
  or private.inventory_can_write(d) is not true or private.portal_has_permission('inventory.check') is not true
  or not exists(select 1 from public.departments where id=d and slug='stickney-fire-department')
 then raise exception 'Inventory check permission required' using errcode='42501'; end if;
 if source_id is null or observed is null or inspection is null or coalesce(length(note_text),0) not between 1 and 1000
 then raise exception 'Invalid check write-up' using errcode='22023'; end if;
 select email into who from auth.users where id=author and deleted_at is null;
 if who is null then raise exception 'Verified sign-in required' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(d::text||'check-repair'||source_id::text,0));
 select * into previous from firehouse.check_repair_handoffs
  where department_id=d and row_id=source_id and checked_at=observed;
 if found then
   if previous.actor<>author or previous.note<>note_text or previous.check_id<>inspection then return conflict_result; end if;
   return jsonb_build_object('workOrderId',previous.work_order_id,'replayed',true,'reused',previous.reused);
 end if;

 select check_type,apparatus_id into kind,rig from public.inventory_checks
 where department_id=d and id=inspection and status in ('in_progress','completed') for share;
 if not found or kind not in ('daily','weekly','inventory','air_pack','drug') then return conflict_result; end if;
 if kind='air_pack' then
   select equipment_id into asset from public.inventory_scba_check_entries
     where department_id=d and check_id=inspection and id=source_id and checked_at=observed for update;
 else
   select equipment_id into asset from public.inventory_check_items
     where department_id=d and check_id=inspection and id=source_id and checked_at=observed for update;
 end if;
 if not found then return conflict_result; end if;
 if asset is not null then
   perform 1 from public.inventory_equipment where department_id=d and id=asset and apparatus_id=rig and retired_at is null for share;
   if not found then return conflict_result; end if;
 end if;
 -- Recompute instead of trusting the contents or age of the browser card.
 foreach destination in array array['signout','board','duty','group'] loop
   select a into alert from jsonb_array_elements(firehouse.check_alerts(d,destination,
     case when destination='group' then firehouse.employee_id_for_login(who) end)) a
    where a#>>'{recheck,row}'=source_id::text and a#>>'{recheck,check}'=inspection::text
      and (a#>>'{recheck,at}')::timestamptz=observed limit 1;
   exit when found;
 end loop;
 if alert is null then return conflict_result; end if;
 finding:=(alert#>>'{recheck,finding}')::uuid;
 priority_value:='medium';
 if finding is not null then
   select coalesce(priority,'medium') into priority_value from public.inventory_readiness_exceptions
    where department_id=d and id=finding and check_item_id=source_id and status<>'resolved' for update;
   if not found then return conflict_result; end if;
   select w.id into work from public.inventory_work_orders w where w.department_id=d
    and w.apparatus_id=rig and w.linked_exception_id=finding and w.status not in ('closed','completed','cancelled')
    order by w.opened_at desc,w.id limit 1 for update;
   if work is distinct from (alert#>>'{recheck,repair}')::uuid then return conflict_result; end if;
 else
   -- Numeric readings and SCBA entries may have no automatic finding.
   select w.id into work from firehouse.check_repair_handoffs h
    join public.inventory_work_orders w on w.id=h.work_order_id and w.department_id=d and w.apparatus_id=rig
    where h.department_id=d and h.apparatus_id=rig and h.check_type=kind and h.finding_id is null
      and (h.row_id=source_id or (asset is not null and h.equipment_id=asset))
      and w.equipment_id is not distinct from asset and w.status not in ('closed','completed','cancelled')
    order by h.created_at desc limit 1 for update of w;
 end if;
 detail:=concat_ws(' · ',alert->>'status',alert->>'detail',note_text);
 existing:=work is not null;
 if existing then
   update public.inventory_work_orders set crew_log=coalesce(crew_log,'[]'::jsonb)
      ||jsonb_build_array(jsonb_build_object('by',who,'at',now(),'action','check handoff','note',detail))
     where department_id=d and id=work;
 else
   work:=gen_random_uuid();
   insert into public.inventory_work_orders(id,department_id,apparatus_id,equipment_id,linked_exception_id,status,priority,summary,details,opened_by,service_type)
   values(work,d,rig,asset,finding,'new',priority_value,left((alert->>'item')||' · '||(alert->>'status'),240),detail,who,'repair');
 end if;
 insert into firehouse.check_repair_handoffs(department_id,row_id,checked_at,check_type,check_id,apparatus_id,
    equipment_id,finding_id,work_order_id,actor,note,original_alert,reused)
 values(d,source_id,observed,kind,inspection,rig,asset,finding,work,author,note_text,alert,existing);
 return jsonb_build_object('workOrderId',work,'reused',existing);
end $$;
revoke all on function firehouse.transfer_check_alert(uuid,text) from public,anon,authenticated;
