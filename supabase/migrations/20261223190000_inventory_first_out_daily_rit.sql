-- The independent daily pressure check and the bag contents follow the same
-- engine order as the weekly RIT list. Do not change the inventory or air lists.
alter table public.inventory_equipment add column daily_first_out_only boolean not null default false;

do $$
declare
  dept constant uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
begin
  perform pg_advisory_xact_lock(hashtextextended('engine-weekly:' || dept::text,0));
  if not exists (select 1 from public.inventory_engine_weekly_roles
    where department_id=dept and first_out in ('1201','1203')) then
    raise exception 'Confirm first-out engine before enabling daily RIT checks';
  end if;

  update public.inventory_equipment e
    set daily_first_out_only=true, updated_at=now()
    from public.inventory_apparatus_profiles a
    where e.department_id=dept and a.department_id=dept and a.id=e.apparatus_id
      and a.name in ('1201','1203') and e.retired_at is null
      and (e.name='R.I.T. Bag' or (e.name='R.I.T. bag - cylinder at 4500 PSI'
           and ((a.name='1201' and e.source_key='form-256-020')
             or (a.name='1203' and e.source_key='form-254-020')))
        or exists (select 1 from public.inventory_equipment bag
          where bag.department_id=dept and bag.apparatus_id=a.id
            and bag.id=e.parent_equipment_id and bag.name='R.I.T. Bag'));

  if (select count(*) from public.inventory_equipment e where e.department_id=dept
    and e.daily_first_out_only and 'daily'=any(e.check_types)
    and e.source_key in ('form-256-020','form-254-020','engine-weekly:r.i.t. bag - 60 minute scba bottle')) <> 3
  then raise exception 'Review daily RIT equipment configuration'; end if;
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
      AND (e.daily_meter_role='first_out' OR e.daily_first_out_only) AND 'daily'=ANY(e.check_types)
  ) THEN
    RAISE EXCEPTION 'Checklist setup changed. Confirm the first-out engine before starting';
  END IF;

  INSERT INTO public.inventory_check_items (id, department_id, check_id, equipment_id, result)
  SELECT gen_random_uuid(), p_department, check_id, equipment.id, 'pending'
  FROM public.inventory_equipment equipment
  WHERE equipment.department_id = p_department AND equipment.apparatus_id = p_apparatus
    AND equipment.retired_at IS NULL AND p_type = ANY(equipment.check_types)
    AND (equipment.id = ANY(p_equipment)
      OR (p_type='daily' AND (equipment.daily_meter_role IS NOT NULL OR equipment.daily_first_out_only)))
    AND (p_type <> 'daily' OR engine_role='frontline'
      OR (equipment.daily_meter_role IS DISTINCT FROM 'first_out' AND NOT equipment.daily_first_out_only))
    AND (p_type <> 'weekly' OR equipment.weekly_engine_role IS NULL OR equipment.weekly_engine_role = engine_role);
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count = 0 THEN
    RAISE EXCEPTION 'Checklist setup changed. Refresh before trying again';
  END IF;
  RETURN jsonb_build_object('checkId', check_id, 'resumed', false);
END $$;

REVOKE ALL ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) TO authenticated;
