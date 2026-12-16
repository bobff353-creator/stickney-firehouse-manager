-- Retain private invoker privileges and consume each source slot before I/O.
CREATE OR REPLACE FUNCTION firehouse.next_board_feed_slot(p_source text, p_now timestamptz)
RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE local_now timestamp := p_now AT TIME ZONE 'America/Chicago';
  midnight timestamp := date_trunc('day',local_now); schedule integer[]; candidate timestamp;
BEGIN
  IF p_source = 'weather' THEN
    RETURN to_timestamp((floor(extract(epoch FROM p_now) / 900) + 1) * 900);
  END IF;
  -- Chicago minutes. Close Calls 06:00, 11:45, 17:45. USFA unchanged.
  schedule := CASE p_source WHEN 'close_calls' THEN ARRAY[360,705,1065]
    WHEN 'usfa' THEN ARRAY[360,720,1080] ELSE ARRAY[480] END;
  SELECT min(midnight + make_interval(mins => m)) INTO candidate
    FROM unnest(schedule) AS slots(m) WHERE midnight + make_interval(mins => m) > local_now;
  RETURN coalesce(candidate, midnight + interval '1 day' + make_interval(mins => schedule[1])) AT TIME ZONE 'America/Chicago';
END $$;

CREATE OR REPLACE FUNCTION firehouse.claim_board_feed(p_source text, p_now timestamptz DEFAULT clock_timestamp())
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
DECLARE slot timestamptz; claimed uuid;
BEGIN
  IF p_source NOT IN ('close_calls','usfa','weather','training_romeoville','training_ifsi','training_nipsta') THEN
    RAISE EXCEPTION 'Unknown board feed';
  END IF;
  -- Only the current quarter can be claimed, even after a delayed worker.
  slot := to_timestamp(floor(extract(epoch FROM p_now) / 900) * 900);
  IF firehouse.next_board_feed_slot(p_source,slot - interval '1 second') <> slot THEN RETURN NULL; END IF;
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

-- Realign future due labels only. Preserve payloads, attempts and stale records.
UPDATE firehouse.board_feed_cache
SET next_scheduled_at=firehouse.next_board_feed_slot(source,now())
WHERE source IN ('close_calls','training_romeoville','training_ifsi','training_nipsta')
  AND status <> 'updating' AND next_scheduled_at>now()
  AND next_scheduled_at IS DISTINCT FROM firehouse.next_board_feed_slot(source,now());
