BEGIN;
-- Queue primitives only. No scheduler, event generation or delivery activation.
CREATE FUNCTION public.voiceup_claim_notifications_v1(p_limit integer DEFAULT 10)
RETURNS SETOF public.voiceup_notification_outbox
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 25 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='notification_invalid_limit';
  END IF;
  UPDATE public.voiceup_notification_outbox
  SET status='failed', lease_token=NULL, lease_expires_at=NULL,
      last_failure_code='lease_exhausted', updated_at=now()
  WHERE channel='email' AND status='processing' AND lease_expires_at<=now() AND attempt_count>=5;
  RETURN QUERY
  WITH candidates AS (
    SELECT id FROM public.voiceup_notification_outbox
    WHERE channel='email' AND attempt_count<5 AND (
      (status IN ('pending','retry') AND next_attempt_at<=now()) OR
      (status='processing' AND lease_expires_at<=now())
    ) ORDER BY next_attempt_at, created_at, id
    LIMIT p_limit FOR UPDATE SKIP LOCKED
  )
  UPDATE public.voiceup_notification_outbox n
  SET status='processing', attempt_count=n.attempt_count+1,
      processing_started_at=now(), lease_token=gen_random_uuid(),
      lease_expires_at=now()+interval '5 minutes', updated_at=now()
  FROM candidates c WHERE n.id=c.id RETURNING n.*;
END; $$;
CREATE FUNCTION public.voiceup_complete_notification_v1(p_id uuid,p_lease uuid,p_outcome text,p_provider_id text DEFAULT NULL,p_failure_code text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_count integer;
BEGIN
  IF p_id IS NULL OR p_lease IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('sent','retry','failed','cancelled') OR
    (p_outcome='sent' AND (p_provider_id IS NULL OR length(btrim(p_provider_id)) NOT BETWEEN 1 AND 256)) OR
    (p_outcome<>'sent' AND (p_failure_code IS NULL OR p_failure_code !~ '^[a-z0-9_]{1,80}$')) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='notification_invalid_completion';
  END IF;
  UPDATE public.voiceup_notification_outbox
  SET status=CASE WHEN p_outcome='retry' AND attempt_count>=5 THEN 'failed' ELSE p_outcome END,
      lease_token=NULL, lease_expires_at=NULL,
      sent_at=CASE WHEN p_outcome='sent' THEN now() ELSE NULL END,
      provider_message_id=CASE WHEN p_outcome='sent' THEN p_provider_id ELSE NULL END,
      last_failure_code=CASE WHEN p_outcome='sent' THEN NULL ELSE p_failure_code END,
      next_attempt_at=now()+CASE attempt_count WHEN 1 THEN interval '2 minutes' WHEN 2 THEN interval '10 minutes' WHEN 3 THEN interval '1 hour' ELSE interval '6 hours' END,
      updated_at=now()
  WHERE id=p_id AND channel='email' AND status='processing' AND lease_token=p_lease AND lease_expires_at>now();
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count=1;
END; $$;
REVOKE ALL ON FUNCTION public.voiceup_claim_notifications_v1(integer) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.voiceup_complete_notification_v1(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_claim_notifications_v1(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.voiceup_complete_notification_v1(uuid,uuid,text,text,text) TO service_role;
COMMIT;
