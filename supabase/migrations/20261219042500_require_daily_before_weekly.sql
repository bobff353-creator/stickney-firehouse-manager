-- Use the submission day, matching scheduledCheckCompleted, even for a resumed draft.
CREATE FUNCTION private.require_daily_before_weekly()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  local_day date := (statement_timestamp() AT TIME ZONE 'America/Chicago')::date;
BEGIN
  IF NEW.department_id <> '14a76771-4c24-481b-8def-e6cce005c17b'::uuid
    OR NEW.check_type <> 'weekly' OR NEW.status <> 'completed'
    OR (TG_OP = 'UPDATE' AND OLD.status = 'completed') THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.inventory_inspection_schedules s
    WHERE s.department_id = NEW.department_id AND s.apparatus_id = NEW.apparatus_id
      AND s.active AND s.check_type = 'daily' AND s.day_of_week = extract(dow FROM local_day)
  ) AND NOT EXISTS (
    SELECT 1 FROM public.department_apparatus a
    WHERE a.department_id = NEW.department_id AND a.id = NEW.apparatus_id
      AND regexp_replace(lower(trim(a.status::text)), '[[:space:]-]+', '_', 'g') = 'out_of_service'
  ) THEN
    PERFORM 1 FROM public.inventory_checks d
    WHERE d.department_id = NEW.department_id AND d.apparatus_id = NEW.apparatus_id
      AND d.check_type = 'daily' AND d.status = 'completed'
      AND d.review_status IS DISTINCT FROM 'changes_requested'
      AND d.completed_at >= (local_day::timestamp AT TIME ZONE 'America/Chicago')
      AND d.completed_at < ((local_day + 1)::timestamp AT TIME ZONE 'America/Chicago')
    LIMIT 1 FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Finish today''s Daily check for this rig before submitting Weekly. Your saved Weekly entries are still available.'
        USING ERRCODE = 'P1201';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.require_daily_before_weekly() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER require_daily_before_weekly
BEFORE INSERT OR UPDATE OF status ON public.inventory_checks
FOR EACH ROW WHEN (NEW.status = 'completed' AND NEW.check_type = 'weekly')
EXECUTE FUNCTION private.require_daily_before_weekly();
