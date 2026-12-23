-- Preserve the archived 1201 daily row. Its active cab inventory item can
-- use the standard daily response and the full Form 458 on weekly checks.
alter table public.inventory_equipment add column daily_meter_role text
  check (daily_meter_role in ('first_out','always'));

do $$
declare
  dept constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('engine-weekly:' || dept::text,0));
  if not exists (select 1 from public.inventory_engine_weekly_roles
    where department_id=dept and first_out in ('1201','1203')) then
    raise exception 'Confirm first-out engine before enabling daily meters';
  end if;
  update public.inventory_equipment e
    set daily_meter_role=case when a.name='1204' then 'always' else 'first_out' end,
        check_types=case when a.name='1201' then array_append(e.check_types,'daily') else e.check_types end,
        updated_at=now()
    from public.inventory_apparatus_profiles a, public.inventory_compartments c
    where e.department_id=dept and a.department_id=dept and c.department_id=dept
      and a.id=e.apparatus_id and c.id=e.compartment_id and c.apparatus_id=a.id and c.label='Cab'
      and e.retired_at is null and e.response_type='pass_fail'
      and ((a.name='1201' and e.id='73f50dda-16c8-469b-869c-70079b3ea35b'
        and e.source_key='form-248-022' and e.name='5 gas meter (fully charged)'
        and e.meter_template is not null and e.weekly_engine_role='frontline'
        and e.check_types @> array['weekly','inventory'] and not ('daily'=any(e.check_types)))
        or (e.name='5 gas meter - fully charged' and 'daily'=any(e.check_types) and (
          (a.name='1203' and e.id='c26b338d-32b9-454a-bb6c-56d196697c2b' and e.source_key='form-254-017')
          or (a.name='1204' and e.id='367cb6e1-f076-494d-82bd-15a1e1a9310a' and e.source_key='form-431-020'))));
  get diagnostics n=row_count;
  if n<>3 then raise exception 'Review the three daily meter assignments'; end if;
end $$;

CREATE OR REPLACE FUNCTION public.inventory_start_check_atomic(
  p_department uuid, p_apparatus uuid, p_type text, p_shift text, p_equipment uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  check_id uuid;
  inserted_count integer;
  engine_name text;
  lead_engine text;
  engine_role text;
  expected_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT private.inventory_can_write(p_department) THEN
    RAISE EXCEPTION 'Inventory writing permission required' USING ERRCODE = '42501';
  END IF;
  IF p_type IS NULL OR p_type NOT IN ('daily', 'weekly', 'inventory', 'drug') THEN
    RAISE EXCEPTION 'Choose a supported apparatus check';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.inventory_apparatus_profiles
    WHERE department_id = p_department AND id = p_apparatus
  ) THEN
    RAISE EXCEPTION 'Choose a saved department apparatus';
  END IF;
  IF p_type IN ('daily', 'weekly') AND EXISTS (
    SELECT 1 FROM public.department_apparatus
    WHERE department_id = p_department AND id = p_apparatus AND status = 'out_of_service'
  ) THEN
    RAISE EXCEPTION 'This apparatus is Out of Service';
  END IF;
  IF COALESCE(cardinality(p_equipment), 0) = 0 THEN
    RAISE EXCEPTION 'The checklist has no configured items';
  END IF;

  -- Serialize role selection with starting either engine's daily or weekly check.
  IF p_type IN ('daily','weekly') THEN
    SELECT name INTO engine_name FROM public.inventory_apparatus_profiles
      WHERE department_id = p_department AND id = p_apparatus;
    IF engine_name IN ('1201', '1203') AND EXISTS (
      SELECT 1 FROM public.inventory_engine_weekly_roles WHERE department_id = p_department
    ) THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('engine-weekly:' || p_department::text, 0));
      SELECT first_out INTO lead_engine FROM public.inventory_engine_weekly_roles WHERE department_id = p_department;
      IF lead_engine IS NOT NULL THEN
        engine_role := CASE WHEN lead_engine = engine_name THEN 'frontline' ELSE 'reserve' END;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.inventory_checks (id, department_id, apparatus_id, shift_id, check_type, status, started_by, weekly_engine_role)
  VALUES (gen_random_uuid(), p_department, p_apparatus, p_shift, p_type, 'in_progress',
          COALESCE(NULLIF(auth.jwt() ->> 'email', ''), auth.uid()::text), CASE WHEN p_type='weekly' THEN engine_role END)
  ON CONFLICT (department_id, apparatus_id, check_type) WHERE status = 'in_progress'
  DO NOTHING RETURNING id INTO check_id;
  IF check_id IS NULL THEN
    SELECT id INTO check_id FROM public.inventory_checks
    WHERE department_id = p_department AND apparatus_id = p_apparatus
      AND check_type = p_type AND status = 'in_progress';
    IF check_id IS NULL THEN
      RAISE EXCEPTION 'The other check changed. Refresh before trying again';
    END IF;
    RETURN jsonb_build_object('checkId', check_id, 'resumed', true);
  END IF;

  -- Validate every supplied ID before filtering by the role. The caller still applies
  -- per-item recurrence, and the role can change between the read and this transaction.
  SELECT count(*) INTO expected_count FROM public.inventory_equipment equipment
  WHERE equipment.department_id = p_department AND equipment.apparatus_id = p_apparatus
    AND equipment.retired_at IS NULL AND p_type = ANY(equipment.check_types)
    AND equipment.id = ANY(p_equipment);
  IF expected_count <> cardinality(p_equipment) THEN
    RAISE EXCEPTION 'Checklist setup changed. Refresh before trying again';
  END IF;

  IF p_type='daily' AND engine_role IS NULL AND EXISTS (
    SELECT 1 FROM public.inventory_equipment e
    WHERE e.department_id=p_department AND e.apparatus_id=p_apparatus AND e.retired_at IS NULL
      AND e.daily_meter_role='first_out' AND 'daily'=ANY(e.check_types)
  ) THEN
    RAISE EXCEPTION 'Checklist setup changed. Confirm the first-out engine before starting';
  END IF;

  INSERT INTO public.inventory_check_items (id, department_id, check_id, equipment_id, result)
  SELECT gen_random_uuid(), p_department, check_id, equipment.id, 'pending'
  FROM public.inventory_equipment equipment
  WHERE equipment.department_id = p_department AND equipment.apparatus_id = p_apparatus
    AND equipment.retired_at IS NULL AND p_type = ANY(equipment.check_types)
    AND (equipment.id = ANY(p_equipment)
      OR (p_type='daily' AND equipment.daily_meter_role IS NOT NULL))
    AND (p_type <> 'daily' OR equipment.daily_meter_role IS DISTINCT FROM 'first_out' OR engine_role='frontline')
    AND (p_type <> 'weekly' OR equipment.weekly_engine_role IS NULL OR equipment.weekly_engine_role = engine_role);
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count = 0 THEN
    RAISE EXCEPTION 'Checklist setup changed. Refresh before trying again';
  END IF;
  RETURN jsonb_build_object('checkId', check_id, 'resumed', false);
END $$;

REVOKE ALL ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) TO authenticated;

-- Return only meter status. An open check always uses its saved item set,
-- even when the engines have swapped roles since it was started.
create view public.inventory_meter_status with (security_invoker=true) as
select e.department_id,e.apparatus_id,k.check_type,null::uuid as check_id,'due'::text as result
from public.inventory_equipment e
join public.inventory_apparatus_profiles a on a.department_id=e.department_id and a.id=e.apparatus_id
left join public.inventory_engine_weekly_roles r on r.department_id=e.department_id
cross join (values ('daily'),('weekly')) k(check_type)
where e.retired_at is null and k.check_type=any(e.check_types)
  and ((k.check_type='daily' and (e.daily_meter_role='always'
      or (e.daily_meter_role='first_out' and a.name=r.first_out)))
    or (k.check_type='weekly' and e.meter_template is not null
      and (e.weekly_engine_role is null or e.weekly_engine_role=case
        when a.name=r.first_out then 'frontline' when r.first_out is not null then 'reserve' end)))
union all
select c.department_id,c.apparatus_id,c.check_type,c.id,i.result
from public.inventory_checks c
join public.inventory_check_items i on i.department_id=c.department_id and i.check_id=c.id
join public.inventory_equipment e on e.department_id=i.department_id and e.id=i.equipment_id
where c.status='in_progress' and ((c.check_type='daily' and e.daily_meter_role is not null)
  or (c.check_type='weekly' and i.meter_template is not null));

revoke all on public.inventory_meter_status from public, anon, authenticated;
grant select on public.inventory_meter_status to authenticated;
