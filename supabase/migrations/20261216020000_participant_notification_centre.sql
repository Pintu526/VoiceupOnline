-- Participant Notification Centre (paper participants): server-side recipient resolution, filters,
-- opt-out suppression, queueing, test delivery and send-time guards.
-- Additive on top of 20261211160000_fc10_communications_and_supporter_activation.sql. Nothing is dropped.
--
-- Design rules:
--  * Authority is campaign_admin or coordinator only. voiceup_pnc_scope reproduces the FC12 dashboard role contract and
--    voiceup_pnc_scoped_supporter_ids applies the same jurisdiction predicates RELATIONALLY (no id list in memory).
--    The behavioural verification asserts both yield the identical supporter set.
--  * Unknown or unsupported selection keys and filters are REJECTED, never ignored (no silent broadening).
--  * Participation (paper) consent is not consent for every channel: email needs an explicit email consent.
--  * Large selections are processed in bounded, resumable chunks driven by a persisted cursor.
--  * Recipient eligibility is resolved here, server-side, never from the browser page.
--  * Plaintext destinations and activation tokens are never stored in the outbox. They are produced only
--    for service_role at send time (voiceup_prepare_participant_delivery).
--  * Link origin is NOT client supplied: the worker composes origin + path from its own environment, so
--    Development links point to Development and Production links only come from Production configuration.
--  * Delivery stays disabled until the campaign config enables the channel and marks the provider ready.
--    WhatsApp additionally requires fieldCollectionCommunicationConfig.whatsappPolicyApproved = true.
--  * Digital (non-paper) participants, collection batch, form template, profile completion and
--    certificate filters are NOT implemented here; selections that use them are rejected as unsupported.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Suppression list (opt-outs, provider suppressions). Keyed by destination hash, never plaintext.
CREATE TABLE IF NOT EXISTS public.voiceup_participant_communication_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email', 'all')),
  destination_hash text NOT NULL CHECK (length(destination_hash) = 64),
  reason text NOT NULL DEFAULT 'participant_opt_out'
    CHECK (reason IN ('participant_opt_out', 'provider_suppressed', 'admin_recorded')),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS voiceup_participant_suppression_uq
  ON public.voiceup_participant_communication_suppressions (workspace_id, coalesce(campaign_id, ''), channel, destination_hash);
ALTER TABLE public.voiceup_participant_communication_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_participant_communication_suppressions FROM public, anon, authenticated;

-- 2. Batches (audit of every selection that was queued or tested).
CREATE TABLE IF NOT EXISTS public.voiceup_participant_notification_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('queue', 'test')),
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  template_key text NOT NULL,
  selection jsonb NOT NULL DEFAULT '{}'::jsonb,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Bounded, resumable processing: a large selection is worked through in chunks keyed by an id cursor.
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('processing', 'completed', 'cancelled')),
  cursor_supporter_id text,
  rows_seen integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voiceup_participant_notification_batches_scope_idx
  ON public.voiceup_participant_notification_batches (workspace_id, campaign_id, created_at DESC);
ALTER TABLE public.voiceup_participant_notification_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_participant_notification_batches FROM public, anon, authenticated;

ALTER TABLE public.voiceup_field_collection_communication_outbox
  ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES public.voiceup_participant_notification_batches(id) ON DELETE SET NULL;

-- 3. Test deliveries (always to the caller's own verified contact).
CREATE TABLE IF NOT EXISTS public.voiceup_participant_notification_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  batch_id uuid REFERENCES public.voiceup_participant_notification_batches(id) ON DELETE SET NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi', 'or')),
  destination_masked text NOT NULL,
  rendered_preview text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN (
    'queued', 'sending', 'sent', 'delivered', 'failed', 'blocked_provider_disabled', 'blocked_no_test_contact', 'blocked_suppressed'
  )),
  provider_message_id text,
  last_error_code text,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voiceup_participant_notification_tests_user_idx
  ON public.voiceup_participant_notification_tests (created_by, created_at DESC);
ALTER TABLE public.voiceup_participant_notification_tests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_participant_notification_tests FROM public, anon, authenticated;

-- 4. Helpers -------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.voiceup_pnc_outbox_category(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p_status IS NULL THEN 'never'
    WHEN p_status IN ('queued', 'sending') THEN 'queued'
    WHEN p_status = 'sent' THEN 'sent'
    WHEN p_status = 'delivered' THEN 'delivered'
    WHEN p_status = 'failed' THEN 'failed'
    WHEN p_status LIKE 'blocked\_%' THEN 'blocked'
    ELSE 'suppressed'
  END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_outbox_category(text) FROM public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.voiceup_pnc_geo_match(p_payload jsonb, p_geo jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM jsonb_each_text(coalesce(p_geo, '{}'::jsonb)) AS g(k, v)
    WHERE nullif(btrim(g.v), '') IS NOT NULL
      AND NOT (
        EXISTS (
          SELECT 1
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(p_payload #> '{locationReference,lineageSnapshot}') = 'array'
              THEN p_payload #> '{locationReference,lineageSnapshot}' ELSE '[]'::jsonb END
          ) AS n
          WHERE lower(coalesce(n ->> 'level', '')) = lower(g.k)
            AND lower(btrim(coalesce(n ->> 'labelSnapshot', ''))) = lower(btrim(g.v))
        )
        OR (
          lower(coalesce(p_payload #>> '{locationReference,level}', '')) = lower(g.k)
          AND lower(btrim(coalesce(p_payload #>> '{locationReference,labelSnapshot}', ''))) = lower(btrim(g.v))
        )
        OR lower(btrim(coalesce(p_payload ->> g.k, ''))) = lower(btrim(g.v))
      )
  );
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_geo_match(jsonb, jsonb) FROM public, anon, authenticated, service_role;

-- Message copy: service notification only. No advocacy, no reward or prize conditions.
CREATE OR REPLACE FUNCTION public.voiceup_render_participant_services_message(
  p_channel text,
  p_locale text,
  p_template_key text,
  p_campaign jsonb,
  p_name text,
  p_link text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_locale text := CASE WHEN lower(coalesce(p_locale, 'en')) IN ('en', 'hi', 'or') THEN lower(p_locale) ELSE 'en' END;
  v_title text := coalesce(
    nullif(btrim(p_campaign #>> array['localizedContent', v_locale, 'title']), ''),
    nullif(btrim(p_campaign ->> 'title'), ''),
    'VoiceUp Campaign'
  );
  v_prefix text := '';
  v_body text;
  v_subject text;
BEGIN
  IF p_template_key = 'participant_services_reminder' THEN
    v_prefix := CASE v_locale WHEN 'hi' THEN 'अनुस्मारक: ' WHEN 'or' THEN 'ସ୍ମରଣିକା: ' ELSE 'Reminder: ' END;
  END IF;

  v_body := v_prefix || CASE v_locale
    WHEN 'hi' THEN 'VoiceUp: {campaignName} में आपकी भागीदारी दर्ज है। अपने खाते तक सुरक्षित पहुँच, प्रोफ़ाइल पूरी करने और भागीदारी प्रमाणपत्र डाउनलोड करने के लिए खोलें: {link}'
    WHEN 'or' THEN 'VoiceUp: {campaignName} ରେ ଆପଣଙ୍କ ଅଂଶଗ୍ରହଣ ରେକର୍ଡ ହୋଇଛି। ଆପଣଙ୍କ ଖାତାକୁ ସୁରକ୍ଷିତ ଭାବେ ପ୍ରବେଶ କରିବା, ପ୍ରୋଫାଇଲ ସମ୍ପୂର୍ଣ୍ଣ କରିବା ଓ ଅଂଶଗ୍ରହଣ ପ୍ରମାଣପତ୍ର ଡାଉନଲୋଡ୍ କରିବା ପାଇଁ ଖୋଲନ୍ତୁ: {link}'
    ELSE 'VoiceUp: Your participation in {campaignName} is recorded. Sign in securely to view your account, complete your profile and download your participation certificate: {link}'
  END;

  v_subject := v_prefix || CASE v_locale
    WHEN 'hi' THEN '{campaignName} — आपका VoiceUp खाता और भागीदारी प्रमाणपत्र'
    WHEN 'or' THEN '{campaignName} — ଆପଣଙ୍କ VoiceUp ଖାତା ଓ ଅଂଶଗ୍ରହଣ ପ୍ରମାଣପତ୍ର'
    ELSE '{campaignName} — Your VoiceUp account and participation certificate'
  END;

  v_body := replace(replace(replace(v_body, '{campaignName}', v_title), '{link}', coalesce(p_link, '')),
                    '{supporterName}', coalesce(nullif(btrim(p_name), ''), 'Participant'));
  v_subject := replace(v_subject, '{campaignName}', v_title);

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'locale', v_locale,
    'subject', CASE WHEN p_channel = 'email' THEN v_subject ELSE NULL END,
    'body', v_body
  ));
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_render_participant_services_message(text, text, text, jsonb, text, text) FROM public, anon, authenticated, service_role;

-- 4a. Activation link tokens. A participant may legitimately receive several messages (SMS, email, a reminder, a retry).
-- Each message gets its OWN one-time token; issuing a new one never invalidates an earlier one. All of them resolve to the
-- single activation grant, so expiry, ownership conflict and replay protection stay in the existing claim function.
CREATE TABLE IF NOT EXISTS public.voiceup_participant_activation_link_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES public.voiceup_paper_supporter_activation_grants(id) ON DELETE CASCADE,
  outbox_id uuid REFERENCES public.voiceup_field_collection_communication_outbox(id) ON DELETE SET NULL,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voiceup_participant_link_tokens_grant_idx
  ON public.voiceup_participant_activation_link_tokens (grant_id, created_at DESC);
ALTER TABLE public.voiceup_participant_activation_link_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_participant_activation_link_tokens FROM public, anon, authenticated;

-- Teach the EXISTING claim function to also resolve these tokens. The live body is patched surgically (one lookup
-- predicate) instead of being re-typed, so every existing check (format, revoked/expired, claimed-by-other conflict,
-- recognised-account boundary) is preserved verbatim. The migration aborts if the expected text is not found exactly once.
DO $patch$
DECLARE
  v_oid oid;
  v_def text;
  v_old constant text := 'g.token_hash = v_hash';
  v_new constant text := '(g.token_hash = v_hash or g.id = (select lt.grant_id from public.voiceup_participant_activation_link_tokens lt where lt.token_hash = v_hash and lt.revoked_at is null and lt.expires_at > now() limit 1))';
BEGIN
  SELECT p.oid INTO v_oid
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'voiceup_claim_paper_supporter_activation'
    AND pg_get_function_identity_arguments(p.oid) = 'p_activation_token text';
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'claim function not found; apply FC10 / security remediation migrations first';
  END IF;
  v_def := pg_get_functiondef(v_oid);
  IF v_def LIKE '%voiceup_participant_activation_link_tokens%' THEN
    RETURN;  -- already patched
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'claim function lookup predicate not found exactly once; refusing to patch';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

-- 4b. Selection validation. Anything not understood is REJECTED, never ignored, so a selection can never silently broaden.
CREATE OR REPLACE FUNCTION public.voiceup_pnc_validate_selection(p_selection jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_problems jsonb := '[]'::jsonb;
  k text;
  v_mode text;
  v_filters jsonb;
  g record;
BEGIN
  IF p_selection IS NULL OR jsonb_typeof(p_selection) <> 'object' THEN
    RETURN jsonb_build_array('selection_must_be_object');
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_selection) LOOP
    IF k NOT IN ('mode', 'supporterIds', 'excludeIds', 'filters') THEN
      v_problems := v_problems || to_jsonb('unknown_selection_key:' || k);
    END IF;
  END LOOP;
  v_mode := coalesce(nullif(p_selection ->> 'mode', ''), 'ids');
  IF v_mode NOT IN ('ids', 'filter', 'all') THEN
    v_problems := v_problems || to_jsonb('invalid_mode'::text);
  END IF;
  IF p_selection ? 'supporterIds' AND jsonb_typeof(p_selection -> 'supporterIds') <> 'array' THEN
    v_problems := v_problems || to_jsonb('supporterIds_must_be_array'::text);
  END IF;
  IF p_selection ? 'excludeIds' AND jsonb_typeof(p_selection -> 'excludeIds') <> 'array' THEN
    v_problems := v_problems || to_jsonb('excludeIds_must_be_array'::text);
  END IF;
  IF jsonb_typeof(p_selection -> 'supporterIds') = 'array' AND jsonb_array_length(p_selection -> 'supporterIds') > 5000 THEN
    v_problems := v_problems || to_jsonb('too_many_supporterIds'::text);
  END IF;
  v_filters := p_selection -> 'filters';
  IF v_filters IS NOT NULL THEN
    IF jsonb_typeof(v_filters) <> 'object' THEN
      v_problems := v_problems || to_jsonb('filters_must_be_object'::text);
    ELSE
      IF v_mode <> 'filter' AND v_filters <> '{}'::jsonb THEN
        v_problems := v_problems || to_jsonb('filters_require_filter_mode'::text);
      END IF;
      FOR k IN SELECT jsonb_object_keys(v_filters) LOOP
        IF k NOT IN ('source', 'collectionFrom', 'collectionTo', 'collectorId', 'geography', 'hasPhone', 'hasEmail', 'activation', 'previousCommunication') THEN
          v_problems := v_problems || to_jsonb('unsupported_filter:' || k);
        END IF;
      END LOOP;
      IF v_filters ? 'source' AND (v_filters ->> 'source') IS DISTINCT FROM 'paper' THEN
        v_problems := v_problems || to_jsonb('unsupported_filter_value:source'::text);
      END IF;
      IF v_filters ? 'hasPhone' AND jsonb_typeof(v_filters -> 'hasPhone') <> 'boolean' THEN
        v_problems := v_problems || to_jsonb('invalid_filter_value:hasPhone'::text);
      END IF;
      IF v_filters ? 'hasEmail' AND jsonb_typeof(v_filters -> 'hasEmail') <> 'boolean' THEN
        v_problems := v_problems || to_jsonb('invalid_filter_value:hasEmail'::text);
      END IF;
      IF v_filters ? 'activation' AND (v_filters ->> 'activation') NOT IN ('not_started', 'active', 'claimed', 'existing_account_recognized', 'expired', 'revoked') THEN
        v_problems := v_problems || to_jsonb('invalid_filter_value:activation'::text);
      END IF;
      IF v_filters ? 'previousCommunication' AND (v_filters ->> 'previousCommunication') NOT IN ('never', 'queued', 'sent', 'delivered', 'failed', 'blocked', 'suppressed') THEN
        v_problems := v_problems || to_jsonb('invalid_filter_value:previousCommunication'::text);
      END IF;
      IF v_filters ? 'collectionFrom' AND (v_filters ->> 'collectionFrom') !~ '^\d{4}-\d{2}-\d{2}' THEN
        v_problems := v_problems || to_jsonb('invalid_filter_value:collectionFrom'::text);
      END IF;
      IF v_filters ? 'collectionTo' AND (v_filters ->> 'collectionTo') !~ '^\d{4}-\d{2}-\d{2}$' THEN
        v_problems := v_problems || to_jsonb('invalid_filter_value:collectionTo'::text);
      END IF;
      IF v_filters ? 'geography' THEN
        IF jsonb_typeof(v_filters -> 'geography') <> 'object' THEN
          v_problems := v_problems || to_jsonb('invalid_filter_value:geography'::text);
        ELSE
          FOR g IN SELECT key, value FROM jsonb_each(v_filters -> 'geography') LOOP
            IF g.key NOT IN ('country', 'state', 'district', 'block', 'panchayat', 'village', 'ward')
               OR jsonb_typeof(g.value) <> 'string' OR nullif(btrim(g.value #>> '{}'), '') IS NULL THEN
              v_problems := v_problems || to_jsonb('invalid_geography:' || g.key);
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN v_problems;
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_validate_selection(jsonb) FROM public, anon, authenticated, service_role;

-- 4c. Channel consent. Participation (paper signature) consent is NOT consent for every channel:
--   * sms / whatsapp: need the explicit paper channel tick, or the participant's own later profile choice.
--   * email: paper forms capture no email-channel consent, so email needs an explicit emailConsent flag or the
--     participant's own profile choice. Paper participation alone never makes a participant emailable here.
--   * A participant's own explicit profile choice (true or false) overrides the paper flags for that channel.
--   * Any withdrawal is additionally enforced through the suppression list.
CREATE OR REPLACE FUNCTION public.voiceup_pnc_channel_consent(p_payload jsonb, p_profile_consents jsonb, p_channel text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce((p_payload ->> 'paperConsentRecorded')::boolean, false)
    AND CASE
      WHEN jsonb_typeof(p_profile_consents -> p_channel) = 'boolean' THEN (p_profile_consents ->> p_channel)::boolean
      ELSE NOT coalesce((p_payload ->> 'noOngoingCommunications')::boolean, false)
           AND coalesce((p_payload ->> CASE p_channel WHEN 'sms' THEN 'smsConsent' WHEN 'whatsapp' THEN 'whatsappConsent' ELSE 'emailConsent' END)::boolean, false)
    END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_channel_consent(jsonb, jsonb, text) FROM public, anon, authenticated, service_role;

-- Authority + jurisdiction context. The identity and role resolution below is the same contract as
-- voiceup_get_field_collection_dashboard (FC12); it differs only in that it returns the caller's authority as small
-- parameters, so recipients can be selected RELATIONALLY instead of materialising every supporter id in memory.
-- tests/ behavioural checks assert that both produce the identical supporter set for each role.
CREATE OR REPLACE FUNCTION public.voiceup_pnc_scope(p_workspace_id text, p_campaign_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_account_id uuid;
  v_cp2_role text;
  v_wrm_jurisdiction jsonb;
  v_organise_role text;
  v_organise_path text[];
  v_coord_id uuid;
  v_coord_role text;
  v_coord_geo_id uuid;
  v_role text;
  v_ws_data jsonb;
  v_campaign jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:participant_notifications_not_authorized';
  END IF;

  SELECT acc.account_id INTO v_account_id
  FROM public.voiceup_accounts acc
  WHERE acc.auth_user_id = v_actor_id AND acc.status = 'active' LIMIT 1;

  v_cp2_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);

  SELECT wrm.cp2_jurisdiction INTO v_wrm_jurisdiction
  FROM public.workspace_resource_members wrm
  WHERE wrm.workspace_id = p_workspace_id AND wrm.application_key = 'voiceup' AND wrm.resource_type = 'campaign'
    AND wrm.resource_id = p_campaign_id AND wrm.user_id = v_actor_id AND wrm.active = true AND wrm.revoked_at IS NULL
    AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
  LIMIT 1;

  IF v_account_id IS NOT NULL THEN
    SELECT assign.role_id, assign.jurisdiction_path INTO v_organise_role, v_organise_path
    FROM public.voiceup_role_assignments assign
    WHERE assign.workspace_id = p_workspace_id AND assign.tenant_id = p_workspace_id AND assign.campaign_id = p_campaign_id
      AND assign.account_id = v_account_id AND assign.status = 'active'
    ORDER BY CASE WHEN assign.role_id = 'coordinator' THEN 1 ELSE 2 END
    LIMIT 1;
  END IF;

  SELECT coord.id, coord.role, coord.geography_id INTO v_coord_id, v_coord_role, v_coord_geo_id
  FROM public.voiceup_coordinators coord
  JOIN public.voiceup_coordinator_campaigns cc ON cc.coordinator_id = coord.id AND cc.workspace_id = coord.workspace_id
  WHERE coord.workspace_id = p_workspace_id AND cc.campaign_id = p_campaign_id AND cc.active = true
    AND coord.auth_user_id = v_actor_id AND coord.status = 'active' AND coord.deleted_at IS NULL
  LIMIT 1;

  IF v_cp2_role IN ('platform_owner', 'workspace_admin', 'campaign_admin') AND v_wrm_jurisdiction IS NULL THEN
    v_role := 'campaign_admin';
  ELSIF v_wrm_jurisdiction IS NOT NULL
     OR lower(coalesce(v_organise_role, '')) IN ('coordinator', 'national_coordinator', 'state_coordinator', 'district_coordinator', 'block_coordinator', 'panchayat_coordinator', 'ward_coordinator', 'campaign_admin', 'workspace_admin')
     OR lower(coalesce(v_coord_role, '')) IN ('national_coordinator', 'state_coordinator', 'district_coordinator', 'block_coordinator', 'panchayat_coordinator', 'ward_coordinator') THEN
    v_role := 'coordinator';
  ELSE
    -- volunteers and collectors never send participant notifications
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:participant_notifications_not_authorized';
  END IF;

  SELECT data INTO v_ws_data FROM public.voiceup_workspaces WHERE id = p_workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = p_campaign_id LIMIT 1;

  RETURN jsonb_build_object(
    'role', v_role,
    'wrmJurisdiction', v_wrm_jurisdiction,
    'organisePath', CASE WHEN v_organise_path IS NULL THEN NULL ELSE to_jsonb(v_organise_path) END,
    'coordinatorId', v_coord_id::text,
    'coordinatorGeographyId', v_coord_geo_id::text,
    'campaign', coalesce(v_campaign, '{}'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_scope(text, text) FROM public, anon, authenticated, service_role;

-- Relational jurisdiction filter: the supporter ids the caller may reach, as a set (never an array in memory).
CREATE OR REPLACE FUNCTION public.voiceup_pnc_scoped_supporter_ids(p_workspace_id text, p_campaign_id text, p_scope jsonb)
RETURNS SETOF text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role text := p_scope ->> 'role';
  v_wrm jsonb := p_scope -> 'wrmJurisdiction';
  v_path text[] := CASE WHEN jsonb_typeof(p_scope -> 'organisePath') = 'array'
                        THEN ARRAY(SELECT jsonb_array_elements_text(p_scope -> 'organisePath')) ELSE NULL END;
  v_coord uuid := nullif(p_scope ->> 'coordinatorId', '')::uuid;
  v_geo uuid := nullif(p_scope ->> 'coordinatorGeographyId', '')::uuid;
  v_campaign jsonb := coalesce(p_scope -> 'campaign', '{}'::jsonb);
BEGIN
  IF v_role NOT IN ('campaign_admin', 'coordinator') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:participant_notifications_not_authorized';
  END IF;
  RETURN QUERY
  SELECT s.supporter_id
  FROM public.voiceup_scan_supporters s
  WHERE s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
    AND (
      v_role = 'campaign_admin'
      OR (v_wrm IS NOT NULL AND s.supporter_payload -> 'locationReference' IS NOT NULL
          AND public.voiceup_cp2_jurisdiction_covers(v_wrm, s.supporter_payload -> 'locationReference'))
      OR (v_path IS NOT NULL
          AND public.voiceup_organise_jurisdiction_covers_paper(v_path, s.supporter_payload -> 'locationReference', s.raw_fields, v_campaign))
      OR (v_coord IS NOT NULL
          AND public.voiceup_coordinator_geography_covers_paper(v_geo, p_workspace_id, s.supporter_payload -> 'locationReference', s.raw_fields, v_campaign))
    );
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_scoped_supporter_ids(text, text, jsonb) FROM public, anon, authenticated, service_role;

-- Core resolver. Output columns are r_-prefixed to avoid plpgsql name ambiguity.
-- p_after / p_limit give bounded, resumable chunks ordered by supporter_id.
CREATE OR REPLACE FUNCTION public.voiceup_pnc_resolve(
  p_workspace_id text,
  p_campaign_id text,
  p_selection jsonb,
  p_channel text,
  p_template_key text,
  p_scope jsonb,
  p_after text DEFAULT NULL,
  p_limit integer DEFAULT NULL
)
RETURNS TABLE (
  r_supporter_id text,
  r_review_item_id text,
  r_approval_key text,
  r_display_name text,
  r_locale text,
  r_dest_masked text,
  r_dest_hash text,
  r_status text,
  r_last_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_problems jsonb := public.voiceup_pnc_validate_selection(p_selection);
  v_mode text := coalesce(nullif(p_selection ->> 'mode', ''), 'ids');
  v_filters jsonb := coalesce(p_selection -> 'filters', '{}'::jsonb);
  v_ids text[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(p_selection -> 'supporterIds', '[]'::jsonb)));
  v_excl text[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(p_selection -> 'excludeIds', '[]'::jsonb)));
  v_cfg jsonb;
  v_enabled boolean;
  v_ready boolean;
  v_policy boolean;
  v_from timestamptz;
  v_to timestamptz;
BEGIN
  IF p_channel NOT IN ('sms', 'whatsapp', 'email') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_channel';
  END IF;
  IF jsonb_array_length(v_problems) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_selection', DETAIL = v_problems::text;
  END IF;
  v_from := nullif(v_filters ->> 'collectionFrom', '')::timestamptz;
  v_to := CASE WHEN nullif(v_filters ->> 'collectionTo', '') IS NULL THEN NULL
               ELSE (nullif(v_filters ->> 'collectionTo', '')::date + 1)::timestamptz END;

  v_cfg := coalesce(p_scope #> '{campaign,fieldCollectionCommunicationConfig}', '{}'::jsonb);
  v_enabled := coalesce((v_cfg ->> CASE p_channel WHEN 'sms' THEN 'smsEnabled' WHEN 'whatsapp' THEN 'whatsappEnabled' ELSE 'emailEnabled' END)::boolean, false);
  v_ready := coalesce((v_cfg #>> array['providerReadiness', p_channel])::boolean, false);
  v_policy := p_channel <> 'whatsapp' OR coalesce((v_cfg ->> 'whatsappPolicyApproved')::boolean, false);

  RETURN QUERY
  WITH base AS (
    SELECT s.supporter_id AS b_id, s.review_item_id AS b_review, ri.approval_key AS b_approval,
           s.normalized_email AS b_email, s.normalized_phone AS b_phone, s.raw_fields AS b_raw,
           s.supporter_payload AS b_payload, s.created_at AS b_created
    FROM public.voiceup_scan_supporters s
    LEFT JOIN public.voiceup_scan_review_items ri ON ri.review_item_id = s.review_item_id
    WHERE s.workspace_id = p_workspace_id
      AND s.campaign_id = p_campaign_id
      AND (p_after IS NULL OR s.supporter_id > p_after)
      AND s.supporter_id IN (SELECT sc FROM public.voiceup_pnc_scoped_supporter_ids(p_workspace_id, p_campaign_id, p_scope) sc)
      AND NOT (s.supporter_id = ANY (v_excl))
      AND (v_mode IN ('filter', 'all') OR s.supporter_id = ANY (v_ids))
      AND (v_mode <> 'filter' OR (
        (v_from IS NULL OR s.created_at >= v_from)
        AND (v_to IS NULL OR s.created_at < v_to)
        AND (nullif(v_filters ->> 'collectorId', '') IS NULL
             OR s.supporter_payload ->> 'collectorId' = v_filters ->> 'collectorId'
             OR s.supporter_payload ->> 'collectorUserId' = v_filters ->> 'collectorId'
             OR s.supporter_payload ->> 'collectorAccountId' = v_filters ->> 'collectorId'
             OR s.supporter_payload #>> '{collectorAttribution,verifiedCollectorAccountId}' = v_filters ->> 'collectorId'
             OR s.supporter_payload #>> '{collectorAttribution,verifiedCollectorCoordinatorId}' = v_filters ->> 'collectorId')
        AND (v_filters -> 'geography' IS NULL OR public.voiceup_pnc_geo_match(s.supporter_payload, v_filters -> 'geography'))
      ))
  ), calc AS (
    SELECT b.*,
      coalesce(nullif(btrim(b.b_payload ->> 'name'), ''), 'Participant') AS c_name,
      CASE WHEN lower(coalesce(prof.profile ->> 'preferredLanguage', b.b_payload ->> 'languagePreference', '')) IN ('en', 'hi', 'or')
        THEN lower(coalesce(prof.profile ->> 'preferredLanguage', b.b_payload ->> 'languagePreference')) ELSE 'en' END AS c_locale,
      CASE p_channel
        WHEN 'email' THEN public.voiceup_normalize_universal_identifier('email', b.b_email)
        ELSE public.voiceup_normalize_public_phone(coalesce(b.b_phone, b.b_raw ->> 'phone'))
      END AS c_dest,
      public.voiceup_normalize_public_phone(coalesce(b.b_phone, b.b_raw ->> 'phone')) IS NOT NULL AS c_has_phone,
      public.voiceup_normalize_universal_identifier('email', b.b_email) IS NOT NULL AS c_has_email,
      public.voiceup_pnc_channel_consent(b.b_payload, prof.profile -> 'consents', p_channel) AS c_consent,
      g.status AS c_grant,
      lo.status AS c_last,
      EXISTS (SELECT 1 FROM public.voiceup_field_collection_communication_outbox o
        WHERE o.workspace_id = p_workspace_id AND o.campaign_id = p_campaign_id AND o.supporter_id = b.b_id
          AND o.channel = p_channel AND o.template_key = p_template_key) AS c_dup
    FROM base b
    LEFT JOIN public.voiceup_participant_profile_submissions prof
      ON prof.workspace_id = p_workspace_id AND prof.campaign_id = p_campaign_id AND prof.supporter_id = b.b_id
    LEFT JOIN public.voiceup_paper_supporter_activation_grants g
      ON g.workspace_id = p_workspace_id AND g.campaign_id = p_campaign_id AND g.supporter_id = b.b_id
    LEFT JOIN LATERAL (
      SELECT o.status FROM public.voiceup_field_collection_communication_outbox o
      WHERE o.workspace_id = p_workspace_id AND o.campaign_id = p_campaign_id AND o.supporter_id = b.b_id AND o.channel = p_channel
      ORDER BY o.created_at DESC LIMIT 1) lo ON true
  ), calc2 AS (
    SELECT c.*,
      CASE WHEN c.c_dest IS NULL THEN NULL ELSE encode(digest(c.c_dest, 'sha256'), 'hex') END AS c_hash,
      CASE
        WHEN c.c_dest IS NULL THEN true
        WHEN p_channel = 'email' THEN c.c_dest !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        ELSE length(regexp_replace(c.c_dest, '[^0-9]', '', 'g')) < 10
      END AS c_bad_dest
    FROM calc c
  )
  SELECT d.b_id, d.b_review, d.b_approval, d.c_name, d.c_locale,
    CASE WHEN d.c_dest IS NULL THEN 'missing'
         WHEN p_channel = 'email' THEN left(split_part(d.c_dest, '@', 1), 1) || '***@' || split_part(d.c_dest, '@', 2)
         ELSE repeat('*', greatest(0, length(d.c_dest) - 4)) || right(d.c_dest, 4) END,
    d.c_hash,
    CASE
      WHEN d.c_bad_dest THEN 'missing_contact'
      WHEN NOT d.c_consent THEN 'consent_unavailable'
      WHEN EXISTS (SELECT 1 FROM public.voiceup_participant_communication_suppressions z
                   WHERE z.workspace_id = p_workspace_id
                     AND (z.campaign_id IS NULL OR z.campaign_id = p_campaign_id)
                     AND z.channel IN (p_channel, 'all') AND z.destination_hash = d.c_hash) THEN 'suppressed'
      WHEN d.c_dup THEN 'already_notified'
      WHEN NOT (v_enabled AND v_ready AND v_policy) THEN 'provider_unavailable'
      WHEN d.b_approval IS NULL THEN 'consent_unavailable'
      ELSE 'eligible'
    END,
    public.voiceup_pnc_outbox_category(d.c_last)
  FROM calc2 d
  WHERE (v_mode <> 'filter' OR (
    (v_filters -> 'hasPhone' IS NULL OR d.c_has_phone = (v_filters ->> 'hasPhone')::boolean)
    AND (v_filters -> 'hasEmail' IS NULL OR d.c_has_email = (v_filters ->> 'hasEmail')::boolean)
    AND (nullif(v_filters ->> 'activation', '') IS NULL
         OR coalesce(d.c_grant, 'not_started') = v_filters ->> 'activation')
    AND (nullif(v_filters ->> 'previousCommunication', '') IS NULL
         OR public.voiceup_pnc_outbox_category(d.c_last) = v_filters ->> 'previousCommunication')
  ))
  ORDER BY d.b_id
  LIMIT p_limit;
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_resolve(text, text, jsonb, text, text, jsonb, text, integer) FROM public, anon, authenticated, service_role;

-- 5. Administrator API ---------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.voiceup_participant_notification_preview(
  p_workspace_id text,
  p_campaign_id text,
  p_selection jsonb,
  p_channel text,
  p_template_key text DEFAULT 'participant_services_invite'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_scope jsonb;
  v_campaign jsonb;
  v_cfg jsonb;
  v_counts jsonb;
  v_avail jsonb := '{}'::jsonb;
  v_ch text;
  v_problems jsonb;
  v_previews jsonb;
BEGIN
  IF p_template_key NOT IN ('participant_services_invite', 'participant_services_reminder') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_template';
  END IF;
  v_scope := public.voiceup_pnc_scope(p_workspace_id, p_campaign_id);
  v_campaign := v_scope -> 'campaign';
  v_problems := public.voiceup_pnc_validate_selection(p_selection);

  -- An invalid selection is reported, never silently broadened: counts are not computed for it.
  IF jsonb_array_length(v_problems) = 0 THEN
    SELECT jsonb_build_object(
      'selected', count(*),
      'eligible', count(*) FILTER (WHERE r.r_status = 'eligible'),
      'missingContact', count(*) FILTER (WHERE r.r_status = 'missing_contact'),
      'consentUnavailable', count(*) FILTER (WHERE r.r_status = 'consent_unavailable'),
      'suppressed', count(*) FILTER (WHERE r.r_status = 'suppressed'),
      'alreadyNotified', count(*) FILTER (WHERE r.r_status = 'already_notified'),
      'providerUnavailable', count(*) FILTER (WHERE r.r_status = 'provider_unavailable'),
      'lastStatus', jsonb_build_object(
        'queued', count(*) FILTER (WHERE r.r_last_status = 'queued'),
        'sent', count(*) FILTER (WHERE r.r_last_status = 'sent'),
        'delivered', count(*) FILTER (WHERE r.r_last_status = 'delivered'),
        'failed', count(*) FILTER (WHERE r.r_last_status = 'failed'),
        'blocked', count(*) FILTER (WHERE r.r_last_status = 'blocked'),
        'suppressed', count(*) FILTER (WHERE r.r_last_status = 'suppressed'),
        'never', count(*) FILTER (WHERE r.r_last_status = 'never')
      )
    ) INTO v_counts
    FROM public.voiceup_pnc_resolve(p_workspace_id, p_campaign_id, p_selection, p_channel, p_template_key, v_scope) r;
  END IF;

  v_cfg := coalesce(v_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  FOREACH v_ch IN ARRAY ARRAY['sms', 'whatsapp', 'email'] LOOP
    v_avail := v_avail || jsonb_build_object(v_ch, jsonb_build_object(
      'enabled', coalesce((v_cfg ->> CASE v_ch WHEN 'sms' THEN 'smsEnabled' WHEN 'whatsapp' THEN 'whatsappEnabled' ELSE 'emailEnabled' END)::boolean, false),
      'providerReady', coalesce((v_cfg #>> array['providerReadiness', v_ch])::boolean, false),
      'policyApproved', v_ch <> 'whatsapp' OR coalesce((v_cfg ->> 'whatsappPolicyApproved')::boolean, false)
    ));
  END LOOP;

  SELECT jsonb_build_object(
    'en', public.voiceup_render_participant_services_message(p_channel, 'en', p_template_key, v_campaign, 'Participant', '{link}'),
    'hi', public.voiceup_render_participant_services_message(p_channel, 'hi', p_template_key, v_campaign, 'Participant', '{link}'),
    'or', public.voiceup_render_participant_services_message(p_channel, 'or', p_template_key, v_campaign, 'Participant', '{link}')
  ) INTO v_previews;

  RETURN jsonb_build_object(
    'role', v_scope ->> 'role',
    'channel', p_channel,
    'templateKey', p_template_key,
    'counts', v_counts,
    'canQueue', jsonb_array_length(v_problems) = 0,
    'channelAvailability', v_avail,
    'unsupportedFilters', v_problems,
    'previews', v_previews
  );
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_participant_notification_preview(text, text, jsonb, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_participant_notification_preview(text, text, jsonb, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_list_participant_notification_recipients(
  p_workspace_id text,
  p_campaign_id text,
  p_selection jsonb,
  p_channel text,
  p_template_key text DEFAULT 'participant_services_invite',
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_scope jsonb;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total integer;
  v_items jsonb;
BEGIN
  IF p_template_key NOT IN ('participant_services_invite', 'participant_services_reminder') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_template';
  END IF;
  v_scope := public.voiceup_pnc_scope(p_workspace_id, p_campaign_id);

  SELECT count(*) INTO v_total
  FROM public.voiceup_pnc_resolve(p_workspace_id, p_campaign_id, p_selection, p_channel, p_template_key, v_scope);

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'supporterId', q.r_supporter_id,
    'displayName', q.r_display_name,
    'destinationMasked', q.r_dest_masked,
    'locale', q.r_locale,
    'status', q.r_status,
    'lastStatus', q.r_last_status
  ) ORDER BY q.r_supporter_id), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT * FROM public.voiceup_pnc_resolve(p_workspace_id, p_campaign_id, p_selection, p_channel, p_template_key, v_scope) r
    ORDER BY r.r_supporter_id
    LIMIT v_limit OFFSET v_offset
  ) q;

  RETURN jsonb_build_object('total', v_total, 'limit', v_limit, 'offset', v_offset, 'items', v_items);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_list_participant_notification_recipients(text, text, jsonb, text, text, integer, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_list_participant_notification_recipients(text, text, jsonb, text, text, integer, integer) TO authenticated;

-- Internal: process ONE bounded chunk of a batch. Re-resolves eligibility (consent, suppression, provider readiness,
-- duplicates) for exactly that chunk, so a long-running batch never acts on stale eligibility.
CREATE OR REPLACE FUNCTION public.voiceup_pnc_process_chunk(
  p_batch_id uuid,
  p_scope jsonb,
  p_chunk integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  b public.voiceup_participant_notification_batches%rowtype;
  v_actor uuid := auth.uid();
  v_campaign jsonb := p_scope -> 'campaign';
  v_chunk integer := least(greatest(coalesce(p_chunk, 500), 1), 500);
  v_seen integer := 0;
  v_last text;
  v_counts jsonb;
  v_inserted integer := 0;
  v_eligible integer := 0;
  v_other jsonb;
BEGIN
  SELECT * INTO b FROM public.voiceup_participant_notification_batches x WHERE x.id = p_batch_id FOR UPDATE;
  IF NOT FOUND OR b.kind <> 'queue' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:batch_not_found';
  END IF;
  IF b.status <> 'processing' THEN
    RETURN jsonb_build_object('batchId', b.id::text, 'status', b.status, 'processedRows', 0, 'queuedNow', 0);
  END IF;

  WITH chunk AS MATERIALIZED (
    SELECT r.r_supporter_id AS supporter_id, r.r_review_item_id AS review_item_id, r.r_approval_key AS approval_key,
           r.r_display_name AS display_name, r.r_locale AS locale, r.r_dest_masked AS dest_masked,
           r.r_dest_hash AS dest_hash, r.r_status AS status
    FROM public.voiceup_pnc_resolve(b.workspace_id, b.campaign_id, b.selection, b.channel, b.template_key, p_scope,
                                    b.cursor_supporter_id, v_chunk) r
  ), ins AS (
    INSERT INTO public.voiceup_field_collection_communication_outbox (
      workspace_id, campaign_id, supporter_id, review_item_id, approval_key, channel, template_key, locale,
      destination_masked, destination_hash, activation_grant_id, existing_account_recognized, existing_account_id,
      consent_version, provider_ready, rendered_subject, rendered_preview, status, idempotency_key, created_by, batch_id
    )
    SELECT b.workspace_id, b.campaign_id, e.supporter_id, e.review_item_id, e.approval_key, b.channel, b.template_key, e.locale,
      e.dest_masked, e.dest_hash, g.id, g.recognized_account_id IS NOT NULL, g.recognized_account_id,
      coalesce(nullif(btrim(s.supporter_payload ->> 'consentVersion'), ''), 'consent-v1-unknown'), true,
      rm.m ->> 'subject', rm.m ->> 'body', 'queued',
      public.voiceup_identity_key('participant-services-v1', array[b.workspace_id, b.campaign_id, e.supporter_id, b.channel, b.template_key]),
      v_actor, b.id
    FROM chunk e
    JOIN public.voiceup_scan_supporters s
      ON s.supporter_id = e.supporter_id AND s.workspace_id = b.workspace_id AND s.campaign_id = b.campaign_id
    LEFT JOIN public.voiceup_paper_supporter_activation_grants g
      ON g.workspace_id = b.workspace_id AND g.campaign_id = b.campaign_id AND g.supporter_id = e.supporter_id
    CROSS JOIN LATERAL (
      SELECT public.voiceup_render_participant_services_message(
        b.channel, e.locale, b.template_key, v_campaign, e.display_name,
        '<environment-origin>/account?confirm=<opaque-one-time-token>') AS m
    ) rm
    WHERE e.status = 'eligible'
    ON CONFLICT (workspace_id, campaign_id, supporter_id, channel, template_key) DO NOTHING
    RETURNING supporter_id, review_item_id, approval_key
  ), aud AS (
    INSERT INTO public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    )
    SELECT v_actor, b.workspace_id, b.campaign_id, i.review_item_id, i.supporter_id, i.approval_key,
      s.source_row_fingerprint, 'participant_notification_queued',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.participant_notification_queued',
        'actor', v_actor::text,
        'campaignId', b.campaign_id,
        'description', 'Queued a participant-services notification from the Notification Centre.',
        'createdAt', now(),
        'metadata', jsonb_build_object('batchId', b.id::text, 'channel', b.channel, 'templateKey', b.template_key, 'supporterId', i.supporter_id)
      )
    FROM ins i
    JOIN public.voiceup_scan_supporters s ON s.supporter_id = i.supporter_id
    RETURNING 1
  )
  SELECT
    (SELECT count(*) FROM chunk),
    (SELECT max(supporter_id) FROM chunk),
    (SELECT count(*) FROM ins),
    (SELECT count(*) FROM chunk WHERE status = 'eligible'),
    jsonb_build_object(
      'missingContact', (SELECT count(*) FROM chunk WHERE status = 'missing_contact'),
      'consentUnavailable', (SELECT count(*) FROM chunk WHERE status = 'consent_unavailable'),
      'suppressed', (SELECT count(*) FROM chunk WHERE status = 'suppressed'),
      'alreadyNotified', (SELECT count(*) FROM chunk WHERE status = 'already_notified'),
      'providerUnavailable', (SELECT count(*) FROM chunk WHERE status = 'provider_unavailable'))
  INTO v_seen, v_last, v_inserted, v_eligible, v_other;

  v_counts := jsonb_build_object(
    'selected', coalesce((b.counts ->> 'selected')::int, 0) + v_seen,
    'eligible', coalesce((b.counts ->> 'eligible')::int, 0) + v_eligible,
    'missingContact', coalesce((b.counts ->> 'missingContact')::int, 0) + (v_other ->> 'missingContact')::int,
    'consentUnavailable', coalesce((b.counts ->> 'consentUnavailable')::int, 0) + (v_other ->> 'consentUnavailable')::int,
    'suppressed', coalesce((b.counts ->> 'suppressed')::int, 0) + (v_other ->> 'suppressed')::int,
    'alreadyNotified', coalesce((b.counts ->> 'alreadyNotified')::int, 0) + (v_other ->> 'alreadyNotified')::int,
    'providerUnavailable', coalesce((b.counts ->> 'providerUnavailable')::int, 0) + (v_other ->> 'providerUnavailable')::int,
    'queued', coalesce((b.counts ->> 'queued')::int, 0) + v_inserted
  );

  UPDATE public.voiceup_participant_notification_batches x
  SET counts = v_counts,
      rows_seen = x.rows_seen + v_seen,
      cursor_supporter_id = coalesce(v_last, x.cursor_supporter_id),
      status = CASE WHEN v_seen < v_chunk THEN 'completed' ELSE 'processing' END,
      updated_at = now()
  WHERE x.id = b.id;

  RETURN jsonb_build_object(
    'batchId', b.id::text,
    'status', CASE WHEN v_seen < v_chunk THEN 'completed' ELSE 'processing' END,
    'processedRows', v_seen, 'queuedNow', v_inserted, 'counts', v_counts);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_pnc_process_chunk(uuid, jsonb, integer) FROM public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.voiceup_queue_participant_notifications(
  p_workspace_id text,
  p_campaign_id text,
  p_selection jsonb,
  p_channel text,
  p_template_key text DEFAULT 'participant_services_invite'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_scope jsonb;
  v_problems jsonb;
  v_batch uuid := gen_random_uuid();
  v_selected integer;
  v_result jsonb;
BEGIN
  IF p_template_key NOT IN ('participant_services_invite', 'participant_services_reminder') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_template';
  END IF;
  IF p_channel NOT IN ('sms', 'whatsapp', 'email') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_channel';
  END IF;
  v_scope := public.voiceup_pnc_scope(p_workspace_id, p_campaign_id);
  v_problems := public.voiceup_pnc_validate_selection(p_selection);
  IF jsonb_array_length(v_problems) > 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_selection', DETAIL = v_problems::text;
  END IF;

  SELECT count(*) INTO v_selected
  FROM public.voiceup_pnc_resolve(p_workspace_id, p_campaign_id, p_selection, p_channel, p_template_key, v_scope);
  IF v_selected > 200000 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'voiceup:selection_too_large';
  END IF;

  INSERT INTO public.voiceup_participant_notification_batches
    (id, workspace_id, campaign_id, kind, channel, template_key, selection, counts, status, created_by)
  VALUES (v_batch, p_workspace_id, p_campaign_id, 'queue', p_channel, p_template_key,
          p_selection, '{}'::jsonb, 'processing', v_actor);

  -- First bounded chunk now; the caller continues with voiceup_advance_participant_notification_batch until completed.
  v_result := public.voiceup_pnc_process_chunk(v_batch, v_scope, 500);
  RETURN v_result || jsonb_build_object('totalSelected', v_selected,
    'message', 'Queued for delivery. Delivery status updates only when the provider reports it.');
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_queue_participant_notifications(text, text, jsonb, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_queue_participant_notifications(text, text, jsonb, text, text) TO authenticated;

-- Resume or continue a batch. Authority and jurisdiction are re-checked on every call; the batch must belong to the
-- caller's own campaign scope. Safe to call repeatedly: each call advances a persisted cursor by one bounded chunk.
CREATE OR REPLACE FUNCTION public.voiceup_advance_participant_notification_batch(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_chunk integer DEFAULT 500
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_scope jsonb;
  v_ok boolean;
BEGIN
  v_scope := public.voiceup_pnc_scope(p_workspace_id, p_campaign_id);
  SELECT EXISTS (SELECT 1 FROM public.voiceup_participant_notification_batches b
                 WHERE b.id = p_batch_id AND b.workspace_id = p_workspace_id AND b.campaign_id = p_campaign_id AND b.kind = 'queue')
  INTO v_ok;
  IF NOT v_ok THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:participant_notifications_not_authorized';
  END IF;
  RETURN public.voiceup_pnc_process_chunk(p_batch_id, v_scope, p_chunk);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_advance_participant_notification_batch(text, text, uuid, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_advance_participant_notification_batch(text, text, uuid, integer) TO authenticated;

-- Opt-out recorded by an authorised administrator on behalf of a participant (e.g. told the collector).
CREATE OR REPLACE FUNCTION public.voiceup_record_participant_opt_out(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_id text,
  p_channel text DEFAULT 'all'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_scope jsonb;
  v_s public.voiceup_scan_supporters%rowtype;
  v_phone text;
  v_email text;
  v_cancelled integer;
BEGIN
  IF p_channel NOT IN ('sms', 'whatsapp', 'email', 'all') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_channel';
  END IF;
  v_scope := public.voiceup_pnc_scope(p_workspace_id, p_campaign_id);
  IF NOT EXISTS (SELECT 1 FROM public.voiceup_pnc_scoped_supporter_ids(p_workspace_id, p_campaign_id, v_scope) sc WHERE sc = p_supporter_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:participant_notifications_not_authorized';
  END IF;

  SELECT * INTO v_s FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = p_supporter_id AND s.workspace_id = p_workspace_id AND s.campaign_id = p_campaign_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('recorded', false, 'code', 'supporter_not_found');
  END IF;

  v_phone := public.voiceup_normalize_public_phone(coalesce(v_s.normalized_phone, v_s.raw_fields ->> 'phone'));
  v_email := public.voiceup_normalize_universal_identifier('email', v_s.normalized_email);

  IF v_phone IS NOT NULL THEN
    INSERT INTO public.voiceup_participant_communication_suppressions (workspace_id, campaign_id, channel, destination_hash, reason, recorded_by)
    VALUES (p_workspace_id, p_campaign_id, p_channel, encode(digest(v_phone, 'sha256'), 'hex'), 'admin_recorded', v_actor)
    ON CONFLICT DO NOTHING;
  END IF;
  IF v_email IS NOT NULL THEN
    INSERT INTO public.voiceup_participant_communication_suppressions (workspace_id, campaign_id, channel, destination_hash, reason, recorded_by)
    VALUES (p_workspace_id, p_campaign_id, p_channel, encode(digest(v_email, 'sha256'), 'hex'), 'admin_recorded', v_actor)
    ON CONFLICT DO NOTHING;
  END IF;

  UPDATE public.voiceup_field_collection_communication_outbox o
  SET status = 'suppressed', last_error_code = 'opt_out', updated_at = now()
  WHERE o.workspace_id = p_workspace_id AND o.campaign_id = p_campaign_id AND o.supporter_id = p_supporter_id
    AND o.status IN ('queued', 'blocked_provider_disabled', 'failed')
    AND (p_channel = 'all' OR o.channel = p_channel);
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  INSERT INTO public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id, approval_key,
    source_row_fingerprint, result_code, audit_payload
  ) VALUES (
    v_actor, p_workspace_id, p_campaign_id, v_s.review_item_id, p_supporter_id,
    (SELECT ri.approval_key FROM public.voiceup_scan_review_items ri WHERE ri.review_item_id = v_s.review_item_id),
    v_s.source_row_fingerprint, 'participant_opt_out_recorded',
    jsonb_build_object('id', gen_random_uuid()::text, 'action', 'scan.participant_opt_out_recorded', 'actor', v_actor::text,
      'campaignId', p_campaign_id, 'description', 'Recorded a participant communication opt-out.', 'createdAt', now(),
      'metadata', jsonb_build_object('supporterId', p_supporter_id, 'channel', p_channel, 'cancelledQueued', v_cancelled))
  );

  RETURN jsonb_build_object('recorded', true, 'cancelledQueued', v_cancelled);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_record_participant_opt_out(text, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_record_participant_opt_out(text, text, text, text) TO authenticated;

-- Test delivery: only to the caller's own verified contact, rate limited, never to arbitrary numbers.
CREATE OR REPLACE FUNCTION public.voiceup_send_participant_notification_test(
  p_workspace_id text,
  p_campaign_id text,
  p_channel text,
  p_locale text DEFAULT 'en'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_locale text := CASE WHEN lower(coalesce(p_locale, 'en')) IN ('en', 'hi', 'or') THEN lower(p_locale) ELSE 'en' END;
  v_account uuid;
  v_dest text;
  v_masked text;
  v_ws jsonb;
  v_campaign jsonb;
  v_cfg jsonb;
  v_ready boolean;
  v_enabled boolean;
  v_policy boolean;
  v_status text;
  v_batch uuid := gen_random_uuid();
  v_test uuid := gen_random_uuid();
  v_rendered jsonb;
  v_scope jsonb;
BEGIN
  IF p_channel NOT IN ('sms', 'whatsapp', 'email') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_channel';
  END IF;
  v_scope := public.voiceup_pnc_scope(p_workspace_id, p_campaign_id);

  IF (SELECT count(*) FROM public.voiceup_participant_notification_tests t
      WHERE t.created_by = v_actor AND t.created_at > now() - interval '1 hour') >= 5 THEN
    RETURN jsonb_build_object('queued', false, 'code', 'rate_limited', 'message', 'At most 5 test deliveries per hour.');
  END IF;

  SELECT acc.account_id INTO v_account FROM public.voiceup_accounts acc
  WHERE acc.auth_user_id = v_actor AND acc.status = 'active' LIMIT 1;

  SELECT ident.normalized_value INTO v_dest
  FROM public.voiceup_account_identifiers ident
  WHERE ident.account_id = v_account AND ident.active = true AND ident.verified_at IS NOT NULL
    AND ident.identifier_kind = CASE WHEN p_channel = 'email' THEN 'email' ELSE 'phone' END
  ORDER BY ident.verified_at DESC LIMIT 1;

  SELECT w.data INTO v_ws FROM public.voiceup_workspaces w WHERE w.id = p_workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = p_campaign_id LIMIT 1;
  v_cfg := coalesce(v_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  v_enabled := coalesce((v_cfg ->> CASE p_channel WHEN 'sms' THEN 'smsEnabled' WHEN 'whatsapp' THEN 'whatsappEnabled' ELSE 'emailEnabled' END)::boolean, false);
  v_ready := coalesce((v_cfg #>> array['providerReadiness', p_channel])::boolean, false);
  v_policy := p_channel <> 'whatsapp' OR coalesce((v_cfg ->> 'whatsappPolicyApproved')::boolean, false);

  v_masked := CASE WHEN v_dest IS NULL THEN 'missing'
    WHEN p_channel = 'email' THEN left(split_part(v_dest, '@', 1), 1) || '***@' || split_part(v_dest, '@', 2)
    ELSE repeat('*', greatest(0, length(v_dest) - 4)) || right(v_dest, 4) END;

  v_status := CASE WHEN v_dest IS NULL THEN 'blocked_no_test_contact'
                   WHEN NOT (v_enabled AND v_ready AND v_policy) THEN 'blocked_provider_disabled'
                   ELSE 'queued' END;

  v_rendered := public.voiceup_render_participant_services_message(
    p_channel, v_locale, 'participant_services_invite', v_campaign, 'Test participant', '<environment-origin>/account');

  INSERT INTO public.voiceup_participant_notification_batches (id, workspace_id, campaign_id, kind, channel, template_key, counts, created_by)
  VALUES (v_batch, p_workspace_id, p_campaign_id, 'test', p_channel, 'participant_services_invite',
          jsonb_build_object('status', v_status), v_actor);

  INSERT INTO public.voiceup_participant_notification_tests
    (id, workspace_id, campaign_id, batch_id, channel, locale, destination_masked, rendered_preview, status, created_by)
  VALUES (v_test, p_workspace_id, p_campaign_id, v_batch, p_channel, v_locale, v_masked, '[TEST] ' || (v_rendered ->> 'body'), v_status, v_actor);

  RETURN jsonb_build_object('queued', v_status = 'queued', 'status', v_status, 'testId', v_test::text,
    'destinationMasked', v_masked,
    'message', CASE v_status
      WHEN 'queued' THEN 'Test queued to your own verified contact. Delivery is confirmed only by the provider.'
      WHEN 'blocked_provider_disabled' THEN 'Channel or provider is not enabled for this campaign. Nothing was sent.'
      ELSE 'No verified contact of this type on your account. Nothing was sent.' END);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_send_participant_notification_test(text, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_send_participant_notification_test(text, text, text, text) TO authenticated;

-- 6. Service-role (worker) functions -------------------------------------------------------------------

-- Re-checks consent, suppression and provider readiness AT SEND TIME and only then hands the worker the
-- plaintext destination and a freshly issued one-time activation path. Nothing sensitive is stored.
--
-- Activation links: every call issues an ADDITIONAL one-time token for the same grant. It never rotates or invalidates a
-- token that was already sent (retry, reminder, second channel). The grant keeps its expiry; a link is never valid longer
-- than the grant, and an expired grant is only re-opened when a participant is deliberately messaged again.
-- Provider idempotency: the key is bound to the outbox row AND its attempt number. A retry only happens after a
-- definite provider failure, so the new message body (new token) never collides with an earlier accepted request.
CREATE OR REPLACE FUNCTION public.voiceup_prepare_participant_delivery(p_outbox_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  o public.voiceup_field_collection_communication_outbox%rowtype;
  s public.voiceup_scan_supporters%rowtype;
  v_ws jsonb;
  v_campaign jsonb;
  v_cfg jsonb;
  v_dest text;
  v_hash text;
  v_reason text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_created integer;
  v_profile_consents jsonb;
  v_token text;
  v_path text;
  v_slug text;
  v_rendered jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;

  SELECT * INTO o FROM public.voiceup_field_collection_communication_outbox x WHERE x.id = p_outbox_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'not_found'); END IF;
  IF o.template_key NOT IN ('participant_services_invite', 'participant_services_reminder') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'unsupported_template');
  END IF;
  IF o.status <> 'queued' THEN RETURN jsonb_build_object('allowed', false, 'reason', 'not_queued', 'status', o.status); END IF;

  SELECT * INTO s FROM public.voiceup_scan_supporters x
  WHERE x.supporter_id = o.supporter_id AND x.workspace_id = o.workspace_id AND x.campaign_id = o.campaign_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'supporter_missing'); END IF;

  SELECT w.data INTO v_ws FROM public.voiceup_workspaces w WHERE w.id = o.workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = o.campaign_id LIMIT 1;
  v_cfg := coalesce(v_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);

  SELECT prof.profile -> 'consents' INTO v_profile_consents
  FROM public.voiceup_participant_profile_submissions prof
  WHERE prof.workspace_id = o.workspace_id AND prof.campaign_id = o.campaign_id AND prof.supporter_id = o.supporter_id;

  v_dest := CASE o.channel
    WHEN 'email' THEN public.voiceup_normalize_universal_identifier('email', s.normalized_email)
    ELSE public.voiceup_normalize_public_phone(coalesce(s.normalized_phone, s.raw_fields ->> 'phone')) END;
  v_hash := CASE WHEN v_dest IS NULL THEN NULL ELSE encode(digest(v_dest, 'sha256'), 'hex') END;

  v_reason := CASE
    WHEN v_dest IS NULL OR v_hash IS DISTINCT FROM o.destination_hash THEN 'destination_unavailable'
    WHEN NOT public.voiceup_pnc_channel_consent(s.supporter_payload, v_profile_consents, o.channel) THEN 'consent_unavailable'
    WHEN EXISTS (SELECT 1 FROM public.voiceup_participant_communication_suppressions z
                 WHERE z.workspace_id = o.workspace_id AND (z.campaign_id IS NULL OR z.campaign_id = o.campaign_id)
                   AND z.channel IN (o.channel, 'all') AND z.destination_hash = v_hash) THEN 'suppressed'
    WHEN NOT (coalesce((v_cfg ->> CASE o.channel WHEN 'sms' THEN 'smsEnabled' WHEN 'whatsapp' THEN 'whatsappEnabled' ELSE 'emailEnabled' END)::boolean, false)
              AND coalesce((v_cfg #>> array['providerReadiness', o.channel])::boolean, false)
              AND (o.channel <> 'whatsapp' OR coalesce((v_cfg ->> 'whatsappPolicyApproved')::boolean, false))) THEN 'provider_unavailable'
    ELSE NULL END;

  IF v_reason IS NOT NULL THEN
    UPDATE public.voiceup_field_collection_communication_outbox
    SET status = CASE WHEN v_reason IN ('suppressed', 'consent_unavailable') THEN 'suppressed'
                      WHEN v_reason = 'provider_unavailable' THEN 'blocked_provider_disabled'
                      ELSE 'blocked_invalid_destination' END,
        last_error_code = v_reason, updated_at = v_now
    WHERE id = o.id;
    RETURN jsonb_build_object('allowed', false, 'reason', v_reason);
  END IF;

  v_slug := nullif(btrim(v_campaign ->> 'slug'), '');
  v_token := 'vupac_' || encode(gen_random_bytes(32), 'hex');

  -- Create the grant if it does not exist yet; two channels preparing at once converge on one row.
  INSERT INTO public.voiceup_paper_supporter_activation_grants
    (workspace_id, campaign_id, supporter_id, approval_key, token_hash, requires_resigning, status, expires_at)
  VALUES (o.workspace_id, o.campaign_id, o.supporter_id, o.approval_key, encode(digest(v_token, 'sha256'), 'hex'),
          false, 'active', v_now + interval '30 days')
  ON CONFLICT (workspace_id, campaign_id, supporter_id) DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;  -- 1 when this call created the grant; its own token is then the grant token

  SELECT * INTO v_grant FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.workspace_id = o.workspace_id AND g.campaign_id = o.campaign_id AND g.supporter_id = o.supporter_id FOR UPDATE;

  IF v_grant.status IN ('claimed', 'revoked') THEN
    v_path := '/account';  -- already claimed or revoked: sign in normally, no token is issued
    v_token := NULL;
  ELSE
    IF v_grant.status = 'expired' OR v_grant.expires_at <= v_now THEN
      -- Deliberate re-contact of a participant whose link lapsed: open a fresh 30-day window. Earlier tokens stay bound to
      -- their own expiry in voiceup_participant_activation_link_tokens, so they remain expired.
      UPDATE public.voiceup_paper_supporter_activation_grants
      SET status = CASE WHEN status = 'existing_account_recognized' THEN status ELSE 'active' END,
          expires_at = v_now + interval '30 days'
      WHERE id = v_grant.id
      RETURNING * INTO v_grant;
    END IF;
    INSERT INTO public.voiceup_participant_activation_link_tokens (grant_id, outbox_id, token_hash, expires_at)
    VALUES (v_grant.id, o.id, encode(digest(v_token, 'sha256'), 'hex'), v_grant.expires_at);
    v_path := CASE WHEN v_slug IS NOT NULL THEN '/c/' || v_slug || '?confirm=' || v_token ELSE '/account?confirm=' || v_token END;
  END IF;

  v_rendered := public.voiceup_render_participant_services_message(o.channel, o.locale, o.template_key, v_campaign,
    coalesce(nullif(btrim(s.supporter_payload ->> 'name'), ''), 'Participant'), '{link}');

  UPDATE public.voiceup_field_collection_communication_outbox SET status = 'sending', updated_at = v_now WHERE id = o.id;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'allowed', true, 'outboxId', o.id::text, 'channel', o.channel, 'destination', v_dest, 'locale', o.locale,
    'linkPath', v_path, 'subject', v_rendered ->> 'subject', 'bodyTemplate', v_rendered ->> 'body',
    'idempotencyKey', 'participant-' || o.id::text || '-a' || o.attempt_count::text));
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_prepare_participant_delivery(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_prepare_participant_delivery(uuid) TO service_role;

-- Provider STOP / unsubscribe callbacks: suppress a destination everywhere in the workspace.
CREATE OR REPLACE FUNCTION public.voiceup_record_participant_opt_out_by_destination(
  p_workspace_id text,
  p_channel text,
  p_destination text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_dest text;
  v_hash text;
  v_cancelled integer;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  IF p_channel NOT IN ('sms', 'whatsapp', 'email', 'all') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_channel';
  END IF;
  v_dest := CASE WHEN p_channel = 'email' THEN public.voiceup_normalize_universal_identifier('email', p_destination)
                 ELSE public.voiceup_normalize_public_phone(p_destination) END;
  IF v_dest IS NULL THEN RETURN jsonb_build_object('recorded', false, 'code', 'invalid_destination'); END IF;
  v_hash := encode(digest(v_dest, 'sha256'), 'hex');

  INSERT INTO public.voiceup_participant_communication_suppressions (workspace_id, campaign_id, channel, destination_hash, reason)
  VALUES (p_workspace_id, NULL, p_channel, v_hash, 'participant_opt_out')
  ON CONFLICT DO NOTHING;

  UPDATE public.voiceup_field_collection_communication_outbox o
  SET status = 'suppressed', last_error_code = 'opt_out', updated_at = now()
  WHERE o.workspace_id = p_workspace_id AND o.destination_hash = v_hash
    AND o.status IN ('queued', 'blocked_provider_disabled', 'failed')
    AND (p_channel = 'all' OR o.channel = p_channel);
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  RETURN jsonb_build_object('recorded', true, 'cancelledQueued', v_cancelled);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_record_participant_opt_out_by_destination(text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_record_participant_opt_out_by_destination(text, text, text) TO service_role;

-- Test delivery worker hooks (service role only). Everything that could have changed since the test was queued is
-- re-checked here, immediately before sending: provider readiness, the caller's verified destination and suppression.
CREATE OR REPLACE FUNCTION public.voiceup_prepare_participant_test_delivery(p_test_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  t public.voiceup_participant_notification_tests%rowtype;
  v_dest text;
  v_norm text;
  v_hash text;
  v_ws jsonb;
  v_campaign jsonb;
  v_cfg jsonb;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  SELECT * INTO t FROM public.voiceup_participant_notification_tests x WHERE x.id = p_test_id FOR UPDATE;
  IF NOT FOUND OR t.status <> 'queued' THEN RETURN jsonb_build_object('allowed', false, 'reason', 'not_queued'); END IF;

  -- 1. provider readiness now
  SELECT w.data INTO v_ws FROM public.voiceup_workspaces w WHERE w.id = t.workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = t.campaign_id LIMIT 1;
  v_cfg := coalesce(v_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  IF NOT (coalesce((v_cfg ->> CASE t.channel WHEN 'sms' THEN 'smsEnabled' WHEN 'whatsapp' THEN 'whatsappEnabled' ELSE 'emailEnabled' END)::boolean, false)
          AND coalesce((v_cfg #>> array['providerReadiness', t.channel])::boolean, false)
          AND (t.channel <> 'whatsapp' OR coalesce((v_cfg ->> 'whatsappPolicyApproved')::boolean, false))) THEN
    UPDATE public.voiceup_participant_notification_tests SET status = 'blocked_provider_disabled', updated_at = now() WHERE id = t.id;
    RETURN jsonb_build_object('allowed', false, 'reason', 'provider_unavailable');
  END IF;

  -- 2. the requester's own currently verified, active contact
  SELECT ident.normalized_value INTO v_dest
  FROM public.voiceup_accounts acc
  JOIN public.voiceup_account_identifiers ident ON ident.account_id = acc.account_id
  WHERE acc.auth_user_id = t.created_by AND acc.status = 'active' AND ident.active = true AND ident.verified_at IS NOT NULL
    AND ident.identifier_kind = CASE WHEN t.channel = 'email' THEN 'email' ELSE 'phone' END
  ORDER BY ident.verified_at DESC LIMIT 1;

  v_norm := CASE WHEN v_dest IS NULL THEN NULL
                 WHEN t.channel = 'email' THEN public.voiceup_normalize_universal_identifier('email', v_dest)
                 ELSE public.voiceup_normalize_public_phone(v_dest) END;
  IF v_norm IS NULL THEN
    UPDATE public.voiceup_participant_notification_tests SET status = 'blocked_no_test_contact', updated_at = now() WHERE id = t.id;
    RETURN jsonb_build_object('allowed', false, 'reason', 'no_test_contact');
  END IF;

  -- 3. suppression (a person who opted out is not messaged, not even as a test)
  v_hash := encode(digest(v_norm, 'sha256'), 'hex');
  IF EXISTS (SELECT 1 FROM public.voiceup_participant_communication_suppressions z
             WHERE z.workspace_id = t.workspace_id AND (z.campaign_id IS NULL OR z.campaign_id = t.campaign_id)
               AND z.channel IN (t.channel, 'all') AND z.destination_hash = v_hash) THEN
    UPDATE public.voiceup_participant_notification_tests SET status = 'blocked_suppressed', updated_at = now() WHERE id = t.id;
    RETURN jsonb_build_object('allowed', false, 'reason', 'suppressed');
  END IF;

  UPDATE public.voiceup_participant_notification_tests SET status = 'sending', updated_at = now() WHERE id = t.id;
  RETURN jsonb_build_object('allowed', true, 'testId', t.id::text, 'channel', t.channel, 'destination', v_norm,
    'locale', t.locale, 'bodyPreview', t.rendered_preview);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_prepare_participant_test_delivery(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_prepare_participant_test_delivery(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.voiceup_record_participant_test_outcome(
  p_test_id uuid,
  p_status text,
  p_provider_message_id text DEFAULT NULL,
  p_error_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  IF p_status NOT IN ('sent', 'delivered', 'failed') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_status';
  END IF;
  UPDATE public.voiceup_participant_notification_tests
  SET status = p_status,
      provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
      last_error_code = CASE WHEN p_status = 'failed' THEN nullif(btrim(p_error_code), '') ELSE NULL END,
      updated_at = now()
  WHERE id = p_test_id;
  RETURN jsonb_build_object('updated', FOUND);
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_record_participant_test_outcome(uuid, text, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_record_participant_test_outcome(uuid, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
