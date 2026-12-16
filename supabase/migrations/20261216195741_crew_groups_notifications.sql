-- Group configuration is new. Existing operational records and permissions are preserved.
-- These private tables/functions are reachable only through the existing trusted server bridge.
create table firehouse.crew_groups (
 id uuid primary key default gen_random_uuid(), department_id uuid not null references public.departments(id),
 name text not null check(length(btrim(name)) between 1 and 80),
 topics text[] not null check(cardinality(topics)>0 and topics <@ array['vehicle','ems','tools','radios','airpacks','gear','other']),
 events text[] not null default array['deficiency','overdue','repair','check','inventory']
  check(events <@ array['deficiency','overdue','repair','check','inventory']),
 actions text[] not null default array['progress','scheduled']
  check(actions <@ array['progress','scheduled','repaired','replaced','out_of_service','retired']),
 active boolean not null default true, version integer not null default 1,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), updated_by text, unique(department_id,id)
);
create unique index crew_group_name on firehouse.crew_groups(department_id,lower(btrim(name)));
create table firehouse.crew_group_members (
 department_id uuid not null, group_id uuid not null, employee_id text not null references firehouse.employees(id),
 joined_at timestamptz not null default now(), primary key(group_id,employee_id),
 foreign key(department_id,group_id) references firehouse.crew_groups(department_id,id)
);
create index crew_member_employee on firehouse.crew_group_members(department_id,employee_id);
create table firehouse.crew_group_preferences (
 department_id uuid not null, group_id uuid not null, employee_id text not null,
 events text[] not null check(events <@ array['deficiency','overdue','repair','check','inventory']),
 push boolean not null default true, email boolean not null default false, version integer not null default 1,
 primary key(group_id,employee_id), foreign key(department_id,group_id) references firehouse.crew_groups(department_id,id)
);
create table firehouse.crew_events (
 id uuid primary key default gen_random_uuid(), department_id uuid not null references public.departments(id),
 event_key text not null, kind text not null check(kind in ('deficiency','overdue','repair','check','inventory')),
 topics text[] not null, title text not null, detail text not null default '', source_id uuid,
 source_kind text not null, created_at timestamptz not null default now(), unique(department_id,event_key)
);
create index crew_event_recent on firehouse.crew_events(department_id,created_at desc);
create table firehouse.crew_deliveries (
 id uuid primary key default gen_random_uuid(), department_id uuid not null, event_id uuid not null references firehouse.crew_events(id),
 employee_id text not null, user_id uuid not null, channel text not null check(channel in ('push','email')),
 subscription_id text not null default '', state text not null default 'pending'
 check(state in ('pending','leased','accepted','failed','discarded')), attempts integer not null default 0,
 lease uuid, lease_until timestamptz, retry_at timestamptz not null default now(), status integer,
 unique(event_id,employee_id,channel,subscription_id)
);
create index crew_delivery_pending on firehouse.crew_deliveries(retry_at) where state in ('pending','leased');
create table firehouse.crew_action_receipts (
 department_id uuid not null, request_id uuid not null, actor text not null, input jsonb not null,
 primary key(department_id,request_id)
);
do $$ declare t text; begin
 foreach t in array array['crew_groups','crew_group_members','crew_group_preferences','crew_events','crew_deliveries','crew_action_receipts'] loop
  execute format('alter table firehouse.%I enable row level security',t);
  execute format('revoke all on firehouse.%I from public,anon,authenticated',t);
 end loop;
end $$;

-- Explicitly requested group names; no members, preferences, operational records or deliveries are seeded.
insert into firehouse.crew_groups(department_id,name,topics)
 select d.id,v.name,array[v.topic] from public.departments d cross join(values
 ('Vehicle maintenance','vehicle'),('EMS','ems'),('Tool maintenance','tools'),
 ('Radios','radios'),('Airpacks','airpacks'),('Gear','gear')) v(name,topic)
 where d.slug='stickney-fire-department';

create function firehouse.crew_current_employee(p_employee text) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from firehouse.employees e left join firehouse.employee_profiles p on p.employee_id=e.id
  where e.id=p_employee and e.active=1 and (coalesce(p.start_date,'')='' or p.start_date<=to_char(now() at time zone 'America/Chicago','YYYY-MM-DD'))
   and (coalesce(p.end_date,'')='' or p.end_date>=to_char(now() at time zone 'America/Chicago','YYYY-MM-DD')));
$$;

create function firehouse.crew_topics(p_department uuid,p_equipment uuid,p_categories text[] default '{}',p_stock uuid default null)
returns text[] language plpgsql stable security invoker set search_path='' as $$
declare e record; tags text[]:='{}'; label text;
begin
 select equipment_category,check_types,scba_asset_kind,name into e from public.inventory_equipment
  where department_id=p_department and id=p_equipment;
 label:=lower(coalesce(e.name,''));
 if 'vehicle'=any(p_categories) or e.equipment_category='vehicle' then tags:=tags||'vehicle'::text; end if;
 if 'air_pack'=any(p_categories) or e.equipment_category='air_pack' or e.scba_asset_kind is not null then tags:=tags||'airpacks'::text;end if;
 if p_stock is not null or 'drug'=any(e.check_types) or label ~ '(medical|medication|oxygen|trauma|ems|stretcher|suction|defibrillator|bandage|airway|iv kit)' then tags:=tags||'ems'::text;end if;
 if label ~ '(radio|pager|portable charger)' then tags:=tags||'radios'::text;end if;
 if label ~ '(turnout|bunker|helmet|glove|boot|ppe|protective|coat|pants|gear)' then tags:=tags||'gear'::text;end if;
 if label ~ '(tool|saw|axe|halligan|cutter|spreader|generator|fan|ladder|hose|nozzle|rope|meter|detector|light|extinguisher|pump)' then tags:=tags||'tools'::text;end if;
 if cardinality(tags)=0 then tags:=array[case when p_equipment is null then 'vehicle' else 'other' end];end if;
 return array(select distinct unnest(tags));
end $$;

create function firehouse.crew_event(p_department uuid,p_key text,p_kind text,p_topics text[],p_title text,p_detail text,p_source uuid,p_source_kind text)
returns void language sql security invoker set search_path='' as $$
 insert into firehouse.crew_events(department_id,event_key,kind,topics,title,detail,source_id,source_kind)
 select p_department,p_key,p_kind,p_topics,left(p_title,160),left(coalesce(p_detail,''),700),p_source,p_source_kind
 where exists(select 1 from firehouse.crew_groups where department_id=p_department)
 on conflict(department_id,event_key) do nothing;
$$;

-- Atomic capture also covers writes made from all existing apparatus/check screens.
create function firehouse.crew_inventory_changed() returns trigger
language plpgsql security definer set search_path='' as $$
declare j jsonb:=to_jsonb(new); oldj jsonb; d uuid:=(j->>'department_id')::uuid;
 kind text; topics text[]; title text; detail text; eq uuid; cats text[]:='{}';
begin
 if tg_op='UPDATE' then oldj:=to_jsonb(old); end if;
 eq:=nullif(j->>'equipment_id','')::uuid;
 if tg_table_name='inventory_readiness_exceptions' then
  if tg_op='UPDATE' and (j->'status',j->'notes',j->'result',j->'out_of_service') is not distinct from (oldj->'status',oldj->'notes',oldj->'result',oldj->'out_of_service') then return new;end if;
  select coalesce(array_agg(value),'{}') into cats from jsonb_array_elements_text(j->'issue_categories');
  kind:=case when j->>'status'='resolved' then 'repair' else 'deficiency' end;
  title:=case when kind='repair' then 'Deficiency resolved' else 'Apparatus deficiency' end;detail:=j->>'notes';
 elsif tg_table_name='inventory_work_orders' then
  if tg_op='INSERT' and j->>'linked_exception_id' is not null then return new;end if;
  if tg_op='UPDATE' and (j->'status',j->'due_at',j->'crew_log',j->'verification',j->'resolution_notes',j->'assigned_employee_ids') is not distinct from (oldj->'status',oldj->'due_at',oldj->'crew_log',oldj->'verification',oldj->'resolution_notes',oldj->'assigned_employee_ids') then return new;end if;
  kind:='repair';title:='Repair '||replace(j->>'status','_',' ');detail:=j->>'summary';
 elsif tg_table_name='inventory_scba_check_entries' then
  if (j->>'result') is distinct from 'failed' and (oldj->>'result') is distinct from 'failed' then return new;end if;
  if tg_op='UPDATE' and (j->'result',j->'notes') is not distinct from (oldj->'result',oldj->'notes') then return new;end if;
  kind:=case when j->>'result'='failed' then 'deficiency' else 'repair' end;
  topics:=array['airpacks'];title:=case when kind='deficiency' then 'Airpack check issue' else 'Airpack check corrected' end;detail:=j->>'notes';
 elsif tg_table_name='inventory_checks' then
  if j->>'status'<>'completed' or (tg_op='UPDATE' and oldj->>'status'='completed') then return new;end if;
  kind:='check';title:='Apparatus check completed';detail:=replace(j->>'check_type','_',' ')||' check';
  select array_agg(distinct tag) into topics from public.inventory_check_items c cross join lateral unnest(firehouse.crew_topics(d,c.equipment_id)) tag where c.department_id=d and c.check_id=new.id;
  if j->>'check_type'='air_pack' then topics:=array['airpacks'];elsif j->>'check_type'='drug' then topics:=array['ems'];end if;
 elsif tg_table_name='inventory_equipment' then
  eq:=new.id;kind:='inventory';title:=case when tg_op='INSERT' then 'Inventory item added' when j->>'retired_at' is not null then 'Item removed from active inventory' else 'Inventory item updated' end;detail:=j->>'name';
  if tg_op='UPDATE' and (j->'service_status',j->'retired_at',j->'name',j->'apparatus_id',j->'quantity_required',j->'compartment_id') is not distinct from (oldj->'service_status',oldj->'retired_at',oldj->'name',oldj->'apparatus_id',oldj->'quantity_required',oldj->'compartment_id') then return new;end if;
 else
  kind:='inventory';topics:=array['ems'];title:='EMS stock updated';detail:=coalesce(j->>'reason',j->>'name',j->>'transaction_type');
 end if;
 topics:=coalesce(topics,firehouse.crew_topics(d,eq,cats,nullif(j->>'stock_item_id','')::uuid));
 if cardinality(topics)=0 then topics:=array['vehicle'];end if;
 perform firehouse.crew_event(d,tg_table_name||':'||new.id||':'||md5(j::text),kind,topics,title,detail,new.id,tg_table_name);
 return new;
end $$;
create trigger crew_exception_event after insert or update on public.inventory_readiness_exceptions for each row execute function firehouse.crew_inventory_changed();
create trigger crew_work_event after insert or update on public.inventory_work_orders for each row execute function firehouse.crew_inventory_changed();
create trigger crew_check_event after insert or update on public.inventory_checks for each row execute function firehouse.crew_inventory_changed();
create trigger crew_scba_event after insert or update on public.inventory_scba_check_entries for each row execute function firehouse.crew_inventory_changed();
create trigger crew_equipment_event after insert or update on public.inventory_equipment for each row execute function firehouse.crew_inventory_changed();
create trigger crew_stock_event after insert on public.inventory_transactions for each row execute function firehouse.crew_inventory_changed();
create trigger crew_stock_item_event after insert on public.inventory_stock_items for each row execute function firehouse.crew_inventory_changed();

create function firehouse.crew_workspace(p_department uuid,p_employee text,p_manage boolean) returns jsonb
language sql security invoker set search_path='' as $$
 select jsonb_build_object(
 'groups',coalesce((select jsonb_agg(to_jsonb(g)||jsonb_build_object('members',array(select employee_id from firehouse.crew_group_members m where m.group_id=g.id and m.department_id=p_department),'preference',(select to_jsonb(p) from firehouse.crew_group_preferences p where p.group_id=g.id and p.employee_id=p_employee and p.department_id=p_department))) from firehouse.crew_groups g where g.department_id=p_department and (p_manage or exists(select 1 from firehouse.crew_group_members m where m.group_id=g.id and m.employee_id=p_employee))),'[]'::jsonb),
 'employees',case when p_manage then coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name)) from firehouse.employees where firehouse.crew_current_employee(id)),'[]'::jsonb) else '[]'::jsonb end,
 'work',coalesce((select jsonb_agg(to_jsonb(w)) from (select w.id,w.apparatus_id,w.equipment_id,w.summary,w.status,w.due_at,w.verification,w.crew_log,w.resolution_notes,
   firehouse.crew_topics(w.department_id,w.equipment_id,'{}',w.stock_item_id) topics,
   md5(to_jsonb(w)::text) version,
   (select name from public.inventory_apparatus_profiles where department_id=p_department and id=w.apparatus_id) apparatus,
   (select name from public.inventory_equipment where department_id=p_department and id=w.equipment_id) equipment
   from public.inventory_work_orders w where w.department_id=p_department and
    (p_manage or exists(select 1 from firehouse.crew_groups g join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id
     where g.department_id=p_department and g.active and m.employee_id=p_employee and g.topics&&firehouse.crew_topics(w.department_id,w.equipment_id,'{}',w.stock_item_id)))
   order by w.opened_at desc limit 100) w),'[]'::jsonb),
 'updates',coalesce((select jsonb_agg(to_jsonb(e)) from (select e.id,e.kind,e.topics,e.title,e.detail,e.created_at from firehouse.crew_events e where e.department_id=p_department and
   (p_manage or exists(select 1 from firehouse.crew_groups g join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id where g.department_id=p_department and g.active and m.employee_id=p_employee and g.topics&&e.topics and e.kind=any(g.events)))
   order by e.created_at desc limit 40)e),'[]'::jsonb),
 'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'apparatus_id',apparatus_id,'equipment_category',equipment_category)) from public.inventory_equipment where department_id=p_department and retired_at is null and service_status='in_service'),'[]'::jsonb));
$$;

create function firehouse.crew_save(p_department uuid,p_actor text,p_employee text,p_manage boolean,p_encoded text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j jsonb:=convert_from(decode(p_encoded,'base64'),'UTF8')::jsonb;
 g firehouse.crew_groups%rowtype; gid uuid:=(j->>'id')::uuid; vals text[]; members text[]; pref_version integer;
begin
 if not exists(select 1 from public.departments where id=p_department and slug='stickney-fire-department') then raise exception 'This group workspace is unavailable.';end if;
 if j->>'action'='preference' then
  perform pg_advisory_xact_lock(hashtextextended(p_department::text||gid::text||p_employee,0));
  select * into g from firehouse.crew_groups where department_id=p_department and id=gid and active;
  if not found or not firehouse.crew_current_employee(p_employee) or not exists(select 1 from firehouse.crew_group_members where department_id=p_department and group_id=gid and employee_id=p_employee) then raise exception 'Current group membership required.';end if;
  select version into pref_version from firehouse.crew_group_preferences where department_id=p_department and group_id=gid and employee_id=p_employee for update;
  if coalesce(pref_version,0)<>coalesce((j->>'version')::integer,0) then raise exception 'Your notification choices changed. Reload before saving.';end if;
  select array_agg(distinct value) into vals from jsonb_array_elements_text(j->'events');vals:=coalesce(vals,'{}');
  insert into firehouse.crew_group_preferences(department_id,group_id,employee_id,events,push,email) values(p_department,gid,p_employee,vals,coalesce((j->>'push')::boolean,true),coalesce((j->>'email')::boolean,false))
   on conflict(group_id,employee_id) do update set events=excluded.events,push=excluded.push,email=excluded.email,version=firehouse.crew_group_preferences.version+1;
  return true;
 end if;
 if not p_manage then raise exception 'Employee management permission required.';end if;
 if gid is not null then
  select * into g from firehouse.crew_groups where department_id=p_department and id=gid for update;
  if not found or g.version<>(j->>'version')::integer then raise exception 'This group changed. Reload and review before saving.';end if;
 else gid:=gen_random_uuid();end if;
 select coalesce(array_agg(distinct value),'{}') into members from jsonb_array_elements_text(j->'members');
 if cardinality(members)>500 or exists(select 1 from unnest(members) m where not firehouse.crew_current_employee(m)) then raise exception 'Choose current employees.';end if;
 insert into firehouse.crew_groups(id,department_id,name,topics,events,actions,active,updated_by)
 values(gid,p_department,btrim(j->>'name'),array(select jsonb_array_elements_text(j->'topics')),array(select jsonb_array_elements_text(j->'events')),array(select jsonb_array_elements_text(j->'actions')),coalesce((j->>'active')::boolean,true),p_actor)
 on conflict(id) do update set name=excluded.name,topics=excluded.topics,events=excluded.events,actions=excluded.actions,active=excluded.active,version=firehouse.crew_groups.version+1,updated_at=now(),updated_by=p_actor;
 delete from firehouse.crew_group_members where department_id=p_department and group_id=gid and not(employee_id=any(members));
 insert into firehouse.crew_group_members(department_id,group_id,employee_id) select p_department,gid,unnest(members) on conflict do nothing;
 return true;
end $$;

create function firehouse.crew_update_work(p_department uuid,p_actor text,p_employee text,p_manage boolean,p_encoded text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j jsonb:=convert_from(decode(p_encoded,'base64'),'UTF8')::jsonb;
 w public.inventory_work_orders%rowtype; item public.inventory_equipment%rowtype; replacement public.inventory_equipment%rowtype;
 op text:=j->>'op'; note text:=btrim(coalesce(j->>'note','')); request uuid:=(j->>'requestId')::uuid; rec firehouse.crew_action_receipts%rowtype;
begin
 if request is null or length(note) not between 1 and 1000 or op not in ('progress','scheduled','repaired','replaced','out_of_service','retired') then raise exception 'Choose an action and enter a note.';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_department::text||request::text,0));
 select * into rec from firehouse.crew_action_receipts where department_id=p_department and request_id=request;
 if found then if rec.actor<>p_actor or rec.input<>j then raise exception 'Save reference already used.';end if;return true;end if;
 select * into w from public.inventory_work_orders where department_id=p_department and id=(j->>'id')::uuid for update;
 if not found or md5(to_jsonb(w)::text)<>j->>'version' then raise exception 'This write-up changed. Reload and review before saving.';end if;
 if not p_manage and (not firehouse.crew_current_employee(p_employee) or not exists(select 1 from firehouse.crew_groups g join firehouse.crew_group_members m on g.id=m.group_id and g.department_id=m.department_id
  where g.department_id=p_department and g.active and m.employee_id=p_employee and op=any(g.actions) and g.topics&&firehouse.crew_topics(p_department,w.equipment_id,'{}',w.stock_item_id))) then raise exception 'Your group does not allow this action.';end if;
 if w.status::text in ('closed','completed','cancelled') then raise exception 'This write-up is closed. Open its repair history for review.';end if;
 if op in ('out_of_service','retired','replaced') then
  select * into item from public.inventory_equipment where department_id=p_department and id=w.equipment_id and retired_at is null for update;
  if not found then raise exception 'Choose a write-up linked to an active inventory item.';end if;
  if op='retired' and exists(select 1 from public.inventory_equipment where department_id=p_department and parent_equipment_id=item.id and retired_at is null) then raise exception 'Move the saved contents out of this container first.';end if;
  if op='replaced' then
   select * into replacement from public.inventory_equipment where department_id=p_department and id=(j->>'replacement')::uuid and retired_at is null and service_status='in_service' for update;
   if not found or replacement.id=item.id or replacement.apparatus_id<>item.apparatus_id or replacement.equipment_category<>item.equipment_category or replacement.scba_asset_kind is distinct from item.scba_asset_kind then raise exception 'Choose a compatible, saved replacement on this apparatus.';end if;
   note:=note||' · Replacement: '||replacement.name||' ['||replacement.id||']';
  end if;
  update public.inventory_equipment set service_status=case when op='retired' then 'retired' else 'out_of_service' end,
   retired_at=case when op='retired' then now() else retired_at end,retired_by=case when op='retired' then p_actor else retired_by end,
   retirement_reason=case when op='retired' then note else retirement_reason end,service_notes=note,updated_at=now() where department_id=p_department and id=item.id;
 end if;
 update public.inventory_work_orders set
  status=case when op in ('repaired','replaced') then 'completed' when op in ('scheduled','progress') then 'in_progress' else status end,
  due_at=case when op='scheduled' then (j->>'scheduledAt')::timestamptz else due_at end,
  closed_at=case when op in ('repaired','replaced') then now() else closed_at end,
  resolution_notes=case when op in ('repaired','replaced') then note else resolution_notes end,
  closed_by=case when op in ('repaired','replaced') then p_actor else closed_by end,
  crew_log=coalesce(crew_log,'[]')||jsonb_build_array(jsonb_build_object('by',p_actor,'at',now(),'action',op,'note',note,'scheduledAt',j->>'scheduledAt','replacement',j->>'replacement'))
 where department_id=p_department and id=w.id;
 insert into firehouse.crew_action_receipts values(p_department,request,p_actor,j);
 return true;
end $$;

-- Membership and delivery are rechecked at send time, including ended employment,
-- removed access, disabled groups, preferences, account links and device opt-out.
create function firehouse.crew_recipient(p_department uuid,p_employee text,p_user uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.departments d,auth.users u
  join firehouse.employees e on e.id=firehouse.employee_id_for_login(u.email)
  left join firehouse.employee_profiles ep on ep.employee_id=e.id
  join firehouse.pay_scales ps on ps.id=e.pay_scale_id
  where d.id=p_department and d.slug='stickney-fire-department' and u.id=p_user and e.id=p_employee
   and firehouse.crew_current_employee(e.id) and u.deleted_at is null and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
   and (exists(select 1 from public.department_memberships m where m.department_id=p_department and m.user_id=u.id and m.status='active') or exists(select 1 from public.platform_owners o where lower(o.email)=lower(u.email)))
   and coalesce((select effect='allow' from firehouse.employee_permission_overrides where employee_id=e.id and permission_key='inventory.view'),
    case when ep.is_admin=1 then true else (select allowed=1 from firehouse.rank_permissions where rank=ps.label and permission_key='inventory.view') end,true));
$$;
create function firehouse.crew_delivery_allowed(p_delivery firehouse.crew_deliveries) returns boolean
language sql stable security invoker set search_path='' as $$
 select firehouse.crew_recipient(p_delivery.department_id,p_delivery.employee_id,p_delivery.user_id)
 and exists(select 1 from firehouse.crew_events e join firehouse.crew_groups g on g.department_id=e.department_id and g.topics&&e.topics and e.kind=any(g.events)
  join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id
  left join firehouse.crew_group_preferences p on p.group_id=g.id and p.employee_id=m.employee_id and p.department_id=g.department_id
  where e.id=p_delivery.event_id and g.active and m.employee_id=p_delivery.employee_id and e.created_at>=m.joined_at
   and e.kind=any(coalesce(p.events,g.events)) and case when p_delivery.channel='email' then coalesce(p.email,false) else coalesce(p.push,true) end)
 and (p_delivery.channel='email' or exists(select 1 from firehouse.push_subscriptions s where s.id=p_delivery.subscription_id and s.user_id=p_delivery.user_id::text and s.department_id=p_delivery.department_id::text and s.active=1));
$$;

create function firehouse.crew_plan_overdue() returns void language plpgsql security invoker set search_path='' as $$
declare row record; today date:=(now() at time zone 'America/Chicago')::date;
begin
 -- One digest per topic/day. Existing pending work remains visible without a blast per old item.
 for row in
  with due as (
   select w.department_id,tag from public.inventory_work_orders w cross join lateral unnest(firehouse.crew_topics(w.department_id,w.equipment_id,'{}',w.stock_item_id)) tag
    where w.due_at<now() and w.status::text not in ('closed','completed','cancelled')
   union all
   select e.department_id,tag from public.inventory_equipment e cross join lateral unnest(firehouse.crew_topics(e.department_id,e.id)) tag
    where e.retired_at is null and (e.expiration_date<today or e.hydro_due_date<today or (e.last_serviced_date+(e.service_interval_months||' months')::interval)::date<today)
   union all
   select s.department_id,tag
    from public.inventory_inspection_schedules s cross join lateral unnest(coalesce((select array_agg(distinct topic) from public.inventory_equipment e cross join lateral unnest(firehouse.crew_topics(e.department_id,e.id))topic where e.department_id=s.department_id and e.apparatus_id=s.apparatus_id and e.retired_at is null and s.check_type=any(e.check_types)),array[case when s.check_type='air_pack' then 'airpacks' when s.check_type='drug' then 'ems' else 'vehicle' end]))tag
    where s.active and s.day_of_week=extract(dow from today)
     and s.end_time<(now() at time zone 'America/Chicago')::time
     and not exists(select 1 from public.inventory_checks c where c.department_id=s.department_id and c.apparatus_id=s.apparatus_id and c.check_type=s.check_type and c.status='completed' and (c.completed_at at time zone 'America/Chicago')::date=today)
  ) select department_id,tag,count(*) total from due where exists(select 1 from firehouse.crew_group_members m join firehouse.crew_groups g on g.id=m.group_id where g.department_id=due.department_id and g.active) group by department_id,tag
 loop
  perform firehouse.crew_event(row.department_id,'overdue:'||today||':'||row.tag,'overdue',array[row.tag],'Overdue '||row.tag||' work',row.total||' saved checks, repairs or service items need attention.',null,'overdue');
 end loop;
end $$;

create function firehouse.crew_enqueue() returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 perform firehouse.crew_plan_overdue();
 insert into firehouse.crew_deliveries(department_id,event_id,employee_id,user_id,channel,subscription_id)
 select distinct e.department_id,e.id,m.employee_id,u.id,c.channel,coalesce(s.id,'') from firehouse.crew_events e
 join firehouse.crew_groups g on g.department_id=e.department_id and g.active and g.topics&&e.topics and e.kind=any(g.events)
 join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id and e.created_at>=m.joined_at
 join auth.users u on firehouse.employee_id_for_login(u.email)=m.employee_id
 left join firehouse.crew_group_preferences p on p.group_id=g.id and p.employee_id=m.employee_id and p.department_id=g.department_id
 cross join (values('push'),('email'))c(channel)
 left join firehouse.push_subscriptions s on c.channel='push' and s.user_id=u.id::text and s.department_id=e.department_id::text and s.active=1
 where e.created_at>now()-interval '23 hours' and firehouse.crew_recipient(e.department_id,m.employee_id,u.id)
  and e.kind=any(coalesce(p.events,g.events)) and case when c.channel='email' then coalesce(p.email,false) else coalesce(p.push,true) and s.id is not null end
 on conflict do nothing;
 get diagnostics n=row_count;return n;
end $$;

create function firehouse.crew_claim(p_email_ready boolean,p_push_ready boolean) returns setof jsonb
language plpgsql security invoker set search_path='' as $$
declare d firehouse.crew_deliveries%rowtype; e firehouse.crew_events%rowtype; s firehouse.push_subscriptions%rowtype;
begin
 update firehouse.crew_deliveries pending set state='discarded' where state in ('pending','leased') and
  ((select created_at from firehouse.crew_events where id=pending.event_id)<now()-interval '23 hours' or not firehouse.crew_delivery_allowed(pending));
 for d in select * from firehouse.crew_deliveries where (state='pending' or (state='leased' and lease_until<now()))
  and retry_at<=now() and attempts<5 and ((channel='email' and p_email_ready) or (channel='push' and p_push_ready)) order by retry_at limit 30 for update skip locked
 loop
  d.lease:=gen_random_uuid();
  update firehouse.crew_deliveries set state='leased',lease=d.lease,lease_until=now()+interval '2 minutes',attempts=attempts+1 where id=d.id;
  select * into e from firehouse.crew_events where id=d.event_id;
  select * into s from firehouse.push_subscriptions where id=d.subscription_id;
  return next jsonb_build_object('id',d.id,'lease',d.lease,'channel',d.channel,'eventId',e.id,'title',e.title,'body',e.detail,
   'email',(select email from auth.users where id=d.user_id),'endpoint',s.endpoint,'p256dh',s.p256dh,'auth',s.auth,'ttl',3600);
 end loop;
end $$;
create function firehouse.crew_finish(p_encoded text) returns boolean language plpgsql security invoker set search_path='' as $$
declare j jsonb; d firehouse.crew_deliveries%rowtype; code integer;
begin
 for j in select value from jsonb_array_elements(convert_from(decode(p_encoded,'base64'),'UTF8')::jsonb) loop
  select * into d from firehouse.crew_deliveries where id=(j->>'id')::uuid and lease=(j->>'lease')::uuid and state='leased' for update;
  if not found then continue;end if;code:=(j->>'status')::integer;
  update firehouse.crew_deliveries set state=case when code between 200 and 299 then 'accepted' when attempts>=5 or code between 400 and 499 and code not in (408,429) then 'failed' else 'pending' end,
    status=code,retry_at=now()+interval '5 minutes',lease_until=null where id=d.id;
  if d.channel='push' and code in (404,410) then update firehouse.push_subscriptions set active=0,updated_at=now()::text where id=d.subscription_id and user_id=d.user_id::text and department_id=d.department_id::text;end if;
 end loop;return true;
end $$;

-- Revoke default function EXECUTE. No new browser SQL or table access is granted.
do $$ declare r record; begin
 for r in select oid::regprocedure name from pg_proc where pronamespace='firehouse'::regnamespace and proname like 'crew\_%' escape '\' loop
  execute format('revoke all on function %s from public,anon,authenticated',r.name);
 end loop;
end $$;
