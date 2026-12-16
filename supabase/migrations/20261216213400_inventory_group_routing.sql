-- Configuration only. No changes to checks, inventory, staff, preferences or prior events.
create table firehouse.crew_item_routes (
 department_id uuid not null references public.departments(id),
 kind text not null check(kind in ('equipment','stock')),
 item_id uuid not null,
 group_id uuid,
 revision bigint not null default 1,
 changed_by text not null,
 changed_at timestamptz not null default now(),
 primary key(department_id,kind,item_id),
 foreign key(department_id,group_id) references firehouse.crew_groups(department_id,id)
);
alter table firehouse.crew_item_routes enable row level security;
revoke all on firehouse.crew_item_routes from public, anon, authenticated;

-- Allow a group to handle only the items explicitly assigned to it, with no broad topic.
alter table firehouse.crew_groups add constraint crew_group_known_topics
 check(topics <@ array['vehicle','ems','tools','radios','airpacks','gear','other']);
alter table firehouse.crew_groups drop constraint crew_groups_topics_check;

-- An explicit owner is exclusive, even if several groups subscribe to the same topic.
create function firehouse.crew_group_keys(g firehouse.crew_groups) returns text[]
language sql immutable security invoker set search_path='' as $$
 select array_append(g.topics,'group:'||g.id::text);
$$;

-- Stickney defaults. Word boundaries distinguish radios from unrelated text,
-- medical suction from hard suction hose, and needles from needle nose pliers.
create function firehouse.crew_item_topic(label text,place text,category text,scba boolean,checks text[],categories text[])
returns text language sql immutable security invoker set search_path='' as $$
 select case
 when 'air_pack'=any(categories) then 'airpacks'
 when label ~ '\mradios?\M' then 'radios'
 when category='air_pack' or scba or 'air_pack'=any(checks)
   or label ~ '\m(s[. -]*c[. -]*b[. -]*a|air[ -]*packs?|r[. -]*i[. -]*t[. -]*(bags?|packs?|paks?)|rapid intervention (bags?|packs?))\M'
   or place ~ '\m(scba|r[. -]*i[. -]*t[. -]*(bag|pack|pak))\M' then 'airpacks'
 when category='vehicle' or 'vehicle'=any(categories) then 'vehicle'
 when 'drug'=any(checks) or 'drug'=any(categories)
   or place ~ '\m(ems|medical|medication|jump bag|oxygen|trauma|linen cabinet|cot)\M'
   or label ~ '\m(ems|medical|medication|drug|pharmacopeia|trauma|triage|aed|defibrillator|cardiac|ecg|ekg|cpr|bp cuffs?|blood pressure|stethoscopes?|thermometer|oximeter|etco2|jump bag|first aid|pediatric|infant|pedi-wheel|broselow|ob kits?|baby bottle|antidote|albuterol|aspirin|atrovent|epinephrine|glucagon|glucometer|glucose|narcan|naloxone|zofran|insulin|saline|iv kits?|syringes?|needles?(?! nose)|lancets?|sharps|catheters?|iv start|tourniquets?|gauze|kerlix|dressings?|woundstop|bandages?|abdominal pads?|burn sheets?|arm slings?|hemostatic|cold packs?|hot packs?|sterile|nitrile|latex|n95|surgical|gowns?|biohazard|cavicide|opticide|exposure kits?|hand sanitizer|hydrogen peroxide|bacterial|viral filter)\M'
   or label ~ '\m(oxygen|o2|bvm[s]?|airways?|nasal|cannulas?|nrb|nebulizers?|i-gel|king tubes?|tube holders?|non-rebreather|yankauer|portable suction|handheld suction|suction (tubing|unit|canister|tips?|catheters?)|bite stick|lubricating jelly|cot|powercot|stretcher|stair ?chair|backboards?|c-collars?|splints?|spider straps?|head beds?|ked|mega mover|patient|restraints?|emesis|urinals?|bed pans?|body bags?|hipaa|refusal forms?|non-transport|run sheets?|involuntary admission|lvad|file for life|smo book|lifestar|ring cutter|safe haven|disposable blankets?)\M'
   then 'ems'
 else 'tools'
end;
$$;
revoke all on function firehouse.crew_item_topic(text,text,text,boolean,text[],text[]) from public,anon,authenticated;

create or replace function firehouse.crew_topics(p_department uuid,p_equipment uuid,p_categories text[] default '{}',p_stock uuid default null)
returns text[] language plpgsql stable security invoker set search_path='' as $$
declare owner_id uuid; topic text; stock_name text;
begin
 select group_id into owner_id from firehouse.crew_item_routes
 where department_id=p_department and kind=case when p_equipment is null then 'stock' else 'equipment' end
 and item_id=coalesce(p_equipment,p_stock);
 if owner_id is not null then return array['group:'||owner_id::text]; end if;
 if p_equipment is not null then
  select firehouse.crew_item_topic(lower(e.name),lower(concat_ws(' ',c.label,parent.name)),
    e.equipment_category,e.scba_asset_kind is not null,e.check_types,p_categories)
  into topic from public.inventory_equipment e
  left join public.inventory_compartments c on c.department_id=e.department_id and c.id=e.compartment_id
  left join public.inventory_equipment parent on parent.department_id=e.department_id and parent.id=e.parent_equipment_id
  where e.department_id=p_department and e.id=p_equipment;
  return array[coalesce(topic,'other')];
 end if;
 if p_stock is not null then
  select lower(name) into stock_name from public.inventory_stock_items where department_id=p_department and id=p_stock;
  if not found then return array['other']; end if;
 end if;
 return array[firehouse.crew_item_topic(stock_name,'',null,false,'{}',p_categories)];
end $$;

-- Keep the original issue's equipment and category when a repair only links the issue.
create function firehouse.crew_work_topics(w public.inventory_work_orders) returns text[]
language sql stable security invoker set search_path='' as $$
 select firehouse.crew_topics(w.department_id,coalesce(w.equipment_id,x.equipment_id),
        case when w.equipment_id is null then x.issue_categories else '{}' end,w.stock_item_id)
 from (select 1) one left join public.inventory_readiness_exceptions x
 on x.department_id=w.department_id and x.id=w.linked_exception_id;
$$;

-- The revision detects item moves, changes of identity or concurrent reassignment.
create function firehouse.crew_route_list(p_department uuid)
returns table(kind text,id uuid,name text,apparatus text,location text,identifier text,checks text[],
              owner uuid,topic text,version text,issues bigint)
language sql stable security invoker set search_path='' as $$
 with items as (
 select 'equipment'::text kind,e.id,e.name,a.name apparatus,concat_ws(' · ',c.label,parent.name) location,
   coalesce(nullif(e.asset_number,''),nullif(e.serial_number,''),nullif(e.barcode,''),e.sku) identifier,
   e.check_types checks, e.updated_at::text stamp,
   (firehouse.crew_topics(e.department_id,e.id))[1] topic
 from public.inventory_equipment e
 left join public.inventory_apparatus_profiles a on a.department_id=e.department_id and a.id=e.apparatus_id
 left join public.inventory_compartments c on c.department_id=e.department_id and c.id=e.compartment_id
 left join public.inventory_equipment parent on parent.department_id=e.department_id and parent.id=e.parent_equipment_id
 where e.department_id=p_department and e.retired_at is null
 union all
 select 'stock',s.id,s.name,'Stock','',coalesce(s.sku,s.barcode),'{}',md5(to_jsonb(s)::text),
  (firehouse.crew_topics(s.department_id,null,'{}',s.id))[1]
 from public.inventory_stock_items s where s.department_id=p_department
 ), problems as (
 select equipment_id,count(*) n from public.inventory_readiness_exceptions
 where department_id=p_department and status::text <> 'resolved' group by equipment_id
 )
 select i.kind,i.id,i.name,i.apparatus,i.location,i.identifier,i.checks,r.group_id,i.topic,
  md5(jsonb_build_array(i.id,i.kind,i.stamp,i.name,i.apparatus,i.location,i.identifier,i.topic,r.revision)::text),
  coalesce(p.n,0)
 from items i
 left join firehouse.crew_item_routes r on r.department_id=p_department and r.kind=i.kind and r.item_id=i.id
 left join problems p on i.kind='equipment' and p.equipment_id=i.id;
$$;

create function firehouse.crew_assign_items(p_department uuid,p_actor text,p_employee text,p_manage boolean,p_encoded text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare j jsonb:=convert_from(decode(p_encoded,'base64'),'UTF8')::jsonb;
 target uuid:=(j->>'groupId')::uuid; request uuid:=(j->>'requestId')::uuid;
 receipt firehouse.crew_action_receipts%rowtype; n int:=jsonb_array_length(j->'items'); matched int;
begin
 if p_manage is not true or nullif(p_actor,'') is null or not exists(
   select 1 from public.departments where id=p_department and slug='stickney-fire-department'
 ) then raise exception 'Inventory and employee management required.'; end if;
 if j->>'action' is distinct from 'assign' or not j?'groupId' or request is null or coalesce(n,0) not between 1 and 200 then
   raise exception 'Review the selection.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_department::text||request::text,0));
 select * into receipt from firehouse.crew_action_receipts where department_id=p_department and request_id=request;
 if found then
  if receipt.actor<>p_actor or receipt.input<>j then raise exception 'Save reference already used.';end if;
  return true;
 end if;
 if target is not null then
  perform 1 from firehouse.crew_groups where department_id=p_department and id=target and active
   and version=(j->>'groupVersion')::int for share;
  if not found then raise exception 'Review the group.'; end if;
 end if;
 -- Serialize overlapping batches, including first assignments, in a stable order.
 perform 1 from public.inventory_equipment e where e.department_id=p_department
 and e.id in (select (v->>'id')::uuid from jsonb_array_elements(j->'items') v where v->>'kind'='equipment')
 order by e.id for update;
 perform 1 from public.inventory_stock_items s where s.department_id=p_department
 and s.id in (select (v->>'id')::uuid from jsonb_array_elements(j->'items') v where v->>'kind'='stock')
 order by s.id for update;
 select count(distinct (i.kind,i.id)) into matched from firehouse.crew_route_list(p_department) i
 join jsonb_to_recordset(j->'items') v(kind text,id uuid,version text) using(kind,id,version);
 if matched<>n then raise exception 'Inventory or assignment changed. Review the selection.';end if;
 insert into firehouse.crew_item_routes(department_id,kind,item_id,group_id,changed_by)
 select p_department,v.kind,v.id,target,p_actor from jsonb_to_recordset(j->'items') v(kind text,id uuid)
 on conflict(department_id,kind,item_id) do update set group_id=excluded.group_id,
  revision=firehouse.crew_item_routes.revision+1,changed_by=p_actor,changed_at=now();
 insert into firehouse.crew_action_receipts(department_id,request_id,actor,input) values(p_department,request,p_actor,j);
 return true;
end $$;

revoke all on function firehouse.crew_group_keys(firehouse.crew_groups),
 firehouse.crew_work_topics(public.inventory_work_orders), firehouse.crew_route_list(uuid),
 firehouse.crew_assign_items(uuid,text,text,boolean,text) from public,anon,authenticated;

create or replace function firehouse.crew_inventory_changed() returns trigger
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
  title:=case when kind='repair' then 'Deficiency resolved' when j->>'result'='missing' then 'Missing inventory item' else 'Apparatus deficiency' end;
  detail:=concat_ws(' · ',(select name from public.inventory_apparatus_profiles where department_id=d and id=(j->>'apparatus_id')::uuid),
   (select name from public.inventory_equipment where department_id=d and id=eq),replace(j->>'result','_',' '),nullif(j->>'notes',''));
 elsif tg_table_name='inventory_work_orders' then
  if tg_op='INSERT' and j->>'linked_exception_id' is not null then return new;end if;
  if tg_op='UPDATE' and (j->'status',j->'due_at',j->'crew_log',j->'verification',j->'resolution_notes',j->'assigned_employee_ids') is not distinct from (oldj->'status',oldj->'due_at',oldj->'crew_log',oldj->'verification',oldj->'resolution_notes',oldj->'assigned_employee_ids') then return new;end if;
  topics:=firehouse.crew_work_topics(new);
  kind:='repair';title:='Repair '||replace(j->>'status','_',' ');detail:=j->>'summary';
 elsif tg_table_name='inventory_scba_check_entries' then
  if (j->>'result') is distinct from 'failed' and (oldj->>'result') is distinct from 'failed' then return new;end if;
  if tg_op='UPDATE' and (j->'result',j->'notes') is not distinct from (oldj->'result',oldj->'notes') then return new;end if;
  kind:=case when j->>'result'='failed' then 'deficiency' else 'repair' end;
  topics:=firehouse.crew_topics(d,eq,array['air_pack']);title:=case when kind='deficiency' then 'Airpack check issue' else 'Airpack check corrected' end;detail:=j->>'notes';
 elsif tg_table_name='inventory_checks' then
  if j->>'status'<>'completed' or (tg_op='UPDATE' and oldj->>'status'='completed') then return new;end if;
  kind:='check';title:='Apparatus check completed';detail:=replace(j->>'check_type','_',' ')||' check';
  select array_agg(distinct tag) into topics from public.inventory_check_items c cross join lateral unnest(firehouse.crew_topics(d,c.equipment_id,array[j->>'check_type'])) tag where c.department_id=d and c.check_id=new.id;
  if j->>'check_type'='air_pack' then
   select array_agg(distinct tag) into topics from (
    select unnest(topics) tag
    union all
    select unnest(firehouse.crew_topics(d,s.equipment_id,array['air_pack'])) from public.inventory_scba_check_entries s
     where s.department_id=d and s.check_id=new.id
   ) matched;
  end if;
  topics:=coalesce(topics,firehouse.crew_topics(d,null,array[j->>'check_type']));
 elsif tg_table_name='inventory_equipment' then
  eq:=new.id;kind:='inventory';title:=case when tg_op='INSERT' then 'Inventory item added' when j->>'retired_at' is not null then 'Item removed from active inventory' when j->>'service_status'='in_service' and oldj->>'service_status' is distinct from 'in_service' then 'Item returned to service' else 'Inventory item updated' end;detail:=j->>'name';
  if tg_op='UPDATE' and (j->'service_status',j->'retired_at',j->'name',j->'apparatus_id',j->'quantity_required',j->'compartment_id') is not distinct from (oldj->'service_status',oldj->'retired_at',oldj->'name',oldj->'apparatus_id',oldj->'quantity_required',oldj->'compartment_id') then return new;end if;
 else
  kind:='inventory';
  topics:=firehouse.crew_topics(d,null,'{}',case when tg_table_name='inventory_stock_items' then new.id else (j->>'stock_item_id')::uuid end);
  title:='Stock updated';detail:=coalesce(j->>'reason',j->>'name',j->>'transaction_type');
 end if;
 topics:=coalesce(topics,firehouse.crew_topics(d,eq,cats,nullif(j->>'stock_item_id','')::uuid));
 if cardinality(topics)=0 then topics:=array['other'];end if;
 perform firehouse.crew_event(d,tg_table_name||':'||new.id||':'||md5(j::text),kind,topics,title,detail,new.id,tg_table_name);
 return new;
end $$;

create or replace function firehouse.crew_workspace(p_department uuid,p_employee text,p_manage boolean) returns jsonb
language sql security invoker set search_path='' as $$
 select jsonb_build_object(
 'routes',case when p_manage then coalesce((select jsonb_agg(to_jsonb(i) order by i.name,i.apparatus,i.id)
   from firehouse.crew_route_list(p_department) i),'[]'::jsonb) end,
 'groups',coalesce((select jsonb_agg(to_jsonb(g)||jsonb_build_object('members',array(select employee_id from firehouse.crew_group_members m where m.group_id=g.id and m.department_id=p_department),'preference',(select to_jsonb(p) from firehouse.crew_group_preferences p where p.group_id=g.id and p.employee_id=p_employee and p.department_id=p_department))) from firehouse.crew_groups g where g.department_id=p_department and (p_manage or exists(select 1 from firehouse.crew_group_members m where m.group_id=g.id and m.employee_id=p_employee))),'[]'::jsonb),
 'employees',case when p_manage and exists(select 1 from public.departments where id=p_department and slug='stickney-fire-department') then coalesce((
   with linked as materialized (
    select u.id,firehouse.employee_id_for_login(u.email) employee_id from auth.users u
    where exists(select 1 from public.department_memberships dm where dm.department_id=p_department and dm.user_id=u.id and dm.status='active')
       or exists(select 1 from public.platform_owners o where lower(o.email)=lower(u.email))
   ), eligible as materialized (
    select l.employee_id,bool_or(exists(select 1 from firehouse.push_subscriptions s
     where s.department_id=p_department::text and s.user_id=l.id::text and s.active=1)) device
    from linked l where l.employee_id is not null and firehouse.crew_recipient(p_department,l.employee_id,l.id)
    group by l.employee_id
   )
   select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'eligible',a.employee_id is not null,'device',coalesce(a.device,false)))
   from firehouse.employees e left join eligible a on a.employee_id=e.id where firehouse.crew_current_employee(e.id)
  ),'[]'::jsonb) else '[]'::jsonb end,
 'work',coalesce((select jsonb_agg(to_jsonb(w)) from (select w.id,w.apparatus_id,w.equipment_id,w.summary,w.status,w.due_at,w.verification,w.crew_log,w.resolution_notes,
   firehouse.crew_work_topics(w) topics,
   md5(to_jsonb(w)::text) version,
   (select name from public.inventory_apparatus_profiles where department_id=p_department and id=w.apparatus_id) apparatus,
   (select name from public.inventory_equipment where department_id=p_department and id=w.equipment_id) equipment
   from public.inventory_work_orders w where w.department_id=p_department and
    (p_manage or exists(select 1 from firehouse.crew_groups g join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id
     where g.department_id=p_department and g.active and m.employee_id=p_employee and firehouse.crew_group_keys(g)&&firehouse.crew_work_topics(w)))
   order by w.opened_at desc limit 100) w),'[]'::jsonb),
 'updates',coalesce((select jsonb_agg(to_jsonb(e)) from (select e.id,e.kind,e.topics,e.title,e.detail,e.created_at from firehouse.crew_events e where e.department_id=p_department and
   (p_manage or exists(select 1 from firehouse.crew_groups g join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id where g.department_id=p_department and g.active and m.employee_id=p_employee and firehouse.crew_group_keys(g)&&e.topics and e.kind=any(g.events)))
   order by e.created_at desc limit 40)e),'[]'::jsonb),
 'items',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'apparatus_id',apparatus_id,'equipment_category',equipment_category)) from public.inventory_equipment where department_id=p_department and retired_at is null and service_status='in_service'),'[]'::jsonb));
$$;

create or replace function firehouse.crew_update_work(p_department uuid,p_actor text,p_employee text,p_manage boolean,p_encoded text) returns boolean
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
  where g.department_id=p_department and g.active and m.employee_id=p_employee and op=any(g.actions) and firehouse.crew_group_keys(g)&&firehouse.crew_work_topics(w))) then raise exception 'Your group does not allow this action.';end if;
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

create or replace function firehouse.crew_delivery_allowed(p_delivery firehouse.crew_deliveries) returns boolean
language sql stable security invoker set search_path='' as $$
 select firehouse.crew_recipient(p_delivery.department_id,p_delivery.employee_id,p_delivery.user_id)
 and exists(select 1 from firehouse.crew_events e join firehouse.crew_groups g on g.department_id=e.department_id and firehouse.crew_group_keys(g)&&e.topics and e.kind=any(g.events)
  join firehouse.crew_group_members m on m.group_id=g.id and m.department_id=g.department_id
  left join firehouse.crew_group_preferences p on p.group_id=g.id and p.employee_id=m.employee_id and p.department_id=g.department_id
  where e.id=p_delivery.event_id and g.active and m.employee_id=p_delivery.employee_id and e.created_at>=m.joined_at
   and e.kind=any(coalesce(p.events,g.events)) and case when p_delivery.channel='email' then coalesce(p.email,false) else coalesce(p.push,true) end)
 and (p_delivery.channel='email' or exists(select 1 from firehouse.push_subscriptions s where s.id=p_delivery.subscription_id and s.user_id=p_delivery.user_id::text and s.department_id=p_delivery.department_id::text and s.active=1));
$$;

create or replace function firehouse.crew_plan_overdue() returns void language plpgsql security invoker set search_path='' as $$
declare row record; today date:=(now() at time zone 'America/Chicago')::date;
begin
 -- One digest per topic/day. Existing pending work remains visible without a blast per old item.
 for row in
  with due as (
   select w.department_id,tag from public.inventory_work_orders w cross join lateral unnest(firehouse.crew_work_topics(w)) tag
    where w.due_at<now() and w.status::text not in ('closed','completed','cancelled')
   union all
   select e.department_id,tag from public.inventory_equipment e cross join lateral unnest(firehouse.crew_topics(e.department_id,e.id)) tag
    where e.retired_at is null and (e.expiration_date<today or e.hydro_due_date<today or (e.last_serviced_date+(e.service_interval_months||' months')::interval)::date<today)
   union all
   select s.department_id,tag
    from public.inventory_inspection_schedules s cross join lateral unnest(coalesce((select array_agg(distinct topic) from public.inventory_equipment e cross join lateral unnest(firehouse.crew_topics(e.department_id,e.id))topic where e.department_id=s.department_id and e.apparatus_id=s.apparatus_id and e.retired_at is null and s.check_type=any(e.check_types)),array[case when s.check_type='air_pack' then 'airpacks' when s.check_type='drug' then 'ems' else 'tools' end]))tag
    where s.active and s.day_of_week=extract(dow from today)
     and s.end_time<(now() at time zone 'America/Chicago')::time
     and not exists(select 1 from public.inventory_checks c where c.department_id=s.department_id and c.apparatus_id=s.apparatus_id and c.check_type=s.check_type and c.status='completed' and (c.completed_at at time zone 'America/Chicago')::date=today)
  ) select department_id,tag,count(*) total from due where exists(select 1 from firehouse.crew_group_members m join firehouse.crew_groups g on g.id=m.group_id where g.department_id=due.department_id and g.active) group by department_id,tag
 loop
  perform firehouse.crew_event(row.department_id,'overdue:'||today||':'||row.tag,'overdue',array[row.tag],'Overdue work · '||coalesce((select g.name from firehouse.crew_groups g where g.department_id=row.department_id and 'group:'||g.id::text=row.tag),row.tag),row.total||' saved checks, repairs or service items need attention.',null,'overdue');
 end loop;
end $$;

create or replace function firehouse.crew_enqueue() returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 perform firehouse.crew_plan_overdue();
 insert into firehouse.crew_deliveries(department_id,event_id,employee_id,user_id,channel,subscription_id)
 select distinct e.department_id,e.id,m.employee_id,u.id,c.channel,coalesce(s.id,'') from firehouse.crew_events e
 join firehouse.crew_groups g on g.department_id=e.department_id and g.active and firehouse.crew_group_keys(g)&&e.topics and e.kind=any(g.events)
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
