-- No backfill. Unconfigured daily items use the existing form and location.
alter table public.inventory_equipment add column daily_setup jsonb;
alter table public.inventory_check_items add column daily_setup jsonb;

alter table public.inventory_equipment add constraint inventory_daily_setup_valid
check (daily_setup is null or coalesce((
  jsonb_typeof(daily_setup) = 'object'
  and daily_setup->>'section' in ('vehicle','pump','equipment','tools')
  and (
    daily_setup - 'section' = '{}'::jsonb
    or (
      daily_setup->>'section' = 'tools'
      and daily_setup - array['section','question','level'] = '{}'::jsonb
      and daily_setup->>'level' in ('fuel','battery','none')
      and jsonb_typeof(daily_setup->'question') = 'string'
      and char_length(btrim(daily_setup->>'question')) between 1 and 90
      and daily_setup->>'question' !~ E'[\\n\\r]'
      and response_type = 'pass_fail'
    )
  )
), false));

-- Only the equipment visible to the caller in the same rig and department
-- can supply settings. Never accept a checklist snapshot from the client.
create function public.inventory_daily_item_guard()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  outcome text;
  header text;
  suffix text;
  prefix text;
begin
  if tg_op = 'INSERT' then
    select e.daily_setup into new.daily_setup
    from public.inventory_checks c
    join public.inventory_equipment e on e.department_id = c.department_id
      and e.apparatus_id = c.apparatus_id and e.id = new.equipment_id
    where c.department_id = new.department_id and c.id = new.check_id and c.check_type = 'daily';
  elsif new.daily_setup is distinct from old.daily_setup
     or (old.daily_setup is not null and
       (new.department_id, new.check_id, new.equipment_id) is distinct from
       (old.department_id, old.check_id, old.equipment_id)) then
    raise exception 'Daily check settings are fixed when the check starts';
  end if;
  if new.daily_setup is null or not (new.daily_setup ? 'question') or new.result = 'pending' then
    return new;
  end if;

  outcome := case new.result
    when 'pass' then 'Pass' when 'failed' then 'Fail' when 'missing' then 'Missing'
    when 'damaged' then 'Damaged' when 'not_applicable' then 'N/A' end;
  header := split_part(coalesce(new.notes, ''), E'\n', 1);
  suffix := (new.daily_setup->>'question') || ': ' || outcome;
  if suffix is null or right(header, length(suffix)) <> suffix then
    raise exception 'Record the matching tool result';
  end if;
  prefix := left(header, length(header) - length(suffix));
  if prefix = '' and (new.result <> 'pass' or new.daily_setup->>'level' = 'none') then
    return new;
  end if;
  if (new.daily_setup->>'level' = 'fuel' and prefix ~ '^Fuel level: (Full|3/4|1/2|1/4|Empty) · $')
    or (new.daily_setup->>'level' = 'battery' and prefix ~ '^Battery charge: (Full|75%|50%|25%|Empty) · $') then
    return new;
  end if;
  raise exception 'Record a valid tool level before passing';
end;
$$;
revoke all on function public.inventory_daily_item_guard() from public, anon, authenticated;
create trigger inventory_guard_daily_item before insert or update on public.inventory_check_items
  for each row execute function public.inventory_daily_item_guard();
