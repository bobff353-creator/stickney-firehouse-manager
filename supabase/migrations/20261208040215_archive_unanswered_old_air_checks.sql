-- Preserve two old unanswered checklists that otherwise shadow their rig templates.
-- These maintenance archives have no replacement until a crew member starts a check.
ALTER TABLE public.inventory_check_archives ALTER COLUMN replacement_check_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.inventory_guard_archive_insert() RETURNS trigger
 LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE original public.inventory_checks%ROWTYPE; replacement public.inventory_checks%ROWTYPE;
BEGIN
 SELECT * INTO original FROM public.inventory_checks WHERE id=NEW.check_id AND department_id=NEW.department_id;
 IF NEW.replacement_check_id IS NULL THEN
   IF current_user <> 'postgres' OR auth.uid() IS NOT NULL OR original.id IS NULL
      OR original.check_type <> 'air_pack' OR original.status <> 'cancelled' OR original.completed_at IS NOT NULL THEN
     RAISE EXCEPTION 'Only maintenance can archive an unfinished air check without a replacement' USING ERRCODE='42501';
   END IF;
   NEW.archived_at := now();
   NEW.archived_by := 'Apparatus checklist maintenance';
   RETURN NEW;
 END IF;
 IF auth.uid() IS NULL OR NOT private.inventory_can_admin(NEW.department_id) THEN RAISE EXCEPTION 'Inventory setup permission required' USING ERRCODE='42501'; END IF;
 SELECT * INTO replacement FROM public.inventory_checks WHERE id=NEW.replacement_check_id AND department_id=NEW.department_id;
 IF original.id IS NULL OR replacement.id IS NULL OR original.status<>'cancelled' OR original.completed_at IS NOT NULL OR original.check_type<>'weekly' OR replacement.check_type<>'weekly' OR original.apparatus_id<>replacement.apparatus_id OR replacement.status<>'in_progress' OR original.id=replacement.id THEN RAISE EXCEPTION 'An archive must link the original unfinished weekly check to its department replacement'; END IF;
 NEW.archived_at:=now();NEW.archived_by:=COALESCE(auth.jwt()->>'email',auth.uid()::text);
 RETURN NEW;
END $$;

CREATE TRIGGER inventory_guard_archived_air_entry BEFORE INSERT OR UPDATE OR DELETE ON public.inventory_scba_check_entries
 FOR EACH ROW EXECUTE FUNCTION public.inventory_guard_archived_item();

DO $$
DECLARE
  dept CONSTANT uuid := '14a76771-4c24-481b-8def-e6cce005c17b';
  stale record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(dept::text,731));
  FOR stale IN
    SELECT c.id,p.name
    FROM public.inventory_checks c
    JOIN public.inventory_apparatus_profiles p ON p.id=c.apparatus_id AND p.department_id=c.department_id
    WHERE c.department_id=dept AND c.check_type='air_pack' AND c.status='in_progress' AND c.completed_at IS NULL
      AND (
        (p.name='1201' AND NOT EXISTS (
          SELECT 1 FROM public.inventory_scba_check_entries e WHERE e.department_id=dept AND e.check_id=c.id
        ))
        OR (p.name='1207' AND EXISTS (
          SELECT 1 FROM public.inventory_scba_check_entries e WHERE e.department_id=dept AND e.check_id=c.id
            AND e.section='pack' AND e.label='Rear Right'
        ) AND EXISTS (
          SELECT 1 FROM public.inventory_scba_templates t WHERE t.department_id=dept AND t.apparatus_id=p.id
            AND t.active AND cardinality(t.pack_positions)=3 AND t.spare_bottle_count=1
        ))
      )
    FOR UPDATE OF c
  LOOP
    PERFORM 1 FROM public.inventory_scba_check_entries e WHERE e.department_id=dept AND e.check_id=stale.id FOR UPDATE;
    PERFORM 1 FROM public.inventory_check_items i WHERE i.department_id=dept AND i.check_id=stale.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.inventory_check_items i
        WHERE i.department_id=dept AND i.check_id=stale.id
        AND (i.result<>'pending' OR i.checked_at IS NOT NULL OR i.checked_by IS NOT NULL
          OR i.numeric_reading IS NOT NULL OR NULLIF(btrim(i.notes),'') IS NOT NULL))
       OR EXISTS (SELECT 1 FROM public.inventory_scba_check_entries e
        WHERE e.department_id=dept AND e.check_id=stale.id
        AND (e.result<>'pending' OR e.checked_at IS NOT NULL OR e.checked_by IS NOT NULL
          OR e.psi IS NOT NULL OR NULLIF(btrim(e.notes),'') IS NOT NULL OR e.equipment_id IS NOT NULL
          OR NULLIF(btrim(e.harness_number),'') IS NOT NULL OR NULLIF(btrim(e.cylinder_number),'') IS NOT NULL))
       OR EXISTS (SELECT 1 FROM public.inventory_check_items i
        JOIN public.inventory_readiness_exceptions x ON x.check_item_id=i.id AND x.department_id=i.department_id
        WHERE i.department_id=dept AND i.check_id=stale.id)
    THEN CONTINUE;
    END IF;
    UPDATE public.inventory_checks SET status='cancelled' WHERE id=stale.id AND department_id=dept;
    INSERT INTO public.inventory_check_archives(check_id,department_id,reason,archived_by)
      VALUES(stale.id,dept,
        'Archived an unanswered older air checklist so the next crew check can open the current rig template.',
        'Apparatus checklist maintenance');
  END LOOP;
END $$;


CREATE OR REPLACE FUNCTION public.inventory_check_history_page(p_department uuid,p_apparatus uuid DEFAULT NULL,p_type text DEFAULT NULL,p_review text DEFAULT NULL,p_from date DEFAULT NULL,p_to date DEFAULT NULL,p_before_time timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH page AS MATERIALIZED (
  SELECT c.*,a.archived_at,a.archived_by,a.reason AS archive_reason,a.replacement_check_id
  FROM public.inventory_checks c LEFT JOIN public.inventory_check_archives a ON a.check_id=c.id AND a.department_id=c.department_id
  WHERE c.department_id=p_department AND(c.status='completed' OR(c.status='cancelled' AND a.check_id IS NOT NULL))
   AND(p_apparatus IS NULL OR c.apparatus_id=p_apparatus) AND(p_type IS NULL OR c.check_type=p_type)
   AND(p_review IS NULL OR(c.status='completed' AND c.review_status=p_review))
   AND(p_from IS NULL OR COALESCE(c.completed_at,a.archived_at)>=(p_from::timestamp AT TIME ZONE 'America/Chicago'))
   AND(p_to IS NULL OR COALESCE(c.completed_at,a.archived_at)<((p_to+1)::timestamp AT TIME ZONE 'America/Chicago'))
   AND(p_before_time IS NULL OR(c.started_at,c.id)<(p_before_time,p_before_id))
  ORDER BY c.started_at DESC,c.id DESC LIMIT 26
 )
 SELECT to_jsonb(c)||jsonb_build_object('apparatus_name',COALESCE(a.name,''),'item_count',totals.items,'passed_count',totals.passed,'issue_count',totals.issues)
 FROM page c LEFT JOIN public.inventory_apparatus_profiles a ON a.id=c.apparatus_id AND a.department_id=p_department
 CROSS JOIN LATERAL(SELECT count(*) items,count(*) FILTER(WHERE result='pass') passed,count(*) FILTER(WHERE result IN('failed','missing','damaged')) issues
 FROM(SELECT i.result FROM public.inventory_check_items i WHERE i.check_id=c.id AND i.department_id=p_department AND (c.check_type<>'air_pack' OR NOT EXISTS (SELECT 1 FROM public.inventory_scba_check_entries e WHERE e.department_id=p_department AND e.check_id=c.id))
 UNION ALL SELECT i.result FROM public.inventory_scba_check_entries i WHERE i.check_id=c.id AND i.department_id=p_department AND c.check_type='air_pack') results) totals
 ORDER BY c.started_at DESC,c.id DESC;
$$;
CREATE OR REPLACE FUNCTION public.inventory_check_report(p_department uuid,p_check uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT jsonb_build_object('check',to_jsonb(c)||jsonb_build_object('apparatus_name',COALESCE(a.name,''),'archived_at',archive.archived_at,'archived_by',archive.archived_by,'archive_reason',archive.reason,'replacement_check_id',archive.replacement_check_id),
 'items',CASE WHEN c.check_type='air_pack' AND EXISTS (SELECT 1 FROM public.inventory_scba_check_entries e WHERE e.department_id=p_department AND e.check_id=c.id) THEN COALESCE((SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('equipment_name',i.label,'compartment_label',CASE i.section WHEN 'pack' THEN 'SCBA packs' WHEN 'rit' THEN 'R.I.T. bag' ELSE 'Spare bottles' END,'numeric_reading',i.psi) ORDER BY i.sort_order,i.id) FROM public.inventory_scba_check_entries i WHERE i.check_id=c.id AND i.department_id=p_department),'[]'::jsonb)
 ELSE COALESCE((SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('equipment_name',COALESCE(e.name,''),'compartment_label',COALESCE(location.label,'')) ORDER BY location.sort_order NULLS LAST,e.item_order,i.id)
 FROM public.inventory_check_items i LEFT JOIN public.inventory_equipment e ON e.id=i.equipment_id AND e.department_id=p_department
 LEFT JOIN public.inventory_compartments location ON location.id=e.compartment_id AND location.department_id=p_department
 WHERE i.check_id=c.id AND i.department_id=p_department),'[]'::jsonb) END)
 FROM public.inventory_checks c LEFT JOIN public.inventory_apparatus_profiles a ON a.id=c.apparatus_id AND a.department_id=p_department
 LEFT JOIN public.inventory_check_archives archive ON archive.check_id=c.id AND archive.department_id=p_department
 WHERE c.id=p_check AND c.department_id=p_department AND(c.status='completed' OR(c.status='cancelled' AND archive.check_id IS NOT NULL));
$$;
