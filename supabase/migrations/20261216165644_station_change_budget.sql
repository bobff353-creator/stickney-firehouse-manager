-- Retain the existing trigger's transaction, department and private broadcast boundaries.
-- No edits to operational records, grants, source-table triggers or dispatch logic.
CREATE OR REPLACE FUNCTION firehouse.notify_operational_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE dept uuid; configured uuid; part text; version bigint; event_id uuid; channel text; sent boolean;
 changed_sections text := TG_ARGV[0]; meta_key text;
BEGIN
 IF current_setting('role',true)='authenticated' AND auth.uid() IS NULL THEN
  RAISE EXCEPTION 'Authenticated source writes require a verified identity';
 END IF;
 IF TG_OP='UPDATE' AND to_jsonb(NEW) IS NOT DISTINCT FROM to_jsonb(OLD) THEN RETURN NULL; END IF;
 -- Only the actual board settings affect notes. Heartbeats, pending codes
 -- and unrelated settings stay quiet. Rig-only changes affect staffing.
 IF TG_TABLE_SCHEMA='firehouse' AND TG_TABLE_NAME='system_meta' AND TG_ARGV[0]='chief' THEN
   meta_key := coalesce(to_jsonb(NEW)->>'key',to_jsonb(OLD)->>'key','');
   IF TG_OP='UPDATE' AND (to_jsonb(NEW)->>'key') IS DISTINCT FROM (to_jsonb(OLD)->>'key') THEN
     changed_sections := 'chief,staffing';
   ELSIF meta_key ~ '^station-rig:[a-f0-9-]+:' THEN
     changed_sections := 'staffing';
   ELSIF meta_key NOT IN ('board-configuration:stickney:v1','board-links:stickney:v1')
     AND meta_key !~ '^station-tv:v1:[a-f0-9-]+$' THEN
     RETURN NULL;
   END IF;
 END IF;
 -- The board reads check headers, schedules, and readiness exceptions. Per-item
 -- edits are never projected. Those three owning tables still signal changes.
 IF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='inventory_check_items' AND TG_ARGV[0]='dashboard,duties' THEN RETURN NULL; END IF;
 IF TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='inventory_checks' AND TG_OP='UPDATE'
    AND TG_ARGV[0]='dashboard,duties' AND NOT EXISTS(
      SELECT 1 FROM unnest(ARRAY['id','department_id','apparatus_id','check_type','status','started_at','completed_at','review_status']) k
      WHERE to_jsonb(NEW)->k IS DISTINCT FROM to_jsonb(OLD)->k
    ) THEN RETURN NULL; END IF;
 SELECT id INTO configured FROM public.departments WHERE slug='stickney-fire-department';
 IF configured IS NULL THEN RAISE EXCEPTION 'Operational department is not configured'; END IF;
 FOR dept IN SELECT DISTINCT value::uuid FROM unnest(CASE WHEN TG_TABLE_SCHEMA='public'
  THEN ARRAY[to_jsonb(NEW)->>'department_id',to_jsonb(OLD)->>'department_id']
  ELSE ARRAY[configured::text] END) d(value) WHERE value IS NOT NULL
 LOOP
  IF dept<>configured THEN CONTINUE; END IF;
  -- Serialize revision locks per department even when a transaction touches
  -- several source tables in a different order. Source rows retain their locks.
  PERFORM pg_advisory_xact_lock(hashtextextended('operational:'||dept::text,0));
  FOR part IN SELECT value FROM unnest(string_to_array(changed_sections,',')) s(value) ORDER BY value LOOP
   INSERT INTO firehouse.operational_revisions(department_id,section,revision,updated_at) VALUES(dept,part,1,clock_timestamp())
   ON CONFLICT(department_id,section) DO UPDATE SET revision=operational_revisions.revision+1,updated_at=excluded.updated_at
   RETURNING revision INTO version;
   event_id:=gen_random_uuid();
   channel:=firehouse.operational_topic(dept,CASE WHEN part='respond' THEN 'respond' ELSE 'board' END);
   sent:=false;
   BEGIN
    PERFORM realtime.send(jsonb_build_object('id',event_id,'section',part,'revision',version::text),'changed',channel,true);
    SELECT EXISTS(SELECT 1 FROM realtime.messages WHERE inserted_at=transaction_timestamp()::timestamp
     AND topic=channel AND extension='broadcast' AND private IS TRUE AND payload->>'id'=event_id::text) INTO sent;
   EXCEPTION WHEN OTHERS THEN sent:=false;
   END;
   UPDATE firehouse.operational_revisions SET queued=sent WHERE department_id=dept AND section=part;
  END LOOP;
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION firehouse.notify_operational_change() FROM PUBLIC,anon,authenticated,service_role;
