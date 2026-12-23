-- Use the confirmed locations on 1201. Duration follows each mounted or
-- spare cylinder's own record. Slot identities and prior check rows stay put.
DO $locations$
DECLARE
  updated_template uuid;
BEGIN
  UPDATE public.inventory_scba_templates t SET
    spare_bottle_labels = ARRAY[
      'Compartment 3 (Top) · Slot 1', 'Compartment 3 (Top) · Slot 2', 'Compartment 3 (Top) · Slot 3',
      'Driver’s side · Wheel well 1', 'Driver’s side · Wheel well 2',
      'Officer’s side · Wheel well 1', 'Officer’s side · Wheel well 2'
    ],
    updated_at = now()
  FROM public.inventory_apparatus_profiles p
  WHERE t.department_id = '14a76771-4c24-481b-8def-e6cce005c17b'::uuid
    AND p.department_id = t.department_id AND p.id = t.apparatus_id AND p.name = '1201'
    AND t.active AND t.spare_bottle_count = 7
    AND t.spare_bottle_labels = ARRAY[
      'Compartment 3 · Cylinder 1','Compartment 3 · Cylinder 2','Compartment 3 · Cylinder 3',
      'Driver’s side · Front 30-minute bottle','Driver’s side · Rear 30-minute bottle',
      'Officer’s side · Front 60-minute bottle','Officer’s side · Rear 60-minute bottle'
    ]
  RETURNING t.id INTO updated_template;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Check 1201 spare positions before updating the template';
  END IF;
END $locations$;
