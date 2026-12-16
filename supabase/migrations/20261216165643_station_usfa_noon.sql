-- Retain private invoker privileges and consume each source slot before I/O.
CREATE OR REPLACE FUNCTION firehouse.next_board_feed_slot(p_source text, p_now timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE local_now timestamp := p_now AT TIME ZONE 'America/Chicago'; candidate timestamp;
BEGIN
  IF p_source = 'weather' THEN
    RETURN to_timestamp((floor(extract(epoch FROM p_now) / 900) + 1) * 900);
  END IF;
  candidate := date_trunc('day',local_now) + interval '6 hours';
  IF local_now >= candidate THEN
    IF p_source = 'usfa' AND local_now < date_trunc('day',local_now) + interval '12 hours' THEN
      candidate := date_trunc('day',local_now) + interval '12 hours';
    ELSIF p_source IN ('close_calls','usfa') AND local_now < date_trunc('day',local_now) + interval '18 hours' THEN
      candidate := date_trunc('day',local_now) + interval '18 hours';
    ELSE candidate := candidate + interval '1 day'; END IF;
  END IF;
  RETURN candidate AT TIME ZONE 'America/Chicago';
END $$;

CREATE OR REPLACE FUNCTION firehouse.claim_board_feed(p_source text, p_now timestamptz DEFAULT clock_timestamp())
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
DECLARE local_now timestamp := p_now AT TIME ZONE 'America/Chicago'; slot timestamptz; claimed uuid;
BEGIN
  IF p_source NOT IN ('close_calls','usfa','weather','training_romeoville','training_ifsi','training_nipsta') THEN
    RAISE EXCEPTION 'Unknown board feed';
  END IF;
  -- A late/duplicate cron can use this quarter-hour's slot, never catch up missed slots.
  IF p_source = 'weather' THEN
    slot := to_timestamp(floor(extract(epoch FROM p_now) / 900) * 900);
  ELSE
    IF extract(minute FROM local_now) >= 15 OR NOT (
      extract(hour FROM local_now) = 6 OR
      (p_source = 'usfa' AND extract(hour FROM local_now) = 12) OR
      (p_source IN ('close_calls','usfa') AND extract(hour FROM local_now) = 18)
    ) THEN RETURN NULL; END IF;
    slot := date_trunc('hour', local_now) AT TIME ZONE 'America/Chicago';
  END IF;
  -- Consume the slot BEFORE external I/O. Failed/crashed workers cannot retry it.
  INSERT INTO firehouse.board_feed_cache AS cache
    (source,last_attempt_at,attempted_slot,attempt_id,next_scheduled_at,status)
  VALUES (p_source,p_now,slot,gen_random_uuid(),firehouse.next_board_feed_slot(p_source,p_now),'updating')
  ON CONFLICT (source) DO UPDATE SET
    last_attempt_at=EXCLUDED.last_attempt_at, attempted_slot=EXCLUDED.attempted_slot,
    attempt_id=EXCLUDED.attempt_id, next_scheduled_at=EXCLUDED.next_scheduled_at,
    status='updating', error_code=NULL
  WHERE cache.attempted_slot < EXCLUDED.attempted_slot
  RETURNING attempt_id INTO claimed;
  RETURN claimed;
END $$;
REVOKE ALL ON FUNCTION firehouse.next_board_feed_slot(text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION firehouse.claim_board_feed(text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
