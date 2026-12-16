-- Realtime stamps each inserted row with UTC clock time, not transaction start.
-- Verify the exact private event in this transaction's time window.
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
    SELECT EXISTS(SELECT 1 FROM realtime.messages WHERE inserted_at BETWEEN timezone('utc',transaction_timestamp()) AND timezone('utc',clock_timestamp())
     AND event='changed'
     AND topic=channel AND extension='broadcast' AND private IS TRUE AND payload->>'id'=event_id::text
     AND payload->>'section'=part AND payload->>'revision'=version::text) INTO sent;
   EXCEPTION WHEN OTHERS THEN sent:=false;
   END;
   UPDATE firehouse.operational_revisions SET queued=sent WHERE department_id=dept AND section=part;
  END LOOP;
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION firehouse.notify_operational_change() FROM PUBLIC,anon,authenticated,service_role;

-- Retain every revision in the catch-up packet, including failed broadcasts.
-- A queue failure forces fallback for two full topic lifetimes. An old failure
-- in an idle section must not disable change-driven reads indefinitely.
CREATE OR REPLACE FUNCTION firehouse.issue_operational_view_lease(p_department uuid,p_user uuid,p_scopes text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE checked timestamptz:=clock_timestamp(); scope_name text; results jsonb:='[]'::jsonb; versions jsonb; sent boolean;
 expires timestamptz:=date_trunc('minute',checked)+interval '1 minute'; topic_name text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.departments WHERE id=p_department AND slug='stickney-fire-department')
  OR p_user IS NULL OR NOT (p_scopes <@ ARRAY['respond','board']::text[]) THEN RAISE EXCEPTION 'Invalid operational view scope'; END IF;
 FOREACH scope_name IN ARRAY p_scopes LOOP
  topic_name:=firehouse.operational_topic(p_department,scope_name,checked);
  INSERT INTO firehouse.operational_view_leases(department_id,user_id,scope,topic,expires_at)
  VALUES(p_department,p_user,scope_name,topic_name,expires)
  ON CONFLICT(user_id,department_id,scope) DO UPDATE SET topic=excluded.topic,expires_at=excluded.expires_at
  WHERE operational_view_leases.topic IS DISTINCT FROM excluded.topic;
  SELECT coalesce(jsonb_object_agg(section,revision::text),'{}'::jsonb),coalesce(bool_and(queued) FILTER (WHERE updated_at >= checked - interval '2 minutes'),true) INTO versions,sent
  FROM firehouse.operational_revisions WHERE department_id=p_department AND (CASE WHEN scope_name='respond' THEN section='respond' ELSE section<>'respond' END);
  results:=results||jsonb_build_array(jsonb_build_object('scope',scope_name,'topic',topic_name,'expiresAt',expires,'revisions',versions,'queued',sent));
 END LOOP;
 RETURN jsonb_build_object('departmentId',p_department,'userId',p_user,'serverTime',checked,'leases',results);
END $$;
REVOKE ALL ON FUNCTION firehouse.issue_operational_view_lease(uuid,uuid,text[]) FROM PUBLIC,anon,authenticated,service_role;
