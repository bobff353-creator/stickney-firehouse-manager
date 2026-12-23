-- Opt in per equipment item. Previous check snapshots and non-daily
-- pressure forms keep their original rules and all submitted observations.
alter table public.inventory_equipment drop constraint inventory_daily_setup_valid;
alter table public.inventory_equipment add constraint inventory_daily_setup_valid
check (daily_setup is null or coalesce((
  jsonb_typeof(daily_setup) = 'object'
  and daily_setup->>'section' in ('vehicle','pump','equipment','tools')
  and (
    daily_setup - 'section' = '{}'::jsonb
    or (daily_setup = '{"section":"equipment","minimumPsi":4100}'::jsonb
        and quantity_required between 1 and 100
        and response_type in ('pass_fail','psi','equipment_readings'))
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

-- Use the existing versioned observation form. Preserve every required field
-- on a numbered bottle. Never source the threshold from a crew submission.
CREATE OR REPLACE FUNCTION public.inventory_guard_drug_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE inspection public.inventory_checks%ROWTYPE; equipment public.inventory_equipment%ROWTYPE; daily_pressure boolean; location text; outcome text;
BEGIN
 SELECT * INTO inspection FROM public.inventory_checks WHERE id=NEW.check_id AND department_id=NEW.department_id;
 IF TG_OP='INSERT' THEN
  SELECT * INTO equipment FROM public.inventory_equipment WHERE id=NEW.equipment_id AND department_id=NEW.department_id;
  daily_pressure:=inspection.check_type='daily' AND equipment.apparatus_id=inspection.apparatus_id
    AND equipment.daily_setup @> '{"minimumPsi":4100}'::jsonb;
  IF daily_pressure AND equipment.response_type='pass_fail' THEN
    equipment.response_type:=CASE WHEN equipment.quantity_required>1 THEN 'equipment_readings' ELSE 'psi' END;
  END IF;
  IF daily_pressure AND equipment.response_type='equipment_readings'
    AND NOT ('psi'=ANY(coalesce(equipment.check_fields, ARRAY[]::text[]))) THEN
    equipment.check_fields:=array_append(equipment.check_fields,'psi');
  END IF;
  IF inspection.check_type='drug' OR equipment.response_type IN ('medication','psi','fill_level','equipment_readings') THEN
   SELECT p.name||' · '||c.label INTO location FROM public.inventory_compartments c JOIN public.inventory_apparatus_profiles p ON p.id=c.apparatus_id AND p.department_id=c.department_id WHERE c.id=equipment.compartment_id AND c.department_id=NEW.department_id;
   NEW.drug_schema:=jsonb_build_object('version',1,'title',equipment.name,'mode',equipment.response_type,'requiredFields',to_jsonb(equipment.check_fields),'expectedQuantity',equipment.quantity_required,'location',COALESCE(location,''))::text;
   IF daily_pressure THEN
     NEW.drug_schema:=(NEW.drug_schema::jsonb || '{"minimumPsi":4100}'::jsonb)::text;
   END IF;
   IF NEW.result<>'pending' OR NEW.drug_response IS NOT NULL OR NEW.drug_photo_id IS NOT NULL THEN RAISE EXCEPTION 'New drug observations must start unanswered'; END IF;
  ELSE NEW.drug_schema:=NULL; END IF;
  NEW.drug_response_version:=0;
 ELSE
  IF NEW.drug_schema IS DISTINCT FROM OLD.drug_schema THEN RAISE EXCEPTION 'Saved logging format cannot change'; END IF;
  IF OLD.drug_schema IS NOT NULL AND (NEW.department_id<>OLD.department_id OR NEW.check_id<>OLD.check_id OR NEW.equipment_id<>OLD.equipment_id OR inspection.status<>'in_progress') THEN RAISE EXCEPTION 'Saved drug observations cannot move or change after completion'; END IF;
  NEW.drug_response_version:=OLD.drug_response_version+CASE WHEN NEW.drug_response IS DISTINCT FROM OLD.drug_response OR NEW.result IS DISTINCT FROM OLD.result OR NEW.drug_photo_id IS DISTINCT FROM OLD.drug_photo_id THEN 1 ELSE 0 END;
 END IF;
 IF NEW.drug_schema IS NOT NULL THEN
  outcome:=public.inventory_drug_outcome(NEW.drug_schema::jsonb,COALESCE(NEW.drug_response::jsonb,'{}'::jsonb),NEW.result<>'pending');
  IF NEW.result<>outcome THEN RAISE EXCEPTION 'Complete the saved drug logging fields to save this result'; END IF;
  IF NEW.result IN ('failed','missing','damaged') AND (NEW.drug_photo_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.inventory_deficiency_photos p WHERE p.id=NEW.drug_photo_id AND p.department_id=NEW.department_id AND p.apparatus_id=inspection.apparatus_id AND p.check_item_id=NEW.id)) THEN RAISE EXCEPTION 'Attach a photo documenting this drug inventory issue'; END IF;
 ELSIF NEW.drug_response IS NOT NULL OR NEW.drug_photo_id IS NOT NULL THEN RAISE EXCEPTION 'This item has no saved drug logging format'; END IF;
 RETURN NEW;
END $function$;

-- Both draft and final saves go through this function. A low value is
-- never persisted. Unreadable or missing bottles retain the issue workflow.
CREATE OR REPLACE FUNCTION public.inventory_drug_outcome(s jsonb, r jsonb, complete boolean)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
 IF mode='psi' AND s->>'minimumPsi'='4100' AND COALESCE(r->>'value','')<>'' AND (r->>'value')::numeric<4100 THEN
  RAISE EXCEPTION 'Top off bottle. Minimum 4,100 PSI. Recheck the pressure before saving.';
 END IF;
 IF mode='fill_level' AND COALESCE(r->>'value','')<>'' AND r->>'value' NOT IN ('empty','quarter','half','three_quarters','full') THEN RAISE EXCEPTION 'Choose a valid fill level'; END IF;
 IF mode='equipment_readings' THEN
  IF jsonb_typeof(s->'requiredFields') IS DISTINCT FROM 'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(s->'requiredFields') x WHERE x NOT IN ('expiration_date','psi','fill_level','text','bottle_number')) THEN RAISE EXCEPTION 'Review the required item fields'; END IF;
  FOR k IN SELECT value FROM jsonb_array_elements_text(s->'requiredFields') LOOP
   expected_key:=CASE k WHEN 'expiration_date' THEN 'expirations' WHEN 'bottle_number' THEN 'bottleNumbers' WHEN 'psi' THEN 'pressures' WHEN 'fill_level' THEN 'fillLevels' ELSE 'entries' END;
   FOR v IN SELECT value FROM jsonb_array_elements_text(COALESCE(r->expected_key,'[]'::jsonb)) LOOP
    IF v='unknown' AND k<>'text' THEN issue:=true;
    ELSIF k='psi' AND v<>'' AND (v !~ '^([0-9]+([.][0-9]*)?|[.][0-9]+)$' OR v::numeric>6000) THEN RAISE EXCEPTION 'Enter PSI from 0 to 6000 or mark unable to verify';
    ELSIF k='psi' AND v<>'' AND s->>'minimumPsi'='4100' AND v::numeric<4100 THEN
     RAISE EXCEPTION 'Top off bottle. Minimum 4,100 PSI. Recheck the pressure before saving.';
    ELSIF k='psi' AND v<>'' AND s->>'minimumPsi' IS DISTINCT FROM '4100' AND (s->'requiredFields' ? 'bottle_number') AND v::numeric<>4500 THEN issue:=true;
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
END $function$;
