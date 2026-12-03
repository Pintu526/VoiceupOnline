-- Development-first migration. Apply only after approved DEV review.
-- Preserve all existing OTP challenge rows and contracts.
BEGIN;
ALTER TABLE public.voiceup_otp_challenges
  ADD COLUMN IF NOT EXISTS consumed_at timestamptz;
CREATE INDEX IF NOT EXISTS voiceup_otp_onboarding_redemption_idx
  ON public.voiceup_otp_challenges (workspace_id, phone_hash, created_at DESC)
  WHERE purpose = 'onboarding' AND verified_at IS NOT NULL AND consumed_at IS NULL;

-- Reserve the send before contacting the provider. The transaction-scoped
-- advisory lock makes the per-identifier limit safe under concurrent bursts.
CREATE OR REPLACE FUNCTION public.voiceup_reserve_otp_challenge(
  p_workspace_id text,
  p_phone_hash text,
  p_purpose text,
  p_metadata jsonb,
  p_expires_at timestamptz,
  p_window_seconds integer,
  p_max_sends integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_challenge_id uuid;
  v_recent_count integer;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  IF p_window_seconds < 1 OR p_max_sends < 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_otp_rate_limit';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    p_workspace_id || ':' || p_phone_hash || ':' || p_purpose,
    0
  ));

  SELECT count(*)::integer
  INTO v_recent_count
  FROM public.voiceup_otp_challenges challenge
  WHERE challenge.workspace_id = p_workspace_id
    AND challenge.phone_hash = p_phone_hash
    AND challenge.purpose = p_purpose
    AND challenge.created_at >= clock_timestamp() - make_interval(secs => p_window_seconds);

  IF v_recent_count >= p_max_sends THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.voiceup_otp_challenges (
    workspace_id,
    phone_hash,
    code_hash,
    purpose,
    metadata,
    expires_at
  ) VALUES (
    p_workspace_id,
    p_phone_hash,
    'provider-pending',
    p_purpose,
    coalesce(p_metadata, '{}'::jsonb),
    p_expires_at
  )
  RETURNING id INTO v_challenge_id;

  RETURN v_challenge_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.voiceup_reserve_otp_challenge(text, text, text, jsonb, timestamptz, integer, integer)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_reserve_otp_challenge(text, text, text, jsonb, timestamptz, integer, integer)
  TO service_role;

-- Atomically binds a fresh MSG91 SMS proof to the already authenticated
-- Supabase administrator. Returning null is the fail-closed result for an
-- expired, mismatched, replayed, non-SMS, or otherwise invalid proof.
CREATE OR REPLACE FUNCTION public.voiceup_consume_onboarding_otp(
  p_workspace_id text,
  p_phone_hash text,
  p_verification_token_hash text,
  p_user_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_challenge_id uuid;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;

  UPDATE public.voiceup_otp_challenges challenge
  SET consumed_at = clock_timestamp()
  WHERE challenge.id = (
    SELECT candidate.id
    FROM public.voiceup_otp_challenges candidate
    WHERE candidate.workspace_id = p_workspace_id
      AND candidate.phone_hash = p_phone_hash
      AND candidate.purpose = 'onboarding'
      AND candidate.verified_at IS NOT NULL
      AND candidate.consumed_at IS NULL
      AND candidate.expires_at > clock_timestamp()
      AND candidate.metadata->>'provider' = 'msg91'
      AND candidate.metadata->>'channel' = 'sms'
      AND candidate.metadata->>'verificationMethod' = 'phone_otp'
      AND candidate.metadata->>'phoneOwnershipVerified' = 'true'
      AND candidate.metadata->>'verificationTokenHash' = p_verification_token_hash
      AND candidate.metadata->>'authUserId' = p_user_id::text
    ORDER BY candidate.created_at DESC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  AND challenge.consumed_at IS NULL
  RETURNING challenge.id INTO v_challenge_id;

  RETURN v_challenge_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.voiceup_consume_onboarding_otp(text, text, text, uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_consume_onboarding_otp(text, text, text, uuid)
  TO service_role;
COMMIT;
