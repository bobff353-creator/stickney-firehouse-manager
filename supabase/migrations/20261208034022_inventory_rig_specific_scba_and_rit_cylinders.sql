-- Roster and location readings come from the rig-specific Aladtec forms.
-- Open air checks keep their already saved entry rows and slot names.
ALTER TABLE public.inventory_scba_templates ADD COLUMN spare_bottle_labels text[];
ALTER TABLE public.inventory_scba_templates ADD CONSTRAINT inventory_scba_spare_labels
  CHECK (spare_bottle_labels IS NULL OR cardinality(spare_bottle_labels) BETWEEN 1 AND 20);

WITH verified(rig, positions, rit, spare_labels) AS (VALUES
  ('1201', ARRAY['Officer','Engineer','Rear 1','Rear 2','Rear 3'], true,
    ARRAY['Compartment 3 · Cylinder 1','Compartment 3 · Cylinder 2','Compartment 3 · Cylinder 3',
      'Driver’s side · Front 30-minute bottle','Driver’s side · Rear 30-minute bottle',
      'Officer’s side · Front 60-minute bottle','Officer’s side · Rear 60-minute bottle']),
  ('1203', ARRAY['Officer','Engineer','Rear 1','Rear 2','Rear 3'], true,
    ARRAY['Compartment 3 · Cylinder 1','Compartment 3 · Cylinder 2','Compartment 3 · Cylinder 3',
      'Driver’s side · Front 30-minute bottle','Driver’s side · Rear 30-minute bottle',
      'Officer’s side · Front 60-minute bottle','Officer’s side · Rear 60-minute bottle']),
  ('1204', ARRAY['Officer','Engineer','Rear 1','Rear 2','Rear 3'], false,
    ARRAY['Driver’s side · Cylinder 1','Driver’s side · Cylinder 2','Officer’s side · Cylinder 1',
      'Officer’s side · Cylinder 2','Officer’s side · Cylinder 3','Officer’s side · Cylinder 4']),
  ('1205', ARRAY['Driver','Passenger','Decontamination SCBA'], false, ARRAY['Driver’s side front · Spare cylinder']),
  ('1207', ARRAY['Driver','Passenger','Decontamination SCBA'], false, ARRAY['Driver’s side front · Spare cylinder']),
  ('1208', ARRAY['Driver'], false, ARRAY[]::text[])
)
UPDATE public.inventory_scba_templates t SET
  pack_positions = CASE WHEN p.name = '1204' THEN t.pack_positions ELSE v.positions END,
  include_rit = CASE WHEN p.name = '1204' THEN t.include_rit ELSE v.rit END,
  spare_bottle_count = CASE WHEN p.name = '1204' THEN t.spare_bottle_count ELSE cardinality(v.spare_labels) END,
  spare_bottle_labels = CASE WHEN cardinality(v.spare_labels) > 0 THEN v.spare_labels END,
  updated_at = now()
FROM verified v JOIN public.inventory_apparatus_profiles p ON p.name = v.rig
WHERE t.apparatus_id = p.id AND t.department_id = p.department_id
  AND t.department_id = '14a76771-4c24-481b-8def-e6cce005c17b';

ALTER TABLE public.inventory_equipment DROP CONSTRAINT inventory_equipment_check_fields_check;
ALTER TABLE public.inventory_equipment ADD CONSTRAINT inventory_equipment_check_fields_check
  CHECK (check_fields <@ ARRAY['expiration_date','bottle_number','psi','fill_level','text']::text[] AND cardinality(check_fields) <= 5);

-- Add readings to each RIT bag cylinder under a verified inventory container.
-- The separate daily pressure row and any existing saved readings are kept.
UPDATE public.inventory_equipment cylinder SET
  check_types = CASE WHEN 'inventory' = ANY(cylinder.check_types) THEN cylinder.check_types ELSE array_append(cylinder.check_types, 'inventory') END,
  response_type = 'equipment_readings',
  check_fields = ARRAY['bottle_number','psi'] || ARRAY(
    SELECT f FROM unnest(cylinder.check_fields) f WHERE f NOT IN ('bottle_number','psi')
  )
FROM public.inventory_equipment bag
WHERE cylinder.department_id = '14a76771-4c24-481b-8def-e6cce005c17b'
  AND bag.department_id = cylinder.department_id AND bag.apparatus_id = cylinder.apparatus_id
  AND cylinder.parent_equipment_id = bag.id
  AND bag.retired_at IS NULL AND cylinder.retired_at IS NULL
  AND regexp_replace(lower(bag.name), '[^a-z]', '', 'g') IN ('ritbag', 'ritpack')
  AND cylinder.name ~* '(bottle|cylinder)';


CREATE OR REPLACE FUNCTION public.inventory_start_air_check(p_department uuid,p_apparatus uuid,p_shift text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_check_id uuid; template public.inventory_scba_templates; rig public.inventory_apparatus_profiles; asset record; position text; seq int:=0; matches int; actor text;
BEGIN
 IF NOT private.inventory_can_write(p_department) OR (p_department='14a76771-4c24-481b-8def-e6cce005c17b'::uuid AND NOT private.portal_has_permission('inventory.check')) THEN RAISE EXCEPTION 'Inventory check permission required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_department::text,731));
 SELECT id INTO v_check_id FROM public.inventory_checks WHERE department_id=p_department AND apparatus_id=p_apparatus AND check_type='air_pack' AND status='in_progress' LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('checkId',v_check_id,'resumed',true); END IF;
 SELECT * INTO rig FROM public.inventory_apparatus_profiles WHERE department_id=p_department AND id=p_apparatus;
 IF NOT FOUND OR lower(rig.name)='1211' OR lower(rig.name) LIKE '%utv%' OR lower(rig.asset_type)='utv' THEN RAISE EXCEPTION 'Choose an apparatus that uses air checks'; END IF;
 actor:=coalesce(auth.jwt()->>'email',auth.uid()::text);
 v_check_id:=gen_random_uuid();
 INSERT INTO public.inventory_checks(id,department_id,apparatus_id,shift_id,check_type,status,started_by) VALUES(v_check_id,p_department,p_apparatus,p_shift,'air_pack','in_progress',actor);
 SELECT * INTO template FROM public.inventory_scba_templates WHERE department_id=p_department AND apparatus_id=p_apparatus AND active;
 IF FOUND THEN
  FOREACH position IN ARRAY template.pack_positions LOOP
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'pack',position,seq);
  END LOOP;
  IF template.include_rit THEN
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'rit','R.I.T. Bag',seq);
  END IF;
  FOR n IN 1..template.spare_bottle_count LOOP
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'spare','Spare #'||n,seq);
  END LOOP;
 END IF;
 FOR asset IN SELECT e.*,c.label location FROM public.inventory_equipment e JOIN public.inventory_compartments c ON c.id=e.compartment_id AND c.department_id=e.department_id
  WHERE e.department_id=p_department AND e.apparatus_id=p_apparatus AND e.scba_asset_kind IS NOT NULL AND e.retired_at IS NULL ORDER BY e.asset_number LOOP
  UPDATE public.inventory_scba_check_entries entry SET equipment_id=asset.id,asset_number=asset.asset_number,location_snapshot=rig.name||' · '||asset.location,
   label=entry.label||' · ID '||asset.asset_number,
   harness_number=CASE WHEN asset.scba_asset_kind='pack' THEN asset.asset_number ELSE NULL END,
   cylinder_number=CASE WHEN asset.scba_asset_kind='bottle' THEN asset.asset_number ELSE NULL END
   WHERE entry.department_id=p_department AND entry.check_id=v_check_id AND entry.equipment_id IS NULL AND entry.section||':'||entry.label=asset.scba_check_slot;
  GET DIAGNOSTICS matches=ROW_COUNT;
  IF matches=0 THEN
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order,equipment_id,asset_number,location_snapshot,harness_number,cylinder_number)
    VALUES(p_department,v_check_id,CASE WHEN asset.scba_asset_kind='pack' THEN 'pack' ELSE 'spare' END,asset.name||' · ID '||asset.asset_number,seq,asset.id,asset.asset_number,rig.name||' · '||asset.location,CASE WHEN asset.scba_asset_kind='pack' THEN asset.asset_number ELSE NULL END,CASE WHEN asset.scba_asset_kind='bottle' THEN asset.asset_number ELSE NULL END);
  END IF;
 END LOOP;
 -- Name the saved rows after matching registered assets to their existing slot keys.
 IF cardinality(template.spare_bottle_labels) = template.spare_bottle_count THEN
   UPDATE public.inventory_scba_check_entries entry
   SET label = template.spare_bottle_labels[slots.n] ||
     CASE WHEN entry.asset_number IS NULL THEN '' ELSE ' · ID ' || entry.asset_number END
   FROM generate_series(1,template.spare_bottle_count) slots(n)
   WHERE entry.department_id = p_department AND entry.check_id = v_check_id AND entry.section = 'spare'
     AND entry.label = 'Spare #' || slots.n || CASE WHEN entry.asset_number IS NULL THEN '' ELSE ' · ID ' || entry.asset_number END;
 END IF;
 IF seq=0 THEN RAISE EXCEPTION 'Register an air asset or configure the weekly checklist before starting'; END IF;
 RETURN jsonb_build_object('checkId',v_check_id,'resumed',false);
END $$;

CREATE OR REPLACE FUNCTION public.inventory_drug_outcome(s jsonb,r jsonb,complete boolean)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE expected_key text; k text; v text; mode text; condition text; quantity integer; expected integer; d date; issue boolean; today date:=(now() AT TIME ZONE 'America/Chicago')::date;
BEGIN
 IF s IS NULL OR COALESCE(s->>'version','')<>'1' OR r IS NULL OR jsonb_typeof(r)<>'object' OR octet_length(r::text)>24000 OR complete IS NULL THEN RAISE EXCEPTION 'Enter valid drug inventory fields'; END IF;
 mode:=s->>'mode';expected:=(s->>'expectedQuantity')::integer;
 IF mode IS NULL OR mode NOT IN ('medication','pass_fail','quantity','expiration_date','numeric','mileage','text','psi','fill_level','equipment_readings') OR expected IS NULL OR expected NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Review the saved logging format'; END IF;
 FOR k IN SELECT jsonb_object_keys(r) LOOP
  IF k NOT IN ('condition','count','expirations','locations','value','notes','pressures','fillLevels','entries','bottleNumbers') THEN RAISE EXCEPTION 'Unknown drug inventory field'; END IF;
  IF k IN ('expirations','locations','pressures','fillLevels','entries','bottleNumbers') THEN
   IF jsonb_typeof(r->k)<>'array' OR jsonb_array_length(r->k)>100 OR EXISTS(SELECT 1 FROM jsonb_array_elements(r->k) x WHERE jsonb_typeof(x)<>'string' OR length(x#>>'{}')>(CASE WHEN k='locations' THEN 240 WHEN k='entries' THEN 1000 ELSE 30 END)) THEN RAISE EXCEPTION 'Enter valid container observations'; END IF;
  ELSIF jsonb_typeof(r->k)<>'string' OR length(r->>k)>(CASE WHEN k IN ('notes','value') THEN 4000 ELSE 30 END) THEN RAISE EXCEPTION 'Enter valid text observations'; END IF;
 END LOOP;
 condition:=COALESCE(r->>'condition','');
 IF condition NOT IN ('','satisfactory','issue','not_applicable') THEN RAISE EXCEPTION 'Choose the observed result'; END IF;
 IF COALESCE(r->>'count','')<>'' THEN
  IF r->>'count' !~ '^[0-9]{1,3}$' OR (r->>'count')::integer>100 THEN RAISE EXCEPTION 'Enter a whole count from 0 to 100'; END IF;
  quantity:=(r->>'count')::integer;
 END IF;
 IF mode IN ('numeric','mileage','psi') AND COALESCE(r->>'value','')<>'' AND (r->>'value' !~ '^([0-9]+([.][0-9]*)?|[.][0-9]+)$' OR (r->>'value')::numeric<0) THEN RAISE EXCEPTION 'Enter a nonnegative numeric reading'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements_text(COALESCE(r->'expirations','[]'::jsonb)) UNION ALL SELECT r->>'value' WHERE mode='expiration_date' LOOP
  IF COALESCE(v,'')<>'' AND v<>'unknown' THEN
   IF v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'Enter a valid expiration date'; END IF;
   BEGIN d:=v::date; EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'Enter a valid expiration date'; END;
   IF to_char(d,'YYYY-MM-DD')<>v THEN RAISE EXCEPTION 'Enter a valid expiration date'; END IF;
  END IF;
 END LOOP;
 issue:=condition='issue';
 IF mode='medication' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(r->'locations','[]'::jsonb)) x WHERE btrim(x)<>'' AND lower(btrim(x))<>lower(btrim(s->>'location'))) THEN issue:=true; END IF;
 IF mode IN ('medication','quantity','equipment_readings') AND quantity<expected THEN issue:=true; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements_text(COALESCE(r->'expirations','[]'::jsonb)) WHERE (mode='medication' OR (mode='equipment_readings' AND s->'requiredFields' ? 'expiration_date')) UNION ALL SELECT r->>'value' WHERE mode='expiration_date' LOOP
  IF v='unknown' THEN issue:=true; ELSIF COALESCE(v,'')<>'' AND v::date<today THEN issue:=true; END IF;
 END LOOP;
 IF mode='psi' AND COALESCE(r->>'value','')<>'' AND (r->>'value')::numeric>6000 THEN RAISE EXCEPTION 'Enter PSI from 0 to 6000'; END IF;
 IF mode='fill_level' AND COALESCE(r->>'value','')<>'' AND r->>'value' NOT IN ('empty','quarter','half','three_quarters','full') THEN RAISE EXCEPTION 'Choose a valid fill level'; END IF;
 IF mode='equipment_readings' THEN
  IF jsonb_typeof(s->'requiredFields') IS DISTINCT FROM 'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(s->'requiredFields') x WHERE x NOT IN ('expiration_date','psi','fill_level','text','bottle_number')) THEN RAISE EXCEPTION 'Review the required item fields'; END IF;
  FOR k IN SELECT value FROM jsonb_array_elements_text(s->'requiredFields') LOOP
   expected_key:=CASE k WHEN 'expiration_date' THEN 'expirations' WHEN 'bottle_number' THEN 'bottleNumbers' WHEN 'psi' THEN 'pressures' WHEN 'fill_level' THEN 'fillLevels' ELSE 'entries' END;
   FOR v IN SELECT value FROM jsonb_array_elements_text(COALESCE(r->expected_key,'[]'::jsonb)) LOOP
    IF v='unknown' AND k<>'text' THEN issue:=true;
    ELSIF k='psi' AND v<>'' AND (v !~ '^([0-9]+([.][0-9]*)?|[.][0-9]+)$' OR v::numeric>6000) THEN RAISE EXCEPTION 'Enter PSI from 0 to 6000 or mark unable to verify';
    ELSIF k='psi' AND v<>'' AND (s->'requiredFields' ? 'bottle_number') AND v::numeric<>4500 THEN issue:=true;
    ELSIF k='fill_level' AND v NOT IN ('','empty','quarter','half','three_quarters','full') THEN RAISE EXCEPTION 'Choose a valid fill level'; END IF;
   END LOOP;
   IF complete AND condition='satisfactory' AND (jsonb_array_length(COALESCE(r->expected_key,'[]'::jsonb)) IS DISTINCT FROM quantity OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(r->expected_key,'[]'::jsonb)) x WHERE NULLIF(btrim(x),'') IS NULL)) THEN RAISE EXCEPTION 'Record % for every item present',k; END IF;
  END LOOP;
 END IF;
 IF NOT complete THEN RETURN 'pending'; END IF;
 IF condition='' THEN RAISE EXCEPTION 'Choose the observed result'; END IF;
 IF condition='satisfactory' THEN
  IF mode IN ('medication','quantity','equipment_readings') AND quantity IS NULL THEN RAISE EXCEPTION 'Enter the actual quantity counted'; END IF;
  IF mode='medication' AND (jsonb_array_length(COALESCE(r->'expirations','[]'::jsonb))<>quantity OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(r->'expirations','[]'::jsonb)) x WHERE x='') OR jsonb_array_length(COALESCE(r->'locations','[]'::jsonb))<>quantity OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(COALESCE(r->'locations','[]'::jsonb)) x WHERE btrim(x)='')) THEN RAISE EXCEPTION 'Record an expiration and location for every container present'; END IF;
  IF mode IN ('numeric','mileage','text','expiration_date','psi','fill_level') AND NULLIF(btrim(r->>'value'),'') IS NULL THEN RAISE EXCEPTION 'Record the required reading'; END IF;
 END IF;
 IF (issue OR condition='not_applicable') AND NULLIF(btrim(r->>'notes'),'') IS NULL THEN RAISE EXCEPTION 'Explain the issue or why this item does not apply'; END IF;
 RETURN CASE WHEN condition='not_applicable' THEN 'not_applicable' WHEN issue THEN CASE WHEN mode IN ('medication','quantity','equipment_readings') AND quantity=0 THEN 'missing' ELSE 'failed' END ELSE 'pass' END;
END $$;

CREATE OR REPLACE FUNCTION public.inventory_save_drug_atomic(p_department_id uuid,p_item_id uuid,p_response text,p_expected_version integer,p_complete boolean,p_photo_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE item public.inventory_check_items%ROWTYPE; inspection public.inventory_checks%ROWTYPE; r jsonb; s jsonb; outcome text; photo uuid; v_notes text; actor text; exception_id uuid; v_priority text; dates text; locations text; field_name text; field_key text; readings text;
BEGIN
 IF auth.uid() IS NULL OR NOT private.inventory_can_write(p_department_id) THEN RAISE EXCEPTION 'Inventory writing permission required' USING ERRCODE='42501'; END IF;
 SELECT * INTO item FROM public.inventory_check_items WHERE id=p_item_id AND department_id=p_department_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Drug check item not found' USING ERRCODE='42501'; END IF;
 SELECT * INTO inspection FROM public.inventory_checks WHERE id=item.check_id AND department_id=p_department_id FOR UPDATE;
 IF NOT FOUND OR inspection.status<>'in_progress' THEN RAISE EXCEPTION 'This check is no longer in progress'; END IF;
 SELECT * INTO item FROM public.inventory_check_items WHERE id=p_item_id AND department_id=p_department_id FOR UPDATE;
 IF item.drug_schema IS NULL THEN RAISE EXCEPTION 'Choose a saved drug check item'; END IF;
 IF p_expected_version IS NULL OR item.drug_response_version<>p_expected_version THEN RAISE EXCEPTION 'Another crew member saved this entry. Refresh and compare the latest saved entry.' USING ERRCODE='40001'; END IF;
 r:=p_response::jsonb;s:=item.drug_schema::jsonb;outcome:=public.inventory_drug_outcome(s,r,p_complete);photo:=COALESCE(p_photo_id,item.drug_photo_id);
 IF photo IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.inventory_deficiency_photos p WHERE p.id=photo AND p.department_id=p_department_id AND p.apparatus_id=inspection.apparatus_id AND p.check_item_id=item.id) THEN RAISE EXCEPTION 'The issue photo must match this check item'; END IF;
 SELECT string_agg('Container '||ord||' expiration: '||CASE value WHEN 'unknown' THEN 'Unable to verify' WHEN '' THEN 'Not recorded' ELSE value END,E'\n' ORDER BY ord) INTO dates FROM jsonb_array_elements_text(COALESCE(r->'expirations','[]'::jsonb)) WITH ORDINALITY x(value,ord) WHERE s->>'mode'='medication';
 SELECT string_agg('Container '||ord||' observed location: '||COALESCE(NULLIF(value,''),'Not recorded'),E'\n' ORDER BY ord) INTO locations FROM jsonb_array_elements_text(COALESCE(r->'locations','[]'::jsonb)) WITH ORDINALITY x(value,ord) WHERE s->>'mode'='medication';
 v_notes:=concat_ws(E'\n',s->>'title','Observed result: '||COALESCE(NULLIF(replace(r->>'condition','_',' '),''),'Not recorded'),CASE WHEN s->>'mode' IN ('medication','quantity','equipment_readings') THEN 'Quantity counted: '||COALESCE(NULLIF(r->>'count',''),'Not recorded')||'; required '||(s->>'expectedQuantity') END,dates,locations,CASE WHEN s->>'mode' IN ('text','numeric','mileage','expiration_date','psi','fill_level') THEN CASE WHEN s->>'mode'='psi' THEN 'Pressure (PSI): ' WHEN s->>'mode'='fill_level' THEN 'Fill level: ' ELSE 'Reading: ' END||CASE WHEN r->>'value'='unknown' THEN 'Unable to verify' ELSE COALESCE(NULLIF(r->>'value',''),'Not recorded') END END,CASE WHEN NULLIF(btrim(r->>'notes'),'') IS NOT NULL THEN 'Comments: '||btrim(r->>'notes') END);
 IF s->>'mode'='equipment_readings' THEN
  FOR field_name IN SELECT value FROM jsonb_array_elements_text(s->'requiredFields') LOOP
   field_key:=CASE field_name WHEN 'expiration_date' THEN 'expirations' WHEN 'bottle_number' THEN 'bottleNumbers' WHEN 'psi' THEN 'pressures' WHEN 'fill_level' THEN 'fillLevels' ELSE 'entries' END;
   SELECT string_agg('Item '||ord||' '||CASE field_name WHEN 'psi' THEN 'Pressure (PSI)' WHEN 'bottle_number' THEN 'Bottle number' ELSE replace(field_name,'_',' ') END||': '||CASE value WHEN 'unknown' THEN 'Unable to verify' WHEN '' THEN 'Not recorded' ELSE CASE WHEN field_name='bottle_number' THEN value ELSE replace(value,'_',' ') END END,E'\n' ORDER BY ord) INTO readings FROM jsonb_array_elements_text(COALESCE(r->field_key,'[]'::jsonb)) WITH ORDINALITY x(value,ord);
   v_notes:=concat_ws(E'\n',v_notes,readings);
  END LOOP;
 END IF;
 actor:=COALESCE(auth.jwt()->>'email',auth.uid()::text);
 UPDATE public.inventory_check_items SET drug_response=p_response,drug_photo_id=photo,result=outcome,notes=v_notes,numeric_reading=CASE WHEN s->>'mode' IN ('numeric','mileage','psi') AND COALESCE(r->>'value','')<>'' THEN (r->>'value')::numeric ELSE NULL END,checked_by=CASE WHEN p_complete THEN actor ELSE NULL END,checked_at=CASE WHEN p_complete THEN now() ELSE NULL END WHERE id=item.id AND department_id=p_department_id RETURNING * INTO item;
 IF outcome IN ('failed','missing','damaged') THEN
  v_priority:=CASE WHEN outcome='missing' THEN 'high' ELSE 'medium' END;
  IF (SELECT count(*) FROM public.inventory_readiness_exceptions WHERE department_id=p_department_id AND check_item_id=item.id AND status<>'resolved')>1 THEN RAISE EXCEPTION 'Multiple open findings need administrator review'; END IF;
  SELECT id INTO exception_id FROM public.inventory_readiness_exceptions WHERE department_id=p_department_id AND check_item_id=item.id AND status<>'resolved' FOR UPDATE;
  IF exception_id IS NULL THEN
   INSERT INTO public.inventory_readiness_exceptions(department_id,apparatus_id,equipment_id,check_item_id,result,priority,notes,status,out_of_service,opened_by,issue_categories,assigned_employee_ids,assigned_employee_names,evidence_photo_id) VALUES(p_department_id,inspection.apparatus_id,item.equipment_id,item.id,outcome,v_priority,v_notes,'open',false,actor,ARRAY['equipment'],'{}','{}',photo) RETURNING id INTO exception_id;
  ELSE UPDATE public.inventory_readiness_exceptions SET result=outcome,priority=v_priority,notes=v_notes,evidence_photo_id=photo WHERE id=exception_id AND department_id=p_department_id; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.inventory_work_orders WHERE department_id=p_department_id AND linked_exception_id=exception_id AND status<>'closed') THEN
   INSERT INTO public.inventory_work_orders(department_id,apparatus_id,equipment_id,linked_exception_id,status,priority,summary,details,opened_by) VALUES(p_department_id,inspection.apparatus_id,item.equipment_id,exception_id,'new',v_priority,'Equipment check needs attention: '||(s->>'title'),v_notes,actor);
  END IF;
 END IF;
 RETURN jsonb_build_object('saved',true,'checkItems',jsonb_build_array(to_jsonb(item)));
END $$;
