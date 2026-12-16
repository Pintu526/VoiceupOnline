-- Participant Services: service-role queue read, outcome recording and abandoned-job recovery.
-- Additive. Depends on 20261216020000_participant_notification_centre.sql.
--
-- Verified contract (20261211160000_fc10_communications_and_supporter_activation.sql, outbox table):
--   status IN (queued, blocked_*, sending, sent, delivered, failed, suppressed, cancelled)
--   attempt_count 0..5, max_attempts 1..10, next_attempt_at, last_error_code, provider_message_id, sent_at, updated_at.
-- The outbox has no lease column. The lease is "status = 'sending' AND updated_at": prepare sets both together.
--
-- Safety:
--  * 'delivered' is never set by the worker; it needs provider callback evidence (a provider message id).
--  * Activation links are per message (see the notification centre migration), so a message body is unique per attempt.
--    A provider idempotency key therefore only protects an identical request. To make duplicate sends impossible, a row
--    abandoned mid-send is NEVER re-sent automatically: the first attempt may have reached the provider. It is failed with
--    'unknown_outcome_not_resent' and an administrator can deliberately send a reminder. Only a DEFINITE provider failure
--    (reported through voiceup_record_participant_delivery_outcome 'queued') is retried, with a new attempt-bound key.

BEGIN;

CREATE OR REPLACE FUNCTION public.voiceup_recover_abandoned_participant_deliveries(p_lease_seconds integer DEFAULT 600)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lease interval := make_interval(secs => greatest(120, least(coalesce(p_lease_seconds, 600), 86400)));
  v_failed integer := 0;
  v_tests integer := 0;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;

  -- An abandoned 'sending' row has an unknown outcome. Never re-send it (it could duplicate a message).
  UPDATE public.voiceup_field_collection_communication_outbox o
  SET status = 'failed',
      last_error_code = 'unknown_outcome_not_resent',
      updated_at = now()
  WHERE o.status = 'sending'
    AND o.template_key IN ('participant_services_invite', 'participant_services_reminder')
    AND o.updated_at < now() - v_lease;
  GET DIAGNOSTICS v_failed = ROW_COUNT;

  -- Test deliveries are never re-sent automatically.
  UPDATE public.voiceup_participant_notification_tests t
  SET status = 'failed', last_error_code = 'abandoned', updated_at = now()
  WHERE t.status = 'sending' AND t.updated_at < now() - v_lease;
  GET DIAGNOSTICS v_tests = ROW_COUNT;

  RETURN jsonb_build_object('requeued', 0, 'failed', v_failed, 'testsFailed', v_tests);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_recover_abandoned_participant_deliveries(integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_recover_abandoned_participant_deliveries(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.voiceup_list_queued_participant_deliveries(p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  RETURN jsonb_build_object(
    'outbox', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id::text, 'channel', x.channel))
      FROM (
        SELECT o.id, o.channel
        FROM public.voiceup_field_collection_communication_outbox o
        WHERE o.status = 'queued'
          AND o.template_key IN ('participant_services_invite', 'participant_services_reminder')
          AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= now())
        ORDER BY coalesce(o.next_attempt_at, o.created_at)
        LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
      ) x
    ), '[]'::jsonb),
    'tests', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', t.id::text, 'channel', t.channel))
      FROM (
        SELECT id, channel FROM public.voiceup_participant_notification_tests
        WHERE status = 'queued' ORDER BY created_at LIMIT 5
      ) t
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_list_queued_participant_deliveries(integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_list_queued_participant_deliveries(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.voiceup_record_participant_delivery_outcome(
  p_outbox_id uuid,
  p_status text,
  p_provider_message_id text DEFAULT NULL,
  p_error_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated integer := 0;
  v_ref text := nullif(btrim(coalesce(p_provider_message_id, '')), '');
  v_code text := nullif(btrim(coalesce(p_error_code, '')), '');
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  IF p_status NOT IN ('sent', 'delivered', 'failed', 'queued', 'blocked_provider_disabled') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_status';
  END IF;
  IF p_status IN ('sent', 'delivered') AND v_ref IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:provider_evidence_required';
  END IF;

  IF p_status = 'sent' THEN
    UPDATE public.voiceup_field_collection_communication_outbox
    SET status = 'sent', provider_message_id = v_ref, last_error_code = NULL, last_error_message = NULL,
        sent_at = now(), updated_at = now()
    WHERE id = p_outbox_id AND status = 'sending';
  ELSIF p_status = 'delivered' THEN
    UPDATE public.voiceup_field_collection_communication_outbox
    SET status = 'delivered', provider_message_id = v_ref, last_error_code = NULL, updated_at = now()
    WHERE id = p_outbox_id AND status IN ('sending', 'sent');
  ELSIF p_status = 'queued' THEN
    -- Transient provider failure: count the attempt, back off, or fail terminally when attempts are exhausted.
    UPDATE public.voiceup_field_collection_communication_outbox o
    SET status = CASE WHEN o.attempt_count + 1 >= least(o.max_attempts, 5) THEN 'failed' ELSE 'queued' END,
        attempt_count = least(o.attempt_count + 1, 5),
        next_attempt_at = now() + make_interval(mins => 5 * (o.attempt_count + 1)),
        last_error_code = coalesce(v_code, 'provider_transient'),
        updated_at = now()
    WHERE o.id = p_outbox_id AND o.status IN ('sending', 'queued');
  ELSE
    UPDATE public.voiceup_field_collection_communication_outbox
    SET status = p_status, last_error_code = coalesce(v_code, p_status), updated_at = now()
    WHERE id = p_outbox_id AND status IN ('sending', 'queued');
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN jsonb_build_object('updated', v_updated > 0);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_record_participant_delivery_outcome(uuid, text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_record_participant_delivery_outcome(uuid, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
