-- Snapshot both physical IDs on one pack result. Older and in-progress checks stay untouched.
ALTER TABLE public.inventory_scba_check_entries
 ADD COLUMN mounted_equipment_id uuid REFERENCES public.inventory_equipment(id),
 ADD COLUMN mounted_asset_number text;
CREATE INDEX inventory_mounted_history ON public.inventory_scba_check_entries(department_id,mounted_equipment_id) WHERE mounted_equipment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.inventory_save_air_asset(p_department uuid, p_id uuid, p_expected_updated_at timestamp with time zone, p_asset jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE old_row public.inventory_equipment; new_row public.inventory_equipment; place public.inventory_compartments; rig public.inventory_apparatus_profiles; template public.inventory_scba_templates; slot text;
BEGIN
 IF NOT private.inventory_can_admin(p_department) THEN RAISE EXCEPTION 'Inventory setup permission required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_department::text,731));
 SELECT * INTO old_row FROM public.inventory_equipment WHERE department_id=p_department AND id=p_id FOR UPDATE;
 IF FOUND AND (old_row.scba_asset_kind IS NULL OR old_row.retired_at IS NOT NULL) THEN RAISE EXCEPTION 'This is not an active registered air asset'; END IF;
 SELECT * INTO place FROM public.inventory_compartments WHERE department_id=p_department AND id=(p_asset->>'compartment_id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose a saved department location'; END IF;
 SELECT * INTO rig FROM public.inventory_apparatus_profiles WHERE department_id=p_department AND id=place.apparatus_id;
 IF NOT FOUND OR lower(rig.name)='1211' OR lower(rig.name) LIKE '%utv%' OR lower(rig.asset_type)='utv' THEN RAISE EXCEPTION 'Choose an apparatus that uses air checks'; END IF;
 IF p_asset->>'scba_asset_kind' IS NULL OR p_asset->>'scba_asset_kind' NOT IN ('pack','bottle') OR length(btrim(coalesce(p_asset->>'asset_number',''))) NOT BETWEEN 1 AND 80 OR length(btrim(coalesce(p_asset->>'name',''))) NOT BETWEEN 1 AND 240 THEN RAISE EXCEPTION 'Type, unique ID, and name are required'; END IF;
 IF old_row.id IS NOT NULL AND old_row.scba_asset_kind<>p_asset->>'scba_asset_kind' THEN RAISE EXCEPTION 'A pack cannot be changed into a bottle'; END IF;
 new_row:=jsonb_populate_record(old_row,p_asset);
 new_row.id:=p_id; new_row.department_id:=p_department; new_row.apparatus_id:=place.apparatus_id; new_row.compartment_id:=place.id;
 new_row.asset_number:=btrim(new_row.asset_number); new_row.name:=btrim(new_row.name);
 new_row.quantity_required:=1; new_row.item_type:='individual'; new_row.equipment_category:='air_pack';
 slot:=nullif(btrim(new_row.scba_check_slot),''); new_row.scba_check_slot:=slot;
 IF old_row.id IS NOT NULL AND (old_row.apparatus_id <> place.apparatus_id OR
      slot = 'rit:pack')
    AND EXISTS (SELECT 1 FROM public.inventory_equipment b WHERE b.department_id=p_department
      AND b.apparatus_id=old_row.apparatus_id AND b.retired_at IS NULL AND b.scba_check_slot='mounted:'||p_id)
 THEN RAISE EXCEPTION 'Reassign the mounted bottle before moving this pack.'; END IF;
 IF slot LIKE 'mounted:%' THEN
  IF new_row.scba_asset_kind <> 'bottle' OR NOT EXISTS (
    SELECT 1 FROM public.inventory_equipment p WHERE p.department_id=p_department
    AND p.apparatus_id=place.apparatus_id AND p.scba_asset_kind='pack' AND p.retired_at IS NULL
    AND p.scba_check_slot IS DISTINCT FROM 'rit:pack' AND 'mounted:'||p.id=slot
  ) THEN RAISE EXCEPTION 'Choose a current pack on this rig.'; END IF;
 ELSIF slot='rit:pack' AND new_row.scba_asset_kind='pack' THEN NULL;
 ELSIF slot='rit:R.I.T. Bag' AND new_row.scba_asset_kind='bottle' THEN NULL;
 ELSIF slot IS NOT NULL THEN
  SELECT * INTO template FROM public.inventory_scba_templates WHERE department_id=p_department AND apparatus_id=place.apparatus_id AND active;
  IF NOT FOUND OR NOT (
   (new_row.scba_asset_kind='pack' AND slot=ANY(ARRAY(SELECT 'pack:'||unnest(template.pack_positions)))) OR
   (new_row.scba_asset_kind='bottle' AND ((template.include_rit AND slot='rit:R.I.T. Bag') OR slot=ANY(ARRAY(SELECT 'spare:Spare #'||generate_series(1,template.spare_bottle_count)))))
  ) THEN RAISE EXCEPTION 'That checklist position changed. Choose a current position or Additional item'; END IF;
 END IF;
 IF old_row.id IS NOT NULL THEN
  IF to_jsonb(old_row)=to_jsonb(new_row) THEN RETURN jsonb_build_object('id',old_row.id,'changed',false); END IF;
  IF p_expected_updated_at IS DISTINCT FROM old_row.updated_at THEN RAISE EXCEPTION 'This record changed on another screen. Reopen it before saving' USING ERRCODE='PT409'; END IF;
  UPDATE public.inventory_equipment SET name=new_row.name,asset_number=new_row.asset_number,sku=new_row.sku,
   manufacturer=new_row.manufacturer,model=new_row.model,serial_number=new_row.serial_number,barcode=new_row.barcode,
   purchase_date=new_row.purchase_date,in_service_date=new_row.in_service_date,expiration_date=new_row.expiration_date,
   last_serviced_date=new_row.last_serviced_date,service_interval_months=new_row.service_interval_months,service_reminder_months=new_row.service_reminder_months,
   hydro_test_date=new_row.hydro_test_date,hydro_due_date=new_row.hydro_due_date,scba_notes=new_row.scba_notes,
   apparatus_id=new_row.apparatus_id,compartment_id=new_row.compartment_id,scba_check_slot=slot,updated_at=clock_timestamp()
   WHERE department_id=p_department AND id=p_id RETURNING * INTO new_row;
 ELSE
  IF p_expected_updated_at IS NOT NULL THEN RAISE EXCEPTION 'The record no longer exists. Refresh the list'; END IF;
  INSERT INTO public.inventory_equipment(id,department_id,apparatus_id,compartment_id,name,scba_asset_kind,asset_number,sku,manufacturer,model,serial_number,barcode,purchase_date,in_service_date,expiration_date,hydro_test_date,hydro_due_date,scba_notes,scba_check_slot,last_serviced_date,service_interval_months,service_reminder_months,quantity_required,item_type,equipment_category,check_types)
   VALUES(p_id,p_department,place.apparatus_id,place.id,new_row.name,new_row.scba_asset_kind,new_row.asset_number,new_row.sku,new_row.manufacturer,new_row.model,new_row.serial_number,new_row.barcode,new_row.purchase_date,new_row.in_service_date,new_row.expiration_date,new_row.hydro_test_date,new_row.hydro_due_date,new_row.scba_notes,slot,new_row.last_serviced_date,new_row.service_interval_months,new_row.service_reminder_months,1,'individual','air_pack',ARRAY['air_pack']) RETURNING * INTO new_row;
 END IF;
 IF new_row.id IS NULL THEN RAISE EXCEPTION 'The record could not be saved'; END IF;
 RETURN jsonb_build_object('id',new_row.id,'changed',true);
END $function$
;

CREATE OR REPLACE FUNCTION public.inventory_start_air_check(p_department uuid, p_apparatus uuid, p_shift text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE v_check_id uuid; template public.inventory_scba_templates; rig public.inventory_apparatus_profiles; asset record; position text; seq int:=0; matches int; actor text; rit_pack boolean;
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
 SELECT EXISTS(SELECT 1 FROM public.inventory_equipment WHERE department_id=p_department AND apparatus_id=p_apparatus AND retired_at IS NULL AND scba_check_slot='rit:pack' AND scba_asset_kind='pack') INTO rit_pack;
 SELECT * INTO template FROM public.inventory_scba_templates WHERE department_id=p_department AND apparatus_id=p_apparatus AND active;
 IF FOUND THEN
  FOREACH position IN ARRAY template.pack_positions LOOP
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'pack',position,seq);
  END LOOP;
  IF template.include_rit AND NOT rit_pack THEN
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'rit','R.I.T. Bag',seq);
  END IF;
  FOR n IN 1..template.spare_bottle_count LOOP
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'spare','Spare #'||n,seq);
  END LOOP;
 END IF;
 FOR asset IN SELECT e.*,c.label location FROM public.inventory_equipment e JOIN public.inventory_compartments c ON c.id=e.compartment_id AND c.department_id=e.department_id
  WHERE e.department_id=p_department AND e.apparatus_id=p_apparatus AND e.scba_asset_kind IS NOT NULL AND e.retired_at IS NULL ORDER BY e.scba_asset_kind DESC, e.asset_number LOOP
  -- Packs sort before bottles. Only fold a bottle into an actual pack on this check.
  IF asset.scba_asset_kind='bottle' AND (asset.scba_check_slot LIKE 'mounted:%' OR asset.scba_check_slot='rit:R.I.T. Bag') THEN
   UPDATE public.inventory_scba_check_entries entry SET
    mounted_equipment_id=asset.id, mounted_asset_number=asset.asset_number, cylinder_number=asset.asset_number,
    label=left(entry.label, -length(' · ID '||entry.asset_number))||' · Pack '||entry.asset_number||' · Bottle '||asset.asset_number||
      coalesce(' ('||substring(asset.name from '([0-9]+ min) bottle$')||')','')
   FROM public.inventory_equipment pack WHERE pack.department_id=p_department AND pack.apparatus_id=p_apparatus
    AND pack.scba_asset_kind='pack' AND pack.retired_at IS NULL AND pack.id=entry.equipment_id
    AND entry.department_id=p_department AND entry.check_id=v_check_id AND entry.section='pack'
    AND entry.mounted_equipment_id IS NULL AND
    ((asset.scba_check_slot='mounted:'||pack.id AND pack.scba_check_slot IS DISTINCT FROM 'rit:pack')
      OR (asset.scba_check_slot='rit:R.I.T. Bag' AND pack.scba_check_slot='rit:pack'));
   IF FOUND THEN CONTINUE; END IF;
  END IF;
  UPDATE public.inventory_scba_check_entries entry SET equipment_id=asset.id,asset_number=asset.asset_number,location_snapshot=rig.name||' · '||asset.location,
   label=entry.label||' · ID '||asset.asset_number,
   harness_number=CASE WHEN asset.scba_asset_kind='pack' THEN asset.asset_number ELSE NULL END,
   cylinder_number=CASE WHEN asset.scba_asset_kind='bottle' THEN asset.asset_number ELSE NULL END
   WHERE entry.department_id=p_department AND entry.check_id=v_check_id AND entry.equipment_id IS NULL AND entry.section||':'||entry.label=asset.scba_check_slot;
  GET DIAGNOSTICS matches=ROW_COUNT;
  IF matches=0 THEN
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order,equipment_id,asset_number,location_snapshot,harness_number,cylinder_number)
    VALUES(p_department,v_check_id,CASE WHEN asset.scba_asset_kind='pack' THEN 'pack' WHEN asset.scba_check_slot='rit:R.I.T. Bag' THEN 'rit' ELSE 'spare' END,CASE WHEN asset.scba_check_slot='rit:pack' THEN 'RIT bag' WHEN asset.scba_check_slot='rit:R.I.T. Bag' THEN 'RIT bag · Bottle' ELSE asset.name END||' · ID '||asset.asset_number,seq,asset.id,asset.asset_number,rig.name||' · '||asset.location,CASE WHEN asset.scba_asset_kind='pack' THEN asset.asset_number ELSE NULL END,CASE WHEN asset.scba_asset_kind='bottle' THEN asset.asset_number ELSE NULL END);
  END IF;
 END LOOP;
 -- Name the saved rows after matching registered assets to their existing slot keys.
 IF cardinality(template.spare_bottle_labels) = template.spare_bottle_count THEN
   UPDATE public.inventory_scba_check_entries entry
   SET label = template.spare_bottle_labels[slots.n] ||
     CASE WHEN entry.asset_number IS NULL THEN '' ELSE ' · Bottle ' || entry.asset_number ||
       coalesce(' ('||(SELECT substring(b.name from '([0-9]+ min) bottle$') FROM public.inventory_equipment b
         WHERE b.department_id=p_department AND b.apparatus_id=p_apparatus AND b.id=entry.equipment_id)||')','') END
   FROM generate_series(1,template.spare_bottle_count) slots(n)
   WHERE entry.department_id = p_department AND entry.check_id = v_check_id AND entry.section = 'spare'
     AND entry.label = 'Spare #' || slots.n || CASE WHEN entry.asset_number IS NULL THEN '' ELSE ' · ID ' || entry.asset_number END;
 END IF;
 IF seq=0 THEN RAISE EXCEPTION 'Register an air asset or configure the weekly checklist before starting'; END IF;
 RETURN jsonb_build_object('checkId',v_check_id,'resumed',false);
END $function$
;

CREATE OR REPLACE FUNCTION public.inventory_air_check_history(p_department uuid, p_equipment uuid, p_before_time timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE sql SECURITY INVOKER
 STABLE
 SET search_path TO ''
AS $function$
  select to_jsonb(i) || jsonb_build_object('started_at',c.started_at,'apparatus_id',c.apparatus_id,'check_type',c.check_type)
  from public.inventory_scba_check_entries i join public.inventory_checks c on c.id = i.check_id and c.department_id = p_department
  where i.department_id = p_department and (i.equipment_id = p_equipment or i.mounted_equipment_id = p_equipment)
    and (p_before_time is null or (c.started_at,i.id) < (p_before_time,p_before_id))
  order by c.started_at desc,i.id desc limit 26;
$function$
;

-- Convert the verified legacy 1204 template once, through the signed-in admin.
-- Refuse changed positions, missing locations, duplicate numbers or partial imports.
CREATE FUNCTION public.inventory_register_1204_air(p_department uuid,p_apparatus uuid,p_version timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE t public.inventory_scba_templates; loc uuid; pack_id uuid; pieces text[]; n int;
 positions text[]:=ARRAY[]::text[]; spares text[]:=ARRAY[]::text[]; changed int; src text;
BEGIN
 IF private.inventory_can_admin(p_department) IS NOT TRUE OR private.portal_has_permission('inventory.setup.manage') IS NOT TRUE
   OR p_department IS DISTINCT FROM '14a76771-4c24-481b-8def-e6cce005c17b'::uuid
 THEN RAISE EXCEPTION 'Inventory setup permission required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_department::text,731));
 SELECT c.id INTO STRICT loc FROM public.inventory_compartments c JOIN public.inventory_apparatus_profiles r
  ON r.id=c.apparatus_id AND r.department_id=p_department AND r.name='1204'
  WHERE c.department_id=p_department AND c.apparatus_id=p_apparatus AND c.label='SCBA';
 SELECT * INTO STRICT t FROM public.inventory_scba_templates WHERE department_id=p_department
   AND apparatus_id=p_apparatus AND active FOR UPDATE;
 IF p_version IS NULL OR t.updated_at IS DISTINCT FROM p_version OR cardinality(t.pack_positions) IS DISTINCT FROM 5
    OR t.spare_bottle_count IS DISTINCT FROM 8 OR cardinality(t.spare_bottle_labels) IS DISTINCT FROM 8
    OR t.pack_positions[2] IS DISTINCT FROM 'Engineer' OR t.include_rit IS DISTINCT FROM false
    OR EXISTS(SELECT 1 FROM public.inventory_equipment WHERE department_id=p_department AND apparatus_id=p_apparatus AND scba_asset_kind IS NOT NULL)
 THEN RAISE EXCEPTION 'Review the current air checklist before registering.' USING ERRCODE='PT409'; END IF;

 FOR n IN 1..5 LOOP
  src:=t.pack_positions[n];
  IF n=2 THEN positions:=array_append(positions,src); CONTINUE; END IF;
  pieces:=regexp_match(src,'^(Officer|Rear [123]) · Pack ([0-9]+) · Bottle ([0-9]+) [(]30 min[)]$');
  IF pieces IS NULL OR pieces[1] IS DISTINCT FROM (ARRAY['Officer','Engineer','Rear 1','Rear 2','Rear 3'])[n]
    THEN RAISE EXCEPTION 'Review the pack positions.'; END IF;
  positions:=array_append(positions,pieces[1]);
 END LOOP;
 FOR n IN 1..8 LOOP
  pieces:=regexp_match(t.spare_bottle_labels[n],'^((Engineer|Officer)’s side [1-4]) · Bottle ([0-9]+) [(](30|60) min[)]$');
  IF pieces IS NULL OR pieces[1] IS DISTINCT FROM (CASE WHEN n<=4 THEN 'Engineer' ELSE 'Officer' END||'’s side '||((n-1)%4+1))
    THEN RAISE EXCEPTION 'Review the spare bottle positions.'; END IF;
  spares:=array_append(spares,pieces[1]);
 END LOOP;
 -- The assignment is now driven by the IDs. Preserve each original label in the asset notes.
 UPDATE public.inventory_scba_templates SET pack_positions=positions,spare_bottle_labels=spares,
  updated_at=clock_timestamp(),updated_by=coalesce(auth.jwt()->>'email',auth.uid()::text)
  WHERE department_id=p_department AND apparatus_id=p_apparatus AND id=t.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Checklist update not confirmed'; END IF;
 FOR n IN 1..5 LOOP
  IF n=2 THEN CONTINUE; END IF;
  src:=t.pack_positions[n]; pieces:=regexp_match(src,'Pack ([0-9]+) · Bottle ([0-9]+)');
  pack_id:=gen_random_uuid();
  PERFORM public.inventory_save_air_asset(p_department,pack_id,NULL,jsonb_build_object(
    'compartment_id',loc,'scba_asset_kind','pack','asset_number',pieces[1],'name',positions[n]||' · Air pack',
    'scba_notes',src,'scba_check_slot','pack:'||positions[n]));
  PERFORM public.inventory_save_air_asset(p_department,gen_random_uuid(),NULL,jsonb_build_object(
    'compartment_id',loc,'scba_asset_kind','bottle','asset_number',pieces[2],'name',positions[n]||' · 30 min bottle',
    'scba_notes',src,'scba_check_slot','mounted:'||pack_id));
 END LOOP;
 FOR n IN 1..8 LOOP
  src:=t.spare_bottle_labels[n]; pieces:=regexp_match(src,'Bottle ([0-9]+) [(]([0-9]+) min[)]');
  PERFORM public.inventory_save_air_asset(p_department,gen_random_uuid(),NULL,jsonb_build_object(
   'compartment_id',loc,'scba_asset_kind','bottle','asset_number',pieces[1],'name',spares[n]||' · '||pieces[2]||' min bottle',
   'scba_notes',src,'scba_check_slot','spare:Spare #'||n));
 END LOOP;
 UPDATE public.inventory_equipment SET check_types=array_remove(check_types,'inventory'), updated_at=clock_timestamp()
  WHERE department_id=p_department AND apparatus_id=p_apparatus AND compartment_id=loc
   AND retired_at IS NULL AND scba_asset_kind IS NULL AND parent_equipment_id IS NULL AND quantity_required=1
   AND check_types @> ARRAY['inventory','air_pack'] AND response_type='pass_fail'
   AND name ~ '^(Officer SCBA harness and cylinder at 4500 PSI|Engineer SCBA harness and cylinder at 4500 PSI|Rear [123] SCBA harness and cylinder at 4500 PSI|Driver side torpedo cylinder [12]|Officer side torpedo cylinder [1234])$';
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>11 THEN RAISE EXCEPTION 'Inventory rows changed. Review the 1204 checklist.'; END IF;
 RETURN jsonb_build_object('registered',16,'removedFromCount',changed);
END $$;
REVOKE ALL ON FUNCTION public.inventory_register_1204_air(uuid,uuid,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.inventory_register_1204_air(uuid,uuid,timestamptz) TO authenticated;
