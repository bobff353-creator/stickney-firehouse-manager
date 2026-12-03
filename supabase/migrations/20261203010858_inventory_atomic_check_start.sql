-- Start the header and its item snapshots together. The existing partial
-- unique index makes simultaneous starts resume the same saved inspection.
CREATE FUNCTION public.inventory_start_check_atomic(
  p_department uuid, p_apparatus uuid, p_type text, p_shift text, p_equipment uuid[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  check_id uuid;
  inserted_count integer;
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

  INSERT INTO public.inventory_checks (id, department_id, apparatus_id, shift_id, check_type, status, started_by)
  VALUES (gen_random_uuid(), p_department, p_apparatus, p_shift, p_type, 'in_progress',
          COALESCE(NULLIF(auth.jwt() ->> 'email', ''), auth.uid()::text))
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

  INSERT INTO public.inventory_check_items (id, department_id, check_id, equipment_id, result)
  SELECT gen_random_uuid(), p_department, check_id, equipment.id, 'pending'
  FROM public.inventory_equipment equipment
  WHERE equipment.department_id = p_department AND equipment.apparatus_id = p_apparatus
    AND equipment.retired_at IS NULL AND p_type = ANY(equipment.check_types)
    AND equipment.id = ANY(p_equipment);
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count <> cardinality(p_equipment) THEN
    RAISE EXCEPTION 'Checklist setup changed. Refresh before trying again';
  END IF;
  RETURN jsonb_build_object('checkId', check_id, 'resumed', false);
END $$;

REVOKE ALL ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) TO authenticated;
