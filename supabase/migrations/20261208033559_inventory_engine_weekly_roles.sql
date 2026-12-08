CREATE TABLE public.inventory_engine_weekly_roles (
  department_id uuid PRIMARY KEY REFERENCES public.departments(id),
  first_out text CHECK (first_out IN ('1201', '1203')),
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz,
  updated_by uuid
);

ALTER TABLE public.inventory_engine_weekly_roles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_engine_weekly_roles FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (first_out, revision, updated_at, updated_by) ON public.inventory_engine_weekly_roles TO authenticated;
CREATE POLICY engine_roles_read ON public.inventory_engine_weekly_roles FOR SELECT TO authenticated
  USING (private.inventory_can_access(department_id));
CREATE POLICY engine_roles_update ON public.inventory_engine_weekly_roles FOR UPDATE TO authenticated
  USING (private.inventory_can_admin(department_id))
  WITH CHECK (private.inventory_can_admin(department_id) AND updated_by = (SELECT auth.uid()));

ALTER TABLE public.inventory_equipment ADD COLUMN weekly_engine_role text CHECK (weekly_engine_role IN ('frontline', 'reserve'));
ALTER TABLE public.inventory_checks ADD COLUMN weekly_engine_role text CHECK (weekly_engine_role IN ('frontline', 'reserve'));

INSERT INTO public.inventory_engine_weekly_roles (department_id)
SELECT d.id FROM public.departments d
WHERE d.id = '14a76771-4c24-481b-8def-e6cce005c17b'
  AND (SELECT count(DISTINCT p.name) FROM public.inventory_apparatus_profiles p
       WHERE p.department_id = d.id AND p.name IN ('1201', '1203')) = 2;

CREATE FUNCTION public.inventory_set_first_out(p_department uuid, p_first_out text, p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  saved public.inventory_engine_weekly_roles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT private.inventory_can_admin(p_department) THEN
    RAISE EXCEPTION 'Inventory setup permission required' USING ERRCODE = '42501';
  END IF;
  IF p_first_out IS NULL OR p_first_out NOT IN ('1201', '1203') OR p_revision IS NULL OR p_revision < 0 THEN
    RAISE EXCEPTION 'Choose Engine 1201 or Engine 1203';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('engine-weekly:' || p_department::text, 0));
  SELECT * INTO saved FROM public.inventory_engine_weekly_roles WHERE department_id = p_department;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This engine pair is not configured';
  END IF;
  IF saved.first_out = p_first_out THEN
    RETURN to_jsonb(saved);
  END IF;
  IF saved.revision <> p_revision THEN
    RAISE EXCEPTION 'First out changed. Refresh to see both engines before saving again';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.inventory_apparatus_profiles WHERE department_id = p_department AND name = p_first_out) THEN
    RAISE EXCEPTION 'This engine pair is not configured';
  END IF;
  IF EXISTS (SELECT 1 FROM public.department_apparatus fleet
    JOIN public.inventory_apparatus_profiles profile ON profile.id = fleet.id AND profile.department_id = fleet.department_id
    WHERE fleet.department_id = p_department AND profile.name = p_first_out AND fleet.status = 'out_of_service') THEN
    RAISE EXCEPTION 'An out-of-service engine cannot be set as first out';
  END IF;
  UPDATE public.inventory_engine_weekly_roles SET first_out = p_first_out, revision = revision + 1,
    updated_at = now(), updated_by = auth.uid()
    WHERE department_id = p_department RETURNING * INTO saved;
  RETURN to_jsonb(saved);
END $$;

REVOKE ALL ON FUNCTION public.inventory_set_first_out(uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_set_first_out(uuid,text,integer) TO authenticated;


-- Start the header and its item snapshots together. The existing partial
-- unique index makes simultaneous starts resume the same saved inspection.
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

  -- Serialize role selection with starting either engine's weekly check.
  IF p_type = 'weekly' THEN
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
          COALESCE(NULLIF(auth.jwt() ->> 'email', ''), auth.uid()::text), engine_role)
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

  INSERT INTO public.inventory_check_items (id, department_id, check_id, equipment_id, result)
  SELECT gen_random_uuid(), p_department, check_id, equipment.id, 'pending'
  FROM public.inventory_equipment equipment
  WHERE equipment.department_id = p_department AND equipment.apparatus_id = p_apparatus
    AND equipment.retired_at IS NULL AND p_type = ANY(equipment.check_types)
    AND equipment.id = ANY(p_equipment)
    AND (p_type <> 'weekly' OR equipment.weekly_engine_role IS NULL OR equipment.weekly_engine_role = engine_role);
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  IF inserted_count = 0 THEN
    RAISE EXCEPTION 'Checklist setup changed. Refresh before trying again';
  END IF;
  RETURN jsonb_build_object('checkId', check_id, 'resumed', false);
END $$;

REVOKE ALL ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_start_check_atomic(uuid,uuid,text,text,uuid[]) TO authenticated;

-- Differences between the four Aladtec weekly forms (1201: 243/248, 1203: 251/252).
-- Reuse matching active equipment and give each additional checklist entry its own stable key.
CREATE TEMP TABLE engine_weekly_source (rig text, location text, item text, quantity int, role text, container text) ON COMMIT DROP;
INSERT INTO engine_weekly_source VALUES
    ('1201', 'Cab', 'T.I.C. SCBA mask', 1, 'frontline', NULL),
    ('1201', 'Cab', 'Yellow case (cell phone and GPS with cord)', 1, 'frontline', NULL),
    ('1203', 'Cab', 'T.I.C. SCBA mask', 1, 'frontline', NULL),
    ('1203', 'Cab', 'Yellow case (cell phone and GPS with cord)', 1, 'frontline', NULL),
    ('1201', 'Cab', 'Cooler with water and ice', 1, 'frontline', NULL),
    ('1203', 'Cab', 'Cooler with water', 1, 'frontline', NULL),
    ('1201', 'Cab - Cabinet', 'Camera and cable in case', 1, 'frontline', NULL),
    ('1201', 'Cab - Cabinet', 'Geiger meter', 1, 'frontline', NULL),
    ('1201', 'Cab - Cabinet', 'Pet O2 masks', 1, 'frontline', NULL),
    ('1203', 'Cab - Cabinet', 'Camera and cable in case', 1, 'frontline', NULL),
    ('1203', 'Cab - Cabinet', 'Geiger meter', 1, 'frontline', NULL),
    ('1203', 'Cab - Cabinet', 'Pet O2 masks', 1, 'frontline', NULL),
    ('1201', 'Cab - Cabinet', 'Sensit meter', 1, 'frontline', NULL),
    ('1201', 'Cab - Cabinet', 'Puncture / leak kit', 1, 'frontline', NULL),
    ('1203', 'Cab - Cabinet', 'Rescue Disc', 1, 'frontline', NULL),
    ('1203', 'Cab - Cabinet', 'Binoculars', 2, 'frontline', NULL),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - 60 minute SCBA bottle', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - hose with universal connection (UAC)', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - spare SCBA mask', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - hose with regulator', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - 75 foot rope with pulley and carabiners', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - male adapter', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - wire cutters', 1, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'R.I.T. bag - handcuff webbing with carabiner', 2, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - 60 minute SCBA bottle', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - hose with universal connection (UAC)', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - spare SCBA mask', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - hose with regulator', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - 75 foot rope with pulley and carabiners', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - male adapter', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - wire cutters', 1, 'frontline', 'R.I.T. Bag'),
    ('1203', 'Cab - Cabinet', 'R.I.T. bag - handcuff webbing with carabiner', 2, 'frontline', 'R.I.T. Bag'),
    ('1201', 'Cab - Cabinet', 'LOTO - red lock with keys', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'LOTO - lock hasp', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'LOTO - 2 foot chain', 1, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'LOTO - lockout tags', 1, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'LOTO - marker', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'LOTO - shove knife', 1, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'LOTO - wedge', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - red lock with keys', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - lock hasp', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - 2 foot chain', 1, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - lockout tags', 1, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - marker', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - shove knife', 1, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1203', 'Cab - Cabinet', 'LOTO - wedge', 2, 'frontline', 'Lock out tag out kit (LOTO)'),
    ('1201', 'Cab - Cabinet', 'TIFF meter', 1, 'frontline', 'Black Pelican Case'),
    ('1203', 'Cab - Cabinet', 'Black Pelican case - TIFF meter', 1, 'frontline', 'Black Pelican Case'),
    ('1201', 'Cab - Cabinet', 'Black Pelican case - CO detector', 2, 'frontline', 'Black Pelican Case'),
    ('1201', 'Cab - Cabinet', 'Black Pelican case - 9V battery', 2, 'frontline', 'Black Pelican Case'),
    ('1201', 'Cab - Cabinet', 'Black Pelican case - RAD Alert', 1, 'frontline', 'Black Pelican Case'),
    ('1201', 'Cab - Cabinet', 'Black Pelican case - Smart M-8 nerve agent ID badge', 4, 'frontline', 'Black Pelican Case'),
    ('1201', 'Cab - Cabinet', 'Black Pelican case - Smart M-8 chemical agent badge', 4, 'frontline', 'Black Pelican Case'),
    ('1203', 'Cab - Cabinet', 'Black Pelican case - CO detector', 2, 'frontline', 'Black Pelican Case'),
    ('1203', 'Cab - Cabinet', 'Black Pelican case - 9V battery', 2, 'frontline', 'Black Pelican Case'),
    ('1203', 'Cab - Cabinet', 'Black Pelican case - RAD Alert', 1, 'frontline', 'Black Pelican Case'),
    ('1203', 'Cab - Cabinet', 'Black Pelican case - Smart M-8 nerve agent ID badge', 4, 'frontline', 'Black Pelican Case'),
    ('1203', 'Cab - Cabinet', 'Black Pelican case - Smart M-8 chemical agent badge', 4, 'frontline', 'Black Pelican Case'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - K-Tool', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - door chocks', 2, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - needle nose pliers', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - lineman pliers', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - shove knife', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - putty knife', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - butter knife', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - mini crowbar', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - Allen wrench', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - elevator drop key', 1, 'frontline', 'K-Tool Bag'),
    ('1201', 'Cab - Glove Box', 'K-Tool bag - half moon drop key', 4, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - K-Tool', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - door chocks', 2, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - needle nose pliers', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - lineman pliers', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - shove knife', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - putty knife', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - butter knife', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - mini crowbar', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - Allen wrench', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - elevator drop key', 1, 'frontline', 'K-Tool Bag'),
    ('1203', 'Cab - Glove Box', 'K-Tool bag - half moon drop key', 4, 'frontline', 'K-Tool Bag'),
    ('1203', 'Compartment 1 (Bottom)', 'Chicago custodian and cross wrench', 1, 'frontline', NULL),
    ('1201', 'Compartment 2', 'Pressurized water extinguishers', 1, 'frontline', NULL),
    ('1201', 'Compartment 2', '2.5 gal pump can', 1, 'frontline', NULL),
    ('1203', 'Compartment 2', 'Pressurized water extinguisher', 1, 'frontline', NULL),
    ('1203', 'Compartment 2', 'Empty pump can', 1, 'frontline', NULL),
    ('1201', 'Compartment 5', 'Genesis E-Tools - spreaders', 1, 'frontline', 'Genesis E-Tools'),
    ('1201', 'Compartment 5', 'Genesis E-Tools - cutters', 1, 'frontline', 'Genesis E-Tools'),
    ('1201', 'Compartment 5', 'Genesis E-Tools - ram', 1, 'frontline', 'Genesis E-Tools'),
    ('1201', 'Compartment 5', 'Genesis E-Tools - AC adapter (3-prong to battery)', 1, 'frontline', 'Genesis E-Tools'),
    ('1203', 'Compartment 5', 'Genesis E-Tools - spreaders', 1, 'frontline', 'Genesis E-Tools'),
    ('1203', 'Compartment 5', 'Genesis E-Tools - cutters', 1, 'frontline', 'Genesis E-Tools'),
    ('1203', 'Compartment 5', 'Genesis E-Tools - ram', 1, 'frontline', 'Genesis E-Tools'),
    ('1203', 'Compartment 5', 'Genesis E-Tools - AC adapter (3-prong to battery)', 1, 'frontline', 'Genesis E-Tools'),
    ('1201', 'Compartment 5', 'Red Pelican case - glass cutter', 1, 'frontline', 'Red Pelican Case'),
    ('1201', 'Compartment 5', 'Red Pelican case - spare batteries', 2, 'frontline', 'Red Pelican Case'),
    ('1201', 'Compartment 5', 'Red Pelican case - handle', 1, 'frontline', 'Red Pelican Case'),
    ('1203', 'Compartment 5', 'Red Pelican case - glass cutter', 1, 'frontline', 'Red Pelican Case'),
    ('1203', 'Compartment 5', 'Red Pelican case - spare batteries', 2, 'frontline', 'Red Pelican Case'),
    ('1203', 'Compartment 5', 'Red Pelican case - handle', 1, 'frontline', 'Red Pelican Case'),
    ('1201', 'Compartment 5', 'Case with various E-Tool tips', 1, 'frontline', NULL),
    ('1201', 'Compartment 5', 'Glass Master with center punch', 1, 'frontline', NULL),
    ('1203', 'Compartment 5', 'Case with various E-Tool tips', 1, 'frontline', NULL),
    ('1203', 'Compartment 5', 'Glass Master with center punch', 1, 'frontline', NULL),
    ('1201', 'Compartment 5', 'Marrying straps', 2, NULL, NULL),
    ('1203', 'Compartment 5', 'Marrying straps', 2, NULL, NULL),
    ('1203', 'Compartment 5', 'Hilti saw', 1, NULL, NULL),
    ('1203', 'Compartment 5', 'Ram ammo case of chains', 1, NULL, NULL),
    ('1203', 'Compartment 5', 'Airbag control unit', 1, 'frontline', NULL),
    ('1203', 'Compartment 5', 'Hood release tool', 1, 'frontline', NULL),
    ('1203', 'Compartment 5', 'Air bags', 2, 'frontline', NULL),
    ('1203', 'Compartment 5', 'Rubber air bag pads', 2, 'frontline', NULL),
    ('1203', 'Compartment 5', 'Ram brace', 1, 'frontline', NULL),
    ('1201', 'Compartment 5', 'Old Hurst power unit', 1, 'reserve', NULL),
    ('1201', 'Compartment 5', 'Long ram', 1, 'reserve', NULL),
    ('1201', 'Compartment 5', 'Short ram', 1, 'reserve', NULL),
    ('1201', 'Compartment 5', 'Cutters with hose', 1, 'reserve', NULL),
    ('1201', 'Compartment 5', 'Spreaders with hose', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Short hydraulic ram', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Long hydraulic ram', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Hydraulic power unit', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Hydraulic spreaders with hose', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Hydraulic cutters with hose', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Spare hydraulic hose', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Yellow case ram tips', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Black case ram extension', 1, 'reserve', NULL),
    ('1203', 'Compartment 5', 'Rabbit tool', 1, 'reserve', NULL);

INSERT INTO public.inventory_equipment (department_id, apparatus_id, compartment_id, name, equipment_category,
  item_type, check_types, source_key, source_form)
SELECT DISTINCT d.department_id, p.id, c.id, s.container, 'equipment',
  CASE WHEN s.container LIKE '%Bag' THEN 'bag' ELSE 'kit' END, ARRAY[]::text[],
  'engine-weekly-container:' || lower(s.container), 'Aladtec weekly engine checks'
FROM engine_weekly_source s JOIN public.inventory_apparatus_profiles p ON p.name = s.rig
JOIN public.inventory_engine_weekly_roles d ON d.department_id = p.department_id
JOIN public.inventory_compartments c ON c.apparatus_id = p.id AND c.department_id = d.department_id AND c.label = s.location
WHERE s.container IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM public.inventory_equipment e WHERE e.department_id = d.department_id
  AND e.apparatus_id = p.id AND e.compartment_id = c.id AND lower(e.name) = lower(s.container) AND e.retired_at IS NULL
);

WITH targets AS (
  SELECT d.department_id, p.id AS apparatus_id, c.id AS compartment_id, s.item, s.quantity, s.role, s.container,
    (SELECT e.id FROM public.inventory_equipment e WHERE e.department_id = d.department_id AND e.apparatus_id = p.id
      AND e.compartment_id = c.id AND e.retired_at IS NULL AND lower(e.name) = lower(s.item)
      ORDER BY e.parent_equipment_id NULLS LAST, e.created_at, e.id LIMIT 1) AS existing_id
  FROM engine_weekly_source s JOIN public.inventory_apparatus_profiles p ON p.name = s.rig
  JOIN public.inventory_engine_weekly_roles d ON d.department_id = p.department_id
  JOIN public.inventory_compartments c ON c.apparatus_id = p.id AND c.department_id = d.department_id AND c.label = s.location
), with_parents AS (
  SELECT targets.*, (SELECT e.id FROM public.inventory_equipment e
    WHERE e.department_id = targets.department_id AND e.apparatus_id = targets.apparatus_id
    AND e.compartment_id = targets.compartment_id AND e.retired_at IS NULL AND lower(e.name) = lower(targets.container)
    ORDER BY e.created_at, e.id LIMIT 1) AS container_id
  FROM targets
), marked AS (
  UPDATE public.inventory_equipment e SET
    weekly_engine_role = s.role,
    check_types = CASE WHEN 'weekly' = ANY(e.check_types) THEN e.check_types ELSE array_append(e.check_types, 'weekly') END,
    parent_equipment_id = COALESCE(e.parent_equipment_id, s.container_id)
  FROM with_parents s WHERE e.id = s.existing_id AND e.department_id = s.department_id
)
INSERT INTO public.inventory_equipment (department_id, apparatus_id, compartment_id, name, quantity_required,
  equipment_category, check_types, weekly_engine_role, parent_equipment_id, source_key, source_form)
SELECT department_id, apparatus_id, compartment_id, item, quantity, 'equipment', ARRAY['weekly']::text[],
  role, container_id, 'engine-weekly:' || lower(item), 'Aladtec weekly engine checks'
FROM with_parents WHERE existing_id IS NULL;


CREATE OR REPLACE FUNCTION public.inventory_restart_weekly_check(p_department uuid,p_check uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE original public.inventory_checks%ROWTYPE; previous public.inventory_check_archives%ROWTYPE; new_id uuid; equipment_ids uuid[]; today date:=(now() AT TIME ZONE 'America/Chicago')::date; saturday date; actor text; engine_pair boolean; opened jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT private.inventory_can_admin(p_department) OR NOT private.inventory_can_write(p_department) THEN RAISE EXCEPTION 'Inventory setup and checking permissions required' USING ERRCODE='42501'; END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Explain why this unfinished check is being replaced'; END IF;
 IF EXISTS (SELECT 1 FROM public.inventory_engine_weekly_roles WHERE department_id = p_department) THEN
   PERFORM pg_advisory_xact_lock(hashtextextended('engine-weekly:' || p_department::text, 0));
 END IF;
 SELECT * INTO original FROM public.inventory_checks WHERE id=p_check AND department_id=p_department FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'The original check is unavailable for your department' USING ERRCODE='42501'; END IF;
 SELECT * INTO previous FROM public.inventory_check_archives WHERE check_id=p_check AND department_id=p_department;
 IF FOUND THEN RETURN jsonb_build_object('saved',true,'alreadyRestarted',true,'checkId',previous.replacement_check_id,'archivedCheckId',p_check); END IF;
 IF original.check_type<>'weekly' OR original.status<>'in_progress' OR original.completed_at IS NOT NULL THEN RAISE EXCEPTION 'Only an unfinished weekly check can be archived and replaced'; END IF;
 IF EXISTS(SELECT 1 FROM public.department_apparatus WHERE id=original.apparatus_id AND department_id=p_department AND status='out_of_service') THEN RAISE EXCEPTION 'This apparatus is Out of Service; its original check has not been changed'; END IF;
 SELECT EXISTS (SELECT 1 FROM public.inventory_engine_weekly_roles w JOIN public.inventory_apparatus_profiles p
   ON p.department_id = w.department_id WHERE w.department_id = p_department AND p.id = original.apparatus_id
   AND p.name IN ('1201', '1203')) INTO engine_pair;
 IF NOT engine_pair AND EXISTS(SELECT 1 FROM public.inventory_equipment e JOIN public.inventory_compartments c ON c.id=e.compartment_id AND c.department_id=e.department_id WHERE e.department_id=p_department AND e.apparatus_id=original.apparatus_id AND e.retired_at IS NULL AND 'weekly'=ANY(e.check_types) AND e.meter_template IS NULL AND (e.check_types && ARRAY['inventory','air_pack']::text[] OR c.label='Inventory')) THEN RAISE EXCEPTION 'Remove inventory-only entries from the saved weekly template before replacing this check'; END IF;
 saturday:=today+CASE WHEN extract(dow FROM today)::int=0 THEN -1 ELSE 6-extract(dow FROM today)::int END;
 SELECT array_agg(e.id ORDER BY e.id) INTO equipment_ids FROM public.inventory_equipment e
 WHERE e.department_id=p_department AND e.apparatus_id=original.apparatus_id AND e.retired_at IS NULL AND 'weekly'=ANY(e.check_types)
 AND(e.weekly_recurrence<>'first_third_saturday' OR extract(day FROM saturday) BETWEEN 1 AND 7 OR extract(day FROM saturday) BETWEEN 15 AND 21);
 IF COALESCE(cardinality(equipment_ids),0)=0 THEN RAISE EXCEPTION 'Configure the current weekly mechanical checklist first'; END IF;
 actor:=COALESCE(auth.jwt()->>'email',auth.uid()::text);
 UPDATE public.inventory_checks SET status='cancelled' WHERE id=p_check AND department_id=p_department;
 IF engine_pair THEN
   opened := public.inventory_start_check_atomic(p_department,original.apparatus_id,'weekly',original.shift_id,equipment_ids);
   new_id := (opened->>'checkId')::uuid;
   SELECT array_agg(equipment_id) INTO equipment_ids FROM public.inventory_check_items
     WHERE department_id = p_department AND check_id = new_id;
 ELSE
 INSERT INTO public.inventory_checks(department_id,apparatus_id,check_type,status,started_by) VALUES(p_department,original.apparatus_id,'weekly','in_progress',actor) RETURNING id INTO new_id;
 INSERT INTO public.inventory_check_items(department_id,check_id,equipment_id,result) SELECT p_department,new_id,equipment_id,'pending' FROM unnest(equipment_ids) equipment_id;
 END IF;
 INSERT INTO public.inventory_check_archives(check_id,department_id,replacement_check_id,reason,archived_by) VALUES(p_check,p_department,new_id,btrim(p_reason),actor);
 RETURN jsonb_build_object('saved',true,'alreadyRestarted',false,'checkId',new_id,'archivedCheckId',p_check,'itemCount',cardinality(equipment_ids));
END $$;
