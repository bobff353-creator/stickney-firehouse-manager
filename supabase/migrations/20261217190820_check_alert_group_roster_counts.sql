-- Use the Employees group roster for assigned counts. Sign-in eligibility only limits alert access.
create or replace function firehouse.check_alert_setup(d uuid, manager boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  with eligible as materialized (
    select distinct firehouse.employee_id_for_login(u.email) as id from auth.users u
    where firehouse.crew_recipient(d,firehouse.employee_id_for_login(u.email),u.id)
  )
  select jsonb_build_object(
    'groups',coalesce((select jsonb_agg(jsonb_build_object(
      'id',g.id,'name',g.name,'assigned',counts.assigned,'eligible',counts.eligible,'names',case when manager then counts.names end
    ) order by g.name) from firehouse.crew_groups g cross join lateral (
      select count(*) as assigned,count(eligible.id) as eligible,
        array_agg(e.name order by e.name) filter (where eligible.id is not null) as names
      from firehouse.crew_group_members m left join eligible on eligible.id=m.employee_id
      left join firehouse.employees e on e.id=eligible.id
      where m.department_id=d and m.group_id=g.id
    ) counts where g.department_id=d and g.active),'[]'::jsonb),
    'defaults',coalesce((select jsonb_object_agg(scope,jsonb_build_object('version',version,'rule',rule))
      from firehouse.check_alert_defaults where department_id=d),'{}'::jsonb)
  )
$$;
revoke all on function firehouse.check_alert_setup(uuid,boolean) from public, anon, authenticated;
