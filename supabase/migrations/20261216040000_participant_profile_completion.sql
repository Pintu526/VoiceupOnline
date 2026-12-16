-- Participant profile completion (ENG-03/04). Additive.
-- Verified dependencies: voiceup_account_supporter_links(account_id, workspace_id, campaign_id, supporter_id),
-- voiceup_accounts(account_id, auth_user_id, status), voiceup_scan_supporters(supporter_id, normalized_email, normalized_phone,
-- raw_fields, supporter_payload), voiceup_participant_communication_suppressions (migration 20261216020000).
--
-- Rules:
--  * Saves use atomic optimistic concurrency (see voiceup_save_my_participation_profile).
--  * Email consent given here is the participant's own explicit consent; paper participation never implies it.
--  * Ownership comes only from the caller's own verified account link; there is no supporter id parameter.
--  * The original paper record (supporter_payload / raw_fields) is never modified. Participant input is stored apart,
--    so original evidence and participant corrections stay distinguishable.
--  * Only whitelisted, non-sensitive fields are accepted. Nothing here awards points or changes eligibility.
--  * A withdrawn channel consent is honoured immediately by writing a suppression for that destination.

BEGIN;

CREATE TABLE IF NOT EXISTS public.voiceup_participant_profile_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  submitted_by uuid NOT NULL REFERENCES auth.users(id),
  profile jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, campaign_id, supporter_id)
);
ALTER TABLE public.voiceup_participant_profile_submissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_participant_profile_submissions FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_pp_own_supporter(p_workspace_id text, p_campaign_id text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_supporter text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:authentication_required';
  END IF;
  SELECT link.supporter_id INTO v_supporter
  FROM public.voiceup_account_supporter_links link
  JOIN public.voiceup_accounts acc ON acc.account_id = link.account_id
  WHERE link.workspace_id = p_workspace_id AND link.campaign_id = p_campaign_id
    AND acc.auth_user_id = auth.uid() AND acc.status = 'active'
  ORDER BY link.supporter_id LIMIT 1;
  RETURN v_supporter;  -- NULL when the caller owns no participation record in this campaign
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pp_own_supporter(text, text) FROM public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.voiceup_get_my_participation_profile(p_workspace_id text, p_campaign_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_supporter text := public.voiceup_pp_own_supporter(p_workspace_id, p_campaign_id);
  s public.voiceup_scan_supporters%rowtype;
  sub public.voiceup_participant_profile_submissions%rowtype;
  v_original jsonb;
  v_merged jsonb;
  v_missing jsonb;
BEGIN
  IF v_supporter IS NULL THEN RETURN jsonb_build_object('linked', false); END IF;
  SELECT * INTO s FROM public.voiceup_scan_supporters x WHERE x.supporter_id = v_supporter;
  SELECT * INTO sub FROM public.voiceup_participant_profile_submissions x
  WHERE x.workspace_id = p_workspace_id AND x.campaign_id = p_campaign_id AND x.supporter_id = v_supporter;

  v_original := jsonb_strip_nulls(jsonb_build_object(
    'name', nullif(btrim(s.supporter_payload ->> 'name'), ''),
    'state', nullif(btrim(s.supporter_payload ->> 'state'), ''),
    'district', nullif(btrim(s.supporter_payload ->> 'district'), ''),
    'block', nullif(btrim(s.supporter_payload ->> 'block'), ''),
    'village', coalesce(nullif(btrim(s.supporter_payload ->> 'panchayat'), ''), nullif(btrim(s.supporter_payload ->> 'address'), '')),
    'preferredLanguage', CASE WHEN lower(coalesce(s.supporter_payload ->> 'languagePreference', '')) IN ('en', 'hi', 'or')
                              THEN lower(s.supporter_payload ->> 'languagePreference') END
  ));
  v_merged := v_original || coalesce(sub.profile - 'consents', '{}'::jsonb);

  SELECT coalesce(jsonb_agg(k), '[]'::jsonb) INTO v_missing
  FROM unnest(ARRAY['preferredLanguage', 'state', 'district', 'block', 'village']) k
  WHERE nullif(btrim(v_merged ->> k), '') IS NULL;

  RETURN jsonb_build_object(
    'linked', true,
    'supporterId', v_supporter,
    'original', v_original,
    'submitted', coalesce(sub.profile, '{}'::jsonb),
    'missing', v_missing,
    'completeness', round(100.0 * (5 - jsonb_array_length(v_missing)) / 5),
    'version', coalesce(sub.version, 0)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_get_my_participation_profile(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_get_my_participation_profile(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_save_my_participation_profile(
  p_workspace_id text,
  p_campaign_id text,
  p_profile jsonb,
  p_expected_version integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_supporter text := public.voiceup_pp_own_supporter(p_workspace_id, p_campaign_id);
  s public.voiceup_scan_supporters%rowtype;
  k text;
  v_clean jsonb := '{}'::jsonb;
  v_consents jsonb := '{}'::jsonb;
  v_current integer;
  v_version integer;
  v_phone text;
  v_email text;
  v_ch text;
BEGIN
  IF v_supporter IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_required';
  END IF;
  IF p_profile IS NULL OR jsonb_typeof(p_profile) <> 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_profile';
  END IF;

  FOR k IN SELECT jsonb_object_keys(p_profile) LOOP
    IF k IN ('state', 'district', 'block', 'village') THEN
      IF jsonb_typeof(p_profile -> k) = 'string' AND nullif(btrim(p_profile ->> k), '') IS NOT NULL THEN
        IF length(btrim(p_profile ->> k)) > 120 THEN
          RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:field_too_long';
        END IF;
        v_clean := v_clean || jsonb_build_object(k, btrim(p_profile ->> k));
      END IF;
    ELSIF k = 'preferredLanguage' THEN
      IF lower(coalesce(p_profile ->> k, '')) IN ('en', 'hi', 'or') THEN
        v_clean := v_clean || jsonb_build_object(k, lower(p_profile ->> k));
      END IF;
    ELSIF k = 'consents' THEN
      FOREACH v_ch IN ARRAY ARRAY['sms', 'whatsapp', 'email'] LOOP
        IF jsonb_typeof(p_profile -> 'consents' -> v_ch) = 'boolean' THEN
          v_consents := v_consents || jsonb_build_object(v_ch, (p_profile -> 'consents' ->> v_ch)::boolean);
        END IF;
      END LOOP;
    ELSE
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:unsupported_profile_field';
    END IF;
  END LOOP;

  -- Optimistic concurrency, enforced atomically by the statement itself (no read-then-write window):
  --  * expected 0: create the first submission; a concurrent first save makes the insert a no-op => conflict.
  --  * expected N: update only the row that is STILL at version N; any other writer makes it match no row => conflict.
  IF coalesce(p_expected_version, 0) = 0 THEN
    INSERT INTO public.voiceup_participant_profile_submissions (workspace_id, campaign_id, supporter_id, submitted_by, profile, version)
    VALUES (p_workspace_id, p_campaign_id, v_supporter, v_actor, v_clean || jsonb_build_object('consents', v_consents), 1)
    ON CONFLICT (workspace_id, campaign_id, supporter_id) DO NOTHING
    RETURNING version INTO v_version;
  ELSE
    UPDATE public.voiceup_participant_profile_submissions x
    SET profile = (x.profile - 'consents') || v_clean
                  || jsonb_build_object('consents', coalesce(x.profile -> 'consents', '{}'::jsonb) || v_consents),
        version = x.version + 1,
        submitted_by = v_actor,
        updated_at = now()
    WHERE x.workspace_id = p_workspace_id AND x.campaign_id = p_campaign_id AND x.supporter_id = v_supporter
      AND x.version = p_expected_version
    RETURNING x.version INTO v_version;
  END IF;

  IF v_version IS NULL THEN
    SELECT coalesce(max(x.version), 0) INTO v_current FROM public.voiceup_participant_profile_submissions x
    WHERE x.workspace_id = p_workspace_id AND x.campaign_id = p_campaign_id AND x.supporter_id = v_supporter;
    RETURN jsonb_build_object('saved', false, 'code', 'version_conflict', 'version', v_current);
  END IF;

  -- A withdrawn channel is suppressed immediately for that destination; consent is never silently re-granted.
  SELECT * INTO s FROM public.voiceup_scan_supporters x WHERE x.supporter_id = v_supporter;
  v_phone := public.voiceup_normalize_public_phone(coalesce(s.normalized_phone, s.raw_fields ->> 'phone'));
  v_email := public.voiceup_normalize_universal_identifier('email', s.normalized_email);
  FOREACH v_ch IN ARRAY ARRAY['sms', 'whatsapp', 'email'] LOOP
    IF v_consents ? v_ch AND (v_consents ->> v_ch)::boolean = false THEN
      IF v_ch = 'email' AND v_email IS NOT NULL THEN
        INSERT INTO public.voiceup_participant_communication_suppressions (workspace_id, campaign_id, channel, destination_hash, reason, recorded_by)
        VALUES (p_workspace_id, p_campaign_id, 'email', encode(digest(v_email, 'sha256'), 'hex'), 'participant_opt_out', v_actor)
        ON CONFLICT DO NOTHING;
      ELSIF v_ch <> 'email' AND v_phone IS NOT NULL THEN
        INSERT INTO public.voiceup_participant_communication_suppressions (workspace_id, campaign_id, channel, destination_hash, reason, recorded_by)
        VALUES (p_workspace_id, p_campaign_id, v_ch, encode(digest(v_phone, 'sha256'), 'hex'), 'participant_opt_out', v_actor)
        ON CONFLICT DO NOTHING;
      END IF;
      UPDATE public.voiceup_field_collection_communication_outbox o
      SET status = 'suppressed', last_error_code = 'opt_out', updated_at = now()
      WHERE o.workspace_id = p_workspace_id AND o.campaign_id = p_campaign_id AND o.supporter_id = v_supporter
        AND o.channel = v_ch AND o.status IN ('queued', 'blocked_provider_disabled', 'failed');
    END IF;
  END LOOP;

  -- Audit records field names only, never values.
  INSERT INTO public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id, approval_key,
    source_row_fingerprint, result_code, audit_payload
  ) VALUES (
    v_actor, p_workspace_id, p_campaign_id, s.review_item_id, v_supporter,
    (SELECT ri.approval_key FROM public.voiceup_scan_review_items ri WHERE ri.review_item_id = s.review_item_id),
    s.source_row_fingerprint, 'participant_profile_saved',
    jsonb_build_object('id', gen_random_uuid()::text, 'action', 'participant.profile_saved', 'actor', v_actor::text,
      'campaignId', p_campaign_id, 'description', 'Participant saved profile details.', 'createdAt', now(),
      'metadata', jsonb_build_object('supporterId', v_supporter, 'version', v_version,
        'fields', (SELECT coalesce(jsonb_agg(f), '[]'::jsonb) FROM jsonb_object_keys(v_clean) f),
        'consentChannels', (SELECT coalesce(jsonb_agg(f), '[]'::jsonb) FROM jsonb_object_keys(v_consents) f)))
  );

  RETURN jsonb_build_object('saved', true, 'version', v_version);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_save_my_participation_profile(text, text, jsonb, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_save_my_participation_profile(text, text, jsonb, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
