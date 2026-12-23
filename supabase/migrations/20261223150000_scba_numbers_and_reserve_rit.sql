-- Keep unique physical IDs within each type at Stickney. Preserve other
-- departments' shared numbering, retired numbers, barcodes and all equipment IDs.
CREATE UNIQUE INDEX inventory_air_number_per_kind ON public.inventory_equipment (
 department_id, lower(btrim(asset_number)),
 (CASE WHEN department_id='14a76771-4c24-481b-8def-e6cce005c17b'::uuid THEN scba_asset_kind ELSE '' END)
) WHERE scba_asset_kind IS NOT NULL;
DROP INDEX public.inventory_air_asset_number;
ALTER INDEX public.inventory_air_number_per_kind RENAME TO inventory_air_asset_number;

-- Only new air checks follow the engine order. Resume returns the saved snapshot.
CREATE OR REPLACE FUNCTION public.inventory_start_air_check(p_department uuid, p_apparatus uuid, p_shift text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY INVOKER
 SET search_path TO ''
AS $function$
DECLARE v_check_id uuid; template public.inventory_scba_templates; rig public.inventory_apparatus_profiles; asset record; position text; seq int:=0; matches int; actor text; rit_pack boolean; is_reserve boolean := false;
BEGIN
 IF NOT private.inventory_can_write(p_department) OR (p_department='14a76771-4c24-481b-8def-e6cce005c17b'::uuid AND NOT private.portal_has_permission('inventory.check')) THEN RAISE EXCEPTION 'Inventory check permission required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_department::text,731));
 SELECT id INTO v_check_id FROM public.inventory_checks WHERE department_id=p_department AND apparatus_id=p_apparatus AND check_type='air_pack' AND status='in_progress' LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('checkId',v_check_id,'resumed',true); END IF;
 SELECT * INTO rig FROM public.inventory_apparatus_profiles WHERE department_id=p_department AND id=p_apparatus;
 IF NOT FOUND OR lower(rig.name)='1211' OR lower(rig.name) LIKE '%utv%' OR lower(rig.asset_type)='utv' THEN RAISE EXCEPTION 'Choose an apparatus that uses air checks'; END IF;
 IF p_department='14a76771-4c24-481b-8def-e6cce005c17b'::uuid AND rig.name IN ('1201','1203') THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('engine-weekly:' || p_department::text, 0));
  SELECT EXISTS (
   SELECT 1 FROM public.inventory_engine_weekly_roles r
   WHERE r.department_id=p_department AND r.first_out IN ('1201','1203') AND r.first_out<>rig.name
  ) INTO is_reserve;
 END IF;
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
  IF template.include_rit AND NOT is_reserve AND NOT rit_pack THEN
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'rit','R.I.T. Bag',seq);
  END IF;
  FOR n IN 1..template.spare_bottle_count LOOP
   seq:=seq+1;
   INSERT INTO public.inventory_scba_check_entries(department_id,check_id,section,label,sort_order) VALUES(p_department,v_check_id,'spare','Spare #'||n,seq);
  END LOOP;
 END IF;
 FOR asset IN SELECT e.*,c.label location FROM public.inventory_equipment e JOIN public.inventory_compartments c ON c.id=e.compartment_id AND c.department_id=e.department_id
  WHERE e.department_id=p_department AND e.apparatus_id=p_apparatus AND e.scba_asset_kind IS NOT NULL AND e.retired_at IS NULL
    AND (NOT is_reserve OR e.scba_check_slot IS NULL OR e.scba_check_slot NOT IN ('rit:pack','rit:R.I.T. Bag'))
  ORDER BY e.scba_asset_kind DESC, e.asset_number LOOP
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
