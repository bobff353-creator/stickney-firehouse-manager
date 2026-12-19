-- Empty station locations are independent of lots and quantities. Existing lots keep their exact text.
create table public.inventory_supply_locations (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references public.departments(id) on delete restrict,
  name text not null check (name = btrim(name) and length(name) between 1 and 120
    and lower(name) <> 'all' and name !~ '[[:cntrl:]]'),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index inventory_supply_location_name on public.inventory_supply_locations
  (department_id, lower(regexp_replace(name, '[[:space:]]+', ' ', 'g')));
alter table public.inventory_supply_locations enable row level security;
revoke all on public.inventory_supply_locations from public, anon, authenticated;
grant select, insert(department_id, name) on public.inventory_supply_locations to authenticated;
create policy portal_server_boundary on public.inventory_supply_locations as restrictive for all to authenticated
  using ((select private.portal_server_request())) with check ((select private.portal_server_request()));
create policy supply_location_admin on public.inventory_supply_locations for select to authenticated
  using (private.inventory_can_admin(department_id) and private.portal_has_permission('inventory.setup.manage'));
create policy supply_location_add on public.inventory_supply_locations for insert to authenticated
  with check (private.inventory_can_admin(department_id) and private.portal_has_permission('inventory.setup.manage')
    and created_by = (select auth.uid()));

-- Never replace an existing profile. Fleet, inventory and the creation audit commit together.
create function public.inventory_add_apparatus(p_department uuid, p_id uuid, p_unit jsonb, p_device text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  title text := btrim(p_unit->>'name');
  kind text := btrim(p_unit->>'asset_type');
  unit public.department_apparatus%rowtype;
  profile public.inventory_apparatus_profiles%rowtype;
  linking boolean := coalesce((p_unit->>'link')::boolean, false);
begin
  if auth.uid() is null or private.inventory_can_admin(p_department) is not true
    or private.portal_has_permission('inventory.setup.manage') is not true
  then raise exception 'Setup permission required' using errcode='42501'; end if;
  if p_id is null or coalesce(length(title),0) not between 1 and 160 or coalesce(length(kind),0) not between 1 and 80
    or length(p_unit->>'vin') > 40 or length(p_unit->>'manufacturer') > 160 or length(p_unit->>'model') > 160
  then raise exception 'Invalid unit' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_department::text,731));
  select * into profile from public.inventory_apparatus_profiles where department_id=p_department and id=p_id;
  if found then
    if profile.name=title and profile.asset_type=kind
      and profile.vin is not distinct from nullif(p_unit->>'vin','')
      and profile.manufacturer is not distinct from nullif(p_unit->>'manufacturer','')
      and profile.model is not distinct from nullif(p_unit->>'model','')
      and profile.year is not distinct from nullif(p_unit->>'year','')::integer
    then return jsonb_build_object('id',p_id); end if;
    raise exception 'Profile already exists' using errcode='23505';
  end if;
  if exists(select from public.inventory_apparatus_profiles where department_id=p_department and lower(btrim(name))=lower(title))
    or exists(select from public.department_apparatus where department_id=p_department and id<>p_id
      and lower(title) in (lower(btrim(unit_name)),lower(btrim(call_sign))))
  then raise exception 'Duplicate apparatus' using errcode='23505'; end if;
  select * into unit from public.department_apparatus where department_id=p_department and id=p_id for update;
  if linking then
    if unit.id is null or title is distinct from btrim(coalesce(nullif(unit.unit_name,''),unit.call_sign))
      or kind is distinct from btrim(coalesce(nullif(unit.unit_type,''),'Not recorded'))
    then raise exception 'Fleet unit changed' using errcode='22023'; end if;
  else
    if unit.id is not null then raise exception 'Existing unit' using errcode='23505'; end if;
    insert into public.department_apparatus(id,department_id,unit_name,unit_type,call_sign,station,status,notes,created_by,updated_by)
      values(p_id,p_department,title,kind,title,(select name from public.departments where id=p_department),
        'in_service','',auth.uid(),auth.uid());
  end if;
  insert into public.inventory_apparatus_profiles(id,department_id,name,asset_type,vin,manufacturer,model,year)
    values(p_id,p_department,title,kind,nullif(p_unit->>'vin',''),nullif(p_unit->>'manufacturer',''),
      nullif(p_unit->>'model',''),nullif(p_unit->>'year','')::integer) returning * into profile;
  insert into public.inventory_audit_events(department_id,actor_id,actor_email,action,aggregate_type,aggregate_id,next_json,source_device)
    values(p_department,auth.uid(),coalesce(auth.jwt()->>'email',auth.uid()::text),'apparatus.created','apparatus',p_id::text,
      to_jsonb(profile),left(p_device,300));
  return jsonb_build_object('id',p_id);
end $$;
revoke all on function public.inventory_add_apparatus(uuid,uuid,jsonb,text) from public, anon;
grant execute on function public.inventory_add_apparatus(uuid,uuid,jsonb,text) to authenticated;
