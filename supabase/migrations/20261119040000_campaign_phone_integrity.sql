BEGIN;

-- Public and paper writers use the existing public-phone normalizer. Prefer
-- the originally supplied phone: older cached canonicalPhone values may have
-- lost a meaningful international '+' or leading zero. Never rewrite those
-- historical values as part of this migration.
CREATE OR REPLACE FUNCTION public.voiceup_signer_phone_key(p_signer jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN nullif(btrim(p_signer ->> 'phone'), '') IS NOT NULL
    THEN public.voiceup_normalize_public_phone(p_signer ->> 'phone')
    ELSE public.voiceup_normalize_public_phone(p_signer ->> 'canonicalPhone') END
$$;

-- This evidence is written only by the existing SECURITY DEFINER signing RPC
-- in the same transaction as the new signer. It is deliberately not stored in
-- the client-editable workspace JSON. A later submit must present the original
-- verified challenge token; phone entry alone is not creation proof.
CREATE TABLE public.voiceup_signing_creation_provenance (
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL,
  challenge_token_hash text NOT NULL CHECK (length(challenge_token_hash) = 64),
  completed_signing_hash text CHECK (completed_signing_hash IS NULL OR length(completed_signing_hash) = 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (workspace_id, campaign_id, supporter_id),
  CHECK ((completed_signing_hash IS NULL) = (completed_at IS NULL))
);
ALTER TABLE public.voiceup_signing_creation_provenance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.voiceup_signing_creation_provenance FROM public, anon, authenticated, service_role;

-- Allows the existing Edge Function to fail closed when migration and Edge
-- versions are skewed. The result is derived only from the protected table,
-- never from browser input or the editable workspace idempotency history.
CREATE OR REPLACE FUNCTION public.voiceup_signing_claim_is_proven(
  p_workspace_id text, p_campaign_id text, p_supporter_id text,
  p_signing_idempotency_key text, p_verification_token text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions, pg_temp AS $$
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;
  IF length(coalesce(p_verification_token, '')) < 24
    OR nullif(btrim(p_signing_idempotency_key), '') IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.voiceup_signing_creation_provenance proof
    WHERE proof.workspace_id = p_workspace_id AND proof.campaign_id = p_campaign_id
      AND proof.supporter_id = p_supporter_id
      AND proof.challenge_token_hash = encode(digest(p_verification_token, 'sha256'), 'hex')
      AND proof.completed_signing_hash = encode(digest(
        p_workspace_id || ':' || p_campaign_id || ':' || p_signing_idempotency_key, 'sha256'), 'hex')
  );
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_signing_claim_is_proven(text,text,text,text,text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_signing_claim_is_proven(text,text,text,text,text) TO service_role;
DO $search_path$
DECLARE v_schema text;
BEGIN
  SELECT n.nspname INTO v_schema FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pgcrypto';
  IF v_schema IS NULL THEN RAISE EXCEPTION 'pgcrypto is required for signing provenance'; END IF;
  EXECUTE format('ALTER FUNCTION public.voiceup_signing_claim_is_proven(text,text,text,text,text) SET search_path = public, %I, pg_temp', v_schema);
END;
$search_path$;

-- The public signing and paper approval functions already lock the workspace
-- row before changing signers. Check the final projected JSON on that same
-- serialized row, including writes through other workspace persistence paths.
-- Existing duplicates remain untouched, but no transaction may increase a
-- duplicate count. This must run after the field-collection projection trigger.
CREATE OR REPLACE FUNCTION public.voiceup_guard_new_campaign_phone_duplicates()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    WITH old_counts AS (
      SELECT value ->> 'campaignId' AS campaign_id,
             public.voiceup_signer_phone_key(value) AS phone, count(*) AS n
      FROM jsonb_array_elements(CASE WHEN TG_OP = 'UPDATE'
        AND jsonb_typeof(OLD.data -> 'signers') = 'array'
        THEN OLD.data -> 'signers' ELSE '[]'::jsonb END)
      WHERE nullif(value ->> 'campaignId', '') IS NOT NULL
      GROUP BY 1, 2
    ), new_counts AS (
      SELECT value ->> 'campaignId' AS campaign_id,
             public.voiceup_signer_phone_key(value) AS phone, count(*) AS n
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(NEW.data -> 'signers') = 'array'
        THEN NEW.data -> 'signers' ELSE '[]'::jsonb END)
      WHERE nullif(value ->> 'campaignId', '') IS NOT NULL
      GROUP BY 1, 2
    )
    SELECT 1 FROM new_counts n LEFT JOIN old_counts o
      ON n.campaign_id = o.campaign_id AND n.phone = o.phone
    WHERE n.phone IS NOT NULL AND n.n > 1 AND n.n > coalesce(o.n, 0)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_phone_duplicate';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS zz_voiceup_campaign_phone_integrity ON public.voiceup_workspaces;
CREATE TRIGGER zz_voiceup_campaign_phone_integrity
  BEFORE INSERT OR UPDATE OF data ON public.voiceup_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.voiceup_guard_new_campaign_phone_duplicates();

-- A privileged import must not bypass workspace serialization by writing an
-- authoritative paper row directly. Existing duplicate rows may be updated
-- without changing their campaign or phone, but may not be copied or moved.
CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_data jsonb;
  v_phone text := public.voiceup_signer_phone_key(NEW.raw_fields || jsonb_build_object(
    'canonicalPhone', NEW.normalized_phone));
  v_old_phone text;
BEGIN
  SELECT data INTO v_data FROM public.voiceup_workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  -- The workspace projection uses supporter_payload. Prevent a privileged
  -- import from validating one phone in raw_fields but projecting another.
  IF TG_OP = 'INSERT' OR NEW.supporter_payload IS DISTINCT FROM OLD.supporter_payload
    OR NEW.raw_fields IS DISTINCT FROM OLD.raw_fields
    OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id THEN
    IF NEW.supporter_payload ->> 'campaignId' IS DISTINCT FROM NEW.campaign_id
      OR NEW.supporter_payload ->> 'id' IS DISTINCT FROM NEW.supporter_id
      OR public.voiceup_signer_phone_key(NEW.supporter_payload) IS DISTINCT FROM v_phone THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_paper_signer_projection';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_old_phone := public.voiceup_signer_phone_key(OLD.raw_fields || jsonb_build_object(
      'canonicalPhone', OLD.normalized_phone));
    IF NEW.workspace_id = OLD.workspace_id AND NEW.campaign_id = OLD.campaign_id
      AND v_phone IS NOT DISTINCT FROM v_old_phone THEN RETURN NEW; END IF;
  END IF;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_phone';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.voiceup_scan_supporters existing
    WHERE existing.workspace_id = NEW.workspace_id AND existing.campaign_id = NEW.campaign_id
      AND existing.supporter_id <> NEW.supporter_id
      AND public.voiceup_signer_phone_key(existing.raw_fields || jsonb_build_object(
        'canonicalPhone', existing.normalized_phone)) = v_phone
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_data -> 'signers') = 'array'
      THEN v_data -> 'signers' ELSE '[]'::jsonb END) signer
    WHERE signer ->> 'campaignId' = NEW.campaign_id
      AND signer ->> 'id' IS DISTINCT FROM NEW.supporter_id
      AND public.voiceup_signer_phone_key(signer) = v_phone
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_phone_duplicate';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS voiceup_scan_campaign_phone_integrity ON public.voiceup_scan_supporters;
CREATE TRIGGER voiceup_scan_campaign_phone_integrity
  BEFORE INSERT OR UPDATE OF workspace_id, campaign_id, raw_fields, normalized_phone, supporter_payload
  ON public.voiceup_scan_supporters FOR EACH ROW
  EXECUTE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate();

-- Patch the installed reviewed RPC, rather than introducing a second signing
-- engine. Matching is guarded so an unexpected function version aborts the
-- entire transaction. A same-key idempotent replay still returns its original
-- result before duplicate rejection.
DO $patch$
DECLARE
  v_oid regprocedure := to_regprocedure('public.mutate_voiceup_public_participation(text,text,text,text,text,text,text,jsonb,jsonb)');
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  IF v_oid IS NULL THEN RAISE EXCEPTION 'Public participation RPC missing'; END IF;
  v_definition := pg_get_functiondef(v_oid);
  v_old := $old$coalesce(
        nullif(signer_item ->> 'canonicalPhone', ''),
        public.voiceup_normalize_public_phone(signer_item ->> 'phone')
      )$old$;
  v_new := $new$public.voiceup_signer_phone_key(signer_item)$new$;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Public participation phone matching definition changed';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);
  v_old := $old$      return v_existing_idempotency -> 'result';$old$;
  v_new := $new$      if p_action = 'submit_support' and (
        v_signer is null
        or v_signer ->> 'id' is distinct from v_existing_idempotency #>> '{result,signer,id}'
        or v_signer ->> 'id' is distinct from v_existing_idempotency ->> 'supporterId'
        or not (
          coalesce(v_signer ->> 'supportSubmittedAt', '') <> ''
          or (v_signer ->> 'source' = 'online' and v_signer ->> 'status' = 'verified'
            and coalesce(v_signer ->> 'signedAt', '') <> '')
        )
        or not exists (
          select 1 from public.voiceup_signing_creation_provenance proof
          where proof.workspace_id = p_workspace_id
            and proof.campaign_id = p_campaign_id
            and proof.supporter_id = v_signer ->> 'id'
            and proof.challenge_token_hash = encode(digest(p_verification_token, 'sha256'), 'hex')
            and proof.completed_signing_hash = encode(digest(
              p_workspace_id || ':' || p_campaign_id || ':' || p_idempotency_key, 'sha256'), 'hex')
        )
      ) then
        raise exception using errcode = '23505', message = 'voiceup:idempotency_conflict';
      end if;
      return v_existing_idempotency -> 'result';$new$;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Public participation replay location changed';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);
  v_old := $old$    if p_action = 'resume_verified_supporter' and v_signer is null then$old$;
  v_new := $new$    if p_action = 'submit_support' and v_signer is not null
      and (v_support_already_complete or v_signer ->> 'source' = 'scan' or not exists (
        select 1 from public.voiceup_signing_creation_provenance proof
        where proof.workspace_id = p_workspace_id
          and proof.campaign_id = p_campaign_id
          and proof.supporter_id = v_supporter_id
          and proof.challenge_token_hash = encode(digest(p_verification_token, 'sha256'), 'hex')
          and proof.completed_signing_hash is null
      )) then
      raise exception using errcode = '23505', message = 'voiceup:campaign_phone_duplicate';
    end if;

    if p_action = 'resume_verified_supporter' and v_signer is null then$new$;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Public participation duplicate-check location changed';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);
  v_old := $old$    update public.voiceup_public_campaign_index
    set metrics = v_metrics,$old$;
  v_new := $new$    if v_original_signer is null and v_signer is not null then
      insert into public.voiceup_signing_creation_provenance (
        workspace_id, campaign_id, supporter_id, challenge_token_hash
      ) values (
        p_workspace_id, p_campaign_id, v_supporter_id,
        encode(digest(p_verification_token, 'sha256'), 'hex')
      );
    end if;
    if p_action = 'submit_support' then
      update public.voiceup_signing_creation_provenance
      set completed_signing_hash = encode(digest(
            p_workspace_id || ':' || p_campaign_id || ':' || p_idempotency_key, 'sha256'), 'hex'),
          completed_at = v_now
      where workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and supporter_id = v_supporter_id
        and challenge_token_hash = encode(digest(p_verification_token, 'sha256'), 'hex')
        and completed_signing_hash is null;
    end if;

    update public.voiceup_public_campaign_index
    set metrics = v_metrics,$new$;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Public participation atomic persistence location changed';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$patch$;

-- A signing result alone is insufficient: the issuer must find a protected
-- completion attestation for this precise supporter and idempotent attempt.
DO $patch$
DECLARE
  v_oid regprocedure := to_regprocedure('public.voiceup_issue_supporter_account_claim_grant(text,text,text,text)');
  v_definition text;
  v_old text := $old$  v_token := 'vusc_' || encode(gen_random_bytes(32), 'hex');$old$;
  v_new text := $new$  if not exists (
    select 1 from public.voiceup_signing_creation_provenance proof
    where proof.workspace_id = p_workspace_id and proof.campaign_id = p_campaign_id
      and proof.supporter_id = p_supporter_id
      and proof.completed_signing_hash = v_signing_proof_hash
  ) then
    raise exception using errcode = '42501', message = 'voiceup:claim_creation_proof_required';
  end if;
  v_token := 'vusc_' || encode(gen_random_bytes(32), 'hex');$new$;
BEGIN
  IF v_oid IS NULL THEN RAISE EXCEPTION 'Claim grant issuer missing'; END IF;
  v_definition := pg_get_functiondef(v_oid);
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Claim grant issuer definition changed';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$patch$;

-- Old unused fresh_signing tokens also lack proof. Reject their use while
-- leaving all already-existing account ownership mappings unchanged.
CREATE OR REPLACE FUNCTION public.voiceup_guard_supporter_account_claim()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.voiceup_supporter_account_claim_grants grant_row
    JOIN public.voiceup_signing_creation_provenance proof
      ON proof.workspace_id = grant_row.workspace_id
      AND proof.campaign_id = grant_row.campaign_id
      AND proof.supporter_id = grant_row.supporter_id
      AND proof.completed_signing_hash = grant_row.signing_proof_hash
    WHERE grant_row.id = NEW.claim_grant_id
      AND grant_row.claim_kind = 'fresh_signing'
      AND grant_row.workspace_id = NEW.workspace_id
      AND grant_row.campaign_id = NEW.campaign_id
      AND grant_row.supporter_id = NEW.supporter_id
    FOR SHARE OF grant_row
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:claim_grant_invalid';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.voiceup_guard_supporter_account_claim() FROM public, anon, authenticated;

-- Complete the preceding paper-writer normalization patch with the same
-- raw-first historical fallback and reject new unkeyed paper signatures via
-- its normal audited validation result (the table trigger is defense in depth).
DO $patch$
DECLARE
  v_oid regprocedure := to_regprocedure('public.approve_voiceup_scan_review_item(text,text,text,integer,text,text,text,text,jsonb,jsonb,jsonb)');
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  IF v_oid IS NULL THEN RAISE EXCEPTION 'Paper approval RPC missing'; END IF;
  v_definition := pg_get_functiondef(v_oid);
  v_old := $old$public.voiceup_normalize_public_phone(signer ->> 'phone') = v_normalized_phone$old$;
  v_new := $new$public.voiceup_signer_phone_key(signer) = v_normalized_phone$new$;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Paper approval phone matching definition changed';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);
  v_old := $old$  elsif coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then$old$;
  v_new := $new$  elsif v_normalized_phone is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter a valid supporter phone number before approval.';
  elsif coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then$new$;
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Paper approval validation definition changed';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$patch$;

-- The older screen fence renames the implementation. Patch that function when
-- present, or the original function if that optional fence was not installed.
DO $patch$
DECLARE
  v_oid regprocedure := coalesce(
    to_regprocedure('public.voiceup_p0_screen_mutation_legacy(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)'),
    to_regprocedure('public.mutate_voiceup_public_participation_screen_safe(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)')
  );
  v_definition text;
  v_old text := $old$coalesce(
      nullif(signer ->> 'canonicalPhone', ''),
      public.voiceup_normalize_public_phone(signer ->> 'phone')
    )$old$;
BEGIN
  IF v_oid IS NULL THEN RAISE EXCEPTION 'Screen signing RPC missing'; END IF;
  v_definition := pg_get_functiondef(v_oid);
  IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
    RAISE EXCEPTION 'Screen signing phone matching definition changed';
  END IF;
  EXECUTE replace(v_definition, v_old, 'public.voiceup_signer_phone_key(signer)');
END;
$patch$;

-- The earlier prepared neutral-receipt fence is superseded by the approved
-- truthful duplicate response. Restore post-signing operations through the
-- existing screen implementation, which binds a screen token only after a
-- new signer is committed and rejects access to an unbound existing signer.
-- Its verification-context helper returns authorization metadata only.
DO $restore$
DECLARE
  v_oid regprocedure := to_regprocedure('public.voiceup_p0_verification_context_legacy(text,text,text,text,text)');
  v_definition text;
  v_old text := $old$coalesce(
            nullif(signer ->> 'canonicalPhone', ''),
            public.voiceup_normalize_public_phone(signer ->> 'phone')
          )$old$;
BEGIN
  IF v_oid IS NOT NULL THEN
    v_definition := pg_get_functiondef(v_oid);
    IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
      RAISE EXCEPTION 'Screen verification context phone matching definition changed';
    END IF;
    EXECUTE replace(v_definition, v_old, 'public.voiceup_signer_phone_key(signer)');
    EXECUTE $function$
      CREATE OR REPLACE FUNCTION public.voiceup_public_verification_context(
        p_workspace_id text, p_campaign_id text, p_campaign_slug text,
        p_phone text, p_verification_token text
      ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $body$
      BEGIN
        IF coalesce(auth.role(), '') <> 'service_role' THEN
          RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
        END IF;
        RETURN public.voiceup_p0_verification_context_legacy(
          p_workspace_id, p_campaign_id, p_campaign_slug, p_phone, p_verification_token);
      END;
      $body$
    $function$;
    EXECUTE $function$
      CREATE OR REPLACE FUNCTION public.mutate_voiceup_public_participation_screen_safe(
        p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_action text,
        p_phone text, p_verification_token text, p_idempotency_key text,
        p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean,
        p_location_reference jsonb, p_has_requested_location_reference boolean,
        p_requested_location_reference jsonb
      ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $body$
      BEGIN
        IF coalesce(auth.role(), '') <> 'service_role' THEN
          RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
        END IF;
        RETURN public.voiceup_p0_screen_mutation_legacy(
          p_workspace_id, p_campaign_id, p_campaign_slug, p_action, p_phone,
          p_verification_token, p_idempotency_key, p_payload, p_server_metadata,
          p_has_location_reference, p_location_reference, p_has_requested_location_reference,
          p_requested_location_reference);
      END;
      $body$
    $function$;
  END IF;
END;
$restore$;

NOTIFY pgrst, 'reload schema';
COMMIT;
