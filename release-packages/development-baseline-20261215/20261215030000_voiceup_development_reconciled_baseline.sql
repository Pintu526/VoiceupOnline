-- VoiceUp Development baseline reconciliation. One forward ledger entry.
-- Apply only to ravweavcfrpiykfgtmbf through the approved artifact bundle.
do $voiceup_baseline$
begin
  if (select array_agg(version::text order by version) from supabase_migrations.schema_migrations)
       is distinct from array['20261129040000','20261130010000','20261130020000','20261130030000','20261130040000','20261130050000','20261130060000','20261201010000','20261202010000','20261202030000']::text[] then
    raise exception 'Development history differs from rehearsed baseline';
  end if;
  if to_regclass('public.voiceup_accounts') is not null
     or to_regclass('public.voiceup_role_assignments') is not null
     or to_regclass('public.voiceup_campaign_plan_work') is not null
     or to_regclass('location.dataset_releases') is null then
    raise exception 'Development relation baseline differs';
  end if;
  if to_regprocedure('public.voiceup_cp2_jurisdiction_covers(jsonb,jsonb)') is not null
     or to_regprocedure('public.voiceup_governance_runtime_policy(text)') is not null then
    raise exception 'Development authorization baseline differs';
  end if;
  if not exists(select 1 from pg_extension e join pg_namespace n on n.oid=e.extnamespace
        where e.extname='pgcrypto' and n.nspname='extensions') then
    raise exception 'Required pgcrypto extension schema differs';
  end if;
end
$voiceup_baseline$;

-- BEGIN REVIEWED SOURCE 20261119022000_paper_phone_normalization.sql 240e1fb1b59a44ea24e51f9afde4eb97a82e85d36307aaeae85848d7ae57e075

-- Keep the Coordinator's Indian-mobile normalizer unchanged. Field Collection
-- and public signing instead use the same public phone identity contract.
-- Replace only the reviewed statements in the existing approval RPC so its
-- authorization, workspace lock, consent and audit behavior remain intact.
-- Abort rather than silently patch a different version of that RPC.
DO $migration$
DECLARE
  v_oid regprocedure := to_regprocedure(
    'public.approve_voiceup_scan_review_item(text,text,text,integer,text,text,text,text,jsonb,jsonb,jsonb)'
  );
  v_definition text;
  v_old text;
  v_new text;
  v_pair integer;
  v_old_statements text[] := ARRAY[
    'v_normalized_phone := public.voiceup_normalize_indian_phone(p_supporter_fields ->> ''phone'');',
    'supporter.normalized_phone = v_normalized_phone',
    'public.voiceup_normalize_indian_phone(signer ->> ''phone'') = v_normalized_phone'
  ];
  v_new_statements text[] := ARRAY[
    'v_normalized_phone := public.voiceup_normalize_public_phone(p_supporter_fields ->> ''phone'');',
    'public.voiceup_normalize_public_phone(coalesce(nullif(btrim(supporter.raw_fields ->> ''phone''), ''''), supporter.normalized_phone)) = v_normalized_phone',
    'public.voiceup_normalize_public_phone(signer ->> ''phone'') = v_normalized_phone'
  ];
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Paper approval RPC is missing; phone normalization migration aborted';
  END IF;
  IF to_regprocedure('public.voiceup_normalize_public_phone(text)') IS NULL THEN
    RAISE EXCEPTION 'Public phone normalizer is missing; phone normalization migration aborted';
  END IF;

  v_definition := pg_get_functiondef(v_oid);
  FOR v_pair IN 1..array_length(v_old_statements, 1) LOOP
    v_old := v_old_statements[v_pair];
    v_new := v_new_statements[v_pair];
    IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
      RAISE EXCEPTION 'Paper approval RPC has an unexpected definition at phone normalization step %', v_pair;
    END IF;
    v_definition := replace(v_definition, v_old, v_new);
  END LOOP;

  EXECUTE v_definition;
END;
$migration$;

-- BEGIN REVIEWED SOURCE draft-screen-definition-line-endings.sql 2f0de49a487e26f566ecede6d80c0f4c13e52db8ce2d452c49396a0e27811300
-- Isolated rehearsal candidate. This file is not in the application migration directory.
-- The exact before fingerprint was read from Development without writing to it.
do $guard$
declare
  target regprocedure := to_regprocedure('public.mutate_voiceup_public_participation_screen_safe(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)');
  original text;
  normalized text;
begin
  if target is null then raise exception 'Expected screen signing signature absent'; end if;
  original := pg_get_functiondef(target);
  normalized := replace(original, chr(13), '');
  if md5(normalized) <> '023bc956ed85e1f85a0e58ea27d9bd45' then
    raise exception 'Screen signing routine has an unreviewed definition';
  end if;
  if original <> normalized then
    if md5(original) <> '1fd634ac29aeee56e19fde8bab5f8ce1' then
      raise exception 'Screen signing routine has an unexpected line-ending pattern';
    end if;
    execute normalized;
    if pg_get_functiondef(target) <> normalized then
      raise exception 'Routine definition was changed beyond line endings';
    end if;
  end if;
end;
$guard$;

-- BEGIN REVIEWED SOURCE 20261119040000_campaign_phone_integrity.sql f55c808eceeb3cbfcbfaf0d29b02f19d2144f3fc3f8c6eaa28f941f86bfd5107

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

-- BEGIN REVIEWED SOURCE 20261206010000_universal_identity_package_a.sql ae3d86b4edca91063fa5a3915c9d56b5fcbe52eb6f3458c7140c93775ab2b722
-- VoiceUp Business OS Universal Identity Framework -- Package A.
-- Additive only. This migration is prepared locally and is not applied by this change.

create extension if not exists pgcrypto;

create table if not exists public.voiceup_accounts (
  account_id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  referrer_account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  referrer_association_permanent boolean not null default false,
  referrer_approval_status text not null default 'not_required'
    check (referrer_approval_status in ('not_required', 'pending', 'approved', 'rejected')),
  profile_completion_status text not null default 'incomplete'
    check (profile_completion_status in ('incomplete', 'complete')),
  promotion_eligible boolean not null default false,
  gaupoints_eligible boolean not null default false,
  certificate_download_eligible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voiceup_accounts_future_eligibility_guard check (
    (referrer_approval_status in ('not_required', 'approved') and profile_completion_status = 'complete')
    or (not promotion_eligible and not gaupoints_eligible and not certificate_download_eligible)
  ),
  constraint voiceup_accounts_referrer_shape check (
    (referrer_account_id is null and not referrer_association_permanent)
    or (referrer_account_id is not null and referrer_association_permanent)
  )
);

create table if not exists public.voiceup_account_identifiers (
  identifier_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  identifier_kind text not null check (identifier_kind in ('email', 'phone', 'chosen_user_id')),
  normalized_value text not null,
  verified_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (identifier_kind, normalized_value),
  unique (account_id, identifier_kind, normalized_value),
  constraint voiceup_account_identifiers_not_blank check (
    normalized_value = btrim(normalized_value) and normalized_value <> ''
  )
);

create index if not exists voiceup_account_identifiers_account_idx
  on public.voiceup_account_identifiers(account_id, active, identifier_kind);

create table if not exists public.voiceup_account_enrollment_contexts (
  context_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  campaign_slug text not null,
  supporter_id text not null,
  status text not null default 'activation_pending'
    check (status in ('activation_pending', 'activated', 'conflict', 'expired')),
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  unique (account_id, workspace_id, campaign_id, supporter_id)
);

create table if not exists public.voiceup_account_supporter_links (
  link_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  supporter_id text not null,
  historical_campaign_slug text not null,
  linked_at timestamptz not null default now(),
  linked_by_auth_user_id uuid not null references auth.users(id) on delete restrict,
  unique (workspace_id, campaign_id, supporter_id),
  unique (account_id, workspace_id, campaign_id)
);

comment on table public.voiceup_accounts is
  'Permanent Business OS account identity. auth.users remains the only password authority.';
comment on table public.voiceup_account_identifiers is
  'Server-normalized login identifiers. Chosen IDs are a Package B extension point only.';
comment on table public.voiceup_account_supporter_links is
  'Additive account-to-historical-participation links; signer and referral keys are never rewritten.';

create or replace function public.voiceup_normalize_universal_identifier(
  p_kind text, p_value text
) returns text
language plpgsql immutable set search_path = pg_catalog, public
as $function$
declare v_value text := btrim(coalesce(p_value, '')); v_digits text;
begin
  if p_kind = 'email' then
    v_value := lower(v_value);
    if length(v_value) > 254 or v_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then return null; end if;
    return v_value;
  elsif p_kind = 'phone' then
    v_digits := regexp_replace(v_value, '[^0-9]', '', 'g');
    if length(v_digits) < 8 or length(v_digits) > 15 then return null; end if;
    return '+' || v_digits;
  elsif p_kind = 'chosen_user_id' then
    v_value := lower(v_value);
    if v_value !~ '^[a-z][a-z0-9._-]{3,31}$' then return null; end if;
    return v_value;
  end if;
  return null;
end;
$function$;

create or replace function public.voiceup_sync_auth_user_account()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_account_id uuid; v_email text; v_phone text;
begin
  insert into public.voiceup_accounts(auth_user_id, updated_at)
  values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at
  returning account_id into v_account_id;

  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);

    update public.voiceup_account_identifiers
      set active = false,
          verified_at = null,
          updated_at = clock_timestamp()
      where account_id = v_account_id
        and active = true
        and (
          (identifier_kind = 'email'
            and normalized_value is distinct from v_email)
          or
          (identifier_kind = 'phone'
            and normalized_value is distinct from v_phone)
        );


  if v_email is not null then
    if exists (select 1 from public.voiceup_account_identifiers where identifier_kind = 'email' and normalized_value = v_email and account_id <> v_account_id) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
    insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at, active, updated_at)
    values (v_account_id, 'email', v_email, new.email_confirmed_at, true, clock_timestamp())
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;
    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  if v_phone is not null then
    if exists (select 1 from public.voiceup_account_identifiers where identifier_kind = 'phone' and normalized_value = v_phone and account_id <> v_account_id) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
    insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at, active, updated_at)
    values (v_account_id, 'phone', v_phone, new.phone_confirmed_at, true, clock_timestamp())
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;
    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists voiceup_sync_auth_user_account_trigger on auth.users;
create trigger voiceup_sync_auth_user_account_trigger
after insert or update of email, phone, email_confirmed_at, phone_confirmed_at on auth.users
for each row execute function public.voiceup_sync_auth_user_account();

-- Backfill existing auth principals explicitly; the trigger owns subsequent changes.
insert into public.voiceup_accounts(auth_user_id)
select id from auth.users on conflict (auth_user_id) do nothing;

insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at)
select account.account_id, 'email', public.voiceup_normalize_universal_identifier('email', users.email), users.email_confirmed_at
from auth.users users join public.voiceup_accounts account on account.auth_user_id = users.id
where public.voiceup_normalize_universal_identifier('email', users.email) is not null
on conflict (identifier_kind, normalized_value) do nothing;

insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at)
select account.account_id, 'phone', public.voiceup_normalize_universal_identifier('phone', users.phone), users.phone_confirmed_at
from auth.users users join public.voiceup_accounts account on account.auth_user_id = users.id
where public.voiceup_normalize_universal_identifier('phone', users.phone) is not null
on conflict (identifier_kind, normalized_value) do nothing;

create or replace function public.voiceup_preserve_permanent_referrer()
returns trigger language plpgsql set search_path = pg_catalog, public
as $function$
begin
  if old.referrer_account_id is not null and new.referrer_account_id is distinct from old.referrer_account_id then
    raise exception using errcode = '23514', message = 'voiceup:permanent_referrer_change_forbidden';
  end if;
  return new;
end;
$function$;

drop trigger if exists voiceup_preserve_permanent_referrer_trigger on public.voiceup_accounts;
create trigger voiceup_preserve_permanent_referrer_trigger
before update on public.voiceup_accounts for each row execute function public.voiceup_preserve_permanent_referrer();

create or replace function public.voiceup_bind_account_enrollment_context(
  p_auth_user_id uuid, p_campaign_id text, p_campaign_slug text, p_supporter_id text
) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_account_id uuid; v_workspace_id text; v_slug text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if nullif(btrim(coalesce(p_campaign_id, '')), '') is null or nullif(btrim(coalesce(p_supporter_id, '')), '') is null then return; end if;
  select account_id into v_account_id from public.voiceup_accounts where auth_user_id = p_auth_user_id;
  select workspace_id, normalized_slug into v_workspace_id, v_slug
  from public.voiceup_campaign_identity_registry
  where campaign_id = p_campaign_id and normalized_slug = lower(btrim(coalesce(p_campaign_slug, '')));
  if v_account_id is null or v_workspace_id is null then return; end if;
  insert into public.voiceup_account_enrollment_contexts(
    account_id, workspace_id, campaign_id, campaign_slug, supporter_id
  ) values (v_account_id, v_workspace_id, p_campaign_id, v_slug, btrim(p_supporter_id))
  on conflict (account_id, workspace_id, campaign_id, supporter_id) do nothing;
end;
$function$;

create or replace function public.voiceup_activate_account_contexts()
returns integer
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_account public.voiceup_accounts%rowtype; v_context record; v_user auth.users%rowtype;
  v_count integer := 0;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'voiceup:authentication_required'; end if;
  select * into v_account from public.voiceup_accounts where auth_user_id = auth.uid();
  select * into v_user from auth.users where id = auth.uid();
  if v_account.account_id is null or v_account.status is distinct from 'active' or (v_user.email_confirmed_at is null and v_user.phone_confirmed_at is null) then
    raise exception using errcode = '42501', message = 'voiceup:verified_identifier_required';
  end if;
  for v_context in select * from public.voiceup_account_enrollment_contexts
    where account_id = v_account.account_id and status = 'activation_pending' for update
  loop
    -- Universal identity extends the canonical ownership mapping.
    -- A matching email or phone alone never establishes ownership.
    if not exists (
      select 1
      from public.voiceup_supporter_accounts ownership
      where ownership.auth_user_id = auth.uid()
        and ownership.workspace_id = v_context.workspace_id
        and ownership.campaign_id = v_context.campaign_id
        and ownership.supporter_id = v_context.supporter_id
    ) then
      continue;
    end if;
    insert into public.voiceup_account_supporter_links(
      account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id
    ) values (
      v_account.account_id, v_context.workspace_id, v_context.campaign_id,
      v_context.supporter_id, v_context.campaign_slug, auth.uid()
    ) on conflict do nothing;
    -- Confirm the exact ownership link exists before activation.
    -- Never treat an unrelated uniqueness conflict as success.
    if not exists (
      select 1
      from public.voiceup_account_supporter_links link
      where link.account_id = v_account.account_id
        and link.workspace_id = v_context.workspace_id
        and link.campaign_id = v_context.campaign_id
        and link.supporter_id = v_context.supporter_id
    ) then
      update public.voiceup_account_enrollment_contexts
        set status = 'conflict'
        where context_id = v_context.context_id;
      continue;
    end if;

    update public.voiceup_account_enrollment_contexts
      set status = 'activated', activated_at = clock_timestamp() where context_id = v_context.context_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

-- Direct participation uses the existing screen-safe transaction internally,
-- then atomically expires the private token and records truthful non-ownership evidence.
create or replace function public.mutate_voiceup_public_participation_direct(
  p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_phone text,
  p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb,
  p_has_location_reference boolean, p_location_reference jsonb,
  p_has_requested_location_reference boolean, p_requested_location_reference jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $function$
declare v_phone text; v_campaign jsonb; v_token text; v_token_hash text; v_challenge_id uuid;
  v_result jsonb; v_supporter_id text; v_data jsonb; v_signers jsonb; v_audit jsonb; v_now timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception using errcode = '42501', message = 'voiceup:service_role_required'; end if;
  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_idempotency_key, '')) < 16 then
    raise exception using errcode = '22023', message = 'voiceup:invalid_idempotency_key';
  end if;
  select campaign into v_campaign
  from public.voiceup_workspaces workspace,
    lateral jsonb_array_elements(coalesce(workspace.data -> 'campaigns', '[]'::jsonb)) campaign
  where workspace.id = p_workspace_id and campaign ->> 'id' = p_campaign_id
    and lower(campaign ->> 'slug') = lower(p_campaign_slug) and campaign ->> 'status' = 'Published'
  for update of workspace;
  if v_campaign is null then raise exception using errcode = '22023', message = 'voiceup:campaign_unavailable'; end if;
  if coalesce((v_campaign ->> 'screenOtpEnabled')::boolean, true)
     or coalesce((v_campaign ->> 'smsOtpEnabled')::boolean, false) then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  v_token := 'direct_' || encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
  insert into public.voiceup_otp_challenges(
    workspace_id, phone_hash, code_hash, purpose, metadata, expires_at, verified_at
  ) values (
    p_workspace_id, encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex'),
    encode(digest('direct:' || p_idempotency_key, 'sha256'), 'hex'), 'public-signing',
    jsonb_build_object('slug', p_campaign_slug, 'campaignId', p_campaign_id,
      'verificationMethod', 'screen_otp', 'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false, 'verificationTokenHash', v_token_hash,
      'directParticipation', true),
    v_now + interval '5 minutes', v_now
  ) returning id into v_challenge_id;

  v_result := public.mutate_voiceup_public_participation_screen_safe(
    p_workspace_id, p_campaign_id, p_campaign_slug, 'submit_support', v_phone,
    v_token, p_idempotency_key, p_payload,
    coalesce(p_server_metadata, '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );
  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    update public.voiceup_otp_challenges set expires_at = v_now,
      metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
      where id = v_challenge_id;
    return v_result;
  end if;
  v_supporter_id := nullif(v_result #>> '{signer,id}', '');
  if v_supporter_id is null then raise exception using errcode = '40001', message = 'voiceup:direct_participation_incomplete'; end if;

  -- Require protected creation provenance for this exact signing attempt.
  -- The internal direct-participation token never leaves the database.
  if public.voiceup_signing_claim_is_proven(
    p_workspace_id,
    p_campaign_id,
    v_supporter_id,
    p_idempotency_key,
    v_token
  ) is distinct from true then
    raise exception using errcode = '42501',
      message = 'voiceup:claim_creation_proof_required';
  end if;


  select data into v_data from public.voiceup_workspaces where id = p_workspace_id for update;
  select coalesce(jsonb_agg(case when signer ->> 'id' = v_supporter_id then signer || jsonb_build_object(
    'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false
  ) else signer end), '[]'::jsonb) into v_signers
  from jsonb_array_elements(coalesce(v_data -> 'signers', '[]'::jsonb)) signer;
  select coalesce(jsonb_agg(case when audit ->> 'idempotencyKey' = p_idempotency_key then
    jsonb_set(audit, '{metadata}', coalesce(audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false), true)
    else audit end), '[]'::jsonb) into v_audit
  from jsonb_array_elements(coalesce(v_data -> 'auditLogs', '[]'::jsonb)) audit;
  update public.voiceup_workspaces set data = v_data || jsonb_build_object('signers', v_signers, 'auditLogs', v_audit), updated_at = v_now
    where id = p_workspace_id;
  update public.voiceup_otp_challenges set expires_at = v_now,
    metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
    where id = v_challenge_id;
  return v_result || jsonb_build_object(
    'signer', coalesce(v_result -> 'signer', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    'profile', coalesce(v_result -> 'profile', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false)
  );
end;
$function$;

alter table public.voiceup_accounts enable row level security;
alter table public.voiceup_account_identifiers enable row level security;
alter table public.voiceup_account_enrollment_contexts enable row level security;
alter table public.voiceup_account_supporter_links enable row level security;
revoke all on public.voiceup_accounts, public.voiceup_account_identifiers,
  public.voiceup_account_enrollment_contexts, public.voiceup_account_supporter_links
  from public, anon, authenticated;
grant select on public.voiceup_accounts, public.voiceup_account_identifiers,
  public.voiceup_account_supporter_links to authenticated;
create policy voiceup_accounts_owner_read on public.voiceup_accounts for select to authenticated
  using (auth_user_id = auth.uid());
create policy voiceup_account_identifiers_owner_read on public.voiceup_account_identifiers for select to authenticated
  using (exists (select 1 from public.voiceup_accounts account where account.account_id = voiceup_account_identifiers.account_id and account.auth_user_id = auth.uid()));
create policy voiceup_account_links_owner_read on public.voiceup_account_supporter_links for select to authenticated
  using (exists (select 1 from public.voiceup_accounts account where account.account_id = voiceup_account_supporter_links.account_id and account.auth_user_id = auth.uid()));

revoke all on function public.voiceup_bind_account_enrollment_context(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.voiceup_bind_account_enrollment_context(uuid,text,text,text) to service_role;
revoke all on function public.voiceup_activate_account_contexts() from public, anon;
grant execute on function public.voiceup_activate_account_contexts() to authenticated;
revoke all on function public.mutate_voiceup_public_participation_direct(text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.mutate_voiceup_public_participation_direct(text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) to service_role;

do $direct_search_path$
declare v_schema text;
begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto';
  if v_schema is null then raise exception 'Universal identity Package A requires pgcrypto'; end if;
  execute format('alter function public.mutate_voiceup_public_participation_direct(text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) set search_path = public, %I, pg_temp', v_schema);
end;
$direct_search_path$;

-- Atomic, single-winner password enrollment reservation.
-- No password or OTP is stored in the Business OS account table.

alter table public.voiceup_accounts
  add column if not exists password_finalization_reserved_at timestamptz;

create or replace function public.voiceup_reserve_password_finalization(
  p_auth_user_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'voiceup:service_role_required';
  end if;

  update public.voiceup_accounts account
  set password_finalization_reserved_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where account.auth_user_id = p_auth_user_id
    and account.status = 'active'
    and account.password_finalization_reserved_at is null
    and exists (
      select 1
      from auth.users u
      where u.id = p_auth_user_id
        and u.raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb
        and (
          u.email_confirmed_at is not null
          or u.phone_confirmed_at is not null
        )
    );

  return found;
end;
$function$;

revoke all on function
  public.voiceup_reserve_password_finalization(uuid)
  from public, anon, authenticated;

grant execute on function
  public.voiceup_reserve_password_finalization(uuid)
  to service_role;

notify pgrst, 'reload schema';

-- Backfill must not choose a new owner when two Auth principals normalize to one key.
do $voiceup_identifier_conflicts$
begin
  if exists(
    select id_kind, identity_value
    from auth.users u
    cross join lateral (values
      ('email',public.voiceup_normalize_universal_identifier('email',u.email)),
      ('phone',public.voiceup_normalize_universal_identifier('phone',u.phone))
    ) v(id_kind,identity_value)
    where identity_value is not null group by id_kind,identity_value having count(*)>1
  ) then raise exception 'Development account backfill has ambiguous existing login identifiers';
  end if;
end
$voiceup_identifier_conflicts$;

-- BEGIN REVIEWED SOURCE 20261206020000_universal_identity_ownership_a1.sql 8793a0d7f8f716d6352b51d4f87df77111662c09b04bc80dd0195e2ed6f0d5f7
-- A1: extend existing fresh-signing grants, never historical claims.
ALTER TABLE public.voiceup_supporter_account_claim_grants
  ALTER COLUMN email_hash DROP NOT NULL,
  ADD COLUMN phone_hash text CHECK (phone_hash IS NULL OR length(phone_hash) = 64),
  ADD CONSTRAINT voiceup_claim_identifier_present CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL);
CREATE OR REPLACE FUNCTION public.voiceup_issue_supporter_account_claim_grant(p_workspace_id text, p_campaign_id text, p_supporter_id text, p_signing_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_enabled_at timestamptz;
  v_workspace_data jsonb;
  v_signer jsonb;
  v_signer_count bigint;
  v_history jsonb;
  v_signing_completed_at timestamptz;
  v_normalized_email text;
  v_email_hash text;
  v_phone_hash text;
  v_phone text;
  v_signing_proof_hash text;
  v_token text;
  v_token_hash text;
  v_grant public.voiceup_supporter_account_claim_grants%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  if nullif(btrim(p_workspace_id), '') is null
    or nullif(btrim(p_campaign_id), '') is null
    or nullif(btrim(p_supporter_id), '') is null
    or nullif(btrim(p_signing_idempotency_key), '') is null
  then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  select contract.enabled_at
    into v_enabled_at
  from public.voiceup_supporter_claim_contract contract
  where contract.singleton = true;

  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  select count(*), (jsonb_agg(signer) -> 0)
    into v_signer_count, v_signer
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
  where signer ->> 'campaignId' = p_campaign_id
    and signer ->> 'id' = p_supporter_id;

  if v_signer_count <> 1
    or not (
      coalesce(v_signer ->> 'supportSubmittedAt', '') <> ''
      or (
        v_signer ->> 'source' = 'online'
        and v_signer ->> 'status' = 'verified'
        and coalesce(v_signer ->> 'signedAt', '') <> ''
      )
    )
  then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  select history
    into v_history
  from jsonb_array_elements(
    coalesce(v_workspace_data -> 'publicParticipationIdempotency', '[]'::jsonb)
  ) history
  where history ->> 'key' = p_signing_idempotency_key
    and history ->> 'campaignId' = p_campaign_id
    and history ->> 'action' = 'submit_support'
    and history #>> '{result,signer,id}' = p_supporter_id
  limit 1;

  if v_history is null then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  begin
    v_signing_completed_at := (v_history ->> 'createdAt')::timestamptz;
  exception when others then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end;

  if v_enabled_at is null or v_signing_completed_at < v_enabled_at then
    raise exception using errcode = '42501', message = 'voiceup:legacy_supporter_unclaimable';
  end if;

  v_normalized_email := lower(btrim(coalesce(v_signer ->> 'email', '')));
  if length(v_normalized_email) <= 254 and v_normalized_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    v_email_hash := encode(digest(v_normalized_email, 'sha256'), 'hex');
  end if;
  v_phone := public.voiceup_normalize_public_phone(coalesce(v_signer ->> 'canonicalPhone', v_signer ->> 'phone'));
  if v_phone is not null then
    v_phone_hash := encode(digest(v_phone, 'sha256'), 'hex');
  end if;
  if v_email_hash is null and v_phone_hash is null then
    return jsonb_build_object('issued', false, 'code', 'identifier_unavailable');
  end if;

  if exists (
    select 1
    from public.voiceup_supporter_accounts account
    where account.workspace_id = p_workspace_id
      and account.campaign_id = p_campaign_id
      and account.supporter_id = p_supporter_id
  ) then
    return jsonb_build_object('issued', false, 'code', 'supporter_already_claimed');
  end if;

  v_signing_proof_hash := encode(digest(
    p_workspace_id || ':' || p_campaign_id || ':' || p_signing_idempotency_key,
    'sha256'
  ), 'hex');
  if not exists (
    select 1 from public.voiceup_signing_creation_provenance proof
    where proof.workspace_id = p_workspace_id and proof.campaign_id = p_campaign_id
      and proof.supporter_id = p_supporter_id
      and proof.completed_signing_hash = v_signing_proof_hash
  ) then
    raise exception using errcode = '42501', message = 'voiceup:claim_creation_proof_required';
  end if;
  v_token := 'vusc_' || encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');

  select grant_row.*
    into v_grant
  from public.voiceup_supporter_account_claim_grants grant_row
  where grant_row.workspace_id = p_workspace_id
    and grant_row.campaign_id = p_campaign_id
    and grant_row.supporter_id = p_supporter_id
  for update;

  if found then
    if v_grant.consumed_at is not null then
      return jsonb_build_object('issued', false, 'code', 'supporter_already_claimed');
    end if;

    update public.voiceup_supporter_account_claim_grants
    set signing_proof_hash = v_signing_proof_hash,
        token_hash = v_token_hash,
        email_hash = v_email_hash,
        phone_hash = v_phone_hash,
        signing_completed_at = v_signing_completed_at,
        issued_at = v_now,
        expires_at = v_now + interval '24 hours',
        consumed_at = null,
        consumed_by = null,
        revoked_at = null
    where id = v_grant.id;
  else
    insert into public.voiceup_supporter_account_claim_grants (
      workspace_id,
      campaign_id,
      supporter_id,
      signing_proof_hash,
      token_hash,
      email_hash,
      phone_hash,
      signing_completed_at,
      issued_at,
      expires_at
    ) values (
      p_workspace_id,
      p_campaign_id,
      p_supporter_id,
      v_signing_proof_hash,
      v_token_hash,
      v_email_hash,
      v_phone_hash,
      v_signing_completed_at,
      v_now,
      v_now + interval '24 hours'
    );
  end if;

  return jsonb_build_object(
    'issued', true,
    'token', v_token,
    'expiresAt', v_now + interval '24 hours'
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.voiceup_claim_supporter_account(p_claim_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_auth_email text;
  v_email_confirmed_at timestamptz;
  v_auth_phone text;
  v_phone_confirmed_at timestamptz;
  v_universal_id uuid;
  v_slug text;
  v_token_hash text;
  v_grant public.voiceup_supporter_account_claim_grants%rowtype;
  v_workspace_data jsonb;
  v_signer jsonb;
  v_signer_count bigint;
  v_signer_email_hash text;
  v_account_id uuid;
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;

  select lower(btrim(coalesce(users.email, ''))), users.email_confirmed_at,
    public.voiceup_normalize_public_phone(users.phone), users.phone_confirmed_at
    into v_auth_email, v_email_confirmed_at, v_auth_phone, v_phone_confirmed_at
  from auth.users users
  where users.id = v_actor_id
    and users.deleted_at is null;

  if not found or ((v_email_confirmed_at is null or v_auth_email = '') and (v_phone_confirmed_at is null or v_auth_phone is null)) then
    raise exception using errcode = '28000', message = 'voiceup:verified_identifier_required';
  end if;

  if coalesce(p_claim_token, '') !~ '^vusc_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  v_token_hash := encode(digest(p_claim_token, 'sha256'), 'hex');
  select grant_row.*
    into v_grant
  from public.voiceup_supporter_account_claim_grants grant_row
  where grant_row.token_hash = v_token_hash;
  if not found then raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid'; end if;
  perform 1 from public.voiceup_workspaces where id = v_grant.workspace_id for update;
  select grant_row.* into v_grant from public.voiceup_supporter_account_claim_grants grant_row
  where grant_row.token_hash = v_token_hash for update;

  if not found
    or v_grant.consumed_at is not null
    or v_grant.revoked_at is not null
    or v_grant.expires_at <= v_now
    or v_grant.claim_kind <> 'fresh_signing'
    or not (coalesce(v_email_confirmed_at is not null and v_grant.email_hash = encode(digest(v_auth_email, 'sha256'), 'hex'), false)
      or coalesce(v_phone_confirmed_at is not null and v_grant.phone_hash = encode(digest(v_auth_phone, 'sha256'), 'hex'), false))
  then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = v_grant.workspace_id
  for update;

  if not found then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  select count(*), (jsonb_agg(signer) -> 0)
    into v_signer_count, v_signer
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
  where signer ->> 'campaignId' = v_grant.campaign_id
    and signer ->> 'id' = v_grant.supporter_id;

  if v_signer_count <> 1 then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  v_signer_email_hash := encode(digest(
    lower(btrim(coalesce(v_signer ->> 'email', ''))),
    'sha256'
  ), 'hex');

  if not (coalesce(v_email_confirmed_at is not null and v_signer_email_hash = v_grant.email_hash and v_grant.email_hash = encode(digest(v_auth_email, 'sha256'), 'hex'), false)
    or coalesce(v_phone_confirmed_at is not null and v_grant.phone_hash = encode(digest(v_auth_phone, 'sha256'), 'hex')
      and v_grant.phone_hash = encode(digest(public.voiceup_normalize_public_phone(coalesce(v_signer ->> 'canonicalPhone', v_signer ->> 'phone')), 'sha256'), 'hex'), false))
    or not (
      coalesce(v_signer ->> 'supportSubmittedAt', '') <> ''
      or (
        v_signer ->> 'source' = 'online'
        and v_signer ->> 'status' = 'verified'
        and coalesce(v_signer ->> 'signedAt', '') <> ''
      )
    )
  then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  begin
    insert into public.voiceup_supporter_accounts (
      auth_user_id,
      workspace_id,
      campaign_id,
      supporter_id,
      claim_grant_id,
      claimed_at
    ) values (
      v_actor_id,
      v_grant.workspace_id,
      v_grant.campaign_id,
      v_grant.supporter_id,
      v_grant.id,
      v_now
    )
    returning id into v_account_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'voiceup:supporter_already_claimed';
  end;

  update public.voiceup_supporter_account_claim_grants
  set consumed_at = v_now,
      consumed_by = v_actor_id
  where id = v_grant.id
    and consumed_at is null
    and revoked_at is null;

  if not found then
    raise exception using errcode = '40001', message = 'voiceup:claim_grant_already_consumed';
  end if;

  select account_id into v_universal_id from public.voiceup_accounts where auth_user_id = v_actor_id and status = 'active';
  select normalized_slug into v_slug from public.voiceup_campaign_identity_registry where workspace_id = v_grant.workspace_id and campaign_id = v_grant.campaign_id;
  if v_universal_id is null or v_slug is null then
    raise exception using errcode = '42501', message = 'voiceup:identity_context_unavailable';
  end if;
  insert into public.voiceup_account_supporter_links(account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id)
  values (v_universal_id, v_grant.workspace_id, v_grant.campaign_id, v_grant.supporter_id, v_slug, v_actor_id)
  on conflict do nothing;
  if not exists (select 1 from public.voiceup_account_supporter_links where account_id = v_universal_id and workspace_id = v_grant.workspace_id and campaign_id = v_grant.campaign_id and supporter_id = v_grant.supporter_id) then
    raise exception using errcode = '23505', message = 'voiceup:identity_context_conflict';
  end if;
  return jsonb_build_object(
    'claimed', true,
    'accountId', v_account_id,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'supporterId', v_grant.supporter_id,
    'claimedAt', v_now
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.voiceup_p0_screen_mutation_legacy(p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_action text, p_phone text, p_verification_token text, p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean, p_location_reference jsonb, p_has_requested_location_reference boolean, p_requested_location_reference jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_phone text;
  v_now timestamptz := clock_timestamp();
  v_challenge record;
  v_method text;
  v_email text;
  v_bound_supporter_id text;
  v_existing_signer jsonb;
  v_workspace_data jsonb;
  v_updated_signers jsonb;
  v_updated_audit_logs jsonb;
  v_result jsonb;
  v_result_supporter_id text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_verification_token, '')) < 24 then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  select challenge.*
    into v_challenge
  from public.voiceup_otp_challenges challenge
  where challenge.workspace_id = p_workspace_id
    and challenge.purpose = 'public-signing'
    and challenge.verified_at is not null
    and challenge.expires_at > v_now
    and challenge.phone_hash = encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex')
    and challenge.metadata ->> 'verificationTokenHash' =
      encode(digest(p_verification_token, 'sha256'), 'hex')
    and challenge.metadata ->> 'slug' = p_campaign_slug
    and coalesce(challenge.metadata ->> 'campaignId', p_campaign_id) = p_campaign_id
  order by challenge.verified_at desc
  limit 1
  for update;

  if not found then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  v_method := coalesce(v_challenge.metadata ->> 'verificationMethod', 'phone_otp');
  if v_method <> 'screen_otp' then
    return public.mutate_voiceup_public_participation_with_location(
      p_workspace_id, p_campaign_id, p_campaign_slug, p_action, p_phone,
      p_verification_token, p_idempotency_key, p_payload, p_server_metadata,
      p_has_location_reference, p_location_reference,
      p_has_requested_location_reference, p_requested_location_reference
    );
  end if;

  if coalesce(v_challenge.metadata ->> 'phoneOwnershipVerified', '') <> 'false' then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  if p_action = 'submit_support' then
    v_email := btrim(coalesce(p_payload #>> '{profile,email}', ''));
    if v_email <> '' and (length(v_email) > 254
      or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
    then
      raise exception using errcode = '22023', message = 'voiceup:invalid_email';
    end if;
  end if;

  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = p_workspace_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'voiceup:campaign_unavailable';
  end if;

  select signer
    into v_existing_signer
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
  where signer ->> 'campaignId' = p_campaign_id
    and public.voiceup_signer_phone_key(signer) = v_phone
  order by coalesce(signer ->> 'supportSubmittedAt', signer ->> 'signedAt', signer ->> 'createdAt', '') desc
  limit 1;

  v_bound_supporter_id := nullif(v_challenge.metadata ->> 'supporterId', '');
  if v_bound_supporter_id is null then
    if p_action <> 'submit_support' then
      raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
    end if;
    if v_existing_signer is not null then
      raise exception using errcode = '23505', message = 'voiceup:screen_verification_existing_supporter';
    end if;
  else
    if v_existing_signer is null or v_existing_signer ->> 'id' <> v_bound_supporter_id then
      raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
    end if;
    if p_action = 'submit_support'
      and coalesce(v_challenge.metadata ->> 'submitIdempotencyKey', '') <> p_idempotency_key
    then
      raise exception using errcode = '23505', message = 'voiceup:screen_verification_existing_supporter';
    end if;
  end if;

  v_result := public.mutate_voiceup_public_participation_with_location(
    p_workspace_id, p_campaign_id, p_campaign_slug, p_action, p_phone,
    p_verification_token, p_idempotency_key, p_payload,
    coalesce(p_server_metadata, '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'screen_otp',
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false
    ),
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );

  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    return v_result;
  end if;
  v_result_supporter_id := nullif(v_result #>> '{signer,id}', '');
  if v_result_supporter_id is null
    or (v_bound_supporter_id is not null and v_result_supporter_id <> v_bound_supporter_id)
  then
    raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
  end if;

  if v_bound_supporter_id is null then
    update public.voiceup_otp_challenges
    set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'supporterId', v_result_supporter_id,
      'submitIdempotencyKey', p_idempotency_key,
      'supporterBoundAt', v_now
    )
    where id = v_challenge.id
      and coalesce(metadata ->> 'supporterId', '') = '';
    if not found then
      raise exception using errcode = '40001', message = 'voiceup:screen_verification_already_consumed';
    end if;
  end if;

  -- Refresh after the delegated atomic mutation so no newly written signer,
  -- location, consent, idempotency, or audit data can be overwritten.
  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = p_workspace_id
  for update;

  select coalesce(jsonb_agg(
    case when signer ->> 'id' = v_result_supporter_id then
      signer || jsonb_build_object(
        'otpVerified', false,
        'verificationMethod', 'screen_otp',
        'phoneOwnershipVerified', false,
        'emailOwnershipVerified', false
      )
    else signer end
  ), '[]'::jsonb)
    into v_updated_signers
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer;

  select coalesce(jsonb_agg(
    case when audit ->> 'idempotencyKey' = p_idempotency_key then
      jsonb_set(
        audit,
        '{metadata}',
        coalesce(audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
          'verificationMethod', 'screen_otp',
          'phoneOwnershipVerified', false,
          'emailOwnershipVerified', false
        ),
        true
      )
    else audit end
  ), '[]'::jsonb)
    into v_updated_audit_logs
  from jsonb_array_elements(coalesce(v_workspace_data -> 'auditLogs', '[]'::jsonb)) audit;

  update public.voiceup_workspaces
  set data = v_workspace_data || jsonb_build_object(
        'signers', v_updated_signers,
        'auditLogs', v_updated_audit_logs
      ),
      updated_at = v_now
  where id = p_workspace_id;

  v_result := v_result || jsonb_build_object(
    'signer', coalesce(v_result -> 'signer', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false,
      'verificationMethod', 'screen_otp',
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false
    ),
    'profile', coalesce(v_result -> 'profile', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false,
      'verificationMethod', 'screen_otp',
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false
    )
  );
  return v_result;
end;
$function$;
CREATE OR REPLACE FUNCTION public.mutate_voiceup_public_participation_direct(p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_phone text, p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean, p_location_reference jsonb, p_has_requested_location_reference boolean, p_requested_location_reference jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_phone text; v_campaign jsonb; v_token text; v_token_hash text; v_challenge_id uuid;
  v_result jsonb; v_supporter_id text; v_data jsonb; v_signers jsonb; v_audit jsonb; v_now timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception using errcode = '42501', message = 'voiceup:service_role_required'; end if;
  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_idempotency_key, '')) < 16 then
    raise exception using errcode = '22023', message = 'voiceup:invalid_idempotency_key';
  end if;
  select campaign into v_campaign
  from public.voiceup_workspaces workspace,
    lateral jsonb_array_elements(coalesce(workspace.data -> 'campaigns', '[]'::jsonb)) campaign
  where workspace.id = p_workspace_id and campaign ->> 'id' = p_campaign_id
    and lower(campaign ->> 'slug') = lower(p_campaign_slug) and campaign ->> 'status' = 'Published'
  for update of workspace;
  if v_campaign is null then raise exception using errcode = '22023', message = 'voiceup:campaign_unavailable'; end if;
  if coalesce((v_campaign ->> 'screenOtpEnabled')::boolean, true)
     or coalesce((v_campaign ->> 'smsOtpEnabled')::boolean, false) then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  v_token := 'direct_' || encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
  insert into public.voiceup_otp_challenges(
    workspace_id, phone_hash, code_hash, purpose, metadata, expires_at, verified_at
  ) values (
    p_workspace_id, encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex'),
    encode(digest('direct:' || p_idempotency_key, 'sha256'), 'hex'), 'public-signing',
    jsonb_build_object('slug', p_campaign_slug, 'campaignId', p_campaign_id,
      'verificationMethod', 'screen_otp', 'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false, 'verificationTokenHash', v_token_hash,
      'directParticipation', true),
    v_now + interval '5 minutes', v_now
  ) returning id into v_challenge_id;

  v_result := public.mutate_voiceup_public_participation_screen_safe(
    p_workspace_id, p_campaign_id, p_campaign_slug, 'submit_support', v_phone,
    v_token, p_idempotency_key, p_payload,
    coalesce(p_server_metadata, '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );
  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    update public.voiceup_otp_challenges set expires_at = v_now,
      metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
      where id = v_challenge_id;
    return v_result;
  end if;
  v_supporter_id := nullif(v_result #>> '{signer,id}', '');
  if v_supporter_id is null then raise exception using errcode = '40001', message = 'voiceup:direct_participation_incomplete'; end if;

  -- Optional ownership issuance must not invalidate completed participation.
  begin
    if public.voiceup_signing_claim_is_proven(p_workspace_id, p_campaign_id, v_supporter_id, p_idempotency_key, v_token) then
      declare v_grant jsonb;
      begin
        v_grant := public.voiceup_issue_supporter_account_claim_grant(p_workspace_id, p_campaign_id, v_supporter_id, p_idempotency_key);
        if v_grant ->> 'issued' = 'true' then
          v_result := v_result || jsonb_build_object('supporterAccountClaimGrant', jsonb_build_object('token', v_grant ->> 'token', 'expiresAt', v_grant ->> 'expiresAt'));
        end if;
      end;
    end if;
  exception when others then
    raise warning 'voiceup:optional_claim_issuance_failed [%]', SQLSTATE;
  end;

  select data into v_data from public.voiceup_workspaces where id = p_workspace_id for update;
  select coalesce(jsonb_agg(case when signer ->> 'id' = v_supporter_id then signer || jsonb_build_object(
    'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false
  ) else signer end), '[]'::jsonb) into v_signers
  from jsonb_array_elements(coalesce(v_data -> 'signers', '[]'::jsonb)) signer;
  select coalesce(jsonb_agg(case when audit ->> 'idempotencyKey' = p_idempotency_key then
    jsonb_set(audit, '{metadata}', coalesce(audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false), true)
    else audit end), '[]'::jsonb) into v_audit
  from jsonb_array_elements(coalesce(v_data -> 'auditLogs', '[]'::jsonb)) audit;
  update public.voiceup_workspaces set data = v_data || jsonb_build_object('signers', v_signers, 'auditLogs', v_audit), updated_at = v_now
    where id = p_workspace_id;
  update public.voiceup_otp_challenges set expires_at = v_now,
    metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
    where id = v_challenge_id;
  return v_result || jsonb_build_object(
    'signer', coalesce(v_result -> 'signer', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    'profile', coalesce(v_result -> 'profile', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false)
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.voiceup_resolve_authenticated_supporter_routing(p_workspace_id text, p_campaign_id text, p_routing_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_precheck public.voiceup_supporter_routing_prechecks%rowtype;
  v_account public.voiceup_supporter_accounts%rowtype;
  v_outcome text := 'eligible_to_sign';
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;
  if not exists (
    select 1 from auth.users users
    where users.id = v_actor_id and users.deleted_at is null
      and ((nullif(btrim(coalesce(users.email, '')), '') is not null and users.email_confirmed_at is not null)
        or (nullif(btrim(coalesce(users.phone, '')), '') is not null and users.phone_confirmed_at is not null))
  ) then
    raise exception using errcode = '28000', message = 'voiceup:verified_email_required';
  end if;
  if coalesce(p_routing_token, '') !~ '^vusr_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:routing_token_invalid';
  end if;

  select item.* into v_precheck
  from public.voiceup_supporter_routing_prechecks item
  where item.token_hash = encode(digest(p_routing_token, 'sha256'), 'hex')
    and item.workspace_id = p_workspace_id and item.campaign_id = p_campaign_id
  for update;
  if not found or v_precheck.expires_at <= v_now
    or (v_precheck.resolved_by is not null and v_precheck.resolved_by <> v_actor_id)
  then
    raise exception using errcode = '28000', message = 'voiceup:routing_token_invalid';
  end if;

  update public.voiceup_supporter_routing_prechecks
    set resolved_at = v_now, resolved_by = v_actor_id where id = v_precheck.id;

  select account.* into v_account
  from public.voiceup_supporter_accounts account
  where account.workspace_id = p_workspace_id
    and account.campaign_id = p_campaign_id
    and account.supporter_id = v_precheck.matched_supporter_id
    and account.auth_user_id = v_actor_id;
  if found then v_outcome := 'existing_participation'; end if;

  insert into public.voiceup_supporter_routing_audit
    (workspace_id, campaign_id, precheck_id, actor_id, event_type, outcome)
  values (p_workspace_id, p_campaign_id, v_precheck.id, v_actor_id, 'authenticated_resolution', v_outcome);
  if v_outcome = 'existing_participation' then
    return jsonb_build_object('ok', true, 'route', v_outcome, 'accountId', v_account.id);
  end if;
  return jsonb_build_object('ok', true, 'route', v_outcome);
end;
$function$;

-- BEGIN REVIEWED SOURCE 20261207010000_direct_participation_retry.sql 3d51a80868873c01bd418e418d4c30ea4396f324954100e822d36aa9e7c61e01
-- A1: exact direct replay, neutral receipt; no ownership disclosure.
CREATE OR REPLACE FUNCTION public.mutate_voiceup_public_participation_direct(p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_phone text, p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean, p_location_reference jsonb, p_has_requested_location_reference boolean, p_requested_location_reference jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_phone text; v_campaign jsonb; v_token text; v_token_hash text; v_challenge_id uuid;
  v_result jsonb; v_supporter_id text; v_data jsonb; v_signers jsonb; v_audit jsonb; v_now timestamptz := clock_timestamp();
  v_request_hash text; v_prior record;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception using errcode = '42501', message = 'voiceup:service_role_required'; end if;
  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_idempotency_key, '')) < 16 then
    raise exception using errcode = '22023', message = 'voiceup:invalid_idempotency_key';
  end if;
  select campaign into v_campaign
  from public.voiceup_workspaces workspace,
    lateral jsonb_array_elements(coalesce(workspace.data -> 'campaigns', '[]'::jsonb)) campaign
  where workspace.id = p_workspace_id and campaign ->> 'id' = p_campaign_id
    and lower(campaign ->> 'slug') = lower(p_campaign_slug) and campaign ->> 'status' = 'Published'
  for update of workspace;
  if v_campaign is null then raise exception using errcode = '22023', message = 'voiceup:campaign_unavailable'; end if;
  if coalesce((v_campaign ->> 'screenOtpEnabled')::boolean, true)
     or coalesce((v_campaign ->> 'smsOtpEnabled')::boolean, false) then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  -- Exact replay only; never disclose a profile or rotate a claim grant.
  v_request_hash := encode(digest(jsonb_build_array(
    p_workspace_id, p_campaign_id, p_campaign_slug, v_phone,
    p_idempotency_key, p_payload, p_has_location_reference,
    p_location_reference, p_has_requested_location_reference,
    p_requested_location_reference)::text, 'sha256'), 'hex');
  select ch.* into v_prior from public.voiceup_otp_challenges ch
  where ch.workspace_id = p_workspace_id and ch.purpose = 'public-signing'
    and ch.metadata ->> 'campaignId' = p_campaign_id
    and ch.metadata ->> 'directParticipation' = 'true'
    and ch.metadata ->> 'submitIdempotencyKey' = p_idempotency_key
    and ch.metadata ->> 'verificationMethod' = 'direct'
  order by ch.verified_at desc limit 1;
  if found then
    if v_prior.metadata ->> 'directRequestHash' is distinct from v_request_hash
      or v_prior.phone_hash is distinct from encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex')
      or not exists (
        select 1 from public.voiceup_signing_creation_provenance proof
        where proof.workspace_id = p_workspace_id and proof.campaign_id = p_campaign_id
          and proof.supporter_id = v_prior.metadata ->> 'supporterId'
          and proof.challenge_token_hash = v_prior.metadata ->> 'verificationTokenHash'
          and proof.completed_signing_hash = encode(digest(p_workspace_id || ':' || p_campaign_id || ':' || p_idempotency_key, 'sha256'), 'hex')
          and proof.completed_at is not null
      ) then
      raise exception using errcode = '23505', message = 'voiceup:idempotency_conflict';
    end if;
    return jsonb_build_object('ok', true, 'action', 'submit_support',
      'outcome', 'screen_submission_received', 'directReplay', true,
      'message', 'Your support has been recorded.');
  end if;

  v_token := 'direct_' || encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
  insert into public.voiceup_otp_challenges(
    workspace_id, phone_hash, code_hash, purpose, metadata, expires_at, verified_at
  ) values (
    p_workspace_id, encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex'),
    encode(digest('direct:' || p_idempotency_key, 'sha256'), 'hex'), 'public-signing',
    jsonb_build_object('slug', p_campaign_slug, 'campaignId', p_campaign_id,
      'verificationMethod', 'screen_otp', 'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false, 'verificationTokenHash', v_token_hash,
      'directParticipation', true, 'directRequestHash', v_request_hash),
    v_now + interval '5 minutes', v_now
  ) returning id into v_challenge_id;

  v_result := public.mutate_voiceup_public_participation_screen_safe(
    p_workspace_id, p_campaign_id, p_campaign_slug, 'submit_support', v_phone,
    v_token, p_idempotency_key, p_payload,
    coalesce(p_server_metadata, '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );
  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    update public.voiceup_otp_challenges set expires_at = v_now,
      metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
      where id = v_challenge_id;
    return v_result;
  end if;
  v_supporter_id := nullif(v_result #>> '{signer,id}', '');
  if v_supporter_id is null then raise exception using errcode = '40001', message = 'voiceup:direct_participation_incomplete'; end if;

  -- Optional ownership issuance must not invalidate completed participation.
  begin
    if public.voiceup_signing_claim_is_proven(p_workspace_id, p_campaign_id, v_supporter_id, p_idempotency_key, v_token) then
      declare v_grant jsonb;
      begin
        v_grant := public.voiceup_issue_supporter_account_claim_grant(p_workspace_id, p_campaign_id, v_supporter_id, p_idempotency_key);
        if v_grant ->> 'issued' = 'true' then
          v_result := v_result || jsonb_build_object('supporterAccountClaimGrant', jsonb_build_object('token', v_grant ->> 'token', 'expiresAt', v_grant ->> 'expiresAt'));
        end if;
      end;
    end if;
  exception when others then
    raise warning 'voiceup:optional_claim_issuance_failed [%]', SQLSTATE;
  end;

  select data into v_data from public.voiceup_workspaces where id = p_workspace_id for update;
  select coalesce(jsonb_agg(case when signer ->> 'id' = v_supporter_id then signer || jsonb_build_object(
    'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false
  ) else signer end), '[]'::jsonb) into v_signers
  from jsonb_array_elements(coalesce(v_data -> 'signers', '[]'::jsonb)) signer;
  select coalesce(jsonb_agg(case when audit ->> 'idempotencyKey' = p_idempotency_key then
    jsonb_set(audit, '{metadata}', coalesce(audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false), true)
    else audit end), '[]'::jsonb) into v_audit
  from jsonb_array_elements(coalesce(v_data -> 'auditLogs', '[]'::jsonb)) audit;
  update public.voiceup_workspaces set data = v_data || jsonb_build_object('signers', v_signers, 'auditLogs', v_audit), updated_at = v_now
    where id = p_workspace_id;
  update public.voiceup_otp_challenges set expires_at = v_now,
    metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
    where id = v_challenge_id;
  return v_result || jsonb_build_object(
    'signer', coalesce(v_result -> 'signer', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    'profile', coalesce(v_result -> 'profile', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false)
  );
end;
$function$;

-- BEGIN REVIEWED SOURCE 20261207020000_campaignos_full_governance.sql da85f7a31b7273e10ebbcd7bee286e78b39308922a7219f618169d6d194bdb99

create extension if not exists pgcrypto;

alter table public.voiceup_otp_challenges
  drop constraint if exists voiceup_otp_challenges_purpose_check,
  add constraint voiceup_otp_challenges_purpose_check
    check (purpose in ('public-signing', 'onboarding', 'coordinator-mobile', 'supporter-phone-claim'));

-- Claim My Number: provider OTP is verified by voiceup-otp before this RPC.
-- Full phone values are not persisted here; the normalized hash and last four
-- digits are sufficient for uniqueness, audit, and support investigation.
create table if not exists public.voiceup_supporter_phone_claims (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  phone_hash text not null check (length(phone_hash) = 64),
  phone_last_four text not null check (phone_last_four ~ '^[0-9]{4}$'),
  provider_channel text not null check (provider_channel in ('sms', 'whatsapp', 'voice')),
  provider_challenge_id uuid not null unique references public.voiceup_otp_challenges(id) on delete restrict,
  campaign_id text,
  status text not null check (status in ('active', 'superseded', 'revoked')),
  claimed_at timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_by uuid references public.voiceup_supporter_phone_claims(id) on delete restrict,
  check ((status = 'active' and superseded_at is null and superseded_by is null)
    or status <> 'active')
);

create table if not exists public.voiceup_supporter_benefit_entitlements (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  phone_claim_id uuid references public.voiceup_supporter_phone_claims(id) on delete restrict,
  campaign_id text not null,
  benefit_kind text not null,
  status text not null default 'provisional' check (status in ('provisional', 'eligible', 'revoked', 'redeemed')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revocation_reason text
);

create table if not exists public.voiceup_supporter_phone_claim_audit (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  claim_id uuid not null references public.voiceup_supporter_phone_claims(id) on delete restrict,
  action text not null check (action in ('claimed', 'superseded', 'revoked', 'dispute_opened', 'dispute_resolved')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.voiceup_supporter_phone_claim_disputes (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.voiceup_supporter_phone_claims(id) on delete restrict,
  opened_for_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'available' check (status in ('available', 'open', 'resolved', 'dismissed')),
  opened_at timestamptz,
  resolved_at timestamptz,
  resolution text,
  created_at timestamptz not null default now()
);

create or replace function public.voiceup_finalize_supporter_phone_claim(
  p_auth_user_id uuid, p_challenge_id uuid, p_challenge_hash text,
  p_normalized_phone text, p_channel text, p_expected_attempt_count integer,
  p_provider_verified boolean, p_campaign_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_challenge public.voiceup_otp_challenges%rowtype;
  v_claim public.voiceup_supporter_phone_claims%rowtype;
  v_phone text := public.voiceup_normalize_universal_identifier('phone', p_normalized_phone);
  v_account_id uuid;
  v_identifier public.voiceup_account_identifiers%rowtype;
  v_now timestamptz := clock_timestamp();
  v_audit_id uuid;
  v_dispute_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_auth_user_id is null or p_challenge_id is null or v_phone is null
     or p_channel is null or p_channel not in ('sms', 'whatsapp')
     or p_normalized_phone !~ '^[1-9][0-9]{7,14}$'
     or p_challenge_hash is distinct from public.voiceup_gp_sha256_hex(
       'supporter-phone-claim:' || p_auth_user_id::text || ':' || p_normalized_phone
     ) then
    raise exception using errcode = '22023', message = 'voiceup:phone_claim_invalid';
  end if;

  select * into v_challenge from public.voiceup_otp_challenges
  where id = p_challenge_id and purpose = 'supporter-phone-claim'
    and workspace_id = 'supporter-phone-claim:' || p_auth_user_id::text
    and phone_hash = p_challenge_hash and metadata ->> 'authUserId' = p_auth_user_id::text
    and metadata ->> 'channel' = p_channel and metadata ->> 'provider' = 'msg91'
    and nullif(metadata ->> 'providerRequestId', '') is not null
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'voiceup:provider_phone_verification_required';
  end if;

  select * into v_claim from public.voiceup_supporter_phone_claims
  where provider_challenge_id = p_challenge_id and auth_user_id = p_auth_user_id;
  if found then
    select id into v_dispute_id from public.voiceup_supporter_phone_claim_disputes where claim_id = v_claim.id limit 1;
    select id into v_audit_id from public.voiceup_supporter_phone_claim_audit where claim_id = v_claim.id and action = 'claimed' limit 1;
  else
    if p_provider_verified is distinct from true or v_challenge.verified_at is not null
       or v_challenge.expires_at <= clock_timestamp()
       or v_challenge.attempt_count is distinct from p_expected_attempt_count then
      raise exception using errcode = '42501', message = 'voiceup:provider_phone_verification_required';
    end if;

    select account_id into v_account_id from public.voiceup_accounts
    where auth_user_id = p_auth_user_id and status = 'active' for update;
    if not found then
      raise exception using errcode = '42501', message = 'voiceup:active_account_required';
    end if;

    -- The universal identifier registry arbitrates concurrent claims, including inactive owners.
    insert into public.voiceup_account_identifiers (account_id, identifier_kind, normalized_value, verified_at)
    values (v_account_id, 'phone', v_phone, v_now)
    on conflict (identifier_kind, normalized_value) do nothing;
    select * into v_identifier from public.voiceup_account_identifiers
    where identifier_kind = 'phone' and normalized_value = v_phone for update;
    if not found or v_identifier.account_id is distinct from v_account_id or not v_identifier.active then
      raise exception using errcode = '42501', message = 'voiceup:phone_ownership_conflict';
    end if;
    update public.voiceup_account_identifiers set verified_at = v_now, updated_at = v_now
    where identifier_id = v_identifier.identifier_id and verified_at is null;

    update public.voiceup_otp_challenges set verified_at = v_now where id = v_challenge.id;
    insert into public.voiceup_supporter_phone_claims (
      auth_user_id, phone_hash, phone_last_four, provider_channel, provider_challenge_id, campaign_id, status
    ) values (
      p_auth_user_id, public.voiceup_gp_sha256_hex(v_phone), right(v_phone, 4), p_channel,
      p_challenge_id, nullif(btrim(p_campaign_id), ''), 'active'
    ) returning * into v_claim;
    insert into public.voiceup_supporter_phone_claim_audit (actor_user_id, claim_id, action, metadata)
    values (p_auth_user_id, v_claim.id, 'claimed', jsonb_build_object('channel', p_channel, 'challengeId', p_challenge_id))
    returning id into v_audit_id;
    insert into public.voiceup_supporter_phone_claim_disputes (claim_id, opened_for_user_id)
    values (v_claim.id, p_auth_user_id) returning id into v_dispute_id;
  end if;

  return jsonb_build_object(
    'claimId', v_claim.id, 'normalizedPhone', v_phone, 'claimedAt', v_claim.claimed_at,
    'supersededClaimIds', '[]'::jsonb, 'revokedBenefitIds', '[]'::jsonb,
    'auditId', v_audit_id, 'disputeId', v_dispute_id
  );
end;
$function$;

revoke all on function public.voiceup_finalize_supporter_phone_claim(uuid, uuid, text, text, text, integer, boolean, text)
  from public, anon, authenticated;
grant execute on function public.voiceup_finalize_supporter_phone_claim(uuid, uuid, text, text, text, integer, boolean, text)
  to service_role;

-- Campaign Studio: immutable snapshots with one active published revision.
create or replace function public.voiceup_governance_campaign_role(p_workspace_id text, p_campaign_id text)
returns text
language sql stable security definer
set search_path = public, pg_temp
as $function$
  select case when count(*) = 1 then min(member.role) end
  from public.voiceup_workspace_members member
  where member.workspace_id = p_workspace_id
    and member.user_id = auth.uid()
    and member.active
    and member.role in ('platform_owner', 'workspace_admin', 'campaign_admin')
    and exists (
      select 1 from public.voiceup_campaign_identity_registry campaign
      where campaign.workspace_id = p_workspace_id and campaign.campaign_id = p_campaign_id
    )
    and (member.role <> 'campaign_admin' or 1 = (
      select count(*) from public.workspace_resource_members assignment
      where assignment.workspace_id = p_workspace_id and assignment.user_id = auth.uid()
        and assignment.application_key = 'voiceup' and assignment.resource_type = 'campaign'
        and assignment.resource_id = p_campaign_id and assignment.role = 'campaign_admin' and assignment.active
    ));
$function$;
revoke all on function public.voiceup_governance_campaign_role(text, text) from public, anon, authenticated;

-- The write and publish RPCs use PostgreSQL's canonical JSONB serialization.
-- Clients preview the persisted snapshot and use the returned server checksum.
create or replace function public.voiceup_campaign_studio_snapshot_checksum(p_snapshot jsonb)
returns text
language sql immutable strict security definer
set search_path = public, pg_temp
as $function$
  select public.voiceup_gp_sha256_hex(p_snapshot::text);
$function$;
revoke all on function public.voiceup_campaign_studio_snapshot_checksum(jsonb) from public, anon;
grant execute on function public.voiceup_campaign_studio_snapshot_checksum(jsonb) to authenticated;

create table if not exists public.voiceup_campaign_studio_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  sequence bigint not null,
  status text not null check (status in ('draft', 'published', 'superseded')),
  schema_version integer not null check (schema_version = 1),
  snapshot jsonb not null,
  checksum text not null check (length(checksum) between 8 and 128),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  published_by uuid references auth.users(id) on delete restrict,
  published_at timestamptz,
  source_revision_id uuid references public.voiceup_campaign_studio_revisions(id) on delete restrict,
  rollback_of_revision_id uuid references public.voiceup_campaign_studio_revisions(id) on delete restrict,
  unique (workspace_id, campaign_id, sequence)
);

create unique index if not exists voiceup_campaign_studio_one_published_idx
  on public.voiceup_campaign_studio_revisions (workspace_id, campaign_id)
  where status = 'published';

create or replace function public.voiceup_save_campaign_studio_draft(
  p_workspace_id text,
  p_campaign_id text,
  p_snapshot jsonb,
  p_checksum text,
  p_source_revision_id uuid default null,
  p_rollback_of_revision_id uuid default null
)
returns public.voiceup_campaign_studio_revisions
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_sequence bigint;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_write_forbidden';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object'
     or p_checksum is null
     or p_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(p_snapshot)
     or p_snapshot -> 'schemaVersion' is distinct from '1'::jsonb
     or p_snapshot #>> '{policy,signing,duplicateScope}' is distinct from 'campaign_phone'
     or p_snapshot #> '{policy,signing,consentRequired}' is distinct from 'true'::jsonb
     or jsonb_typeof(p_snapshot #> '{policy,signing,collectLocationAtSigning}') is distinct from 'boolean'
     or p_snapshot #>> '{policy,organize,volunteer,approval}' is distinct from 'manual'
     or p_snapshot #>> '{policy,organize,coordinator,approval}' is distinct from 'manual_higher_authority'
     or p_snapshot #> '{policy,redeem,serverAuthoritativeLedger}' is distinct from 'true'::jsonb then
    raise exception using errcode = '22023', message = 'voiceup:campaign_studio_snapshot_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  if (p_source_revision_id is not null and not exists (
    select 1 from public.voiceup_campaign_studio_revisions prior
    where prior.id = p_source_revision_id and prior.workspace_id = p_workspace_id and prior.campaign_id = p_campaign_id
  )) or (p_rollback_of_revision_id is not null and not exists (
    select 1 from public.voiceup_campaign_studio_revisions prior
    where prior.id = p_rollback_of_revision_id and prior.workspace_id = p_workspace_id
      and prior.campaign_id = p_campaign_id and prior.status in ('published', 'superseded')
  )) then
    raise exception using errcode = '22023', message = 'voiceup:campaign_studio_revision_scope_invalid';
  end if;
  select coalesce(max(sequence), 0) + 1 into v_sequence
  from public.voiceup_campaign_studio_revisions
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot,
    checksum, created_by, source_revision_id, rollback_of_revision_id
  ) values (
    p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, p_snapshot,
    p_checksum, auth.uid(), p_source_revision_id, p_rollback_of_revision_id
  ) returning * into v_revision;
  return v_revision;
end;
$function$;

create or replace function public.voiceup_publish_campaign_studio_revision(
  p_revision_id uuid,
  p_expected_checksum text
)
returns public.voiceup_campaign_studio_revisions
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  select * into v_revision from public.voiceup_campaign_studio_revisions
  where id = p_revision_id;
  if not found or public.voiceup_governance_campaign_role(v_revision.workspace_id, v_revision.campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_publish_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_revision.workspace_id || ':' || v_revision.campaign_id, 0));
  select * into v_revision from public.voiceup_campaign_studio_revisions
  where id = p_revision_id for update;
  if not found or v_revision.status <> 'draft'
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'voiceup:campaign_studio_preview_stale';
  end if;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
  where workspace_id = v_revision.workspace_id and campaign_id = v_revision.campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions
  set status = 'published', published_by = auth.uid(), published_at = now()
  where id = v_revision.id returning * into v_revision;
  return v_revision;
end;
$function$;

-- ORGANIZE: server-snapshotted evidence and manual, jurisdiction-scoped decisions.
create or replace function public.voiceup_governance_jurisdiction_matches(
  p_workspace_id text, p_jurisdiction_id text, p_path text[], p_level text default null
)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1 from public.voiceup_coordinator_geographies target
    where target.workspace_id = p_workspace_id and target.id::text = p_jurisdiction_id
      and target.active and cardinality(target.path) > 0 and target.path = p_path
      and (p_level is null or p_level = target.level)
  );
$function$;
revoke all on function public.voiceup_governance_jurisdiction_matches(text, text, text[], text)
  from public, anon, authenticated;

create or replace function public.voiceup_governance_jurisdiction_authority(
  p_workspace_id text, p_campaign_id text, p_jurisdiction_id text, p_strict_ancestor boolean
)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $function$
  select count(*) = 1
  from public.voiceup_coordinators reviewer
  join public.voiceup_coordinator_campaigns assignment
    on assignment.coordinator_id = reviewer.id and assignment.workspace_id = reviewer.workspace_id
  join public.voiceup_coordinator_geographies scope
    on scope.id = reviewer.geography_id and scope.workspace_id = reviewer.workspace_id
  join public.voiceup_coordinator_geographies target
    on target.id::text = p_jurisdiction_id and target.workspace_id = reviewer.workspace_id
  where reviewer.workspace_id = p_workspace_id and reviewer.auth_user_id = auth.uid()
    and reviewer.status = 'active' and reviewer.deleted_at is null
    and assignment.campaign_id = p_campaign_id and assignment.active and assignment.revoked_at is null
    and scope.active and target.active and cardinality(scope.path) > 0
    and target.path[1:cardinality(scope.path)] = scope.path
    and (not p_strict_ancestor or scope.depth < target.depth);
$function$;
revoke all on function public.voiceup_governance_jurisdiction_authority(text, text, text, boolean)
  from public, anon, authenticated;

create table if not exists public.voiceup_organize_applications (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  applicant_user_id uuid not null references auth.users(id) on delete restrict,
  application_kind text not null check (application_kind in ('volunteer', 'coordinator')),
  jurisdiction_id text not null,
  jurisdiction_level text not null check (jurisdiction_level in ('country','state','district','block','panchayat','ward')),
  jurisdiction_path text[] not null,
  canonical_location_reference jsonb not null,
  evidence jsonb not null,
  qualified_evidence_count integer not null check (qualified_evidence_count >= 3),
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete restrict,
  review_reason text,
  check ((status = 'pending' and reviewed_at is null and reviewed_by is null)
    or (status in ('approved','rejected') and reviewed_at is not null and reviewed_by is not null and length(btrim(review_reason)) > 0)
    or status = 'withdrawn')
);

create unique index if not exists voiceup_organize_one_pending_application_idx
  on public.voiceup_organize_applications (workspace_id, campaign_id, applicant_user_id, application_kind)
  where status = 'pending';

create table if not exists public.voiceup_organize_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  invited_by uuid not null references auth.users(id) on delete restrict,
  invitee_hash text not null check (length(invitee_hash) = 64),
  jurisdiction_id text not null,
  jurisdiction_path text[] not null,
  role_kind text not null check (role_kind in ('volunteer','coordinator')),
  status text not null default 'pending' check (status in ('pending','accepted','expired','revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at)
);

create or replace function public.voiceup_submit_organize_application(
  p_workspace_id text,
  p_campaign_id text,
  p_applicant_user_id uuid,
  p_application_kind text,
  p_jurisdiction_id text,
  p_jurisdiction_level text,
  p_jurisdiction_path text[],
  p_canonical_location_reference jsonb,
  p_server_evidence jsonb
)
returns public.voiceup_organize_applications
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_count integer;
  v_application public.voiceup_organize_applications%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_application_kind is null or p_application_kind not in ('volunteer','coordinator')
     or jsonb_typeof(p_server_evidence) is distinct from 'object'
     or p_server_evidence ->> 'source' is distinct from 'server'
     or jsonb_typeof(p_server_evidence -> 'qualifiedEvidenceIds') is distinct from 'array'
     or p_server_evidence -> 'accountActivated' is distinct from 'true'::jsonb
     or p_server_evidence -> 'canonicalLocationVerified' is distinct from 'true'::jsonb then
    raise exception using errcode = '22023', message = 'voiceup:organize_server_evidence_required';
  end if;
  if p_jurisdiction_level is null
     or not public.voiceup_governance_jurisdiction_matches(
       p_workspace_id, p_jurisdiction_id, p_jurisdiction_path, p_jurisdiction_level
     ) or not exists (
       select 1 from public.voiceup_campaign_identity_registry campaign
       where campaign.workspace_id = p_workspace_id and campaign.campaign_id = p_campaign_id
     ) then
    raise exception using errcode = '42501', message = 'voiceup:organize_jurisdiction_invalid';
  end if;
  select count(distinct evidence_id)::integer into v_count
  from jsonb_array_elements(p_server_evidence -> 'qualifiedEvidenceIds') evidence(value)
  cross join lateral (select nullif(btrim(evidence.value #>> '{}'), '') as evidence_id) normalized
  where jsonb_typeof(evidence.value) = 'string';
  if v_count < 3 then
    raise exception using errcode = '42501', message = case
      when p_application_kind = 'volunteer' then 'voiceup:three_qualified_direct_referrals_required'
      else 'voiceup:three_approved_volunteers_required' end;
  end if;
  insert into public.voiceup_organize_applications (
    workspace_id, campaign_id, applicant_user_id, application_kind,
    jurisdiction_id, jurisdiction_level, jurisdiction_path,
    canonical_location_reference, evidence, qualified_evidence_count
  ) values (
    p_workspace_id, p_campaign_id, p_applicant_user_id, p_application_kind,
    p_jurisdiction_id, p_jurisdiction_level, p_jurisdiction_path,
    p_canonical_location_reference, p_server_evidence, v_count
  ) returning * into v_application;
  return v_application;
end;
$function$;

create or replace function public.voiceup_create_organize_invitation(
  p_workspace_id text,
  p_campaign_id text,
  p_invitee_hash text,
  p_jurisdiction_id text,
  p_jurisdiction_path text[],
  p_role_kind text,
  p_expires_at timestamptz
)
returns public.voiceup_organize_invitations
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_invitation public.voiceup_organize_invitations%rowtype;
begin
  if p_role_kind is null or p_role_kind not in ('volunteer','coordinator')
     or p_invitee_hash is null or length(p_invitee_hash) <> 64
     or p_expires_at is null or p_expires_at <= now() then
    raise exception using errcode = '22023', message = 'voiceup:organize_invitation_invalid';
  end if;
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null
     or not public.voiceup_governance_jurisdiction_matches(p_workspace_id, p_jurisdiction_id, p_jurisdiction_path)
     or not public.voiceup_governance_jurisdiction_authority(
       p_workspace_id, p_campaign_id, p_jurisdiction_id, p_role_kind = 'coordinator'
     ) then
    raise exception using errcode = '42501', message = 'voiceup:organize_invitation_forbidden';
  end if;
  insert into public.voiceup_organize_invitations (
    workspace_id, campaign_id, invited_by, invitee_hash,
    jurisdiction_id, jurisdiction_path, role_kind, expires_at
  ) values (
    p_workspace_id, p_campaign_id, auth.uid(), p_invitee_hash,
    p_jurisdiction_id, p_jurisdiction_path, p_role_kind, p_expires_at
  ) returning * into v_invitation;
  return v_invitation;
end;
$function$;

create or replace function public.voiceup_review_organize_application(
  p_application_id uuid,
  p_decision text,
  p_reason text
)
returns public.voiceup_organize_applications
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_application public.voiceup_organize_applications%rowtype;
  v_reviewer_role text;
begin
  if p_decision is null or p_decision not in ('approved','rejected') or nullif(btrim(p_reason), '') is null then
    raise exception using errcode = '22023', message = 'voiceup:manual_review_decision_required';
  end if;
  select * into v_application from public.voiceup_organize_applications where id = p_application_id for update;
  if not found or v_application.status <> 'pending' then
    raise exception using errcode = '40001', message = 'voiceup:organize_application_not_pending';
  end if;
  v_reviewer_role := public.voiceup_governance_campaign_role(v_application.workspace_id, v_application.campaign_id);
  if v_reviewer_role is null or v_application.applicant_user_id = auth.uid()
     or not public.voiceup_governance_jurisdiction_matches(
       v_application.workspace_id, v_application.jurisdiction_id, v_application.jurisdiction_path,
       v_application.jurisdiction_level
     ) or not public.voiceup_governance_jurisdiction_authority(
       v_application.workspace_id, v_application.campaign_id, v_application.jurisdiction_id,
       v_application.application_kind = 'coordinator'
     ) then
    raise exception using errcode = '42501', message = 'voiceup:organize_review_scope_required';
  end if;
  if v_application.application_kind = 'coordinator'
     and coalesce(v_reviewer_role, '') not in ('platform_owner','workspace_admin') then
    raise exception using errcode = '42501', message = 'voiceup:higher_authority_required';
  elsif v_application.application_kind = 'volunteer'
     and coalesce(v_reviewer_role, '') not in ('platform_owner','workspace_admin','campaign_admin') then
    raise exception using errcode = '42501', message = 'voiceup:manual_reviewer_required';
  end if;
  update public.voiceup_organize_applications
  set status = p_decision, reviewed_at = now(), reviewed_by = auth.uid(), review_reason = btrim(p_reason)
  where id = v_application.id returning * into v_application;
  return v_application;
end;
$function$;

-- REDEEM: no raw KYC identifiers, service-reviewed inventory, and an atomic ledger debit.
create or replace function public.voiceup_governance_require_redemption(
  p_workspace_id text, p_campaign_id text, p_auth_user_id uuid
)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $function$
begin
  perform 1 from public.voiceup_gp_campaign_configuration
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id
    and enabled and redeemable for share;
  if not found then
    raise exception using errcode = '42501', message = 'gaupoints:redemption_disabled';
  end if;
  perform 1 from public.voiceup_accounts
  where auth_user_id = p_auth_user_id and status = 'active' and gaupoints_eligible
    and profile_completion_status = 'complete'
    and referrer_approval_status in ('not_required', 'approved') for share;
  if not found then
    raise exception using errcode = '42501', message = 'voiceup:redemption_account_ineligible';
  end if;
end;
$function$;
revoke all on function public.voiceup_governance_require_redemption(text, text, uuid)
  from public, anon, authenticated;

create or replace function public.voiceup_governance_redemption_evidence_valid(p_evidence jsonb)
returns boolean
language sql immutable
set search_path = pg_catalog
as $function$
  select case
    when p_evidence ->> 'source' is distinct from 'server'
      or p_evidence -> 'referralQualified' is distinct from 'true'::jsonb
      or jsonb_typeof(p_evidence -> 'qualifyingEventIds') is distinct from 'array' then false
    else jsonb_array_length(p_evidence -> 'qualifyingEventIds') > 0
      and not exists (
        select 1 from jsonb_array_elements(p_evidence -> 'qualifyingEventIds') event(value)
        where jsonb_typeof(event.value) <> 'string' or nullif(btrim(event.value #>> '{}'), '') is null
      )
  end;
$function$;
revoke all on function public.voiceup_governance_redemption_evidence_valid(jsonb)
  from public, anon, authenticated;

create table if not exists public.voiceup_redeem_kyc_evidence (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  method text not null check (method in ('offline_aadhaar_xml','passport','voter_id','driving_licence','authorized_alternative')),
  provider_reference_hash text not null check (length(provider_reference_hash) = 64),
  status text not null check (status in ('pending','verified','rejected','expired','revoked')),
  verified_by uuid references auth.users(id) on delete restrict,
  verified_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'verified' or (verified_by is not null and verified_at is not null))
);

create table if not exists public.voiceup_redeem_inventory (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  reward_key text not null,
  title text not null,
  points_per_unit bigint not null check (points_per_unit > 0),
  available_quantity bigint not null check (available_quantity >= 0),
  reserved_quantity bigint not null default 0 check (reserved_quantity >= 0 and reserved_quantity <= available_quantity),
  active boolean not null default false,
  approval_required boolean not null default true check (approval_required = true),
  version bigint not null default 1,
  unique (workspace_id, campaign_id, reward_key)
);

create table if not exists public.voiceup_redeem_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  supporter_id text not null,
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  inventory_id uuid not null references public.voiceup_redeem_inventory(id) on delete restrict,
  kyc_evidence_id uuid not null references public.voiceup_redeem_kyc_evidence(id) on delete restrict,
  request_key text not null,
  points_requested bigint not null check (points_requested > 0),
  quantity bigint not null check (quantity > 0),
  qualification_evidence jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','executed','cancelled')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete restrict,
  executed_at timestamptz,
  unique (workspace_id, campaign_id, request_key)
);

create or replace function public.voiceup_create_governed_redemption_request(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_id text,
  p_auth_user_id uuid,
  p_inventory_id uuid,
  p_kyc_evidence_id uuid,
  p_request_key text,
  p_quantity bigint,
  p_server_qualification_evidence jsonb
)
returns public.voiceup_redeem_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_inventory public.voiceup_redeem_inventory%rowtype;
  v_request public.voiceup_redeem_requests%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if not exists (
    select 1
    from public.voiceup_supporter_accounts ownership
    where ownership.auth_user_id = p_auth_user_id
      and ownership.workspace_id = p_workspace_id
      and ownership.campaign_id = p_campaign_id
      and ownership.supporter_id = p_supporter_id
  ) then
    raise exception using errcode = '42501',
      message = 'voiceup:redemption_ownership_required';
  end if;

  perform public.voiceup_governance_require_redemption(p_workspace_id, p_campaign_id, p_auth_user_id);
  if p_quantity is null or p_quantity < 1
     or not public.voiceup_governance_redemption_evidence_valid(p_server_qualification_evidence) then
    raise exception using errcode = '22023', message = 'voiceup:redemption_qualification_required';
  end if;
  if not exists (
    select 1 from public.voiceup_redeem_kyc_evidence kyc
    where kyc.id = p_kyc_evidence_id and kyc.auth_user_id = p_auth_user_id
      and kyc.status = 'verified' and (kyc.expires_at is null or kyc.expires_at > now())
  ) then raise exception using errcode = '42501', message = 'voiceup:verified_kyc_required'; end if;
  select * into v_inventory from public.voiceup_redeem_inventory
  where id = p_inventory_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id for update;
  if not found or not v_inventory.active
     or v_inventory.available_quantity - v_inventory.reserved_quantity < p_quantity then
    raise exception using errcode = '40001', message = 'voiceup:redemption_inventory_unavailable';
  end if;
  insert into public.voiceup_redeem_requests (
    workspace_id, campaign_id, supporter_id, auth_user_id, inventory_id,
    kyc_evidence_id, request_key, points_requested, quantity, qualification_evidence
  ) values (
    p_workspace_id, p_campaign_id, p_supporter_id, p_auth_user_id, p_inventory_id,
    p_kyc_evidence_id, p_request_key, v_inventory.points_per_unit * p_quantity,
    p_quantity, p_server_qualification_evidence
  ) returning * into v_request;
  return v_request;
end;
$function$;

create or replace function public.voiceup_review_redemption_request(
  p_request_id uuid,
  p_decision text
)
returns public.voiceup_redeem_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_request public.voiceup_redeem_requests%rowtype;
begin
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception using errcode = '22023', message = 'voiceup:redemption_review_invalid';
  end if;
  select * into v_request from public.voiceup_redeem_requests where id = p_request_id for update;
  if not found or v_request.status <> 'pending' then
    raise exception using errcode = '40001', message = 'voiceup:redemption_not_pending';
  end if;
  if public.voiceup_governance_campaign_role(v_request.workspace_id, v_request.campaign_id) is null
     or v_request.auth_user_id = auth.uid() then
    raise exception using errcode = '42501', message = 'voiceup:redemption_reviewer_required';
  end if;
  update public.voiceup_redeem_requests
  set status = p_decision, reviewed_at = now(), reviewed_by = auth.uid()
  where id = v_request.id returning * into v_request;
  return v_request;
end;
$function$;

create or replace function public.voiceup_execute_approved_redemption(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_request public.voiceup_redeem_requests%rowtype;
  v_inventory public.voiceup_redeem_inventory%rowtype;
  v_balance bigint;
  v_event_key text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  select * into v_request from public.voiceup_redeem_requests where id = p_request_id for update;
  if not found or v_request.status <> 'approved' or v_request.reviewed_by is null
     or v_request.reviewed_at is null or v_request.reviewed_by = v_request.auth_user_id then
    raise exception using errcode = '40001', message = 'voiceup:redemption_manual_approval_required';
  end if;
  if not exists (
    select 1 from public.voiceup_redeem_kyc_evidence kyc
    where kyc.id = v_request.kyc_evidence_id and kyc.auth_user_id = v_request.auth_user_id
      and kyc.status = 'verified' and (kyc.expires_at is null or kyc.expires_at > now())
  ) then raise exception using errcode = '42501', message = 'voiceup:verified_kyc_required'; end if;
  if not exists (
    select 1
    from public.voiceup_supporter_accounts ownership
    where ownership.auth_user_id = v_request.auth_user_id
      and ownership.workspace_id = v_request.workspace_id
      and ownership.campaign_id = v_request.campaign_id
      and ownership.supporter_id = v_request.supporter_id
  ) then
    raise exception using errcode = '42501',
      message = 'voiceup:redemption_ownership_required';
  end if;

  perform public.voiceup_governance_require_redemption(v_request.workspace_id, v_request.campaign_id, v_request.auth_user_id);
  if not public.voiceup_governance_redemption_evidence_valid(v_request.qualification_evidence) then
    raise exception using errcode = '42501', message = 'voiceup:redemption_qualification_required';
  end if;
  select * into v_inventory from public.voiceup_redeem_inventory
  where id = v_request.inventory_id and workspace_id = v_request.workspace_id
    and campaign_id = v_request.campaign_id for update;
  if not found or not v_inventory.active
     or v_inventory.available_quantity - v_inventory.reserved_quantity < v_request.quantity
     or v_request.points_requested <> v_inventory.points_per_unit * v_request.quantity then
    raise exception using errcode = '40001', message = 'voiceup:redemption_inventory_unavailable';
  end if;
  select balance into v_balance from public.voiceup_gp_wallets
  where workspace_id = v_request.workspace_id and campaign_id = v_request.campaign_id
    and supporter_id = v_request.supporter_id for update;
  if v_balance is null or v_balance < v_request.points_requested then
    raise exception using errcode = '22003', message = 'voiceup:insufficient_eligible_points';
  end if;
  v_event_key := public.voiceup_gp_sha256_hex(('campaignos-redeem:' || v_request.id)::text);
  insert into public.voiceup_gp_ledger (
    workspace_id, campaign_id, supporter_id, event_key, event_kind, points, reference_key
  ) values (
    v_request.workspace_id, v_request.campaign_id, v_request.supporter_id,
    v_event_key, 'redemption_debit', -v_request.points_requested, v_request.id::text
  );
  update public.voiceup_gp_wallets set balance = balance - v_request.points_requested, updated_at = now()
  where workspace_id = v_request.workspace_id and campaign_id = v_request.campaign_id and supporter_id = v_request.supporter_id;
  update public.voiceup_redeem_inventory
  set reserved_quantity = reserved_quantity + v_request.quantity, version = version + 1
  where id = v_inventory.id;
  update public.voiceup_redeem_requests set status = 'executed', executed_at = now() where id = v_request.id;
  return jsonb_build_object('executed', true, 'requestId', v_request.id,
    'pointsRedeemed', v_request.points_requested, 'remainingBalance', v_balance - v_request.points_requested);
end;
$function$;

-- All sensitive tables are deny-by-default. Narrow owner reads are added only
-- where the authenticated account must see its own workflow state.
alter table public.voiceup_supporter_phone_claims enable row level security;
alter table public.voiceup_supporter_benefit_entitlements enable row level security;
alter table public.voiceup_supporter_phone_claim_audit enable row level security;
alter table public.voiceup_supporter_phone_claim_disputes enable row level security;
alter table public.voiceup_campaign_studio_revisions enable row level security;
alter table public.voiceup_organize_applications enable row level security;
alter table public.voiceup_organize_invitations enable row level security;
alter table public.voiceup_redeem_kyc_evidence enable row level security;
alter table public.voiceup_redeem_inventory enable row level security;
alter table public.voiceup_redeem_requests enable row level security;

revoke all on table public.voiceup_supporter_phone_claims, public.voiceup_supporter_benefit_entitlements,
  public.voiceup_supporter_phone_claim_audit, public.voiceup_supporter_phone_claim_disputes,
  public.voiceup_campaign_studio_revisions, public.voiceup_organize_applications,
  public.voiceup_organize_invitations, public.voiceup_redeem_kyc_evidence,
  public.voiceup_redeem_inventory, public.voiceup_redeem_requests
from public, anon, authenticated;

create policy "Phone claim owners read own claims" on public.voiceup_supporter_phone_claims
  for select to authenticated using (auth_user_id = auth.uid());
create policy "Phone claim owners read own disputes" on public.voiceup_supporter_phone_claim_disputes
  for select to authenticated using (opened_for_user_id = auth.uid());
create policy "Organize applicants read own applications" on public.voiceup_organize_applications
  for select to authenticated using (applicant_user_id = auth.uid());
create policy "Redeemers read own requests" on public.voiceup_redeem_requests
  for select to authenticated using (auth_user_id = auth.uid());

grant select on public.voiceup_supporter_phone_claims, public.voiceup_supporter_phone_claim_disputes,
  public.voiceup_organize_applications, public.voiceup_redeem_requests to authenticated;

revoke all on function public.voiceup_execute_approved_redemption(uuid) from public, anon, authenticated;
grant execute on function public.voiceup_execute_approved_redemption(uuid) to service_role;
revoke all on function public.voiceup_save_campaign_studio_draft(text, text, jsonb, text, uuid, uuid) from public, anon;
grant execute on function public.voiceup_save_campaign_studio_draft(text, text, jsonb, text, uuid, uuid) to authenticated;
revoke all on function public.voiceup_publish_campaign_studio_revision(uuid, text) from public, anon;
grant execute on function public.voiceup_publish_campaign_studio_revision(uuid, text) to authenticated;
revoke all on function public.voiceup_create_organize_invitation(text, text, text, text, text[], text, timestamptz) from public, anon;
grant execute on function public.voiceup_create_organize_invitation(text, text, text, text, text[], text, timestamptz) to authenticated;
revoke all on function public.voiceup_review_organize_application(uuid, text, text) from public, anon;
grant execute on function public.voiceup_review_organize_application(uuid, text, text) to authenticated;
revoke all on function public.voiceup_review_redemption_request(uuid, text) from public, anon;
grant execute on function public.voiceup_review_redemption_request(uuid, text) to authenticated;

revoke all on function public.voiceup_submit_organize_application(text, text, uuid, text, text, text, text[], jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.voiceup_submit_organize_application(text, text, uuid, text, text, text, text[], jsonb, jsonb)
  to service_role;
revoke all on function public.voiceup_create_governed_redemption_request(text, text, text, uuid, uuid, uuid, text, bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.voiceup_create_governed_redemption_request(text, text, text, uuid, uuid, uuid, text, bigint, jsonb)
  to service_role;

-- BEGIN REVIEWED SOURCE 20261207030000_package_a_mobile_account_access.sql 5257f4eb49b158ba643a990baaacf63d049eebb8aeba0b38514a56cca7adac6d

create or replace function public.voiceup_has_confirmed_login_identifier(p_user_id uuid)
returns boolean language sql stable security definer
set search_path = pg_catalog, public
as $function$
  select exists (
    select 1 from auth.users users
    where users.id = p_user_id and users.deleted_at is null
      and (
        (users.email_confirmed_at is not null and nullif(btrim(users.email), '') is not null)
        or (users.phone_confirmed_at is not null and nullif(btrim(users.phone), '') is not null)
      )
  );
$function$;
revoke all on function public.voiceup_has_confirmed_login_identifier(uuid)
  from public, anon, authenticated;

do $account_access$
declare
  function_oid regprocedure;
  definition text;
  original_guard text;
  replacement_guard text := $guard$if not found or not public.voiceup_has_confirmed_login_identifier(v_actor_id) then$guard$;
begin
  function_oid := to_regprocedure('public.voiceup_get_access_manifest()');
  if function_oid is null then raise exception 'Package A requires the existing access manifest'; end if;
  definition := pg_get_functiondef(function_oid);
  original_guard := $guard$if not found or v_actor_email = '' or v_email_confirmed_at is null then$guard$;
  if (length(definition) - length(replace(definition, original_guard, ''))) <> length(original_guard) then
    raise exception 'Package A manifest confirmation guard changed; review before applying';
  end if;
  definition := replace(definition, original_guard, replacement_guard);
  original_guard := $guard$'user', jsonb_build_object('id', v_actor_id, 'email', v_actor_email),$guard$;
  if (length(definition) - length(replace(definition, original_guard, ''))) <> length(original_guard) then
    raise exception 'Package A manifest identity shape changed; review before applying';
  end if;
  definition := replace(definition, original_guard, $guard$
    'user', jsonb_build_object(
      'id', v_actor_id,
      'email', (select case when users.email_confirmed_at is not null then lower(btrim(users.email)) else '' end from auth.users users where users.id = v_actor_id),
      'phone', (select case when users.phone_confirmed_at is not null then public.voiceup_normalize_universal_identifier('phone', users.phone) end from auth.users users where users.id = v_actor_id),
      'permanentAccountId', (select account.account_id from public.voiceup_accounts account where account.auth_user_id = v_actor_id)
    ),$guard$);
  execute definition;

  function_oid := to_regprocedure('public.voiceup_read_owned_supporter_dashboard(uuid)');
  if function_oid is null then raise exception 'Package A requires the existing owner dashboard'; end if;
  definition := pg_get_functiondef(function_oid);
  original_guard := $guard$if not found or v_email_confirmed_at is null then$guard$;
  if (length(definition) - length(replace(definition, original_guard, ''))) <> length(original_guard) then
    raise exception 'Package A dashboard confirmation guard changed; review before applying';
  end if;
  execute replace(definition, original_guard, replacement_guard);
end;
$account_access$;

-- Bridge established ownership only. LEFT JOINs retain missing prerequisites so
-- they fail closed instead of silently omitting required historical links.
-- The registry, not mutable embedded campaign JSON, defines the canonical slug.
do $historical_ownership_bridge$
declare
  required_link record;
begin
  for required_link in
    select ownership.workspace_id, ownership.campaign_id, ownership.supporter_id,
      ownership.auth_user_id, ownership.claimed_at, account.account_id,
      registry.normalized_slug
    from public.voiceup_supporter_accounts ownership
    left join public.voiceup_accounts account
      on account.auth_user_id = ownership.auth_user_id
    left join public.voiceup_campaign_identity_registry registry
      on registry.workspace_id = ownership.workspace_id
      and registry.campaign_id = ownership.campaign_id
    order by ownership.workspace_id, ownership.campaign_id, ownership.supporter_id
  loop
    if required_link.account_id is null then
      raise exception 'Package A historical owner account missing; manual resolution required';
    end if;
    if required_link.normalized_slug is null then
      raise exception 'Package A historical campaign registry entry missing; manual resolution required';
    end if;

    insert into public.voiceup_account_supporter_links (
      account_id, workspace_id, campaign_id, supporter_id,
      historical_campaign_slug, linked_at, linked_by_auth_user_id
    ) values (
      required_link.account_id, required_link.workspace_id, required_link.campaign_id,
      required_link.supporter_id, required_link.normalized_slug, required_link.claimed_at,
      required_link.auth_user_id
    ) on conflict do nothing;

    -- Both unique keys must resolve to this exact established owner and signer.
    -- DO NOTHING preserves existing link IDs/timestamps; this assertion prevents
    -- it from hiding conflicting ownership, including concurrent insertions.
    if not exists (
      select 1 from public.voiceup_account_supporter_links link
      where link.account_id = required_link.account_id
        and link.workspace_id = required_link.workspace_id
        and link.campaign_id = required_link.campaign_id
        and link.supporter_id = required_link.supporter_id
        and link.historical_campaign_slug = required_link.normalized_slug
    ) then
      raise exception 'Package A historical owner conflict; manual resolution required';
    end if;
  end loop;
end;
$historical_ownership_bridge$;

notify pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261208010000_supporter_claim_phone_identity.sql cd0a364745cf5c6fe16e72981e200bd44d1b219ebbc34840681e3864d9815a09
-- A187.105R: canonical signing keys and protected, country-qualified claim evidence.

CREATE OR REPLACE FUNCTION public.voiceup_normalize_public_phone(raw_phone text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $function$
DECLARE
  trimmed text := btrim(coalesce(raw_phone, ''));
  digits text := regexp_replace(trimmed, '[^0-9]', '', 'g');
BEGIN
  IF trimmed !~ '^\+?[0-9][0-9 ().-]*$' THEN RETURN NULL; END IF;
  IF left(trimmed, 1) = '+' THEN
    IF digits !~ '^[1-9][0-9]{7,14}$'
      OR (left(digits, 2) = '91' AND digits !~ '^91[6-9][0-9]{9}$') THEN RETURN NULL; END IF;
    RETURN '+' || digits;
  END IF;
  IF digits ~ '^0[6-9][0-9]{9}$' THEN RETURN '+91' || substr(digits, 2); END IF;
  IF digits ~ '^91[6-9][0-9]{9}$' THEN RETURN '+' || digits; END IF;
  IF digits ~ '^[6-9][0-9]{9}$' THEN RETURN '+91' || digits; END IF;
  IF digits ~ '^[0-9]{8,15}$' THEN RETURN digits; END IF;
  RETURN NULL;
END;
$function$;

-- Native Auth stores E.164 digits without '+'. Require the caller to check
-- phone_confirmed_at. Never infer a country from a bare Indian-local shape.
CREATE FUNCTION public.voiceup_claim_auth_phone_identity(raw_phone text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE
    WHEN btrim(raw_phone) ~ '^\+[1-9][0-9]{7,14}$'
      THEN public.voiceup_normalize_public_phone(btrim(raw_phone))
    WHEN btrim(raw_phone) ~ '^[1-9][0-9]{7,14}$'
      AND btrim(raw_phone) !~ '^[6-9][0-9]{9}$'
      THEN public.voiceup_normalize_public_phone('+' || btrim(raw_phone))
  END
$function$;
REVOKE ALL ON FUNCTION public.voiceup_claim_auth_phone_identity(text) FROM public, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.voiceup_claim_auth_phone_identity(text) TO postgres;

-- Comparison keys can recognize a historical duplicate, but an unqualified
-- record must not be opened by a newly country-qualified OTP challenge.
CREATE FUNCTION public.voiceup_public_signer_access_phone(p_signer jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
  SELECT CASE WHEN left(btrim(p_signer ->> 'phone'), 1) = '+'
    THEN public.voiceup_normalize_public_phone(p_signer ->> 'phone') END
$function$;
REVOKE ALL ON FUNCTION public.voiceup_public_signer_access_phone(jsonb) FROM public, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.voiceup_public_signer_access_phone(jsonb) TO postgres;

-- No backfill from workspace JSON. A null value means no trusted phone
-- identity was captured when the exact supporter and challenge were bound.
ALTER TABLE public.voiceup_signing_creation_provenance
  ADD COLUMN phone_identity_hash text CHECK (phone_identity_hash ~ '^[0-9a-f]{64}$');

-- Replace reviewed fragments in the deployed RPCs and retain their existing
-- grants, workspace/grant locks, email predicates, and transaction boundaries.
DO $a187105r$
DECLARE
  patch record;
  definition text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    (
      'public.mutate_voiceup_public_participation(text,text,text,text,text,text,text,jsonb,jsonb)',
      $old$    v_supporter_id := v_signer ->> 'id';
    v_idempotency :=$old$,
      $new$    if v_signer is not null
      and public.voiceup_public_signer_access_phone(v_signer) is distinct from v_phone then
      raise exception using errcode = '23505', message = 'voiceup:campaign_phone_duplicate';
    end if;
    v_supporter_id := v_signer ->> 'id';
    v_idempotency :=$new$
    ),
    (
      'public.mutate_voiceup_public_participation(text,text,text,text,text,text,text,jsonb,jsonb)',
      $old$        workspace_id, campaign_id, supporter_id, challenge_token_hash
      ) values (
        p_workspace_id, p_campaign_id, v_supporter_id,
        encode(digest(p_verification_token, 'sha256'), 'hex')
      );$old$,
      $new$        workspace_id, campaign_id, supporter_id, challenge_token_hash, phone_identity_hash
      ) values (
        p_workspace_id, p_campaign_id, v_supporter_id,
        encode(digest(p_verification_token, 'sha256'), 'hex'),
        case when left(v_phone, 1) = '+' then encode(digest(v_phone, 'sha256'), 'hex') end
      );$new$
    ),
    (
      'public.voiceup_issue_supporter_account_claim_grant(text,text,text,text)',
      $old$  v_phone := public.voiceup_normalize_public_phone(coalesce(v_signer ->> 'canonicalPhone', v_signer ->> 'phone'));
  if v_phone is not null then
    v_phone_hash := encode(digest(v_phone, 'sha256'), 'hex');
  end if;$old$,
      $new$  select proof.phone_identity_hash into v_phone_hash
  from public.voiceup_signing_creation_provenance proof
  where proof.workspace_id = p_workspace_id and proof.campaign_id = p_campaign_id
    and proof.supporter_id = p_supporter_id
    and proof.completed_signing_hash = encode(digest(
        p_workspace_id || ':' || p_campaign_id || ':' || p_signing_idempotency_key, 'sha256'), 'hex');$new$
    ),
    (
      'public.voiceup_issue_supporter_account_claim_grant(text,text,text,text)',
      $old$  v_phone text;$old$,
      $new$  -- Phone identity comes from protected signing provenance.$new$
    ),
    (
      'public.voiceup_claim_supporter_account(text)',
      $old$public.voiceup_normalize_public_phone(users.phone), users.phone_confirmed_at$old$,
      $new$public.voiceup_claim_auth_phone_identity(users.phone), users.phone_confirmed_at$new$
    ),
    (
      'public.voiceup_claim_supporter_account(text)',
      $old$      and v_grant.phone_hash = encode(digest(public.voiceup_normalize_public_phone(coalesce(v_signer ->> 'canonicalPhone', v_signer ->> 'phone')), 'sha256'), 'hex'), false))$old$,
      $new$      and exists (
        select 1 from public.voiceup_signing_creation_provenance proof
        where proof.workspace_id = v_grant.workspace_id and proof.campaign_id = v_grant.campaign_id
          and proof.supporter_id = v_grant.supporter_id and proof.completed_at is not null
          and proof.completed_signing_hash = v_grant.signing_proof_hash
          and proof.phone_identity_hash = v_grant.phone_hash
      ), false))$new$
    ),
    (
      'public.voiceup_submit_participation_request(text,text,text,text,text,text,jsonb,jsonb)',
      $old$coalesce(
      nullif(signer_item ->> 'canonicalPhone', ''),
      public.voiceup_normalize_public_phone(signer_item ->> 'phone')
    ) = v_phone$old$,
      $new$public.voiceup_public_signer_access_phone(signer_item) = v_phone$new$
    ),
    (
      'public.voiceup_read_own_participation_requests(text,text,text,text,text)',
      $old$coalesce(
      nullif(signer_item ->> 'canonicalPhone', ''),
      public.voiceup_normalize_public_phone(signer_item ->> 'phone')
    ) = v_phone$old$,
      $new$public.voiceup_public_signer_access_phone(signer_item) = v_phone$new$
    )
  ) AS replacements(signature, old_text, new_text)
  LOOP
    definition := replace(pg_get_functiondef(patch.signature::regprocedure), chr(13) || chr(10), chr(10));
    IF length(definition) - length(replace(definition, patch.old_text, '')) <> length(patch.old_text) THEN
      RAISE EXCEPTION 'A187.105R reviewed fragment does not match once in %', patch.signature;
    END IF;
    EXECUTE replace(definition, patch.old_text, patch.new_text);
  END LOOP;
END;
$a187105r$;

-- BEGIN REVIEWED SOURCE 20261208020000_campaignos_account_activation_retry.sql 44fd3fafa95e4cacf54267158a128b559081e87fe99a0c74514b632b7bf7acd9

alter table public.voiceup_accounts
  add column if not exists password_finalization_attempt_id uuid,
  add column if not exists password_finalization_write_transaction bigint,
  add column if not exists password_finalization_write_attempt_id uuid,
  add column if not exists password_finalization_write_reserved_at timestamptz;

-- The provider carries this short-lived reservation into its Auth update. The
-- Auth transaction checks it before persisting a password, even after a timeout.
create function public.voiceup_begin_password_finalization(p_auth_user_id uuid)
returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_attempt uuid := gen_random_uuid();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  update public.voiceup_accounts a
  set password_finalization_reserved_at = clock_timestamp(),
      password_finalization_attempt_id = v_attempt,
      updated_at = clock_timestamp()
  where a.auth_user_id = p_auth_user_id
    and a.status = 'active'
    and (a.password_finalization_attempt_id is null
         or a.password_finalization_reserved_at < clock_timestamp() - interval '30 seconds')
    and exists (
      select 1 from auth.users u
      where u.id = a.auth_user_id
        and u.raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb
        and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
    );

  if not found then return null; end if;
  return v_attempt;
end;
$function$;

revoke all on function public.voiceup_begin_password_finalization(uuid) from public, anon, authenticated;
grant execute on function public.voiceup_begin_password_finalization(uuid) to service_role;

create function public.voiceup_guard_enrollment_password_update()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_token text := new.raw_app_meta_data ->> 'voiceup_enrollment_attempt';
  v_pending boolean := coalesce(old.raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb, false);
  v_password_changed boolean := new.encrypted_password is distinct from old.encrypted_password;
begin
  if v_token is not null then
    if new.raw_app_meta_data -> 'voiceup_enrollment_pending' is distinct from 'false'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;

    if v_pending and v_password_changed then
      -- Supports providers which persist password and metadata in one statement.
      update public.voiceup_accounts a
      set password_finalization_write_transaction = txid_current(),
          password_finalization_write_attempt_id = a.password_finalization_attempt_id,
          password_finalization_write_reserved_at = a.password_finalization_reserved_at,
          password_finalization_reserved_at = null,
          password_finalization_attempt_id = null,
          updated_at = clock_timestamp()
      where a.auth_user_id = old.id and a.status = 'active'
        and a.password_finalization_attempt_id::text = v_token
        and a.password_finalization_reserved_at >= clock_timestamp() - interval '30 seconds';
      if not found then
        raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
      end if;
    elsif not v_pending and not v_password_changed then
      -- GoTrue 2.194 writes password FIRST, then app metadata in the SAME
      -- transaction. The password trigger privately carries the exact reserved
      -- attempt to this second statement. Never authorize a new password here.
      perform 1 from public.voiceup_accounts a
      where a.auth_user_id = old.id and a.status = 'active'
        and a.password_finalization_write_transaction = txid_current()
        and a.password_finalization_write_attempt_id::text = v_token
        and a.password_finalization_write_reserved_at >= clock_timestamp() - interval '30 seconds'
      for update;
      if not found then
        raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
      end if;
    else
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;

    -- Ignore stale provider snapshots and any unrelated metadata changes in an
    -- enrollment request. Only the locked Auth row's current keys survive.
    new.raw_app_meta_data := jsonb_set(
      old.raw_app_meta_data - 'voiceup_enrollment_attempt',
      '{voiceup_enrollment_pending}', 'false'::jsonb
    );
  elsif v_pending and v_password_changed then
    -- Native authenticated recovery is still supported. For an enrollment
    -- worker, GoTrue's later metadata statement MUST carry the correct nonce;
    -- an invalid/stale nonce aborts its whole transaction, including this write.
    if new.raw_app_meta_data -> 'voiceup_enrollment_pending' is distinct from 'true'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;
    update public.voiceup_accounts a
    set password_finalization_write_transaction = txid_current(),
        password_finalization_write_attempt_id = a.password_finalization_attempt_id,
        password_finalization_write_reserved_at = a.password_finalization_reserved_at,
        password_finalization_reserved_at = null,
        password_finalization_attempt_id = null,
        updated_at = clock_timestamp()
    where a.auth_user_id = old.id and a.status = 'active';
    if not found then
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;
    new.raw_app_meta_data := jsonb_set(new.raw_app_meta_data, '{voiceup_enrollment_pending}', 'false'::jsonb);
  end if;
  return new;
end;
$function$;

revoke all on function public.voiceup_guard_enrollment_password_update() from public, anon, authenticated;

create trigger voiceup_guard_enrollment_password_update_trigger
before update of encrypted_password, raw_app_meta_data on auth.users
for each row execute function public.voiceup_guard_enrollment_password_update();

-- The proof may authorize only later statements of this exact transaction.
-- Remove it before commit; rollback restores both password and reservation.
create function public.voiceup_clear_enrollment_transaction_proof()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  update public.voiceup_accounts a
  set password_finalization_write_transaction = null,
      password_finalization_write_attempt_id = null,
      password_finalization_write_reserved_at = null
  where a.auth_user_id = new.id
    and a.password_finalization_write_transaction = txid_current();
  return null;
end;
$function$;
revoke all on function public.voiceup_clear_enrollment_transaction_proof() from public, anon, authenticated;
create constraint trigger voiceup_clear_enrollment_transaction_proof_trigger
after update on auth.users deferrable initially deferred
for each row execute function public.voiceup_clear_enrollment_transaction_proof();

-- A code is submitted to Auth only for the signed-in owner's pending change.
create function public.voiceup_has_pending_identifier_change(p_auth_user_id uuid, p_kind text, p_value text)
returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $function$
  select coalesce(auth.role(), '') = 'service_role' and exists (
    select 1 from auth.users u where u.id = p_auth_user_id and (
      (p_kind = 'email' and public.voiceup_normalize_universal_identifier('email', u.email_change) = p_value)
      or (p_kind = 'phone' and public.voiceup_normalize_universal_identifier('phone', u.phone_change) = p_value)
    )
  );
$function$;

revoke all on function public.voiceup_has_pending_identifier_change(uuid, text, text) from public, anon, authenticated;
grant execute on function public.voiceup_has_pending_identifier_change(uuid, text, text) to service_role;

notify pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261208030000_campaignos_dependent_authorization.sql 0db3a74d30aa49b9231cfefe80fd1bd8099415832879ec82764fe4237f036491

-- Provisioned principals enter this workflow through a trusted provider adapter.
-- Existing verified contact accounts cannot be converted into dependents.
create function public.voiceup_prepare_dependent_account(
  p_auth_user_id uuid, p_chosen_id text, p_referrer_account_id uuid
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_account public.voiceup_accounts%rowtype;
  v_chosen_id text := public.voiceup_normalize_universal_identifier('chosen_user_id', p_chosen_id);
begin
  if coalesce(auth.role(), '') <> 'service_role' or v_chosen_id is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied';
  end if;
  perform 1 from public.voiceup_accounts r
  where r.account_id = p_referrer_account_id and r.status = 'active' and r.auth_user_id <> p_auth_user_id
    and (r.referrer_approval_status = 'approved'
         or (r.referrer_approval_status = 'not_required'
             and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for share;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied'; end if;

  select a.* into v_account from public.voiceup_accounts a join auth.users u on u.id = a.auth_user_id
  where a.auth_user_id = p_auth_user_id and u.deleted_at is null
    and u.raw_app_meta_data -> 'voiceup_dependent_principal' = 'true'::jsonb
  for update of a;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied'; end if;

  if v_account.referrer_account_id = p_referrer_account_id and v_account.referrer_association_permanent
     and exists (select 1 from public.voiceup_account_identifiers i where i.account_id = v_account.account_id
       and i.identifier_kind = 'chosen_user_id' and i.normalized_value = v_chosen_id and i.active) then
    return v_account.account_id;
  end if;
  if v_account.referrer_account_id is not null or v_account.status <> 'active'
     or v_account.referrer_approval_status <> 'not_required'
     or v_account.promotion_eligible or v_account.gaupoints_eligible or v_account.certificate_download_eligible
     or exists (select 1 from public.voiceup_account_identifiers where account_id = v_account.account_id)
     or exists (select 1 from public.voiceup_account_supporter_links where account_id = v_account.account_id)
     or exists (select 1 from public.voiceup_supporter_accounts where auth_user_id = p_auth_user_id) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied';
  end if;

  insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value)
  values (v_account.account_id, 'chosen_user_id', v_chosen_id);
  update public.voiceup_accounts set referrer_account_id = p_referrer_account_id, referrer_association_permanent = true,
    referrer_approval_status = 'pending', status = 'suspended', updated_at = clock_timestamp()
  where account_id = v_account.account_id;
  return v_account.account_id;
end;
$$;

create function public.voiceup_decide_dependent_activation(p_dependent_id uuid, p_decision text)
returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_existing text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  select d.referrer_approval_status into v_existing
  from public.voiceup_accounts d join public.voiceup_accounts r on r.account_id = d.referrer_account_id
  where d.account_id = p_dependent_id and d.referrer_association_permanent
    and d.auth_user_id <> auth.uid() and r.auth_user_id = auth.uid() and r.status = 'active'
    and (r.referrer_approval_status = 'approved'
         or (r.referrer_approval_status = 'not_required'
             and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of d for share of r;
  if not found or v_existing not in ('pending', p_decision) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  if v_existing = 'pending' then
    update public.voiceup_accounts set referrer_approval_status = p_decision,
      status = case when p_decision = 'approved' then 'active' else 'closed' end,
      updated_at = clock_timestamp() where account_id = p_dependent_id;
  end if;
  return p_decision;
end;
$$;

create table public.voiceup_dependent_participations (
  participation_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null references public.voiceup_campaign_identity_registry(campaign_id) on delete restrict,
  consent_text text not null,
  submitted_at timestamptz not null default clock_timestamp(),
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'rejected')),
  decided_at timestamptz,
  unique (account_id, workspace_id, campaign_id),
  check ((decision = 'pending') = (decided_at is null))
);
alter table public.voiceup_dependent_participations enable row level security;
revoke all on public.voiceup_dependent_participations from public, anon, authenticated, service_role;

-- Until the contact-free verification adapter is available, only campaigns
-- explicitly permitting direct participation without a required contact can queue.
create function public.voiceup_submit_dependent_participation(
  p_workspace_id text, p_campaign_id text, p_consent_text text, p_consent_granted boolean
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_account_id uuid; v_consent text; v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null or p_consent_granted is distinct from true then
    raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
  end if;
  select a.account_id into v_account_id from public.voiceup_accounts a
  where a.auth_user_id = auth.uid() and a.status = 'active' and a.referrer_approval_status = 'approved'
    and a.referrer_association_permanent
  for share;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied'; end if;

  select i.campaign ->> 'consentText' into v_consent
  from public.voiceup_campaign_identity_registry c join public.voiceup_public_campaign_index i
    on i.campaign_id = c.campaign_id and i.workspace_id = c.workspace_id and lower(btrim(i.slug)) = c.normalized_slug
  where c.campaign_id = p_campaign_id and c.workspace_id = p_workspace_id
    and i.status = 'Published' and i.campaign -> 'screenOtpEnabled' = 'false'::jsonb
    and i.campaign -> 'smsOtpEnabled' = 'false'::jsonb
    and jsonb_typeof(i.campaign -> 'requiredFields') = 'array'
    and not ((i.campaign -> 'requiredFields') ?| array['phone', 'email']);
  if nullif(btrim(v_consent), '') is null or v_consent is distinct from p_consent_text then
    raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
  end if;

  insert into public.voiceup_dependent_participations (account_id, workspace_id, campaign_id, consent_text)
  values (v_account_id, p_workspace_id, p_campaign_id, v_consent)
  on conflict (account_id, workspace_id, campaign_id) do nothing;
  select participation_id into v_id from public.voiceup_dependent_participations
  where account_id = v_account_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id and consent_text = v_consent;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied'; end if;
  return v_id;
end;
$$;

create function public.voiceup_decide_dependent_participation(
  p_participation_id uuid, p_workspace_id text, p_campaign_id text, p_decision text
) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_existing text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  select p.decision into v_existing
  from public.voiceup_dependent_participations p
  join public.voiceup_accounts d on d.account_id = p.account_id
  join public.voiceup_accounts r on r.account_id = d.referrer_account_id
  where p.participation_id = p_participation_id and p.workspace_id = p_workspace_id and p.campaign_id = p_campaign_id
    and d.status = 'active' and d.referrer_approval_status = 'approved' and d.referrer_association_permanent
    and d.auth_user_id <> auth.uid() and r.auth_user_id = auth.uid() and r.status = 'active'
    and (r.referrer_approval_status = 'approved'
         or (r.referrer_approval_status = 'not_required'
             and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of p for share of d, r;
  if not found or v_existing not in ('pending', p_decision) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  if v_existing = 'pending' then
    update public.voiceup_dependent_participations set decision = p_decision, decided_at = clock_timestamp()
    where participation_id = p_participation_id;
  end if;
  return p_decision;
end;
$$;

-- A referrer decision never creates a signature, assigns its ownership, or
-- enables benefits. A verified canonical signer and the existing flags are
-- required before a consumer can rely on eligibility for an individual benefit.
create function public.voiceup_get_dependent_participation_eligibility(p_workspace_id text, p_campaign_id text)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public
as $$
  select coalesce((
    select jsonb_build_object('promotion',a.promotion_eligible,'gauPoints',a.gaupoints_eligible,
      'certificate',a.certificate_download_eligible)
    from public.voiceup_accounts a join public.voiceup_dependent_participations p on p.account_id = a.account_id
    where auth.role() = 'authenticated' and a.auth_user_id = auth.uid() and a.status = 'active'
      and a.referrer_approval_status = 'approved' and a.profile_completion_status = 'complete'
      and p.workspace_id = p_workspace_id and p.campaign_id = p_campaign_id and p.decision = 'approved'
      and exists (select 1 from public.voiceup_account_supporter_links l
        join public.voiceup_workspaces w on w.id = l.workspace_id
        cross join lateral jsonb_array_elements(coalesce(w.data -> 'signers','[]'::jsonb)) s
        where l.account_id = a.account_id and l.workspace_id = p.workspace_id and l.campaign_id = p.campaign_id
          and s ->> 'id' = l.supporter_id and s ->> 'campaignId' = l.campaign_id and s ->> 'status' = 'verified')
  ), '{"promotion":false,"gauPoints":false,"certificate":false}'::jsonb);
$$;

-- A queue exposes the chosen ID and public campaign scope needed for review.
-- It never returns the Auth principal, contact, profile, or consent contents.
create function public.voiceup_list_dependent_reviews(p_expected_auth_user_id uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public
as $$
  with referrer as (
    select r.account_id from public.voiceup_accounts r
    where auth.role() = 'authenticated' and r.auth_user_id = auth.uid()
      and r.auth_user_id = p_expected_auth_user_id and r.status = 'active'
      and (r.referrer_approval_status = 'approved'
           or (r.referrer_approval_status = 'not_required'
               and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  ),
  dependents as (
    select d.account_id, d.referrer_approval_status, d.status, i.normalized_value as chosen_id
    from referrer r join public.voiceup_accounts d on d.referrer_account_id = r.account_id
    join public.voiceup_account_identifiers i on i.account_id = d.account_id and i.identifier_kind = 'chosen_user_id' and i.active
    where d.referrer_association_permanent
  )
  select jsonb_build_object('activations', coalesce((
    select jsonb_agg(x.item order by x.chosen_id) from (
      select d.chosen_id, jsonb_build_object('accountId', d.account_id, 'chosenId', d.chosen_id) as item
      from dependents d where d.referrer_approval_status = 'pending' order by d.chosen_id limit 50
    ) x
  ), '[]'::jsonb), 'participations', coalesce((
    select jsonb_agg(x.item order by x.submitted_at, x.participation_id) from (
      select p.submitted_at, p.participation_id, jsonb_build_object(
        'id', p.participation_id, 'chosenId', d.chosen_id, 'workspaceId', p.workspace_id,
        'campaignId', p.campaign_id, 'campaignTitle', coalesce(i.campaign ->> 'title', p.campaign_id)) as item
      from dependents d join public.voiceup_dependent_participations p on p.account_id = d.account_id
      left join public.voiceup_public_campaign_index i on i.workspace_id = p.workspace_id and i.campaign_id = p.campaign_id
      where d.status = 'active' and d.referrer_approval_status = 'approved' and p.decision = 'pending'
      order by p.submitted_at, p.participation_id limit 50
    ) x
  ), '[]'::jsonb));
$$;

revoke all on function public.voiceup_prepare_dependent_account(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.voiceup_prepare_dependent_account(uuid,text,uuid) to service_role;
revoke all on function public.voiceup_decide_dependent_activation(uuid,text),
  public.voiceup_submit_dependent_participation(text,text,text,boolean),
  public.voiceup_decide_dependent_participation(uuid,text,text,text),
  public.voiceup_get_dependent_participation_eligibility(text,text),
  public.voiceup_list_dependent_reviews(uuid) from public, anon, service_role;
grant execute on function public.voiceup_decide_dependent_activation(uuid,text),
  public.voiceup_submit_dependent_participation(text,text,text,boolean),
  public.voiceup_decide_dependent_participation(uuid,text,text,text),
  public.voiceup_get_dependent_participation_eligibility(text,text),
  public.voiceup_list_dependent_reviews(uuid) to authenticated;

notify pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261208040000_business_os_auth_email_delivery.sql e7bd0aa043604c5ccdf06b37dae07144a428ad2f81414b1266301b54f62b6237

-- Deliberately NO auth.users FK or locks: GoTrue invokes HTTP hooks while its
-- user transaction can be open. A nested dependency on that row can deadlock.
-- No code, token hash, recipient address, message body or credential is stored.
create table public.voiceup_auth_email_deliveries (
  delivery_key text primary key check (delivery_key ~ '^[a-f0-9]{64}$'),
  payload_digest text not null check (payload_digest ~ '^[a-f0-9]{64}$'),
  sent boolean not null default false,
  lease_id uuid,
  leased_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((lease_id is null) = (leased_at is null))
);
alter table public.voiceup_auth_email_deliveries enable row level security;
revoke all on public.voiceup_auth_email_deliveries from public, anon, authenticated, service_role;

create function public.voiceup_reserve_auth_delivery(p_key text, p_digest text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_row public.voiceup_auth_email_deliveries%rowtype; v_lease uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_key !~ '^[a-f0-9]{64}$' or p_digest !~ '^[a-f0-9]{64}$'
     or p_key is null or p_digest is null then raise exception using errcode='42501', message='voiceup:auth_delivery_denied'; end if;
  insert into public.voiceup_auth_email_deliveries(delivery_key,payload_digest) values(p_key,p_digest) on conflict do nothing;
  select * into strict v_row from public.voiceup_auth_email_deliveries where delivery_key=p_key for update;
  if v_row.payload_digest <> p_digest then raise exception using errcode='42501', message='voiceup:auth_delivery_denied'; end if;
  if v_row.sent then return '{"status":"sent"}'::jsonb; end if;
  if v_row.leased_at > clock_timestamp()-interval '20 seconds' then return '{"status":"busy"}'::jsonb; end if;
  v_lease := gen_random_uuid();
  update public.voiceup_auth_email_deliveries set lease_id=v_lease, leased_at=clock_timestamp() where delivery_key=p_key;
  return jsonb_build_object('status','reserved','lease',v_lease);
end;
$$;
create function public.voiceup_finish_auth_delivery(p_key text, p_lease uuid, p_sent boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_sent is null then raise exception using errcode='42501', message='voiceup:auth_delivery_denied'; end if;
  update public.voiceup_auth_email_deliveries set sent=p_sent,lease_id=null,leased_at=null
  where delivery_key=p_key and lease_id=p_lease and not sent;
  return found;
end;
$$;
revoke all on function public.voiceup_reserve_auth_delivery(text,text), public.voiceup_finish_auth_delivery(text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.voiceup_reserve_auth_delivery(text,text), public.voiceup_finish_auth_delivery(text,uuid,boolean) to service_role;
notify pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261208050000_account_id_password_boundary.sql b952a78f592b2d2c468a185601b2b611c9a6674bd3be8baad868d2fa151d1989
-- Prepared only. Existing permanent UUIDs are the public Account IDs. No owner,
-- historical signer, phone key, earned benefit or password is rewritten.

do $$ begin
  if exists (select 1 from auth.users where lower(btrim(coalesce(email, ''))) ~ '@([a-z0-9-]+\.)*cp1-auth\.internal\.invalid$'
    or coalesce(raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
    or coalesce(raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)) then
    raise exception 'Existing internal principals require explicit evidence and endpoint review before this migration; no automatic conversion';
  end if;
end $$;

create function public.voiceup_is_internal_auth_email(p_email text)
returns boolean language sql immutable set search_path = pg_catalog
as $$ select coalesce(lower(btrim(p_email)) ~ '@([a-z0-9-]+\.)*cp1-auth\.internal\.invalid$', false) $$;

-- Bound resolver abuse per supplied UUID (including nonexistent UUIDs), without
-- a public account-existence endpoint. No password, address or session stored.
create table public.voiceup_account_password_attempts (
  account_id uuid primary key,
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table public.voiceup_account_password_attempts enable row level security;
revoke all on public.voiceup_account_password_attempts from public, anon, authenticated, service_role;

create function public.voiceup_admit_account_password_login(p_account_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_attempts integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_account_id is null then
    raise exception using errcode = '42501', message = 'voiceup:authentication_denied';
  end if;
  insert into public.voiceup_account_password_attempts(account_id, window_start, attempts)
  values (p_account_id, clock_timestamp(), 1)
  on conflict (account_id) do update set
    attempts = case when voiceup_account_password_attempts.window_start <= clock_timestamp() - interval '1 minute' then 1 else least(voiceup_account_password_attempts.attempts + 1, 31) end,
    window_start = case when voiceup_account_password_attempts.window_start <= clock_timestamp() - interval '1 minute' then clock_timestamp() else voiceup_account_password_attempts.window_start end
  returning attempts into v_attempts;
  return v_attempts <= 30;
end;
$$;

create function public.voiceup_resolve_account_password_login(p_account_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_result jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:authentication_denied';
  end if;
  select jsonb_build_object('authUserId', u.id,
    'kind', case when u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null then 'email' else 'phone' end,
    'value', case when u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null then lower(btrim(u.email)) else u.phone end)
  into v_result
  from public.voiceup_accounts a join auth.users u on u.id = a.auth_user_id
  where a.account_id = p_account_id and a.status = 'active' and a.referrer_approval_status = 'not_required'
    and u.deleted_at is null
    and not public.voiceup_is_internal_auth_email(u.email)
    and not coalesce(u.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
    and not coalesce(u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    and ((u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null)
      or (u.phone_confirmed_at is not null and nullif(btrim(u.phone), '') is not null));
  return v_result;
end;
$$;

-- Fail closed while internal-principal native endpoint and evidence consumers
-- are uncertified. There is deliberately no switch or exception to enable this
-- guard through client metadata, service API signup, or an environment typo.
-- Existing ordinary users and existing ownership records are not modified.
create function public.voiceup_guard_uncertified_internal_principal()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if public.voiceup_is_internal_auth_email(new.email)
     or public.voiceup_is_internal_auth_email(new.email_change)
     or coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
     or coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false) then
    raise exception using errcode = '42501', message = 'voiceup:internal_provisioning_not_certified';
  end if;
  return new;
end;
$$;
create trigger voiceup_guard_uncertified_internal_principal_trigger
before insert or update of email, email_change, raw_app_meta_data on auth.users
for each row execute function public.voiceup_guard_uncertified_internal_principal();

-- Permanent means permanent even for privileged application writers.
create function public.voiceup_preserve_account_principal()
returns trigger language plpgsql set search_path = pg_catalog
as $$ begin
  if new.account_id is distinct from old.account_id or new.auth_user_id is distinct from old.auth_user_id then
    raise exception using errcode = '23514', message = 'voiceup:permanent_account_change_denied';
  end if;
  return new;
end; $$;
create trigger voiceup_preserve_account_principal_trigger
before update of account_id, auth_user_id on public.voiceup_accounts
for each row execute function public.voiceup_preserve_account_principal();

revoke all on function public.voiceup_is_internal_auth_email(text),
 public.voiceup_guard_uncertified_internal_principal(), public.voiceup_preserve_account_principal(),
 public.voiceup_admit_account_password_login(uuid), public.voiceup_resolve_account_password_login(uuid)
 from public, anon, authenticated;
grant execute on function public.voiceup_is_internal_auth_email(text) to service_role;
grant execute on function public.voiceup_admit_account_password_login(uuid), public.voiceup_resolve_account_password_login(uuid) to service_role;

-- BEGIN REVIEWED SOURCE 20261209010000_cp1_dependent_internal_alias.sql 4da6f8190bc27ff9cc25222111dd5a0f7a8ea125b3ab4c240fc371e339c80f80
-- CP1-B/C: narrowly authorized contact-free dependent principals.
-- Prepared only. Auth remains the sole password/session authority.

create table public.voiceup_dependent_invitations (
  invitation_id uuid primary key default gen_random_uuid(),
  referrer_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  token_hash text not null unique check (length(token_hash) = 64),
  expires_at timestamptz not null,
  reserved_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (expires_at > created_at),
  check (consumed_at is null or reserved_at is not null)
);

create table public.voiceup_dependent_provisioning_reservations (
  reservation_id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique,
  invitation_id uuid not null references public.voiceup_dependent_invitations(invitation_id) on delete restrict,
  chosen_id text not null,
  internal_email text not null unique,
  secret_hash text not null check (length(secret_hash) = 64),
  auth_user_id uuid unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (expires_at > created_at),
  check (not (consumed_at is not null and cancelled_at is not null))
);

create unique index voiceup_dependent_active_invitation_unique
  on public.voiceup_dependent_provisioning_reservations(invitation_id) where cancelled_at is null;
create unique index voiceup_dependent_active_chosen_id_unique
  on public.voiceup_dependent_provisioning_reservations(chosen_id) where cancelled_at is null;

alter table public.voiceup_dependent_invitations enable row level security;
alter table public.voiceup_dependent_provisioning_reservations enable row level security;
revoke all on public.voiceup_dependent_invitations,
  public.voiceup_dependent_provisioning_reservations from public, anon, authenticated, service_role;

create function public.voiceup_issue_dependent_invitation(p_expected_auth_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_referrer uuid; v_token text := 'dep_inv_' || encode(extensions.gen_random_bytes(32), 'hex'); v_expiry timestamptz := clock_timestamp() + interval '30 minutes';
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_expected_auth_user_id is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_invitation_denied';
  end if;
  select a.account_id into v_referrer from public.voiceup_accounts a
  where a.auth_user_id = p_expected_auth_user_id and a.status = 'active'
    and (a.referrer_approval_status = 'approved'
      or (a.referrer_approval_status = 'not_required'
        and public.voiceup_has_confirmed_login_identifier(a.auth_user_id)))
  for share;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_invitation_denied'; end if;
  insert into public.voiceup_dependent_invitations(referrer_account_id, token_hash, expires_at)
  values(v_referrer, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_expiry);
  return jsonb_build_object('invitationToken', v_token, 'expiresAt', v_expiry);
end;
$$;

create function public.voiceup_reserve_dependent_provisioning(p_invitation_token text, p_chosen_id text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_invite public.voiceup_dependent_invitations%rowtype; v_chosen text; v_account uuid := gen_random_uuid();
  v_secret text := encode(extensions.gen_random_bytes(32), 'hex'); v_alias text; v_reservation uuid; v_expiry timestamptz := clock_timestamp() + interval '5 minutes';
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  v_chosen := public.voiceup_normalize_universal_identifier('chosen_user_id', p_chosen_id);
  if v_chosen is null or nullif(btrim(coalesce(p_invitation_token, '')), '') is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  select * into v_invite from public.voiceup_dependent_invitations
  where token_hash = encode(extensions.digest(p_invitation_token, 'sha256'), 'hex')
    and reserved_at is null and consumed_at is null and expires_at > clock_timestamp()
  for update;
  if not found or not exists (
    select 1 from public.voiceup_accounts r where r.account_id = v_invite.referrer_account_id
      and r.status = 'active' and (r.referrer_approval_status = 'approved'
        or (r.referrer_approval_status = 'not_required'
          and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  ) then raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied'; end if;
  if exists (select 1 from public.voiceup_account_identifiers where identifier_kind = 'chosen_user_id' and normalized_value = v_chosen and active)
     or exists (select 1 from public.voiceup_dependent_provisioning_reservations where chosen_id = v_chosen and cancelled_at is null) then
    raise exception using errcode = '23505', message = 'voiceup:dependent_provisioning_conflict';
  end if;
  v_alias := 'd-' || v_account::text || '@cp1-auth.internal.invalid';
  insert into public.voiceup_dependent_provisioning_reservations(
    account_id, invitation_id, chosen_id, internal_email, secret_hash, expires_at
  ) values (v_account, v_invite.invitation_id, v_chosen, v_alias, encode(extensions.digest(v_secret, 'sha256'), 'hex'), v_expiry)
  returning reservation_id into v_reservation;
  update public.voiceup_dependent_invitations set reserved_at = clock_timestamp() where invitation_id = v_invite.invitation_id;
  return jsonb_build_object('reservationId', v_reservation, 'reservationSecret', v_secret,
    'accountId', v_account, 'chosenId', v_chosen, 'internalEmail', v_alias, 'expiresAt', v_expiry);
end;
$$;

create function public.voiceup_cancel_dependent_provisioning(p_reservation_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_invitation uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied'; end if;
  update public.voiceup_dependent_provisioning_reservations set cancelled_at = clock_timestamp()
  where reservation_id = p_reservation_id and consumed_at is null and cancelled_at is null and auth_user_id is null
  returning invitation_id into v_invitation;
  if v_invitation is not null then
    update public.voiceup_dependent_invitations set reserved_at = null
    where invitation_id = v_invitation and consumed_at is null;
  end if;
end;
$$;

create function public.voiceup_get_dependent_provisioning_result(p_reservation_id uuid, p_reservation_secret text)
returns jsonb language sql stable security definer set search_path = pg_catalog, public
as $$
  select case when auth.role()='service_role' then (
    select jsonb_build_object('status','activation_pending','accountId',r.account_id,'chosenId',r.chosen_id)
    from public.voiceup_dependent_provisioning_reservations r
    where r.reservation_id=p_reservation_id
      and r.secret_hash=encode(extensions.digest(p_reservation_secret,'sha256'),'hex')
      and r.auth_user_id is not null and r.consumed_at is not null and r.cancelled_at is null
  ) else null end;
$$;

-- Replaces the CP1-B disabled-state fence with an exact reservation gate.
create or replace function public.voiceup_guard_uncertified_internal_principal()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_old_internal boolean := false; v_new_internal boolean; v_reservation uuid; v_account uuid; v_secret text;
begin
  if tg_op = 'UPDATE' then
    v_old_internal := public.voiceup_is_internal_auth_email(old.email)
      or coalesce(old.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);
  end if;
  v_new_internal := public.voiceup_is_internal_auth_email(new.email)
    or coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    or coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false);
  if not v_new_internal and not v_old_internal then return new; end if;
  if tg_op = 'UPDATE' then
    if not v_old_internal or new.email is distinct from old.email or nullif(btrim(coalesce(new.phone, '')), '') is not null
       or nullif(btrim(coalesce(new.email_change, '')), '') is not null
       or nullif(btrim(coalesce(new.phone_change, '')), '') is not null
       or new.encrypted_password is distinct from old.encrypted_password
       or new.raw_app_meta_data ->> 'voiceup_account_id' is distinct from old.raw_app_meta_data ->> 'voiceup_account_id'
       or new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id' is distinct from old.raw_app_meta_data ->> 'voiceup_dependent_reservation_id'
       or new.raw_app_meta_data -> 'voiceup_dependent_principal' is distinct from 'true'::jsonb
       or new.raw_app_meta_data -> 'voiceup_internal_principal' is distinct from 'true'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:dependent_identity_change_denied';
    end if;
    return new;
  end if;
  begin
    v_reservation := (new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id')::uuid;
    v_account := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    v_secret := new.raw_app_meta_data ->> 'voiceup_dependent_reservation_secret';
  exception when others then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end;
  if new.raw_app_meta_data -> 'voiceup_dependent_principal' is distinct from 'true'::jsonb
     or new.raw_app_meta_data -> 'voiceup_internal_principal' is distinct from 'true'::jsonb
     or nullif(btrim(coalesce(new.phone, '')), '') is not null or new.email_confirmed_at is null
     or not exists (select 1 from public.voiceup_dependent_provisioning_reservations r
       where r.reservation_id = v_reservation and r.account_id = v_account and r.internal_email = lower(btrim(new.email))
         and r.secret_hash = encode(extensions.digest(v_secret, 'sha256'), 'hex') and r.expires_at > clock_timestamp()
         and r.consumed_at is null and r.cancelled_at is null and r.auth_user_id is null) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  return new;
end;
$$;

-- Cover every native Auth mutation that could add a contact or replace the
-- provider credential. Password change/recovery remains disabled until a
-- separately approved dependent recovery design exists.
drop trigger if exists voiceup_guard_uncertified_internal_principal_trigger on auth.users;
create trigger voiceup_guard_uncertified_internal_principal_trigger
before insert or update of email,email_change,phone,phone_change,encrypted_password,raw_app_meta_data on auth.users
for each row execute function public.voiceup_guard_uncertified_internal_principal();

-- Internal aliases are never copied into the personal identifier registry.
create or replace function public.voiceup_sync_auth_user_account()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_account_id uuid; v_email text; v_phone text; v_internal boolean;
begin
  v_internal := public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);
  if v_internal then
    v_account_id := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    insert into public.voiceup_accounts(account_id, auth_user_id, updated_at)
    values (v_account_id, new.id, clock_timestamp())
    on conflict (auth_user_id) do update set updated_at = excluded.updated_at;
    if exists (select 1 from public.voiceup_account_identifiers where account_id = v_account_id and identifier_kind in ('email','phone')) then
      raise exception using errcode = '23514', message = 'voiceup:internal_contact_registry_denied';
    end if;
    return new;
  end if;
  insert into public.voiceup_accounts(auth_user_id, updated_at) values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at returning account_id into v_account_id;
  if v_account_id is null then select account_id into v_account_id from public.voiceup_accounts where auth_user_id = new.id; end if;
  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);
  update public.voiceup_account_identifiers set active=false, verified_at=null, updated_at=clock_timestamp()
  where account_id=v_account_id and active and ((identifier_kind='email' and normalized_value is distinct from v_email)
    or (identifier_kind='phone' and normalized_value is distinct from v_phone));
  if v_email is not null then
    if exists(select 1 from public.voiceup_account_identifiers where identifier_kind='email' and normalized_value=v_email and account_id<>v_account_id) then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
    insert into public.voiceup_account_identifiers(account_id,identifier_kind,normalized_value,verified_at,active,updated_at)
    values(v_account_id,'email',v_email,new.email_confirmed_at,true,clock_timestamp())
    on conflict(identifier_kind,normalized_value) do update set verified_at=excluded.verified_at,active=true,updated_at=excluded.updated_at
    where voiceup_account_identifiers.account_id=excluded.account_id;
    if not found then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
  end if;
  if v_phone is not null then
    if exists(select 1 from public.voiceup_account_identifiers where identifier_kind='phone' and normalized_value=v_phone and account_id<>v_account_id) then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
    insert into public.voiceup_account_identifiers(account_id,identifier_kind,normalized_value,verified_at,active,updated_at)
    values(v_account_id,'phone',v_phone,new.phone_confirmed_at,true,clock_timestamp())
    on conflict(identifier_kind,normalized_value) do update set verified_at=excluded.verified_at,active=true,updated_at=excluded.updated_at
    where voiceup_account_identifiers.account_id=excluded.account_id;
    if not found then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
  end if;
  return new;
end;
$$;

create function public.voiceup_finalize_dependent_principal()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_res public.voiceup_dependent_provisioning_reservations%rowtype; v_referrer uuid;
begin
  if not (public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)) then return new; end if;
  select * into v_res from public.voiceup_dependent_provisioning_reservations
  where reservation_id=(new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id')::uuid
    and account_id=(new.raw_app_meta_data ->> 'voiceup_account_id')::uuid
    and secret_hash=encode(extensions.digest(new.raw_app_meta_data ->> 'voiceup_dependent_reservation_secret','sha256'),'hex')
    and expires_at>clock_timestamp() and consumed_at is null and cancelled_at is null and auth_user_id is null
  for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_provisioning_denied'; end if;
  select i.referrer_account_id into v_referrer from public.voiceup_dependent_invitations i
  where i.invitation_id=v_res.invitation_id and i.reserved_at is not null and i.consumed_at is null for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_provisioning_denied'; end if;
  insert into public.voiceup_account_identifiers(account_id,identifier_kind,normalized_value)
  values(v_res.account_id,'chosen_user_id',v_res.chosen_id);
  update public.voiceup_accounts set referrer_account_id=v_referrer,referrer_association_permanent=true,
    referrer_approval_status='pending',status='suspended',updated_at=clock_timestamp()
  where account_id=v_res.account_id and auth_user_id=new.id and status='active' and referrer_account_id is null;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_provisioning_denied'; end if;
  update public.voiceup_dependent_provisioning_reservations set auth_user_id=new.id,consumed_at=clock_timestamp()
  where reservation_id=v_res.reservation_id;
  update public.voiceup_dependent_invitations set consumed_at=clock_timestamp() where invitation_id=v_res.invitation_id;
  update auth.users set raw_app_meta_data=(raw_app_meta_data - 'voiceup_dependent_reservation_secret')
  where id=new.id;
  return new;
end;
$$;

drop trigger if exists zz_voiceup_finalize_dependent_principal_trigger on auth.users;
create trigger zz_voiceup_finalize_dependent_principal_trigger after insert on auth.users
for each row execute function public.voiceup_finalize_dependent_principal();

create or replace function public.voiceup_guard_dependent_identity()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare v_user uuid := case when tg_op='DELETE' then old.user_id else new.user_id end; v_email text; v_dependent boolean;
begin
  select lower(btrim(u.email)), public.voiceup_is_internal_auth_email(u.email)
    and coalesce(u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb,false)
  into v_email,v_dependent from auth.users u where u.id=v_user;
  if not coalesce(v_dependent,false) then return case when tg_op='DELETE' then old else new end; end if;
  if tg_op='INSERT' and new.provider='email' and lower(btrim(new.provider_id))=v_email
     and not exists(select 1 from auth.identities i where i.user_id=v_user) then return new; end if;
  raise exception using errcode='42501',message='voiceup:dependent_identity_link_denied';
end;
$$;

do $$ begin
  if to_regclass('auth.identities') is not null then
    execute 'drop trigger if exists voiceup_guard_dependent_identity_trigger on auth.identities';
    execute 'create trigger voiceup_guard_dependent_identity_trigger before insert or update or delete on auth.identities for each row execute function public.voiceup_guard_dependent_identity()';
  end if;
end $$;

-- Ordinary Account IDs retain their unchanged native password. Approved
-- dependents resolve only to the reserved alias and require the server-keyed
-- provider credential produced by the Edge boundary.
create or replace function public.voiceup_resolve_account_password_login(p_account_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_result jsonb;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='voiceup:authentication_denied'; end if;
  select jsonb_build_object('authUserId',u.id,'kind','email','value',lower(btrim(u.email)),'passwordMode','dependent_peppered')
  into v_result from public.voiceup_accounts a join auth.users u on u.id=a.auth_user_id
  join public.voiceup_dependent_provisioning_reservations r on r.account_id=a.account_id and r.auth_user_id=u.id and r.consumed_at is not null and r.cancelled_at is null
  where a.account_id=p_account_id and a.status='active' and a.referrer_approval_status='approved' and a.referrer_association_permanent
    and u.deleted_at is null and public.voiceup_is_internal_auth_email(u.email)
    and u.raw_app_meta_data @> '{"voiceup_dependent_principal":true,"voiceup_internal_principal":true}'::jsonb;
  if v_result is not null then return v_result; end if;
  select jsonb_build_object('authUserId',u.id,
    'kind',case when u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null then 'email' else 'phone' end,
    'value',case when u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null then lower(btrim(u.email)) else u.phone end,
    'passwordMode','native') into v_result
  from public.voiceup_accounts a join auth.users u on u.id=a.auth_user_id
  where a.account_id=p_account_id and a.status='active' and a.referrer_approval_status='not_required' and u.deleted_at is null
    and not public.voiceup_is_internal_auth_email(u.email)
    and not coalesce(u.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb,false)
    and ((u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null)
      or (u.phone_confirmed_at is not null and nullif(btrim(u.phone),'') is not null));
  return v_result;
end;
$$;

create function public.voiceup_get_dependent_account_manifest(p_expected_auth_user_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, public
as $$
  select jsonb_build_object('authUserId',a.auth_user_id,'accountId',a.account_id,'chosenId',i.normalized_value,
    'status',a.status,'approvalStatus',a.referrer_approval_status,'profileComplete',a.profile_completion_status='complete',
    'participations',coalesce((select jsonb_agg(jsonb_build_object('id',p.participation_id,'workspaceId',p.workspace_id,
      'campaignId',p.campaign_id,'decision',p.decision)
      order by p.submitted_at desc) from public.voiceup_dependent_participations p where p.account_id=a.account_id),'[]'::jsonb))
  from public.voiceup_accounts a join public.voiceup_account_identifiers i on i.account_id=a.account_id
    and i.identifier_kind='chosen_user_id' and i.active
  join auth.users u on u.id=a.auth_user_id
  where auth.role()='authenticated' and auth.uid()=p_expected_auth_user_id and a.auth_user_id=auth.uid()
    and public.voiceup_is_internal_auth_email(u.email) and u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb;
$$;

revoke all on function public.voiceup_issue_dependent_invitation(uuid),
  public.voiceup_reserve_dependent_provisioning(text,text), public.voiceup_cancel_dependent_provisioning(uuid),
  public.voiceup_get_dependent_provisioning_result(uuid,text) from public,anon,authenticated;
grant execute on function public.voiceup_issue_dependent_invitation(uuid),
  public.voiceup_reserve_dependent_provisioning(text,text), public.voiceup_cancel_dependent_provisioning(uuid),
  public.voiceup_get_dependent_provisioning_result(uuid,text) to service_role;
revoke all on function public.voiceup_get_dependent_account_manifest(uuid) from public,anon,service_role;
grant execute on function public.voiceup_get_dependent_account_manifest(uuid) to authenticated;

notify pgrst,'reload schema';

-- BEGIN REVIEWED SOURCE 20261209020000_cp1_dependent_canonical_participation.sql c7ffc9547f6c63510913c9a7617c951daa1384d53dcf7d1231c849d35b825779
-- CP1-C/D: approved dependent participation becomes one canonical signer
-- atomically. Pending/rejected rows never enter canonical campaign state.

alter table public.voiceup_dependent_participations
  add column profile jsonb not null default '{}'::jsonb,
  add column canonical_supporter_id text,
  add column canonical_applied_at timestamptz,
  add constraint voiceup_dependent_participation_canonical_shape check (
    (canonical_supporter_id is null and canonical_applied_at is null)
    or (decision = 'approved' and canonical_supporter_id is not null and canonical_applied_at is not null)
  ),
  add constraint voiceup_dependent_participation_profile_object check (jsonb_typeof(profile) = 'object');

create unique index voiceup_dependent_participation_supporter_unique
  on public.voiceup_dependent_participations(workspace_id, campaign_id, canonical_supporter_id)
  where canonical_supporter_id is not null;

create function public.voiceup_submit_dependent_participation_v2(
  p_campaign_id text, p_campaign_slug text, p_consent_text text,
  p_consent_granted boolean, p_profile jsonb
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_account_id uuid; v_workspace_id text; v_campaign jsonb; v_consent text; v_id uuid;
  v_required text; v_key text; v_value jsonb; v_profile jsonb := coalesce(p_profile, '{}'::jsonb);
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null
     or p_consent_granted is distinct from true or jsonb_typeof(v_profile) <> 'object'
     or octet_length(v_profile::text) > 8192 then
    raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
  end if;
  select a.account_id into v_account_id from public.voiceup_accounts a
  join auth.users u on u.id = a.auth_user_id
  where a.auth_user_id = auth.uid() and a.status = 'active'
    and a.referrer_approval_status = 'approved' and a.referrer_association_permanent
    and public.voiceup_is_internal_auth_email(u.email)
    and u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb
  for share of a;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied'; end if;

  select i.workspace_id, i.campaign, i.campaign ->> 'consentText'
    into v_workspace_id, v_campaign, v_consent
  from public.voiceup_campaign_identity_registry c
  join public.voiceup_public_campaign_index i on i.campaign_id = c.campaign_id
    and i.workspace_id = c.workspace_id and lower(btrim(i.slug)) = c.normalized_slug
  where c.campaign_id = p_campaign_id and c.normalized_slug = lower(btrim(p_campaign_slug))
    and i.status = 'Published'
    and i.campaign ->> 'status' = 'Published'
    and i.campaign ->> 'id' = c.campaign_id
    and lower(btrim(i.campaign ->> 'slug')) = c.normalized_slug
  for share of i;
  if not found or nullif(btrim(v_consent), '') is null or v_consent is distinct from p_consent_text
     or v_campaign -> 'screenOtpEnabled' is distinct from 'false'::jsonb
     or v_campaign -> 'smsOtpEnabled' is distinct from 'false'::jsonb
     or jsonb_typeof(v_campaign -> 'requiredFields') is distinct from 'array'
     or (v_campaign -> 'requiredFields') ?| array['phone','email'] then
    raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
  end if;

  -- CP1 geography containment: do not accept free-text geography as eligibility proof.
  if coalesce(v_campaign->>'signerLocationRestrictionLevel','none') <> 'none'
     or coalesce(((select data from public.voiceup_workspaces where id=v_workspace_id)) #>> '{organization,locationGovernance,lockLevel}','none') <> 'none'
     or (nullif(btrim(v_campaign->>'country'),'') is not null
         and coalesce(v_campaign->>'campaignScope','local') <> 'global')
     or (v_campaign->'requiredFields') ?| array['country','state','district','block','panchayat'] then
    raise exception using errcode='42501',message='voiceup:dependent_geography_requires_canonical_flow';
  end if;

  for v_key, v_value in select key, value from jsonb_each(v_profile) loop
    if not (v_key = any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or jsonb_typeof(v_value) <> 'string' or length(btrim(v_value #>> '{}')) > 500 then
      raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
    end if;
  end loop;
  for v_required in select value #>> '{}' from jsonb_array_elements(v_campaign -> 'requiredFields') loop
    if v_required is null or not (v_required = any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or nullif(btrim(v_profile ->> v_required), '') is null then
      raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
    end if;
  end loop;

  insert into public.voiceup_dependent_participations(account_id,workspace_id,campaign_id,consent_text,profile)
  values(v_account_id,v_workspace_id,p_campaign_id,v_consent,v_profile)
  on conflict(account_id,workspace_id,campaign_id) do update
    set consent_text=excluded.consent_text,profile=excluded.profile,submitted_at=clock_timestamp()
    where voiceup_dependent_participations.decision='pending';
  select participation_id into v_id from public.voiceup_dependent_participations
  where account_id=v_account_id and workspace_id=v_workspace_id and campaign_id=p_campaign_id
    and consent_text=v_consent and profile=v_profile;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  return v_id;
end;
$$;

create or replace function public.voiceup_decide_dependent_participation(
  p_participation_id uuid, p_workspace_id text, p_campaign_id text, p_decision text
) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_part public.voiceup_dependent_participations%rowtype; v_dependent public.voiceup_accounts%rowtype;
  v_campaign jsonb; v_workspace jsonb; v_signers jsonb; v_signer jsonb; v_supporter_id text;
  v_slug text; v_chosen text; v_consent text; v_required text; v_now timestamptz := clock_timestamp();
  v_metrics jsonb; v_target integer; v_audit jsonb; v_audit_logs jsonb;
begin
  if coalesce(auth.role(),'') <> 'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved','rejected') then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  select p.* into v_part
  from public.voiceup_dependent_participations p
  join public.voiceup_accounts d on d.account_id=p.account_id
  join public.voiceup_accounts r on r.account_id=d.referrer_account_id
  where p.participation_id=p_participation_id and p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id
    and d.status='active' and d.referrer_approval_status='approved' and d.referrer_association_permanent
    and d.auth_user_id<>auth.uid() and r.auth_user_id=auth.uid() and r.status='active'
    and (r.referrer_approval_status='approved' or (r.referrer_approval_status='not_required'
      and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of p for share of d,r;
  if not found or v_part.decision not in ('pending',p_decision) then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  select * into strict v_dependent from public.voiceup_accounts where account_id=v_part.account_id;
  if v_part.decision=p_decision then return p_decision; end if;
  if p_decision='rejected' then
    update public.voiceup_dependent_participations set decision='rejected',decided_at=v_now
    where participation_id=p_participation_id;
    return p_decision;
  end if;

  -- Match the canonical public writer's lock order: workspace before index.
  select data into v_workspace from public.voiceup_workspaces where id=p_workspace_id for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_decision_denied'; end if;
  select i.campaign,i.slug,i.campaign->>'consentText' into v_campaign,v_slug,v_consent
  from public.voiceup_public_campaign_index i
  join public.voiceup_campaign_identity_registry c on c.workspace_id=i.workspace_id
    and c.campaign_id=i.campaign_id and c.normalized_slug=lower(btrim(i.slug))
  where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and i.status='Published'
    and i.campaign ->> 'status' = 'Published'
    and i.campaign ->> 'id' = c.campaign_id
    and lower(btrim(i.campaign ->> 'slug')) = c.normalized_slug
  for update of i;
  if not found or nullif(btrim(v_consent), '') is null
     or v_consent is distinct from v_part.consent_text
     or v_campaign->'screenOtpEnabled' is distinct from 'false'::jsonb
     or v_campaign->'smsOtpEnabled' is distinct from 'false'::jsonb
     or jsonb_typeof(v_campaign->'requiredFields') is distinct from 'array'
     or (v_campaign->'requiredFields') ?| array['phone','email'] then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  -- CP1 geography containment: do not accept free-text geography as eligibility proof.
  if coalesce(v_campaign->>'signerLocationRestrictionLevel','none') <> 'none'
     or coalesce((v_workspace) #>> '{organization,locationGovernance,lockLevel}','none') <> 'none'
     or (nullif(btrim(v_campaign->>'country'),'') is not null
         and coalesce(v_campaign->>'campaignScope','local') <> 'global')
     or (v_campaign->'requiredFields') ?| array['country','state','district','block','panchayat'] then
    raise exception using errcode='42501',message='voiceup:dependent_geography_requires_canonical_flow';
  end if;

  for v_required in select value #>> '{}' from jsonb_array_elements(v_campaign->'requiredFields') loop
    if v_required is null or not (v_required=any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or nullif(btrim(v_part.profile->>v_required),'') is null then
      raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
    end if;
  end loop;

  v_signers := coalesce(v_workspace->'signers','[]'::jsonb);
  if jsonb_typeof(v_signers)<>'array' then raise exception using errcode='23514',message='voiceup:canonical_state_invalid'; end if;
  if exists(select 1 from jsonb_array_elements(v_signers) s where s->>'campaignId'=p_campaign_id
      and s->>'dependentAccountId'=v_part.account_id::text) then
    raise exception using errcode='23505',message='voiceup:dependent_canonical_conflict';
  end if;
  -- Enforce the existing public signing capacity rules under the workspace lock.
  if coalesce((v_campaign ->> 'maxSignersAllowed')::integer, 0) > 0
    and (
      select count(*)
      from jsonb_array_elements(v_signers) existing
      where existing ->> 'campaignId' = p_campaign_id
        and (
          coalesce(existing ->> 'supportSubmittedAt', '') <> ''
          or (existing ->> 'source' = 'online' and existing ->> 'status' = 'verified')
        )
    ) >= (v_campaign ->> 'maxSignersAllowed')::integer
  then
    raise exception using errcode = '22023', message = 'voiceup:campaign_limit_reached';
  end if;

  if coalesce((v_workspace #>> '{organization,monthlySignatureLimit}')::integer, 0)
      + coalesce((v_workspace #>> '{organization,bonusSignatureCredits}')::integer, 0) > 0
    and (
      select count(*)
      from jsonb_array_elements(v_signers) monthly_signer
      where left(coalesce(monthly_signer ->> 'supportSubmittedAt', monthly_signer ->> 'signedAt', ''), 7)
        = to_char(v_now, 'YYYY-MM')
    ) >= coalesce((v_workspace #>> '{organization,monthlySignatureLimit}')::integer, 0)
      + coalesce((v_workspace #>> '{organization,bonusSignatureCredits}')::integer, 0)
  then
    raise exception using errcode = '22023', message = 'voiceup:monthly_limit_reached';
  end if;

  select normalized_value into v_chosen from public.voiceup_account_identifiers
    where account_id=v_part.account_id and identifier_kind='chosen_user_id' and active for share;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_decision_denied'; end if;

  v_supporter_id := 'sig-dep-'||replace(gen_random_uuid()::text,'-','');
  v_signer := jsonb_strip_nulls(v_part.profile || jsonb_build_object(
    'id',v_supporter_id,'campaignId',p_campaign_id,
    'name',coalesce(nullif(btrim(v_part.profile->>'name'),''),v_chosen),
    'phone','','email','','canonicalPhone','',
    'otpVerified',false,'phoneOwnershipVerified',false,'emailOwnershipVerified',false,
    'verificationMethod','dependent_referrer_approval','dependentAccountId',v_part.account_id,
    'source','online','status','verified','createdAt',v_now,'signedAt',v_now,
    'supportSubmittedAt',v_now,'profileUpdatedAt',v_now,
    'consentAccepted',true,'consentTextSnapshot',v_part.consent_text,
    'consentVersion','dependent-referrer-v1','consentAcceptedAt',v_part.submitted_at,
    'consentSource','dependent_account','consentCampaignId',p_campaign_id,
    'consentWorkspaceId',p_workspace_id,
    'consents',jsonb_build_object('campaignSupport',jsonb_build_object(
      'granted',true,'recordedAt',v_part.submitted_at,'version','dependent-referrer-v1',
      'captureSource','dependent_account','campaignId',p_campaign_id,'supporterId',v_supporter_id))
  ));
  v_signers := jsonb_build_array(v_signer)||v_signers;
  select jsonb_build_object(
    'total',count(*) filter(where s->>'campaignId'=p_campaign_id),
    'verified',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'),
    'pending',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='pending'),
    'duplicates',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='duplicate'),
    'online',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source'='online'),
    'scanned',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source'='scan'),
    'digitalSupporters',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'
      and (s->>'source'='online' or coalesce(s->>'digitalSupportedAt','')<>'')),
    'paperRecordsDigitised',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source' in ('scan','field')),
    'verifiedSupporters',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'),
    'activeGeographyCoverage',count(distinct concat_ws('|',s->>'stateId',s->>'state',s->>'districtId',s->>'district'))
      filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'
        and coalesce(s->>'stateId',s->>'state','')<>'')
  ) into v_metrics from jsonb_array_elements(v_signers) s;
  v_target:=greatest(coalesce((v_campaign->>'maxSignersAllowed')::integer,0),coalesce((v_campaign->>'goal')::integer,0));
  v_metrics:=v_metrics||jsonb_build_object(
    'paperRecordsReceived',greatest(coalesce((v_metrics->>'paperRecordsDigitised')::integer,0),(
      select count(*) from jsonb_array_elements(coalesce(v_workspace->'scanItems','[]'::jsonb)) x where x->>'campaignId'=p_campaign_id)),
    'paperRecordsPending',(select count(*) from jsonb_array_elements(coalesce(v_workspace->'scanItems','[]'::jsonb)) x
      where x->>'campaignId'=p_campaign_id and x->>'status'='Needs review'),
    'progress',case when v_target>0 then least(100,round((v_metrics->>'verified')::numeric*100/v_target)) else 0 end);
  v_audit:=jsonb_build_object('id','audit-'||replace(gen_random_uuid()::text,'-',''),
    'action','dependent_participation.approved','campaignId',p_campaign_id,'supporterId',v_supporter_id,
    'createdAt',v_now,'source','dependent_referrer_approval');
  select coalesce(jsonb_agg(item order by ordinality),'[]'::jsonb) into v_audit_logs
  from jsonb_array_elements(jsonb_build_array(v_audit)||coalesce(v_workspace->'auditLogs','[]'::jsonb))
    with ordinality as bounded(item,ordinality) where ordinality<=500;
  update public.voiceup_workspaces set data=v_workspace||jsonb_build_object(
    'signers',v_signers,
    'auditLogs',v_audit_logs
  ),updated_at=v_now where id=p_workspace_id;
  update public.voiceup_public_campaign_index set metrics=coalesce(metrics,'{}'::jsonb)||v_metrics,updated_at=v_now
    where workspace_id=p_workspace_id and campaign_id=p_campaign_id;
  insert into public.voiceup_account_supporter_links(account_id,workspace_id,campaign_id,supporter_id,historical_campaign_slug,linked_by_auth_user_id)
  values(v_part.account_id,p_workspace_id,p_campaign_id,v_supporter_id,v_slug,v_dependent.auth_user_id);
  update public.voiceup_accounts set profile_completion_status='complete',updated_at=v_now where account_id=v_part.account_id;
  update public.voiceup_dependent_participations set decision='approved',decided_at=v_now,
    canonical_supporter_id=v_supporter_id,canonical_applied_at=v_now where participation_id=p_participation_id;
  return p_decision;
end;
$$;

create or replace function public.voiceup_get_dependent_account_manifest(p_expected_auth_user_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,public
as $$
  select jsonb_build_object('authUserId',a.auth_user_id,'accountId',a.account_id,'chosenId',i.normalized_value,
    'status',a.status,'approvalStatus',a.referrer_approval_status,'profileComplete',a.profile_completion_status='complete',
    'participations',coalesce((select jsonb_agg(jsonb_build_object('id',p.participation_id,'workspaceId',p.workspace_id,
      'campaignId',p.campaign_id,'decision',p.decision,'canonicalSupporterId',p.canonical_supporter_id)
      order by p.submitted_at desc) from public.voiceup_dependent_participations p where p.account_id=a.account_id),'[]'::jsonb))
  from public.voiceup_accounts a join public.voiceup_account_identifiers i on i.account_id=a.account_id
    and i.identifier_kind='chosen_user_id' and i.active join auth.users u on u.id=a.auth_user_id
  where auth.role()='authenticated' and auth.uid()=p_expected_auth_user_id and a.auth_user_id=auth.uid()
    and public.voiceup_is_internal_auth_email(u.email) and u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb;
$$;

revoke all on function public.voiceup_submit_dependent_participation_v2(text,text,text,boolean,jsonb) from public,anon,service_role;
grant execute on function public.voiceup_submit_dependent_participation_v2(text,text,text,boolean,jsonb) to authenticated;

-- Retire the pre-profile submission endpoint; all new requests must use v2.
revoke all on function public.voiceup_submit_dependent_participation(text,text,text,boolean)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';

-- BEGIN REVIEWED SOURCE 20261209030000_cp1_fix_07b_dependent_canonical_geography.sql abd95a2f171cdbc6738b2dafc420ff599410974be04c0ca60061e439e4afc562
-- CP1 FIX-07B: canonical dependent geography selection, validation, policy
-- enforcement and signer projection. Browser location data remains a claim;
-- only the active Location Platform dataset can produce persisted identity.

alter table public.voiceup_dependent_participations
  add column location_reference jsonb,
  add constraint voiceup_dependent_participation_location_object check (
    location_reference is null or jsonb_typeof(location_reference) = 'object'
  );

create function public.voiceup_cp1_location_level_rank(p_level text)
returns integer language sql immutable security invoker set search_path=pg_catalog
as $$
  select case p_level
    when 'none' then 0 when 'state' then 1 when 'district' then 2
    when 'block' then 3 when 'panchayat' then 4 else -1 end;
$$;

create function public.voiceup_cp1_location_snapshot_for_level(p_reference jsonb, p_level text)
returns jsonb language sql immutable security invoker set search_path=pg_catalog
as $$
  select node
  from jsonb_array_elements(coalesce(p_reference->'lineageSnapshot','[]'::jsonb)||jsonb_build_array(p_reference)) node
  where node->>'level'=p_level
  limit 1;
$$;

create function public.voiceup_cp1_location_contains_node(p_reference jsonb, p_node_id text)
returns boolean language sql immutable security invoker set search_path=pg_catalog
as $$
  select coalesce(exists(
    select 1
    from jsonb_array_elements(coalesce(p_reference->'lineageSnapshot','[]'::jsonb)||jsonb_build_array(p_reference)) node
    where node->>'canonicalNodeId'=p_node_id
  ),false);
$$;

create function public.voiceup_cp1_project_dependent_location_profile(p_profile jsonb, p_reference jsonb)
returns jsonb language plpgsql immutable security invoker set search_path=pg_catalog
as $$
declare v_result jsonb:=coalesce(p_profile,'{}'::jsonb)-'country'-'state'-'district'-'block'-'panchayat';
  v_country text; v_state text; v_district text; v_block text; v_panchayat text;
begin
  if p_reference is null then return v_result; end if;
  select
    max(node->>'labelSnapshot') filter(where node->>'level'='country'),
    max(node->>'labelSnapshot') filter(where node->>'level'='state'),
    max(node->>'labelSnapshot') filter(where node->>'level'='district'),
    max(node->>'labelSnapshot') filter(where node->>'level'='block'
      or node->>'entityKind' in ('municipality','municipal_corporation','nagar_panchayat',
        'notified_area_council','town_panchayat','other_local_body')),
    max(node->>'labelSnapshot') filter(where node->>'entityKind'='gram_panchayat' or node->>'level'='ward')
  into v_country,v_state,v_district,v_block,v_panchayat
  from jsonb_array_elements(coalesce(p_reference->'lineageSnapshot','[]'::jsonb)||jsonb_build_array(p_reference)) node;
  return v_result||jsonb_strip_nulls(jsonb_build_object(
    'country',v_country,'state',v_state,'district',v_district,'block',v_block,'panchayat',v_panchayat));
end;
$$;

create function public.voiceup_cp1_enforce_dependent_geography(
  p_campaign jsonb, p_workspace jsonb, p_candidate jsonb
) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_campaign_level text:=coalesce(p_campaign->>'signerLocationRestrictionLevel','none');
  v_org_level text:=coalesce(p_workspace#>>'{organization,locationGovernance,lockLevel}','none');
  v_effective_level text; v_scope_claim jsonb; v_scope jsonb; v_scope_node jsonb; v_trusted jsonb;
  v_geography_mode text; v_is_global boolean; v_required boolean; v_locked_country text;
begin
  if public.voiceup_cp1_location_level_rank(v_campaign_level)<0
     or public.voiceup_cp1_location_level_rank(v_org_level)<0 then
    raise exception using errcode='42501',message='voiceup:dependent_geography_policy_invalid';
  end if;
  v_geography_mode:=coalesce(nullif(p_campaign->>'geographyMode',''),
    case when nullif(btrim(p_campaign->>'country'),'') is not null
      and lower(btrim(p_campaign->>'country'))<>'india' then 'global' else 'india_detailed' end);
  v_is_global:=v_geography_mode='global';
  if v_is_global then v_org_level:='none'; end if;
  if public.voiceup_cp1_location_level_rank(v_org_level)>public.voiceup_cp1_location_level_rank(v_campaign_level) then
    v_effective_level:=v_org_level;
    v_scope_claim:=p_workspace#>'{organization,locationGovernance,locationReference}';
  else
    v_effective_level:=v_campaign_level;
    v_scope_claim:=p_campaign->'locationReference';
  end if;
  v_locked_country:=case when v_is_global
      and coalesce(p_campaign->>'campaignScope','local')<>'global'
    then nullif(btrim(p_campaign->>'country'),'') else null end;
  v_required:=v_effective_level<>'none'
    or (p_campaign->'requiredFields') ?| array['country','state','district','block','panchayat']
    or v_locked_country is not null;
  if p_candidate is null or p_candidate='null'::jsonb then
    if v_required then
      raise exception using errcode='42501',message='voiceup:dependent_canonical_geography_required';
    end if;
    return null;
  end if;

  -- Rebuild the browser claim from the active canonical dataset. This rejects
  -- forged labels/ancestry, inactive nodes and stale dataset versions.
  v_trusted:=public.voiceup_validate_persisted_location_reference_v1(p_candidate);
  if v_locked_country is not null and lower(btrim(coalesce(
      public.voiceup_cp1_location_snapshot_for_level(v_trusted,'country')->>'labelSnapshot',''
    )))<>lower(v_locked_country) then
    raise exception using errcode='42501',message='voiceup:dependent_geography_out_of_scope';
  end if;
  if v_effective_level<>'none' then
    if v_scope_claim is null or v_scope_claim='null'::jsonb then
      raise exception using errcode='42501',message='voiceup:dependent_geography_policy_invalid';
    end if;
    v_scope:=public.voiceup_validate_persisted_location_reference_v1(v_scope_claim);
    v_scope_node:=public.voiceup_cp1_location_snapshot_for_level(v_scope,v_effective_level);
    if v_scope_node is null
       or v_scope->>'authority' is distinct from v_trusted->>'authority'
       or v_scope->>'sourceDataset' is distinct from v_trusted->>'sourceDataset'
       or v_scope->>'datasetVersion' is distinct from v_trusted->>'datasetVersion'
       or not public.voiceup_cp1_location_contains_node(v_trusted,v_scope_node->>'canonicalNodeId') then
      raise exception using errcode='42501',message='voiceup:dependent_geography_out_of_scope';
    end if;
  end if;
  return v_trusted;
end;
$$;

revoke all on function public.voiceup_cp1_location_level_rank(text) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_location_snapshot_for_level(jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_location_contains_node(jsonb,text) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_project_dependent_location_profile(jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.voiceup_cp1_enforce_dependent_geography(jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.voiceup_submit_dependent_participation_v3(
  p_campaign_id text, p_campaign_slug text, p_consent_text text,
  p_consent_granted boolean, p_profile jsonb, p_location_reference jsonb default null
) returns uuid
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_account_id uuid; v_workspace_id text; v_workspace jsonb; v_campaign jsonb; v_consent text; v_id uuid;
  v_required text; v_key text; v_value jsonb; v_profile jsonb:=coalesce(p_profile,'{}'::jsonb);
  v_location jsonb; v_existing_location jsonb;
begin
  if coalesce(auth.role(),'')<>'authenticated' or auth.uid() is null
     or p_consent_granted is distinct from true or jsonb_typeof(v_profile)<>'object'
     or octet_length(v_profile::text)>8192 then
    raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
  end if;
  select a.account_id into v_account_id from public.voiceup_accounts a
  join auth.users u on u.id=a.auth_user_id
  where a.auth_user_id=auth.uid() and a.status='active'
    and a.referrer_approval_status='approved' and a.referrer_association_permanent
    and public.voiceup_is_internal_auth_email(u.email)
    and u.raw_app_meta_data@>'{"voiceup_dependent_principal":true}'::jsonb
  for share of a;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;

  select c.workspace_id into v_workspace_id from public.voiceup_campaign_identity_registry c
  where c.campaign_id=p_campaign_id and c.normalized_slug=lower(btrim(p_campaign_slug));
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  select data into v_workspace from public.voiceup_workspaces where id=v_workspace_id for share;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  select i.campaign,i.campaign->>'consentText' into v_campaign,v_consent
  from public.voiceup_public_campaign_index i
  join public.voiceup_campaign_identity_registry c on i.campaign_id=c.campaign_id
    and i.workspace_id=c.workspace_id and lower(btrim(i.slug))=c.normalized_slug
  where c.campaign_id=p_campaign_id and c.normalized_slug=lower(btrim(p_campaign_slug))
    and i.status='Published' and i.campaign->>'status'='Published'
    and i.campaign->>'id'=c.campaign_id and lower(btrim(i.campaign->>'slug'))=c.normalized_slug
  for share of i;
  if not found or nullif(btrim(v_consent),'') is null or v_consent is distinct from p_consent_text
     or v_campaign->'screenOtpEnabled' is distinct from 'false'::jsonb
     or v_campaign->'smsOtpEnabled' is distinct from 'false'::jsonb
     or jsonb_typeof(v_campaign->'requiredFields') is distinct from 'array'
     or (v_campaign->'requiredFields') ?| array['phone','email'] then
    raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
  end if;

  for v_key,v_value in select key,value from jsonb_each(v_profile) loop
    if not (v_key=any(array['name','address','postalCode']))
       or jsonb_typeof(v_value)<>'string' or length(btrim(v_value#>>'{}'))>500 then
      raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
    end if;
  end loop;
  v_location:=public.voiceup_cp1_enforce_dependent_geography(v_campaign,v_workspace,p_location_reference);
  v_profile:=public.voiceup_cp1_project_dependent_location_profile(v_profile,v_location);
  for v_required in select value#>>'{}' from jsonb_array_elements(v_campaign->'requiredFields') loop
    if v_required is null or not (v_required=any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or nullif(btrim(v_profile->>v_required),'') is null then
      raise exception using errcode='42501',message='voiceup:dependent_participation_denied';
    end if;
  end loop;

  select location_reference into v_existing_location from public.voiceup_dependent_participations
  where account_id=v_account_id and workspace_id=v_workspace_id and campaign_id=p_campaign_id for update;
  insert into public.voiceup_dependent_participations(
    account_id,workspace_id,campaign_id,consent_text,profile,location_reference
  ) values(v_account_id,v_workspace_id,p_campaign_id,v_consent,v_profile,v_location)
  on conflict(account_id,workspace_id,campaign_id) do update set
    consent_text=excluded.consent_text,
    profile=excluded.profile,
    location_reference=case
      when (voiceup_dependent_participations.location_reference-'validation')
        is not distinct from (excluded.location_reference-'validation')
      then voiceup_dependent_participations.location_reference else excluded.location_reference end,
    submitted_at=case
      when voiceup_dependent_participations.consent_text is not distinct from excluded.consent_text
       and voiceup_dependent_participations.profile is not distinct from excluded.profile
       and (voiceup_dependent_participations.location_reference-'validation')
         is not distinct from (excluded.location_reference-'validation')
      then voiceup_dependent_participations.submitted_at else clock_timestamp() end
  where voiceup_dependent_participations.decision='pending';
  select participation_id into v_id from public.voiceup_dependent_participations
  where account_id=v_account_id and workspace_id=v_workspace_id and campaign_id=p_campaign_id
    and consent_text=v_consent and profile=v_profile
    and (location_reference-'validation') is not distinct from (v_location-'validation');
  if not found then raise exception using errcode='42501',message='voiceup:dependent_participation_denied'; end if;
  return v_id;
end;
$$;

create or replace function public.voiceup_decide_dependent_participation(
  p_participation_id uuid,p_workspace_id text,p_campaign_id text,p_decision text
) returns text
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_part public.voiceup_dependent_participations%rowtype; v_dependent public.voiceup_accounts%rowtype;
  v_campaign jsonb; v_workspace jsonb; v_location jsonb; v_profile jsonb; v_signers jsonb; v_signer jsonb; v_supporter_id text;
  v_slug text; v_chosen text; v_consent text; v_required text; v_now timestamptz:=clock_timestamp();
  v_metrics jsonb; v_target integer; v_audit jsonb; v_audit_logs jsonb;
begin
  if coalesce(auth.role(),'')<>'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved','rejected') then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  select p.* into v_part from public.voiceup_dependent_participations p
  join public.voiceup_accounts d on d.account_id=p.account_id
  join public.voiceup_accounts r on r.account_id=d.referrer_account_id
  where p.participation_id=p_participation_id and p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id
    and d.status='active' and d.referrer_approval_status='approved' and d.referrer_association_permanent
    and d.auth_user_id<>auth.uid() and r.auth_user_id=auth.uid() and r.status='active'
    and (r.referrer_approval_status='approved' or (r.referrer_approval_status='not_required'
      and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of p for share of d,r;
  if not found or v_part.decision not in ('pending',p_decision) then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  select * into strict v_dependent from public.voiceup_accounts where account_id=v_part.account_id;
  if v_part.decision=p_decision then return p_decision; end if;
  if p_decision='rejected' then
    update public.voiceup_dependent_participations set decision='rejected',decided_at=v_now
    where participation_id=p_participation_id;
    return p_decision;
  end if;

  -- Preserve canonical public-writer lock order and re-read both policies.
  select data into v_workspace from public.voiceup_workspaces where id=p_workspace_id for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_decision_denied'; end if;
  select i.campaign,i.slug,i.campaign->>'consentText' into v_campaign,v_slug,v_consent
  from public.voiceup_public_campaign_index i
  join public.voiceup_campaign_identity_registry c on c.workspace_id=i.workspace_id
    and c.campaign_id=i.campaign_id and c.normalized_slug=lower(btrim(i.slug))
  where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and i.status='Published'
    and i.campaign->>'status'='Published' and i.campaign->>'id'=c.campaign_id
    and lower(btrim(i.campaign->>'slug'))=c.normalized_slug
  for update of i;
  if not found or nullif(btrim(v_consent),'') is null or v_consent is distinct from v_part.consent_text
     or v_campaign->'screenOtpEnabled' is distinct from 'false'::jsonb
     or v_campaign->'smsOtpEnabled' is distinct from 'false'::jsonb
     or jsonb_typeof(v_campaign->'requiredFields') is distinct from 'array'
     or (v_campaign->'requiredFields') ?| array['phone','email'] then
    raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
  end if;
  v_location:=public.voiceup_cp1_enforce_dependent_geography(v_campaign,v_workspace,v_part.location_reference);
  v_profile:=public.voiceup_cp1_project_dependent_location_profile(v_part.profile,v_location);
  for v_required in select value#>>'{}' from jsonb_array_elements(v_campaign->'requiredFields') loop
    if v_required is null or not (v_required=any(array['name','address','postalCode','country','state','district','block','panchayat']))
       or nullif(btrim(v_profile->>v_required),'') is null then
      raise exception using errcode='42501',message='voiceup:dependent_decision_denied';
    end if;
  end loop;

  v_signers:=coalesce(v_workspace->'signers','[]'::jsonb);
  if jsonb_typeof(v_signers)<>'array' then raise exception using errcode='23514',message='voiceup:canonical_state_invalid'; end if;
  if exists(select 1 from jsonb_array_elements(v_signers) s where s->>'campaignId'=p_campaign_id
      and s->>'dependentAccountId'=v_part.account_id::text) then
    raise exception using errcode='23505',message='voiceup:dependent_canonical_conflict';
  end if;
  if coalesce((v_campaign->>'maxSignersAllowed')::integer,0)>0 and (
      select count(*) from jsonb_array_elements(v_signers) existing
      where existing->>'campaignId'=p_campaign_id and (
        coalesce(existing->>'supportSubmittedAt','')<>'' or (existing->>'source'='online' and existing->>'status'='verified')
      ))>=(v_campaign->>'maxSignersAllowed')::integer then
    raise exception using errcode='22023',message='voiceup:campaign_limit_reached';
  end if;
  if coalesce((v_workspace#>>'{organization,monthlySignatureLimit}')::integer,0)
      +coalesce((v_workspace#>>'{organization,bonusSignatureCredits}')::integer,0)>0 and (
      select count(*) from jsonb_array_elements(v_signers) monthly_signer
      where left(coalesce(monthly_signer->>'supportSubmittedAt',monthly_signer->>'signedAt',''),7)=to_char(v_now,'YYYY-MM')
    )>=coalesce((v_workspace#>>'{organization,monthlySignatureLimit}')::integer,0)
      +coalesce((v_workspace#>>'{organization,bonusSignatureCredits}')::integer,0) then
    raise exception using errcode='22023',message='voiceup:monthly_limit_reached';
  end if;
  select normalized_value into v_chosen from public.voiceup_account_identifiers
  where account_id=v_part.account_id and identifier_kind='chosen_user_id' and active for share;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_decision_denied'; end if;

  v_supporter_id:='sig-dep-'||replace(gen_random_uuid()::text,'-','');
  v_signer:=jsonb_strip_nulls(v_profile||jsonb_build_object(
    'locationReference',v_location,'id',v_supporter_id,'campaignId',p_campaign_id,
    'name',coalesce(nullif(btrim(v_profile->>'name'),''),v_chosen),
    'phone','','email','','canonicalPhone','',
    'otpVerified',false,'phoneOwnershipVerified',false,'emailOwnershipVerified',false,
    'verificationMethod','dependent_referrer_approval','dependentAccountId',v_part.account_id,
    'source','online','status','verified','createdAt',v_now,'signedAt',v_now,
    'supportSubmittedAt',v_now,'profileUpdatedAt',v_now,
    'consentAccepted',true,'consentTextSnapshot',v_part.consent_text,
    'consentVersion','dependent-referrer-v1','consentAcceptedAt',v_part.submitted_at,
    'consentSource','dependent_account','consentCampaignId',p_campaign_id,
    'consentWorkspaceId',p_workspace_id,
    'consents',jsonb_build_object('campaignSupport',jsonb_build_object(
      'granted',true,'recordedAt',v_part.submitted_at,'version','dependent-referrer-v1',
      'captureSource','dependent_account','campaignId',p_campaign_id,'supporterId',v_supporter_id))));
  v_signers:=jsonb_build_array(v_signer)||v_signers;
  select jsonb_build_object(
    'total',count(*) filter(where s->>'campaignId'=p_campaign_id),
    'verified',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'),
    'pending',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='pending'),
    'duplicates',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='duplicate'),
    'online',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source'='online'),
    'scanned',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source'='scan'),
    'digitalSupporters',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'
      and (s->>'source'='online' or coalesce(s->>'digitalSupportedAt','')<>'')),
    'paperRecordsDigitised',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'source' in ('scan','field')),
    'verifiedSupporters',count(*) filter(where s->>'campaignId'=p_campaign_id and s->>'status'='verified'),
    'activeGeographyCoverage',count(distinct concat_ws('|',s#>>'{locationReference,authority}',
      s#>>'{locationReference,sourceDataset}',s#>>'{locationReference,datasetVersion}',
      s#>>'{locationReference,canonicalNodeId}')) filter(where s->>'campaignId'=p_campaign_id
        and s->>'status'='verified' and s#>>'{locationReference,verificationState}'='canonical_verified')
  ) into v_metrics from jsonb_array_elements(v_signers) s;
  v_target:=greatest(coalesce((v_campaign->>'maxSignersAllowed')::integer,0),coalesce((v_campaign->>'goal')::integer,0));
  v_metrics:=v_metrics||jsonb_build_object(
    'paperRecordsReceived',greatest(coalesce((v_metrics->>'paperRecordsDigitised')::integer,0),(
      select count(*) from jsonb_array_elements(coalesce(v_workspace->'scanItems','[]'::jsonb)) x where x->>'campaignId'=p_campaign_id)),
    'paperRecordsPending',(select count(*) from jsonb_array_elements(coalesce(v_workspace->'scanItems','[]'::jsonb)) x
      where x->>'campaignId'=p_campaign_id and x->>'status'='Needs review'),
    'progress',case when v_target>0 then least(100,round((v_metrics->>'verified')::numeric*100/v_target)) else 0 end);
  v_audit:=jsonb_build_object('id','audit-'||replace(gen_random_uuid()::text,'-',''),
    'action','dependent_participation.approved','campaignId',p_campaign_id,'supporterId',v_supporter_id,
    'createdAt',v_now,'source','dependent_referrer_approval');
  select coalesce(jsonb_agg(item order by ordinality),'[]'::jsonb) into v_audit_logs
  from jsonb_array_elements(jsonb_build_array(v_audit)||coalesce(v_workspace->'auditLogs','[]'::jsonb))
    with ordinality as bounded(item,ordinality) where ordinality<=500;
  update public.voiceup_workspaces set data=v_workspace||jsonb_build_object('signers',v_signers,'auditLogs',v_audit_logs),
    updated_at=v_now where id=p_workspace_id;
  update public.voiceup_public_campaign_index set metrics=coalesce(metrics,'{}'::jsonb)||v_metrics,updated_at=v_now
    where workspace_id=p_workspace_id and campaign_id=p_campaign_id;
  insert into public.voiceup_account_supporter_links(
    account_id,workspace_id,campaign_id,supporter_id,historical_campaign_slug,linked_by_auth_user_id
  ) values(v_part.account_id,p_workspace_id,p_campaign_id,v_supporter_id,v_slug,v_dependent.auth_user_id);
  update public.voiceup_accounts set profile_completion_status='complete',updated_at=v_now where account_id=v_part.account_id;
  update public.voiceup_dependent_participations set decision='approved',decided_at=v_now,
    profile=v_profile,location_reference=v_location,canonical_supporter_id=v_supporter_id,canonical_applied_at=v_now
    where participation_id=p_participation_id;
  return p_decision;
end;
$$;

revoke all on function public.voiceup_submit_dependent_participation_v3(text,text,text,boolean,jsonb,jsonb)
  from public,anon,service_role;
grant execute on function public.voiceup_submit_dependent_participation_v3(text,text,text,boolean,jsonb,jsonb)
  to authenticated;
revoke all on function public.voiceup_submit_dependent_participation_v2(text,text,text,boolean,jsonb)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';

-- BEGIN REVIEWED SOURCE 20261210100000_campaignos_persisted_studio_editor.sql 2d8dbf816a616e8ac485419446f040a1939ed16b8bc7cf03f284554c5d5b7027
-- Persist working revisions separately from the effective public configuration.

alter table public.voiceup_campaign_studio_revisions
  add column cp2_base_checksum text check (cp2_base_checksum ~ '^[0-9a-f]{64}$');

create function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb
language sql immutable
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'title', coalesce(p_campaign->>'title', ''),
    'description', coalesce(p_campaign->>'description', ''),
    'appealContent', coalesce(p_campaign->>'appealContent', ''),
    'consentText', coalesce(p_campaign->>'consentText', ''),
    'screenOtpEnabled', p_campaign->'screenOtpEnabled',
    'smsOtpEnabled', p_campaign->'smsOtpEnabled'
  );
$$;

create function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean
language sql immutable
set search_path = pg_catalog
as $$
  select coalesce(
    jsonb_typeof(p_configuration) = 'object'
    and p_configuration = jsonb_build_object(
      'title', p_configuration->'title', 'description', p_configuration->'description',
      'appealContent', p_configuration->'appealContent', 'consentText', p_configuration->'consentText',
      'screenOtpEnabled', p_configuration->'screenOtpEnabled', 'smsOtpEnabled', p_configuration->'smsOtpEnabled')
    and jsonb_typeof(p_configuration->'title') = 'string'
    and char_length(p_configuration->>'title') <= 200
    and jsonb_typeof(p_configuration->'description') = 'string'
    and char_length(p_configuration->>'description') <= 12000
    and jsonb_typeof(p_configuration->'appealContent') = 'string'
    and char_length(p_configuration->>'appealContent') <= 12000
    and jsonb_typeof(p_configuration->'consentText') = 'string'
    and char_length(p_configuration->>'consentText') <= 12000
    and jsonb_typeof(p_configuration->'screenOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'smsOtpEnabled') in ('boolean', 'null'), false);
$$;

create function public.voiceup_campaign_studio_editor_state(p_workspace_id text, p_campaign_id text)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  v_campaign jsonb;
  v_revisions jsonb;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select c.value into strict v_campaign
    from public.voiceup_workspaces w
    cross join lateral jsonb_array_elements(w.data->'campaigns') c
    where w.id = p_workspace_id and c.value->>'id' = p_campaign_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', history.id, 'sequence', history.sequence, 'status', history.status,
    'checksum', history.checksum, 'createdAt', history.created_at,
    'configuration', history.snapshot->'configuration'
  ) order by history.sequence desc), '[]'::jsonb) into v_revisions
  from (
    select id, sequence, status, checksum, created_at, snapshot
    from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 30
  ) history;

  return jsonb_build_object('current', public.voiceup_campaign_studio_configuration(v_campaign),
    'currentChecksum', public.voiceup_campaign_studio_snapshot_checksum(public.voiceup_campaign_studio_configuration(v_campaign)),
    'verificationLocked', coalesce(jsonb_typeof(v_campaign->'studioPolicy') = 'object', false),
    'published', v_campaign->>'status' = 'Published',
    'revisions', v_revisions);
end;
$$;

create function public.voiceup_campaign_studio_editor_save(
  p_workspace_id text, p_campaign_id text, p_expected_revision_id uuid,
  p_expected_current_checksum text, p_configuration jsonb, p_restore_revision_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_editor jsonb;
  v_current_checksum text;
  v_configuration jsonb;
  v_snapshot jsonb;
  v_previous uuid;
  v_sequence bigint;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  perform 1 from public.voiceup_workspaces where id = p_workspace_id for update;
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  v_current_checksum := v_editor->>'currentChecksum';
  v_previous := (v_editor #>> '{revisions,0,id}')::uuid;
  if p_expected_revision_id is distinct from v_previous or p_expected_current_checksum is distinct from v_current_checksum then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;

  if p_restore_revision_id is null then
    v_configuration := p_configuration;
  else
    select snapshot->'configuration' into v_configuration from public.voiceup_campaign_studio_revisions
      where id = p_restore_revision_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and cp2_base_checksum is not null and published_at is not null;
    if not found or p_configuration is not null then
      raise exception using errcode = '22023', message = 'campaign_studio_restore_invalid';
    end if;
  end if;

  if not public.voiceup_campaign_studio_validate_configuration(v_configuration) then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  if v_editor->'verificationLocked' = 'true'::jsonb and (
    v_configuration->'screenOtpEnabled' is distinct from v_editor #> '{current,screenOtpEnabled}'
    or v_configuration->'smsOtpEnabled' is distinct from v_editor #> '{current,smsOtpEnabled}'
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_verification_locked';
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configuration', v_configuration);
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot, checksum,
    created_by, source_revision_id, rollback_of_revision_id, cp2_base_checksum
  ) values (p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, v_snapshot,
    public.voiceup_campaign_studio_snapshot_checksum(v_snapshot), auth.uid(), v_previous,
    p_restore_revision_id, v_current_checksum);
  return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
end;
$$;

create function public.voiceup_campaign_studio_editor_publish(
  p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_expected_checksum text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_role text;
  v_workspace public.voiceup_workspaces%rowtype;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_configuration jsonb;
  v_current jsonb;
  v_next_campaign jsonb;
  v_next_campaigns jsonb;
  v_editor jsonb;
begin
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 1;
  if not found or v_revision.id is distinct from p_revision_id
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  select value into strict v_campaign from jsonb_array_elements(v_workspace.data->'campaigns')
    where value->>'id' = p_campaign_id;
  v_current := public.voiceup_campaign_studio_configuration(v_campaign);
  v_configuration := v_revision.snapshot->'configuration';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_current) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  -- Configuration revisions leave lifecycle changes to the existing administration controls.
  if v_campaign->>'status' is distinct from 'Published'
     or (v_role = 'campaign_admin' and v_campaign->'publishingLockedBySaas' = 'true'::jsonb)
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
       and (v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD')
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if jsonb_typeof(v_campaign->'studioPolicy') = 'object' and (
    v_configuration->'screenOtpEnabled' is distinct from v_current->'screenOtpEnabled'
    or v_configuration->'smsOtpEnabled' is distinct from v_current->'smsOtpEnabled'
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_verification_locked';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  v_next_campaign := (v_campaign - 'screenOtpEnabled' - 'smsOtpEnabled') || jsonb_strip_nulls(v_configuration);
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data,
    jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns), '[]'::jsonb,
    false, auth.uid(), 'campaign_studio_revision'
  );
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  if v_editor->'current' is distinct from v_configuration or not exists (
    select 1 from public.voiceup_public_campaign_index projection
    where projection.workspace_id = p_workspace_id and projection.campaign_id = p_campaign_id
      and projection.status = 'Published'
      and public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration
  ) then
    raise exception using errcode = '40001', message = 'campaign_studio_projection_conflict';
  end if;
  return v_editor;
end;
$$;

-- Once a configuration is managed here, a legacy workspace save may still update
-- unrelated campaign fields but cannot bypass the revision path for these fields.
create function public.voiceup_campaign_studio_preserve_published()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if new.data->'campaigns' is distinct from old.data->'campaigns' and exists (
    select 1 from public.voiceup_campaign_studio_revisions r
    where r.workspace_id = old.id and r.status = 'published' and r.cp2_base_checksum is not null
      and not exists (
        select 1 from jsonb_array_elements(new.data->'campaigns') campaign
        where campaign->>'id' = r.campaign_id
          and public.voiceup_campaign_studio_configuration(campaign) = r.snapshot->'configuration'
      )
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  return new;
end;
$$;

create trigger voiceup_campaign_studio_preserve_published
before update of data on public.voiceup_workspaces
for each row execute function public.voiceup_campaign_studio_preserve_published();

-- Keep the historical RPC for existing consumers outside revision-managed campaigns.
create or replace function public.voiceup_publish_campaign_studio_revision(
  p_revision_id uuid, p_expected_checksum text
)
returns public.voiceup_campaign_studio_revisions
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  select * into v_revision from public.voiceup_campaign_studio_revisions where id = p_revision_id;
  if not found or public.voiceup_governance_campaign_role(v_revision.workspace_id, v_revision.campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_publish_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_revision.workspace_id || ':' || v_revision.campaign_id, 0));
  select * into v_revision from public.voiceup_campaign_studio_revisions where id = p_revision_id for update;
  if not found or v_revision.status <> 'draft'
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'voiceup:campaign_studio_preview_stale';
  end if;
  if exists (select 1 from public.voiceup_campaign_studio_revisions r
    where r.workspace_id = v_revision.workspace_id and r.campaign_id = v_revision.campaign_id and r.cp2_base_checksum is not null) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = v_revision.workspace_id and campaign_id = v_revision.campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_by = auth.uid(), published_at = now()
    where id = p_revision_id returning * into v_revision;
  return v_revision;
end;
$$;

revoke all on function public.voiceup_campaign_studio_configuration(jsonb),
  public.voiceup_campaign_studio_validate_configuration(jsonb),
  public.voiceup_campaign_studio_preserve_published(),
  public.voiceup_campaign_studio_editor_state(text, text),
  public.voiceup_campaign_studio_editor_save(text, text, uuid, text, jsonb, uuid),
  public.voiceup_campaign_studio_editor_publish(text, text, uuid, text)
from public, anon, authenticated;
grant execute on function public.voiceup_campaign_studio_editor_state(text, text),
  public.voiceup_campaign_studio_editor_save(text, text, uuid, text, jsonb, uuid),
  public.voiceup_campaign_studio_editor_publish(text, text, uuid, text)
to authenticated;

-- BEGIN REVIEWED SOURCE 20261210100100_campaignos_complete_revision_contract.sql 561c0098ac5d10390cbf3d402dbe3b8566b28c1887f64313abdb5110170784de
-- CP2 extends the revision checkpoint with first publication and explicit verification choices.




-- The canonical writer reserves the campaign identity before inserting a new workspace.

-- Keep the foreign key enforced at transaction commit, including failed new-workspace requests.

alter table public.voiceup_campaign_identity_registry

  alter constraint voiceup_campaign_identity_registry_workspace_id_fkey deferrable initially deferred;



create or replace function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb
language sql immutable
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'title', coalesce(p_campaign->>'title', ''),
    'description', coalesce(p_campaign->>'description', ''),
    'appealContent', coalesce(p_campaign->>'appealContent', ''),
    'consentText', coalesce(p_campaign->>'consentText', ''),
    'screenOtpEnabled', p_campaign->'screenOtpEnabled',
    'smsOtpEnabled', p_campaign->'smsOtpEnabled',
    'requiredFields', p_campaign->'requiredFields',
    'goal', p_campaign->'goal',
    'category', p_campaign->'category',
    'startDate', p_campaign->'startDate',
    'endDate', p_campaign->'endDate',
    'thankYouMessage', p_campaign->'thankYouMessage',
    'socialShareText', p_campaign->'socialShareText',
    'participantUpdateMessage', p_campaign->'participantUpdateMessage',
    'studioVerificationUsesCampaignFlags', (p_campaign->'studioVerificationUsesCampaignFlags' is not distinct from 'true'::jsonb)
  );
$$;

create or replace function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select case when jsonb_typeof(p_configuration) is distinct from 'object' then false else coalesce(
    (p_configuration - array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled', 'requiredFields', 'goal', 'category', 'startDate', 'endDate', 'thankYouMessage', 'socialShareText', 'participantUpdateMessage', 'studioVerificationUsesCampaignFlags']) = '{}'::jsonb
    and (jsonb_typeof(p_configuration->'title') = 'string' and char_length(p_configuration->>'title') <= 200)
    and (jsonb_typeof(p_configuration->'description') = 'string' and char_length(p_configuration->>'description') <= 12000)
    and (jsonb_typeof(p_configuration->'appealContent') = 'string' and char_length(p_configuration->>'appealContent') <= 12000)
    and (jsonb_typeof(p_configuration->'consentText') = 'string' and char_length(p_configuration->>'consentText') <= 12000)
    and jsonb_typeof(p_configuration->'screenOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'smsOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'studioVerificationUsesCampaignFlags') = 'boolean'
    and coalesce(jsonb_typeof(p_configuration->'requiredFields'), 'null') in ('array', 'null')
    and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_configuration->'requiredFields')='array'
        then p_configuration->'requiredFields' else '[]'::jsonb end) f
      where jsonb_typeof(f) <> 'string' or f #>> '{}' not in ('name','email','phone','address','postalCode','country','state','district','block','panchayat'))
    and case when jsonb_typeof(p_configuration->'requiredFields')='array' then (
      select count(*)=count(distinct f) from jsonb_array_elements(p_configuration->'requiredFields') f
    ) else true end
    and case jsonb_typeof(p_configuration->'goal') when 'null' then true when 'number' then
      (p_configuration->>'goal')::numeric between 1 and 2147483647 and (p_configuration->>'goal') ~ '^[0-9]+$' else false end
    and (p_configuration->'category'='null'::jsonb or p_configuration->>'category' in ('Civic','Environment','Education','Health','Transport','Housing','Other'))
    and not exists (select 1 from jsonb_each(p_configuration) as x(k,v) where k in ('startDate','endDate')
      and v <> 'null'::jsonb and (jsonb_typeof(v) <> 'string' or (v #>> '{}' <> ''
        and ((v #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not pg_input_is_valid(v #>> '{}', 'date')))))
    and (coalesce(p_configuration->>'startDate','') = '' or coalesce(p_configuration->>'endDate','') = ''
      or p_configuration->>'startDate' <= p_configuration->>'endDate')
    and not exists (select 1 from jsonb_each(p_configuration) as x(k,v)
      where k in ('thankYouMessage','socialShareText','participantUpdateMessage') and v <> 'null'::jsonb
      and (jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > 12000)),false) end;
$$;

create function public.voiceup_campaign_studio_apply_configuration(p_campaign jsonb, p_configuration jsonb)
returns jsonb language sql immutable set search_path = pg_catalog as $$
  select (p_campaign - array(select jsonb_object_keys(p_configuration))) || jsonb_strip_nulls(p_configuration);
$$;

create or replace function public.voiceup_sanitize_public_campaign_v1(p_campaign jsonb)
returns jsonb
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(p_campaign, '{}'::jsonb)
    - 'locationReference' - 'adminPasscode' - 'adminEmail'
    - 'adminUrl' - 'adminProvisioningStatus'
    - case when p_campaign->'studioVerificationUsesCampaignFlags' = 'true'::jsonb then 'studioPolicy' else '' end;
$$;

create or replace function public.voiceup_campaign_studio_editor_state(p_workspace_id text, p_campaign_id text)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  v_campaign jsonb;
  v_revisions jsonb;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select c.value into strict v_campaign
    from public.voiceup_workspaces w
    cross join lateral jsonb_array_elements(w.data->'campaigns') c
    where w.id = p_workspace_id and c.value->>'id' = p_campaign_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', history.id, 'sequence', history.sequence, 'status', history.status,
    'checksum', history.checksum, 'createdAt', history.created_at,
    'configuration', public.voiceup_campaign_studio_configuration(v_campaign) || history.snapshot->'configuration'
  ) order by history.sequence desc), '[]'::jsonb) into v_revisions
  from (
    select id, sequence, status, checksum, created_at, snapshot
    from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 30
  ) history;

  return jsonb_build_object('current', public.voiceup_campaign_studio_configuration(v_campaign),
    'currentChecksum', public.voiceup_campaign_studio_snapshot_checksum(public.voiceup_campaign_studio_configuration(v_campaign)),
    'versionedVerification', jsonb_typeof(v_campaign->'studioPolicy') = 'object'
      and v_campaign->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb,
    'published', v_campaign->>'status' = 'Published',
    'firstPublicationEligible', v_campaign->>'status' = 'Draft'
      and public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),
    'hasMoreRevisions', jsonb_array_length(v_revisions) = 30,
    'revisions', v_revisions);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_save(
  p_workspace_id text, p_campaign_id text, p_expected_revision_id uuid,
  p_expected_current_checksum text, p_configuration jsonb, p_restore_revision_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_editor jsonb;
  v_current_checksum text;
  v_configuration jsonb;
  v_snapshot jsonb;
  v_previous uuid;
  v_sequence bigint;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  perform 1 from public.voiceup_workspaces where id = p_workspace_id for update;
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  v_current_checksum := v_editor->>'currentChecksum';
  v_previous := (v_editor #>> '{revisions,0,id}')::uuid;
  if p_expected_revision_id is distinct from v_previous or p_expected_current_checksum is distinct from v_current_checksum then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;

  if p_restore_revision_id is null then
    v_configuration := p_configuration;
  else
    select snapshot->'configuration' into v_configuration from public.voiceup_campaign_studio_revisions
      where id = p_restore_revision_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and cp2_base_checksum is not null and published_at is not null;
    if not found or p_configuration is not null then
      raise exception using errcode = '22023', message = 'campaign_studio_restore_invalid';
    end if;
  end if;

  if jsonb_typeof(v_configuration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  v_configuration := (v_editor->'current') || v_configuration;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration) then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  if coalesce((v_editor->>'versionedVerification')::boolean,false)
     and v_configuration->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb
     and (v_configuration->'screenOtpEnabled' is distinct from v_editor #> '{current,screenOtpEnabled}'
       or v_configuration->'smsOtpEnabled' is distinct from v_editor #> '{current,smsOtpEnabled}') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configurationVersion', 2, 'configuration', v_configuration);
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot, checksum,
    created_by, source_revision_id, rollback_of_revision_id, cp2_base_checksum
  ) values (p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, v_snapshot,
    public.voiceup_campaign_studio_snapshot_checksum(v_snapshot), auth.uid(), v_previous,
    p_restore_revision_id, v_current_checksum);
  return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_publish(
  p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_expected_checksum text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_role text;
  v_workspace public.voiceup_workspaces%rowtype;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_configuration jsonb;
  v_current jsonb;
  v_next_campaign jsonb;
  v_next_campaigns jsonb;
  v_editor jsonb;
  v_first_publication boolean;
  v_limit integer;
  v_next_state jsonb;
begin
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 1;
  if not found or v_revision.id is distinct from p_revision_id
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  select value into strict v_campaign from jsonb_array_elements(v_workspace.data->'campaigns')
    where value->>'id' = p_campaign_id;
  v_current := public.voiceup_campaign_studio_configuration(v_campaign);
  v_configuration := v_current || (v_revision.snapshot->'configuration');
  v_first_publication := v_campaign->>'status' = 'Draft';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(
       case when v_revision.snapshot->>'configurationVersion' = '2' then v_current
       else (select jsonb_object_agg(key,value) from jsonb_each(v_current) where key = any(array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled'])) end
     ) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  if v_campaign->>'status' not in ('Published','Draft') or v_campaign->>'status' is null
     or (v_role = 'campaign_admin' and (v_first_publication or v_campaign->'publishingLockedBySaas' = 'true'::jsonb))
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial' and (
         (v_first_publication and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null)
         or ((v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           and pg_input_is_valid(v_workspace.data #>> '{organization,trialEndsAt}', 'date')
           and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD'))
       )
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if v_first_publication then
    -- Match the existing campaign limit for each currently supported plan.
    v_limit := case v_workspace.data #>> '{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(v_workspace.data->'campaigns') c
        where c->>'id' <> p_campaign_id and c->>'status' in ('Published','Paused')) then
      raise exception using errcode = '42501', message = 'campaign_studio_plan_limit';
    end if;
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if v_first_publication and nullif(v_configuration->>'endDate','') is not null
     and (v_configuration->>'endDate')::date < current_date then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_expired';
  end if;
  if v_role = 'campaign_admin' and (
    (v_campaign->'requiredFieldsLockedBySaas' = 'true'::jsonb and v_configuration->'requiredFields' is distinct from v_current->'requiredFields')
    or (v_campaign->'goalLockedBySaas' = 'true'::jsonb and v_configuration->'goal' is distinct from v_current->'goal')
    or (v_campaign->'authorityLockedBySaas' = 'true'::jsonb and v_configuration->'category' is distinct from v_current->'category')
    or (v_campaign->'datesLockedBySaas' = 'true'::jsonb and
      (v_configuration->'startDate',v_configuration->'endDate') is distinct from (v_current->'startDate',v_current->'endDate'))
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_configuration_locked';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  v_next_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_configuration) || '{"status":"Published"}'::jsonb;
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  v_next_state := jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns);
  if v_first_publication and v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null then
    v_next_state := jsonb_set(v_next_state,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data, v_next_state, '[]'::jsonb,
    false, auth.uid(), 'campaign_studio_revision'
  );
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  if v_editor->'current' is distinct from v_configuration or not exists (
    select 1 from public.voiceup_public_campaign_index projection
    where projection.workspace_id = p_workspace_id and projection.campaign_id = p_campaign_id
      and projection.status = 'Published'
      and public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration
  ) then
    raise exception using errcode = '40001', message = 'campaign_studio_projection_conflict';
  end if;
  return v_editor;
end;
$$;

create or replace function public.voiceup_campaign_studio_preserve_published()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if new.data->'campaigns' is distinct from old.data->'campaigns' and exists (
    select 1 from public.voiceup_campaign_studio_revisions r
    where r.workspace_id = old.id and r.status = 'published' and r.cp2_base_checksum is not null
      and not exists (
        select 1 from jsonb_array_elements(new.data->'campaigns') campaign
        where campaign->>'id' = r.campaign_id
          and not exists (select 1 from jsonb_each(r.snapshot->'configuration') setting
            where public.voiceup_campaign_studio_configuration(campaign)->setting.key is distinct from setting.value)
      )
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  if new.data->'campaigns' is distinct from old.data->'campaigns' and exists (
    select 1 from jsonb_array_elements(old.data->'campaigns') previous
    join jsonb_array_elements(new.data->'campaigns') incoming on incoming->>'id' = previous->>'id'
    where previous->>'status' = 'Draft' and incoming->>'status' = 'Published'
      and exists (select 1 from public.voiceup_campaign_studio_revisions r
        where r.workspace_id=old.id and r.campaign_id=incoming->>'id' and r.cp2_base_checksum is not null)
      and not exists (select 1 from public.voiceup_campaign_studio_revisions r
        where r.workspace_id=old.id and r.campaign_id=incoming->>'id' and r.cp2_base_checksum is not null and r.status='published')
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  return new;
end;
$$;

-- Keep this boundary active when the editor is disabled. Only a published
-- revision can establish an explicit override of the legacy verification policy.
create function public.voiceup_campaign_studio_guard_verification_override()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_previous_campaigns jsonb := '[]'::jsonb;
begin
  if tg_op='UPDATE' then
    if new.data->'campaigns' is not distinct from old.data->'campaigns' then return new; end if;
    v_previous_campaigns := coalesce(old.data->'campaigns','[]'::jsonb);
  end if;
  if exists (
    select 1
    from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) incoming
    left join lateral (
      select value from jsonb_array_elements(v_previous_campaigns)
      where value->>'id'=incoming->>'id'
    ) prior on true
    where (incoming->'studioVerificationUsesCampaignFlags'='true'::jsonb
        or prior.value->'studioVerificationUsesCampaignFlags'='true'::jsonb)
      and (incoming->'studioVerificationUsesCampaignFlags',incoming->'screenOtpEnabled',incoming->'smsOtpEnabled')
        is distinct from (prior.value->'studioVerificationUsesCampaignFlags',prior.value->'screenOtpEnabled',prior.value->'smsOtpEnabled')
      and not exists (
        select 1 from public.voiceup_campaign_studio_revisions r
        where r.workspace_id=new.id and r.campaign_id=incoming->>'id'
          and r.status='published' and r.cp2_base_checksum is not null
          and (
            public.voiceup_campaign_studio_configuration(incoming)->'studioVerificationUsesCampaignFlags',
            public.voiceup_campaign_studio_configuration(incoming)->'screenOtpEnabled',
            public.voiceup_campaign_studio_configuration(incoming)->'smsOtpEnabled'
          ) is not distinct from (
            r.snapshot#>'{configuration,studioVerificationUsesCampaignFlags}',
            r.snapshot#>'{configuration,screenOtpEnabled}',
            r.snapshot#>'{configuration,smsOtpEnabled}'
          )
      )
  ) then
    raise exception using errcode='42501',message='campaign_studio_use_revision_editor';
  end if;
  return new;
end;
$$;

create trigger voiceup_campaign_studio_guard_verification_override
before insert or update of data on public.voiceup_workspaces
for each row execute function public.voiceup_campaign_studio_guard_verification_override();

revoke all on function public.voiceup_campaign_studio_guard_verification_override() from public,anon,authenticated;

create function public.voiceup_campaign_studio_editor_history(p_workspace_id text, p_campaign_id text, p_before bigint, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  if p_before is null or p_before < 1 or p_limit is null or p_limit not between 1 and 30 then
    raise exception using errcode='22023',message='campaign_studio_cursor_invalid';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'sequence',r.sequence,'status',r.status,'checksum',r.checksum,'createdAt',r.created_at,
    'configuration',r.snapshot->'configuration') order by r.sequence desc),'[]'::jsonb)
    from (select id,sequence,status,checksum,created_at,snapshot from public.voiceup_campaign_studio_revisions
      where workspace_id=p_workspace_id and campaign_id=p_campaign_id and cp2_base_checksum is not null and sequence<p_before
      order by sequence desc limit p_limit) r);
end;
$$;

create function public.voiceup_campaign_studio_editor_preview(p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_checksum text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_workspace jsonb;
  v_authorities jsonb;
  v_metrics jsonb;
  v_goal numeric;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions where
    workspace_id=p_workspace_id and campaign_id=p_campaign_id and id=p_revision_id and cp2_base_checksum is not null;
  if not found or p_checksum is distinct from v_revision.checksum
    or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode='40001',message='campaign_studio_stale';
  end if;
  select data into strict v_workspace from public.voiceup_workspaces where id=p_workspace_id;
  select value into strict v_campaign from jsonb_array_elements(v_workspace->'campaigns') where value->>'id'=p_campaign_id;
  if v_campaign->>'status' = 'Draft' and v_workspace #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace #>> '{organization,trialEndsAt}','') is null then
    v_workspace := jsonb_set(v_workspace,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  v_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_revision.snapshot->'configuration') || '{"status":"Published"}'::jsonb;
  select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'),'[]'::jsonb) into v_authorities
  from jsonb_array_elements(coalesce(v_workspace->'authorities','[]'::jsonb)) authority
  where (nullif(authority->>'category','') is null or authority->>'category' in ('Any',v_campaign->>'category'))
    and (nullif(authority->>'state','') is null or nullif(v_campaign->>'state','') is null or authority->>'state'=v_campaign->>'state')
    and (nullif(authority->>'district','') is null or nullif(v_campaign->>'district','') is null or authority->>'district'=v_campaign->>'district');
  select jsonb_build_object('total',count(*),'verified',count(*) filter(where signer->>'status'='verified'),
    'pending',count(*) filter(where signer->>'status'='pending'),'duplicates',count(*) filter(where signer->>'status'='duplicate'),
    'online',count(*) filter(where signer->>'source'='online'),'scanned',count(*) filter(where signer->>'source'='scan')) into v_metrics
  from jsonb_array_elements(coalesce(v_workspace->'signers','[]'::jsonb)) signer where signer->>'campaignId'=p_campaign_id;
  v_goal := case when coalesce(v_campaign->>'maxSignersAllowed','') ~ '^[0-9]+([.][0-9]+)?$' and (v_campaign->>'maxSignersAllowed')::numeric>0
    then (v_campaign->>'maxSignersAllowed')::numeric when coalesce(v_campaign->>'goal','') ~ '^[0-9]+([.][0-9]+)?$'
    then (v_campaign->>'goal')::numeric else 0 end;
  return jsonb_build_object('campaign',public.voiceup_sanitize_public_campaign_v1(v_campaign),
    'organization',public.voiceup_sanitize_public_organization_v1(v_workspace->'organization'),'authorities',v_authorities,
    'metrics',v_metrics || jsonb_build_object('progress',case when v_goal>0 then least(round((v_metrics->>'verified')::numeric/v_goal*100),100) else 0 end));
end;
$$;

revoke all on function public.voiceup_campaign_studio_apply_configuration(jsonb,jsonb),

  public.voiceup_campaign_studio_editor_history(text,text,bigint,integer),

  public.voiceup_campaign_studio_editor_preview(text,text,uuid,text) from public,anon,authenticated;

grant execute on function public.voiceup_campaign_studio_editor_history(text,text,bigint,integer),

  public.voiceup_campaign_studio_editor_preview(text,text,uuid,text) to authenticated;

-- BEGIN REVIEWED SOURCE 20261210100200_campaignos_studio_localized_revision_copy.sql d5e6f87f14a94cfdf49ce9dac3286afdbd5771621b868dda0d274b9482637a0e
-- Extend approved public copy in the canonical Campaign Studio revision flow.


create or replace function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb
language sql immutable
set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'title', coalesce(p_campaign->>'title', ''),
    'description', coalesce(p_campaign->>'description', ''),
    'appealContent', coalesce(p_campaign->>'appealContent', ''),
    'consentText', coalesce(p_campaign->>'consentText', ''),
    'screenOtpEnabled', p_campaign->'screenOtpEnabled',
    'smsOtpEnabled', p_campaign->'smsOtpEnabled',
    'requiredFields', p_campaign->'requiredFields',
    'goal', p_campaign->'goal',
    'category', p_campaign->'category',
    'startDate', p_campaign->'startDate',
    'endDate', p_campaign->'endDate',
    'thankYouMessage', p_campaign->'thankYouMessage',
    'socialShareText', p_campaign->'socialShareText',
    'participantUpdateMessage', p_campaign->'participantUpdateMessage',
    'qrLabel', p_campaign->'qrLabel',
    'donationCaption', p_campaign->'donationCaption',
    'localizedContent', p_campaign->'localizedContent',
    'studioVerificationUsesCampaignFlags', (p_campaign->'studioVerificationUsesCampaignFlags' is not distinct from 'true'::jsonb)
  );
$$;

create or replace function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select case when jsonb_typeof(p_configuration) is distinct from 'object' then false else coalesce(
    (p_configuration - array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled', 'requiredFields', 'goal', 'category', 'startDate', 'endDate', 'thankYouMessage', 'socialShareText', 'participantUpdateMessage', 'studioVerificationUsesCampaignFlags', 'qrLabel', 'donationCaption', 'localizedContent']) = '{}'::jsonb
    and (jsonb_typeof(p_configuration->'title') = 'string' and char_length(p_configuration->>'title') <= 200)
    and (jsonb_typeof(p_configuration->'description') = 'string' and char_length(p_configuration->>'description') <= 12000)
    and (jsonb_typeof(p_configuration->'appealContent') = 'string' and char_length(p_configuration->>'appealContent') <= 12000)
    and (jsonb_typeof(p_configuration->'consentText') = 'string' and char_length(p_configuration->>'consentText') <= 12000)
    and jsonb_typeof(p_configuration->'screenOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'smsOtpEnabled') in ('boolean', 'null')
    and jsonb_typeof(p_configuration->'studioVerificationUsesCampaignFlags') = 'boolean'
    and coalesce(jsonb_typeof(p_configuration->'requiredFields'), 'null') in ('array', 'null')
    and not exists (select 1 from jsonb_array_elements(case when jsonb_typeof(p_configuration->'requiredFields')='array'
        then p_configuration->'requiredFields' else '[]'::jsonb end) f
      where jsonb_typeof(f) <> 'string' or f #>> '{}' not in ('name','email','phone','address','postalCode','country','state','district','block','panchayat'))
    and case when jsonb_typeof(p_configuration->'requiredFields')='array' then (
      select count(*)=count(distinct f) from jsonb_array_elements(p_configuration->'requiredFields') f
    ) else true end
    and case jsonb_typeof(p_configuration->'goal') when 'null' then true when 'number' then
      (p_configuration->>'goal')::numeric between 1 and 2147483647 and (p_configuration->>'goal') ~ '^[0-9]+$' else false end
    and (p_configuration->'category'='null'::jsonb or p_configuration->>'category' in ('Civic','Environment','Education','Health','Transport','Housing','Other'))
    and not exists (select 1 from jsonb_each(p_configuration) as x(k,v) where k in ('startDate','endDate')
      and v <> 'null'::jsonb and (jsonb_typeof(v) <> 'string' or (v #>> '{}' <> ''
        and ((v #>> '{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or not pg_input_is_valid(v #>> '{}', 'date')))))
    and (coalesce(p_configuration->>'startDate','') = '' or coalesce(p_configuration->>'endDate','') = ''
      or p_configuration->>'startDate' <= p_configuration->>'endDate')
    and not exists (select 1 from jsonb_each(p_configuration) as x(k,v)
      where k in ('thankYouMessage','socialShareText','participantUpdateMessage','qrLabel','donationCaption') and v <> 'null'::jsonb
      and (jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > 12000))
    and coalesce(jsonb_typeof(p_configuration->'localizedContent'), 'null') in ('null','object')
    and not exists (select 1 from jsonb_each(case when jsonb_typeof(p_configuration->'localizedContent')='object'
      then p_configuration->'localizedContent' else '{}'::jsonb end) locale(language, bundle)
      where language not in ('en','hi','or') or jsonb_typeof(bundle) <> 'object'
      or exists (select 1 from jsonb_each(case when jsonb_typeof(bundle)='object' then bundle else '{}'::jsonb end) entry(field, value)
        where field not in ('title','description','appealContent','consentText','thankYouMessage','socialShareText','participantUpdateMessage','qrLabel','donationCaption')
        or jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') > case when field = 'title' then 200 else 12000 end)),
  false) end;
$$;

create or replace function public.voiceup_campaign_studio_editor_save(
  p_workspace_id text, p_campaign_id text, p_expected_revision_id uuid,
  p_expected_current_checksum text, p_configuration jsonb, p_restore_revision_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_editor jsonb;
  v_current_checksum text;
  v_configuration jsonb;
  v_snapshot jsonb;
  v_previous uuid;
  v_sequence bigint;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  perform 1 from public.voiceup_workspaces where id = p_workspace_id for update;
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  v_current_checksum := v_editor->>'currentChecksum';
  v_previous := (v_editor #>> '{revisions,0,id}')::uuid;
  if p_expected_revision_id is distinct from v_previous or p_expected_current_checksum is distinct from v_current_checksum then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;

  if p_restore_revision_id is null then
    v_configuration := p_configuration;
  else
    select snapshot->'configuration' into v_configuration from public.voiceup_campaign_studio_revisions
      where id = p_restore_revision_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and cp2_base_checksum is not null and published_at is not null;
    if not found or p_configuration is not null then
      raise exception using errcode = '22023', message = 'campaign_studio_restore_invalid';
    end if;
  end if;

  if jsonb_typeof(v_configuration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  v_configuration := (v_editor->'current') || v_configuration;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration) then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  if coalesce((v_editor->>'versionedVerification')::boolean,false)
     and v_configuration->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb
     and (v_configuration->'screenOtpEnabled' is distinct from v_editor #> '{current,screenOtpEnabled}'
       or v_configuration->'smsOtpEnabled' is distinct from v_editor #> '{current,smsOtpEnabled}') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configurationVersion', 3, 'configuration', v_configuration);
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot, checksum,
    created_by, source_revision_id, rollback_of_revision_id, cp2_base_checksum
  ) values (p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, v_snapshot,
    public.voiceup_campaign_studio_snapshot_checksum(v_snapshot), auth.uid(), v_previous,
    p_restore_revision_id, v_current_checksum);
  return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_publish(
  p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_expected_checksum text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_role text;
  v_workspace public.voiceup_workspaces%rowtype;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_configuration jsonb;
  v_current jsonb;
  v_next_campaign jsonb;
  v_next_campaigns jsonb;
  v_editor jsonb;
  v_first_publication boolean;
  v_limit integer;
  v_next_state jsonb;
begin
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 1;
  if not found or v_revision.id is distinct from p_revision_id
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  select value into strict v_campaign from jsonb_array_elements(v_workspace.data->'campaigns')
    where value->>'id' = p_campaign_id;
  v_current := public.voiceup_campaign_studio_configuration(v_campaign);
  v_configuration := v_current || (v_revision.snapshot->'configuration');
  v_first_publication := v_campaign->>'status' = 'Draft';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(
       case when v_revision.snapshot->>'configurationVersion' = '3' then v_current
       when v_revision.snapshot->>'configurationVersion' = '2' then v_current - array['qrLabel','donationCaption','localizedContent']
       else (select jsonb_object_agg(key,value) from jsonb_each(v_current) where key = any(array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled'])) end
     ) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  if v_campaign->>'status' not in ('Published','Draft') or v_campaign->>'status' is null
     or (v_role = 'campaign_admin' and (v_first_publication or v_campaign->'publishingLockedBySaas' = 'true'::jsonb))
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial' and (
         (v_first_publication and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null)
         or ((v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           and pg_input_is_valid(v_workspace.data #>> '{organization,trialEndsAt}', 'date')
           and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD'))
       )
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if v_first_publication then
    -- Match the existing campaign limit for each currently supported plan.
    v_limit := case v_workspace.data #>> '{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(v_workspace.data->'campaigns') c
        where c->>'id' <> p_campaign_id and c->>'status' in ('Published','Paused')) then
      raise exception using errcode = '42501', message = 'campaign_studio_plan_limit';
    end if;
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if v_first_publication and nullif(v_configuration->>'endDate','') is not null
     and (v_configuration->>'endDate')::date < current_date then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_expired';
  end if;
  if v_role = 'campaign_admin' and (
    (v_campaign->'requiredFieldsLockedBySaas' = 'true'::jsonb and v_configuration->'requiredFields' is distinct from v_current->'requiredFields')
    or (v_campaign->'goalLockedBySaas' = 'true'::jsonb and v_configuration->'goal' is distinct from v_current->'goal')
    or (v_campaign->'authorityLockedBySaas' = 'true'::jsonb and v_configuration->'category' is distinct from v_current->'category')
    or (v_campaign->'datesLockedBySaas' = 'true'::jsonb and
      (v_configuration->'startDate',v_configuration->'endDate') is distinct from (v_current->'startDate',v_current->'endDate'))
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_configuration_locked';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  v_next_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_configuration) || '{"status":"Published"}'::jsonb;
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  v_next_state := jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns);
  if v_first_publication and v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null then
    v_next_state := jsonb_set(v_next_state,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data, v_next_state, '[]'::jsonb,
    false, auth.uid(), 'campaign_studio_revision'
  );
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  if v_editor->'current' is distinct from v_configuration or not exists (
    select 1 from public.voiceup_public_campaign_index projection
    where projection.workspace_id = p_workspace_id and projection.campaign_id = p_campaign_id
      and projection.status = 'Published'
      and public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration
  ) then
    raise exception using errcode = '40001', message = 'campaign_studio_projection_conflict';
  end if;
  return v_editor;
end;
$$;

-- BEGIN REVIEWED SOURCE 20261210100300_campaignos_cp2_delegated_access.sql e27fca51f3b6c6b813c390e8c0bf9cb8fd93428ea192a483c9518a2dcc99f939
-- Apply delegation limits to CP2 operations using existing workspace assignments.

alter table public.workspace_resource_members
  add column cp2_expires_at timestamptz,
  add column cp2_jurisdiction jsonb;

create table public.voiceup_cp2_audit (
  id bigint generated always as identity primary key,
  workspace_id text not null,
  campaign_id text not null,
  actor_id uuid,
  action text not null,
  resource_key text not null,
  before_state jsonb,
  after_state jsonb,
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key (campaign_id) references public.voiceup_campaign_identity_registry(campaign_id)
);
create index voiceup_cp2_audit_scope_idx on public.voiceup_cp2_audit(workspace_id,campaign_id,id desc);
alter table public.voiceup_cp2_audit enable row level security;
revoke all on public.voiceup_cp2_audit from public, anon, authenticated;

create function public.voiceup_cp2_jurisdiction_covers(p_jurisdiction jsonb,p_location jsonb)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare j jsonb; l jsonb;
begin
  if p_jurisdiction is null or p_location is null then return false; end if;
  j := public.voiceup_validate_persisted_location_reference_v1(p_jurisdiction);
  l := public.voiceup_validate_persisted_location_reference_v1(p_location);
  return coalesce((j->>'authority',j->>'sourceDataset',j->>'datasetVersion') =
    (l->>'authority',l->>'sourceDataset',l->>'datasetVersion')
    and (j->>'canonicalNodeId'=l->>'canonicalNodeId' or exists (
      select 1 from jsonb_array_elements(l->'lineageSnapshot') entry
       where entry->>'canonicalNodeId'=j->>'canonicalNodeId'
    )),false);
exception when invalid_parameter_value then
  return false;
end;
$$;

create function public.voiceup_cp2_campaign_role(p_workspace_id text,p_campaign_id text)
returns text language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r text; a public.workspace_resource_members%rowtype; loc jsonb;
begin
  r:=public.voiceup_governance_campaign_role(p_workspace_id,p_campaign_id);
  if r is distinct from 'campaign_admin' then return r; end if;
  select * into a from public.workspace_resource_members
   where workspace_id=p_workspace_id and resource_id=p_campaign_id and user_id=auth.uid()
     and application_key='voiceup' and resource_type='campaign' and role='campaign_admin'
     and active and revoked_at is null;
  if not found or (a.cp2_expires_at is not null and a.cp2_expires_at<=statement_timestamp()) then return null; end if;
  if a.cp2_jurisdiction is not null then
    select c->'locationReference' into loc from public.voiceup_workspaces w
      cross join lateral jsonb_array_elements(w.data->'campaigns') c
     where w.id=p_workspace_id and c->>'id'=p_campaign_id;
    if not public.voiceup_cp2_jurisdiction_covers(a.cp2_jurisdiction,loc) then return null; end if;
  end if;
  return r;
end;
$$;

create function public.voiceup_cp2_list_delegations(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='cp2_delegation_admin_required';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',entry.id,'userId',entry.user_id,
    'expiresAt',entry.cp2_expires_at,'jurisdiction',entry.cp2_jurisdiction) order by entry.id),'[]'::jsonb)
    from (select id,user_id,cp2_expires_at,cp2_jurisdiction from public.workspace_resource_members
      where workspace_id=p_workspace_id and resource_id=p_campaign_id and application_key='voiceup'
        and resource_type='campaign' and role='campaign_admin' and active and revoked_at is null
      order by id limit 100) entry);
end;
$$;

create function public.voiceup_cp2_update_delegation(p_workspace_id text,p_campaign_id text,p_assignment_id uuid,
 p_expires_at timestamptz,p_replace_jurisdiction boolean,p_jurisdiction jsonb,p_revoke boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare before_row public.workspace_resource_members%rowtype;
 after_row public.workspace_resource_members%rowtype; loc jsonb; jurisdiction jsonb;
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='cp2_delegation_admin_required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id,0));
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='cp2_delegation_admin_required';
  end if;
  select * into before_row from public.workspace_resource_members
    where id=p_assignment_id and workspace_id=p_workspace_id and resource_id=p_campaign_id
      and application_key='voiceup' and resource_type='campaign' and role='campaign_admin'
      and active and revoked_at is null for update;
  if not found then raise exception using errcode='42501',message='cp2_assignment_not_available'; end if;
  if p_revoke is null or p_replace_jurisdiction is null or
     (not p_revoke and p_expires_at is not null and p_expires_at<=statement_timestamp()) then
    raise exception using errcode='22023',message='cp2_delegation_invalid';
  end if;
  jurisdiction:=before_row.cp2_jurisdiction;
  if p_replace_jurisdiction and not p_revoke then
    jurisdiction:=public.voiceup_validate_persisted_location_reference_v1(nullif(p_jurisdiction,'null'::jsonb));
    if jurisdiction is not null then
      select c->'locationReference' into loc from public.voiceup_workspaces w
        cross join lateral jsonb_array_elements(w.data->'campaigns') c
       where w.id=p_workspace_id and c->>'id'=p_campaign_id;
      if not public.voiceup_cp2_jurisdiction_covers(jurisdiction,loc) then
        raise exception using errcode='22023',message='cp2_jurisdiction_does_not_cover_campaign';
      end if;
    end if;
  end if;
  update public.workspace_resource_members set
     cp2_expires_at=case when p_revoke then cp2_expires_at else p_expires_at end,
     cp2_jurisdiction=jurisdiction,
     active=not p_revoke,
     revoked_at=case when p_revoke then statement_timestamp() else null end
   where id=before_row.id returning * into after_row;
  insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
  values(p_workspace_id,p_campaign_id,auth.uid(),case when p_revoke then 'delegation.revoked' else 'delegation.updated' end,p_assignment_id::text,
    jsonb_build_object('expiresAt',before_row.cp2_expires_at,'jurisdiction',before_row.cp2_jurisdiction,'active',before_row.active),
    jsonb_build_object('expiresAt',after_row.cp2_expires_at,'jurisdiction',after_row.cp2_jurisdiction,'active',after_row.active));
end;
$$;

revoke all on function public.voiceup_cp2_jurisdiction_covers(jsonb,jsonb),
 public.voiceup_cp2_campaign_role(text,text),public.voiceup_cp2_list_delegations(text,text),
 public.voiceup_cp2_update_delegation(text,text,uuid,timestamptz,boolean,jsonb,boolean)
 from public,anon,authenticated;
grant execute on function public.voiceup_cp2_list_delegations(text,text),
 public.voiceup_cp2_update_delegation(text,text,uuid,timestamptz,boolean,jsonb,boolean) to authenticated;
create or replace function public.voiceup_campaign_studio_editor_state(p_workspace_id text, p_campaign_id text)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public
as $$
declare
  v_campaign jsonb;
  v_revisions jsonb;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select c.value into strict v_campaign
    from public.voiceup_workspaces w
    cross join lateral jsonb_array_elements(w.data->'campaigns') c
    where w.id = p_workspace_id and c.value->>'id' = p_campaign_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', history.id, 'sequence', history.sequence, 'status', history.status,
    'checksum', history.checksum, 'createdAt', history.created_at,
    'configuration', public.voiceup_campaign_studio_configuration(v_campaign) || history.snapshot->'configuration'
  ) order by history.sequence desc), '[]'::jsonb) into v_revisions
  from (
    select id, sequence, status, checksum, created_at, snapshot
    from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 30
  ) history;

  return jsonb_build_object('current', public.voiceup_campaign_studio_configuration(v_campaign),
    'currentChecksum', public.voiceup_campaign_studio_snapshot_checksum(public.voiceup_campaign_studio_configuration(v_campaign)),
    'versionedVerification', jsonb_typeof(v_campaign->'studioPolicy') = 'object'
      and v_campaign->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb,
    'published', v_campaign->>'status' = 'Published',
    'firstPublicationEligible', v_campaign->>'status' = 'Draft'
      and public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),
    'campaignStatus', v_campaign->>'status',
    'canManageDelegations', public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),
    'hasMoreRevisions', jsonb_array_length(v_revisions) = 30,
    'revisions', v_revisions);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_save(
  p_workspace_id text, p_campaign_id text, p_expected_revision_id uuid,
  p_expected_current_checksum text, p_configuration jsonb, p_restore_revision_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_editor jsonb;
  v_current_checksum text;
  v_configuration jsonb;
  v_snapshot jsonb;
  v_previous uuid;
  v_sequence bigint;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  perform 1 from public.voiceup_workspaces where id = p_workspace_id for update;
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  v_current_checksum := v_editor->>'currentChecksum';
  v_previous := (v_editor #>> '{revisions,0,id}')::uuid;
  if p_expected_revision_id is distinct from v_previous or p_expected_current_checksum is distinct from v_current_checksum then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;

  if p_restore_revision_id is null then
    v_configuration := p_configuration;
  else
    select snapshot->'configuration' into v_configuration from public.voiceup_campaign_studio_revisions
      where id = p_restore_revision_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id
        and cp2_base_checksum is not null and published_at is not null;
    if not found or p_configuration is not null then
      raise exception using errcode = '22023', message = 'campaign_studio_restore_invalid';
    end if;
  end if;

  if jsonb_typeof(v_configuration) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  v_configuration := (v_editor->'current') || v_configuration;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration) then
    raise exception using errcode = '22023', message = 'campaign_studio_configuration_invalid';
  end if;
  if coalesce((v_editor->>'versionedVerification')::boolean,false)
     and v_configuration->'studioVerificationUsesCampaignFlags' is distinct from 'true'::jsonb
     and (v_configuration->'screenOtpEnabled' is distinct from v_editor #> '{current,screenOtpEnabled}'
       or v_configuration->'smsOtpEnabled' is distinct from v_editor #> '{current,smsOtpEnabled}') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;

  select coalesce(max(sequence), 0) + 1 into v_sequence from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  v_snapshot := jsonb_build_object('schemaVersion', 1, 'configurationVersion', 3, 'configuration', v_configuration);
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot, checksum,
    created_by, source_revision_id, rollback_of_revision_id, cp2_base_checksum
  ) values (p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, v_snapshot,
    public.voiceup_campaign_studio_snapshot_checksum(v_snapshot), auth.uid(), v_previous,
    p_restore_revision_id, v_current_checksum);
  return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_publish(
  p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_expected_checksum text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_role text;
  v_workspace public.voiceup_workspaces%rowtype;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_configuration jsonb;
  v_current jsonb;
  v_next_campaign jsonb;
  v_next_campaigns jsonb;
  v_editor jsonb;
  v_first_publication boolean;
  v_limit integer;
  v_next_state jsonb;
begin
  v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 1;
  if not found or v_revision.id is distinct from p_revision_id
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  select value into strict v_campaign from jsonb_array_elements(v_workspace.data->'campaigns')
    where value->>'id' = p_campaign_id;
  v_current := public.voiceup_campaign_studio_configuration(v_campaign);
  v_configuration := v_current || (v_revision.snapshot->'configuration');
  v_first_publication := v_campaign->>'status' = 'Draft';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(
       case when v_revision.snapshot->>'configurationVersion' = '3' then v_current
       when v_revision.snapshot->>'configurationVersion' = '2' then v_current - array['qrLabel','donationCaption','localizedContent']
       else (select jsonb_object_agg(key,value) from jsonb_each(v_current) where key = any(array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled'])) end
     ) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  if v_campaign->>'status' not in ('Published','Draft') or v_campaign->>'status' is null
     or (v_role = 'campaign_admin' and (v_first_publication or v_campaign->'publishingLockedBySaas' = 'true'::jsonb))
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial' and (
         (v_first_publication and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null)
         or ((v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           and pg_input_is_valid(v_workspace.data #>> '{organization,trialEndsAt}', 'date')
           and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD'))
       )
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if v_first_publication then
    -- Match the existing campaign limit for each currently supported plan.
    v_limit := case v_workspace.data #>> '{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(v_workspace.data->'campaigns') c
        where c->>'id' <> p_campaign_id and c->>'status' in ('Published','Paused')) then
      raise exception using errcode = '42501', message = 'campaign_studio_plan_limit';
    end if;
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if v_first_publication and nullif(v_configuration->>'endDate','') is not null
     and (v_configuration->>'endDate')::date < current_date then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_expired';
  end if;
  if v_role = 'campaign_admin' and (
    (v_campaign->'requiredFieldsLockedBySaas' = 'true'::jsonb and v_configuration->'requiredFields' is distinct from v_current->'requiredFields')
    or (v_campaign->'goalLockedBySaas' = 'true'::jsonb and v_configuration->'goal' is distinct from v_current->'goal')
    or (v_campaign->'authorityLockedBySaas' = 'true'::jsonb and v_configuration->'category' is distinct from v_current->'category')
    or (v_campaign->'datesLockedBySaas' = 'true'::jsonb and
      (v_configuration->'startDate',v_configuration->'endDate') is distinct from (v_current->'startDate',v_current->'endDate'))
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_configuration_locked';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  v_next_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_configuration) || '{"status":"Published"}'::jsonb;
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  v_next_state := jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns);
  if v_first_publication and v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null then
    v_next_state := jsonb_set(v_next_state,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data, v_next_state, '[]'::jsonb,
    false, auth.uid(), 'campaign_studio_revision'
  );
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  if v_editor->'current' is distinct from v_configuration or not exists (
    select 1 from public.voiceup_public_campaign_index projection
    where projection.workspace_id = p_workspace_id and projection.campaign_id = p_campaign_id
      and projection.status = 'Published'
      and public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration
  ) then
    raise exception using errcode = '40001', message = 'campaign_studio_projection_conflict';
  end if;
  return v_editor;
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_history(p_workspace_id text, p_campaign_id text, p_before bigint, p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  if p_before is null or p_before < 1 or p_limit is null or p_limit not between 1 and 30 then
    raise exception using errcode='22023',message='campaign_studio_cursor_invalid';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'sequence',r.sequence,'status',r.status,'checksum',r.checksum,'createdAt',r.created_at,
    'configuration',r.snapshot->'configuration') order by r.sequence desc),'[]'::jsonb)
    from (select id,sequence,status,checksum,created_at,snapshot from public.voiceup_campaign_studio_revisions
      where workspace_id=p_workspace_id and campaign_id=p_campaign_id and cp2_base_checksum is not null and sequence<p_before
      order by sequence desc limit p_limit) r);
end;
$$;

create or replace function public.voiceup_campaign_studio_editor_preview(p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_checksum text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_workspace jsonb;
  v_authorities jsonb;
  v_metrics jsonb;
  v_goal numeric;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions where
    workspace_id=p_workspace_id and campaign_id=p_campaign_id and id=p_revision_id and cp2_base_checksum is not null;
  if not found or p_checksum is distinct from v_revision.checksum
    or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode='40001',message='campaign_studio_stale';
  end if;
  select data into strict v_workspace from public.voiceup_workspaces where id=p_workspace_id;
  select value into strict v_campaign from jsonb_array_elements(v_workspace->'campaigns') where value->>'id'=p_campaign_id;
  if v_campaign->>'status' = 'Draft' and v_workspace #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace #>> '{organization,trialEndsAt}','') is null then
    v_workspace := jsonb_set(v_workspace,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  v_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_revision.snapshot->'configuration') || '{"status":"Published"}'::jsonb;
  select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'),'[]'::jsonb) into v_authorities
  from jsonb_array_elements(coalesce(v_workspace->'authorities','[]'::jsonb)) authority
  where (nullif(authority->>'category','') is null or authority->>'category' in ('Any',v_campaign->>'category'))
    and (nullif(authority->>'state','') is null or nullif(v_campaign->>'state','') is null or authority->>'state'=v_campaign->>'state')
    and (nullif(authority->>'district','') is null or nullif(v_campaign->>'district','') is null or authority->>'district'=v_campaign->>'district');
  select jsonb_build_object('total',count(*),'verified',count(*) filter(where signer->>'status'='verified'),
    'pending',count(*) filter(where signer->>'status'='pending'),'duplicates',count(*) filter(where signer->>'status'='duplicate'),
    'online',count(*) filter(where signer->>'source'='online'),'scanned',count(*) filter(where signer->>'source'='scan')) into v_metrics
  from jsonb_array_elements(coalesce(v_workspace->'signers','[]'::jsonb)) signer where signer->>'campaignId'=p_campaign_id;
  v_goal := case when coalesce(v_campaign->>'maxSignersAllowed','') ~ '^[0-9]+([.][0-9]+)?$' and (v_campaign->>'maxSignersAllowed')::numeric>0
    then (v_campaign->>'maxSignersAllowed')::numeric when coalesce(v_campaign->>'goal','') ~ '^[0-9]+([.][0-9]+)?$'
    then (v_campaign->>'goal')::numeric else 0 end;
  return jsonb_build_object('campaign',public.voiceup_sanitize_public_campaign_v1(v_campaign),
    'organization',public.voiceup_sanitize_public_organization_v1(v_workspace->'organization'),'authorities',v_authorities,
    'metrics',v_metrics || jsonb_build_object('progress',case when v_goal>0 then least(round((v_metrics->>'verified')::numeric/v_goal*100),100) else 0 end));
end;
$$;

create or replace function public.voiceup_publish_campaign_studio_revision(
  p_revision_id uuid, p_expected_checksum text
)
returns public.voiceup_campaign_studio_revisions
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  select * into v_revision from public.voiceup_campaign_studio_revisions where id = p_revision_id;
  if not found or public.voiceup_cp2_campaign_role(v_revision.workspace_id, v_revision.campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_publish_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_revision.workspace_id || ':' || v_revision.campaign_id, 0));
  select * into v_revision from public.voiceup_campaign_studio_revisions where id = p_revision_id for update;
  if not found or v_revision.status <> 'draft'
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'voiceup:campaign_studio_preview_stale';
  end if;
  if exists (select 1 from public.voiceup_campaign_studio_revisions r
    where r.workspace_id = v_revision.workspace_id and r.campaign_id = v_revision.campaign_id and r.cp2_base_checksum is not null) then
    raise exception using errcode = '42501', message = 'campaign_studio_use_revision_editor';
  end if;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = v_revision.workspace_id and campaign_id = v_revision.campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_by = auth.uid(), published_at = now()
    where id = p_revision_id returning * into v_revision;
  return v_revision;
end;
$$;

-- BEGIN REVIEWED SOURCE 20261210100400_campaignos_cp2_feature_governance.sql 5c3982ef59163f8e58157d439352991f8a0b3d9edbc5c2c8364013c1d22f4f98
-- CampaignOS feature governance. Credentials and billing remain with existing services.

create table public.voiceup_cp2_feature_catalog (feature_key text primary key);
insert into public.voiceup_cp2_feature_catalog(feature_key) values
  ('campaign_admin_access'),
  ('field_collection'),
  ('secure_upload'),
  ('bulk_import'),
  ('ocr_processing'),
  ('sms'),
  ('whatsapp'),
  ('crowdfunding'),
  ('expense_tracking'),
  ('advanced_reports'),
  ('volunteer_management'),
  ('crm'),
  ('api_access'),
  ('public_signing'),
  ('basic_reports'),
  ('advanced_templates'),
  ('ai_copilot'),
  ('authority_intelligence'),
  ('communication_hub'),
  ('movement_crm'),
  ('growth_engine'),
  ('command_center'),
  ('custom_branding'),
  ('multi_organization'),
  ('roles'),
  ('integrations'),
  ('custom_limits'),
  ('priority_support');

create table public.voiceup_cp2_feature_policy (
  feature_key text primary key references public.voiceup_cp2_feature_catalog(feature_key),
  enabled boolean not null,
  provider_key text check(provider_key ~ '^[a-z][a-z0-9_-]{0,47}$'),
  check (not enabled or provider_key is not null)
);

create table public.voiceup_cp2_feature_allocation (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null references public.voiceup_campaign_identity_registry(campaign_id),
  feature_key text not null references public.voiceup_cp2_feature_catalog(feature_key),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  quota bigint not null check(quota between 0 and 9007199254740991),
  used bigint not null default 0,
  check(ends_at > starts_at and used between 0 and quota),
  unique(workspace_id,campaign_id,feature_key,starts_at)
);
create index voiceup_cp2_feature_allocation_scope on public.voiceup_cp2_feature_allocation(workspace_id,campaign_id,feature_key,ends_at);

create table public.voiceup_cp2_feature_usage (
  id uuid primary key default gen_random_uuid(),
  allocation_id uuid not null references public.voiceup_cp2_feature_allocation(id),
  workspace_id text not null,
  campaign_id text not null,
  feature_key text not null,
  provider_key text not null,
  idempotency_key text not null check(char_length(idempotency_key) between 1 and 150),
  units bigint not null check(units between 1 and 9007199254740991),
  recorded_at timestamptz not null default clock_timestamp(),
  unique(workspace_id,campaign_id,feature_key,idempotency_key)
);

alter table public.voiceup_cp2_feature_catalog enable row level security;
alter table public.voiceup_cp2_feature_policy enable row level security;
alter table public.voiceup_cp2_feature_allocation enable row level security;
alter table public.voiceup_cp2_feature_usage enable row level security;
revoke all on public.voiceup_cp2_feature_catalog, public.voiceup_cp2_feature_policy,
 public.voiceup_cp2_feature_allocation, public.voiceup_cp2_feature_usage from public,anon,authenticated;

create function public.voiceup_cp2_features(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare r text; effective jsonb;
begin
  r:=public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id);
  if r is null then raise exception using errcode='42501',message='cp2_feature_forbidden'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'featureKey',c.feature_key,'policyConfigured',p.feature_key is not null,'enabled',coalesce(p.enabled,false),
      'providerKey',p.provider_key,'allocation',a.window_obj) order by c.feature_key),'[]'::jsonb)
  into effective
  from public.voiceup_cp2_feature_catalog c left join public.voiceup_cp2_feature_policy p using(feature_key)
  left join lateral (
    select jsonb_build_object('startsAt',starts_at,'endsAt',ends_at,'quota',quota,'used',used) window_obj
     from public.voiceup_cp2_feature_allocation q where workspace_id=p_workspace_id and campaign_id=p_campaign_id
       and q.feature_key=c.feature_key and starts_at<=statement_timestamp() and ends_at>statement_timestamp()
     order by starts_at desc limit 1
  ) a on true;
  return jsonb_build_object('canSetPolicy',r='platform_owner','canAllocate',r in ('platform_owner','workspace_admin'),
    'features',effective,
    'recentAudit',coalesce((select jsonb_agg(to_jsonb(s) order by s.id desc) from (
      select id,action,resource_key,recorded_at from public.voiceup_cp2_audit
      where workspace_id=p_workspace_id and campaign_id=p_campaign_id and action like 'feature.%'
      order by id desc limit 20) s),'[]'::jsonb));
end;
$$;

create function public.voiceup_cp2_set_feature_policy(p_workspace_id text,p_campaign_id text,p_feature text,
 p_enabled boolean,p_provider text)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare prior jsonb;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is distinct from 'platform_owner' then
    raise exception using errcode='42501',message='cp2_application_admin_required';
  end if;
  if p_enabled is null or (p_enabled and p_provider is null)
     or (p_provider is not null and p_provider !~ '^[a-z][a-z0-9_-]{0,47}$')
     or not exists(select 1 from public.voiceup_cp2_feature_catalog where feature_key=p_feature) then
    raise exception using errcode='22023',message='cp2_feature_policy_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is distinct from 'platform_owner' then
    raise exception using errcode='42501',message='cp2_application_admin_required';
  end if;
  select jsonb_build_object('enabled',enabled,'providerKey',provider_key) into prior
    from public.voiceup_cp2_feature_policy where feature_key=p_feature;
  insert into public.voiceup_cp2_feature_policy(feature_key,enabled,provider_key)
   values(p_feature,p_enabled,p_provider) on conflict(feature_key) do update
   set enabled=excluded.enabled,provider_key=excluded.provider_key;
  insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
   values(p_workspace_id,p_campaign_id,auth.uid(),'feature.policy_updated',p_feature,prior,
     jsonb_build_object('enabled',p_enabled,'providerKey',p_provider));
end;
$$;

create function public.voiceup_cp2_set_feature_allocation(p_workspace_id text,p_campaign_id text,p_feature text,
 p_start timestamptz,p_end timestamptz,p_quota bigint)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.voiceup_cp2_feature_allocation%rowtype; pre jsonb;
begin
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
   raise exception using errcode='42501',message='cp2_allocation_forbidden';
 end if;
 if p_start is null or p_end is null or p_end<=p_start or p_end<=statement_timestamp()
    or not isfinite(p_start) or not isfinite(p_end) or p_quota is null or p_quota not between 0 and 9007199254740991
    or not exists(select 1 from public.voiceup_cp2_feature_catalog where feature_key=p_feature) then
   raise exception using errcode='22023',message='cp2_allocation_invalid';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
   raise exception using errcode='42501',message='cp2_allocation_forbidden';
 end if;
 select * into a from public.voiceup_cp2_feature_allocation where workspace_id=p_workspace_id
   and campaign_id=p_campaign_id and feature_key=p_feature and starts_at=p_start for update;
 if found then
   if a.ends_at<>p_end or p_quota<a.used or a.ends_at<=statement_timestamp() then
     raise exception using errcode='22023',message='cp2_allocation_immutable_window_or_used_quota';
   end if;
   pre:=jsonb_build_object('startsAt',a.starts_at,'endsAt',a.ends_at,'quota',a.quota,'used',a.used);
   update public.voiceup_cp2_feature_allocation set quota=p_quota where id=a.id returning * into a;
 else
   if exists(select 1 from public.voiceup_cp2_feature_allocation
     where workspace_id=p_workspace_id and campaign_id=p_campaign_id and feature_key=p_feature
       and starts_at<p_end and ends_at>p_start) then
     raise exception using errcode='22023',message='cp2_allocation_overlap';
   end if;
   insert into public.voiceup_cp2_feature_allocation(workspace_id,campaign_id,feature_key,starts_at,ends_at,quota)
     values(p_workspace_id,p_campaign_id,p_feature,p_start,p_end,p_quota) returning * into a;
 end if;
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
   values(p_workspace_id,p_campaign_id,auth.uid(),'feature.allocation_updated',p_feature,pre,
     jsonb_build_object('startsAt',a.starts_at,'endsAt',a.ends_at,'quota',a.quota,'used',a.used));
end;
$$;

create function public.voiceup_cp2_record_feature_usage(p_workspace_id text,p_campaign_id text,p_feature text,
 p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare u public.voiceup_cp2_feature_usage%rowtype; q public.voiceup_cp2_feature_allocation%rowtype; v_workspace jsonb;
begin
 if p_feature is null or p_provider is null or p_units is null or p_units not between 1 and 9007199254740991
    or p_idempotency_key is null or char_length(btrim(p_idempotency_key)) not between 1 and 150
    or p_idempotency_key<>btrim(p_idempotency_key) then
   raise exception using errcode='22023',message='cp2_usage_invalid';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
 select * into u from public.voiceup_cp2_feature_usage where workspace_id=p_workspace_id and campaign_id=p_campaign_id
  and feature_key=p_feature and idempotency_key=p_idempotency_key;
 if found then
   if u.units<>p_units or u.provider_key<>p_provider then
     raise exception using errcode='22023',message='cp2_usage_replay_conflict';
   end if;
   return jsonb_build_object('receiptId',u.id,'replay',true);
 end if;
 select w.data into v_workspace from public.voiceup_workspaces w
   join public.voiceup_campaign_identity_registry c on c.workspace_id=w.id
   where w.id=p_workspace_id and c.campaign_id=p_campaign_id for share of w;
 if not found or not coalesce(v_workspace#>'{organization,enabledFeatureKeys}' @> jsonb_build_array(p_feature),false)
   or not exists(select 1 from jsonb_array_elements(v_workspace->'campaigns') c
     where c->>'id'=p_campaign_id and c->>'status'='Published' and nullif(c->>'archivedAt','') is null
       and (nullif(c->>'startDate','') is null or ((c->>'startDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and pg_input_is_valid(c->>'startDate','date') and c->>'startDate' <= to_char(current_date,'YYYY-MM-DD')))
       and (nullif(c->>'endDate','') is null or ((c->>'endDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         and pg_input_is_valid(c->>'endDate','date') and c->>'endDate' >= to_char(current_date,'YYYY-MM-DD'))))
   or not exists(select 1 from public.voiceup_cp2_feature_policy where feature_key=p_feature and enabled and provider_key=p_provider) then
   raise exception using errcode='42501',message='cp2_feature_not_enabled';
 end if;
 update public.voiceup_cp2_feature_allocation set used=used+p_units
   where workspace_id=p_workspace_id and campaign_id=p_campaign_id and feature_key=p_feature
    and starts_at<=statement_timestamp() and ends_at>statement_timestamp() and used<=quota-p_units returning * into q;
 if not found then raise exception using errcode='42501',message='cp2_feature_quota_exhausted'; end if;
 insert into public.voiceup_cp2_feature_usage(allocation_id,workspace_id,campaign_id,feature_key,provider_key,idempotency_key,units)
   values(q.id,p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units) returning * into u;
 return jsonb_build_object('receiptId',u.id,'replay',false,'remaining',q.quota-q.used);
end;
$$;

revoke all on function public.voiceup_cp2_features(text,text),public.voiceup_cp2_set_feature_policy(text,text,text,boolean,text),
 public.voiceup_cp2_set_feature_allocation(text,text,text,timestamptz,timestamptz,bigint),
 public.voiceup_cp2_record_feature_usage(text,text,text,text,text,bigint) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_features(text,text),public.voiceup_cp2_set_feature_policy(text,text,text,boolean,text),
 public.voiceup_cp2_set_feature_allocation(text,text,text,timestamptz,timestamptz,bigint) to authenticated;
grant execute on function public.voiceup_cp2_record_feature_usage(text,text,text,text,text,bigint) to service_role;

create or replace function public.voiceup_campaign_studio_editor_publish(
  p_workspace_id text, p_campaign_id text, p_revision_id uuid, p_expected_checksum text
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_role text;
  v_workspace public.voiceup_workspaces%rowtype;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
  v_campaign jsonb;
  v_configuration jsonb;
  v_current jsonb;
  v_next_campaign jsonb;
  v_next_campaigns jsonb;
  v_editor jsonb;
  v_first_publication boolean;
  v_limit integer;
  v_next_state jsonb;
begin
  v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  select * into strict v_workspace from public.voiceup_workspaces where id = p_workspace_id for update;
  v_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);
  if v_role is null then
    raise exception using errcode = '42501', message = 'campaign_studio_forbidden';
  end if;
  select * into v_revision from public.voiceup_campaign_studio_revisions
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and cp2_base_checksum is not null
    order by sequence desc limit 1;
  if not found or v_revision.id is distinct from p_revision_id
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  select value into strict v_campaign from jsonb_array_elements(v_workspace.data->'campaigns')
    where value->>'id' = p_campaign_id;
  v_current := public.voiceup_campaign_studio_configuration(v_campaign);
  v_configuration := v_current || (v_revision.snapshot->'configuration');
  v_first_publication := v_campaign->>'status' = 'Draft';
  if v_revision.status = 'published' and v_current = v_configuration then
    return public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  end if;
  if v_revision.status <> 'draft'
     or v_revision.cp2_base_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(
       case when v_revision.snapshot->>'configurationVersion' = '3' then v_current
       when v_revision.snapshot->>'configurationVersion' = '2' then v_current - array['qrLabel','donationCaption','localizedContent']
       else (select jsonb_object_agg(key,value) from jsonb_each(v_current) where key = any(array['title', 'description', 'appealContent', 'consentText', 'screenOtpEnabled', 'smsOtpEnabled'])) end
     ) then
    raise exception using errcode = '40001', message = 'campaign_studio_stale';
  end if;
  if v_campaign->>'status' not in ('Published','Draft') or v_campaign->>'status' is null
     or (v_role = 'campaign_admin' and (v_first_publication or v_campaign->'publishingLockedBySaas' = 'true'::jsonb))
     or not coalesce(v_workspace.data #>> '{organization,subscriptionStatus}' = 'Active' or (
       v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial' and (
         (v_first_publication and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null)
         or ((v_workspace.data #>> '{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
           and pg_input_is_valid(v_workspace.data #>> '{organization,trialEndsAt}', 'date')
           and (v_workspace.data #>> '{organization,trialEndsAt}') >= to_char(current_date, 'YYYY-MM-DD'))
       )
     ), false) then
    raise exception using errcode = '42501', message = 'campaign_studio_publish_unavailable';
  end if;
  if v_first_publication then
    -- Match the existing campaign limit for each currently supported plan.
    v_limit := case v_workspace.data #>> '{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(v_workspace.data->'campaigns') c
        where c->>'id' <> p_campaign_id and c->>'status' in ('Published','Paused')) then
      raise exception using errcode = '42501', message = 'campaign_studio_plan_limit';
    end if;
  end if;
  if not public.voiceup_campaign_studio_validate_configuration(v_configuration)
     or nullif(btrim(v_configuration->>'title'), '') is null
     or nullif(btrim(v_configuration->>'consentText'), '') is null then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_incomplete';
  end if;
  if v_first_publication and nullif(v_configuration->>'endDate','') is not null
     and (v_configuration->>'endDate')::date < current_date then
    raise exception using errcode = '22023', message = 'campaign_studio_publish_expired';
  end if;
  if v_role = 'campaign_admin' and (
    (v_campaign->'requiredFieldsLockedBySaas' = 'true'::jsonb and v_configuration->'requiredFields' is distinct from v_current->'requiredFields')
    or (v_campaign->'goalLockedBySaas' = 'true'::jsonb and v_configuration->'goal' is distinct from v_current->'goal')
    or (v_campaign->'authorityLockedBySaas' = 'true'::jsonb and v_configuration->'category' is distinct from v_current->'category')
    or (v_campaign->'datesLockedBySaas' = 'true'::jsonb and
      (v_configuration->'startDate',v_configuration->'endDate') is distinct from (v_current->'startDate',v_current->'endDate'))
  ) then
    raise exception using errcode = '42501', message = 'campaign_studio_configuration_locked';
  end if;
  if v_configuration->'studioVerificationUsesCampaignFlags' = 'true'::jsonb
     and (jsonb_typeof(v_configuration->'screenOtpEnabled') is distinct from 'boolean'
       or jsonb_typeof(v_configuration->'smsOtpEnabled') is distinct from 'boolean') then
    raise exception using errcode = '22023', message = 'campaign_studio_verification_mode_required';
  end if;
  if v_configuration->'smsOtpEnabled' = 'true'::jsonb
     and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and not coalesce((v_workspace.data #> '{organization,enabledFeatureKeys}') @> '["sms"]'::jsonb, false) then
    raise exception using errcode = '42501', message = 'campaign_studio_sms_not_allocated';
  end if;

  if v_configuration->'smsOtpEnabled' = 'true'::jsonb and v_current->'smsOtpEnabled' is distinct from 'true'::jsonb
     and exists(select 1 from public.voiceup_cp2_feature_policy where feature_key='sms') then
    if not exists(select 1 from public.voiceup_cp2_feature_policy where feature_key='sms' and enabled)
       or not exists(select 1 from public.voiceup_cp2_feature_allocation
          where workspace_id=p_workspace_id and campaign_id=p_campaign_id and feature_key='sms'
            and starts_at<=statement_timestamp() and ends_at>statement_timestamp() and used<quota) then
      raise exception using errcode='42501',message='campaign_studio_sms_not_allocated';
    end if;
  end if;
  v_next_campaign := public.voiceup_campaign_studio_apply_configuration(v_campaign,v_configuration) || '{"status":"Published"}'::jsonb;
  select jsonb_agg(case when value->>'id' = p_campaign_id then v_next_campaign else value end order by ordinality)
    into v_next_campaigns from jsonb_array_elements(v_workspace.data->'campaigns') with ordinality;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions set status = 'published', published_at = clock_timestamp(), published_by = auth.uid()
    where id = v_revision.id;
  v_next_state := jsonb_set(v_workspace.data, '{campaigns}', v_next_campaigns);
  if v_first_publication and v_workspace.data #>> '{organization,subscriptionStatus}' = 'Trial'
     and nullif(v_workspace.data #>> '{organization,trialEndsAt}', '') is null then
    v_next_state := jsonb_set(v_next_state,'{organization,trialEndsAt}',to_jsonb(to_char(current_date + 1,'YYYY-MM-DD')));
  end if;
  perform public.voiceup_commit_workspace_state_v2(
    p_workspace_id, v_workspace.updated_at, v_workspace.data, v_next_state, '[]'::jsonb,
    false, auth.uid(), 'campaign_studio_revision'
  );
  v_editor := public.voiceup_campaign_studio_editor_state(p_workspace_id, p_campaign_id);
  if v_editor->'current' is distinct from v_configuration or not exists (
    select 1 from public.voiceup_public_campaign_index projection
    where projection.workspace_id = p_workspace_id and projection.campaign_id = p_campaign_id
      and projection.status = 'Published'
      and public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration
  ) then
    raise exception using errcode = '40001', message = 'campaign_studio_projection_conflict';
  end if;
  return v_editor;
end;
$$;

-- BEGIN REVIEWED SOURCE 20261210100500_campaignos_cp2_lifecycle.sql 644cb8de19ae62e926d2b31a0a12e3baa36d52308d6fac53423fdfb7a02ed70e
-- Pause and resume in the canonical workspace transaction without rewriting campaign history.

create function public.voiceup_cp2_lifecycle_state(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare c jsonb; v_updated timestamptz;
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select item.value,w.updated_at into strict c,v_updated
    from public.voiceup_workspaces w cross join lateral jsonb_array_elements(w.data->'campaigns') item
    where w.id=p_workspace_id and item.value->>'id'=p_campaign_id;
  return jsonb_build_object('status',c->>'status','archived',nullif(c->>'archivedAt','') is not null,
    'token',public.voiceup_campaign_studio_snapshot_checksum(jsonb_build_array(p_workspace_id,p_campaign_id,v_updated,c->>'status')));
end;
$$;

create function public.voiceup_cp2_transition_lifecycle(p_workspace_id text,p_campaign_id text,p_action text,p_token text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  w public.voiceup_workspaces%rowtype;
  c jsonb;
  state jsonb;
  v_target text;
  v_end text;
  v_limit integer;
  v_campaigns jsonb;
begin
  if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id,0));
  select * into strict w from public.voiceup_workspaces where id=p_workspace_id for update;
  state:=public.voiceup_cp2_lifecycle_state(p_workspace_id,p_campaign_id);
  if p_token is null or p_token is distinct from state->>'token' then
    raise exception using errcode='40001',message='campaign_studio_lifecycle_stale';
  end if;
  if state->'archived'='true'::jsonb then
    raise exception using errcode='42501',message='campaign_studio_lifecycle_unavailable';
  end if;
  if p_action='pause' and state->>'status'='Published' then
    v_target:='Paused';
  elsif p_action='resume' and state->>'status'='Paused' then
    v_target:='Published';
    select value into strict c from jsonb_array_elements(w.data->'campaigns') where value->>'id'=p_campaign_id;
    v_end:=nullif(c->>'endDate','');
    if v_end is not null and (v_end !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         or not pg_input_is_valid(v_end,'date') or v_end < to_char(current_date,'YYYY-MM-DD')) then
      raise exception using errcode='22023',message='campaign_studio_lifecycle_expired';
    end if;
    if not coalesce(w.data#>>'{organization,subscriptionStatus}'='Active' or (
      w.data#>>'{organization,subscriptionStatus}'='Trial'
      and (w.data#>>'{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and pg_input_is_valid(w.data#>>'{organization,trialEndsAt}','date')
      and (w.data#>>'{organization,trialEndsAt}') >= to_char(current_date,'YYYY-MM-DD')
    ),false) then
      raise exception using errcode='42501',message='campaign_studio_publish_unavailable';
    end if;
    v_limit:=case w.data#>>'{organization,plan}'
      when 'Free Trial' then 1 when 'Starter' then 1 when 'Growth' then 5 when 'Professional' then 5
      when 'Pro Movement' then null when 'Enterprise' then null else 0 end;
    if v_limit is not null and v_limit <= (select count(*) from jsonb_array_elements(w.data->'campaigns') item
      where item->>'id'<>p_campaign_id and item->>'status' in ('Published','Paused')) then
      raise exception using errcode='42501',message='campaign_studio_plan_limit';
    end if;
  else
    raise exception using errcode='22023',message='campaign_studio_lifecycle_unavailable';
  end if;
  select jsonb_agg(case when value->>'id'=p_campaign_id then jsonb_set(value,'{status}',to_jsonb(v_target)) else value end order by ordinality)
    into v_campaigns from jsonb_array_elements(w.data->'campaigns') with ordinality;
  perform public.voiceup_commit_workspace_state_v2(p_workspace_id,w.updated_at,w.data,
    jsonb_set(w.data,'{campaigns}',v_campaigns),'[]'::jsonb,false,auth.uid(),'campaign_studio_lifecycle');
  insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
    values (p_workspace_id,p_campaign_id,auth.uid(),'campaign_'||p_action,p_campaign_id,
      jsonb_build_object('status',state->>'status'),jsonb_build_object('status',v_target));
  return public.voiceup_cp2_lifecycle_state(p_workspace_id,p_campaign_id);
end;
$$;

revoke all on function public.voiceup_cp2_lifecycle_state(text,text),public.voiceup_cp2_transition_lifecycle(text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.voiceup_cp2_lifecycle_state(text,text),public.voiceup_cp2_transition_lifecycle(text,text,text,text)
  to authenticated;

-- BEGIN REVIEWED SOURCE 20261210100600_campaignos_full_configuration.sql 31ce0ac44ab76ea0fa6e57883d8bbb6d4a1058d9fd702ec06cad0d484a08bd7d
-- Forward-only CP2 extension. No signer, wallet, principal or historical revision rewrite.
alter function public.voiceup_campaign_studio_configuration(jsonb) rename to voiceup_campaign_studio_configuration_v3;
alter function public.voiceup_campaign_studio_validate_configuration(jsonb) rename to voiceup_campaign_studio_validate_configuration_v3;

create function public.voiceup_cp2_extended_configuration_keys() returns text[] language sql immutable set search_path=pg_catalog as $$
 select array['objectives','authorityTargetLevel','authoritySelectionMode','selectedAuthorityId','geographyMode','campaignScope',
 'country','state','district','block','panchayat','location','postalCode','locationReference','signerLocationRestrictionLevel',
 'heroImage','heroImagePosition','heroImageZoom','campaignVideoUrl','donationEnabled','donationUpiId','donationQrImage',
 'donationPaymentDetails','donationAllowOneTime','donationAllowRecurring'];
$$;
create function public.voiceup_campaign_studio_configuration(p_campaign jsonb)
returns jsonb language sql immutable set search_path=pg_catalog,public as $$
 select public.voiceup_campaign_studio_configuration_v3(p_campaign) ||
   (select jsonb_object_agg(k,p_campaign->k) from unnest(public.voiceup_cp2_extended_configuration_keys()) k);
$$;
create function public.voiceup_campaign_studio_validate_configuration(p_configuration jsonb)
returns boolean language plpgsql immutable set search_path=pg_catalog,public as $$
declare k text; v jsonb; choices jsonb := '{"authorityTargetLevel":["district","state","country"],"authoritySelectionMode":["admin_enforced","public_choice"],"geographyMode":["india_detailed","global"],"campaignScope":["local","city","state_province","national","global"],"signerLocationRestrictionLevel":["none","state","district","block","panchayat"]}';
begin
 if not coalesce(public.voiceup_campaign_studio_validate_configuration_v3(p_configuration-public.voiceup_cp2_extended_configuration_keys()),false) then return false; end if;
 foreach k in array public.voiceup_cp2_extended_configuration_keys() loop
  v:=p_configuration->k;
  if v is null or v='null'::jsonb then continue; end if;
  if k in ('donationEnabled','donationAllowOneTime','donationAllowRecurring') then
   if jsonb_typeof(v)<>'boolean' then return false; end if;
  elsif k='heroImageZoom' then
   if jsonb_typeof(v)<>'number' then return false; end if;
   if (v#>>'{}')::numeric not between 0.1 and 5 then return false; end if;
  elsif k='locationReference' then
   if jsonb_typeof(v)<>'object' or coalesce(v->>'verificationState','') not in ('canonical_verified','legacy_unresolved','unverified_custom','unverified_observation') then return false; end if;
  else
   if jsonb_typeof(v)<>'string' or char_length(v#>>'{}')>(case when k in ('heroImage','donationQrImage') then 2000000 when k in ('objectives','donationPaymentDetails') then 12000 else 2048 end) then return false; end if;
   if choices?k and not (choices->k @> jsonb_build_array(v)) then return false; end if;
   if k in ('heroImage','campaignVideoUrl','donationQrImage') and v#>>'{}'<>'' and
      not ((v#>>'{}') ~ '^https://[^[:space:]<>]+$' or (v#>>'{}') ~ '^/[^/[:space:]<>]'
        or (k in ('heroImage','donationQrImage') and (v#>>'{}') ~ '^data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$')) then return false; end if;
  end if;
 end loop;
 return true;
end;
$$;

create function public.voiceup_cp2_configuration_context(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare w jsonb; c jsonb;
begin
 if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
  raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
 select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
 return jsonb_build_object('slug',c->>'slug','organizationName',w#>>'{organization,name}',
  'authorities',coalesce((select jsonb_agg(jsonb_build_object('id',a->>'id','name',a->>'name','level',a->>'level','category',a->>'category'))
    from jsonb_array_elements(coalesce(w->'authorities','[]'::jsonb)) a),'[]'::jsonb));
end;
$$;

create function public.voiceup_cp2_validate_extended_scope(p_workspace_id text,p_campaign_id text,p_configuration jsonb)
returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare w jsonb; c jsonb; a jsonb; r text; loc jsonb; j jsonb; k text; label text;
 geo_keys text[]:=array['country','state','district','block','panchayat','locationReference','geographyMode','campaignScope'];
begin
 r:=public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id);
 if r is null then raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
 select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
 loc:=nullif(p_configuration->'locationReference','null'::jsonb);
 if loc is not null then
  if loc->>'verificationState'='canonical_verified' then loc:=public.voiceup_validate_persisted_location_reference_v1(loc);
  elsif loc is distinct from nullif(c->'locationReference','null'::jsonb) then
   raise exception using errcode='22023',message='campaign_studio_canonical_location_required';
  else loc:=null; end if;
 end if;
 if loc is not null then
  foreach k in array array['country','state','district','block','panchayat'] loop
   -- Same compatibility projection as CanonicalLocationLegacyAdapter: urban
   -- local bodies occupy block, gram panchayats and wards occupy panchayat.
   select node->>'labelSnapshot' into label
    from jsonb_array_elements((loc->'lineageSnapshot')||jsonb_build_array(loc)) with ordinality items(node,ordinal)
    where (k not in ('block','panchayat') and node->>'level'=k)
      or (k='block' and (node->>'level'='block' or node->>'entityKind' in
        ('municipality','municipal_corporation','nagar_panchayat','notified_area_council','town_panchayat','other_local_body')))
      or (k='panchayat' and (node->>'entityKind'='gram_panchayat' or node->>'level'='ward'))
    order by ordinal desc limit 1;
   -- Preserve an exact pre-existing tuple during unrelated copy edits. Changing
   -- its reference OR label requires the canonical projection; no new labels
   -- or jurisdiction can be obtained from this compatibility exception.
   if label is not null and label is distinct from p_configuration->>k
     and (nullif(p_configuration->'locationReference','null'::jsonb) is distinct from nullif(c->'locationReference','null'::jsonb)
       or nullif(p_configuration->k,'null'::jsonb) is distinct from nullif(c->k,'null'::jsonb)) then
    raise exception using errcode='22023',message='campaign_studio_location_label_mismatch'; end if;
   if label is null and nullif(p_configuration->>k,'') is not null and
     (p_configuration->>k is distinct from c->>k or (k<>'country' and nullif(p_configuration->'locationReference','null'::jsonb) is distinct from nullif(c->'locationReference','null'::jsonb))) then
    raise exception using errcode='22023',message='campaign_studio_location_label_mismatch'; end if;
  end loop;
 end if;
 if exists(select 1 from unnest(geo_keys) key where p_configuration->key is distinct from public.voiceup_campaign_studio_configuration(c)->key)
    and not (p_configuration->>'campaignScope'='global' and coalesce(p_configuration->>'signerLocationRestrictionLevel','none')='none')
    and loc is null then raise exception using errcode='22023',message='campaign_studio_canonical_location_required'; end if;
 if c->>'status'='Draft' and nullif(p_configuration->>'campaignScope','') is not null
    and p_configuration->>'campaignScope'<>'global' and loc is null then
  -- Saving a partial draft is allowed; the publication caller marks its context.
  if current_setting('voiceup.cp2.publishing',true)='true' then
   raise exception using errcode='22023',message='campaign_studio_canonical_location_required'; end if;
 end if;
 if r='campaign_admin' then
  if c->'authorityLockedBySaas'='true'::jsonb and exists(select 1 from unnest(array['authorityTargetLevel','authoritySelectionMode','selectedAuthorityId']) key
    where p_configuration->key is distinct from public.voiceup_campaign_studio_configuration(c)->key) then
    raise exception using errcode='42501',message='campaign_studio_configuration_locked'; end if;
  if c->'donationLockedBySaas'='true'::jsonb and exists(select 1 from jsonb_each(p_configuration) item where item.key like 'donation%'
    and item.value is distinct from public.voiceup_campaign_studio_configuration(c)->item.key) then
    raise exception using errcode='42501',message='campaign_studio_configuration_locked'; end if;
  select cp2_jurisdiction into j from public.workspace_resource_members where workspace_id=p_workspace_id and resource_id=p_campaign_id
   and user_id=auth.uid() and application_key='voiceup' and resource_type='campaign' and role='campaign_admin' and active and revoked_at is null;
  if j is not null and not public.voiceup_cp2_jurisdiction_covers(j,loc) then
   raise exception using errcode='42501',message='campaign_studio_jurisdiction_forbidden'; end if;
 end if;
 if nullif(p_configuration->>'selectedAuthorityId','') is not null then
  select value into a from jsonb_array_elements(coalesce(w->'authorities','[]'::jsonb))
   where value->>'id'=p_configuration->>'selectedAuthorityId';
  if a is null and p_configuration->>'selectedAuthorityId'=c->>'selectedAuthorityId' and not exists(
    select 1 from unnest(geo_keys||array['authorityTargetLevel','authoritySelectionMode','category']) key
    where p_configuration->key is distinct from public.voiceup_campaign_studio_configuration(c)->key) then
   -- Preserve an unchanged historical binding without inventing its authority.
   return;
  end if;
  if a is null or (a->>'category' not in ('Any',p_configuration->>'category'))
    or (a->>'level' not in ('any',p_configuration->>'authorityTargetLevel')) then
    raise exception using errcode='22023',message='campaign_studio_authority_invalid'; end if;
  if nullif(a->'jurisdictionLocationReference','null'::jsonb) is not null then
   if not public.voiceup_cp2_jurisdiction_covers(a->'jurisdictionLocationReference',loc) then
    raise exception using errcode='22023',message='campaign_studio_authority_jurisdiction_invalid'; end if;
  else
   foreach k in array array['state','district','block','panchayat'] loop
    if nullif(a->>k,'') is not null and a->>k is distinct from p_configuration->>k then
     raise exception using errcode='22023',message='campaign_studio_authority_jurisdiction_invalid'; end if;
   end loop;
  end if;
 end if;
end;
$$;

-- Preserve old checksums and snapshots; only new saves use configuration v4.
do $upgrade$
declare n text; definition text; marker text; extra text := 'public.voiceup_cp2_extended_configuration_keys()';
begin
 foreach n in array array['voiceup_campaign_studio_editor_save(text,text,uuid,text,jsonb,uuid)',
  'voiceup_campaign_studio_editor_publish(text,text,uuid,text)'] loop
  definition:=pg_get_functiondef(('public.'||n)::regprocedure);
  marker:='if not public.voiceup_campaign_studio_validate_configuration(v_configuration)';
  if strpos(definition,marker)=0 then raise exception 'CP2 revision validation contract changed'; end if;
  definition:=replace(definition,marker,
   case when n like '%editor_publish%' then 'perform set_config(''voiceup.cp2.publishing'',''true'',true);' || chr(10) else '' end ||
   'perform public.voiceup_cp2_validate_extended_scope(p_workspace_id,p_campaign_id,v_configuration);' || chr(10) || '  ' || marker);
  if n like '%editor_save%' then
   if strpos(definition,'''configurationVersion'', 3')=0 then raise exception 'CP2 save version contract changed'; end if;
   definition:=replace(definition,'''configurationVersion'', 3','''configurationVersion'', 4');
  else
   marker:='case when v_revision.snapshot->>''configurationVersion'' = ''3'' then v_current';
   if strpos(definition,marker)=0 then raise exception 'CP2 publish checksum contract changed'; end if;
   definition:=replace(definition,marker,'case when v_revision.snapshot->>''configurationVersion'' = ''4'' then v_current when v_revision.snapshot->>''configurationVersion'' = ''3'' then v_current - '||extra);
   definition:=replace(definition,'when v_revision.snapshot->>''configurationVersion'' = ''2'' then v_current - array',
     'when v_revision.snapshot->>''configurationVersion'' = ''2'' then v_current - '||extra||' - array');
   -- Canonical locationReference is deliberately PRIVATE in the established
   -- public projection. Verify the full persisted configuration separately,
   -- and compare the public row to the exact existing sanitizer output.
   marker:='public.voiceup_campaign_studio_configuration(projection.campaign) = v_configuration';
   if strpos(definition,marker)=0 then raise exception 'CP2 public projection contract changed'; end if;
   definition:=replace(definition,marker,
    'public.voiceup_campaign_studio_configuration(projection.campaign) = public.voiceup_campaign_studio_configuration(public.voiceup_sanitize_public_campaign_v1(v_next_campaign))');
  end if;
  execute definition;
 end loop;
end;
$upgrade$;
revoke all on function public.voiceup_campaign_studio_configuration_v3(jsonb),public.voiceup_campaign_studio_validate_configuration_v3(jsonb),
 public.voiceup_cp2_configuration_context(text,text),public.voiceup_cp2_validate_extended_scope(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_configuration_context(text,text) to authenticated;

-- BEGIN REVIEWED SOURCE 20261210100700_campaignos_draft_identity.sql e02205544c125c6e762fdd98ebe514f3e19930260343f4b1d71079be3281f312
-- The existing workspace writer remains the only canonical campaign writer.
-- A repeated create with the same permanent campaign ID is never a second create.
create function public.voiceup_cp2_save_campaign_draft(p_workspace_id text,p_campaign jsonb,p_expected_campaign jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare w public.voiceup_workspaces%rowtype; c jsonb; next_campaign jsonb; items jsonb; role_count integer;
begin
 if auth.uid() is null or coalesce(auth.role(),'')<>'authenticated' then
  raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 select count(*) into role_count from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=auth.uid()
  and active and role in ('platform_owner','workspace_admin');
 if role_count<>1 then raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 if jsonb_typeof(p_campaign)<>'object' or nullif(btrim(p_campaign->>'id'),'') is null or char_length(p_campaign->>'id')>150
  or nullif(p_campaign->>'slug','') is null or (p_campaign->>'slug') !~ '^[a-z0-9][a-z0-9-]{0,149}$' or nullif(btrim(p_campaign->>'title'),'') is null then
  raise exception using errcode='22023',message='campaign_studio_draft_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace_id||':'||(p_campaign->>'id'),0));
 select * into strict w from public.voiceup_workspaces where id=p_workspace_id for update;
 -- Keep the authorization row stable until the canonical write commits.
 perform 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=auth.uid()
  and active and role in ('platform_owner','workspace_admin') for share;
 if not exists(select 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=auth.uid()
    and active and role in ('platform_owner','workspace_admin')) then
  raise exception using errcode='42501',message='campaign_studio_forbidden'; end if;
 next_campaign:=(p_campaign-'adminPasscode') || '{"status":"Draft","adminPasscode":""}'::jsonb;
 select value into c from jsonb_array_elements(coalesce(w.data->'campaigns','[]'::jsonb)) where value->>'id'=next_campaign->>'id';
 if c is not null then
  if c=next_campaign then return c; end if;
  if c->>'status' is distinct from 'Draft' or c->>'slug' is distinct from next_campaign->>'slug'
    or p_expected_campaign is null or c is distinct from p_expected_campaign then
   raise exception using errcode='40001',message='campaign_studio_stale'; end if;
  if exists(select 1 from public.voiceup_campaign_studio_revisions where workspace_id=p_workspace_id and campaign_id=c->>'id' and cp2_base_checksum is not null) then
   raise exception using errcode='42501',message='campaign_studio_use_revision_editor'; end if;
  select jsonb_agg(case when value->>'id'=c->>'id' then next_campaign else value end order by ordinality) into items
   from jsonb_array_elements(w.data->'campaigns') with ordinality;
 else
  if not coalesce(w.data#>>'{organization,subscriptionStatus}'='Active' or (
    w.data#>>'{organization,subscriptionStatus}'='Trial' and (
      nullif(w.data#>>'{organization,trialEndsAt}','') is null or (
        (w.data#>>'{organization,trialEndsAt}') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
        and pg_input_is_valid(w.data#>>'{organization,trialEndsAt}','timestamptz')
        and left(w.data#>>'{organization,trialEndsAt}',10)>=to_char(current_date,'YYYY-MM-DD')))),false) then
   raise exception using errcode='42501',message='campaign_studio_subscription_inactive'; end if;
  -- Match the existing create contract: every saved campaign consumes a slot.
  -- Unknown plans retain the least-privileged Free Trial limit.
  if jsonb_array_length(coalesce(w.data->'campaigns','[]'::jsonb)) >= (case w.data#>>'{organization,plan}'
    when 'Growth' then 5 when 'Professional' then 5 when 'Pro Movement' then 2147483647
    when 'Enterprise' then 2147483647 else 1 end) then
   raise exception using errcode='42501',message='campaign_studio_campaign_limit'; end if;
  if p_expected_campaign is not null or exists(select 1 from public.voiceup_campaign_identity_registry where campaign_id=next_campaign->>'id') then
   raise exception using errcode='40001',message='campaign_studio_stale'; end if;
  items:=coalesce(w.data->'campaigns','[]'::jsonb)||jsonb_build_array(next_campaign);
 end if;
 if not public.voiceup_campaign_studio_validate_configuration(public.voiceup_campaign_studio_configuration(next_campaign)) then
  raise exception using errcode='22023',message='campaign_studio_configuration_invalid'; end if;
 perform public.voiceup_commit_workspace_state_v2(p_workspace_id,w.updated_at,w.data,jsonb_set(w.data,'{campaigns}',items),
  '[]'::jsonb,false,auth.uid(),'campaign_studio_draft');
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
  values(p_workspace_id,next_campaign->>'id',auth.uid(),'campaign.draft_saved',next_campaign->>'id',
    case when c is null then null else jsonb_build_object('status',c->>'status') end,jsonb_build_object('status','Draft'));
 return next_campaign;
end;
$$;
revoke all on function public.voiceup_cp2_save_campaign_draft(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_save_campaign_draft(text,jsonb,jsonb) to authenticated;

-- BEGIN REVIEWED SOURCE 20261210100800_campaignos_lifecycle_enforcement.sql fab44240533cb2806b03be5475b5de048ebd45815be2ec055e04b2cd86109b84
-- A derived lifecycle does not silently rewrite Published, extend dates,
-- reactivate suspended subscriptions or alter historical supporter records.
create function public.voiceup_cp2_campaign_availability(p_campaign jsonb,p_organization jsonb,p_today date)
returns text language sql immutable set search_path=pg_catalog as $$
 select case
  when nullif(p_campaign->>'archivedAt','') is not null or p_campaign->>'status'='Closed' then 'completed'
  when nullif(p_organization->>'subscriptionStatus','') is not null and p_organization->>'subscriptionStatus' not in ('Active','Trial') then 'suspended'
  when p_organization->>'subscriptionStatus'='Trial' and nullif(p_organization->>'trialEndsAt','') is not null and
   (left(p_organization->>'trialEndsAt',10) !~ '^\d{4}-\d{2}-\d{2}$'
    or not pg_input_is_valid(p_organization->>'trialEndsAt','timestamptz')
    or left(p_organization->>'trialEndsAt',10)<to_char(p_today,'YYYY-MM-DD')) then 'suspended'
  when p_campaign->>'status'='Draft' then 'draft'
  when nullif(p_campaign->>'endDate','') is not null and
   ((p_campaign->>'endDate') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_campaign->>'endDate','date') or p_campaign->>'endDate'<to_char(p_today,'YYYY-MM-DD')) then 'expired'
  when p_campaign->>'status'='Paused' then 'paused'
  when nullif(p_campaign->>'startDate','') is not null and
   ((p_campaign->>'startDate') !~ '^\d{4}-\d{2}-\d{2}$' or not pg_input_is_valid(p_campaign->>'startDate','date') or p_campaign->>'startDate'>to_char(p_today,'YYYY-MM-DD')) then 'scheduled'
  when p_campaign->>'status'='Published' then 'active' else 'draft' end;
$$;
alter function public.voiceup_cp2_lifecycle_state(text,text) rename to voiceup_cp2_lifecycle_state_v1;
create function public.voiceup_cp2_lifecycle_state(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb; w jsonb; c jsonb;
begin
 result:=public.voiceup_cp2_lifecycle_state_v1(p_workspace_id,p_campaign_id);
 select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
 select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
 return result||jsonb_build_object('availability',public.voiceup_cp2_campaign_availability(c,w->'organization',current_date));
end;
$$;
do $$ declare definition text; marker text; begin
 definition:=pg_get_functiondef('public.voiceup_cp2_transition_lifecycle(text,text,text,text)'::regprocedure);
 marker:='if p_action=''pause'' and state->>''status''=''Published'' then';
 if strpos(definition,marker)=0 then raise exception 'CP2 lifecycle contract changed'; end if;
 definition:=replace(definition,marker,'if p_action=''complete'' and state->>''status'' in (''Published'',''Paused'') then v_target:=''Closed''; elsif p_action=''pause'' and state->>''status''=''Published'' then');
 execute definition;
end; $$;

-- Enforce online acceptance inside the existing canonical workspace write,
-- including direct API callers. Existing verified records, profile edits and
-- historical paper processing are not reclassified or removed.
create function public.voiceup_cp2_guard_online_lifecycle()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare signer jsonb; c jsonb;
begin
 if new.data->'signers' is not distinct from old.data->'signers' then return new; end if;
 for signer in select value from jsonb_array_elements(coalesce(new.data->'signers','[]'::jsonb)) s
  where s->>'source'='online' and s->>'status'='verified'
   and not exists(select 1 from jsonb_array_elements(coalesce(old.data->'signers','[]'::jsonb)) prior
    where prior->>'id'=s->>'id' and prior->>'campaignId'=s->>'campaignId' and prior->>'status'='verified') loop
  select value into c from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) where value->>'id'=signer->>'campaignId';
  if c is null or public.voiceup_cp2_campaign_availability(c,new.data->'organization',current_date)<>'active' then
   raise exception using errcode='42501',message='campaign_participation_unavailable'; end if;
 end loop;
 return new;
end;
$$;
create trigger voiceup_cp2_guard_online_lifecycle_trigger before update of data on public.voiceup_workspaces
 for each row execute function public.voiceup_cp2_guard_online_lifecycle();
revoke all on function public.voiceup_cp2_guard_online_lifecycle(),public.voiceup_cp2_lifecycle_state_v1(text,text),
 public.voiceup_cp2_lifecycle_state(text,text) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_lifecycle_state(text,text) to authenticated;

-- BEGIN REVIEWED SOURCE 20261210100900_campaignos_provider_budget_enforcement.sql bc7b0aeb4b94761916ac913a1dd427fd1c7378a20457fe05ffef16c9ca0c2744
create table public.voiceup_cp2_feature_providers (
 feature_key text not null references public.voiceup_cp2_feature_catalog(feature_key),
 provider_key text not null check(provider_key ~ '^[a-z][a-z0-9_-]{0,47}$'),
 operational boolean not null default false,
 primary key(feature_key,provider_key)
);
insert into public.voiceup_cp2_feature_providers values
 ('public_signing','canonical',true),('sms','msg91',false),('communication_hub','resend',false),('secure_upload','supabase_storage',false);
alter table public.voiceup_cp2_feature_providers enable row level security;
revoke all on public.voiceup_cp2_feature_providers from public,anon,authenticated;
alter table public.voiceup_cp2_feature_allocation
 add column commercial_model text not null default 'free' check(commercial_model in ('per_signup','pay_per_use','subscription','prepaid','sponsored','free','negotiated')),
 add column unit_price_minor bigint not null default 0 check(unit_price_minor between 0 and 9007199254740991),
 add column budget_minor bigint check(budget_minor between 0 and 9007199254740991);

create function public.voiceup_cp2_register_feature_provider(p_feature text,p_provider text,p_operational boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='cp2_provider_admin_required'; end if;
 if p_operational is null then raise exception using errcode='22023',message='cp2_provider_invalid'; end if;
 -- This records trusted server-side adapter readiness, never a credential.
 insert into public.voiceup_cp2_feature_providers values(p_feature,p_provider,p_operational)
 on conflict(feature_key,provider_key) do update set operational=excluded.operational;
end; $$;

-- Customer workspace admins cannot manufacture quotas or change app policies.
do $$ declare n text; definition text; marker text; begin
 foreach n in array array['voiceup_cp2_set_feature_policy(text,text,text,boolean,text)',
  'voiceup_cp2_set_feature_allocation(text,text,text,timestamptz,timestamptz,bigint)'] loop
  definition:=pg_get_functiondef(('public.'||n)::regprocedure);
  marker:='begin';
  definition:=overlay(definition placing ('begin' || chr(10) ||
   ' if not coalesce(public.voiceup_is_platform_admin(),false) then raise exception using errcode=''42501'',message=''cp2_application_admin_required''; end if;' || chr(10) ||
   ' if p_feature not in (''sms'',''communication_hub'',''public_signing'') then raise exception using errcode=''42501'',message=''cp2_feature_adapter_unavailable''; end if;' || chr(10))
   from strpos(definition,marker) for char_length(marker));
  execute definition;
 end loop;
 -- Lock workspace before feature for consistent ordering with canonical writes.
 definition:=pg_get_functiondef('public.voiceup_cp2_record_feature_usage(text,text,text,text,text,bigint)'::regprocedure);
 marker:='perform pg_advisory_xact_lock';
 if strpos(definition,marker)=0 then raise exception 'CP2 metering lock contract changed'; end if;
 definition:=replace(definition,marker,'perform 1 from public.voiceup_workspaces where id=p_workspace_id for share; '||marker);
 marker:='and used<=quota-p_units';
 if strpos(definition,marker)=0 then raise exception 'CP2 metering quota contract changed'; end if;
 definition:=replace(definition,marker,marker||' and (budget_minor is null or (used::numeric+p_units::numeric)*unit_price_minor::numeric<=budget_minor::numeric)');
 execute definition;
end; $$;

create function public.voiceup_cp2_set_commercial_allocation(p_workspace_id text,p_campaign_id text,p_feature text,
 p_start timestamptz,p_model text,p_unit_price_minor bigint,p_budget_minor bigint)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare a public.voiceup_cp2_feature_allocation%rowtype;
begin
 if not coalesce(public.voiceup_is_platform_admin(),false) or public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is distinct from 'platform_owner' then
  raise exception using errcode='42501',message='cp2_application_admin_required'; end if;
 if p_model is null or p_model not in ('per_signup','pay_per_use','subscription','prepaid','sponsored','free','negotiated')
  or p_unit_price_minor is null or p_unit_price_minor not between 0 and 9007199254740991
  or (p_model='free' and p_unit_price_minor<>0) or (p_budget_minor is not null and p_budget_minor not between 0 and 9007199254740991) then
  raise exception using errcode='22023',message='cp2_commercial_invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended('voiceup:feature:'||p_feature,0));
 select * into a from public.voiceup_cp2_feature_allocation where workspace_id=p_workspace_id and campaign_id=p_campaign_id
  and feature_key=p_feature and starts_at=p_start for update;
 if not found or a.ends_at<=statement_timestamp() or (a.used>0 and (a.commercial_model<>p_model or a.unit_price_minor<>p_unit_price_minor))
   or (p_budget_minor is not null and a.used::numeric*p_unit_price_minor::numeric>p_budget_minor::numeric) then
  raise exception using errcode='22023',message='cp2_commercial_used_allocation_immutable'; end if;
 update public.voiceup_cp2_feature_allocation set commercial_model=p_model,unit_price_minor=p_unit_price_minor,budget_minor=p_budget_minor where id=a.id;
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,before_state,after_state)
 values(p_workspace_id,p_campaign_id,auth.uid(),'feature.commercial_updated',p_feature,
  jsonb_build_object('model',a.commercial_model,'unitPriceMinor',a.unit_price_minor,'budgetMinor',a.budget_minor),
  jsonb_build_object('model',p_model,'unitPriceMinor',p_unit_price_minor,'budgetMinor',p_budget_minor));
end; $$;

create function public.voiceup_cp2_admit_feature_internal(p_workspace_id text,p_campaign_id text,p_feature text,p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if not exists(select 1 from public.voiceup_campaign_identity_registry where workspace_id=p_workspace_id and campaign_id=p_campaign_id) then
  raise exception using errcode='42501',message='cp2_feature_scope_invalid'; end if;
 -- Absence preserves the old, separately enforced entitlement contract.
 if not exists(select 1 from public.voiceup_cp2_feature_policy where feature_key=p_feature) then return '{"managed":false}'::jsonb; end if;
 if not exists(select 1 from public.voiceup_cp2_feature_providers where feature_key=p_feature and provider_key=p_provider and operational) then
  raise exception using errcode='42501',message='cp2_provider_configuration_required'; end if;
 return public.voiceup_cp2_record_feature_usage(p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units)||'{"managed":true}'::jsonb;
end; $$;
create function public.voiceup_cp2_admit_feature(p_workspace_id text,p_campaign_id text,p_feature text,p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='cp2_service_required'; end if;
 return public.voiceup_cp2_admit_feature_internal(p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units);
end; $$;

-- Native OTP reservation occurs BEFORE contacting its existing provider. The
-- trigger gates only public campaign SMS; no account-authentication OTP change.
create function public.voiceup_cp2_guard_campaign_sms_reservation()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare campaign text; c jsonb; w jsonb;
begin
 if new.purpose<>'public-signing' then return new; end if;
 campaign:=new.metadata->>'campaignId';
 if not exists(select 1 from public.voiceup_campaign_identity_registry where workspace_id=new.workspace_id and campaign_id=campaign
   and normalized_slug=lower(btrim(new.metadata->>'slug'))) then
  raise exception using errcode='42501',message='cp2_feature_scope_invalid'; end if;
 select data into strict w from public.voiceup_workspaces where id=new.workspace_id;
 select value into c from jsonb_array_elements(w->'campaigns') where value->>'id'=campaign;
 if c is null or public.voiceup_cp2_campaign_availability(c,w->'organization',current_date)<>'active' then
  raise exception using errcode='42501',message='campaign_participation_unavailable'; end if;
 if new.metadata->>'verificationMethod'='screen_otp' then return new; end if;
 perform public.voiceup_cp2_admit_feature(new.workspace_id,campaign,'sms','msg91','otp:'||new.id::text,1);
 return new;
end; $$;
create trigger voiceup_cp2_guard_campaign_sms_reservation_trigger before insert on public.voiceup_otp_challenges
 for each row execute function public.voiceup_cp2_guard_campaign_sms_reservation();

alter function public.voiceup_cp2_features(text,text) rename to voiceup_cp2_features_v1;
create function public.voiceup_cp2_features(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare result jsonb; features jsonb;
begin
 result:=public.voiceup_cp2_features_v1(p_workspace_id,p_campaign_id);
 select jsonb_agg(item || jsonb_build_object(
  'governanceSupported',item->>'featureKey' in ('sms','communication_hub','public_signing'),
  'providers',coalesce((select jsonb_agg(jsonb_build_object('key',provider_key,'operational',operational) order by provider_key)
    from public.voiceup_cp2_feature_providers where feature_key=item->>'featureKey'),'[]'::jsonb),
  'allocation',case when a.id is null then null else jsonb_build_object('startsAt',a.starts_at,'endsAt',a.ends_at,'quota',a.quota,'used',a.used,
    'remaining',a.quota-a.used,'commercialModel',a.commercial_model,'unitPriceMinor',a.unit_price_minor,'budgetMinor',a.budget_minor) end,
  'status',case when item->'policyConfigured'<>'true'::jsonb then 'legacy' when item->'enabled'<>'true'::jsonb then 'disabled'
    when not exists(select 1 from public.voiceup_cp2_feature_providers where feature_key=item->>'featureKey' and provider_key=item->>'providerKey' and operational) then 'configuration_required'
    when a.id is null then 'not_allocated' when a.used>=a.quota or (a.budget_minor is not null and (a.used::numeric+1)*a.unit_price_minor>a.budget_minor) then 'exhausted' else 'available' end)) into features
 from jsonb_array_elements(result->'features') item left join lateral (
  select * from public.voiceup_cp2_feature_allocation where workspace_id=p_workspace_id and campaign_id=p_campaign_id
    and feature_key=item->>'featureKey' and starts_at<=statement_timestamp() and ends_at>statement_timestamp() order by starts_at desc limit 1
 ) a on true;
 return result||jsonb_build_object('canSetPolicy',(result->'canSetPolicy'='true'::jsonb and public.voiceup_is_platform_admin()),
  'canAllocate',(result->'canSetPolicy'='true'::jsonb and public.voiceup_is_platform_admin()),'features',coalesce(features,'[]'::jsonb),
  'history',coalesce((select jsonb_agg(to_jsonb(row) order by row.starts_at desc) from (
   select feature_key,starts_at,ends_at,quota,used,commercial_model,unit_price_minor,budget_minor from public.voiceup_cp2_feature_allocation
    where workspace_id=p_workspace_id and campaign_id=p_campaign_id order by starts_at desc limit 30) row),'[]'::jsonb));
end; $$;
revoke all on function public.voiceup_cp2_features_v1(text,text),public.voiceup_cp2_features(text,text),
 public.voiceup_cp2_register_feature_provider(text,text,boolean),public.voiceup_cp2_admit_feature(text,text,text,text,text,bigint),
 public.voiceup_cp2_admit_feature_internal(text,text,text,text,text,bigint),
 public.voiceup_cp2_guard_campaign_sms_reservation(),public.voiceup_cp2_set_commercial_allocation(text,text,text,timestamptz,text,bigint,bigint)
 from public,anon,authenticated;
grant execute on function public.voiceup_cp2_features(text,text),public.voiceup_cp2_set_commercial_allocation(text,text,text,timestamptz,text,bigint,bigint) to authenticated;
grant execute on function public.voiceup_cp2_register_feature_provider(text,text,boolean),public.voiceup_cp2_admit_feature(text,text,text,text,text,bigint) to service_role;

-- BEGIN REVIEWED SOURCE 20261210101000_campaignos_delegation_write_fence.sql b1365e4eb14b6d8df66f5f5dd27b701369a414153115fb19006a1d04fc618d83
create function public.voiceup_cp2_assign_existing_member(p_workspace_id text,p_campaign_id text,p_user_id uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare assignment uuid; slug text;
begin
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true then
  raise exception using errcode='42501',message='cp2_delegation_admin_required'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_workspace_id||':'||p_campaign_id,0));
 perform 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id
  and user_id in (auth.uid(),p_user_id) and active order by user_id for share;
 if coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin'),false) is not true
  or not exists(select 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_user_id
    and role='campaign_admin' and active) then
  raise exception using errcode='42501',message='cp2_existing_workspace_member_required'; end if;
 select normalized_slug into strict slug from public.voiceup_campaign_identity_registry where workspace_id=p_workspace_id and campaign_id=p_campaign_id;
 select id into assignment from public.workspace_resource_members where workspace_id=p_workspace_id and user_id=p_user_id and
  application_key='voiceup' and role='campaign_admin' and resource_type='campaign' and resource_id=p_campaign_id and active and revoked_at is null;
 if found then return assignment; end if;
 insert into public.workspace_resource_members(workspace_id,user_id,application_key,role,resource_type,resource_id,resource_slug,active,assigned_by)
 values(p_workspace_id,p_user_id,'voiceup','campaign_admin','campaign',p_campaign_id,slug,true,auth.uid()) returning id into assignment;
 insert into public.voiceup_cp2_audit(workspace_id,campaign_id,actor_id,action,resource_key,after_state)
  values(p_workspace_id,p_campaign_id,auth.uid(),'delegation.assigned',assignment::text,jsonb_build_object('userId',p_user_id));
 return assignment;
end; $$;

-- Applies to existing and new configuration writers, not only the Studio UI.
-- Public supporter writes do not change campaign configuration and are exempt.
create function public.voiceup_cp2_guard_delegated_configuration()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare c jsonb;
begin
 if new.data->'campaigns' is not distinct from old.data->'campaigns' or auth.uid() is null then return new; end if;
 if exists(select 1 from public.voiceup_workspace_members where workspace_id=old.id and user_id=auth.uid() and active
    and role in ('platform_owner','workspace_admin')) then return new; end if;
 if not exists(select 1 from public.voiceup_workspace_members where workspace_id=old.id and user_id=auth.uid() and active and role='campaign_admin') then return new; end if;
 for c in select value from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) item
  where not exists(select 1 from jsonb_array_elements(coalesce(old.data->'campaigns','[]'::jsonb)) prior where prior=item) loop
  if public.voiceup_cp2_campaign_role(old.id,c->>'id') is distinct from 'campaign_admin' then
   raise exception using errcode='42501',message='cp2_delegated_configuration_forbidden'; end if;
  perform public.voiceup_cp2_validate_extended_scope(old.id,c->>'id',public.voiceup_campaign_studio_configuration(c));
 end loop;
 if exists(select 1 from jsonb_array_elements(coalesce(old.data->'campaigns','[]'::jsonb)) prior
   where not exists(select 1 from jsonb_array_elements(coalesce(new.data->'campaigns','[]'::jsonb)) next where next->>'id'=prior->>'id')) then
  raise exception using errcode='42501',message='cp2_delegated_configuration_forbidden'; end if;
 return new;
end; $$;
create trigger voiceup_cp2_guard_delegated_configuration_trigger before update of data on public.voiceup_workspaces
 for each row execute function public.voiceup_cp2_guard_delegated_configuration();
revoke all on function public.voiceup_cp2_assign_existing_member(text,text,uuid),public.voiceup_cp2_guard_delegated_configuration() from public,anon,authenticated;
grant execute on function public.voiceup_cp2_assign_existing_member(text,text,uuid) to authenticated;

-- BEGIN REVIEWED SOURCE 20261210101100_campaignos_consumer_admission.sql 81843182fddeefd24bad592091c80930a63366ea463a617c8f5ea9a766b1ed91
-- Receipt scope comes from the private canonical queue, never caller metadata.
create function public.voiceup_cp2_admit_receipt(p_receipt_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare receipt public.voiceup_participation_email_receipts%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='cp2_service_required'; end if;
 select * into receipt from public.voiceup_participation_email_receipts where id=p_receipt_id and status='processing';
 if not found then raise exception using errcode='42501',message='cp2_receipt_scope_invalid'; end if;
 return public.voiceup_cp2_admit_feature_internal(receipt.workspace_id,receipt.campaign_id,'communication_hub','resend','receipt:'||p_receipt_id::text,1);
end; $$;
do $$ declare definition text; marker text; begin
 definition:=pg_get_functiondef('public.voiceup_cp2_guard_online_lifecycle()'::regprocedure);
 marker:='message=''campaign_participation_unavailable''; end if;';
 if strpos(definition,marker)=0 then raise exception 'CP2 participation lifecycle contract changed'; end if;
 definition:=replace(definition,marker,marker||chr(10)||
  ' perform public.voiceup_cp2_admit_feature_internal(new.id,signer->>''campaignId'',''public_signing'',''canonical'',''signing:''||(signer->>''id''),1);');
 execute definition;
end; $$;
revoke all on function public.voiceup_cp2_admit_receipt(uuid) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_admit_receipt(uuid) to service_role;

-- BEGIN REVIEWED SOURCE 20261210101200_campaignos_delegated_service_boundary.sql c0d166ec79ef63991f7fa7db2d33d79ff79e96a24a654b54a1421cc14ac2d623
-- Administrative workspace-save calls already carry the server-authenticated
-- actor UUID. Recheck that actor under the canonical writer's workspace lock;
-- a service JWT is not evidence of the actor's delegated authority.
create function public.voiceup_cp2_validate_delegated_actor_write(p_workspace_id text,p_before jsonb,p_after jsonb,p_actor uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare member_role text; member_active boolean; member_count integer; collection text; item jsonb; campaign text;
 assignment public.workspace_resource_members%rowtype; matches integer; old_location jsonb; new_location jsonb;
begin
 if p_actor is null then raise exception using errcode='42501',message='cp2_actor_required'; end if;
 -- Lock existing global authority before checking local membership.
 perform 1 from public.organization_members where user_id=p_actor and role='platform_owner' for share;
 if found then return; end if;
 perform 1 from public.voiceup_workspace_members where user_id=p_actor and role='platform_owner' and active order by workspace_id for share;
 if found then return; end if;
 perform 1 from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor for share;
 select count(*) into member_count from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor;
 if member_count=0 then raise exception using errcode='42501',message='cp2_actor_membership_missing'; end if;
 if member_count<>1 then raise exception using errcode='42501',message='cp2_actor_membership_ambiguous'; end if;
 select role,active into member_role,member_active from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor;
 if member_active is distinct from true then raise exception using errcode='42501',message='cp2_actor_membership_inactive'; end if;
 if member_role='workspace_admin' then return; end if;
 if member_role is distinct from 'campaign_admin' then raise exception using errcode='42501',message='cp2_actor_write_role_forbidden'; end if;
 if (p_before-array['campaigns','signers','scanItems','auditLogs']) is distinct from
    (p_after-array['campaigns','signers','scanItems','auditLogs']) then
  raise exception using errcode='42501',message='cp2_delegated_workspace_scope_forbidden'; end if;
 perform 1 from public.workspace_resource_members where workspace_id=p_workspace_id and user_id=p_actor
   and application_key='voiceup' and resource_type='campaign' and role='campaign_admin' order by id for share;
 foreach collection in array array['campaigns','signers','scanItems','auditLogs'] loop
  -- Inspect both sides: deletion or moving an existing resource cannot escape
  -- the old campaign's authorization by changing its new campaignId.
  for item in
   select prior.item from jsonb_array_elements(coalesce(p_before->collection,'[]'::jsonb)) prior(item)
    where not exists(select 1 from jsonb_array_elements(coalesce(p_after->collection,'[]'::jsonb)) next(item) where next.item=prior.item)
   union
   select next.item from jsonb_array_elements(coalesce(p_after->collection,'[]'::jsonb)) next(item)
    where not exists(select 1 from jsonb_array_elements(coalesce(p_before->collection,'[]'::jsonb)) prior(item) where prior.item=next.item)
  loop
   campaign:=coalesce(item->>'campaignId',item->>'id');
   select count(*) into matches from public.workspace_resource_members a
    join public.voiceup_campaign_identity_registry r on r.campaign_id=a.resource_id and r.workspace_id=a.workspace_id
    where a.workspace_id=p_workspace_id and a.user_id=p_actor and a.application_key='voiceup' and a.resource_type='campaign'
      and a.role='campaign_admin' and a.resource_id=campaign and a.active and a.revoked_at is null
      and (a.cp2_expires_at is null or a.cp2_expires_at>clock_timestamp())
      and (a.resource_slug is null or lower(btrim(a.resource_slug))=r.normalized_slug);
   if matches<>1 then raise exception using errcode='42501',message='cp2_delegated_actor_assignment_required'; end if;
   select * into strict assignment from public.workspace_resource_members a where a.workspace_id=p_workspace_id and a.user_id=p_actor
    and a.application_key='voiceup' and a.resource_type='campaign' and a.role='campaign_admin' and a.resource_id=campaign
    and a.active and a.revoked_at is null and (a.cp2_expires_at is null or a.cp2_expires_at>clock_timestamp());
   if assignment.cp2_jurisdiction is not null then
    select c->'locationReference' into old_location from jsonb_array_elements(p_before->'campaigns') c where c->>'id'=campaign;
    select c->'locationReference' into new_location from jsonb_array_elements(p_after->'campaigns') c where c->>'id'=campaign;
    if not public.voiceup_cp2_jurisdiction_covers(assignment.cp2_jurisdiction,old_location)
      or not public.voiceup_cp2_jurisdiction_covers(assignment.cp2_jurisdiction,new_location) then
     raise exception using errcode='42501',message='cp2_delegated_actor_jurisdiction_forbidden'; end if;
   end if;
  end loop;
 end loop;
end; $$;
revoke all on function public.voiceup_cp2_validate_delegated_actor_write(text,jsonb,jsonb,uuid) from public,anon,authenticated;

-- Preserve the canonical implementation and history source; expose only checked entry points.
do $$ declare definition text; marker text:='if current_state is not null and ('; begin
 definition:=pg_get_functiondef('public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)'::regprocedure);
 if (length(definition)-length(replace(definition,marker,'')))/length(marker)<>1 then raise exception 'CP2 canonical workspace writer contract changed'; end if;
end; $$;
alter function public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) rename to voiceup_cp2_commit_workspace_core;
revoke all on function public.voiceup_cp2_commit_workspace_core(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) from public,anon,authenticated,service_role;
create function public.voiceup_commit_workspace_state_v2(p_workspace_id text,p_expected_updated_at timestamptz,p_base_state jsonb,p_next_state jsonb,p_public_rows jsonb,p_allow_create boolean default false,p_actor_user_id uuid default null,p_change_source text default 'workspace_save')
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare current_state jsonb;
begin
 if p_change_source='workspace_save' then
  select data into strict current_state from public.voiceup_workspaces where id=p_workspace_id for update;
  perform public.voiceup_cp2_validate_delegated_actor_write(p_workspace_id,current_state,p_next_state,p_actor_user_id);
 end if;
 return public.voiceup_cp2_commit_workspace_core(p_workspace_id,p_expected_updated_at,p_base_state,p_next_state,p_public_rows,p_allow_create,p_actor_user_id,p_change_source);
end; $$;
revoke all on function public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) from public,anon,authenticated;
grant execute on function public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text) to service_role;
create function public.voiceup_cp2_commit_authorized_workspace(p_workspace_id text,p_expected_updated_at timestamptz,p_base_state jsonb,p_next_state jsonb,p_public_rows jsonb,p_allow_create boolean,p_actor_user_id uuid,p_change_source text,p_authorization_route text,p_expected_role text,p_customer_session_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare current_state jsonb; actual_role text;
begin
 if p_change_source is distinct from 'workspace_save' or p_allow_create is distinct from false then
  raise exception using errcode='42501',message='cp2_authorized_save_required'; end if;
 select data into strict current_state from public.voiceup_workspaces where id=p_workspace_id for update;
 if p_authorization_route='customer_session' then
  perform 1 from public.voiceup_customer_sessions where id=p_customer_session_id and workspace_id=p_workspace_id
   and role='organization_admin' and revoked_at is null and expires_at>clock_timestamp() and btrim(campaign_id)<>'' for share;
  if not found or p_expected_role is distinct from 'organization_admin' then
   raise exception using errcode='42501',message='cp2_customer_session_invalid'; end if;
 elsif p_authorization_route='platform_admin' then
  perform 1 from public.organization_members where user_id=p_actor_user_id and role='platform_owner' for share;
  if not found then
   perform 1 from public.voiceup_workspace_members where user_id=p_actor_user_id and role='platform_owner' and active order by workspace_id for share;
   if not found then raise exception using errcode='42501',message='cp2_platform_authority_lost'; end if;
  end if;
  if p_expected_role is distinct from 'platform_owner' then raise exception using errcode='42501',message='cp2_role_changed'; end if;
 elsif p_authorization_route='workspace_member' then
  select role into strict actual_role from public.voiceup_workspace_members where workspace_id=p_workspace_id and user_id=p_actor_user_id and active for share;
  if actual_role is distinct from p_expected_role then raise exception using errcode='42501',message='cp2_role_changed'; end if;
  if actual_role is null or actual_role not in ('workspace_admin','campaign_admin') then
    raise exception using errcode='42501',message='cp2_actor_write_role_forbidden'; end if;
   if actual_role='campaign_admin' then
   perform public.voiceup_cp2_validate_delegated_actor_write(p_workspace_id,current_state,p_next_state,p_actor_user_id);
  end if;
 else raise exception using errcode='42501',message='cp2_authorization_route_invalid'; end if;
 return public.voiceup_cp2_commit_workspace_core(p_workspace_id,p_expected_updated_at,p_base_state,p_next_state,p_public_rows,p_allow_create,p_actor_user_id,p_change_source);
end; $$;
revoke all on function public.voiceup_cp2_commit_authorized_workspace(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_commit_authorized_workspace(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text,text,text,uuid) to service_role;
notify pgrst,'reload schema';
-- Existing RPC grants, public signing, account ownership and provider paths are unchanged.

-- BEGIN REVIEWED SOURCE 20261210101300_organise_role_management_foundation.sql 71f8a85477beb5c777f6b813e1f9b16649bc2b42dc662cf9bee7e6ed8c2c9b64
-- ORGANISE role-management persistence foundation.
-- Prepared after the reserved CP2 20261210100000..20261210101200 sequence.
-- Additive only; execution requires the controlled CP2 migration handoff.

create extension if not exists pgcrypto;

create or replace function public.voiceup_organise_current_account_id()
returns uuid language sql stable security definer set search_path=pg_catalog,public as $$
  select account_id from public.voiceup_accounts where auth_user_id=auth.uid() and status='active'
$$;
revoke all on function public.voiceup_organise_current_account_id() from public,anon;
grant execute on function public.voiceup_organise_current_account_id() to authenticated,service_role;

create or replace function public.voiceup_organise_can_review(p_workspace_id text,p_campaign_id text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select auth.uid() is not null and coalesce(
    public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id)
      in ('platform_owner','workspace_admin','campaign_admin'),false)
$$;
revoke all on function public.voiceup_organise_can_review(text,text) from public,anon;
grant execute on function public.voiceup_organise_can_review(text,text) to authenticated,service_role;

create table public.voiceup_role_policies (
  policy_id text not null,
  version integer not null check(version>0),
  schema_version integer not null default 1 check(schema_version=1),
  configuration jsonb not null check(jsonb_typeof(configuration)='object'),
  effective_from timestamptz not null,
  active boolean not null default false,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key(policy_id,version)
);
create unique index voiceup_role_policies_one_active_idx on public.voiceup_role_policies(policy_id) where active;

insert into public.voiceup_role_policies(policy_id,version,configuration,effective_from,active)
values('campaignos-organise',1,jsonb_build_object(
  'requiredApprovals',1,'reviewSlaDays',7,'applicationExpiryDays',30,
  'rejectionCooldownDays',7,'invitationSubmissionWindowDays',30,
  'volunteerQualifiedReferralThreshold',3,'coordinatorQualifiedVolunteerThreshold',3,
  'automatedRetentionDeletion',false,'policiesApprovedThrough',17
),'2026-12-10T00:00:00Z',true)
on conflict(policy_id,version) do nothing;

create table public.voiceup_role_invitations (
  invitation_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  role_id text not null check(length(btrim(role_id))>0),
  inviter_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  intended_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  token_hash text not null unique check(length(token_hash)>=32),
  status text not null default 'pending' check(status in ('pending','accepted','declined','cancelled','expired','revoked')),
  policy_id text not null,
  policy_version integer not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check(expires_at>created_at),
  accepted_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  revocation_reason text,
  consumed_by_application_id uuid,
  version integer not null default 1 check(version>0),
  foreign key(policy_id,policy_version) references public.voiceup_role_policies(policy_id,version) on delete restrict,
  constraint voiceup_role_invitation_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_invitation_acceptance check(accepted_at is null or accepted_at<expires_at)
);
create unique index voiceup_role_invitation_active_recipient_idx on public.voiceup_role_invitations(
  tenant_id,workspace_id,campaign_id,jurisdiction_id,role_id,intended_account_id
) where status in ('pending','accepted') and consumed_by_application_id is null;
create index voiceup_role_invitation_scope_idx on public.voiceup_role_invitations(workspace_id,campaign_id,status,created_at desc);

create table public.voiceup_role_eligibility_snapshots (
  eligibility_snapshot_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_id text not null,
  policy_id text not null,
  policy_version integer not null,
  profile_complete boolean not null,
  qualification_count integer not null check(qualification_count>=0),
  qualification_required integer not null check(qualification_required>0),
  invitation_id uuid references public.voiceup_role_invitations(invitation_id) on delete restrict,
  evidence jsonb not null default '[]'::jsonb check(jsonb_typeof(evidence)='array'),
  eligible boolean not null,
  evaluated_at timestamptz not null default now(),
  valid_until timestamptz not null,
  evaluator text not null check(evaluator in ('authoritative_server','decision_revalidation')),
  foreign key(policy_id,policy_version) references public.voiceup_role_policies(policy_id,version) on delete restrict,
  constraint voiceup_role_eligibility_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_eligibility_window check(valid_until>evaluated_at),
  constraint voiceup_role_eligibility_result check(not eligible or profile_complete)
);
create index voiceup_role_eligibility_account_idx on public.voiceup_role_eligibility_snapshots(
  workspace_id,campaign_id,account_id,role_id,evaluated_at desc
);

create table public.voiceup_role_applications (
  application_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  applicant_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_id text not null,
  status text not null default 'submitted' check(status in (
    'submitted','under_review','more_information_required','approved','rejected','withdrawn','cancelled','expired'
  )),
  policy_id text not null,
  policy_version integer not null,
  invitation_id uuid references public.voiceup_role_invitations(invitation_id) on delete restrict,
  eligibility_snapshot_id uuid not null references public.voiceup_role_eligibility_snapshots(eligibility_snapshot_id) on delete restrict,
  submitted_at timestamptz not null default now(),
  review_due_at timestamptz not null,
  expires_at timestamptz not null,
  reviewed_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  reviewed_at timestamptz,
  decision_reason text,
  version integer not null default 1 check(version>0),
  foreign key(policy_id,policy_version) references public.voiceup_role_policies(policy_id,version) on delete restrict,
  constraint voiceup_role_application_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_application_windows check(review_due_at>submitted_at and expires_at>submitted_at)
);
alter table public.voiceup_role_invitations add constraint voiceup_role_invitation_consumed_application_fk
  foreign key(consumed_by_application_id) references public.voiceup_role_applications(application_id) on delete restrict;
create unique index voiceup_role_application_active_idx on public.voiceup_role_applications(
  tenant_id,workspace_id,campaign_id,jurisdiction_id,role_id,applicant_account_id
) where status in ('submitted','under_review','more_information_required');
create index voiceup_role_application_review_idx on public.voiceup_role_applications(workspace_id,campaign_id,status,review_due_at);

create table public.voiceup_role_approval_decisions (
  decision_id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.voiceup_role_applications(application_id) on delete restrict,
  reviewer_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  decision text not null check(decision in ('under_review','more_information_required','approved','rejected')),
  reason text not null check(length(btrim(reason))>0),
  eligibility_snapshot_id uuid references public.voiceup_role_eligibility_snapshots(eligibility_snapshot_id) on delete restrict,
  decided_at timestamptz not null default now()
);
create unique index voiceup_role_application_terminal_decision_idx
  on public.voiceup_role_approval_decisions(application_id) where decision in ('approved','rejected');

create table public.voiceup_role_assignments (
  assignment_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_id text not null,
  status text not null default 'active' check(status in ('active','suspended','revoked')),
  origin text not null check(origin in ('application','invitation','legacy')),
  application_id uuid references public.voiceup_role_applications(application_id) on delete restrict,
  reports_to_account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  approved_at timestamptz not null default now(),
  approved_by uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  revocation_reason text,
  version integer not null default 1 check(version>0),
  constraint voiceup_role_assignment_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_assignment_no_self_report check(reports_to_account_id is null or reports_to_account_id<>account_id)
);
create unique index voiceup_role_assignment_active_idx on public.voiceup_role_assignments(
  tenant_id,workspace_id,campaign_id,jurisdiction_id,role_id,account_id
) where status='active';
create index voiceup_role_assignment_scope_idx on public.voiceup_role_assignments(workspace_id,campaign_id,role_id,status);

create table public.voiceup_role_reporting_relationships (
  relationship_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  manager_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  manager_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  volunteer_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  volunteer_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  status text not null default 'active' check(status in ('active','revoked')),
  created_at timestamptz not null default now(),
  created_by uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  version integer not null default 1 check(version>0),
  constraint voiceup_role_relationship_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_relationship_no_self check(manager_account_id<>volunteer_account_id and manager_assignment_id<>volunteer_assignment_id)
);
create unique index voiceup_role_relationship_active_volunteer_idx
  on public.voiceup_role_reporting_relationships(volunteer_assignment_id) where status='active';
create index voiceup_role_relationship_manager_idx
  on public.voiceup_role_reporting_relationships(workspace_id,campaign_id,manager_assignment_id) where status='active';

create table public.voiceup_role_reporting_proposals (
  proposal_id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  jurisdiction_id text not null,
  jurisdiction_path text[] not null check(cardinality(jurisdiction_path)>0),
  proposal_kind text not null check(proposal_kind in (
    'coordinator_assignment_request','higher_coordinator_proposal','volunteer_reassignment_request'
  )),
  volunteer_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  proposed_manager_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  requester_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  requester_assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  status text not null default 'pending' check(status in ('pending','approved','rejected','cancelled')),
  reason text not null check(length(btrim(reason))>0),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.voiceup_accounts(account_id) on delete restrict,
  decision_reason text,
  relationship_id uuid references public.voiceup_role_reporting_relationships(relationship_id) on delete restrict,
  version integer not null default 1 check(version>0),
  constraint voiceup_role_proposal_tenant_scope check(tenant_id=workspace_id),
  constraint voiceup_role_proposal_no_self_assignment check(volunteer_assignment_id<>proposed_manager_assignment_id)
);
create index voiceup_role_proposal_queue_idx on public.voiceup_role_reporting_proposals(workspace_id,campaign_id,status,created_at);

create table public.voiceup_role_audit (
  audit_id bigint generated always as identity primary key,
  operation_id uuid not null,
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  actor_account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  action text not null,
  subject_type text not null,
  subject_id uuid not null,
  metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(metadata)='object'),
  occurred_at timestamptz not null default now(),
  constraint voiceup_role_audit_tenant_scope check(tenant_id=workspace_id),
  unique(operation_id,action,subject_type,subject_id)
);
create index voiceup_role_audit_scope_idx on public.voiceup_role_audit(workspace_id,campaign_id,occurred_at desc);

alter table public.voiceup_role_policies enable row level security;
alter table public.voiceup_role_invitations enable row level security;
alter table public.voiceup_role_eligibility_snapshots enable row level security;
alter table public.voiceup_role_applications enable row level security;
alter table public.voiceup_role_approval_decisions enable row level security;
alter table public.voiceup_role_assignments enable row level security;
alter table public.voiceup_role_reporting_relationships enable row level security;
alter table public.voiceup_role_reporting_proposals enable row level security;
alter table public.voiceup_role_audit enable row level security;

revoke all on public.voiceup_role_policies,public.voiceup_role_invitations,
  public.voiceup_role_eligibility_snapshots,public.voiceup_role_applications,
  public.voiceup_role_approval_decisions,public.voiceup_role_assignments,
  public.voiceup_role_reporting_relationships,public.voiceup_role_reporting_proposals,
  public.voiceup_role_audit from public,anon,authenticated;
grant select,insert,update on public.voiceup_role_policies,public.voiceup_role_invitations,
  public.voiceup_role_eligibility_snapshots,public.voiceup_role_applications,
  public.voiceup_role_approval_decisions,public.voiceup_role_assignments,
  public.voiceup_role_reporting_relationships,public.voiceup_role_reporting_proposals,
  public.voiceup_role_audit to service_role;
grant usage,select on sequence public.voiceup_role_audit_audit_id_seq to service_role;
grant select on public.voiceup_role_policies,
  public.voiceup_role_eligibility_snapshots,public.voiceup_role_applications,
  public.voiceup_role_approval_decisions,public.voiceup_role_assignments,
  public.voiceup_role_reporting_relationships,public.voiceup_role_reporting_proposals to authenticated;

create policy voiceup_role_policy_authenticated_read on public.voiceup_role_policies for select to authenticated using(active);
create policy voiceup_role_invitation_scoped_read on public.voiceup_role_invitations for select to authenticated using(
  intended_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_eligibility_owner_read on public.voiceup_role_eligibility_snapshots for select to authenticated using(
  account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_application_scoped_read on public.voiceup_role_applications for select to authenticated using(
  applicant_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_decision_scoped_read on public.voiceup_role_approval_decisions for select to authenticated using(exists(
  select 1 from public.voiceup_role_applications a where a.application_id=voiceup_role_approval_decisions.application_id and
   (a.applicant_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(a.workspace_id,a.campaign_id))));
create policy voiceup_role_assignment_scoped_read on public.voiceup_role_assignments for select to authenticated using(
  account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_relationship_scoped_read on public.voiceup_role_reporting_relationships for select to authenticated using(
  volunteer_account_id=public.voiceup_organise_current_account_id() or manager_account_id=public.voiceup_organise_current_account_id()
  or public.voiceup_organise_can_review(workspace_id,campaign_id));
create policy voiceup_role_proposal_scoped_read on public.voiceup_role_reporting_proposals for select to authenticated using(
  requester_account_id=public.voiceup_organise_current_account_id() or public.voiceup_organise_can_review(workspace_id,campaign_id));

create table public.voiceup_role_notification_events (
  notification_id uuid primary key default gen_random_uuid(),
  operation_id uuid not null,
  tenant_id text not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  recipient_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  event_kind text not null,
  subject_id uuid not null,
  channel text not null default 'in_app' check(channel='in_app'),
  created_at timestamptz not null default now(),
  constraint voiceup_role_notification_scope check(tenant_id=workspace_id),
  unique(operation_id,event_kind,subject_id,recipient_account_id,channel)
);

alter table public.voiceup_role_notification_events
  enable row level security;

revoke all on public.voiceup_role_notification_events
  from public,anon,authenticated;

grant select on public.voiceup_role_notification_events
  to authenticated;

create policy voiceup_role_notification_recipient_read
  on public.voiceup_role_notification_events
  for select to authenticated
  using (
    recipient_account_id=public.voiceup_organise_current_account_id()
  );

create index voiceup_role_notification_recipient_idx
  on public.voiceup_role_notification_events
  (recipient_account_id,workspace_id,campaign_id,created_at desc);

-- BEGIN REVIEWED SOURCE 20261210101400_organise_role_management_commands.sql 59a43bf435a47d76e9944ed249892c14bae718114c4fe6c782007f63a851601b
-- ORGANISE server-authorized command boundary.
-- Requires 20261210101300 and the reviewed CP2 authorization sequence through 20261210101200.

create or replace function public.voiceup_organise_path_contains(p_authority text[],p_target text[])
returns boolean language sql immutable set search_path=pg_catalog as $$
  select cardinality(p_authority)>0 and cardinality(p_authority)<=cardinality(p_target)
    and p_target[1:cardinality(p_authority)]=p_authority
$$;
revoke all on function public.voiceup_organise_path_contains(text[],text[]) from public,anon,authenticated;

create or replace function public.voiceup_get_role_management_snapshot(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_account uuid:=public.voiceup_organise_current_account_id(); v_review boolean;
begin
  if v_account is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  v_review:=public.voiceup_organise_can_review(p_workspace_id,p_campaign_id);
  if not v_review and not exists(
    select 1 from public.voiceup_role_applications a where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and a.applicant_account_id=v_account
    union all select 1 from public.voiceup_role_assignments a where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and a.account_id=v_account
    union all select 1 from public.voiceup_role_invitations i where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and i.intended_account_id=v_account
  ) then raise exception using errcode='42501',message='organise_scope_forbidden'; end if;
  return jsonb_build_object(
    'policy',(select to_jsonb(p) from public.voiceup_role_policies p where p.policy_id='campaignos-organise' and p.active),
    'invitations',(select coalesce(jsonb_agg((to_jsonb(i) - 'token_hash') order by i.created_at desc),'[]'::jsonb) from public.voiceup_role_invitations i
      where i.workspace_id=p_workspace_id and i.campaign_id=p_campaign_id and (v_review or i.intended_account_id=v_account)),
    'applications',(select coalesce(jsonb_agg(to_jsonb(a) order by a.submitted_at desc),'[]'::jsonb) from public.voiceup_role_applications a
      where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and (v_review or a.applicant_account_id=v_account)),
    'assignments',(select coalesce(jsonb_agg(to_jsonb(a) order by a.approved_at desc),'[]'::jsonb) from public.voiceup_role_assignments a
      where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id and (v_review or a.account_id=v_account)),
    'relationships',(select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]'::jsonb) from public.voiceup_role_reporting_relationships r
      where r.workspace_id=p_workspace_id and r.campaign_id=p_campaign_id and (v_review or r.volunteer_account_id=v_account or r.manager_account_id=v_account)),
    'proposals',(select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc),'[]'::jsonb) from public.voiceup_role_reporting_proposals p
      where p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id and (v_review or p.requester_account_id=v_account))
  );
end $$;

create or replace function public.voiceup_create_role_invitation(
  p_workspace_id text,p_campaign_id text,p_role_id text,p_intended_account_id uuid,
  p_jurisdiction_id text,p_jurisdiction_path text[],p_token_hash text,p_expires_at timestamptz,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_id uuid; v_authorized boolean;
begin
  if v_actor is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  if p_role_id not in ('volunteer','coordinator') or cardinality(p_jurisdiction_path)=0 or p_expires_at<=statement_timestamp()
    or length(coalesce(p_token_hash,''))<32 then raise exception using errcode='22023',message='organise_invitation_invalid'; end if;
  v_authorized:=public.voiceup_organise_can_review(p_workspace_id,p_campaign_id);
  if not v_authorized and p_role_id='volunteer' then
    select exists(select 1 from public.voiceup_role_assignments a where a.workspace_id=p_workspace_id and a.campaign_id=p_campaign_id
      and a.account_id=v_actor and a.role_id='coordinator' and a.status='active'
      and public.voiceup_organise_path_contains(a.jurisdiction_path,p_jurisdiction_path)) into v_authorized;
  end if;
  if not v_authorized then raise exception using errcode='42501',message='organise_invitation_forbidden'; end if;
  insert into public.voiceup_role_invitations(tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,role_id,
    inviter_account_id,intended_account_id,token_hash,status,policy_id,policy_version,expires_at)
  select p_workspace_id,p_workspace_id,p_campaign_id,p_jurisdiction_id,p_jurisdiction_path,p_role_id,v_actor,p_intended_account_id,
    p_token_hash,'pending',policy_id,version,p_expires_at from public.voiceup_role_policies where policy_id='campaignos-organise' and active
  returning invitation_id into v_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,v_actor,'role.invitation.created','invitation',v_id,jsonb_build_object('roleId',p_role_id));
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,p_intended_account_id,'role.invitation.created',v_id)
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;
  return v_id;
end $$;

create or replace function public.voiceup_accept_role_invitation(p_invitation_id uuid,p_token_hash text,p_expected_version integer,p_operation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_account uuid:=public.voiceup_organise_current_account_id(); v_inv public.voiceup_role_invitations%rowtype;
begin
  if v_account is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  select * into v_inv from public.voiceup_role_invitations where invitation_id=p_invitation_id for update;
  if not found then raise exception using errcode='P0002',message='organise_invitation_not_found'; end if;
  if v_inv.version is distinct from p_expected_version then raise exception using errcode='40001',message='organise_invitation_stale'; end if;
  if v_inv.status<>'pending' or v_inv.intended_account_id is distinct from v_account or p_token_hash is null or v_inv.token_hash is distinct from p_token_hash
    or statement_timestamp()>=v_inv.expires_at then raise exception using errcode='42501',message='organise_invitation_acceptance_invalid'; end if;
  update public.voiceup_role_invitations set status='accepted',accepted_at=statement_timestamp(),version=version+1 where invitation_id=v_inv.invitation_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id)
  values(p_operation_id,v_inv.tenant_id,v_inv.workspace_id,v_inv.campaign_id,v_account,'role.invitation.accepted','invitation',v_inv.invitation_id);
end $$;

create or replace function public.voiceup_revoke_role_invitation(
 p_invitation_id uuid,p_expected_version integer,p_reason text,p_operation_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_inv public.voiceup_role_invitations%rowtype;
begin
  select * into v_inv from public.voiceup_role_invitations where invitation_id=p_invitation_id for update;
  if not found then raise exception using errcode='P0002',message='organise_invitation_not_found'; end if;
  if v_actor is null or not public.voiceup_organise_can_review(v_inv.workspace_id,v_inv.campaign_id) then
    raise exception using errcode='42501',message='organise_invitation_revocation_forbidden'; end if;
  if v_inv.version is distinct from p_expected_version then raise exception using errcode='40001',message='organise_invitation_stale'; end if;
  if v_inv.status not in ('pending','accepted') or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='22023',message='organise_invitation_not_revocable'; end if;
  update public.voiceup_role_invitations set status='revoked',revoked_at=statement_timestamp(),revoked_by=v_actor,
    revocation_reason=btrim(p_reason),version=version+1 where invitation_id=v_inv.invitation_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_inv.tenant_id,v_inv.workspace_id,v_inv.campaign_id,v_actor,'role.invitation.revoked','invitation',v_inv.invitation_id,
    jsonb_build_object('reason',btrim(p_reason)));
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(p_operation_id,v_inv.tenant_id,v_inv.workspace_id,v_inv.campaign_id,v_inv.intended_account_id,'role.invitation.revoked',v_inv.invitation_id)
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;
end $$;

create or replace function public.voiceup_organise_policy_days(
 p_policy_id text,p_policy_version integer,p_setting text
) returns integer language plpgsql stable security definer
set search_path=pg_catalog,public as $$
declare v_days integer;
begin
  if p_setting not in (
    'rejectionCooldownDays',
    'reviewSlaDays',
    'applicationExpiryDays',
    'invitationSubmissionWindowDays'
  ) or p_setting is null then
    raise exception using errcode='22023',
      message='organise_policy_setting_invalid';
  end if;

  select (configuration->>p_setting)::integer into v_days
  from public.voiceup_role_policies
  where policy_id=p_policy_id and version=p_policy_version;

  if not found or v_days is null or v_days<=0 then
    raise exception using errcode='22023',
      message='organise_policy_duration_invalid';
  end if;

  return v_days;
end $$;

revoke all on function public.voiceup_organise_policy_days(text,integer,text)
from public,anon,authenticated;

create or replace function public.voiceup_submit_role_application(
 p_eligibility_snapshot_id uuid,p_invitation_id uuid,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_account uuid:=public.voiceup_organise_current_account_id(); v_e public.voiceup_role_eligibility_snapshots%rowtype;
 v_i public.voiceup_role_invitations%rowtype; v_id uuid; v_now timestamptz:=statement_timestamp();
begin
  if v_account is null then raise exception using errcode='42501',message='organise_account_required'; end if;
  select * into v_e from public.voiceup_role_eligibility_snapshots where eligibility_snapshot_id=p_eligibility_snapshot_id for share;
  if not found or v_e.account_id<>v_account or not v_e.eligible or not v_e.profile_complete or v_e.valid_until<=v_now then
    raise exception using errcode='42501',message='organise_eligibility_invalid'; end if;
  if p_invitation_id is not null then
    select * into v_i from public.voiceup_role_invitations where invitation_id=p_invitation_id for update;
    if not found or v_i.status<>'accepted' or v_i.accepted_at is null or v_i.accepted_at>=v_i.expires_at
      or v_i.intended_account_id<>v_account or v_i.role_id<>v_e.role_id or v_i.workspace_id<>v_e.workspace_id
      or v_i.campaign_id<>v_e.campaign_id or v_i.jurisdiction_id<>v_e.jurisdiction_id or v_i.jurisdiction_path<>v_e.jurisdiction_path
      or v_i.policy_id<>v_e.policy_id or v_i.policy_version<>v_e.policy_version or v_i.consumed_by_application_id is not null
      or v_now>v_i.accepted_at+make_interval(days=>public.voiceup_organise_policy_days(v_i.policy_id,v_i.policy_version,'invitationSubmissionWindowDays')) or v_e.invitation_id is distinct from v_i.invitation_id then
      raise exception using errcode='42501',message='organise_invitation_binding_invalid'; end if;
  elsif v_e.invitation_id is not null or v_e.qualification_count<v_e.qualification_required then
    raise exception using errcode='42501',message='organise_qualification_threshold_required';
  end if;
  if exists (
    select 1
    from public.voiceup_role_applications a
    where a.tenant_id=v_e.tenant_id
      and a.workspace_id=v_e.workspace_id
      and a.campaign_id=v_e.campaign_id
      and a.applicant_account_id=v_account
      and a.role_id=v_e.role_id
      and a.jurisdiction_id=v_e.jurisdiction_id
      and a.status='rejected'
      and (
        a.reviewed_at is null
        or v_now < a.reviewed_at + make_interval(
          days=>public.voiceup_organise_policy_days(
            a.policy_id,a.policy_version,'rejectionCooldownDays'
          )
        )
      )
  ) then
    raise exception using errcode='42501',
      message='organise_rejection_cooldown_active';
  end if;
  insert into public.voiceup_role_applications(tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
    applicant_account_id,role_id,status,policy_id,policy_version,invitation_id,eligibility_snapshot_id,submitted_at,review_due_at,expires_at)
  values(v_e.tenant_id,v_e.workspace_id,v_e.campaign_id,v_e.jurisdiction_id,v_e.jurisdiction_path,v_account,v_e.role_id,'submitted',
    v_e.policy_id,v_e.policy_version,p_invitation_id,v_e.eligibility_snapshot_id,v_now,v_now+make_interval(days=>public.voiceup_organise_policy_days(v_e.policy_id,v_e.policy_version,'reviewSlaDays')),v_now+make_interval(days=>public.voiceup_organise_policy_days(v_e.policy_id,v_e.policy_version,'applicationExpiryDays')))
  returning application_id into v_id;
  if p_invitation_id is not null then update public.voiceup_role_invitations set consumed_by_application_id=v_id,version=version+1 where invitation_id=p_invitation_id; end if;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_e.tenant_id,v_e.workspace_id,v_e.campaign_id,v_account,'role.application.submitted','application',v_id,
    jsonb_build_object('roleId',v_e.role_id,'invitationId',p_invitation_id));
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(p_operation_id,v_e.tenant_id,v_e.workspace_id,v_e.campaign_id,v_account,'role.application.submitted',v_id)
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;
  return v_id;
end $$;

create or replace function public.voiceup_decide_role_application(
 p_application_id uuid,p_expected_version integer,p_decision text,p_reason text,
 p_current_eligibility_snapshot_id uuid,p_assignment_id uuid,p_operation_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_reviewer uuid:=public.voiceup_organise_current_account_id(); v_a public.voiceup_role_applications%rowtype;
 v_e public.voiceup_role_eligibility_snapshots%rowtype; v_i public.voiceup_role_invitations%rowtype; v_now timestamptz:=statement_timestamp();
begin
  select * into v_a from public.voiceup_role_applications where application_id=p_application_id for update;
  if not found then raise exception using errcode='P0002',message='organise_application_not_found'; end if;
  if v_reviewer is null or not public.voiceup_organise_can_review(v_a.workspace_id,v_a.campaign_id) or v_reviewer=v_a.applicant_account_id then
    raise exception using errcode='42501',message='organise_reviewer_forbidden'; end if;
  if v_a.version is distinct from p_expected_version then raise exception using errcode='40001',message='organise_application_stale'; end if;
  if v_a.status not in ('submitted','under_review','more_information_required') or v_now>=v_a.expires_at
    or p_decision not in ('under_review','more_information_required','approved','rejected') or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='22023',message='organise_decision_invalid'; end if;
  if exists(select 1 from public.voiceup_role_invitations i where i.invitation_id=v_a.invitation_id and i.inviter_account_id=v_reviewer) then
    raise exception using errcode='42501',message='organise_inviter_approver_separation_required'; end if;
  if p_decision='approved' then
    select * into v_e from public.voiceup_role_eligibility_snapshots where eligibility_snapshot_id=p_current_eligibility_snapshot_id for share;
    if not found or v_e.account_id<>v_a.applicant_account_id or v_e.role_id<>v_a.role_id or v_e.workspace_id<>v_a.workspace_id
      or v_e.campaign_id<>v_a.campaign_id or v_e.jurisdiction_id<>v_a.jurisdiction_id or v_e.policy_id<>v_a.policy_id
      or v_e.policy_version<>v_a.policy_version
      or v_e.tenant_id is distinct from v_a.tenant_id
      or v_e.jurisdiction_path is distinct from v_a.jurisdiction_path
      or v_e.invitation_id is distinct from v_a.invitation_id
      or v_e.eligible is distinct from true
      or v_e.profile_complete is distinct from true
      or v_e.valid_until is null or v_e.valid_until<=v_now
      or (
        v_a.invitation_id is null and (
          v_e.qualification_count is null
          or v_e.qualification_required is null
          or v_e.qualification_count<v_e.qualification_required
        )
      ) then
      raise exception using errcode='42501',message='organise_decision_eligibility_invalid'; end if;
    if v_a.invitation_id is not null then
      select * into v_i from public.voiceup_role_invitations where invitation_id=v_a.invitation_id for share;
      if not found or v_i.status<>'accepted' or v_i.accepted_at is null
        or v_i.consumed_by_application_id is distinct from v_a.application_id or v_i.intended_account_id<>v_a.applicant_account_id
        or v_a.submitted_at>v_i.accepted_at+make_interval(days=>public.voiceup_organise_policy_days(v_a.policy_id,v_a.policy_version,'invitationSubmissionWindowDays')) then raise exception using errcode='42501',message='organise_invitation_binding_invalid'; end if;
    end if;
    if p_assignment_id is null then raise exception using errcode='22023',message='organise_assignment_id_required'; end if;
    insert into public.voiceup_role_assignments(assignment_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
      account_id,role_id,status,origin,application_id,approved_at,approved_by)
    values(p_assignment_id,v_a.tenant_id,v_a.workspace_id,v_a.campaign_id,v_a.jurisdiction_id,v_a.jurisdiction_path,
      v_a.applicant_account_id,v_a.role_id,'active',case when v_a.invitation_id is null then 'application' else 'invitation' end,
      v_a.application_id,v_now,v_reviewer);
  end if;
  update public.voiceup_role_applications set status=p_decision,reviewed_by=v_reviewer,reviewed_at=v_now,
    decision_reason=btrim(p_reason),version=version+1 where application_id=v_a.application_id;
  insert into public.voiceup_role_approval_decisions(application_id,reviewer_account_id,decision,reason,eligibility_snapshot_id,decided_at)
  values(v_a.application_id,v_reviewer,p_decision,btrim(p_reason),p_current_eligibility_snapshot_id,v_now);
  insert into public.voiceup_role_notification_events(
    operation_id,tenant_id,workspace_id,campaign_id,
    recipient_account_id,event_kind,subject_id
  )
  values(
    p_operation_id,v_a.tenant_id,v_a.workspace_id,v_a.campaign_id,
    v_a.applicant_account_id,'role.application.'||p_decision,
    v_a.application_id
  )
  on conflict(
    operation_id,event_kind,subject_id,recipient_account_id,channel
  ) do nothing;

  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_a.tenant_id,v_a.workspace_id,v_a.campaign_id,v_reviewer,'role.application.'||p_decision,'application',v_a.application_id,
    jsonb_build_object('reason',btrim(p_reason),'assignmentId',p_assignment_id));
end $$;

create or replace function public.voiceup_organise_apply_reporting_relationship(
 p_workspace_id text,p_campaign_id text,p_volunteer_assignment_id uuid,p_expected_volunteer_version integer,
 p_manager_assignment_id uuid,p_expected_manager_version integer,p_relationship_id uuid,p_actor_account_id uuid,p_allow_qualification boolean
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_v public.voiceup_role_assignments%rowtype; v_m public.voiceup_role_assignments%rowtype; v_old uuid; v_cycle boolean;
begin
  select * into v_v from public.voiceup_role_assignments where assignment_id=p_volunteer_assignment_id for update;
  select * into v_m from public.voiceup_role_assignments where assignment_id=p_manager_assignment_id for share;
  if not found or v_v.assignment_id is null or v_m.assignment_id is null then raise exception using errcode='P0002',message='organise_reporting_assignment_not_found'; end if;
  if v_v.workspace_id<>p_workspace_id or v_v.campaign_id<>p_campaign_id or v_m.workspace_id<>p_workspace_id or v_m.campaign_id<>p_campaign_id
    or v_v.tenant_id is distinct from v_m.tenant_id or v_v.role_id<>'volunteer' or (v_m.role_id<>'coordinator' and not (p_allow_qualification is true and v_m.role_id='volunteer')) or v_v.status<>'active' or v_m.status<>'active'
    or v_v.version is distinct from p_expected_volunteer_version
    or v_m.version is distinct from p_expected_manager_version or v_v.account_id=v_m.account_id
    or not public.voiceup_organise_path_contains(v_m.jurisdiction_path,v_v.jurisdiction_path) then
    raise exception using errcode='40001',message='organise_reporting_assignment_invalid_or_stale'; end if;
  select relationship_id into v_old from public.voiceup_role_reporting_relationships
    where volunteer_assignment_id=v_v.assignment_id and status='active' for update;
  if exists(select 1 from public.voiceup_role_reporting_relationships where relationship_id=v_old and manager_assignment_id=v_m.assignment_id) then
    raise exception using errcode='23505',message='organise_reporting_assignment_unchanged'; end if;
  with recursive chain(account_id,depth) as (
    select v_m.account_id,0
    union all
    select r.manager_account_id,c.depth+1 from chain c join public.voiceup_role_reporting_relationships r
      on r.volunteer_account_id=c.account_id and r.status='active' and r.workspace_id=p_workspace_id and r.campaign_id=p_campaign_id and r.tenant_id=v_v.tenant_id and r.relationship_id is distinct from v_old where c.depth<100
  ) select exists(select 1 from chain where account_id=v_v.account_id or depth=100) into v_cycle;
  if v_cycle then raise exception using errcode='23514',message='organise_reporting_hierarchy_cycle'; end if;
  if v_old is not null then update public.voiceup_role_reporting_relationships set status='revoked',revoked_at=statement_timestamp(),
    revoked_by=p_actor_account_id,version=version+1 where relationship_id=v_old; end if;
  update public.voiceup_role_assignments set reports_to_account_id=v_m.account_id,version=version+1 where assignment_id=v_v.assignment_id;
  insert into public.voiceup_role_reporting_relationships(relationship_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
    manager_assignment_id,manager_account_id,volunteer_assignment_id,volunteer_account_id,status,created_by)
  values(p_relationship_id,v_v.tenant_id,v_v.workspace_id,v_v.campaign_id,v_v.jurisdiction_id,v_v.jurisdiction_path,
    v_m.assignment_id,v_m.account_id,v_v.assignment_id,v_v.account_id,'active',p_actor_account_id);
  return p_relationship_id;
end $$;
revoke all on function public.voiceup_organise_apply_reporting_relationship(text,text,uuid,integer,uuid,integer,uuid,uuid,boolean) from public,anon,authenticated;

create or replace function public.voiceup_assign_role_reporting_manager(
 p_workspace_id text,p_campaign_id text,p_volunteer_assignment_id uuid,p_expected_volunteer_version integer,
 p_manager_assignment_id uuid,p_expected_manager_version integer,p_relationship_id uuid,p_reason text,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_id uuid;
begin
  if v_actor is null or not public.voiceup_organise_can_review(p_workspace_id,p_campaign_id) or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='42501',message='organise_reporting_assignment_forbidden'; end if;
  v_id:=public.voiceup_organise_apply_reporting_relationship(p_workspace_id,p_campaign_id,p_volunteer_assignment_id,
    p_expected_volunteer_version,p_manager_assignment_id,p_expected_manager_version,p_relationship_id,v_actor,true);
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,v_actor,'role.reporting_relationship.assigned','relationship',v_id,
    jsonb_build_object('volunteerAssignmentId',p_volunteer_assignment_id,'managerAssignmentId',p_manager_assignment_id,'reason',btrim(p_reason)));
  return v_id;
end $$;

create or replace function public.voiceup_request_role_reporting_assignment(
 p_workspace_id text,p_campaign_id text,p_requester_assignment_id uuid,p_volunteer_assignment_id uuid,
 p_manager_assignment_id uuid,p_proposal_id uuid,p_reason text,p_operation_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_r public.voiceup_role_assignments%rowtype;
 v_v public.voiceup_role_assignments%rowtype; v_m public.voiceup_role_assignments%rowtype; v_kind text;
begin
  select * into v_r from public.voiceup_role_assignments where assignment_id=p_requester_assignment_id and account_id=v_actor and status='active' for share;
  select * into v_v from public.voiceup_role_assignments where assignment_id=p_volunteer_assignment_id and status='active' for share;
  select * into v_m from public.voiceup_role_assignments where assignment_id=p_manager_assignment_id and status='active' for share;
  if v_actor is null or v_r.assignment_id is null or v_v.assignment_id is null or v_m.assignment_id is null or v_v.role_id<>'volunteer' or v_m.role_id<>'coordinator'
    or v_r.workspace_id<>p_workspace_id or v_r.campaign_id<>p_campaign_id or v_r.tenant_id<>v_v.tenant_id or v_m.tenant_id<>v_v.tenant_id or v_v.account_id=v_m.account_id or v_v.workspace_id<>p_workspace_id or v_v.campaign_id<>p_campaign_id
    or v_m.workspace_id<>p_workspace_id or v_m.campaign_id<>p_campaign_id or not public.voiceup_organise_path_contains(v_m.jurisdiction_path,v_v.jurisdiction_path)
    or length(btrim(coalesce(p_reason,'')))=0 then raise exception using errcode='42501',message='organise_reporting_proposal_forbidden'; end if;
  if v_r.role_id='coordinator' and v_r.assignment_id=v_m.assignment_id and public.voiceup_organise_path_contains(v_r.jurisdiction_path,v_v.jurisdiction_path) then
    v_kind:='coordinator_assignment_request';
  elsif v_r.role_id='coordinator' and cardinality(v_r.jurisdiction_path)<cardinality(v_m.jurisdiction_path)
    and public.voiceup_organise_path_contains(v_r.jurisdiction_path,v_m.jurisdiction_path)
    and public.voiceup_organise_path_contains(v_r.jurisdiction_path,v_v.jurisdiction_path) then v_kind:='higher_coordinator_proposal';
  elsif v_r.role_id='volunteer' and v_r.assignment_id=v_v.assignment_id and exists(
    select 1 from public.voiceup_role_reporting_relationships x where x.volunteer_assignment_id=v_v.assignment_id and x.status='active'
  ) then v_kind:='volunteer_reassignment_request';
  else raise exception using errcode='42501',message='organise_reporting_proposal_requester_forbidden'; end if;
  insert into public.voiceup_role_reporting_proposals(proposal_id,tenant_id,workspace_id,campaign_id,jurisdiction_id,jurisdiction_path,
    proposal_kind,volunteer_assignment_id,proposed_manager_assignment_id,requester_account_id,requester_assignment_id,status,reason)
  values(p_proposal_id,p_workspace_id,p_workspace_id,p_campaign_id,v_v.jurisdiction_id,v_v.jurisdiction_path,v_kind,v_v.assignment_id,
    v_m.assignment_id,v_actor,v_r.assignment_id,'pending',btrim(p_reason));
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,p_workspace_id,p_workspace_id,p_campaign_id,v_actor,'role.reporting_assignment.proposed','proposal',p_proposal_id,
    jsonb_build_object('kind',v_kind,'volunteerAssignmentId',v_v.assignment_id,'managerAssignmentId',v_m.assignment_id));
  return p_proposal_id;
end $$;

create or replace function public.voiceup_decide_role_reporting_assignment(
 p_proposal_id uuid,p_expected_proposal_version integer,p_expected_volunteer_version integer,p_expected_manager_version integer,
 p_decision text,p_relationship_id uuid,p_reason text,p_operation_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_actor uuid:=public.voiceup_organise_current_account_id(); v_p public.voiceup_role_reporting_proposals%rowtype; v_rel uuid;
begin
  select * into v_p from public.voiceup_role_reporting_proposals where proposal_id=p_proposal_id for update;
  if not found then raise exception using errcode='P0002',message='organise_reporting_proposal_not_found'; end if;
  if v_actor is null or not public.voiceup_organise_can_review(v_p.workspace_id,v_p.campaign_id) or v_actor=v_p.requester_account_id then
    raise exception using errcode='42501',message='organise_reporting_independent_approval_required'; end if;
  if v_p.version is distinct from p_expected_proposal_version then raise exception using errcode='40001',message='organise_reporting_proposal_stale'; end if;
  if v_p.status<>'pending' or p_decision not in ('approved','rejected') or length(btrim(coalesce(p_reason,'')))=0 then
    raise exception using errcode='22023',message='organise_reporting_decision_invalid'; end if;
  if p_decision='approved' then
    if p_relationship_id is null then raise exception using errcode='22023',message='organise_reporting_relationship_id_required'; end if;
    v_rel:=public.voiceup_organise_apply_reporting_relationship(v_p.workspace_id,v_p.campaign_id,v_p.volunteer_assignment_id,
      p_expected_volunteer_version,v_p.proposed_manager_assignment_id,p_expected_manager_version,p_relationship_id,v_actor,false);
  end if;
  update public.voiceup_role_reporting_proposals set status=p_decision,decided_at=statement_timestamp(),decided_by=v_actor,
    decision_reason=btrim(p_reason),relationship_id=v_rel,version=version+1 where proposal_id=v_p.proposal_id;
  insert into public.voiceup_role_audit(operation_id,tenant_id,workspace_id,campaign_id,actor_account_id,action,subject_type,subject_id,metadata)
  values(p_operation_id,v_p.tenant_id,v_p.workspace_id,v_p.campaign_id,v_actor,'role.reporting_assignment.'||p_decision,'proposal',v_p.proposal_id,
    jsonb_build_object('relationshipId',v_rel,'reason',btrim(p_reason)));
end $$;

revoke all on function public.voiceup_get_role_management_snapshot(text,text),
 public.voiceup_create_role_invitation(text,text,text,uuid,text,text[],text,timestamptz,uuid),
 public.voiceup_accept_role_invitation(uuid,text,integer,uuid),public.voiceup_revoke_role_invitation(uuid,integer,text,uuid),
 public.voiceup_submit_role_application(uuid,uuid,uuid),
 public.voiceup_decide_role_application(uuid,integer,text,text,uuid,uuid,uuid),
 public.voiceup_assign_role_reporting_manager(text,text,uuid,integer,uuid,integer,uuid,text,uuid),
 public.voiceup_request_role_reporting_assignment(text,text,uuid,uuid,uuid,uuid,text,uuid),
 public.voiceup_decide_role_reporting_assignment(uuid,integer,integer,integer,text,uuid,text,uuid)
 from public,anon;
grant execute on function public.voiceup_get_role_management_snapshot(text,text),
 public.voiceup_create_role_invitation(text,text,text,uuid,text,text[],text,timestamptz,uuid),
 public.voiceup_accept_role_invitation(uuid,text,integer,uuid),public.voiceup_revoke_role_invitation(uuid,integer,text,uuid),
 public.voiceup_submit_role_application(uuid,uuid,uuid),
 public.voiceup_decide_role_application(uuid,integer,text,text,uuid,uuid,uuid),
 public.voiceup_assign_role_reporting_manager(text,text,uuid,integer,uuid,integer,uuid,text,uuid),
 public.voiceup_request_role_reporting_assignment(text,text,uuid,uuid,uuid,uuid,text,uuid),
 public.voiceup_decide_role_reporting_assignment(uuid,integer,integer,integer,text,uuid,text,uuid)
 to authenticated;

-- BEGIN REVIEWED SOURCE 20261210101500_business_os_application_admin_assignments.sql 2ab15870bb28eec8b3331a0e33b8a3a30f086f29689316c813429d5f676317c9

-- Product-level admission only; no workspace or customer-data privileges.
-- Identity is the existing Supabase Auth user UUID, not a browser role claim.
create table public.voiceup_application_admin_assignments (
  account_id uuid not null references auth.users(id) on delete cascade,
  application_id text not null check (application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  role text not null default 'application_admin' check (role = 'application_admin'),
  status text not null default 'inactive' check (status in ('active', 'inactive', 'revoked')),
  expires_at timestamptz check (expires_at is null or isfinite(expires_at)),
  created_at timestamptz not null default now(),
  primary key (account_id, application_id)
);

alter table public.voiceup_application_admin_assignments enable row level security;
alter table public.voiceup_application_admin_assignments force row level security;
revoke all on table public.voiceup_application_admin_assignments from public, anon, authenticated, service_role;
-- No browser policies and no assignment-management API in this increment.
-- Trusted server may read assignments; mutation remains database-owner-only.
grant select on table public.voiceup_application_admin_assignments to service_role;

-- BEGIN REVIEWED SOURCE 20261211120000_fc07_2_authoritative_duplicate_identity_protection.sql 12c58ff57d5bba710c1def8e15c5f546796d05b9ec34d3062618ef18d98b4f34
-- FC07.2: Authoritative duplicate identity protection for Field Collection paper approvals.
-- Reuses existing canonical phone normalization, CP1 identity contracts, and
-- idempotent approval ledger without merging accounts or transferring ownership.

-- Sanitize untrusted paper supporter fields before any persistence path,
-- stripping ownership claims and forcing unverified contact flags.
CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_supporter_fields(p_fields jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT (
    CASE
      WHEN jsonb_typeof(p_fields) = 'object' THEN p_fields
      ELSE '{}'::jsonb
    END
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified'
  ) || jsonb_build_object(
    'otpVerified', false,
    'phoneOwnershipVerified', false,
    'emailOwnershipVerified', false
  );
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_supporter_fields(jsonb)
  FROM public, anon, authenticated;

-- Sanitize review payloads (top-level and nested parsedSigner/supporter objects)
-- before the initial review-item INSERT and every subsequent persistence path.
CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_review_payload(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payload jsonb := CASE
    WHEN jsonb_typeof(p_payload) = 'object' THEN p_payload
    ELSE '{}'::jsonb
  END;
BEGIN
  v_payload := v_payload
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified';

  IF v_payload ? 'parsedSigner' AND jsonb_typeof(v_payload -> 'parsedSigner') = 'object' THEN
    v_payload := jsonb_set(
      v_payload,
      '{parsedSigner}',
      public.voiceup_sanitize_paper_supporter_fields(v_payload -> 'parsedSigner'),
      true
    );
  END IF;

  IF v_payload ? 'supporter' AND jsonb_typeof(v_payload -> 'supporter') = 'object' THEN
    v_payload := jsonb_set(
      v_payload,
      '{supporter}',
      public.voiceup_sanitize_paper_supporter_fields(v_payload -> 'supporter'),
      true
    );
  END IF;

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_review_payload(jsonb)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approve_voiceup_scan_review_item(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text,
  p_expected_version integer,
  p_upload_fingerprint text,
  p_source_reference text,
  p_source_row_fingerprint text,
  p_approval_key text,
  p_review_payload jsonb,
  p_supporter_fields jsonb,
  p_consent jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  workspace_state jsonb;
  workspace_review_payload jsonb;
  review public.voiceup_scan_review_items%rowtype;
  existing_ledger public.voiceup_scan_approval_ledger%rowtype;
  duplicate_supporter public.voiceup_scan_supporters%rowtype;
  v_supporter_id text;
  v_supporter_payload jsonb;
  v_sanitized_fields jsonb;
  v_sanitized_review_payload jsonb;
  audit_id uuid;
  expected_source_row_fingerprint text;
  expected_approval_key text;
  v_normalized_name text;
  v_normalized_email text;
  v_normalized_phone text;
  v_hint_account_values text[];
  v_hint_distinct_count integer := 0;
  v_hint_account_text text;
  v_hint_account_id uuid;
  v_phone_owner_account_id uuid;
  v_email_owner_account_id uuid;
  v_trusted_account_id uuid;
  v_has_conflicting_identity boolean := false;
  v_supporter_identity_key text;
  v_duplicate_supporter_id text;
  v_result_code text;
  v_safe_message text;
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    return jsonb_build_object(
      'code', 'unauthorized', 'blocking', true,
      'message', 'You are not authorized to approve this Field Collection review item.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Sanitize client payloads before initial review-item persistence and every write path.
  v_sanitized_fields := public.voiceup_sanitize_paper_supporter_fields(p_supporter_fields);
  v_sanitized_review_payload := public.voiceup_sanitize_paper_review_payload(p_review_payload);

  select data into workspace_state
  from public.voiceup_workspaces
  where id = p_workspace_id
  for update;

  if workspace_state is null then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The Field Collection workspace could not be found.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select scan
  into workspace_review_payload
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'scanItems') = 'array'
      then workspace_state -> 'scanItems' else '[]'::jsonb end
  ) scan
  where scan ->> 'id' = p_review_item_id
    and scan ->> 'campaignId' = p_campaign_id
  limit 1;

  expected_source_row_fingerprint := public.voiceup_identity_key(
    'voiceup-source-row-v1',
    array[p_workspace_id, p_campaign_id, p_upload_fingerprint, p_source_reference]
  );
  expected_approval_key := public.voiceup_identity_key(
    'voiceup-approval-v1',
    array[p_workspace_id, p_campaign_id, p_review_item_id, expected_source_row_fingerprint]
  );

  if p_source_row_fingerprint <> expected_source_row_fingerprint
    or p_approval_key <> expected_approval_key then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'The approval identity is invalid. Refresh the review item and try again.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select * into existing_ledger
  from public.voiceup_scan_approval_ledger ledger
  where ledger.approval_key = p_approval_key;

  if found then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, existing_ledger.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'approval_already_completed',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_retried',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Repeated Field Collection approval returned the existing supporter.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'supporterId', existing_ledger.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'approval_already_completed'
        )
      )
    );
    update public.voiceup_workspaces set data = data, updated_at = now() where id = p_workspace_id;
    return jsonb_build_object(
      'code', 'approval_already_completed', 'blocking', false,
      'message', 'This review item was already approved. The existing supporter was returned.',
      'reviewItemId', p_review_item_id,
      'supporterId', existing_ledger.supporter_id
    );
  end if;

  if workspace_review_payload is not null
    and coalesce(workspace_review_payload ->> 'status', 'Needs review') <> 'Needs review' then
    return jsonb_build_object(
      'code', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'already_approved' else 'validation_failed' end,
      'blocking', workspace_review_payload ->> 'status' <> 'Approved',
      'message', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'This review item is already approved.'
        else 'Only review items that still need review can be approved.' end,
      'reviewItemId', p_review_item_id,
      'supporterId', workspace_review_payload ->> 'supporterId'
    );
  end if;

  select * into duplicate_supporter
  from public.voiceup_scan_supporters supporter
  where supporter.workspace_id = p_workspace_id
    and supporter.campaign_id = p_campaign_id
    and supporter.source_row_fingerprint = p_source_row_fingerprint
  limit 1;

  if found and duplicate_supporter.review_item_id <> p_review_item_id then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, duplicate_supporter.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'same_source_row_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A duplicate source row was blocked during Field Collection approval.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'matchedSupporterId', duplicate_supporter.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'same_source_row_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'same_source_row_blocked', 'blocking', true,
      'message', 'This source row has already produced a supporter in this campaign.',
      'reviewItemId', p_review_item_id,
      'matchedSupporterId', duplicate_supporter.supporter_id
    );
  end if;

  insert into public.voiceup_scan_review_items (
    review_item_id, workspace_id, campaign_id, upload_fingerprint,
    source_row_fingerprint, status, raw_fields, consent, review_payload, version
  ) values (
    p_review_item_id, p_workspace_id, p_campaign_id, p_upload_fingerprint,
    p_source_row_fingerprint, 'needs_review', v_sanitized_fields,
    coalesce(p_consent, '{}'::jsonb), v_sanitized_review_payload,
    greatest(coalesce(p_expected_version, 1), 1)
  ) on conflict (review_item_id) do nothing;

  select * into review
  from public.voiceup_scan_review_items item
  where item.review_item_id = p_review_item_id
  for update;

  if not found or review.workspace_id <> p_workspace_id or review.campaign_id <> p_campaign_id then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The review item could not be found in this campaign.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status = 'approved' and review.supporter_id is not null then
    return jsonb_build_object(
      'code', 'already_approved', 'blocking', false,
      'message', 'This review item is already approved.',
      'reviewItemId', p_review_item_id,
      'supporterId', review.supporter_id
    );
  end if;

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
    source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
    p_source_row_fingerprint, 'approval_requested',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approval_requested',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Field Collection approval requested.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_requested'
      )
    )
  );

  if review.version <> coalesce(p_expected_version, 1) then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, 'stale_review_version',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_conflict',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A stale Field Collection approval was rejected.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'stale_review_version'
        )
      )
    );
    return jsonb_build_object(
      'code', 'stale_review_version', 'blocking', true,
      'message', 'This review item changed in another session. Refresh before approving.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status <> 'needs_review' then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'Only review items that still need review can be approved.',
      'reviewItemId', p_review_item_id
    );
  end if;

  v_normalized_name := public.voiceup_normalize_person_name(v_sanitized_fields ->> 'name');
  v_normalized_email := public.voiceup_normalize_universal_identifier('email', v_sanitized_fields ->> 'email');
  v_normalized_phone := public.voiceup_normalize_public_phone(v_sanitized_fields ->> 'phone');

  if v_normalized_name is null or v_normalized_name = '' then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter the supporter name before approval.';
  elsif v_normalized_phone is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter a valid supporter phone number before approval.';
  elsif coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper digitization consent is required before approval.';
  end if;

  if v_result_code is not null then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, v_result_code,
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', case when v_result_code = 'consent_missing' then 'scan.consent_missing' else 'scan.validation_failed' end,
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', v_safe_message,
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', v_result_code
        )
      )
    );
    return jsonb_build_object(
      'code', v_result_code, 'blocking', true, 'message', v_safe_message,
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Inspect client-supplied account references from p_supporter_fields and p_review_payload
  -- strictly as untrusted duplicate/conflict hints. They NEVER establish verified identity
  -- or proof of ownership.
  v_hint_account_values := array[
    lower(nullif(btrim(p_supporter_fields ->> 'accountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'accountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,dependentAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,dependentAccountId}'), ''))
  ];

  select count(distinct val)
  into v_hint_distinct_count
  from unnest(v_hint_account_values) val
  where val is not null;

  if v_hint_distinct_count > 1 then
    v_has_conflicting_identity := true;
  elsif v_hint_distinct_count = 1 then
    select val into v_hint_account_text
    from unnest(v_hint_account_values) val
    where val is not null
    limit 1;
    if v_hint_account_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_hint_account_id := v_hint_account_text::uuid;
    end if;
  end if;

  -- Resolve verified account identity ONLY from trusted CP1 server-side evidence:
  -- active voiceup_accounts owning active, verified identifiers in voiceup_account_identifiers.
  if left(v_normalized_phone, 1) = '+' then
    select account.account_id
    into v_phone_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
    limit 1;
  end if;

  if v_normalized_email is not null then
    select account.account_id
    into v_email_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'email'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and ident.normalized_value = v_normalized_email
    limit 1;
  end if;

  if v_phone_owner_account_id is not null
    and v_email_owner_account_id is not null
    and v_phone_owner_account_id <> v_email_owner_account_id then
    v_has_conflicting_identity := true;
  end if;

  v_trusted_account_id := coalesce(v_phone_owner_account_id, v_email_owner_account_id);
  if v_hint_account_id is not null
    and v_trusted_account_id is not null
    and v_hint_account_id <> v_trusted_account_id then
    v_has_conflicting_identity := true;
  end if;

  if v_has_conflicting_identity then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, null,
      p_approval_key, p_source_row_fingerprint, 'conflicting_identity_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Conflicting verified identities were blocked during Field Collection approval.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'conflicting_identity_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'conflicting_identity_blocked', 'blocking', true,
      'message', 'Conflicting verified identities cannot be merged or approved for this supporter.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- 1. Untrusted account hint duplicate check within the same campaign
  -- (only when neither canonical phone nor verified email already identifies the match).
  if v_hint_account_id is not null and v_phone_owner_account_id is null and v_email_owner_account_id is null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and link.account_id = v_hint_account_id
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.account_id = v_hint_account_id
          and account.status = 'active'
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and dp.account_id = v_hint_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and (
            lower(nullif(btrim(signer ->> 'accountId'), '')) = v_hint_account_id::text
            or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_hint_account_id::text
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_account_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_account_duplicate_blocked', 'blocking', true,
        'message', 'A supporter for this verified account already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
    v_duplicate_supporter_id := null;
  end if;

  -- 2. Canonical mobile duplicate detection within the same campaign.
  if v_normalized_phone is not null then
    select * into duplicate_supporter
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = p_workspace_id
      and supporter.campaign_id = p_campaign_id
      and public.voiceup_normalize_public_phone(coalesce(nullif(btrim(supporter.raw_fields ->> 'phone'), ''), supporter.normalized_phone)) = v_normalized_phone
    limit 1;

    if found then
      v_duplicate_supporter_id := duplicate_supporter.supporter_id;
    else
      select coalesce(
        (
          select signer ->> 'id'
          from jsonb_array_elements(
            case when jsonb_typeof(workspace_state -> 'signers') = 'array'
              then workspace_state -> 'signers' else '[]'::jsonb end
          ) signer
          where signer ->> 'campaignId' = p_campaign_id
            and public.voiceup_signer_phone_key(signer) = v_normalized_phone
          limit 1
        ),
        (
          select link.supporter_id
          from public.voiceup_account_supporter_links link
          join public.voiceup_accounts account on account.account_id = link.account_id
          join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
          where link.workspace_id = p_workspace_id
            and link.campaign_id = p_campaign_id
            and account.status = 'active'
            and ident.identifier_kind = 'phone'
            and ident.active = true
            and ident.verified_at is not null
            and left(v_normalized_phone, 1) = '+'
            and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
          limit 1
        ),
        (
          select sa.supporter_id
          from public.voiceup_supporter_accounts sa
          join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
          join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
          where sa.workspace_id = p_workspace_id
            and sa.campaign_id = p_campaign_id
            and account.status = 'active'
            and ident.identifier_kind = 'phone'
            and ident.active = true
            and ident.verified_at is not null
            and left(v_normalized_phone, 1) = '+'
            and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
          limit 1
        )
      ) into v_duplicate_supporter_id;
    end if;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'exact_phone_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified phone duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'exact_phone_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'exact_phone_duplicate_blocked', 'blocking', true,
        'message', 'A supporter with this verified phone already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  -- 3. Verified email duplicate detection within the same campaign.
  -- Only authoritatively verified emails (CP1 verified identifiers or ownership-verified
  -- signers) qualify; unverified OCR-extracted emails are never treated as verified.
  if v_normalized_email is not null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        join public.voiceup_accounts account on account.account_id = link.account_id
        join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and account.status = 'active'
          and ident.identifier_kind = 'email'
          and ident.active = true
          and ident.verified_at is not null
          and ident.normalized_value = v_normalized_email
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.status = 'active'
          and ident.identifier_kind = 'email'
          and ident.active = true
          and ident.verified_at is not null
          and ident.normalized_value = v_normalized_email
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_normalized_email
          and (
            coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
            or exists (
              select 1
              from public.voiceup_accounts account
              join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
              where account.status = 'active'
                and ident.identifier_kind = 'email'
                and ident.active = true
                and ident.verified_at is not null
                and ident.normalized_value = v_normalized_email
                and (
                  account.account_id::text = lower(nullif(btrim(signer ->> 'accountId'), ''))
                  or account.account_id::text = lower(nullif(btrim(signer ->> 'dependentAccountId'), ''))
                )
            )
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_email_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified email duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_email_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_email_duplicate_blocked', 'blocking', true,
        'message', 'A supporter with this verified email already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  -- 4. Implicit CP1 account participation via verified phone owner within the same campaign
  -- (for example when the account's existing campaign supporter used another identifier).
  if v_phone_owner_account_id is not null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and link.account_id = v_phone_owner_account_id
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.account_id = v_phone_owner_account_id
          and account.status = 'active'
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and dp.account_id = v_phone_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and (
            lower(nullif(btrim(signer ->> 'accountId'), '')) = v_phone_owner_account_id::text
            or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_phone_owner_account_id::text
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_account_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_account_duplicate_blocked', 'blocking', true,
        'message', 'A supporter for this verified account already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  v_supporter_identity_key := case
    when v_normalized_phone is not null then public.voiceup_identity_key(
      'voiceup-supporter-phone-v1', array[p_workspace_id, p_campaign_id, v_normalized_phone]
    )
    when v_normalized_email is not null then public.voiceup_identity_key(
      'voiceup-supporter-email-v1', array[p_workspace_id, p_campaign_id, v_normalized_email]
    )
    else public.voiceup_identity_key(
      'voiceup-supporter-source-name-v1',
      array[p_workspace_id, p_campaign_id, v_normalized_name, p_source_row_fingerprint]
    )
  end;

  v_supporter_id := gen_random_uuid()::text;
  v_supporter_payload := v_sanitized_fields
    || jsonb_build_object(
      'id', v_supporter_id,
      'campaignId', p_campaign_id,
      'source', 'scan',
      'status', 'pending',
      'signedAt', now(),
      'sourceScanItemId', p_review_item_id,
      'sourceRowFingerprint', p_source_row_fingerprint,
      'approvalKey', p_approval_key,
      'canonicalPhone', v_normalized_phone,
      'otpVerified', false,
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false,
      'paperConsentRecorded', true
    );

  insert into public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint,
    supporter_identity_key, normalized_name, normalized_email, normalized_phone,
    raw_fields, supporter_payload
  ) values (
    v_supporter_id, p_workspace_id, p_campaign_id, p_review_item_id, p_source_row_fingerprint,
    v_supporter_identity_key, v_normalized_name, v_normalized_email, v_normalized_phone,
    v_sanitized_fields, v_supporter_payload
  );

  update public.voiceup_scan_review_items
  set status = 'approved',
      raw_fields = v_sanitized_fields,
      normalized_name = v_normalized_name,
      normalized_email = v_normalized_email,
      normalized_phone = v_normalized_phone,
      consent = coalesce(p_consent, '{}'::jsonb),
      review_payload = v_sanitized_review_payload,
      supporter_id = v_supporter_id,
      approval_key = p_approval_key,
      version = version + 1,
      updated_at = now()
  where review_item_id = p_review_item_id;

  insert into public.voiceup_scan_approval_ledger (
    approval_key, review_item_id, workspace_id, campaign_id, source_row_fingerprint,
    supporter_id, actor_user_id, duplicate_decision, result_status
  ) values (
    p_approval_key, p_review_item_id, p_workspace_id, p_campaign_id, p_source_row_fingerprint,
    v_supporter_id, actor_id, 'no_duplicate', 'approval_completed'
  );

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_supporter_id,
    p_approval_key, p_source_row_fingerprint, 'approval_completed',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approved',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Approved a Field Collection review item.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'supporterId', v_supporter_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_completed'
      )
    )
  );

  update public.voiceup_workspaces
  set data = data, updated_at = now()
  where id = p_workspace_id;

  return jsonb_build_object(
    'code', 'approval_completed', 'blocking', false,
    'message', 'The review item was approved and exactly one supporter was created.',
    'reviewItemId', p_review_item_id,
    'supporterId', v_supporter_id
  );
end;
$$;

-- Defense in depth on voiceup_scan_supporters: guard ALL INSERT and UPDATE operations
-- (including normalized_email, normalized_phone, raw_fields, supporter_payload, workspace_id, campaign_id)
-- so direct writes cannot inject ownership/verification claims or diverge raw/normalized/projected fields.
CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_data jsonb;
  v_phone text := public.voiceup_signer_phone_key(NEW.raw_fields || jsonb_build_object(
    'canonicalPhone', NEW.normalized_phone));
  v_old_phone text;
  v_raw_email text := public.voiceup_normalize_universal_identifier('email', NEW.raw_fields ->> 'email');
  v_col_email text := public.voiceup_normalize_universal_identifier('email', NEW.normalized_email);
  v_payload_email text := public.voiceup_normalize_universal_identifier('email', NEW.supporter_payload ->> 'email');
  v_email text := coalesce(v_payload_email, v_raw_email, v_col_email);
  v_old_email text;
  v_phone_owner_account_id uuid;
  v_email_owner_account_id uuid;
BEGIN
  SELECT data INTO v_data FROM public.voiceup_workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  IF TG_OP = 'INSERT'
    OR NEW.supporter_payload IS DISTINCT FROM OLD.supporter_payload
    OR NEW.raw_fields IS DISTINCT FROM OLD.raw_fields
    OR NEW.normalized_phone IS DISTINCT FROM OLD.normalized_phone
    OR NEW.normalized_email IS DISTINCT FROM OLD.normalized_email
    OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id
    OR NEW.supporter_id IS DISTINCT FROM OLD.supporter_id
  THEN
    IF NEW.supporter_payload ->> 'campaignId' IS DISTINCT FROM NEW.campaign_id
      OR NEW.supporter_payload ->> 'id' IS DISTINCT FROM NEW.supporter_id
      OR public.voiceup_signer_phone_key(NEW.supporter_payload) IS DISTINCT FROM v_phone
      OR (
        nullif(btrim(coalesce(NEW.normalized_phone, '')), '') IS NOT NULL
        AND public.voiceup_normalize_public_phone(NEW.normalized_phone) IS DISTINCT FROM v_phone
      )
      OR v_payload_email IS DISTINCT FROM coalesce(v_raw_email, v_col_email)
      OR v_col_email IS DISTINCT FROM v_payload_email
    THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_paper_signer_projection';
    END IF;

    IF coalesce(NEW.supporter_payload ->> 'otpVerified', 'false') = 'true'
      OR coalesce(NEW.supporter_payload ->> 'phoneOwnershipVerified', 'false') = 'true'
      OR coalesce(NEW.supporter_payload ->> 'emailOwnershipVerified', 'false') = 'true'
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'accountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'verifiedAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'dependentAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'authUserId', '')), '') IS NOT NULL
      OR coalesce(NEW.raw_fields ->> 'otpVerified', 'false') = 'true'
      OR coalesce(NEW.raw_fields ->> 'phoneOwnershipVerified', 'false') = 'true'
      OR coalesce(NEW.raw_fields ->> 'emailOwnershipVerified', 'false') = 'true'
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'accountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'verifiedAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'dependentAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'authUserId', '')), '') IS NOT NULL
    THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:unverified_paper_identity_claim';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_phone := public.voiceup_signer_phone_key(OLD.raw_fields || jsonb_build_object(
      'canonicalPhone', OLD.normalized_phone));
    v_old_email := public.voiceup_normalize_universal_identifier(
      'email',
      coalesce(
        nullif(btrim(OLD.supporter_payload ->> 'email'), ''),
        nullif(btrim(OLD.raw_fields ->> 'email'), ''),
        OLD.normalized_email
      )
    );
    IF NEW.workspace_id = OLD.workspace_id
      AND NEW.campaign_id = OLD.campaign_id
      AND NEW.supporter_id = OLD.supporter_id
      AND v_phone IS NOT DISTINCT FROM v_old_phone
      AND v_email IS NOT DISTINCT FROM v_old_email
    THEN
      RETURN NEW;
    END IF;
  END IF;

  IF v_phone IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_phone';
  END IF;

  IF left(v_phone, 1) = '+' THEN
    SELECT account.account_id INTO v_phone_owner_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts account ON account.account_id = ident.account_id
    WHERE ident.identifier_kind = 'phone'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND account.status = 'active'
      AND public.voiceup_normalize_public_phone(ident.normalized_value) = v_phone
    LIMIT 1;
  END IF;

  IF v_email IS NOT NULL THEN
    SELECT account.account_id INTO v_email_owner_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts account ON account.account_id = ident.account_id
    WHERE ident.identifier_kind = 'email'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND account.status = 'active'
      AND ident.normalized_value = v_email
    LIMIT 1;
  END IF;

  IF v_phone_owner_account_id IS NOT NULL
    AND v_email_owner_account_id IS NOT NULL
    AND v_phone_owner_account_id <> v_email_owner_account_id THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:conflicting_identity';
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

  IF v_phone_owner_account_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.voiceup_account_supporter_links link
      WHERE link.workspace_id = NEW.workspace_id
        AND link.campaign_id = NEW.campaign_id
        AND link.account_id = v_phone_owner_account_id
        AND link.supporter_id IS DISTINCT FROM NEW.supporter_id
    ) OR EXISTS (
      SELECT 1 FROM public.voiceup_supporter_accounts sa
      JOIN public.voiceup_accounts account ON account.auth_user_id = sa.auth_user_id
      WHERE sa.workspace_id = NEW.workspace_id
        AND sa.campaign_id = NEW.campaign_id
        AND account.account_id = v_phone_owner_account_id
        AND account.status = 'active'
        AND sa.supporter_id IS DISTINCT FROM NEW.supporter_id
    ) OR EXISTS (
      SELECT 1 FROM public.voiceup_dependent_participations dp
      WHERE dp.workspace_id = NEW.workspace_id
        AND dp.campaign_id = NEW.campaign_id
        AND dp.account_id = v_phone_owner_account_id
        AND dp.canonical_supporter_id IS NOT NULL
        AND dp.canonical_supporter_id IS DISTINCT FROM NEW.supporter_id
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_account_duplicate';
  END IF;

  IF v_email IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.voiceup_account_supporter_links link
      JOIN public.voiceup_accounts account ON account.account_id = link.account_id
      JOIN public.voiceup_account_identifiers ident ON ident.account_id = account.account_id
      WHERE link.workspace_id = NEW.workspace_id
        AND link.campaign_id = NEW.campaign_id
        AND link.supporter_id IS DISTINCT FROM NEW.supporter_id
        AND account.status = 'active'
        AND ident.identifier_kind = 'email'
        AND ident.active = true
        AND ident.verified_at IS NOT NULL
        AND ident.normalized_value = v_email
    ) OR EXISTS (
      SELECT 1
      FROM public.voiceup_supporter_accounts sa
      JOIN public.voiceup_accounts account ON account.auth_user_id = sa.auth_user_id
      JOIN public.voiceup_account_identifiers ident ON ident.account_id = account.account_id
      WHERE sa.workspace_id = NEW.workspace_id
        AND sa.campaign_id = NEW.campaign_id
        AND sa.supporter_id IS DISTINCT FROM NEW.supporter_id
        AND account.status = 'active'
        AND ident.identifier_kind = 'email'
        AND ident.active = true
        AND ident.verified_at IS NOT NULL
        AND ident.normalized_value = v_email
    ) OR (
      v_email_owner_account_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.voiceup_dependent_participations dp
        WHERE dp.workspace_id = NEW.workspace_id
          AND dp.campaign_id = NEW.campaign_id
          AND dp.account_id = v_email_owner_account_id
          AND dp.canonical_supporter_id IS NOT NULL
          AND dp.canonical_supporter_id IS DISTINCT FROM NEW.supporter_id
      )
    ) OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_data -> 'signers') = 'array'
        THEN v_data -> 'signers' ELSE '[]'::jsonb END) signer
      WHERE signer ->> 'campaignId' = NEW.campaign_id
        AND signer ->> 'id' IS DISTINCT FROM NEW.supporter_id
        AND public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_email
        AND coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_verified_email_duplicate';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate()
  FROM public, anon, authenticated;

-- Fire on ALL INSERT/UPDATE operations on voiceup_scan_supporters so normalized_email
-- or identity column updates cannot bypass the guard.
DROP TRIGGER IF EXISTS voiceup_scan_campaign_phone_integrity ON public.voiceup_scan_supporters;
CREATE TRIGGER voiceup_scan_campaign_phone_integrity
  BEFORE INSERT OR UPDATE ON public.voiceup_scan_supporters
  FOR EACH ROW EXECUTE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate();

-- Sanitize review_items on direct writes, forbid forging historical_link_uncertain
-- to bypass supporter validation, and preserve genuine historical rows and recovery.
CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_review_item_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.raw_fields IS DISTINCT FROM OLD.raw_fields THEN
    NEW.raw_fields := public.voiceup_sanitize_paper_supporter_fields(NEW.raw_fields);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.review_payload IS DISTINCT FROM OLD.review_payload THEN
    NEW.review_payload := public.voiceup_sanitize_paper_review_payload(NEW.review_payload);
  END IF;

  IF TG_OP = 'INSERT' AND coalesce(NEW.historical_link_uncertain, false) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:historical_link_uncertain_immutable';
  END IF;
  IF TG_OP = 'UPDATE'
    AND coalesce(NEW.historical_link_uncertain, false)
    AND NOT coalesce(OLD.historical_link_uncertain, false)
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:historical_link_uncertain_immutable';
  END IF;

  IF NEW.status = 'approved' AND (
    TG_OP = 'INSERT'
    OR OLD.status IS DISTINCT FROM 'approved'
    OR NEW.supporter_id IS DISTINCT FROM OLD.supporter_id
    OR (
      coalesce(OLD.historical_link_uncertain, false)
      AND NOT coalesce(NEW.historical_link_uncertain, false)
    )
  ) THEN
    IF NEW.supporter_id IS NULL OR NOT EXISTS (
      SELECT 1
      FROM public.voiceup_scan_supporters supporter
      WHERE supporter.supporter_id = NEW.supporter_id
        AND supporter.workspace_id = NEW.workspace_id
        AND supporter.campaign_id = NEW.campaign_id
        AND supporter.review_item_id = NEW.review_item_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'voiceup:review_approval_requires_supporter';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_guard_scan_review_item_integrity()
  FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS voiceup_scan_review_item_integrity ON public.voiceup_scan_review_items;
CREATE TRIGGER voiceup_scan_review_item_integrity
  BEFORE INSERT OR UPDATE ON public.voiceup_scan_review_items
  FOR EACH ROW EXECUTE FUNCTION public.voiceup_guard_scan_review_item_integrity();

NOTIFY pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261211130000_fc08_atomic_idempotent_batch_approval.sql 638655d1a58d1aef424e8369940b703ba98801bb060ac6be335405aec33b5293
-- FC08: Complete Atomic and Idempotent Batch Approval
-- 1. Ensures campaign metrics in public.voiceup_public_campaign_index stay
--    transactionally consistent with voiceup_scan_supporters and
--    voiceup_scan_review_items after single and batch paper approvals.
-- 2. Hardens voiceup_merge_authoritative_field_collection_state ordering and
--    deduplication so concurrent reviewers and reloads retain every approved
--    supporter without losing earlier records or overwriting committed approvals.

create or replace function public.voiceup_merge_authoritative_field_collection_state(
  target_workspace_id text,
  incoming_state jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  result jsonb := coalesce(incoming_state, '{}'::jsonb);
  incoming_scans jsonb;
  incoming_signers jsonb;
  incoming_audits jsonb;
  merged_scans jsonb;
  merged_signers jsonb;
  merged_audits jsonb;
begin
  incoming_scans := case when jsonb_typeof(result -> 'scanItems') = 'array' then result -> 'scanItems' else '[]'::jsonb end;
  incoming_signers := case when jsonb_typeof(result -> 'signers') = 'array' then result -> 'signers' else '[]'::jsonb end;
  incoming_audits := case when jsonb_typeof(result -> 'auditLogs') = 'array' then result -> 'auditLogs' else '[]'::jsonb end;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_scans
  from (
    select review.review_payload
      || jsonb_build_object(
        'id', review.review_item_id,
        'campaignId', review.campaign_id,
        'status', 'Approved',
        'supporterId', review.supporter_id,
        'approvalKey', review.approval_key,
        'uploadFingerprint', review.upload_fingerprint,
        'sourceRowFingerprint', review.source_row_fingerprint,
        'reviewVersion', review.version,
        'historicalLinkUncertain', review.historical_link_uncertain
      ) as item
    from public.voiceup_scan_review_items review
    where review.workspace_id = target_workspace_id
      and review.status = 'approved'
    union all
    select value as item
    from jsonb_array_elements(incoming_scans)
    where not exists (
      select 1
      from public.voiceup_scan_review_items authoritative
      where authoritative.workspace_id = target_workspace_id
        and authoritative.status = 'approved'
        and authoritative.review_item_id = value ->> 'id'
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_signers
  from (
    select supporter.supporter_payload as item
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = target_workspace_id
    union all
    select value as item
    from jsonb_array_elements(incoming_signers)
    where not exists (
      select 1
      from public.voiceup_scan_supporters authoritative
      where authoritative.workspace_id = target_workspace_id
        and (
          authoritative.supporter_id = value ->> 'id'
          or authoritative.review_item_id = value ->> 'sourceScanItemId'
        )
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_audits
  from (
    select item
    from (
      select audit.audit_payload as item
      from public.voiceup_field_collection_audit audit
      where audit.workspace_id = target_workspace_id
      union all
      select value as item
      from jsonb_array_elements(incoming_audits)
      where not exists (
        select 1
        from public.voiceup_field_collection_audit authoritative
        where authoritative.workspace_id = target_workspace_id
          and authoritative.audit_payload ->> 'id' = value ->> 'id'
      )
    ) unsorted
    order by coalesce(unsorted.item ->> 'createdAt', '') desc, coalesce(unsorted.item ->> 'id', '') desc
    limit 500
  ) merged;

  result := jsonb_set(result, '{scanItems}', merged_scans, true);
  result := jsonb_set(result, '{signers}', merged_signers, true);
  result := jsonb_set(result, '{auditLogs}', merged_audits, true);
  return result;
end;
$$;

revoke all on function public.voiceup_merge_authoritative_field_collection_state(text, jsonb)
  from public, anon, authenticated, service_role;

-- Update public campaign index projection trigger so paper scan metrics stay
-- transactionally synchronized whenever approve_voiceup_scan_review_item or
-- workspace saves update voiceup_workspaces.data.
create or replace function public.voiceup_sync_public_campaign_index_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  campaign jsonb;
  campaign_id_text text;
  scan_items_json jsonb;
  public_authorities jsonb;
  public_metrics jsonb;
  campaign_total integer;
  campaign_verified integer;
  campaign_pending integer;
  campaign_duplicates integer;
  campaign_online integer;
  campaign_scanned integer;
  campaign_digital_supporters integer;
  campaign_paper_digitised integer;
  campaign_active_geo integer;
  campaign_paper_received integer;
  campaign_paper_pending integer;
  campaign_target numeric;
begin
  if jsonb_typeof(new.data) is distinct from 'object'
     or jsonb_typeof(coalesce(new.data->'campaigns', '[]'::jsonb)) is distinct from 'array'
     or jsonb_typeof(coalesce(new.data->'signers', '[]'::jsonb)) is distinct from 'array'
     or nullif(btrim(new.data #>> '{organization,id}'), '') is null then
    raise exception using message = 'authoritative_workspace_state_invalid';
  end if;

  scan_items_json := case
    when jsonb_typeof(new.data->'scanItems') = 'array' then new.data->'scanItems'
    else '[]'::jsonb
  end;

  for campaign in
    select value from jsonb_array_elements(new.data->'campaigns') value
    where value->>'status' = 'Published'
  loop
    if nullif(btrim(campaign->>'id'), '') is null
       or nullif(lower(btrim(campaign->>'slug')), '') is null then
      raise exception using message = 'public_projection_identity_invalid';
    end if;

    campaign_id_text := campaign->>'id';

    select
      count(*)::integer,
      count(*) filter (where signer->>'status' = 'verified')::integer,
      count(*) filter (where signer->>'status' = 'pending')::integer,
      count(*) filter (where signer->>'status' = 'duplicate')::integer,
      count(*) filter (where signer->>'source' = 'online')::integer,
      count(*) filter (where signer->>'source' = 'scan')::integer,
      count(*) filter (
        where signer->>'status' = 'verified'
          and (signer->>'source' = 'online' or coalesce(signer->>'digitalSupportedAt', '') <> '')
      )::integer,
      count(*) filter (where signer->>'source' in ('scan', 'field'))::integer,
      count(distinct concat_ws(
        '|',
        signer#>>'{locationReference,authority}',
        signer#>>'{locationReference,sourceDataset}',
        signer#>>'{locationReference,datasetVersion}',
        signer#>>'{locationReference,canonicalNodeId}'
      )) filter (
        where signer->>'status' = 'verified'
          and signer#>>'{locationReference,verificationState}' = 'canonical_verified'
      )::integer
    into
      campaign_total,
      campaign_verified,
      campaign_pending,
      campaign_duplicates,
      campaign_online,
      campaign_scanned,
      campaign_digital_supporters,
      campaign_paper_digitised,
      campaign_active_geo
    from jsonb_array_elements(new.data->'signers') signer
    where signer->>'campaignId' = campaign_id_text;

    select
      greatest(
        coalesce(campaign_paper_digitised, 0),
        count(*) filter (where scan->>'campaignId' = campaign_id_text)::integer
      ),
      count(*) filter (
        where scan->>'campaignId' = campaign_id_text
          and scan->>'status' = 'Needs review'
      )::integer
    into campaign_paper_received, campaign_paper_pending
    from jsonb_array_elements(scan_items_json) scan;

    campaign_target := case
      when coalesce(campaign->>'maxSignersAllowed', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'maxSignersAllowed')::numeric > 0
        then (campaign->>'maxSignersAllowed')::numeric
      when coalesce(campaign->>'goal', '') ~ '^[0-9]+([.][0-9]+)?$'
           and (campaign->>'goal')::numeric > 0
        then (campaign->>'goal')::numeric
      else 0
    end;

    public_metrics := jsonb_build_object(
      'total', campaign_total,
      'verified', campaign_verified,
      'pending', campaign_pending,
      'duplicates', campaign_duplicates,
      'online', campaign_online,
      'scanned', campaign_scanned,
      'digitalSupporters', campaign_digital_supporters,
      'paperRecordsDigitised', campaign_paper_digitised,
      'verifiedSupporters', campaign_verified,
      'activeGeographyCoverage', campaign_active_geo,
      'paperRecordsReceived', campaign_paper_received,
      'paperRecordsPending', campaign_paper_pending,
      'progress', case when campaign_target > 0
        then least(round((campaign_verified::numeric / campaign_target) * 100), 100)::integer
        else 0 end
    );

    select coalesce(jsonb_agg(authority - 'jurisdictionLocationReference'), '[]'::jsonb)
      into public_authorities
    from jsonb_array_elements(coalesce(new.data->'authorities', '[]'::jsonb)) authority
    where (nullif(authority->>'category', '') is null or authority->>'category' = 'Any'
           or authority->>'category' = campaign->>'category')
      and (nullif(authority->>'state', '') is null or nullif(campaign->>'state', '') is null
           or authority->>'state' = campaign->>'state')
      and (nullif(authority->>'district', '') is null or nullif(campaign->>'district', '') is null
           or authority->>'district' = campaign->>'district');

    insert into public.voiceup_public_campaign_index(
      workspace_id, campaign_id, slug, status, campaign,
      organization, authorities, metrics, updated_at
    ) values (
      new.id, btrim(campaign->>'id'), btrim(campaign->>'slug'), 'Published',
      public.voiceup_sanitize_public_campaign_v1(campaign),
      public.voiceup_sanitize_public_organization_v1(new.data->'organization'),
      public_authorities, public_metrics, new.updated_at
    ) on conflict (workspace_id, campaign_id) do update set
      slug = excluded.slug, status = excluded.status, campaign = excluded.campaign,
      organization = excluded.organization, authorities = excluded.authorities,
      metrics = excluded.metrics, updated_at = excluded.updated_at;
  end loop;

  delete from public.voiceup_public_campaign_index existing
  where existing.workspace_id = new.id
    and not exists (
      select 1 from jsonb_array_elements(new.data->'campaigns') campaign_row
      where campaign_row->>'status' = 'Published'
        and btrim(campaign_row->>'id') = existing.campaign_id
    );
  return new;
end;
$$;

revoke all on function public.voiceup_sync_public_campaign_index_v1()
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261211140000_f03_onboarding_proof_governance.sql f0bc17346b5d0a8c975faeed9507d036efc0cabbf033f14cdd8b89536005f315

alter table public.voiceup_otp_policies
  add column if not exists default_channel text;

update public.voiceup_otp_policies
set default_channel = case
  when email_enabled then 'email'
  when sms_enabled then 'sms'
  when whatsapp_enabled then 'whatsapp'
  else 'email'
end
where default_channel is null;

alter table public.voiceup_otp_policies
  alter column default_channel set default 'email',
  alter column default_channel set not null;

do $constraint$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.voiceup_otp_policies'::regclass
      and conname = 'voiceup_otp_policies_default_channel_check'
  ) then
    alter table public.voiceup_otp_policies
      add constraint voiceup_otp_policies_default_channel_check
      check (default_channel in ('email', 'sms', 'whatsapp'));
  end if;
end
$constraint$;

create unique index if not exists voiceup_otp_onboarding_email_auth_event_uidx
  on public.voiceup_otp_challenges ((metadata->>'authEventKey'))
  where purpose = 'onboarding'
    and metadata->>'channel' = 'email'
    and coalesce(metadata->>'authEventKey', '') <> '';

create or replace function public.voiceup_issue_onboarding_email_proof(
  p_workspace_id text,
  p_identifier_hash text,
  p_verification_token_hash text,
  p_auth_event_key text,
  p_auth_user_id uuid,
  p_auth_email_hash text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_existing public.voiceup_otp_challenges;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if coalesce(p_auth_event_key, '') = '' or p_expires_at <= clock_timestamp() then
    return jsonb_build_object('status', 'invalid');
  end if;

  insert into public.voiceup_otp_challenges (
    workspace_id,
    phone_hash,
    code_hash,
    purpose,
    metadata,
    expires_at,
    verified_at
  ) values (
    p_workspace_id,
    p_identifier_hash,
    p_verification_token_hash,
    'onboarding',
    jsonb_build_object(
      'provider', 'supabase-auth',
      'channel', 'email',
      'verificationMethod', 'email_otp',
      'emailOwnershipVerified', 'true',
      'authUserId', p_auth_user_id::text,
      'authEmailHash', p_auth_email_hash,
      'authEventKey', p_auth_event_key,
      'verificationTokenHash', p_verification_token_hash
    ),
    p_expires_at,
    clock_timestamp()
  )
  on conflict do nothing;

  select challenge.*
    into v_existing
  from public.voiceup_otp_challenges challenge
  where challenge.workspace_id = p_workspace_id
    and challenge.phone_hash = p_identifier_hash
    and challenge.purpose = 'onboarding'
    and challenge.metadata->>'channel' = 'email'
    and challenge.metadata->>'authEventKey' = p_auth_event_key
  limit 1;

  if v_existing.id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_existing.consumed_at is not null or v_existing.expires_at <= clock_timestamp() then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_existing.metadata->>'authUserId' <> p_auth_user_id::text
    or v_existing.metadata->>'authEmailHash' <> p_auth_email_hash
    or v_existing.metadata->>'verificationTokenHash' <> p_verification_token_hash then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'active');
end;
$function$;

create or replace function public.voiceup_consume_onboarding_email_proof(
  p_workspace_id text,
  p_identifier_hash text,
  p_verification_token_hash text,
  p_auth_user_id uuid,
  p_auth_email_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_challenge_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  update public.voiceup_otp_challenges challenge
  set consumed_at = clock_timestamp()
  where challenge.id = (
    select candidate.id
    from public.voiceup_otp_challenges candidate
    where candidate.workspace_id = p_workspace_id
      and candidate.phone_hash = p_identifier_hash
      and candidate.purpose = 'onboarding'
      and candidate.metadata->>'channel' = 'email'
      and candidate.metadata->>'provider' = 'supabase-auth'
      and candidate.metadata->>'verificationMethod' = 'email_otp'
      and candidate.metadata->>'emailOwnershipVerified' = 'true'
      and candidate.metadata->>'authUserId' = p_auth_user_id::text
      and candidate.metadata->>'authEmailHash' = p_auth_email_hash
      and candidate.metadata->>'verificationTokenHash' = p_verification_token_hash
      and candidate.verified_at is not null
      and candidate.consumed_at is null
      and candidate.expires_at > clock_timestamp()
    order by candidate.created_at desc
    limit 1
    for update skip locked
  )
  and challenge.consumed_at is null
  returning challenge.id into v_challenge_id;

  return jsonb_build_object(
    'status',
    case when v_challenge_id is null then 'invalid' else 'redeemed' end
  );
end;
$function$;

revoke all on function public.voiceup_issue_onboarding_email_proof(text, text, text, text, uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.voiceup_issue_onboarding_email_proof(text, text, text, text, uuid, text, timestamptz)
  to service_role;

revoke all on function public.voiceup_consume_onboarding_email_proof(text, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.voiceup_consume_onboarding_email_proof(text, text, text, uuid, text)
  to service_role;

-- BEGIN REVIEWED SOURCE 20261211150000_fc09_consent_private_evidence_attribution.sql 43caa0b7f15ffb57b0234c9d4cdd1d795e1c41c7ddf2134b7ed3533e481d3deb
-- FC09: Complete Field Collection Consent, Private Evidence & Collector Attribution
-- 1. Enforces private-only storage keys (removing/blocking inline data:/blob:/URL fallbacks
--    in review payloads, supporters, and workspace JSON).
-- 2. Separates SELECT / INSERT / UPDATE / DELETE storage permissions on campaign-private,
--    preserving legacy coordinator/supporter workflows while isolating campaign scans and
--    preventing unauthorized replacement or deletion of approved evidence.
-- 3. Validates explicit collector claims against CP1/Organise/Coordinator contracts without
--    inferring verified identity from names or free-text IDs, distinguishing verified
--    active assignments from manually reported historical collectors.
-- 4. Computes authoritative consent version server-side, preserves genuine persisted consent
--    history without trusting client-supplied audit history/timestamps/actors, separates
--    reported capture time from server commit time, and enforces canonical geography bounds.


CREATE OR REPLACE FUNCTION public.voiceup_is_unsafe_evidence_value(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT coalesce(btrim(p_value), '') <> '' AND (
    btrim(p_value) ~* '^(?:data:|blob:|https?:|file:|//|\\|/)'
    OR btrim(p_value) LIKE '%..%'
  );
$$;

REVOKE ALL ON FUNCTION public.voiceup_is_unsafe_evidence_value(text)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_is_safe_private_evidence_path(
  p_path text,
  p_workspace_id text,
  p_campaign_id text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT nullif(btrim(p_path), '') IS NOT NULL
    AND nullif(btrim(p_workspace_id), '') IS NOT NULL
    AND nullif(btrim(p_campaign_id), '') IS NOT NULL
    AND NOT public.voiceup_is_unsafe_evidence_value(p_path)
    AND left(btrim(p_path), length(btrim(p_workspace_id) || '/' || btrim(p_campaign_id) || '/'))
      = (btrim(p_workspace_id) || '/' || btrim(p_campaign_id) || '/');
$$;

REVOKE ALL ON FUNCTION public.voiceup_is_safe_private_evidence_path(text, text, text)
  FROM public, anon, authenticated;

-- Server-authoritative deterministic consent version (FNV-1a 32-bit over normalized whitespace).
CREATE OR REPLACE FUNCTION public.voiceup_create_consent_version(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_norm text := regexp_replace(btrim(coalesce(p_text, '')), '\s+', ' ', 'g');
  v_len integer := char_length(v_norm);
  v_hash bigint := 2166136261;
  v_code integer;
  i integer;
BEGIN
  FOR i IN 1..v_len LOOP
    v_code := ascii(substr(v_norm, i, 1));
    v_hash := ((v_hash # v_code) * 16777619) & 4294967295;
  END LOOP;
  RETURN 'consent-v1-' || lpad(to_hex(v_hash), 8, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_create_consent_version(text)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_supporter_fields(p_fields jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_fields jsonb := CASE
    WHEN jsonb_typeof(p_fields) = 'object' THEN p_fields
    ELSE '{}'::jsonb
  END;
BEGIN
  v_fields := v_fields
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'verifiedReviewerUserId'
    - 'reviewedByUserId'
    - 'reviewedAt'
    - 'verifiedCollectorAccountId'
    - 'verifiedCollectorUserId'
    - 'collectorVerificationStatus'
    - 'collectorAttribution'
    - 'consentVersion'
    - 'consentTextSnapshot'
    - 'consentSource'
    - 'consentAcceptedAt'
    - 'serverRecordedAt'
    - 'consentHistory'
    - 'verifiedActorUserId'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified'
    - 'fileUrl'
    - 'scanFileUrl';

  IF public.voiceup_is_unsafe_evidence_value(v_fields ->> 'filePath') THEN
    v_fields := v_fields - 'filePath';
  END IF;
  IF public.voiceup_is_unsafe_evidence_value(v_fields ->> 'scanFilePath') THEN
    v_fields := v_fields - 'scanFilePath';
  END IF;

  RETURN v_fields || jsonb_build_object(
    'otpVerified', false,
    'phoneOwnershipVerified', false,
    'emailOwnershipVerified', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_supporter_fields(jsonb)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_review_payload(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payload jsonb := CASE
    WHEN jsonb_typeof(p_payload) = 'object' THEN p_payload
    ELSE '{}'::jsonb
  END;
BEGIN
  v_payload := v_payload
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'verifiedReviewerUserId'
    - 'reviewedByUserId'
    - 'reviewedAt'
    - 'verifiedCollectorAccountId'
    - 'verifiedCollectorUserId'
    - 'collectorVerificationStatus'
    - 'collectorAttribution'
    - 'consentVersion'
    - 'consentTextSnapshot'
    - 'consentSource'
    - 'consentAcceptedAt'
    - 'serverRecordedAt'
    - 'consentHistory'
    - 'verifiedActorUserId'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified'
    - 'fileUrl'
    - 'scanFileUrl';

  IF public.voiceup_is_unsafe_evidence_value(v_payload ->> 'filePath') THEN
    v_payload := v_payload - 'filePath';
  END IF;
  IF public.voiceup_is_unsafe_evidence_value(v_payload ->> 'scanFilePath') THEN
    v_payload := v_payload - 'scanFilePath';
  END IF;

  IF v_payload ? 'parsedSigner' AND jsonb_typeof(v_payload -> 'parsedSigner') = 'object' THEN
    v_payload := jsonb_set(
      v_payload,
      '{parsedSigner}',
      public.voiceup_sanitize_paper_supporter_fields(v_payload -> 'parsedSigner'),
      true
    );
  END IF;

  IF v_payload ? 'supporter' AND jsonb_typeof(v_payload -> 'supporter') = 'object' THEN
    v_payload := jsonb_set(
      v_payload,
      '{supporter}',
      public.voiceup_sanitize_paper_supporter_fields(v_payload -> 'supporter'),
      true
    );
  END IF;

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_review_payload(jsonb)
  FROM public, anon, authenticated;

-- Sanitize client p_consent before storing on initial review-item INSERT so client cannot
-- forge audit history, verified actor attribution, or server timestamps.
CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_consent_input(p_consent jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_consent) = 'object' THEN
      p_consent
      - 'consentHistory'
      - 'verifiedActorUserId'
      - 'verifiedReviewerUserId'
      - 'reviewedByUserId'
      - 'reviewedAt'
      - 'serverRecordedAt'
      - 'consentAcceptedAt'
      - 'consentVersion'
      - 'consentTextSnapshot'
      - 'consentSource'
      - 'verifiedCollectorAccountId'
      - 'verifiedCollectorUserId'
      - 'collectorVerificationStatus'
      - 'collectorAttribution'
    ELSE '{}'::jsonb
  END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_consent_input(jsonb)
  FROM public, anon, authenticated;

-- Strip inline base64/external URL fallbacks from workspace scanItems and scan signers.
CREATE OR REPLACE FUNCTION public.voiceup_merge_authoritative_field_collection_state(
  target_workspace_id text,
  incoming_state jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  result jsonb := coalesce(incoming_state, '{}'::jsonb);
  incoming_scans jsonb;
  incoming_signers jsonb;
  incoming_audits jsonb;
  merged_scans jsonb;
  merged_signers jsonb;
  merged_audits jsonb;
begin
  incoming_scans := case when jsonb_typeof(result -> 'scanItems') = 'array' then result -> 'scanItems' else '[]'::jsonb end;
  incoming_signers := case when jsonb_typeof(result -> 'signers') = 'array' then result -> 'signers' else '[]'::jsonb end;
  incoming_audits := case when jsonb_typeof(result -> 'auditLogs') = 'array' then result -> 'auditLogs' else '[]'::jsonb end;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_scans
  from (
    select (
      public.voiceup_sanitize_paper_review_payload(review.review_payload)
      || jsonb_strip_nulls(jsonb_build_object(
        'id', review.review_item_id,
        'campaignId', review.campaign_id,
        'status', 'Approved',
        'supporterId', review.supporter_id,
        'approvalKey', review.approval_key,
        'uploadFingerprint', review.upload_fingerprint,
        'sourceRowFingerprint', review.source_row_fingerprint,
        'reviewVersion', review.version,
        'historicalLinkUncertain', review.historical_link_uncertain,
        'consentVersion', review.consent ->> 'consentVersion',
        'consentTextSnapshot', review.consent ->> 'consentTextSnapshot',
        'consentSource', review.consent ->> 'consentSource',
        'consentHistory', review.consent -> 'consentHistory',
        'verifiedReviewerUserId', review.consent ->> 'verifiedReviewerUserId',
        'reviewedByUserId', review.consent ->> 'verifiedReviewerUserId',
        'reviewedAt', review.consent ->> 'reviewedAt',
        'reportedCaptureAt', review.consent ->> 'reportedCaptureAt',
        'serverRecordedAt', review.consent ->> 'serverRecordedAt',
        'collectorVerificationStatus', review.consent -> 'collectorAttribution' ->> 'verificationStatus',
        'collectorAttribution', review.consent -> 'collectorAttribution'
      ))
    ) as item
    from public.voiceup_scan_review_items review
    where review.workspace_id = target_workspace_id
      and review.status = 'approved'
    union all
    select (
      (value - 'fileUrl' - 'scanFileUrl')
      || case
        when public.voiceup_is_unsafe_evidence_value(value ->> 'filePath') then jsonb_build_object('filePath', null)
        else '{}'::jsonb
      end
    ) as item
    from jsonb_array_elements(incoming_scans)
    where not exists (
      select 1
      from public.voiceup_scan_review_items authoritative
      where authoritative.workspace_id = target_workspace_id
        and authoritative.status = 'approved'
        and authoritative.review_item_id = value ->> 'id'
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_signers
  from (
    select supporter.supporter_payload - 'fileUrl' - 'scanFileUrl' as item
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = target_workspace_id
    union all
    select case
      when (value ->> 'source') in ('scan', 'field')
        then value - 'fileUrl' - 'scanFileUrl'
      else value
    end as item
    from jsonb_array_elements(incoming_signers)
    where not exists (
      select 1
      from public.voiceup_scan_supporters authoritative
      where authoritative.workspace_id = target_workspace_id
        and (
          authoritative.supporter_id = value ->> 'id'
          or authoritative.review_item_id = value ->> 'sourceScanItemId'
        )
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_audits
  from (
    select item
    from (
      select audit.audit_payload as item
      from public.voiceup_field_collection_audit audit
      where audit.workspace_id = target_workspace_id
      union all
      select value as item
      from jsonb_array_elements(incoming_audits)
      where not exists (
        select 1
        from public.voiceup_field_collection_audit authoritative
        where authoritative.workspace_id = target_workspace_id
          and authoritative.audit_payload ->> 'id' = value ->> 'id'
      )
    ) unsorted
    order by coalesce(unsorted.item ->> 'createdAt', '') desc, coalesce(unsorted.item ->> 'id', '') desc
    limit 500
  ) merged;

  result := jsonb_set(result, '{scanItems}', merged_scans, true);
  result := jsonb_set(result, '{signers}', merged_signers, true);
  result := jsonb_set(result, '{auditLogs}', merged_audits, true);
  return result;
end;
$$;

REVOKE ALL ON FUNCTION public.voiceup_merge_authoritative_field_collection_state(text, jsonb)
  FROM public, anon, authenticated, service_role;

-- Separate Read / Upload / Update / Delete storage permissions on campaign-private.
-- Preserves legitimate legacy coordinator/supporter private-storage workflows while
-- enforcing campaign + tenant isolation and immutable scan evidence protection.
CREATE OR REPLACE FUNCTION public.voiceup_can_read_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  -- Preserve legacy workspace coordinator/supporter private storage reads.
  if v_second in ('coordinators', 'supporters', 'avatars') then
    return public.voiceup_is_workspace_member(v_workspace_id);
  end if;

  -- Campaign scan evidence requires strict workspace + campaign reviewer authorization.
  return public.voiceup_can_approve_field_collection(v_workspace_id, v_second);
end;
$$;

CREATE OR REPLACE FUNCTION public.voiceup_can_upload_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  if v_second = 'coordinators' then
    return public.voiceup_can_manage_private_evidence(v_workspace_id);
  end if;

  if not public.voiceup_can_approve_field_collection(v_workspace_id, v_second) then
    return false;
  end if;

  -- Never allow overwriting or uploading under an already approved scan evidence path.
  if exists (
    select 1
    from public.voiceup_scan_review_items item
    where item.workspace_id = v_workspace_id
      and item.campaign_id = v_second
      and item.status = 'approved'
      and item.review_payload ->> 'filePath' = btrim(p_object_name)
  ) then
    return false;
  end if;

  return true;
end;
$$;

CREATE OR REPLACE FUNCTION public.voiceup_can_update_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  -- Legacy coordinator photo updates remain allowed for workspace evidence managers.
  if v_second = 'coordinators' then
    return public.voiceup_can_manage_private_evidence(v_workspace_id);
  end if;

  -- Campaign evidence objects are immutable write-once artifacts: disallow in-place overwrite.
  return false;
end;
$$;

CREATE OR REPLACE FUNCTION public.voiceup_can_delete_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  if v_second = 'coordinators' then
    return public.voiceup_can_manage_private_evidence(v_workspace_id);
  end if;

  -- Only active platform_owner / workspace_admin (never plain uploaders) can delete
  -- unapproved workspace scan drafts, and approved scan evidence can never be deleted.
  if not (
    public.voiceup_is_platform_admin()
    or exists (
      select 1
      from public.voiceup_workspace_members member
      where member.workspace_id = v_workspace_id
        and member.user_id = auth.uid()
        and member.active
        and member.role in ('platform_owner', 'workspace_admin')
    )
  ) then
    return false;
  end if;

  if exists (
    select 1
    from public.voiceup_scan_review_items item
    where item.workspace_id = v_workspace_id
      and item.campaign_id = v_second
      and item.status = 'approved'
      and item.review_payload ->> 'filePath' = btrim(p_object_name)
  ) then
    return false;
  end if;

  return true;
end;
$$;

REVOKE ALL ON FUNCTION public.voiceup_can_read_campaign_private_evidence(text) FROM public;
REVOKE ALL ON FUNCTION public.voiceup_can_upload_campaign_private_evidence(text) FROM public;
REVOKE ALL ON FUNCTION public.voiceup_can_update_campaign_private_evidence(text) FROM public;
REVOKE ALL ON FUNCTION public.voiceup_can_delete_campaign_private_evidence(text) FROM public;
GRANT EXECUTE ON FUNCTION public.voiceup_can_read_campaign_private_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_can_upload_campaign_private_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_can_update_campaign_private_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_can_delete_campaign_private_evidence(text) TO authenticated;

DROP POLICY IF EXISTS "Campaign private members select" ON storage.objects;
DROP POLICY IF EXISTS "Campaign private members insert" ON storage.objects;
DROP POLICY IF EXISTS "Campaign private members update" ON storage.objects;
DROP POLICY IF EXISTS "Campaign private members delete" ON storage.objects;

CREATE POLICY "Campaign private members select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_read_campaign_private_evidence(name)
  );

CREATE POLICY "Campaign private members insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_upload_campaign_private_evidence(name)
  );

CREATE POLICY "Campaign private members update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_update_campaign_private_evidence(name)
  )
  WITH CHECK (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_update_campaign_private_evidence(name)
  );

CREATE POLICY "Campaign private members delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_delete_campaign_private_evidence(name)
  );

-- Server-side authorization + audit trail before minting signed private evidence URLs.
CREATE OR REPLACE FUNCTION public.voiceup_authorize_private_scan_evidence(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  v_file_path text;
  v_audit_id uuid := gen_random_uuid();
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Unauthorized private evidence access.';
  end if;

  select nullif(btrim(item.review_payload ->> 'filePath'), '')
  into v_file_path
  from public.voiceup_scan_review_items item
  where item.workspace_id = p_workspace_id
    and item.campaign_id = p_campaign_id
    and item.review_item_id = p_review_item_id
  limit 1;

  if v_file_path is null then
    select nullif(btrim(scan ->> 'filePath'), '')
    into v_file_path
    from public.voiceup_workspaces ws,
      lateral jsonb_array_elements(
        case when jsonb_typeof(ws.data -> 'scanItems') = 'array' then ws.data -> 'scanItems' else '[]'::jsonb end
      ) scan
    where ws.id = p_workspace_id
      and scan ->> 'campaignId' = p_campaign_id
      and scan ->> 'id' = p_review_item_id
    limit 1;
  end if;

  if not public.voiceup_is_safe_private_evidence_path(v_file_path, p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Private evidence key is missing or outside this campaign.';
  end if;

  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, result_code, audit_payload
  ) values (
    v_audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, 'evidence_authorized',
    jsonb_build_object(
      'id', v_audit_id::text,
      'action', 'scan.private_evidence_accessed',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Authorized short-lived retrieval of private scan evidence.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'campaignId', p_campaign_id,
        'reviewItemId', p_review_item_id,
        'objectPath', v_file_path,
        'resultCode', 'evidence_authorized'
      )
    )
  );

  return jsonb_build_object(
    'authorized', true,
    'bucket', 'campaign-private',
    'objectPath', v_file_path
  );
end;
$$;

REVOKE ALL ON FUNCTION public.voiceup_authorize_private_scan_evidence(text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_authorize_private_scan_evidence(text, text, text) TO authenticated;

-- Reuses existing CP1 / Organise / Coordinator identity & campaign-assignment contracts
-- without ever inferring verified identity from names or free-text collector IDs.
CREATE OR REPLACE FUNCTION public.voiceup_resolve_verified_paper_collector(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_fields jsonb,
  p_review_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_assignment_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAssignmentId', p_review_payload ->> 'collectorAssignmentId')), '');
  v_account_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAccountId', p_review_payload ->> 'collectorAccountId')), '');
  v_coordinator_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorCoordinatorId', p_review_payload ->> 'collectorCoordinatorId')), '');
  v_uuid_pattern text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_has_claim boolean := (v_assignment_text IS NOT NULL OR v_account_text IS NOT NULL OR v_coordinator_text IS NOT NULL);
  v_assignment_id uuid;
  v_account_id uuid;
  v_coordinator_id uuid;
  v_resolved_account_id uuid;
  v_resolved_user_id uuid;
  v_resolved_source text;
  v_resolved_role text;
BEGIN
  IF NOT v_has_claim THEN
    RETURN jsonb_build_object('claimed', false, 'verified', false);
  END IF;

  IF v_assignment_text IS NOT NULL THEN
    IF v_assignment_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector assignment identifier.');
    END IF;
    v_assignment_id := v_assignment_text::uuid;
    SELECT assign.account_id, acc.auth_user_id, assign.role_id
    INTO v_resolved_account_id, v_resolved_user_id, v_resolved_role
    FROM public.voiceup_role_assignments assign
    JOIN public.voiceup_accounts acc ON acc.account_id = assign.account_id
    WHERE assign.assignment_id = v_assignment_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND acc.status = 'active'
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'organise_role_assignment',
        'assignmentId', v_assignment_id::text,
        'accountId', v_resolved_account_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;
    RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced Organise collector assignment is inactive or outside this campaign.');
  END IF;

  IF v_coordinator_text IS NOT NULL THEN
    IF v_coordinator_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector coordinator identifier.');
    END IF;
    v_coordinator_id := v_coordinator_text::uuid;
    SELECT coord.auth_user_id, coord.role
    INTO v_resolved_user_id, v_resolved_role
    FROM public.voiceup_coordinators coord
    JOIN public.voiceup_coordinator_campaigns cc
      ON cc.coordinator_id = coord.id
     AND cc.workspace_id = coord.workspace_id
    WHERE coord.id = v_coordinator_id
      AND coord.workspace_id = p_workspace_id
      AND cc.campaign_id = p_campaign_id
      AND cc.active = true
      AND coord.status = 'active'
      AND coord.deleted_at IS NULL
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'coordinator_campaign',
        'coordinatorId', v_coordinator_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;
    RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced coordinator is not active and assigned to this campaign.');
  END IF;

  IF v_account_text IS NOT NULL THEN
    IF v_account_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector CP1 account identifier.');
    END IF;
    v_account_id := v_account_text::uuid;

    -- First check Organise campaign role assignment for this CP1 account
    SELECT assign.assignment_id, acc.auth_user_id, assign.role_id
    INTO v_assignment_id, v_resolved_user_id, v_resolved_role
    FROM public.voiceup_role_assignments assign
    JOIN public.voiceup_accounts acc ON acc.account_id = assign.account_id
    WHERE assign.account_id = v_account_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND acc.status = 'active'
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'organise_role_assignment',
        'assignmentId', v_assignment_id::text,
        'accountId', v_account_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;

    -- Also check active workspace/campaign resource delegation bound to this CP1 account's auth user
    SELECT acc.auth_user_id, wrm.role
    INTO v_resolved_user_id, v_resolved_role
    FROM public.voiceup_accounts acc
    JOIN public.workspace_resource_members wrm ON wrm.user_id = acc.auth_user_id
    WHERE acc.account_id = v_account_id
      AND acc.status = 'active'
      AND wrm.workspace_id = p_workspace_id
      AND wrm.application_key = 'voiceup'
      AND wrm.resource_type = 'campaign'
      AND wrm.resource_id = p_campaign_id
      AND wrm.active = true
      AND wrm.revoked_at IS NULL
      AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'workspace_resource_member',
        'accountId', v_account_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;

    RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced CP1 collector account has no active campaign authorization.');
  END IF;

  RETURN jsonb_build_object('claimed', false, 'verified', false);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_resolve_verified_paper_collector(text, text, jsonb, jsonb)
  FROM public, anon, authenticated;

-- Validates canonical geography identifiers and containment contracts (not name-only comparisons).
CREATE OR REPLACE FUNCTION public.voiceup_validate_paper_canonical_jurisdiction(
  p_workspace_id text,
  p_campaign_id text,
  p_campaign jsonb,
  p_workspace_state jsonb,
  p_supporter_fields jsonb,
  p_review_payload jsonb,
  p_actor_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
STABLE
AS $$
DECLARE
  v_campaign_level text := lower(coalesce(nullif(btrim(p_campaign ->> 'signerLocationRestrictionLevel'), ''), 'none'));
  v_org_level text := lower(coalesce(nullif(btrim(p_workspace_state #>> '{organization,locationGovernance,lockLevel}'), ''), 'none'));
  v_effective_level text;
  v_geography_mode text;
  v_is_global boolean;
  v_scope_claim jsonb;
  v_trusted_scope jsonb;
  v_scope_node jsonb;
  v_candidate_ref jsonb;
  v_trusted_candidate jsonb;
  v_delegated_jurisdiction jsonb;
  v_locked_country text;
BEGIN
  IF public.voiceup_cp1_location_level_rank(v_campaign_level) < 0
     OR public.voiceup_cp1_location_level_rank(v_org_level) < 0 THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Campaign or organization location governance policy is invalid.');
  END IF;

  v_geography_mode := coalesce(
    nullif(p_campaign ->> 'geographyMode', ''),
    CASE
      WHEN nullif(btrim(p_campaign ->> 'country'), '') IS NOT NULL
       AND lower(btrim(p_campaign ->> 'country')) <> 'india' THEN 'global'
      ELSE 'india_detailed'
    END
  );
  v_is_global := (v_geography_mode = 'global');
  IF v_is_global THEN
    v_org_level := 'none';
  END IF;

  IF public.voiceup_cp1_location_level_rank(v_org_level) > public.voiceup_cp1_location_level_rank(v_campaign_level) THEN
    v_effective_level := v_org_level;
    v_scope_claim := p_workspace_state #> '{organization,locationGovernance,locationReference}';
  ELSE
    v_effective_level := v_campaign_level;
    v_scope_claim := p_campaign -> 'locationReference';
  END IF;

  SELECT wrm.cp2_jurisdiction
  INTO v_delegated_jurisdiction
  FROM public.workspace_resource_members wrm
  WHERE wrm.workspace_id = p_workspace_id
    AND wrm.application_key = 'voiceup'
    AND wrm.resource_type = 'campaign'
    AND wrm.resource_id = p_campaign_id
    AND wrm.user_id = p_actor_user_id
    AND wrm.active = true
    AND wrm.revoked_at IS NULL
    AND wrm.cp2_jurisdiction IS NOT NULL
  LIMIT 1;

  v_candidate_ref := coalesce(
    p_supporter_fields -> 'locationReference',
    p_review_payload #> '{parsedSigner,locationReference}',
    p_review_payload -> 'locationReference'
  );
  v_locked_country := CASE
    WHEN v_is_global AND coalesce(p_campaign ->> 'campaignScope', 'local') <> 'global'
      THEN nullif(btrim(p_campaign ->> 'country'), '')
    ELSE NULL
  END;

  IF v_effective_level <> 'none' OR v_delegated_jurisdiction IS NOT NULL OR v_locked_country IS NOT NULL THEN
    IF v_candidate_ref IS NULL OR v_candidate_ref = 'null'::jsonb THEN
      RETURN jsonb_build_object(
        'valid', false,
        'message', 'Verified canonical location within the campaign jurisdiction is required before approval.'
      );
    END IF;
    BEGIN
      v_trusted_candidate := public.voiceup_validate_persisted_location_reference_v1(v_candidate_ref);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'valid', false,
        'message', 'Supporter location must resolve to a valid canonical jurisdiction node.'
      );
    END;

    IF v_locked_country IS NOT NULL AND lower(btrim(coalesce(
      public.voiceup_cp1_location_snapshot_for_level(v_trusted_candidate, 'country') ->> 'labelSnapshot', ''
    ))) <> lower(v_locked_country) THEN
      RETURN jsonb_build_object('valid', false, 'message', 'Supporter country falls outside the campaign jurisdiction.');
    END IF;

    IF v_effective_level <> 'none' THEN
      IF v_scope_claim IS NULL OR v_scope_claim = 'null'::jsonb THEN
        RETURN jsonb_build_object('valid', false, 'message', 'Campaign canonical jurisdiction boundary is not configured.');
      END IF;
      BEGIN
        v_trusted_scope := public.voiceup_validate_persisted_location_reference_v1(v_scope_claim);
      EXCEPTION WHEN OTHERS THEN
        RETURN jsonb_build_object('valid', false, 'message', 'Campaign canonical jurisdiction boundary is invalid.');
      END;
      v_scope_node := public.voiceup_cp1_location_snapshot_for_level(v_trusted_scope, v_effective_level);
      IF v_scope_node IS NULL
         OR v_trusted_scope ->> 'authority' IS DISTINCT FROM v_trusted_candidate ->> 'authority'
         OR v_trusted_scope ->> 'sourceDataset' IS DISTINCT FROM v_trusted_candidate ->> 'sourceDataset'
         OR v_trusted_scope ->> 'datasetVersion' IS DISTINCT FROM v_trusted_candidate ->> 'datasetVersion'
         OR NOT public.voiceup_cp1_location_contains_node(v_trusted_candidate, v_scope_node ->> 'canonicalNodeId') THEN
        RETURN jsonb_build_object('valid', false, 'message', 'Supporter canonical location falls outside the campaign jurisdiction.');
      END IF;
    END IF;

    IF v_delegated_jurisdiction IS NOT NULL
       AND NOT public.voiceup_cp2_jurisdiction_covers(v_delegated_jurisdiction, v_trusted_candidate) THEN
      RETURN jsonb_build_object('valid', false, 'message', 'Supporter location falls outside your delegated reviewer jurisdiction.');
    END IF;

    RETURN jsonb_build_object('valid', true, 'trustedLocationReference', v_trusted_candidate);
  END IF;

  -- When restriction level is 'none', still validate any claimed canonical locationReference so
  -- forged canonical claims cannot enter approved supporters.
  IF v_candidate_ref IS NOT NULL
     AND v_candidate_ref <> 'null'::jsonb
     AND coalesce(v_candidate_ref ->> 'verificationState', '') = 'canonical_verified' THEN
    BEGIN
      v_trusted_candidate := public.voiceup_validate_persisted_location_reference_v1(v_candidate_ref);
      RETURN jsonb_build_object('valid', true, 'trustedLocationReference', v_trusted_candidate);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object('valid', false, 'message', 'Claimed canonical location reference failed active dataset validation.');
    END;
  END IF;

  RETURN jsonb_build_object('valid', true);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_validate_paper_canonical_jurisdiction(text, text, jsonb, jsonb, jsonb, jsonb, uuid)
  FROM public, anon, authenticated;

-- FC09 authoritative paper approval: preserves 100% of FC07.2 + FC08 guarantees while
-- enforcing verified vs historical collector checks, server-derived consent version &
-- history integrity, separated reported/server timestamps, and canonical geography contracts.
CREATE OR REPLACE FUNCTION public.approve_voiceup_scan_review_item(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text,
  p_expected_version integer,
  p_upload_fingerprint text,
  p_source_reference text,
  p_source_row_fingerprint text,
  p_approval_key text,
  p_review_payload jsonb,
  p_supporter_fields jsonb,
  p_consent jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  workspace_state jsonb;
  workspace_review_payload jsonb;
  v_campaign jsonb;
  v_consent_config jsonb;
  v_require_explicit_consent boolean := true;
  v_require_purpose boolean := true;
  v_require_collector boolean := true;
  v_require_verified_collector boolean := false;
  v_require_version_match boolean := false;
  v_allow_sms boolean := true;
  v_allow_whatsapp boolean := true;
  v_reported_collector_id text;
  v_reported_collector_name text;
  v_collector_resolution jsonb;
  v_collector_verified boolean := false;
  v_collector_status text := 'reported_unverified';
  v_collector_attribution jsonb;
  v_jurisdiction_check jsonb;
  v_trusted_location jsonb;
  v_consent_purpose text;
  v_evidence_path text;
  v_consent_text_snapshot text;
  v_consent_version text;
  v_client_consent_version text;
  v_reported_capture_at text;
  v_consent_captured_by text;
  v_effective_no_ongoing boolean := false;
  v_effective_sms boolean := false;
  v_effective_whatsapp boolean := false;
  v_server_now timestamptz := clock_timestamp();
  v_sanitized_consent_input jsonb;
  v_structured_consent jsonb;
  v_prior_history jsonb;
  v_history_entry jsonb;
  v_next_history jsonb;
  review public.voiceup_scan_review_items%rowtype;
  existing_ledger public.voiceup_scan_approval_ledger%rowtype;
  duplicate_supporter public.voiceup_scan_supporters%rowtype;
  v_supporter_id text;
  v_supporter_payload jsonb;
  v_sanitized_fields jsonb;
  v_sanitized_review_payload jsonb;
  audit_id uuid;
  expected_source_row_fingerprint text;
  expected_approval_key text;
  v_normalized_name text;
  v_normalized_email text;
  v_normalized_phone text;
  v_hint_account_values text[];
  v_hint_distinct_count integer := 0;
  v_hint_account_text text;
  v_hint_account_id uuid;
  v_phone_owner_account_id uuid;
  v_email_owner_account_id uuid;
  v_trusted_account_id uuid;
  v_has_conflicting_identity boolean := false;
  v_supporter_identity_key text;
  v_duplicate_supporter_id text;
  v_result_code text;
  v_safe_message text;
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    return jsonb_build_object(
      'code', 'unauthorized', 'blocking', true,
      'message', 'You are not authorized to approve this Field Collection review item.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Sanitize client payloads before initial review-item persistence and every write path.
  v_sanitized_fields := public.voiceup_sanitize_paper_supporter_fields(p_supporter_fields);
  v_sanitized_review_payload := public.voiceup_sanitize_paper_review_payload(p_review_payload);
  v_sanitized_consent_input := public.voiceup_sanitize_paper_consent_input(p_consent);

  select data into workspace_state
  from public.voiceup_workspaces
  where id = p_workspace_id
  for update;

  if workspace_state is null then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The Field Collection workspace could not be found.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select camp
  into v_campaign
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'campaigns') = 'array'
      then workspace_state -> 'campaigns' else '[]'::jsonb end
  ) camp
  where camp ->> 'id' = p_campaign_id
  limit 1;

  select scan
  into workspace_review_payload
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'scanItems') = 'array'
      then workspace_state -> 'scanItems' else '[]'::jsonb end
  ) scan
  where scan ->> 'id' = p_review_item_id
    and scan ->> 'campaignId' = p_campaign_id
  limit 1;

  expected_source_row_fingerprint := public.voiceup_identity_key(
    'voiceup-source-row-v1',
    array[p_workspace_id, p_campaign_id, p_upload_fingerprint, p_source_reference]
  );
  expected_approval_key := public.voiceup_identity_key(
    'voiceup-approval-v1',
    array[p_workspace_id, p_campaign_id, p_review_item_id, expected_source_row_fingerprint]
  );

  if p_source_row_fingerprint <> expected_source_row_fingerprint
    or p_approval_key <> expected_approval_key then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'The approval identity is invalid. Refresh the review item and try again.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select * into existing_ledger
  from public.voiceup_scan_approval_ledger ledger
  where ledger.approval_key = p_approval_key;

  if found then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, existing_ledger.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'approval_already_completed',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_retried',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Repeated Field Collection approval returned the existing supporter.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'supporterId', existing_ledger.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'approval_already_completed'
        )
      )
    );
    update public.voiceup_workspaces set data = data, updated_at = v_server_now where id = p_workspace_id;
    return jsonb_build_object(
      'code', 'approval_already_completed', 'blocking', false,
      'message', 'This review item was already approved. The existing supporter was returned.',
      'reviewItemId', p_review_item_id,
      'supporterId', existing_ledger.supporter_id
    );
  end if;

  if workspace_review_payload is not null
    and coalesce(workspace_review_payload ->> 'status', 'Needs review') <> 'Needs review' then
    return jsonb_build_object(
      'code', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'already_approved' else 'validation_failed' end,
      'blocking', workspace_review_payload ->> 'status' <> 'Approved',
      'message', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'This review item is already approved.'
        else 'Only review items that still need review can be approved.' end,
      'reviewItemId', p_review_item_id,
      'supporterId', workspace_review_payload ->> 'supporterId'
    );
  end if;

  select * into duplicate_supporter
  from public.voiceup_scan_supporters supporter
  where supporter.workspace_id = p_workspace_id
    and supporter.campaign_id = p_campaign_id
    and supporter.source_row_fingerprint = p_source_row_fingerprint
  limit 1;

  if found and duplicate_supporter.review_item_id <> p_review_item_id then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, duplicate_supporter.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'same_source_row_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A duplicate source row was blocked during Field Collection approval.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'matchedSupporterId', duplicate_supporter.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'same_source_row_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'same_source_row_blocked', 'blocking', true,
      'message', 'This source row has already produced a supporter in this campaign.',
      'reviewItemId', p_review_item_id,
      'matchedSupporterId', duplicate_supporter.supporter_id
    );
  end if;

  insert into public.voiceup_scan_review_items (
    review_item_id, workspace_id, campaign_id, upload_fingerprint,
    source_row_fingerprint, status, raw_fields, consent, review_payload, version
  ) values (
    p_review_item_id, p_workspace_id, p_campaign_id, p_upload_fingerprint,
    p_source_row_fingerprint, 'needs_review', v_sanitized_fields,
    v_sanitized_consent_input, v_sanitized_review_payload,
    greatest(coalesce(p_expected_version, 1), 1)
  ) on conflict (review_item_id) do nothing;

  select * into review
  from public.voiceup_scan_review_items item
  where item.review_item_id = p_review_item_id
  for update;

  if not found or review.workspace_id <> p_workspace_id or review.campaign_id <> p_campaign_id then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The review item could not be found in this campaign.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status = 'approved' and review.supporter_id is not null then
    return jsonb_build_object(
      'code', 'already_approved', 'blocking', false,
      'message', 'This review item is already approved.',
      'reviewItemId', p_review_item_id,
      'supporterId', review.supporter_id
    );
  end if;

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
    source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
    p_source_row_fingerprint, 'approval_requested',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approval_requested',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Field Collection approval requested.',
      'createdAt', v_server_now,
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_requested'
      )
    )
  );

  if review.version <> coalesce(p_expected_version, 1) then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, 'stale_review_version',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_conflict',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A stale Field Collection approval was rejected.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'stale_review_version'
        )
      )
    );
    return jsonb_build_object(
      'code', 'stale_review_version', 'blocking', true,
      'message', 'This review item changed in another session. Refresh before approving.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status <> 'needs_review' then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'Only review items that still need review can be approved.',
      'reviewItemId', p_review_item_id
    );
  end if;

  v_normalized_name := public.voiceup_normalize_person_name(v_sanitized_fields ->> 'name');
  v_normalized_email := public.voiceup_normalize_universal_identifier('email', v_sanitized_fields ->> 'email');
  v_normalized_phone := public.voiceup_normalize_public_phone(v_sanitized_fields ->> 'phone');

  v_consent_config := coalesce(v_campaign -> 'fieldCollectionConsentConfig', '{}'::jsonb);
  v_require_explicit_consent := coalesce((v_consent_config ->> 'requireExplicitPaperConsent')::boolean, true);
  v_require_purpose := coalesce((v_consent_config ->> 'requireConsentPurpose')::boolean, true);
  v_require_collector := coalesce((v_consent_config ->> 'requireCollectorAttribution')::boolean, true);
  v_require_verified_collector := coalesce((v_consent_config ->> 'requireVerifiedCollector')::boolean, false);
  v_require_version_match := coalesce((v_consent_config ->> 'requireConsentVersionMatch')::boolean, false);
  v_allow_sms := coalesce((v_consent_config ->> 'allowSmsOptIn')::boolean, true);
  v_allow_whatsapp := coalesce((v_consent_config ->> 'allowWhatsappOptIn')::boolean, true);

  v_reported_collector_id := nullif(btrim(coalesce(v_sanitized_fields ->> 'collectorId', v_sanitized_review_payload ->> 'collectorId')), '');
  v_reported_collector_name := nullif(btrim(coalesce(v_sanitized_fields ->> 'collectorName', v_sanitized_review_payload ->> 'collectorName')), '');
  v_consent_purpose := nullif(btrim(coalesce(p_consent ->> 'consentPurpose', v_sanitized_fields ->> 'consentPurpose', v_sanitized_review_payload ->> 'consentPurpose')), '');
  v_evidence_path := nullif(btrim(coalesce(v_sanitized_review_payload ->> 'filePath', v_sanitized_fields ->> 'scanFilePath')), '');

  -- Derive authoritative consent version purely server-side from campaign/policy consent text.
  v_consent_text_snapshot := regexp_replace(
    btrim(coalesce(
      nullif(v_consent_config ->> 'paperConsentTextSnapshot', ''),
      nullif(v_campaign ->> 'consentText', ''),
      'Paper support consent recorded on signed field form.'
    )),
    '\s+', ' ', 'g'
  );
  v_consent_version := public.voiceup_create_consent_version(v_consent_text_snapshot);
  v_client_consent_version := nullif(btrim(p_consent ->> 'consentVersion'), '');

  -- Resolve verified collector ONLY from explicit active Organise/CP1/Coordinator assignment.
  v_collector_resolution := public.voiceup_resolve_verified_paper_collector(
    p_workspace_id,
    p_campaign_id,
    v_sanitized_fields,
    v_sanitized_review_payload
  );
  v_collector_verified := coalesce((v_collector_resolution ->> 'verified')::boolean, false);

  -- Enforce canonical geography identifiers & containment contracts.
  v_jurisdiction_check := public.voiceup_validate_paper_canonical_jurisdiction(
    p_workspace_id,
    p_campaign_id,
    v_campaign,
    workspace_state,
    v_sanitized_fields,
    v_sanitized_review_payload,
    actor_id
  );
  v_trusted_location := v_jurisdiction_check -> 'trustedLocationReference';

  if v_normalized_name is null or v_normalized_name = '' then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter the supporter name before approval.';
  elsif v_normalized_phone is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter a valid supporter phone number before approval.';
  elsif v_require_explicit_consent and coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper digitization consent is required before approval.';
  elsif v_require_purpose and v_consent_purpose is null then
    v_result_code := 'consent_missing';
    v_safe_message := 'Documented consent purpose is required before approval.';
  elsif v_require_version_match and v_client_consent_version is distinct from v_consent_version then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper consent version does not match the active campaign consent text.';
  elsif (coalesce((v_collector_resolution ->> 'claimed')::boolean, false) and not v_collector_verified) then
    v_result_code := 'validation_failed';
    v_safe_message := coalesce(v_collector_resolution ->> 'error', 'Collector verification failed.');
  elsif v_require_verified_collector and not v_collector_verified then
    v_result_code := 'validation_failed';
    v_safe_message := 'A verified active campaign collector assignment is required before approval.';
  elsif v_require_collector and not v_collector_verified and v_reported_collector_id is null and v_reported_collector_name is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Collector attribution (collector ID or collector name) is required before approval.';
  elsif (not v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false))
     or (not v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false)) then
    v_result_code := 'consent_missing';
    v_safe_message := 'Requested communication channel opt-in is disabled by this campaign policy.';
  elsif v_evidence_path is not null and not public.voiceup_is_safe_private_evidence_path(v_evidence_path, p_workspace_id, p_campaign_id) then
    v_result_code := 'validation_failed';
    v_safe_message := 'Private scan evidence path must belong to this workspace and campaign.';
  elsif coalesce((v_jurisdiction_check ->> 'valid')::boolean, false) is distinct from true then
    v_result_code := 'validation_failed';
    v_safe_message := coalesce(v_jurisdiction_check ->> 'message', 'Supporter canonical location falls outside the campaign jurisdiction.');
  end if;

  if v_result_code is not null then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, v_result_code,
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', case when v_result_code = 'consent_missing' then 'scan.consent_missing' else 'scan.validation_failed' end,
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', v_safe_message,
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', v_result_code
        )
      )
    );
    return jsonb_build_object(
      'code', v_result_code, 'blocking', true, 'message', v_safe_message,
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Inspect client-supplied account references strictly as untrusted duplicate/conflict hints.
  v_hint_account_values := array[
    lower(nullif(btrim(p_supporter_fields ->> 'accountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'accountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,dependentAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,dependentAccountId}'), ''))
  ];

  select count(distinct val)
  into v_hint_distinct_count
  from unnest(v_hint_account_values) val
  where val is not null;

  if v_hint_distinct_count > 1 then
    v_has_conflicting_identity := true;
  elsif v_hint_distinct_count = 1 then
    select val into v_hint_account_text
    from unnest(v_hint_account_values) val
    where val is not null
    limit 1;
    if v_hint_account_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_hint_account_id := v_hint_account_text::uuid;
    end if;
  end if;

  if left(v_normalized_phone, 1) = '+' then
    select account.account_id
    into v_phone_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
    limit 1;
  end if;

  if v_normalized_email is not null then
    select account.account_id
    into v_email_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'email'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and ident.normalized_value = v_normalized_email
    limit 1;
  end if;

  if v_phone_owner_account_id is not null
    and v_email_owner_account_id is not null
    and v_phone_owner_account_id <> v_email_owner_account_id then
    v_has_conflicting_identity := true;
  end if;

  v_trusted_account_id := coalesce(v_phone_owner_account_id, v_email_owner_account_id);
  if v_hint_account_id is not null
    and v_trusted_account_id is not null
    and v_hint_account_id <> v_trusted_account_id then
    v_has_conflicting_identity := true;
  end if;

  if v_has_conflicting_identity then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, null,
      p_approval_key, p_source_row_fingerprint, 'conflicting_identity_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Conflicting verified identities were blocked during Field Collection approval.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'conflicting_identity_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'conflicting_identity_blocked', 'blocking', true,
      'message', 'Conflicting verified identities cannot be merged or approved for this supporter.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- 1. Untrusted account hint duplicate check within same campaign
  if v_hint_account_id is not null and v_phone_owner_account_id is null and v_email_owner_account_id is null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and link.account_id = v_hint_account_id
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.account_id = v_hint_account_id
          and account.status = 'active'
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and dp.account_id = v_hint_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and (
            lower(nullif(btrim(signer ->> 'accountId'), '')) = v_hint_account_id::text
            or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_hint_account_id::text
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_account_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_account_duplicate_blocked', 'blocking', true,
        'message', 'A supporter for this verified account already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
    v_duplicate_supporter_id := null;
  end if;

  -- 2. Canonical mobile duplicate detection
  if v_normalized_phone is not null then
    select * into duplicate_supporter
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = p_workspace_id
      and supporter.campaign_id = p_campaign_id
      and public.voiceup_normalize_public_phone(coalesce(nullif(btrim(supporter.raw_fields ->> 'phone'), ''), supporter.normalized_phone)) = v_normalized_phone
    limit 1;

    if found then
      v_duplicate_supporter_id := duplicate_supporter.supporter_id;
    else
      select coalesce(
        (
          select signer ->> 'id'
          from jsonb_array_elements(
            case when jsonb_typeof(workspace_state -> 'signers') = 'array'
              then workspace_state -> 'signers' else '[]'::jsonb end
          ) signer
          where signer ->> 'campaignId' = p_campaign_id
            and public.voiceup_signer_phone_key(signer) = v_normalized_phone
          limit 1
        ),
        (
          select link.supporter_id
          from public.voiceup_account_supporter_links link
          join public.voiceup_accounts account on account.account_id = link.account_id
          join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
          where link.workspace_id = p_workspace_id
            and link.campaign_id = p_campaign_id
            and account.status = 'active'
            and ident.identifier_kind = 'phone'
            and ident.active = true
            and ident.verified_at is not null
            and left(v_normalized_phone, 1) = '+'
            and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
          limit 1
        ),
        (
          select sa.supporter_id
          from public.voiceup_supporter_accounts sa
          join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
          join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
          where sa.workspace_id = p_workspace_id
            and sa.campaign_id = p_campaign_id
            and account.status = 'active'
            and ident.identifier_kind = 'phone'
            and ident.active = true
            and ident.verified_at is not null
            and left(v_normalized_phone, 1) = '+'
            and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
          limit 1
        )
      ) into v_duplicate_supporter_id;
    end if;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'exact_phone_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified phone duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'exact_phone_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'exact_phone_duplicate_blocked', 'blocking', true,
        'message', 'A supporter with this verified phone already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  -- 3. Verified email duplicate detection
  if v_normalized_email is not null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        join public.voiceup_accounts account on account.account_id = link.account_id
        join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and account.status = 'active'
          and ident.identifier_kind = 'email'
          and ident.active = true
          and ident.verified_at is not null
          and ident.normalized_value = v_normalized_email
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.status = 'active'
          and ident.identifier_kind = 'email'
          and ident.active = true
          and ident.verified_at is not null
          and ident.normalized_value = v_normalized_email
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_normalized_email
          and (
            coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
            or exists (
              select 1
              from public.voiceup_accounts account
              join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
              where account.status = 'active'
                and ident.identifier_kind = 'email'
                and ident.active = true
                and ident.verified_at is not null
                and ident.normalized_value = v_normalized_email
                and (
                  account.account_id::text = lower(nullif(btrim(signer ->> 'accountId'), ''))
                  or account.account_id::text = lower(nullif(btrim(signer ->> 'dependentAccountId'), ''))
                )
            )
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_email_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified email duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_email_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_email_duplicate_blocked', 'blocking', true,
        'message', 'A supporter with this verified email already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  -- 4. Implicit CP1 account participation via verified phone owner
  if v_phone_owner_account_id is not null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and link.account_id = v_phone_owner_account_id
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.account_id = v_phone_owner_account_id
          and account.status = 'active'
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and dp.account_id = v_phone_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and (
            lower(nullif(btrim(signer ->> 'accountId'), '')) = v_phone_owner_account_id::text
            or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_phone_owner_account_id::text
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_account_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_account_duplicate_blocked', 'blocking', true,
        'message', 'A supporter for this verified account already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  v_supporter_identity_key := case
    when v_normalized_phone is not null then public.voiceup_identity_key(
      'voiceup-supporter-phone-v1', array[p_workspace_id, p_campaign_id, v_normalized_phone]
    )
    when v_normalized_email is not null then public.voiceup_identity_key(
      'voiceup-supporter-email-v1', array[p_workspace_id, p_campaign_id, v_normalized_email]
    )
    else public.voiceup_identity_key(
      'voiceup-supporter-source-name-v1',
      array[p_workspace_id, p_campaign_id, v_normalized_name, p_source_row_fingerprint]
    )
  end;

  v_collector_status := case
    when v_collector_verified then 'verified_active_assignment'
    else 'reported_unverified'
  end;
  v_collector_attribution := jsonb_strip_nulls(jsonb_build_object(
    'verificationStatus', v_collector_status,
    'reportedCollectorId', v_reported_collector_id,
    'reportedCollectorName', v_reported_collector_name,
    'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
    'verifiedCollectorAssignmentId', case when v_collector_verified then v_collector_resolution ->> 'assignmentId' else null end,
    'verifiedCollectorCoordinatorId', case when v_collector_verified then v_collector_resolution ->> 'coordinatorId' else null end,
    'verifiedCollectorUserId', case when v_collector_verified then v_collector_resolution ->> 'authUserId' else null end,
    'verifiedSource', case when v_collector_verified then v_collector_resolution ->> 'source' else null end,
    'verifiedAt', case when v_collector_verified then v_server_now::text else null end
  ));

  v_effective_no_ongoing := coalesce((p_consent ->> 'noOngoingCommunications')::boolean, false);
  v_effective_sms := (not v_effective_no_ongoing) and v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false);
  v_effective_whatsapp := (not v_effective_no_ongoing) and v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false);
  v_reported_capture_at := nullif(btrim(p_consent ->> 'consentCapturedAt'), '');
  v_consent_captured_by := coalesce(
    nullif(btrim(p_consent ->> 'consentCapturedBy'), ''),
    v_reported_collector_name,
    v_reported_collector_id,
    actor_id::text
  );

  -- Preserve ONLY genuine prior persisted consent history from server DB row; never accept
  -- client-supplied consentHistory, verified actor IDs, or server timestamps.
  v_prior_history := case
    when jsonb_typeof(review.consent -> 'consentHistory') = 'array' then review.consent -> 'consentHistory'
    else '[]'::jsonb
  end;

  v_history_entry := jsonb_strip_nulls(jsonb_build_object(
    'consentVersion', v_consent_version,
    'consentSource', 'paper_field_collection',
    'consentPurpose', v_consent_purpose,
    'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    'smsConsent', v_effective_sms,
    'whatsappConsent', v_effective_whatsapp,
    'noOngoingCommunications', v_effective_no_ongoing,
    'recordedAt', v_server_now::text,
    'serverRecordedAt', v_server_now::text,
    'reportedCaptureAt', v_reported_capture_at,
    'recordedBy', v_consent_captured_by,
    'verifiedActorUserId', actor_id::text,
    'collectorId', v_reported_collector_id,
    'collectorName', v_reported_collector_name,
    'collectorVerificationStatus', v_collector_status,
    'action', 'approved'
  ));

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into v_next_history
  from (
    select v_history_entry as item
    union all
    select elem as item
    from jsonb_array_elements(v_prior_history) with ordinality t(elem, ord)
    where ord <= 49
  ) hist;

  v_supporter_id := gen_random_uuid()::text;
  v_structured_consent := jsonb_strip_nulls(v_sanitized_consent_input || jsonb_build_object(
    'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    'smsConsent', v_effective_sms,
    'whatsappConsent', v_effective_whatsapp,
    'noOngoingCommunications', v_effective_no_ongoing,
    'consentPurpose', v_consent_purpose,
    'reportedCaptureAt', v_reported_capture_at,
    'consentCapturedAt', v_reported_capture_at,
    'serverRecordedAt', v_server_now::text,
    'consentAcceptedAt', v_server_now::text,
    'consentCapturedBy', v_consent_captured_by,
    'consentVersion', v_consent_version,
    'consentTextSnapshot', v_consent_text_snapshot,
    'consentSource', 'paper_field_collection',
    'verifiedReviewerUserId', actor_id::text,
    'reviewedAt', v_server_now::text,
    'collectorId', v_reported_collector_id,
    'collectorName', v_reported_collector_name,
    'collectorVerificationStatus', v_collector_status,
    'collectorAttribution', v_collector_attribution,
    'consentHistory', v_next_history
  ));

  v_supporter_payload := (v_sanitized_fields - 'collectorAccountId' - 'collectorAssignmentId' - 'collectorCoordinatorId')
    || jsonb_strip_nulls(jsonb_build_object(
      'id', v_supporter_id,
      'campaignId', p_campaign_id,
      'source', 'scan',
      'status', 'pending',
      'signedAt', v_server_now,
      'sourceScanItemId', p_review_item_id,
      'sourceRowFingerprint', p_source_row_fingerprint,
      'approvalKey', p_approval_key,
      'canonicalPhone', v_normalized_phone,
      'locationReference', v_trusted_location,
      'otpVerified', false,
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false,
      'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
      'smsConsent', v_effective_sms,
      'whatsappConsent', v_effective_whatsapp,
      'noOngoingCommunications', v_effective_no_ongoing,
      'consentPurpose', v_consent_purpose,
      'reportedCaptureAt', v_reported_capture_at,
      'consentCapturedAt', v_reported_capture_at,
      'serverRecordedAt', v_server_now::text,
      'consentCapturedBy', v_consent_captured_by,
      'consentAccepted', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
      'consentTextSnapshot', v_consent_text_snapshot,
      'consentVersion', v_consent_version,
      'consentAcceptedAt', v_server_now::text,
      'consentSource', 'paper_field_collection',
      'consentCampaignId', p_campaign_id,
      'consentWorkspaceId', p_workspace_id,
      'collectorId', v_reported_collector_id,
      'collectorName', v_reported_collector_name,
      'collectorVerificationStatus', v_collector_status,
      'collectorAttribution', v_collector_attribution,
      'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
      'verifiedCollectorUserId', case when v_collector_verified then v_collector_resolution ->> 'authUserId' else null end,
      'verifiedReviewerUserId', actor_id::text,
      'reviewedByUserId', actor_id::text,
      'reviewedAt', v_server_now::text,
      'scanFilePath', v_evidence_path,
      'consentEvidence', jsonb_strip_nulls(jsonb_build_object(
        'accepted', true,
        'textSnapshot', v_consent_text_snapshot,
        'version', v_consent_version,
        'acceptedAt', v_server_now::text,
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'source', 'paper_field_collection',
        'campaignId', p_campaign_id,
        'workspaceId', p_workspace_id,
        'collectorId', v_reported_collector_id,
        'collectorName', v_reported_collector_name,
        'collectorVerificationStatus', v_collector_status,
        'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
        'reviewedByUserId', actor_id::text
      )),
      'consents', jsonb_build_object(
        'campaignSupport', jsonb_build_object(
          'granted', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
          'recordedAt', v_server_now::text,
          'version', v_consent_version,
          'captureSource', 'paper_field_collection',
          'campaignId', p_campaign_id,
          'supporterId', v_supporter_id
        ),
        'campaignCommunication', jsonb_build_object(
          'granted', (v_effective_sms or v_effective_whatsapp) and not v_effective_no_ongoing,
          'recordedAt', v_server_now::text,
          'version', v_consent_version,
          'captureSource', 'paper_field_collection',
          'campaignId', p_campaign_id,
          'supporterId', v_supporter_id
        )
      ),
      'consentHistory', v_next_history
    ));

  insert into public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint,
    supporter_identity_key, normalized_name, normalized_email, normalized_phone,
    raw_fields, supporter_payload
  ) values (
    v_supporter_id, p_workspace_id, p_campaign_id, p_review_item_id, p_source_row_fingerprint,
    v_supporter_identity_key, v_normalized_name, v_normalized_email, v_normalized_phone,
    v_sanitized_fields, v_supporter_payload
  );

  update public.voiceup_scan_review_items
  set status = 'approved',
      raw_fields = v_sanitized_fields,
      normalized_name = v_normalized_name,
      normalized_email = v_normalized_email,
      normalized_phone = v_normalized_phone,
      consent = v_structured_consent,
      review_payload = v_sanitized_review_payload || jsonb_strip_nulls(jsonb_build_object(
        'consentVersion', v_consent_version,
        'consentTextSnapshot', v_consent_text_snapshot,
        'consentSource', 'paper_field_collection',
        'consentHistory', v_next_history,
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'collectorVerificationStatus', v_collector_status,
        'collectorAttribution', v_collector_attribution,
        'verifiedReviewerUserId', actor_id::text,
        'reviewedByUserId', actor_id::text,
        'reviewedAt', v_server_now::text
      )),
      supporter_id = v_supporter_id,
      approval_key = p_approval_key,
      version = version + 1,
      updated_at = v_server_now
  where review_item_id = p_review_item_id;

  insert into public.voiceup_scan_approval_ledger (
    approval_key, review_item_id, workspace_id, campaign_id, source_row_fingerprint,
    supporter_id, actor_user_id, duplicate_decision, result_status
  ) values (
    p_approval_key, p_review_item_id, p_workspace_id, p_campaign_id, p_source_row_fingerprint,
    v_supporter_id, actor_id, 'no_duplicate', 'approval_completed'
  );

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_supporter_id,
    p_approval_key, p_source_row_fingerprint, 'approval_completed',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approved',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Approved a Field Collection review item with structured consent and verified attribution.',
      'createdAt', v_server_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'supporterId', v_supporter_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_completed',
        'consentVersion', v_consent_version,
        'consentSource', 'paper_field_collection',
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'collectorId', v_reported_collector_id,
        'collectorName', v_reported_collector_name,
        'collectorVerificationStatus', v_collector_status,
        'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
        'verifiedReviewerUserId', actor_id::text
      ))
    )
  );

  update public.voiceup_workspaces
  set data = data, updated_at = v_server_now
  where id = p_workspace_id;

  return jsonb_build_object(
    'code', 'approval_completed', 'blocking', false,
    'message', 'The review item was approved and exactly one supporter was created.',
    'reviewItemId', p_review_item_id,
    'supporterId', v_supporter_id
  );
end;
$$;

NOTIFY pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261211160000_fc10_communications_and_supporter_activation.sql e93e67814a717095556e7063274103c1b376ed9b989aee704197a7a4c681db18
-- Residual FC09 collector closure + FC10 Field Collection communications & supporter activation.
-- Additive forward migration on top of 20261211150000; preserves existing FC07.2, FC08, FC09, CP1, CP2, Organise, and F03 contracts.


CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Eligible Field Collection collector role contract across Organise, Coordinator Network, and CP2 delegation.
CREATE OR REPLACE FUNCTION public.voiceup_is_eligible_paper_collector_role(
  p_source text,
  p_role text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE lower(coalesce(btrim(p_source), ''))
    WHEN 'organise_role_assignment' THEN lower(coalesce(btrim(p_role), '')) IN (
      'volunteer', 'coordinator', 'field_coordinator', 'ward_coordinator',
      'panchayat_coordinator', 'block_coordinator', 'district_coordinator',
      'state_coordinator', 'national_coordinator', 'field_officer',
      'campaign_admin', 'workspace_admin'
    )
    WHEN 'coordinator_campaign' THEN lower(coalesce(btrim(p_role), '')) IN (
      'national_coordinator', 'state_coordinator', 'district_coordinator',
      'block_coordinator', 'panchayat_coordinator', 'ward_coordinator', 'field_coordinator'
    )
    WHEN 'workspace_resource_member' THEN lower(coalesce(btrim(p_role), '')) IN (
      'field_officer', 'coordinator', 'volunteer', 'campaign_admin', 'workspace_admin'
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_is_eligible_paper_collector_role(text, text)
  FROM public, anon, authenticated;

-- Checks whether an Organise jurisdiction_path covers the paper document/supporter geography.
-- Supports both canonicalNodeId paths and normalized hierarchy label paths.
CREATE OR REPLACE FUNCTION public.voiceup_organise_jurisdiction_covers_paper(
  p_assignment_path text[],
  p_location_ref jsonb,
  p_supporter_fields jsonb,
  p_campaign jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_norm_assign text[];
  v_candidate_ids text[] := array[]::text[];
  v_candidate_labels text[] := array[]::text[];
  v_len integer;
  v_state text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'state', p_campaign ->> 'state')), ''));
  v_district text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'district', p_campaign ->> 'district')), ''));
  v_block text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'block', p_campaign ->> 'block')), ''));
  v_panchayat text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'panchayat', p_campaign ->> 'panchayat')), ''));
  v_country text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'country', p_campaign ->> 'country', 'India')), ''));
BEGIN
  IF p_assignment_path IS NULL OR cardinality(p_assignment_path) = 0 THEN
    RETURN false;
  END IF;

  SELECT coalesce(array_agg(lower(btrim(seg)) ORDER BY ord), array[]::text[])
  INTO v_norm_assign
  FROM unnest(p_assignment_path) WITH ORDINALITY AS t(seg, ord)
  WHERE nullif(btrim(seg), '') IS NOT NULL;

  v_len := cardinality(v_norm_assign);
  IF v_len = 0 THEN
    RETURN false;
  END IF;

  -- Global/national root assignment covers all locations inside campaign
  IF v_len = 1 AND v_norm_assign[1] IN ('global', 'all', 'national', 'india') THEN
    RETURN true;
  END IF;

  IF p_location_ref IS NOT NULL AND jsonb_typeof(p_location_ref) = 'object' THEN
    SELECT coalesce(array_agg(lower(btrim(entry ->> 'canonicalNodeId'))), array[]::text[]),
           coalesce(array_agg(lower(btrim(entry ->> 'labelSnapshot'))), array[]::text[])
    INTO v_candidate_ids, v_candidate_labels
    FROM (
      SELECT elem AS entry
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p_location_ref -> 'lineageSnapshot') = 'array'
          THEN p_location_ref -> 'lineageSnapshot' ELSE '[]'::jsonb END
      ) AS elem
      UNION ALL
      SELECT p_location_ref AS entry
    ) nodes;

    IF v_norm_assign <@ v_candidate_ids OR v_norm_assign <@ v_candidate_labels THEN
      RETURN true;
    END IF;
    -- Canonical location was provided explicitly and assignment path does not contain any ancestor/node match
    RETURN false;
  END IF;

  -- Fallback when campaign restriction is none and only text fields exist
  SELECT array_remove(array[v_country, v_state, v_district, v_block, v_panchayat], NULL)
  INTO v_candidate_labels;

  IF cardinality(v_candidate_labels) = 0 THEN
    RETURN true;
  END IF;

  -- Every segment in assignment path must appear in the paper supporter's hierarchy chain
  RETURN v_norm_assign <@ v_candidate_labels;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_organise_jurisdiction_covers_paper(text[], jsonb, jsonb, jsonb)
  FROM public, anon, authenticated;

-- Checks whether a coordinator geography node covers the paper document location.
CREATE OR REPLACE FUNCTION public.voiceup_coordinator_geography_covers_paper(
  p_geography_id uuid,
  p_workspace_id text,
  p_location_ref jsonb,
  p_supporter_fields jsonb,
  p_campaign jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_geo record;
  v_level text;
  v_expected_name text;
  v_candidate_names text[];
BEGIN
  IF p_geography_id IS NULL THEN
    RETURN true;
  END IF;

  SELECT geo.level, geo.normalized_name, geo.path, geo.active
  INTO v_geo
  FROM public.voiceup_coordinator_geographies geo
  WHERE geo.id = p_geography_id
    AND geo.workspace_id = p_workspace_id
    AND geo.active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_level := lower(coalesce(v_geo.level, ''));
  IF v_level = 'country' THEN
    RETURN true;
  END IF;

  IF p_location_ref IS NOT NULL AND jsonb_typeof(p_location_ref) = 'object' THEN
    SELECT coalesce(array_agg(lower(btrim(node ->> 'labelSnapshot'))), array[]::text[])
    INTO v_candidate_names
    FROM (
      SELECT elem AS node
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p_location_ref -> 'lineageSnapshot') = 'array'
          THEN p_location_ref -> 'lineageSnapshot' ELSE '[]'::jsonb END
      ) elem
      UNION ALL
      SELECT p_location_ref AS node
    ) n
    WHERE lower(coalesce(node ->> 'level', '')) = v_level;

    IF cardinality(v_candidate_names) > 0 THEN
      RETURN lower(btrim(v_geo.normalized_name)) = ANY(v_candidate_names);
    END IF;
    RETURN false;
  END IF;

  v_expected_name := CASE v_level
    WHEN 'state' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'state', p_campaign ->> 'state')), ''))
    WHEN 'district' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'district', p_campaign ->> 'district')), ''))
    WHEN 'block' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'block', p_campaign ->> 'block')), ''))
    WHEN 'panchayat' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'panchayat', p_campaign ->> 'panchayat')), ''))
    WHEN 'ward' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'panchayat', p_supporter_fields ->> 'address', p_campaign ->> 'panchayat')), ''))
    ELSE NULL
  END;

  IF v_expected_name IS NULL THEN
    RETURN true;
  END IF;

  RETURN lower(btrim(v_geo.normalized_name)) = v_expected_name;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_coordinator_geography_covers_paper(uuid, text, jsonb, jsonb, jsonb)
  FROM public, anon, authenticated;

-- Replace 4-arg collector resolver with full multi-claim conflict validation, eligible role +
-- jurisdiction verification, and explicit separation of authenticated collector vs reviewer-attested assignment.
DROP FUNCTION IF EXISTS public.voiceup_resolve_verified_paper_collector(text, text, jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.voiceup_resolve_verified_paper_collector(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_fields jsonb,
  p_review_payload jsonb,
  p_actor_user_id uuid DEFAULT auth.uid(),
  p_trusted_location jsonb DEFAULT NULL,
  p_campaign jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAssignmentId', p_review_payload ->> 'collectorAssignmentId')), '');
  v_account_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAccountId', p_review_payload ->> 'collectorAccountId')), '');
  v_coordinator_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorCoordinatorId', p_review_payload ->> 'collectorCoordinatorId')), '');
  v_reported_collector_id text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorId', p_review_payload ->> 'collectorId')), '');
  v_uuid_pattern text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_has_claim boolean := (v_assignment_text IS NOT NULL OR v_account_text IS NOT NULL OR v_coordinator_text IS NOT NULL);

  v_assignment_id uuid;
  v_assign_account_id uuid;
  v_assign_user_id uuid;
  v_assign_role text;
  v_assign_path text[];

  v_coordinator_id uuid;
  v_coord_user_id uuid;
  v_coord_role text;
  v_coord_geo_id uuid;

  v_account_id uuid;
  v_account_user_id uuid;
  v_account_assign_id uuid;
  v_account_role text;
  v_account_source text;
  v_wrm_jurisdiction jsonb;

  v_resolved_account_id uuid;
  v_resolved_user_id uuid;
  v_resolved_source text;
  v_resolved_role text;
  v_resolved_assignment_id uuid;
  v_resolved_coordinator_id uuid;
  v_is_authenticated_collector boolean := false;
  v_verification_status text;
  v_proof_basis text;
BEGIN
  -- Also detect conflicting multi-source collector claims inside nested payload vs top-level
  IF (
    v_assignment_text IS NOT NULL
    AND p_supporter_fields ->> 'collectorAssignmentId' IS NOT NULL
    AND p_review_payload ->> 'collectorAssignmentId' IS NOT NULL
    AND lower(btrim(p_supporter_fields ->> 'collectorAssignmentId')) <> lower(btrim(p_review_payload ->> 'collectorAssignmentId'))
  ) OR (
    v_account_text IS NOT NULL
    AND p_supporter_fields ->> 'collectorAccountId' IS NOT NULL
    AND p_review_payload ->> 'collectorAccountId' IS NOT NULL
    AND lower(btrim(p_supporter_fields ->> 'collectorAccountId')) <> lower(btrim(p_review_payload ->> 'collectorAccountId'))
  ) OR (
    v_coordinator_text IS NOT NULL
    AND p_supporter_fields ->> 'collectorCoordinatorId' IS NOT NULL
    AND p_review_payload ->> 'collectorCoordinatorId' IS NOT NULL
    AND lower(btrim(p_supporter_fields ->> 'collectorCoordinatorId')) <> lower(btrim(p_review_payload ->> 'collectorCoordinatorId'))
  ) THEN
    RETURN jsonb_build_object(
      'claimed', true,
      'verified', false,
      'conflicting', true,
      'error', 'Conflicting collector identity claims supplied across review and supporter payloads.'
    );
  END IF;

  IF NOT v_has_claim THEN
    RETURN jsonb_build_object(
      'claimed', false,
      'verified', false,
      'authenticatedCollector', false,
      'verificationStatus', 'reported_unverified'
    );
  END IF;

  -- Evaluate ALL supplied collector claims instead of returning on the first match.
  IF v_assignment_text IS NOT NULL THEN
    IF v_assignment_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector assignment identifier.');
    END IF;
    v_assignment_id := v_assignment_text::uuid;

    SELECT assign.account_id, acc.auth_user_id, assign.role_id, assign.jurisdiction_path
    INTO v_assign_account_id, v_assign_user_id, v_assign_role, v_assign_path
    FROM public.voiceup_role_assignments assign
    JOIN public.voiceup_accounts acc ON acc.account_id = assign.account_id
    WHERE assign.assignment_id = v_assignment_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND acc.status = 'active'
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced Organise collector assignment is inactive or outside this campaign.');
    END IF;

    IF NOT public.voiceup_is_eligible_paper_collector_role('organise_role_assignment', v_assign_role) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced Organise assignment role is not eligible for Field Collection attribution.');
    END IF;

    IF NOT public.voiceup_organise_jurisdiction_covers_paper(v_assign_path, p_trusted_location, p_supporter_fields, p_campaign) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Collector assignment jurisdiction does not cover this paper document location.');
    END IF;
  END IF;

  IF v_coordinator_text IS NOT NULL THEN
    IF v_coordinator_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector coordinator identifier.');
    END IF;
    v_coordinator_id := v_coordinator_text::uuid;

    SELECT coord.auth_user_id, coord.role, coord.geography_id
    INTO v_coord_user_id, v_coord_role, v_coord_geo_id
    FROM public.voiceup_coordinators coord
    JOIN public.voiceup_coordinator_campaigns cc
      ON cc.coordinator_id = coord.id
     AND cc.workspace_id = coord.workspace_id
    WHERE coord.id = v_coordinator_id
      AND coord.workspace_id = p_workspace_id
      AND cc.campaign_id = p_campaign_id
      AND cc.active = true
      AND coord.status = 'active'
      AND coord.deleted_at IS NULL
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced coordinator is not active and assigned to this campaign.');
    END IF;

    IF NOT public.voiceup_is_eligible_paper_collector_role('coordinator_campaign', v_coord_role) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced coordinator role is not eligible for Field Collection attribution.');
    END IF;

    IF NOT public.voiceup_coordinator_geography_covers_paper(v_coord_geo_id, p_workspace_id, p_trusted_location, p_supporter_fields, p_campaign) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Coordinator geography does not cover this paper document location.');
    END IF;
  END IF;

  IF v_account_text IS NOT NULL THEN
    IF v_account_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector CP1 account identifier.');
    END IF;
    v_account_id := v_account_text::uuid;

    SELECT acc.auth_user_id
    INTO v_account_user_id
    FROM public.voiceup_accounts acc
    WHERE acc.account_id = v_account_id
      AND acc.status = 'active'
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced CP1 collector account is inactive or does not exist.');
    END IF;

    -- Prefer active eligible Organise campaign assignment matching this jurisdiction
    SELECT assign.assignment_id, assign.role_id, assign.jurisdiction_path
    INTO v_account_assign_id, v_account_role, v_assign_path
    FROM public.voiceup_role_assignments assign
    WHERE assign.account_id = v_account_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND public.voiceup_is_eligible_paper_collector_role('organise_role_assignment', assign.role_id)
      AND public.voiceup_organise_jurisdiction_covers_paper(assign.jurisdiction_path, p_trusted_location, p_supporter_fields, p_campaign)
    ORDER BY assign.approved_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_account_source := 'organise_role_assignment';
    ELSE
      SELECT wrm.role, wrm.cp2_jurisdiction
      INTO v_account_role, v_wrm_jurisdiction
      FROM public.workspace_resource_members wrm
      WHERE wrm.user_id = v_account_user_id
        AND wrm.workspace_id = p_workspace_id
        AND wrm.application_key = 'voiceup'
        AND wrm.resource_type = 'campaign'
        AND wrm.resource_id = p_campaign_id
        AND wrm.active = true
        AND wrm.revoked_at IS NULL
        AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
        AND public.voiceup_is_eligible_paper_collector_role('workspace_resource_member', wrm.role)
        AND (
          wrm.cp2_jurisdiction IS NULL
          OR (p_trusted_location IS NOT NULL AND public.voiceup_cp2_jurisdiction_covers(wrm.cp2_jurisdiction, p_trusted_location))
        )
      LIMIT 1;

      IF FOUND THEN
        v_account_source := 'workspace_resource_member';
      ELSE
        -- Also allow an active linked coordinator row owned by this CP1 account's auth_user_id
        IF v_account_user_id IS NOT NULL THEN
          SELECT coord.id, coord.role
          INTO v_resolved_coordinator_id, v_account_role
          FROM public.voiceup_coordinators coord
          JOIN public.voiceup_coordinator_campaigns cc
            ON cc.coordinator_id = coord.id
           AND cc.workspace_id = coord.workspace_id
          WHERE coord.workspace_id = p_workspace_id
            AND coord.auth_user_id = v_account_user_id
            AND cc.campaign_id = p_campaign_id
            AND cc.active = true
            AND coord.status = 'active'
            AND coord.deleted_at IS NULL
            AND public.voiceup_is_eligible_paper_collector_role('coordinator_campaign', coord.role)
            AND public.voiceup_coordinator_geography_covers_paper(coord.geography_id, p_workspace_id, p_trusted_location, p_supporter_fields, p_campaign)
          LIMIT 1;
          IF FOUND THEN
            v_account_source := 'coordinator_campaign';
          END IF;
        END IF;
      END IF;
    END IF;

    IF v_account_source IS NULL THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced CP1 collector account has no eligible campaign role covering this jurisdiction.');
    END IF;
  END IF;

  -- Cross-claim identity conflict checks across assignment, coordinator, and CP1 account
  IF v_assignment_id IS NOT NULL AND v_account_id IS NOT NULL AND v_assign_account_id IS DISTINCT FROM v_account_id THEN
    RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Collector assignment belongs to a different CP1 account.');
  END IF;

  IF v_assignment_id IS NOT NULL AND v_coordinator_id IS NOT NULL THEN
    IF v_assign_user_id IS NULL OR v_coord_user_id IS NULL OR v_assign_user_id IS DISTINCT FROM v_coord_user_id THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Collector assignment and coordinator identifiers refer to different users.');
    END IF;
  END IF;

  IF v_coordinator_id IS NOT NULL AND v_account_id IS NOT NULL THEN
    IF v_coord_user_id IS NULL OR v_account_user_id IS NULL OR v_coord_user_id IS DISTINCT FROM v_account_user_id THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Coordinator and CP1 collector account refer to different users.');
    END IF;
  END IF;

  IF v_reported_collector_id IS NOT NULL AND v_reported_collector_id ~* v_uuid_pattern THEN
    IF (
      (v_assignment_id IS NOT NULL AND lower(v_reported_collector_id) <> lower(v_assignment_id::text))
      AND (v_account_id IS NOT NULL AND lower(v_reported_collector_id) <> lower(v_account_id::text))
      AND (v_coordinator_id IS NOT NULL AND lower(v_reported_collector_id) <> lower(v_coordinator_id::text))
    ) OR (
      v_assignment_id IS NOT NULL AND v_account_id IS NULL AND v_coordinator_id IS NULL
      AND lower(v_reported_collector_id) <> lower(v_assignment_id::text)
      AND lower(v_reported_collector_id) <> lower(coalesce(v_assign_account_id::text, ''))
    ) OR (
      v_coordinator_id IS NOT NULL AND v_assignment_id IS NULL AND v_account_id IS NULL
      AND lower(v_reported_collector_id) <> lower(v_coordinator_id::text)
    ) OR (
      v_account_id IS NOT NULL AND v_assignment_id IS NULL AND v_coordinator_id IS NULL
      AND lower(v_reported_collector_id) <> lower(v_account_id::text)
    ) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Reported collector UUID conflicts with verified collector claims.');
    END IF;
  END IF;

  -- Consolidate verified identity & distinguish authenticated self-attribution vs reviewer-attested assignment
  IF v_assignment_id IS NOT NULL THEN
    v_resolved_source := 'organise_role_assignment';
    v_resolved_assignment_id := v_assignment_id;
    v_resolved_account_id := v_assign_account_id;
    v_resolved_user_id := v_assign_user_id;
    v_resolved_role := v_assign_role;
    v_resolved_coordinator_id := v_coordinator_id;
  ELSIF v_coordinator_id IS NOT NULL THEN
    v_resolved_source := 'coordinator_campaign';
    v_resolved_coordinator_id := v_coordinator_id;
    v_resolved_account_id := v_account_id;
    v_resolved_user_id := v_coord_user_id;
    v_resolved_role := v_coord_role;
  ELSE
    v_resolved_source := v_account_source;
    v_resolved_assignment_id := v_account_assign_id;
    v_resolved_account_id := v_account_id;
    v_resolved_user_id := v_account_user_id;
    v_resolved_role := v_account_role;
  END IF;

  v_is_authenticated_collector := (
    p_actor_user_id IS NOT NULL
    AND v_resolved_user_id IS NOT NULL
    AND v_resolved_user_id = p_actor_user_id
  );

  IF v_is_authenticated_collector THEN
    v_verification_status := 'verified_authenticated_collector';
    v_proof_basis := 'authenticated_actor_with_active_eligible_assignment';
  ELSE
    v_verification_status := 'reviewer_attested_collector_assignment';
    v_proof_basis := 'reviewer_attested_active_eligible_assignment_not_custody_proof';
  END IF;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'claimed', true,
    'verified', true,
    'conflicting', false,
    'authenticatedCollector', v_is_authenticated_collector,
    'verificationStatus', v_verification_status,
    'proofBasis', v_proof_basis,
    'source', v_resolved_source,
    'assignmentId', v_resolved_assignment_id::text,
    'coordinatorId', v_resolved_coordinator_id::text,
    'accountId', v_resolved_account_id::text,
    'authUserId', v_resolved_user_id::text,
    'role', v_resolved_role
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_resolve_verified_paper_collector(text, text, jsonb, jsonb, uuid, jsonb, jsonb)
  FROM public, anon, authenticated;

-- 2. FC10: Supporter Activation Grants & Durable Field Collection Communications Outbox

CREATE TABLE IF NOT EXISTS public.voiceup_paper_supporter_activation_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  approval_key text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  recognized_account_id uuid REFERENCES public.voiceup_accounts(account_id) ON DELETE SET NULL,
  recognized_auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  already_linked boolean NOT NULL DEFAULT false,
  requires_resigning boolean NOT NULL DEFAULT false CHECK (requires_resigning = false),
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'claimed', 'existing_account_recognized', 'expired', 'revoked')
  ),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  claimed_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, campaign_id, supporter_id)
);

CREATE INDEX IF NOT EXISTS voiceup_paper_activation_grants_scope_idx
  ON public.voiceup_paper_supporter_activation_grants (workspace_id, campaign_id, status, created_at DESC);

ALTER TABLE public.voiceup_paper_supporter_activation_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_paper_supporter_activation_grants FROM public, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.voiceup_field_collection_communication_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  review_item_id text NOT NULL REFERENCES public.voiceup_scan_review_items(review_item_id) ON DELETE CASCADE,
  approval_key text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  template_key text NOT NULL DEFAULT 'paper_support_confirmation',
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi', 'or')),
  destination_masked text NOT NULL,
  destination_hash text,
  activation_grant_id uuid REFERENCES public.voiceup_paper_supporter_activation_grants(id) ON DELETE SET NULL,
  existing_account_recognized boolean NOT NULL DEFAULT false,
  existing_account_id uuid REFERENCES public.voiceup_accounts(account_id) ON DELETE SET NULL,
  consent_version text NOT NULL,
  provider_ready boolean NOT NULL DEFAULT false,
  rendered_subject text,
  rendered_preview text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'blocked_no_consent',
      'blocked_provider_disabled',
      'blocked_invalid_destination',
      'sending',
      'sent',
      'delivered',
      'failed',
      'suppressed',
      'cancelled'
    )
  ),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at timestamptz,
  last_error_code text,
  last_error_message text,
  provider_message_id text,
  idempotency_key text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (workspace_id, campaign_id, supporter_id, channel, template_key)
);

CREATE INDEX IF NOT EXISTS voiceup_fc_outbox_scope_idx
  ON public.voiceup_field_collection_communication_outbox (workspace_id, campaign_id, status, created_at DESC);

ALTER TABLE public.voiceup_field_collection_communication_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_field_collection_communication_outbox FROM public, anon, authenticated;

-- Safe non-mutating CP1 account recognition: recognizes an existing active verified phone/email
-- CP1 account without merging accounts or overwriting ownership.
CREATE OR REPLACE FUNCTION public.voiceup_recognize_existing_supporter_account(
  p_workspace_id text,
  p_campaign_id text,
  p_normalized_phone text,
  p_normalized_email text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone_account_id uuid;
  v_email_account_id uuid;
  v_account_id uuid;
  v_auth_user_id uuid;
  v_already_linked boolean := false;
  v_linked_supporter_id text;
BEGIN
  IF left(coalesce(p_normalized_phone, ''), 1) = '+' THEN
    SELECT acc.account_id
    INTO v_phone_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts acc ON acc.account_id = ident.account_id
    WHERE ident.identifier_kind = 'phone'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND acc.status = 'active'
      AND public.voiceup_normalize_public_phone(ident.normalized_value) = p_normalized_phone
    LIMIT 1;
  END IF;

  IF nullif(btrim(p_normalized_email), '') IS NOT NULL
     AND lower(btrim(p_normalized_email)) !~ '\.invalid$'
     AND lower(btrim(p_normalized_email)) !~ '@([a-z0-9-]+\.)*voiceup\.internal$' THEN
    SELECT acc.account_id
    INTO v_email_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts acc ON acc.account_id = ident.account_id
    JOIN auth.users u ON u.id = acc.auth_user_id
    WHERE ident.identifier_kind = 'email'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND acc.status = 'active'
      AND acc.referrer_account_id IS NULL
      AND u.deleted_at IS NULL
      AND u.email_confirmed_at IS NOT NULL
      AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_dependent_principal')::boolean, false)
      AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_internal_principal')::boolean, false)
      AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_admin_provisioned_unverified')::boolean, false)
      AND ident.normalized_value = lower(btrim(p_normalized_email))
    LIMIT 1;
  END IF;

  IF v_phone_account_id IS NOT NULL AND v_email_account_id IS NOT NULL AND v_phone_account_id <> v_email_account_id THEN
    RETURN jsonb_build_object(
      'recognized', false,
      'conflict', true,
      'alreadyLinked', false
    );
  END IF;

  v_account_id := coalesce(v_phone_account_id, v_email_account_id);
  IF v_account_id IS NULL THEN
    RETURN jsonb_build_object(
      'recognized', false,
      'conflict', false,
      'alreadyLinked', false
    );
  END IF;

  SELECT acc.auth_user_id
  INTO v_auth_user_id
  FROM public.voiceup_accounts acc
  WHERE acc.account_id = v_account_id
    AND acc.status = 'active'
  LIMIT 1;

  SELECT coalesce(
    (
      SELECT link.supporter_id
      FROM public.voiceup_account_supporter_links link
      WHERE link.workspace_id = p_workspace_id
        AND link.campaign_id = p_campaign_id
        AND link.account_id = v_account_id
      LIMIT 1
    ),
    (
      SELECT sa.supporter_id
      FROM public.voiceup_supporter_accounts sa
      WHERE sa.workspace_id = p_workspace_id
        AND sa.campaign_id = p_campaign_id
        AND v_auth_user_id IS NOT NULL
        AND sa.auth_user_id = v_auth_user_id
      LIMIT 1
    )
  ) INTO v_linked_supporter_id;

  v_already_linked := (v_linked_supporter_id IS NOT NULL);

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'recognized', true,
    'conflict', false,
    'accountId', v_account_id::text,
    'authUserId', v_auth_user_id::text,
    'alreadyLinked', v_already_linked,
    'linkedSupporterId', v_linked_supporter_id
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_recognize_existing_supporter_account(text, text, text, text)
  FROM public, anon, authenticated;

-- Renders multilingual (en / hi / or) campaign-specific paper supporter notification previews.
CREATE OR REPLACE FUNCTION public.voiceup_render_field_collection_message(
  p_channel text,
  p_locale text,
  p_campaign jsonb,
  p_supporter_name text,
  p_activation_url_preview text,
  p_existing_account boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_locale text := CASE WHEN lower(coalesce(p_locale, 'en')) IN ('en', 'hi', 'or') THEN lower(p_locale) ELSE 'en' END;
  v_title text := coalesce(
    nullif(btrim(p_campaign #>> array['localizedContent', v_locale, 'title']), ''),
    nullif(btrim(p_campaign ->> 'title'), ''),
    'VoiceUp Campaign'
  );
  v_custom_tpl text;
  v_custom_subject text;
  v_default_body text;
  v_default_subject text;
BEGIN
  v_custom_tpl := CASE p_channel
    WHEN 'email' THEN nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'emailBody']), '')
    WHEN 'whatsapp' THEN nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'whatsapp']), '')
    ELSE nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'sms']), '')
  END;

  v_custom_subject := nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'emailSubject']), '');

  v_default_body := CASE v_locale
    WHEN 'hi' THEN CASE WHEN p_existing_account
      THEN 'VoiceUp: {campaignName} के लिए आपका कागज़ी समर्थन स्वीकृत हो गया है। दोबारा हस्ताक्षर किए बिना अपने मौजूदा VoiceUp खाते से इसे जोड़ने के लिए खोलें: {activationUrl}'
      ELSE 'VoiceUp: {campaignName} के लिए आपका कागज़ी समर्थन दर्ज हो गया है। दोबारा हस्ताक्षर किए बिना अपनी स्थिति देखने के लिए खोलें: {activationUrl}' END
    WHEN 'or' THEN CASE WHEN p_existing_account
      THEN 'VoiceUp: {campaignName} ପାଇଁ ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ଅନୁମୋଦିତ ହୋଇଛି। ପୁଣି ସାଇନ୍ ନକରି ଆପଣଙ୍କ ବିଦ୍ୟମାନ VoiceUp ଆକାଉଣ୍ଟରେ ଦେଖିବା ପାଇଁ ଖୋଲନ୍ତୁ: {activationUrl}'
      ELSE 'VoiceUp: {campaignName} ପାଇଁ ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ରେକର୍ଡ ହୋଇଛି। ପୁଣି ସାଇନ୍ ନକରି ସ୍ଥିତି ଦେଖିବା ପାଇଁ ଖୋଲନ୍ତୁ: {activationUrl}' END
    ELSE CASE WHEN p_existing_account
      THEN 'VoiceUp: Your paper support for {campaignName} is approved. Open to view with your existing account without signing again: {activationUrl}'
      ELSE 'VoiceUp: Your paper support for {campaignName} has been recorded. Confirm and activate without signing again: {activationUrl}' END
  END;

  v_default_subject := CASE v_locale
    WHEN 'hi' THEN '{campaignName} — समर्थन पुष्टि और खाता सक्रियण'
    WHEN 'or' THEN '{campaignName} — ସମର୍ଥନ ନିଶ୍ଚିତକରଣ ଏବଂ ଆକାଉଣ୍ଟ ସକ୍ରିୟକରଣ'
    ELSE '{campaignName} — Support Confirmation & Account Access'
  END;

  v_custom_tpl := coalesce(v_custom_tpl, v_default_body);
  v_custom_tpl := replace(replace(replace(
    v_custom_tpl,
    '{campaignName}', v_title),
    '{supporterName}', coalesce(nullif(btrim(p_supporter_name), ''), 'Supporter')),
    '{confirmationUrl}', coalesce(p_activation_url_preview, '')
  );
  v_custom_tpl := replace(v_custom_tpl, '{activationUrl}', coalesce(p_activation_url_preview, ''));

  v_custom_subject := replace(replace(
    coalesce(v_custom_subject, v_default_subject),
    '{campaignName}', v_title),
    '{supporterName}', coalesce(nullif(btrim(p_supporter_name), ''), 'Supporter')
  );

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'locale', v_locale,
    'subject', CASE WHEN p_channel = 'email' THEN v_custom_subject ELSE NULL END,
    'body', v_custom_tpl
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_render_field_collection_message(text, text, jsonb, text, text, boolean)
  FROM public, anon, authenticated;

-- Enqueue post-commit supporter activation & multi-channel outbox items inside committed approval transaction.
-- Never creates notifications for unapproved or blocked supporters; disabled paid providers remain disabled by default.
CREATE OR REPLACE FUNCTION public.voiceup_enqueue_field_collection_communications(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_id text,
  p_review_item_id text,
  p_approval_key text,
  p_campaign jsonb,
  p_supporter_payload jsonb,
  p_consent jsonb,
  p_actor_user_id uuid,
  p_origin text DEFAULT 'https://voiceup.live'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_comm_cfg jsonb := coalesce(p_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  v_provider_cfg jsonb := coalesce(v_comm_cfg -> 'providerReadiness', '{}'::jsonb);
  v_recognition jsonb;
  v_recognized boolean := false;
  v_recognized_account_id uuid;
  v_recognized_auth_user_id uuid;
  v_already_linked boolean := false;
  v_token text;
  v_token_hash text;
  v_grant_id uuid;
  v_grant_issued boolean := false;
  v_origin text := coalesce(nullif(regexp_replace(btrim(coalesce(p_origin, '')), '/+$', ''), ''), 'https://voiceup.live');
  v_slug text := nullif(btrim(p_campaign ->> 'slug'), '');
  v_preview_url text;
  v_locale text;
  v_consent_version text := coalesce(nullif(btrim(p_supporter_payload ->> 'consentVersion'), ''), 'consent-v1-unknown');
  v_no_ongoing boolean := coalesce((p_supporter_payload ->> 'noOngoingCommunications')::boolean, false);
  v_paper_consent boolean := coalesce((p_supporter_payload ->> 'paperConsentRecorded')::boolean, false);
  v_sms_consent boolean := coalesce((p_supporter_payload ->> 'smsConsent')::boolean, false);
  v_wa_consent boolean := coalesce((p_supporter_payload ->> 'whatsappConsent')::boolean, false);
  v_email text := public.voiceup_normalize_universal_identifier('email', p_supporter_payload ->> 'email');
  v_phone text := public.voiceup_normalize_public_phone(coalesce(p_supporter_payload ->> 'canonicalPhone', p_supporter_payload ->> 'phone'));
  v_channels text[] := array['sms', 'whatsapp', 'email'];
  v_channel text;
  v_channel_enabled boolean;
  v_provider_ready boolean;
  v_has_consent boolean;
  v_valid_dest boolean;
  v_dest_masked text;
  v_dest_hash text;
  v_status text;
  v_err_code text;
  v_err_msg text;
  v_idempotency_key text;
  v_rendered jsonb;
  v_queued_count integer := 0;
  v_blocked_count integer := 0;
BEGIN
  IF v_origin !~* '^https?://' THEN
    v_origin := 'https://voiceup.live';
  END IF;

  -- Strictly verify supporter already exists in committed voiceup_scan_supporters table
  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = p_supporter_id
    AND s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'supporter_not_committed');
  END IF;

  v_locale := CASE
    WHEN lower(coalesce(p_supporter_payload ->> 'languagePreference', '')) IN ('en', 'hi', 'or')
      THEN lower(p_supporter_payload ->> 'languagePreference')
    ELSE 'en'
  END;

  v_recognition := public.voiceup_recognize_existing_supporter_account(
    p_workspace_id,
    p_campaign_id,
    v_phone,
    v_email
  );
  v_recognized := coalesce((v_recognition ->> 'recognized')::boolean, false);
  v_already_linked := coalesce((v_recognition ->> 'alreadyLinked')::boolean, false);
  IF v_recognition ->> 'accountId' ~* '^[0-9a-f-]{36}$' THEN
    v_recognized_account_id := (v_recognition ->> 'accountId')::uuid;
  END IF;
  IF v_recognition ->> 'authUserId' ~* '^[0-9a-f-]{36}$' THEN
    v_recognized_auth_user_id := (v_recognition ->> 'authUserId')::uuid;
  END IF;

  SELECT id INTO v_grant_id
  FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.workspace_id = p_workspace_id
    AND g.campaign_id = p_campaign_id
    AND g.supporter_id = p_supporter_id
  LIMIT 1;

  IF NOT FOUND THEN
    v_token := 'vupac_' || encode(gen_random_bytes(32), 'hex');
    v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
    INSERT INTO public.voiceup_paper_supporter_activation_grants (
      workspace_id, campaign_id, supporter_id, approval_key, token_hash,
      recognized_account_id, recognized_auth_user_id, already_linked,
      requires_resigning, status, expires_at
    ) VALUES (
      p_workspace_id, p_campaign_id, p_supporter_id, p_approval_key, v_token_hash,
      v_recognized_account_id, v_recognized_auth_user_id, v_already_linked,
      false,
      CASE WHEN v_already_linked THEN 'existing_account_recognized' ELSE 'active' END,
      v_now + interval '30 days'
    )
    ON CONFLICT (workspace_id, campaign_id, supporter_id) DO NOTHING
    RETURNING id INTO v_grant_id;

    IF v_grant_id IS NOT NULL THEN
      v_grant_issued := true;
    ELSE
      SELECT id INTO v_grant_id
      FROM public.voiceup_paper_supporter_activation_grants g
      WHERE g.workspace_id = p_workspace_id
        AND g.campaign_id = p_campaign_id
        AND g.supporter_id = p_supporter_id
      LIMIT 1;
      v_token := NULL;
    END IF;
  END IF;

  v_preview_url := CASE
    WHEN v_slug IS NOT NULL THEN v_origin || '/c/' || v_slug || '?confirm=<opaque-one-time-token>'
    ELSE v_origin || '/account?confirm=<opaque-one-time-token>'
  END;

  FOREACH v_channel IN ARRAY v_channels LOOP
    v_channel_enabled := CASE v_channel
      WHEN 'sms' THEN coalesce((v_comm_cfg ->> 'smsEnabled')::boolean, false)
      WHEN 'whatsapp' THEN coalesce((v_comm_cfg ->> 'whatsappEnabled')::boolean, false)
      WHEN 'email' THEN coalesce((v_comm_cfg ->> 'emailEnabled')::boolean, false)
      ELSE false
    END;

    -- Disabled paid providers remain disabled by default unless explicitly ready.
    v_provider_ready := coalesce((v_provider_cfg ->> v_channel)::boolean, false);

    IF NOT v_channel_enabled AND v_channel IN ('sms', 'whatsapp') THEN
      -- Check if supporter explicitly opted in via SMS/WhatsApp while provider disabled
      IF NOT ((v_channel = 'sms' AND v_sms_consent) OR (v_channel = 'whatsapp' AND v_wa_consent)) THEN
        CONTINUE;
      END IF;
    ELSIF NOT v_channel_enabled AND v_channel = 'email' THEN
      CONTINUE;
    END IF;

    v_has_consent := v_paper_consent AND NOT v_no_ongoing AND CASE v_channel
      WHEN 'sms' THEN v_sms_consent
      WHEN 'whatsapp' THEN v_wa_consent
      WHEN 'email' THEN true
      ELSE false
    END;

    IF v_channel IN ('sms', 'whatsapp') THEN
      v_valid_dest := (v_phone IS NOT NULL AND length(regexp_replace(v_phone, '[^0-9]', '', 'g')) >= 10);
      v_dest_masked := CASE
        WHEN v_phone IS NULL THEN 'missing'
        ELSE repeat('*', greatest(0, length(v_phone) - 4)) || right(v_phone, 4)
      END;
      v_dest_hash := CASE WHEN v_phone IS NULL THEN NULL ELSE encode(digest(v_phone, 'sha256'), 'hex') END;
    ELSE
      v_valid_dest := (v_email IS NOT NULL AND v_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$');
      v_dest_masked := CASE
        WHEN v_email IS NULL THEN 'missing'
        ELSE left(split_part(v_email, '@', 1), 1) || '***@' || split_part(v_email, '@', 2)
      END;
      v_dest_hash := CASE WHEN v_email IS NULL THEN NULL ELSE encode(digest(v_email, 'sha256'), 'hex') END;
    END IF;

    IF NOT v_has_consent THEN
      v_status := 'blocked_no_consent';
      v_err_code := 'consent_not_granted';
      v_err_msg := 'Supporter did not opt into this communication channel or opted out of ongoing updates.';
    ELSIF NOT v_valid_dest THEN
      v_status := 'blocked_invalid_destination';
      v_err_code := 'invalid_destination';
      v_err_msg := 'Missing or invalid communication destination.';
    ELSIF NOT v_channel_enabled OR NOT v_provider_ready THEN
      v_status := 'blocked_provider_disabled';
      v_err_code := 'provider_disabled';
      v_err_msg := 'Channel provider is disabled by default configuration.';
    ELSE
      v_status := 'queued';
      v_err_code := NULL;
      v_err_msg := NULL;
    END IF;

    v_idempotency_key := public.voiceup_identity_key(
      'fc10-outbox-v1',
      array[p_workspace_id, p_campaign_id, p_supporter_id, v_channel, 'paper_support_confirmation']
    );

    v_rendered := public.voiceup_render_field_collection_message(
      v_channel,
      v_locale,
      p_campaign,
      coalesce(p_supporter_payload ->> 'name', 'Supporter'),
      v_preview_url,
      v_recognized
    );

    INSERT INTO public.voiceup_field_collection_communication_outbox (
      workspace_id, campaign_id, supporter_id, review_item_id, approval_key,
      channel, template_key, locale, destination_masked, destination_hash,
      activation_grant_id, existing_account_recognized, existing_account_id,
      consent_version, provider_ready, rendered_subject, rendered_preview,
      status, last_error_code, last_error_message, idempotency_key, created_by
    ) VALUES (
      p_workspace_id, p_campaign_id, p_supporter_id, p_review_item_id, p_approval_key,
      v_channel, 'paper_support_confirmation', v_locale, v_dest_masked, v_dest_hash,
      v_grant_id, v_recognized, v_recognized_account_id,
      v_consent_version, v_provider_ready, v_rendered ->> 'subject', v_rendered ->> 'body',
      v_status, v_err_code, v_err_msg, v_idempotency_key, p_actor_user_id
    )
    ON CONFLICT (workspace_id, campaign_id, supporter_id, channel, template_key) DO NOTHING;

    IF FOUND THEN
      IF v_status = 'queued' THEN
        v_queued_count := v_queued_count + 1;
      ELSE
        v_blocked_count := v_blocked_count + 1;
      END IF;

      INSERT INTO public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) VALUES (
        p_actor_user_id, p_workspace_id, p_campaign_id, p_review_item_id, p_supporter_id,
        p_approval_key, v_supporter.source_row_fingerprint,
        CASE WHEN v_status = 'queued' THEN 'notification_queued' ELSE 'notification_blocked' END,
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', CASE WHEN v_status = 'queued' THEN 'scan.notification_queued' ELSE 'scan.notification_blocked' END,
          'actor', p_actor_user_id::text,
          'campaignId', p_campaign_id,
          'description', CASE WHEN v_status = 'queued'
            THEN 'Queued durable paper supporter confirmation notification after committed approval.'
            ELSE coalesce(v_err_msg, 'Paper supporter confirmation was suppressed by policy or consent.') END,
          'createdAt', v_now,
          'metadata', jsonb_strip_nulls(jsonb_build_object(
            'workspaceId', p_workspace_id,
            'supporterId', p_supporter_id,
            'channel', v_channel,
            'locale', v_locale,
            'status', v_status,
            'errorCode', v_err_code,
            'consentVersion', v_consent_version,
            'existingAccountRecognized', v_recognized,
            'activationGrantId', v_grant_id::text
          ))
        )
      );
    END IF;
  END LOOP;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'enqueued', true,
    'activationGrantId', v_grant_id::text,
    'activationToken', CASE WHEN v_grant_issued THEN v_token ELSE NULL END,
    'existingAccountRecognized', v_recognized,
    'existingAccountId', v_recognized_account_id::text,
    'alreadyLinked', v_already_linked,
    'requiresReSigning', false,
    'queuedCount', v_queued_count,
    'blockedCount', v_blocked_count
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_enqueue_field_collection_communications(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, text)
  FROM public, anon, authenticated;

-- Update approve_voiceup_scan_review_item to invoke the closed residual FC09 collector attribution
-- resolver AND trigger FC10 communications & activation ONLY after committed supporter persistence.
CREATE OR REPLACE FUNCTION public.approve_voiceup_scan_review_item(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text,
  p_expected_version integer,
  p_upload_fingerprint text,
  p_source_reference text,
  p_source_row_fingerprint text,
  p_approval_key text,
  p_review_payload jsonb,
  p_supporter_fields jsonb,
  p_consent jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  v_server_now timestamptz := now();
  workspace_state jsonb;
  v_campaign jsonb;
  v_consent_config jsonb;
  v_require_explicit_consent boolean;
  v_require_purpose boolean;
  v_require_collector boolean;
  v_require_verified_collector boolean;
  v_require_version_match boolean;
  v_allow_sms boolean;
  v_allow_whatsapp boolean;
  v_consent_text_snapshot text;
  v_consent_version text;
  v_client_consent_version text;
  v_reported_capture_at text;
  v_consent_purpose text;
  v_consent_captured_by text;
  v_reported_collector_id text;
  v_reported_collector_name text;
  v_collector_resolution jsonb;
  v_collector_verified boolean := false;
  v_collector_authenticated boolean := false;
  v_collector_status text;
  v_collector_attribution jsonb;
  v_jurisdiction_check jsonb;
  v_trusted_location jsonb;
  v_evidence_path text;
  v_effective_no_ongoing boolean;
  v_effective_sms boolean;
  v_effective_whatsapp boolean;
  v_prior_history jsonb;
  v_history_entry jsonb;
  v_next_history jsonb;
  v_structured_consent jsonb;
  v_sanitized_consent_input jsonb;
  workspace_review_payload jsonb;
  existing_ledger public.voiceup_scan_approval_ledger%rowtype;
  review public.voiceup_scan_review_items%rowtype;
  duplicate_supporter public.voiceup_scan_supporters%rowtype;
  v_supporter_id text;
  v_supporter_payload jsonb;
  v_sanitized_fields jsonb;
  v_sanitized_review_payload jsonb;
  audit_id uuid;
  expected_source_row_fingerprint text;
  expected_approval_key text;
  v_normalized_name text;
  v_normalized_email text;
  v_normalized_phone text;
  v_hint_account_values text[];
  v_hint_distinct_count integer := 0;
  v_hint_account_text text;
  v_hint_account_id uuid;
  v_phone_owner_account_id uuid;
  v_email_owner_account_id uuid;
  v_trusted_account_id uuid;
  v_has_conflicting_identity boolean := false;
  v_supporter_identity_key text;
  v_duplicate_supporter_id text;
  v_result_code text;
  v_safe_message text;
  v_comm_result jsonb;
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    return jsonb_build_object(
      'code', 'unauthorized', 'blocking', true,
      'message', 'You are not authorized to approve this Field Collection review item.',
      'reviewItemId', p_review_item_id
    );
  end if;

  v_sanitized_fields := public.voiceup_sanitize_paper_supporter_fields(p_supporter_fields);
  v_sanitized_review_payload := public.voiceup_sanitize_paper_review_payload(p_review_payload);
  v_sanitized_consent_input := public.voiceup_sanitize_paper_consent_input(p_consent);

  select data into workspace_state
  from public.voiceup_workspaces
  where id = p_workspace_id
  for update;

  if workspace_state is null then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The Field Collection workspace could not be found.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select camp
  into v_campaign
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'campaigns') = 'array'
      then workspace_state -> 'campaigns' else '[]'::jsonb end
  ) camp
  where camp ->> 'id' = p_campaign_id
  limit 1;

  select scan
  into workspace_review_payload
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'scanItems') = 'array'
      then workspace_state -> 'scanItems' else '[]'::jsonb end
  ) scan
  where scan ->> 'id' = p_review_item_id
    and scan ->> 'campaignId' = p_campaign_id
  limit 1;

  expected_source_row_fingerprint := public.voiceup_identity_key(
    'voiceup-source-row-v1',
    array[p_workspace_id, p_campaign_id, p_upload_fingerprint, p_source_reference]
  );
  expected_approval_key := public.voiceup_identity_key(
    'voiceup-approval-v1',
    array[p_workspace_id, p_campaign_id, p_review_item_id, expected_source_row_fingerprint]
  );

  if p_source_row_fingerprint <> expected_source_row_fingerprint
    or p_approval_key <> expected_approval_key then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'The approval identity is invalid. Refresh the review item and try again.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select * into existing_ledger
  from public.voiceup_scan_approval_ledger ledger
  where ledger.approval_key = p_approval_key;

  if found then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, existing_ledger.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'approval_already_completed',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_retried',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Repeated Field Collection approval returned the existing supporter without duplicate notifications.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'supporterId', existing_ledger.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'approval_already_completed'
        )
      )
    );
    update public.voiceup_workspaces set data = data, updated_at = v_server_now where id = p_workspace_id;
    return jsonb_build_object(
      'code', 'approval_already_completed', 'blocking', false,
      'message', 'This review item was already approved. The existing supporter was returned.',
      'reviewItemId', p_review_item_id,
      'supporterId', existing_ledger.supporter_id
    );
  end if;

  if workspace_review_payload is not null
    and coalesce(workspace_review_payload ->> 'status', 'Needs review') <> 'Needs review' then
    return jsonb_build_object(
      'code', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'already_approved' else 'validation_failed' end,
      'blocking', workspace_review_payload ->> 'status' <> 'Approved',
      'message', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'This review item is already approved.'
        else 'Only review items that still need review can be approved.' end,
      'reviewItemId', p_review_item_id,
      'supporterId', workspace_review_payload ->> 'supporterId'
    );
  end if;

  select * into duplicate_supporter
  from public.voiceup_scan_supporters supporter
  where supporter.workspace_id = p_workspace_id
    and supporter.campaign_id = p_campaign_id
    and supporter.source_row_fingerprint = p_source_row_fingerprint
  limit 1;

  if found and duplicate_supporter.review_item_id <> p_review_item_id then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, duplicate_supporter.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'same_source_row_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A duplicate source row was blocked during Field Collection approval.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'matchedSupporterId', duplicate_supporter.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'same_source_row_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'same_source_row_blocked', 'blocking', true,
      'message', 'This source row has already produced a supporter in this campaign.',
      'reviewItemId', p_review_item_id,
      'matchedSupporterId', duplicate_supporter.supporter_id
    );
  end if;

  insert into public.voiceup_scan_review_items (
    review_item_id, workspace_id, campaign_id, upload_fingerprint,
    source_row_fingerprint, status, raw_fields, consent, review_payload, version
  ) values (
    p_review_item_id, p_workspace_id, p_campaign_id, p_upload_fingerprint,
    p_source_row_fingerprint, 'needs_review', v_sanitized_fields,
    v_sanitized_consent_input, v_sanitized_review_payload,
    greatest(coalesce(p_expected_version, 1), 1)
  ) on conflict (review_item_id) do nothing;

  select * into review
  from public.voiceup_scan_review_items item
  where item.review_item_id = p_review_item_id
  for update;

  if not found or review.workspace_id <> p_workspace_id or review.campaign_id <> p_campaign_id then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The review item could not be found in this campaign.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status = 'approved' and review.supporter_id is not null then
    return jsonb_build_object(
      'code', 'already_approved', 'blocking', false,
      'message', 'This review item is already approved.',
      'reviewItemId', p_review_item_id,
      'supporterId', review.supporter_id
    );
  end if;

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
    source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
    p_source_row_fingerprint, 'approval_requested',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approval_requested',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Field Collection approval requested.',
      'createdAt', v_server_now,
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_requested'
      )
    )
  );

  if review.version <> coalesce(p_expected_version, 1) then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, 'stale_review_version',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_conflict',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A stale Field Collection approval was rejected.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'stale_review_version'
        )
      )
    );
    return jsonb_build_object(
      'code', 'stale_review_version', 'blocking', true,
      'message', 'This review item changed in another session. Refresh before approving.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status <> 'needs_review' then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'Only review items that still need review can be approved.',
      'reviewItemId', p_review_item_id
    );
  end if;

  v_normalized_name := public.voiceup_normalize_person_name(v_sanitized_fields ->> 'name');
  v_normalized_email := public.voiceup_normalize_universal_identifier('email', v_sanitized_fields ->> 'email');
  v_normalized_phone := public.voiceup_normalize_public_phone(v_sanitized_fields ->> 'phone');

  v_consent_config := coalesce(v_campaign -> 'fieldCollectionConsentConfig', '{}'::jsonb);
  v_require_explicit_consent := coalesce((v_consent_config ->> 'requireExplicitPaperConsent')::boolean, true);
  v_require_purpose := coalesce((v_consent_config ->> 'requireConsentPurpose')::boolean, true);
  v_require_collector := coalesce((v_consent_config ->> 'requireCollectorAttribution')::boolean, true);
  v_require_verified_collector := coalesce((v_consent_config ->> 'requireVerifiedCollector')::boolean, false);
  v_require_version_match := coalesce((v_consent_config ->> 'requireConsentVersionMatch')::boolean, false);
  v_allow_sms := coalesce((v_consent_config ->> 'allowSmsOptIn')::boolean, true);
  v_allow_whatsapp := coalesce((v_consent_config ->> 'allowWhatsappOptIn')::boolean, true);

  v_reported_collector_id := nullif(btrim(coalesce(v_sanitized_fields ->> 'collectorId', v_sanitized_review_payload ->> 'collectorId')), '');
  v_reported_collector_name := nullif(btrim(coalesce(v_sanitized_fields ->> 'collectorName', v_sanitized_review_payload ->> 'collectorName')), '');
  v_consent_purpose := nullif(btrim(coalesce(p_consent ->> 'consentPurpose', v_sanitized_fields ->> 'consentPurpose', v_sanitized_review_payload ->> 'consentPurpose')), '');
  v_evidence_path := nullif(btrim(coalesce(v_sanitized_review_payload ->> 'filePath', v_sanitized_fields ->> 'scanFilePath')), '');

  v_consent_text_snapshot := regexp_replace(
    btrim(coalesce(
      nullif(v_consent_config ->> 'paperConsentTextSnapshot', ''),
      nullif(v_campaign ->> 'consentText', ''),
      'Paper support consent recorded on signed field form.'
    )),
    '\s+', ' ', 'g'
  );
  v_consent_version := public.voiceup_create_consent_version(v_consent_text_snapshot);
  v_client_consent_version := nullif(btrim(p_consent ->> 'consentVersion'), '');

  -- Validate canonical location FIRST so collector jurisdiction validation uses trusted canonical node.
  v_jurisdiction_check := public.voiceup_validate_paper_canonical_jurisdiction(
    p_workspace_id,
    p_campaign_id,
    v_campaign,
    workspace_state,
    v_sanitized_fields,
    v_sanitized_review_payload,
    actor_id
  );
  v_trusted_location := v_jurisdiction_check -> 'trustedLocationReference';

  -- Resolve collector using eligible role + jurisdiction checks, conflict rejection,
  -- and explicit authenticated vs reviewer-attested distinction.
  v_collector_resolution := public.voiceup_resolve_verified_paper_collector(
    p_workspace_id,
    p_campaign_id,
    v_sanitized_fields,
    v_sanitized_review_payload,
    actor_id,
    v_trusted_location,
    v_campaign
  );
  v_collector_verified := coalesce((v_collector_resolution ->> 'verified')::boolean, false);
  v_collector_authenticated := coalesce((v_collector_resolution ->> 'authenticatedCollector')::boolean, false);

  if v_normalized_name is null or v_normalized_name = '' then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter the supporter name before approval.';
  elsif v_normalized_phone is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter a valid supporter phone number before approval.';
  elsif v_require_explicit_consent and coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper digitization consent is required before approval.';
  elsif v_require_purpose and v_consent_purpose is null then
    v_result_code := 'consent_missing';
    v_safe_message := 'Documented consent purpose is required before approval.';
  elsif v_require_version_match and v_client_consent_version is distinct from v_consent_version then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper consent version does not match the active campaign consent text.';
  elsif (coalesce((v_collector_resolution ->> 'claimed')::boolean, false) and not v_collector_verified) then
    v_result_code := 'validation_failed';
    v_safe_message := coalesce(v_collector_resolution ->> 'error', 'Collector verification failed.');
  elsif v_require_verified_collector and not v_collector_verified then
    v_result_code := 'validation_failed';
    v_safe_message := 'An eligible active campaign collector assignment covering this jurisdiction is required before approval.';
  elsif v_require_collector and not v_collector_verified and v_reported_collector_id is null and v_reported_collector_name is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Collector attribution (collector ID or collector name) is required before approval.';
  elsif (not v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false))
     or (not v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false)) then
    v_result_code := 'consent_missing';
    v_safe_message := 'Requested communication channel opt-in is disabled by this campaign policy.';
  elsif v_evidence_path is not null and not public.voiceup_is_safe_private_evidence_path(v_evidence_path, p_workspace_id, p_campaign_id) then
    v_result_code := 'validation_failed';
    v_safe_message := 'Private scan evidence path must belong to this workspace and campaign.';
  elsif coalesce((v_jurisdiction_check ->> 'valid')::boolean, false) is distinct from true then
    v_result_code := 'validation_failed';
    v_safe_message := coalesce(v_jurisdiction_check ->> 'message', 'Supporter canonical location falls outside the campaign jurisdiction.');
  end if;

  if v_result_code is not null then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, v_result_code,
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', case when v_result_code = 'consent_missing' then 'scan.consent_missing' else 'scan.validation_failed' end,
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', v_safe_message,
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', v_result_code
        )
      )
    );
    return jsonb_build_object(
      'code', v_result_code, 'blocking', true, 'message', v_safe_message,
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Untrusted client identity hints for duplicate/conflict protection ONLY.
  v_hint_account_values := array[
    lower(nullif(btrim(p_supporter_fields ->> 'accountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'accountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,dependentAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,dependentAccountId}'), ''))
  ];

  select count(distinct val)
  into v_hint_distinct_count
  from unnest(v_hint_account_values) val
  where val is not null;

  if v_hint_distinct_count > 1 then
    v_has_conflicting_identity := true;
  elsif v_hint_distinct_count = 1 then
    select val into v_hint_account_text
    from unnest(v_hint_account_values) val
    where val is not null
    limit 1;
    if v_hint_account_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_hint_account_id := v_hint_account_text::uuid;
    end if;
  end if;

  if left(v_normalized_phone, 1) = '+' then
    select account.account_id
    into v_phone_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
    limit 1;
  end if;

  if v_normalized_email is not null then
    select account.account_id
    into v_email_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'email'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and ident.normalized_value = v_normalized_email
    limit 1;
  end if;

  if v_phone_owner_account_id is not null
    and v_email_owner_account_id is not null
    and v_phone_owner_account_id <> v_email_owner_account_id then
    v_has_conflicting_identity := true;
  end if;

  v_trusted_account_id := coalesce(v_phone_owner_account_id, v_email_owner_account_id);
  if v_hint_account_id is not null
    and v_trusted_account_id is not null
    and v_hint_account_id <> v_trusted_account_id then
    v_has_conflicting_identity := true;
  end if;

  if v_has_conflicting_identity then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, null,
      p_approval_key, p_source_row_fingerprint, 'conflicting_identity_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Conflicting verified identities were blocked during Field Collection approval.',
        'createdAt', v_server_now,
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'conflicting_identity_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'conflicting_identity_blocked', 'blocking', true,
      'message', 'Conflicting verified identities cannot be merged or approved for this supporter.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Duplicate checks preserved verbatim (verified account hints, canonical mobile, verified email, dependent participations)
  if v_hint_account_id is not null and v_phone_owner_account_id is null and v_email_owner_account_id is null then
    select coalesce(
      (select link.supporter_id from public.voiceup_account_supporter_links link
       where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and link.account_id = v_hint_account_id limit 1),
      (select sa.supporter_id from public.voiceup_supporter_accounts sa
       join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
       where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.account_id = v_hint_account_id and account.status = 'active' limit 1),
      (select dp.canonical_supporter_id from public.voiceup_dependent_participations dp
       where dp.workspace_id = p_workspace_id and dp.campaign_id = p_campaign_id and dp.account_id = v_hint_account_id and dp.canonical_supporter_id is not null limit 1),
      (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
       where signer ->> 'campaignId' = p_campaign_id and (lower(nullif(btrim(signer ->> 'accountId'), '')) = v_hint_account_id::text or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_hint_account_id::text) limit 1)
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'verified_account_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'verified_account_duplicate_blocked', 'blocking', true, 'message', 'A supporter for this verified account already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
    v_duplicate_supporter_id := null;
  end if;

  if v_normalized_phone is not null then
    select * into duplicate_supporter
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = p_workspace_id
      and supporter.campaign_id = p_campaign_id
      and public.voiceup_normalize_public_phone(coalesce(nullif(btrim(supporter.raw_fields ->> 'phone'), ''), supporter.normalized_phone)) = v_normalized_phone
    limit 1;

    if found then
      v_duplicate_supporter_id := duplicate_supporter.supporter_id;
    else
      select coalesce(
        (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
         where signer ->> 'campaignId' = p_campaign_id and public.voiceup_signer_phone_key(signer) = v_normalized_phone limit 1),
        (select link.supporter_id from public.voiceup_account_supporter_links link join public.voiceup_accounts account on account.account_id = link.account_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
         where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'phone' and ident.active = true and ident.verified_at is not null and left(v_normalized_phone, 1) = '+' and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone limit 1),
        (select sa.supporter_id from public.voiceup_supporter_accounts sa join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
         where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'phone' and ident.active = true and ident.verified_at is not null and left(v_normalized_phone, 1) = '+' and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone limit 1)
      ) into v_duplicate_supporter_id;
    end if;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'exact_phone_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified phone duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'exact_phone_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'exact_phone_duplicate_blocked', 'blocking', true, 'message', 'A supporter with this verified phone already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
  end if;

  if v_normalized_email is not null then
    select coalesce(
      (select link.supporter_id from public.voiceup_account_supporter_links link join public.voiceup_accounts account on account.account_id = link.account_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
       where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'email' and ident.active = true and ident.verified_at is not null and ident.normalized_value = v_normalized_email limit 1),
      (select sa.supporter_id from public.voiceup_supporter_accounts sa join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
       where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'email' and ident.active = true and ident.verified_at is not null and ident.normalized_value = v_normalized_email limit 1),
      (select dp.canonical_supporter_id from public.voiceup_dependent_participations dp
       where dp.workspace_id = p_workspace_id and dp.campaign_id = p_campaign_id and v_email_owner_account_id is not null and dp.account_id = v_email_owner_account_id and dp.canonical_supporter_id is not null limit 1),
      (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
       where signer ->> 'campaignId' = p_campaign_id and public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_normalized_email
         and (coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
           or exists (select 1 from public.voiceup_accounts account join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
             where account.status = 'active' and ident.identifier_kind = 'email' and ident.active = true and ident.verified_at is not null and ident.normalized_value = v_normalized_email
               and (account.account_id::text = lower(nullif(btrim(signer ->> 'accountId'), '')) or account.account_id::text = lower(nullif(btrim(signer ->> 'dependentAccountId'), ''))))) limit 1)
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_email_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified email duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'verified_email_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'verified_email_duplicate_blocked', 'blocking', true, 'message', 'A supporter with this verified email already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
  end if;

  if v_trusted_account_id is not null then
    select coalesce(
      (select link.supporter_id from public.voiceup_account_supporter_links link
       where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and link.account_id = v_trusted_account_id limit 1),
      (select sa.supporter_id from public.voiceup_supporter_accounts sa
       join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
       where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.account_id = v_trusted_account_id and account.status = 'active' limit 1),
      (select dp.canonical_supporter_id from public.voiceup_dependent_participations dp
       where dp.workspace_id = p_workspace_id and dp.campaign_id = p_campaign_id and dp.account_id = v_trusted_account_id and dp.canonical_supporter_id is not null limit 1),
      (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
       where signer ->> 'campaignId' = p_campaign_id and (lower(nullif(btrim(signer ->> 'accountId'), '')) = v_trusted_account_id::text or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_trusted_account_id::text) limit 1)
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'verified_account_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'verified_account_duplicate_blocked', 'blocking', true, 'message', 'A supporter for this verified account already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
  end if;

  v_supporter_identity_key := case
    when v_normalized_phone is not null then public.voiceup_identity_key('voiceup-supporter-phone-v1', array[p_workspace_id, p_campaign_id, v_normalized_phone])
    when v_normalized_email is not null then public.voiceup_identity_key('voiceup-supporter-email-v1', array[p_workspace_id, p_campaign_id, v_normalized_email])
    else public.voiceup_identity_key('voiceup-supporter-source-name-v1', array[p_workspace_id, p_campaign_id, v_normalized_name, p_source_row_fingerprint])
  end;

  v_collector_status := coalesce(
    nullif(v_collector_resolution ->> 'verificationStatus', ''),
    'reported_unverified'
  );
  v_collector_attribution := jsonb_strip_nulls(jsonb_build_object(
    'verificationStatus', v_collector_status,
    'authenticatedCollector', v_collector_authenticated,
    'proofBasis', v_collector_resolution ->> 'proofBasis',
    'reportedCollectorId', v_reported_collector_id,
    'reportedCollectorName', v_reported_collector_name,
    'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
    'verifiedCollectorAssignmentId', case when v_collector_verified then v_collector_resolution ->> 'assignmentId' else null end,
    'verifiedCollectorCoordinatorId', case when v_collector_verified then v_collector_resolution ->> 'coordinatorId' else null end,
    'verifiedCollectorUserId', case when v_collector_verified then v_collector_resolution ->> 'authUserId' else null end,
    'verifiedSource', case when v_collector_verified then v_collector_resolution ->> 'source' else null end,
    'verifiedRole', case when v_collector_verified then v_collector_resolution ->> 'role' else null end,
    'verifiedAt', case when v_collector_verified then v_server_now::text else null end
  ));

  v_effective_no_ongoing := coalesce((p_consent ->> 'noOngoingCommunications')::boolean, false);
  v_effective_sms := (not v_effective_no_ongoing) and v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false);
  v_effective_whatsapp := (not v_effective_no_ongoing) and v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false);
  v_reported_capture_at := nullif(btrim(p_consent ->> 'consentCapturedAt'), '');
  v_consent_captured_by := coalesce(nullif(btrim(p_consent ->> 'consentCapturedBy'), ''), v_reported_collector_name, v_reported_collector_id, actor_id::text);

  v_prior_history := case when jsonb_typeof(review.consent -> 'consentHistory') = 'array' then review.consent -> 'consentHistory' else '[]'::jsonb end;
  v_history_entry := jsonb_strip_nulls(jsonb_build_object(
    'consentVersion', v_consent_version,
    'consentSource', 'paper_field_collection',
    'consentPurpose', v_consent_purpose,
    'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    'smsConsent', v_effective_sms,
    'whatsappConsent', v_effective_whatsapp,
    'noOngoingCommunications', v_effective_no_ongoing,
    'recordedAt', v_server_now::text,
    'serverRecordedAt', v_server_now::text,
    'reportedCaptureAt', v_reported_capture_at,
    'recordedBy', v_consent_captured_by,
    'verifiedActorUserId', actor_id::text,
    'collectorId', v_reported_collector_id,
    'collectorName', v_reported_collector_name,
    'collectorVerificationStatus', v_collector_status,
    'action', 'approved'
  ));

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into v_next_history
  from (
    select v_history_entry as item
    union all
    select elem as item
    from jsonb_array_elements(v_prior_history) with ordinality t(elem, ord)
    where ord <= 49
  ) hist;

  v_supporter_id := gen_random_uuid()::text;
  v_structured_consent := jsonb_strip_nulls(v_sanitized_consent_input || jsonb_build_object(
    'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    'smsConsent', v_effective_sms,
    'whatsappConsent', v_effective_whatsapp,
    'noOngoingCommunications', v_effective_no_ongoing,
    'consentPurpose', v_consent_purpose,
    'reportedCaptureAt', v_reported_capture_at,
    'consentCapturedAt', v_reported_capture_at,
    'serverRecordedAt', v_server_now::text,
    'consentAcceptedAt', v_server_now::text,
    'consentCapturedBy', v_consent_captured_by,
    'consentVersion', v_consent_version,
    'consentTextSnapshot', v_consent_text_snapshot,
    'consentSource', 'paper_field_collection',
    'verifiedReviewerUserId', actor_id::text,
    'reviewedAt', v_server_now::text,
    'collectorId', v_reported_collector_id,
    'collectorName', v_reported_collector_name,
    'collectorVerificationStatus', v_collector_status,
    'collectorAttribution', v_collector_attribution,
    'consentHistory', v_next_history
  ));

  v_supporter_payload := (v_sanitized_fields - 'collectorAccountId' - 'collectorAssignmentId' - 'collectorCoordinatorId')
    || jsonb_strip_nulls(jsonb_build_object(
      'id', v_supporter_id,
      'campaignId', p_campaign_id,
      'source', 'scan',
      'status', 'pending',
      'signedAt', v_server_now,
      'sourceScanItemId', p_review_item_id,
      'sourceRowFingerprint', p_source_row_fingerprint,
      'approvalKey', p_approval_key,
      'canonicalPhone', v_normalized_phone,
      'locationReference', v_trusted_location,
      'otpVerified', false,
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false,
      'existingAccountRecognized', v_trusted_account_id is not null,
      'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
      'smsConsent', v_effective_sms,
      'whatsappConsent', v_effective_whatsapp,
      'noOngoingCommunications', v_effective_no_ongoing,
      'consentPurpose', v_consent_purpose,
      'reportedCaptureAt', v_reported_capture_at,
      'consentCapturedAt', v_reported_capture_at,
      'serverRecordedAt', v_server_now::text,
      'consentCapturedBy', v_consent_captured_by,
      'consentAccepted', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
      'consentTextSnapshot', v_consent_text_snapshot,
      'consentVersion', v_consent_version,
      'consentAcceptedAt', v_server_now::text,
      'consentSource', 'paper_field_collection',
      'consentCampaignId', p_campaign_id,
      'consentWorkspaceId', p_workspace_id,
      'collectorId', v_reported_collector_id,
      'collectorName', v_reported_collector_name,
      'collectorVerificationStatus', v_collector_status,
      'collectorAttribution', v_collector_attribution,
      'verifiedCollectorAccountId', case when v_collector_authenticated then v_collector_resolution ->> 'accountId' else null end,
      'verifiedCollectorUserId', case when v_collector_authenticated then v_collector_resolution ->> 'authUserId' else null end,
      'verifiedReviewerUserId', actor_id::text,
      'reviewedByUserId', actor_id::text,
      'reviewedAt', v_server_now::text,
      'scanFilePath', v_evidence_path,
      'consentEvidence', jsonb_strip_nulls(jsonb_build_object(
        'accepted', true,
        'textSnapshot', v_consent_text_snapshot,
        'version', v_consent_version,
        'acceptedAt', v_server_now::text,
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'source', 'paper_field_collection',
        'campaignId', p_campaign_id,
        'workspaceId', p_workspace_id,
        'collectorId', v_reported_collector_id,
        'collectorName', v_reported_collector_name,
        'collectorVerificationStatus', v_collector_status,
        'verifiedCollectorAccountId', case when v_collector_authenticated then v_collector_resolution ->> 'accountId' else null end,
        'reviewedByUserId', actor_id::text
      )),
      'consents', jsonb_build_object(
        'campaignSupport', jsonb_build_object(
          'granted', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
          'recordedAt', v_server_now::text,
          'version', v_consent_version,
          'captureSource', 'paper_field_collection',
          'campaignId', p_campaign_id,
          'supporterId', v_supporter_id
        ),
        'campaignCommunication', jsonb_build_object(
          'granted', (v_effective_sms or v_effective_whatsapp) and not v_effective_no_ongoing,
          'recordedAt', v_server_now::text,
          'version', v_consent_version,
          'captureSource', 'paper_field_collection',
          'campaignId', p_campaign_id,
          'supporterId', v_supporter_id
        )
      ),
      'consentHistory', v_next_history
    ));

  -- 1. Commit authoritative supporter row first
  insert into public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint,
    supporter_identity_key, normalized_name, normalized_email, normalized_phone,
    raw_fields, supporter_payload
  ) values (
    v_supporter_id, p_workspace_id, p_campaign_id, p_review_item_id, p_source_row_fingerprint,
    v_supporter_identity_key, v_normalized_name, v_normalized_email, v_normalized_phone,
    v_sanitized_fields, v_supporter_payload
  );

  -- 2. Mark review item approved
  update public.voiceup_scan_review_items
  set status = 'approved',
      raw_fields = v_sanitized_fields,
      normalized_name = v_normalized_name,
      normalized_email = v_normalized_email,
      normalized_phone = v_normalized_phone,
      consent = v_structured_consent,
      review_payload = v_sanitized_review_payload || jsonb_strip_nulls(jsonb_build_object(
        'consentVersion', v_consent_version,
        'consentTextSnapshot', v_consent_text_snapshot,
        'consentSource', 'paper_field_collection',
        'consentHistory', v_next_history,
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'collectorVerificationStatus', v_collector_status,
        'collectorAttribution', v_collector_attribution,
        'verifiedReviewerUserId', actor_id::text,
        'reviewedByUserId', actor_id::text,
        'reviewedAt', v_server_now::text
      )),
      supporter_id = v_supporter_id,
      approval_key = p_approval_key,
      version = version + 1,
      updated_at = v_server_now
  where review_item_id = p_review_item_id;

  -- 3. Insert idempotent approval ledger
  insert into public.voiceup_scan_approval_ledger (
    approval_key, review_item_id, workspace_id, campaign_id, source_row_fingerprint,
    supporter_id, actor_user_id, duplicate_decision, result_status
  ) values (
    p_approval_key, p_review_item_id, p_workspace_id, p_campaign_id, p_source_row_fingerprint,
    v_supporter_id, actor_id, 'no_duplicate', 'approval_completed'
  );

  -- 4. Insert approval audit
  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_supporter_id,
    p_approval_key, p_source_row_fingerprint, 'approval_completed',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approved',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Approved a Field Collection review item with structured consent and verified attribution.',
      'createdAt', v_server_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'supporterId', v_supporter_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_completed',
        'consentVersion', v_consent_version,
        'consentSource', 'paper_field_collection',
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'collectorId', v_reported_collector_id,
        'collectorName', v_reported_collector_name,
        'collectorVerificationStatus', v_collector_status,
        'verifiedCollectorAccountId', case when v_collector_authenticated then v_collector_resolution ->> 'accountId' else null end,
        'verifiedReviewerUserId', actor_id::text
      ))
    )
  );

  -- 5. ONLY after committed supporter persistence & ledger commit, trigger supporter activation grant
  --    and policy/consent-governed durable outbox communications.
  v_comm_result := public.voiceup_enqueue_field_collection_communications(
    p_workspace_id,
    p_campaign_id,
    v_supporter_id,
    p_review_item_id,
    p_approval_key,
    v_campaign,
    v_supporter_payload,
    v_structured_consent,
    actor_id,
    coalesce(nullif(btrim(p_review_payload ->> 'publicOrigin'), ''), 'https://voiceup.live')
  );

  update public.voiceup_workspaces
  set data = data, updated_at = v_server_now
  where id = p_workspace_id;

  return jsonb_strip_nulls(jsonb_build_object(
    'code', 'approval_completed', 'blocking', false,
    'message', 'The review item was approved and exactly one supporter was created.',
    'reviewItemId', p_review_item_id,
    'supporterId', v_supporter_id,
    'collectorVerificationStatus', v_collector_status,
    'activationGrantId', v_comm_result ->> 'activationGrantId',
    'activationToken', v_comm_result ->> 'activationToken',
    'existingAccountRecognized', coalesce((v_comm_result ->> 'existingAccountRecognized')::boolean, false),
    'alreadyLinked', coalesce((v_comm_result ->> 'alreadyLinked')::boolean, false),
    'requiresReSigning', false,
    'queuedNotifications', coalesce((v_comm_result ->> 'queuedCount')::integer, 0),
    'blockedNotifications', coalesce((v_comm_result ->> 'blockedCount')::integer, 0)
  ));
end;
$$;

-- Authorized campaign reviewer listing of durable outbox & activation readiness (masked only, zero raw PII tokens).
CREATE OR REPLACE FUNCTION public.voiceup_list_field_collection_communications(
  p_workspace_id text,
  p_campaign_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor_id uuid := auth.uid();
  v_items jsonb;
BEGIN
  IF actor_id IS NULL OR NOT public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection communications access.';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', o.id::text,
    'workspaceId', o.workspace_id,
    'campaignId', o.campaign_id,
    'supporterId', o.supporter_id,
    'reviewItemId', o.review_item_id,
    'channel', o.channel,
    'templateKey', o.template_key,
    'locale', o.locale,
    'destinationMasked', o.destination_masked,
    'status', o.status,
    'attemptCount', o.attempt_count,
    'maxAttempts', o.max_attempts,
    'providerReady', o.provider_ready,
    'existingAccountRecognized', o.existing_account_recognized,
    'consentVersion', o.consent_version,
    'renderedSubject', o.rendered_subject,
    'renderedPreview', o.rendered_preview,
    'lastErrorCode', o.last_error_code,
    'lastErrorMessage', o.last_error_message,
    'providerMessageId', o.provider_message_id,
    'createdAt', o.created_at,
    'updatedAt', o.updated_at,
    'sentAt', o.sent_at
  )) ORDER BY o.created_at DESC), '[]'::jsonb)
  INTO v_items
  FROM public.voiceup_field_collection_communication_outbox o
  WHERE o.workspace_id = p_workspace_id
    AND o.campaign_id = p_campaign_id;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_list_field_collection_communications(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_list_field_collection_communications(text, text) TO authenticated;

-- Reviewer retry for failed / provider-disabled outbox records: re-validates policy, consent & provider readiness.
CREATE OR REPLACE FUNCTION public.voiceup_retry_field_collection_notification(
  p_workspace_id text,
  p_campaign_id text,
  p_outbox_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor_id uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.voiceup_field_collection_communication_outbox%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_workspace_state jsonb;
  v_campaign jsonb;
  v_comm_cfg jsonb;
  v_provider_ready boolean := false;
  v_channel_enabled boolean := false;
  v_has_consent boolean := false;
  v_next_status text;
  v_err_code text;
  v_err_msg text;
BEGIN
  IF actor_id IS NULL OR NOT public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection retry.';
  END IF;

  SELECT * INTO v_row
  FROM public.voiceup_field_collection_communication_outbox o
  WHERE o.id = p_outbox_id
    AND o.workspace_id = p_workspace_id
    AND o.campaign_id = p_campaign_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('retried', false, 'code', 'not_found', 'message', 'Notification outbox record not found.');
  END IF;

  IF v_row.status NOT IN ('failed', 'blocked_provider_disabled') THEN
    RETURN jsonb_build_object('retried', false, 'code', 'not_retryable', 'status', v_row.status, 'message', 'Only failed or provider-disabled notifications can be retried.');
  END IF;

  IF v_row.attempt_count >= v_row.max_attempts THEN
    RETURN jsonb_build_object('retried', false, 'code', 'max_attempts_reached', 'status', v_row.status, 'message', 'Maximum retry attempts reached.');
  END IF;

  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = v_row.supporter_id
    AND s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('retried', false, 'code', 'supporter_missing', 'message', 'Supporter record was not found.');
  END IF;

  SELECT data INTO v_workspace_state FROM public.voiceup_workspaces WHERE id = p_workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_workspace_state -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = p_campaign_id
  LIMIT 1;

  v_comm_cfg := coalesce(v_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  v_channel_enabled := CASE v_row.channel
    WHEN 'sms' THEN coalesce((v_comm_cfg ->> 'smsEnabled')::boolean, false)
    WHEN 'whatsapp' THEN coalesce((v_comm_cfg ->> 'whatsappEnabled')::boolean, false)
    WHEN 'email' THEN coalesce((v_comm_cfg ->> 'emailEnabled')::boolean, false)
    ELSE false
  END;
  v_provider_ready := coalesce((v_comm_cfg #>> array['providerReadiness', v_row.channel])::boolean, false);

  v_has_consent := coalesce((v_supporter.supporter_payload ->> 'paperConsentRecorded')::boolean, false)
    AND NOT coalesce((v_supporter.supporter_payload ->> 'noOngoingCommunications')::boolean, false)
    AND CASE v_row.channel
      WHEN 'sms' THEN coalesce((v_supporter.supporter_payload ->> 'smsConsent')::boolean, false)
      WHEN 'whatsapp' THEN coalesce((v_supporter.supporter_payload ->> 'whatsappConsent')::boolean, false)
      WHEN 'email' THEN true
      ELSE false
    END;

  IF NOT v_has_consent THEN
    v_next_status := 'blocked_no_consent';
    v_err_code := 'consent_not_granted';
    v_err_msg := 'Consent is no longer active for this channel.';
  ELSIF NOT v_channel_enabled OR NOT v_provider_ready THEN
    v_next_status := 'blocked_provider_disabled';
    v_err_code := 'provider_disabled';
    v_err_msg := 'Channel provider remains disabled by configuration.';
  ELSE
    v_next_status := 'queued';
    v_err_code := NULL;
    v_err_msg := NULL;
  END IF;

  UPDATE public.voiceup_field_collection_communication_outbox
  SET status = v_next_status,
      provider_ready = v_provider_ready,
      attempt_count = attempt_count + 1,
      last_error_code = v_err_code,
      last_error_message = v_err_msg,
      next_attempt_at = CASE WHEN v_next_status = 'queued' THEN v_now ELSE NULL END,
      updated_at = v_now
  WHERE id = v_row.id;

  INSERT INTO public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) VALUES (
    actor_id, p_workspace_id, p_campaign_id, v_row.review_item_id, v_row.supporter_id,
    v_row.approval_key, v_supporter.source_row_fingerprint,
    CASE WHEN v_next_status = 'queued' THEN 'notification_retried' ELSE 'notification_blocked' END,
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.notification_retried',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Reviewed and retried Field Collection notification outbox item.',
      'createdAt', v_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'outboxId', v_row.id::text,
        'channel', v_row.channel,
        'status', v_next_status,
        'attemptCount', v_row.attempt_count + 1
      ))
    )
  );

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'retried', v_next_status = 'queued',
    'status', v_next_status,
    'attemptCount', v_row.attempt_count + 1,
    'message', coalesce(v_err_msg, 'Notification queued for delivery.')
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_retry_field_collection_notification(text, text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_retry_field_collection_notification(text, text, uuid) TO authenticated;

-- Service-role delivery outcome callback for worker / webhook reconciliation.
CREATE OR REPLACE FUNCTION public.voiceup_record_field_collection_delivery_outcome(
  p_outbox_id uuid,
  p_status text,
  p_provider_message_id text DEFAULT NULL,
  p_error_code text DEFAULT NULL,
  p_error_message text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_row public.voiceup_field_collection_communication_outbox%rowtype;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;

  IF p_status NOT IN ('sending', 'sent', 'delivered', 'failed', 'suppressed', 'cancelled') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid delivery status.';
  END IF;

  SELECT * INTO v_row
  FROM public.voiceup_field_collection_communication_outbox o
  WHERE o.id = p_outbox_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'code', 'not_found');
  END IF;

  UPDATE public.voiceup_field_collection_communication_outbox
  SET status = p_status,
      provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
      last_error_code = CASE WHEN p_status = 'failed' THEN nullif(btrim(p_error_code), '') ELSE NULL END,
      last_error_message = CASE WHEN p_status = 'failed' THEN nullif(btrim(p_error_message), '') ELSE NULL END,
      attempt_count = CASE WHEN p_status = 'failed' THEN least(attempt_count + 1, max_attempts) ELSE attempt_count END,
      sent_at = CASE WHEN p_status IN ('sent', 'delivered') THEN coalesce(sent_at, v_now) ELSE sent_at END,
      updated_at = v_now
  WHERE id = p_outbox_id;

  INSERT INTO public.voiceup_field_collection_audit (
    workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, result_code, audit_payload
  ) VALUES (
    v_row.workspace_id, v_row.campaign_id, v_row.review_item_id, v_row.supporter_id,
    v_row.approval_key, 'notification_' || p_status,
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.notification_' || p_status,
      'actor', 'service_role',
      'campaignId', v_row.campaign_id,
      'description', 'Recorded Field Collection notification delivery outcome.',
      'createdAt', v_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'outboxId', v_row.id::text,
        'channel', v_row.channel,
        'status', p_status,
        'providerMessageId', p_provider_message_id,
        'errorCode', p_error_code
      ))
    )
  );

  RETURN jsonb_build_object('updated', true, 'status', p_status);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_record_field_collection_delivery_outcome(uuid, text, text, text, text) FROM public, anon, authenticated;

-- Privacy-preserving resolution of an opaque paper supporter activation link (?confirm=vupac_...).
-- Never leaks phone/email/address and explicitly reports requiresReSigning=false.
CREATE OR REPLACE FUNCTION public.voiceup_resolve_paper_supporter_activation(
  p_activation_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_hash text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_ws jsonb;
  v_campaign jsonb;
BEGIN
  IF coalesce(p_activation_token, '') !~ '^vupac_[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('valid', false, 'code', 'activation_token_invalid');
  END IF;

  v_hash := encode(digest(p_activation_token, 'sha256'), 'hex');
  SELECT * INTO v_grant
  FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.token_hash = v_hash
  LIMIT 1;

  IF NOT FOUND OR v_grant.status = 'revoked' OR v_grant.expires_at <= v_now THEN
    RETURN jsonb_build_object('valid', false, 'code', 'activation_token_expired_or_invalid');
  END IF;

  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = v_grant.supporter_id
    AND s.workspace_id = v_grant.workspace_id
    AND s.campaign_id = v_grant.campaign_id
  LIMIT 1;

  SELECT data INTO v_ws FROM public.voiceup_workspaces WHERE id = v_grant.workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = v_grant.campaign_id
  LIMIT 1;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'valid', true,
    'status', v_grant.status,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'campaignSlug', v_campaign ->> 'slug',
    'campaignTitle', v_campaign ->> 'title',
    'supporterId', v_grant.supporter_id,
    'supporterDisplayName', coalesce(nullif(btrim(v_supporter.supporter_payload ->> 'name'), ''), 'Supporter'),
    'paperApproved', true,
    'requiresReSigning', false,
    'existingAccountRecognized', v_grant.recognized_account_id IS NOT NULL,
    'alreadyLinked', v_grant.already_linked OR v_grant.status = 'claimed',
    'approvedAt', v_supporter.created_at
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_resolve_paper_supporter_activation(text) FROM public;
GRANT EXECUTE ON FUNCTION public.voiceup_resolve_paper_supporter_activation(text) TO anon, authenticated;

-- Authenticated activation/linking of a committed paper supporter WITHOUT re-signing and WITHOUT merging
-- distinct CP1 accounts or transferring supporter ownership. Revalidates live CP1 ownership at claim time
-- and verifies the persisted voiceup_account_supporter_links mapping before marking any grant claimed.
CREATE OR REPLACE FUNCTION public.voiceup_claim_paper_supporter_activation(
  p_activation_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_hash text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_caller_account_id uuid;
  v_caller_verified_email boolean := false;
  v_caller_verified_phone boolean := false;
  v_supporter_email text;
  v_supporter_phone text;
  v_live_recognition jsonb;
  v_live_account_id uuid;
  v_existing_link_owner uuid;
  v_existing_sa_owner uuid;
  v_ws_data jsonb;
  v_campaign_slug text;
  v_verified_link_id uuid;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:authentication_required';
  END IF;

  IF coalesce(p_activation_token, '') !~ '^vupac_[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:activation_token_invalid';
  END IF;

  v_hash := encode(digest(p_activation_token, 'sha256'), 'hex');
  SELECT * INTO v_grant
  FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND OR v_grant.status IN ('revoked', 'expired') OR v_grant.expires_at <= v_now THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:activation_token_invalid';
  END IF;

  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = v_grant.supporter_id
    AND s.workspace_id = v_grant.workspace_id
    AND s.campaign_id = v_grant.campaign_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:supporter_not_found';
  END IF;

  IF v_grant.status = 'claimed' THEN
    IF v_grant.claimed_by_user_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
    END IF;
    SELECT link.link_id INTO v_verified_link_id
    FROM public.voiceup_account_supporter_links link
    JOIN public.voiceup_accounts acc ON acc.account_id = link.account_id
    WHERE link.workspace_id = v_grant.workspace_id
      AND link.campaign_id = v_grant.campaign_id
      AND link.supporter_id = v_grant.supporter_id
      AND acc.auth_user_id = v_actor_id
      AND acc.status = 'active'
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
    END IF;
    RETURN jsonb_build_object(
      'claimed', true,
      'alreadyLinked', true,
      'requiresReSigning', false,
      'verifiedLinkId', v_verified_link_id::text,
      'campaignId', v_grant.campaign_id,
      'supporterId', v_grant.supporter_id
    );
  END IF;

  SELECT acc.account_id
  INTO v_caller_account_id
  FROM public.voiceup_accounts acc
  WHERE acc.auth_user_id = v_actor_id
    AND acc.status = 'active'
  LIMIT 1;

  -- Revalidate live CP1 ownership & identifiers at claim time (never trust stale recognition snapshots alone).
  v_supporter_email := public.voiceup_normalize_universal_identifier('email', v_supporter.normalized_email);
  v_supporter_phone := public.voiceup_normalize_public_phone(coalesce(v_supporter.normalized_phone, v_supporter.raw_fields ->> 'phone'));

  v_live_recognition := public.voiceup_recognize_existing_supporter_account(
    v_grant.workspace_id,
    v_grant.campaign_id,
    v_supporter_phone,
    v_supporter_email
  );
  IF coalesce((v_live_recognition ->> 'conflict')::boolean, false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;
  IF (v_live_recognition ->> 'accountId') ~* '^[0-9a-f-]{36}$' THEN
    v_live_account_id := (v_live_recognition ->> 'accountId')::uuid;
  END IF;

  IF v_grant.recognized_account_id IS NOT NULL AND v_caller_account_id IS DISTINCT FROM v_grant.recognized_account_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;
  IF v_live_account_id IS NOT NULL AND v_caller_account_id IS DISTINCT FROM v_live_account_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;
  IF v_grant.recognized_auth_user_id IS NOT NULL AND v_actor_id IS DISTINCT FROM v_grant.recognized_auth_user_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;

  -- Check existing supporter links BEFORE modifying any table; never transfer ownership.
  SELECT link.account_id INTO v_existing_link_owner
  FROM public.voiceup_account_supporter_links link
  WHERE link.workspace_id = v_grant.workspace_id
    AND link.campaign_id = v_grant.campaign_id
    AND link.supporter_id = v_grant.supporter_id
  LIMIT 1;
  IF FOUND AND (v_caller_account_id IS NULL OR v_existing_link_owner IS DISTINCT FROM v_caller_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
  END IF;

  SELECT sa.auth_user_id INTO v_existing_sa_owner
  FROM public.voiceup_supporter_accounts sa
  WHERE sa.workspace_id = v_grant.workspace_id
    AND sa.campaign_id = v_grant.campaign_id
    AND sa.supporter_id = v_grant.supporter_id
  LIMIT 1;
  IF FOUND AND v_existing_sa_owner IS DISTINCT FROM v_actor_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
  END IF;

  -- Require caller to hold a verified canonical personal email (excluding internal/.invalid/dependent aliases) or verified phone matching the committed paper supporter
  IF v_supporter_email IS NOT NULL
     AND v_caller_account_id IS NOT NULL
     AND v_supporter_email !~ '\.invalid$'
     AND v_supporter_email !~ '@([a-z0-9-]+\.)*voiceup\.internal$' THEN
    SELECT (
      EXISTS(
        SELECT 1 FROM auth.users u
        JOIN public.voiceup_accounts acc ON acc.auth_user_id = u.id
        WHERE u.id = v_actor_id AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
          AND acc.account_id = v_caller_account_id AND acc.referrer_account_id IS NULL
          AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_dependent_principal')::boolean, false)
          AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_internal_principal')::boolean, false)
          AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_admin_provisioned_unverified')::boolean, false)
          AND lower(btrim(coalesce(u.email, ''))) = v_supporter_email
          AND lower(btrim(coalesce(u.email, ''))) !~ '\.invalid$'
      ) AND EXISTS(
        SELECT 1 FROM public.voiceup_account_identifiers ident
        WHERE ident.account_id = v_caller_account_id AND ident.identifier_kind = 'email'
          AND ident.active = true AND ident.verified_at IS NOT NULL AND ident.normalized_value = v_supporter_email
      )
    ) INTO v_caller_verified_email;
  END IF;

  IF v_supporter_phone IS NOT NULL AND left(v_supporter_phone, 1) = '+' AND v_caller_account_id IS NOT NULL THEN
    SELECT EXISTS(
      SELECT 1 FROM public.voiceup_account_identifiers ident
      WHERE ident.account_id = v_caller_account_id AND ident.identifier_kind = 'phone'
        AND ident.active = true AND ident.verified_at IS NOT NULL
        AND public.voiceup_normalize_public_phone(ident.normalized_value) = v_supporter_phone
    ) INTO v_caller_verified_phone;
  END IF;

  IF NOT (v_caller_verified_email OR v_caller_verified_phone) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:verified_identifier_match_required';
  END IF;

  -- Ensure verified caller has a CP1 voiceup_accounts record before linking
  IF v_caller_account_id IS NULL THEN
    INSERT INTO public.voiceup_accounts (auth_user_id, status)
    VALUES (v_actor_id, 'active')
    ON CONFLICT (auth_user_id) DO NOTHING;

    SELECT acc.account_id INTO v_caller_account_id
    FROM public.voiceup_accounts acc
    WHERE acc.auth_user_id = v_actor_id
      AND acc.status = 'active'
    LIMIT 1;
  END IF;

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:active_cp1_account_required';
  END IF;

  SELECT ws.data INTO v_ws_data FROM public.voiceup_workspaces ws WHERE ws.id = v_grant.workspace_id LIMIT 1;
  SELECT coalesce(nullif(btrim(camp ->> 'slug'), ''), v_grant.campaign_id)
  INTO v_campaign_slug
  FROM jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = v_grant.campaign_id
  LIMIT 1;
  v_campaign_slug := coalesce(v_campaign_slug, v_grant.campaign_id);

  -- Record authoritative CP1 supporter link (never overwriting another owner)
  IF v_existing_link_owner IS NULL THEN
    INSERT INTO public.voiceup_account_supporter_links (
      account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id
    ) VALUES (
      v_caller_account_id, v_grant.workspace_id, v_grant.campaign_id, v_grant.supporter_id, v_campaign_slug, v_actor_id
    );
  END IF;

  -- Verify the actual persisted ownership relationship belongs to caller before claiming grant
  SELECT link.link_id INTO v_verified_link_id
  FROM public.voiceup_account_supporter_links link
  JOIN public.voiceup_accounts acc ON acc.account_id = link.account_id
  WHERE link.workspace_id = v_grant.workspace_id
    AND link.campaign_id = v_grant.campaign_id
    AND link.supporter_id = v_grant.supporter_id
    AND link.account_id = v_caller_account_id
    AND acc.auth_user_id = v_actor_id
    AND acc.status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
  END IF;

  UPDATE public.voiceup_paper_supporter_activation_grants
  SET status = 'claimed',
      claimed_at = v_now,
      claimed_by_user_id = v_actor_id
  WHERE id = v_grant.id;

  UPDATE public.voiceup_scan_supporters
  SET supporter_payload = supporter_payload || jsonb_build_object(
    'confirmationStatus', 'confirmed',
    'status', CASE WHEN supporter_payload ->> 'status' = 'pending' THEN 'verified' ELSE supporter_payload ->> 'status' END,
    'activatedAt', v_now::text,
    'requiresReSigning', false
  )
  WHERE supporter_id = v_grant.supporter_id;

  INSERT INTO public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) VALUES (
    v_actor_id, v_grant.workspace_id, v_grant.campaign_id, v_supporter.review_item_id, v_grant.supporter_id,
    v_grant.approval_key, v_supporter.source_row_fingerprint, 'supporter_activation_claimed',
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.supporter_activation_claimed',
      'actor', v_actor_id::text,
      'campaignId', v_grant.campaign_id,
      'description', 'Paper supporter activated campaign account access without re-signing.',
      'createdAt', v_now,
      'metadata', jsonb_build_object(
        'supporterId', v_grant.supporter_id,
        'verifiedLinkId', v_verified_link_id::text,
        'requiresReSigning', false,
        'existingAccountRecognized', v_grant.recognized_account_id IS NOT NULL OR v_live_account_id IS NOT NULL
      )
    )
  );

  RETURN jsonb_build_object(
    'claimed', true,
    'alreadyLinked', v_grant.already_linked,
    'requiresReSigning', false,
    'verifiedLinkId', v_verified_link_id::text,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'supporterId', v_grant.supporter_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_claim_paper_supporter_activation(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_claim_paper_supporter_activation(text) TO authenticated;

-- FC12: Server-authoritative Field Collection role-scoped dashboard & audit access.
-- Resolves caller authority ONLY from verified auth.uid(), CP1/CP2/Organise/Coordinator contracts,
-- and filters review queues, supporter metrics, outbox totals, and audit rows by exact role & jurisdiction.
CREATE OR REPLACE FUNCTION public.voiceup_get_field_collection_dashboard(
  p_workspace_id text,
  p_campaign_id text
)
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
  v_authorized_role text;
  v_ws_data jsonb;
  v_campaign jsonb;
  v_scans jsonb;
  v_supporters jsonb;
  v_outbox jsonb;
  v_audit jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection dashboard access.';
  END IF;

  SELECT acc.account_id INTO v_account_id
  FROM public.voiceup_accounts acc
  WHERE acc.auth_user_id = v_actor_id
    AND acc.status = 'active'
  LIMIT 1;

  v_cp2_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);

  SELECT wrm.cp2_jurisdiction INTO v_wrm_jurisdiction
  FROM public.workspace_resource_members wrm
  WHERE wrm.workspace_id = p_workspace_id
    AND wrm.application_key = 'voiceup'
    AND wrm.resource_type = 'campaign'
    AND wrm.resource_id = p_campaign_id
    AND wrm.user_id = v_actor_id
    AND wrm.active = true
    AND wrm.revoked_at IS NULL
    AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
  LIMIT 1;

  IF v_account_id IS NOT NULL THEN
    SELECT assign.role_id, assign.jurisdiction_path
    INTO v_organise_role, v_organise_path
    FROM public.voiceup_role_assignments assign
    WHERE assign.workspace_id = p_workspace_id
      AND assign.tenant_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.account_id = v_account_id
      AND assign.status = 'active'
    ORDER BY CASE WHEN assign.role_id = 'coordinator' THEN 1 ELSE 2 END
    LIMIT 1;
  END IF;

  SELECT coord.id, coord.role, coord.geography_id
  INTO v_coord_id, v_coord_role, v_coord_geo_id
  FROM public.voiceup_coordinators coord
  JOIN public.voiceup_coordinator_campaigns cc
    ON cc.coordinator_id = coord.id
   AND cc.workspace_id = coord.workspace_id
  WHERE coord.workspace_id = p_workspace_id
    AND cc.campaign_id = p_campaign_id
    AND cc.active = true
    AND coord.auth_user_id = v_actor_id
    AND coord.status = 'active'
    AND coord.deleted_at IS NULL
  LIMIT 1;

  IF v_cp2_role IN ('platform_owner', 'workspace_admin', 'campaign_admin') AND v_wrm_jurisdiction IS NULL THEN
    v_authorized_role := 'campaign_admin';
  ELSIF v_wrm_jurisdiction IS NOT NULL
     OR lower(coalesce(v_organise_role, '')) IN ('coordinator', 'national_coordinator', 'state_coordinator', 'district_coordinator', 'block_coordinator', 'panchayat_coordinator', 'ward_coordinator', 'campaign_admin', 'workspace_admin')
     OR lower(coalesce(v_coord_role, '')) IN ('national_coordinator', 'state_coordinator', 'district_coordinator', 'block_coordinator', 'panchayat_coordinator', 'ward_coordinator') THEN
    v_authorized_role := 'coordinator';
  ELSIF lower(coalesce(v_organise_role, '')) IN ('volunteer', 'field_officer') THEN
    v_authorized_role := 'volunteer';
  ELSIF v_coord_role = 'field_coordinator' OR v_account_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.voiceup_scan_review_items item
    WHERE item.workspace_id = p_workspace_id
      AND item.campaign_id = p_campaign_id
      AND (
        item.review_payload ->> 'capturedByUserId' = v_actor_id::text
        OR item.review_payload ->> 'collectorAccountId' = v_account_id::text
        OR item.raw_fields ->> 'collectorAccountId' = v_account_id::text
      )
  ) THEN
    v_authorized_role := 'collector';
  ELSE
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection dashboard access.';
  END IF;

  SELECT data INTO v_ws_data FROM public.voiceup_workspaces WHERE id = p_workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = p_campaign_id
  LIMIT 1;

  -- Strictly scope review items & metrics by authorized role & assigned jurisdiction/identity
  WITH scoped_items AS (
    SELECT item.*
    FROM public.voiceup_scan_review_items item
    WHERE item.workspace_id = p_workspace_id
      AND item.campaign_id = p_campaign_id
      AND (
        v_authorized_role = 'campaign_admin'
        OR (
          v_authorized_role = 'coordinator' AND (
            (v_wrm_jurisdiction IS NOT NULL AND item.raw_fields -> 'locationReference' IS NOT NULL
              AND public.voiceup_cp2_jurisdiction_covers(v_wrm_jurisdiction, item.raw_fields -> 'locationReference'))
            OR (v_organise_path IS NOT NULL
              AND public.voiceup_organise_jurisdiction_covers_paper(v_organise_path, item.raw_fields -> 'locationReference', item.raw_fields, v_campaign))
            OR (v_coord_id IS NOT NULL
              AND public.voiceup_coordinator_geography_covers_paper(v_coord_geo_id, p_workspace_id, item.raw_fields -> 'locationReference', item.raw_fields, v_campaign))
          )
        )
        OR (
          v_authorized_role = 'volunteer'
          AND v_organise_path IS NOT NULL
          AND public.voiceup_organise_jurisdiction_covers_paper(v_organise_path, item.raw_fields -> 'locationReference', item.raw_fields, v_campaign)
        )
        OR (
          v_authorized_role = 'collector' AND (
            item.review_payload ->> 'capturedByUserId' = v_actor_id::text
            OR (v_account_id IS NOT NULL AND (
              item.review_payload ->> 'collectorAccountId' = v_account_id::text
              OR item.raw_fields ->> 'collectorAccountId' = v_account_id::text
            ))
            OR (v_coord_id IS NOT NULL AND (
              item.review_payload ->> 'collectorCoordinatorId' = v_coord_id::text
              OR item.raw_fields ->> 'collectorCoordinatorId' = v_coord_id::text
            ))
          )
        )
      )
  )
  SELECT coalesce(jsonb_agg(item.review_payload || jsonb_build_object(
    'status', CASE item.status WHEN 'approved' THEN 'Approved' WHEN 'rejected' THEN 'Rejected' ELSE 'Needs review' END,
    'reviewVersion', item.version,
    'supporterId', item.supporter_id
  )), '[]'::jsonb)
  INTO v_scans
  FROM scoped_items item;

  -- Scoped supporters (volunteers/collectors see only supporters linked to their own scoped items)
  SELECT coalesce(jsonb_agg(s.supporter_payload), '[]'::jsonb)
  INTO v_supporters
  FROM public.voiceup_scan_supporters s
  WHERE s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
    AND (
      v_authorized_role = 'campaign_admin'
      OR (
        v_authorized_role = 'coordinator' AND (
          (v_wrm_jurisdiction IS NOT NULL AND s.supporter_payload -> 'locationReference' IS NOT NULL
            AND public.voiceup_cp2_jurisdiction_covers(v_wrm_jurisdiction, s.supporter_payload -> 'locationReference'))
          OR (v_organise_path IS NOT NULL
            AND public.voiceup_organise_jurisdiction_covers_paper(v_organise_path, s.supporter_payload -> 'locationReference', s.raw_fields, v_campaign))
          OR (v_coord_id IS NOT NULL
            AND public.voiceup_coordinator_geography_covers_paper(v_coord_geo_id, p_workspace_id, s.supporter_payload -> 'locationReference', s.raw_fields, v_campaign))
        )
      )
      OR (
        v_authorized_role = 'collector'
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(v_scans) sc WHERE sc ->> 'supporterId' = s.supporter_id
        )
      )
    );

  -- Outbox rows strictly restricted to campaign_admin and matching-jurisdiction coordinator
  SELECT CASE
    WHEN v_authorized_role IN ('campaign_admin', 'coordinator') THEN (
      SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', o.id::text,
        'channel', o.channel,
        'status', o.status,
        'supporterId', o.supporter_id,
        'createdAt', o.created_at
      ))), '[]'::jsonb)
      FROM public.voiceup_field_collection_communication_outbox o
      WHERE o.workspace_id = p_workspace_id
        AND o.campaign_id = p_campaign_id
        AND (
          v_authorized_role = 'campaign_admin'
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_supporters) sp WHERE sp ->> 'id' = o.supporter_id)
        )
    )
    ELSE '[]'::jsonb
  END
  INTO v_outbox;

  -- Audit rows scoped strictly to authorized actor/jurisdiction
  SELECT coalesce(jsonb_agg(a.audit_payload ORDER BY a.created_at DESC), '[]'::jsonb)
  INTO v_audit
  FROM public.voiceup_field_collection_audit a
  WHERE a.workspace_id = p_workspace_id
    AND a.campaign_id = p_campaign_id
    AND (
      v_authorized_role = 'campaign_admin'
      OR a.actor_user_id = v_actor_id
      OR (
        v_authorized_role = 'coordinator'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_scans) sc WHERE sc ->> 'id' = a.review_item_id)
      )
    );

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'authorizedRole', v_authorized_role,
    'actorUserId', v_actor_id::text,
    'accountId', v_account_id::text,
    'coordinatorId', v_coord_id::text,
    'jurisdictionScoped', v_authorized_role <> 'campaign_admin',
    'scanItems', v_scans,
    'supporters', v_supporters,
    'outboxItems', v_outbox,
    'auditLogs', v_audit
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_get_field_collection_dashboard(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_get_field_collection_dashboard(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- BEGIN REVIEWED SOURCE 20261212010000_adm04_configuration_governance.sql 5bcd814071db1032fa1944d42631ae3b1aa395d31a050a69c3e8886d56fa26bf
-- ADM04 configuration governance. *** NOT EXECUTED. Review and native-test before applying. ***
-- Persists ONLY the platform and application levels. Workspace/campaign customization stays in the
-- existing CP2 / campaign configuration persistence (no duplicate tables).

create table public.voiceup_governance_config_keys (
  config_key text primary key check (config_key ~ '^[a-z][a-z0-9_.]{0,79}$'),
  kind text not null check (kind in ('flag','limit','set')),
  applications text[] not null check (cardinality(applications) > 0)
);

create table public.voiceup_governance_configuration (
  level text not null check (level in ('platform','application')),
  application_id text not null check (application_id = '*' or application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  config_key text not null references public.voiceup_governance_config_keys(config_key),
  value jsonb not null,
  version bigint not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (level, application_id, config_key),
  check ((level = 'platform') = (application_id = '*'))
);

create table public.voiceup_governance_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  level text not null,
  application_id text not null,
  subject_key text not null,
  action text not null,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);

alter table public.voiceup_governance_config_keys enable row level security;
alter table public.voiceup_governance_config_keys force row level security;
alter table public.voiceup_governance_configuration enable row level security;
alter table public.voiceup_governance_configuration force row level security;
alter table public.voiceup_governance_audit enable row level security;
alter table public.voiceup_governance_audit force row level security;
revoke all on public.voiceup_governance_config_keys, public.voiceup_governance_configuration, public.voiceup_governance_audit
  from public, anon, authenticated;
-- No browser policies: every read and write goes through the authorizing functions below.

create function public.voiceup_governance_is_application_admin(p_application text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.voiceup_application_admin_assignments a
    where a.account_id = auth.uid() and a.application_id = p_application
      and a.status = 'active' and (a.expires_at is null or a.expires_at > now())
  );
$$;

create function public.voiceup_governance_valid_value(p_kind text, p_value jsonb)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select case p_kind
    when 'flag' then jsonb_typeof(p_value) = 'boolean'
    when 'limit' then jsonb_typeof(p_value) = 'number' and (p_value #>> '{}') ~ '^[0-9]{1,15}$'
    when 'set' then jsonb_typeof(p_value) = 'array'
      and not exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string' or (e #>> '{}') = '')
      and (select count(*) from jsonb_array_elements(p_value)) = (select count(distinct e) from jsonb_array_elements(p_value) e)
    else false end;
$$;

-- lower may only NARROW upper (mirrors valueWithin in configurationContract.ts)
create function public.voiceup_governance_value_within(p_kind text, p_upper jsonb, p_lower jsonb)
returns boolean language sql immutable set search_path = pg_catalog, public as $$
  select public.voiceup_governance_valid_value(p_kind, p_upper) and public.voiceup_governance_valid_value(p_kind, p_lower)
    and case p_kind
      when 'flag' then (p_lower = 'false'::jsonb or p_upper = 'true'::jsonb)
      when 'limit' then (p_lower #>> '{}')::bigint <= (p_upper #>> '{}')::bigint
      else p_lower <@ p_upper end;
$$;

create function public.voiceup_governance_set_configuration(
  p_level text, p_application text, p_key text, p_value jsonb, p_expected_version bigint)
returns bigint language plpgsql security definer set search_path = pg_catalog, public as $$
declare k public.voiceup_governance_config_keys%rowtype; cur public.voiceup_governance_configuration%rowtype;
        up jsonb; next_version bigint; scope text;
begin
  if auth.uid() is null then raise exception using errcode='42501', message='governance_authentication_required'; end if;
  select * into k from public.voiceup_governance_config_keys where config_key = p_key;
  if not found then raise exception using errcode='42501', message='governance_config_key_unknown'; end if;
  if p_level = 'platform' then
    if not coalesce(public.voiceup_is_platform_admin(), false) then raise exception using errcode='42501', message='governance_platform_owner_required'; end if;
    scope := '*';
  elsif p_level = 'application' then
    if p_application is null or not (p_application = any (k.applications)) then raise exception using errcode='42501', message='governance_application_scope_invalid'; end if;
    if not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
      raise exception using errcode='42501', message='governance_application_admin_required'; end if;
    scope := p_application;
  else raise exception using errcode='22023', message='governance_level_invalid'; end if;
  if not coalesce(public.voiceup_governance_valid_value(k.kind, p_value), false) then raise exception using errcode='22023', message='governance_value_invalid'; end if;
  perform pg_advisory_xact_lock(hashtextextended('voiceup:governance:' || p_key, 0));
  if p_level = 'application' then
    select value into up from public.voiceup_governance_configuration where level='platform' and application_id='*' and config_key=p_key;
    -- default deny: no platform value means no application value; lower can never widen upper
    if up is null or not public.voiceup_governance_value_within(k.kind, up, p_value) then
      raise exception using errcode='42501', message='governance_exceeds_upper_level'; end if;
  end if;
  select * into cur from public.voiceup_governance_configuration where level=p_level and application_id=scope and config_key=p_key for update;
  if found then
    if p_expected_version is distinct from cur.version then raise exception using errcode='40001', message='governance_version_conflict'; end if;
    next_version := cur.version + 1;
    update public.voiceup_governance_configuration set value=p_value, version=next_version, updated_by=auth.uid(), updated_at=now()
      where level=p_level and application_id=scope and config_key=p_key;
  else
    if p_expected_version is not null and p_expected_version <> 0 then raise exception using errcode='40001', message='governance_version_conflict'; end if;
    next_version := 1;
    insert into public.voiceup_governance_configuration(level, application_id, config_key, value, version, updated_by)
      values (p_level, scope, p_key, p_value, 1, auth.uid());
  end if;
  insert into public.voiceup_governance_audit(actor_id, level, application_id, subject_key, action, before_state, after_state)
    values (auth.uid(), p_level, scope, p_key, 'configuration.set', case when cur.config_key is null then null else to_jsonb(cur.value) end, p_value);
  return next_version;
end; $$;

create function public.voiceup_governance_effective_configuration(p_application text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501', message='governance_read_forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'key', k.config_key, 'kind', k.kind, 'platform', pl.value, 'application', ap.value,
      'effective', case when pl.value is null then null when public.voiceup_governance_value_within(k.kind, pl.value, ap.value) then ap.value else pl.value end) order by k.config_key)
    from public.voiceup_governance_config_keys k
    left join public.voiceup_governance_configuration pl on pl.level='platform' and pl.config_key=k.config_key
    left join public.voiceup_governance_configuration ap on ap.level='application' and ap.application_id=p_application and ap.config_key=k.config_key
    where p_application = any (k.applications)), '[]'::jsonb);
end; $$;

revoke all on function public.voiceup_governance_is_application_admin(text), public.voiceup_governance_valid_value(text,jsonb),
  public.voiceup_governance_value_within(text,jsonb,jsonb), public.voiceup_governance_set_configuration(text,text,text,jsonb,bigint),
  public.voiceup_governance_effective_configuration(text) from public, anon, authenticated;
grant execute on function public.voiceup_governance_set_configuration(text,text,text,jsonb,bigint),
  public.voiceup_governance_effective_configuration(text) to authenticated;

-- BEGIN REVIEWED SOURCE 20261212010100_adm05_capability_allocation.sql ae27d99fa0e55813109378cf4ded90d43472b7f7b43e9ad7346ad8478fca4125
-- ADM05 capability allocation and inheritance. *** NOT EXECUTED. Requires ADM04 migration and CP2 catalog. ***

create table public.voiceup_governance_application_capability (
  application_id text not null check (application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  capability_key text not null check (capability_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  platform_permitted boolean not null default false,
  application_allocated boolean not null default false,
  version bigint not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (application_id, capability_key),
  -- Lower levels cannot override upper-level denial, enforced in the database itself.
  check (not application_allocated or platform_permitted)
);
alter table public.voiceup_governance_application_capability enable row level security;
alter table public.voiceup_governance_application_capability force row level security;
revoke all on public.voiceup_governance_application_capability from public, anon, authenticated;

-- Preserve working CampaignOS behaviour: every existing CP2 catalog feature stays permitted and allocated.
-- Anything added later has no row and is therefore default-deny.
insert into public.voiceup_governance_application_capability(application_id, capability_key, platform_permitted, application_allocated)
select 'campaignos', feature_key, true, true from public.voiceup_cp2_feature_catalog
on conflict do nothing;

create function public.voiceup_governance_set_platform_permission(p_application text, p_capability text, p_permitted boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare before_row public.voiceup_governance_application_capability%rowtype;
begin
  if auth.uid() is null or not coalesce(public.voiceup_is_platform_admin(), false) then
    raise exception using errcode='42501', message='governance_platform_owner_required'; end if;
  if p_permitted is null or p_application is null or p_capability is null then raise exception using errcode='22023', message='governance_input_invalid'; end if;
  if p_application = 'campaignos' and not exists (select 1 from public.voiceup_cp2_feature_catalog where feature_key = p_capability) then
    raise exception using errcode='22023', message='governance_capability_unknown'; end if;
  select * into before_row from public.voiceup_governance_application_capability where application_id = p_application and capability_key = p_capability for update;
  insert into public.voiceup_governance_application_capability(application_id, capability_key, platform_permitted, application_allocated, updated_by)
    values (p_application, p_capability, p_permitted, false, auth.uid())
  on conflict (application_id, capability_key) do update
    set platform_permitted = excluded.platform_permitted,
        application_allocated = public.voiceup_governance_application_capability.application_allocated and excluded.platform_permitted, -- denial cascades
        version = public.voiceup_governance_application_capability.version + 1, updated_by = auth.uid(), updated_at = now();
  insert into public.voiceup_governance_audit(actor_id, level, application_id, subject_key, action, before_state, after_state)
    values (auth.uid(), 'platform', p_application, p_capability, 'capability.platform_permission',
      case when before_row.capability_key is null then null else jsonb_build_object('permitted', before_row.platform_permitted, 'allocated', before_row.application_allocated) end,
      jsonb_build_object('permitted', p_permitted));
end; $$;

create function public.voiceup_governance_set_application_allocation(p_application text, p_capability text, p_allocated boolean)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare row_ public.voiceup_governance_application_capability%rowtype;
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501', message='governance_application_admin_required'; end if;
  if p_allocated is null then raise exception using errcode='22023', message='governance_input_invalid'; end if;
  select * into row_ from public.voiceup_governance_application_capability where application_id = p_application and capability_key = p_capability for update;
  -- default deny + upper-level denial: no permitted row means nothing can be allocated
  if not found or (p_allocated and not row_.platform_permitted) then
    raise exception using errcode='42501', message='governance_capability_not_permitted'; end if;
  update public.voiceup_governance_application_capability set application_allocated = p_allocated, version = version + 1, updated_by = auth.uid(), updated_at = now()
    where application_id = p_application and capability_key = p_capability;
  insert into public.voiceup_governance_audit(actor_id, level, application_id, subject_key, action, before_state, after_state)
    values (auth.uid(), 'application', p_application, p_capability, 'capability.application_allocation',
      jsonb_build_object('allocated', row_.application_allocated), jsonb_build_object('allocated', p_allocated));
end; $$;

create function public.voiceup_governance_capabilities(p_application text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(), false) or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501', message='governance_read_forbidden'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('capabilityKey', capability_key, 'platformPermitted', platform_permitted,
    'applicationAllocated', application_allocated) order by capability_key)
    from public.voiceup_governance_application_capability where application_id = p_application), '[]'::jsonb);
end; $$;

-- Internal gate used by server-side admission. Default deny.
create function public.voiceup_governance_application_permits(p_application text, p_capability text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((select platform_permitted and application_allocated from public.voiceup_governance_application_capability
    where application_id = p_application and capability_key = p_capability), false);
$$;

revoke all on function public.voiceup_governance_set_platform_permission(text,text,boolean),
  public.voiceup_governance_set_application_allocation(text,text,boolean), public.voiceup_governance_capabilities(text),
  public.voiceup_governance_application_permits(text,text) from public, anon, authenticated;
grant execute on function public.voiceup_governance_set_platform_permission(text,text,boolean),
  public.voiceup_governance_set_application_allocation(text,text,boolean), public.voiceup_governance_capabilities(text) to authenticated;
-- voiceup_governance_application_permits stays internal (definer-to-definer only).

-- BEGIN REVIEWED SOURCE 20261212010200_adm05_cp2_admission_gate.sql bf5d6f5093f344b63396e98ed36c0615328c5f412f709d43cb8f2c93bcf41dca
-- ADM05 server-side gate on CP2 feature admission. *** NOT EXECUTED. Separable: skip to defer enforcement. ***
-- Same wrapper pattern as CP2 provider enforcement: rename the existing function, re-create it with a gate.
alter function public.voiceup_cp2_admit_feature_internal(text,text,text,text,text,bigint) rename to voiceup_cp2_admit_feature_internal_v1;
create function public.voiceup_cp2_admit_feature_internal(p_workspace_id text,p_campaign_id text,p_feature text,p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  -- Managed features need platform permission AND application allocation; absence is default deny.
  if not public.voiceup_governance_application_permits('campaignos', p_feature) then
    raise exception using errcode='42501', message='governance_capability_not_allocated';
  end if;
  return public.voiceup_cp2_admit_feature_internal_v1(p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units);
end; $$;
revoke all on function public.voiceup_cp2_admit_feature_internal_v1(text,text,text,text,text,bigint),
  public.voiceup_cp2_admit_feature_internal(text,text,text,text,text,bigint) from public,anon,authenticated;

-- BEGIN REVIEWED SOURCE 20261212020000_adm04_adm07_governance_extensions.sql de5651b1c82f511e9a695807912c15ac7c83f916e29083c5f7381c0dbc6d2431
-- ADM04/ADM07 governance extensions. NOT EXECUTED.
-- Adds the missing audit/provider reads and persisted Engine application registry.

insert into public.voiceup_governance_config_keys(config_key, kind, applications) values
  ('branding.enabled','flag',array['campaignos','engine']),
  ('branding.languages','set',array['campaignos','engine']),
  ('communication.email','flag',array['campaignos','engine']),
  ('communication.sms','flag',array['campaignos','engine']),
  ('communication.whatsapp','flag',array['campaignos','engine']),
  ('geography.mode','set',array['campaignos','engine']),
  ('geography.allowed_countries','set',array['campaignos','engine']),
  ('security.mfa_required','flag',array['campaignos','engine']),
  ('security.session_timeout_minutes','limit',array['campaignos','engine']),
  ('subscriptions.enabled','flag',array['campaignos','engine']),
  ('subscriptions.max_seats','limit',array['campaignos','engine']),
  ('analytics.enabled','flag',array['campaignos','engine']),
  ('analytics.retention_days','limit',array['campaignos','engine']),
  ('ai.enabled','flag',array['campaignos','engine']),
  ('ai.provider','set',array['campaignos','engine']),
  ('ai.daily_limit','limit',array['campaignos','engine'])
on conflict (config_key) do update set kind=excluded.kind, applications=excluded.applications;

create table public.voiceup_governance_provider_readiness (
  application_id text not null check (application_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  feature_key text not null check (feature_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  provider_key text not null check (provider_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  declared boolean not null default false,
  operational boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key(application_id,feature_key,provider_key),
  check(not operational or declared)
);

create table public.voiceup_engine_applications (
  id uuid primary key default gen_random_uuid(),
  application_key text not null unique check(application_key ~ '^[a-z][a-z0-9_-]{0,63}$'),
  name text not null check(char_length(btrim(name)) between 1 and 120),
  status text not null check(status in ('draft','active','suspended','archived')),
  capabilities text[] not null default '{}'::text[],
  configuration jsonb not null default '{}'::jsonb,
  version bigint not null default 1,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(jsonb_typeof(configuration)='object'),
  check(not (status='active') or cardinality(capabilities)>0)
);

alter table public.voiceup_governance_provider_readiness enable row level security;
alter table public.voiceup_governance_provider_readiness force row level security;
alter table public.voiceup_engine_applications enable row level security;
alter table public.voiceup_engine_applications force row level security;

revoke all on public.voiceup_governance_provider_readiness, public.voiceup_engine_applications
  from public, anon, authenticated;

create function public.voiceup_governance_audit(p_application text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501',message='governance_read_forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'actorId',actor_id,'level',level,'applicationId',application_id,
    'subjectKey',subject_key,'action',action,'beforeState',before_state,
    'afterState',after_state,'createdAt',created_at) order by created_at desc)
    from public.voiceup_governance_audit
    where application_id=p_application or application_id='*'),'[]'::jsonb);
end; $$;

create function public.voiceup_governance_providers(p_application text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501',message='governance_read_forbidden';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'featureKey',feature_key,'providerKey',provider_key,'declared',declared,
    'operational',operational,'updatedAt',updated_at) order by feature_key,provider_key)
    from public.voiceup_governance_provider_readiness
    where application_id=p_application),'[]'::jsonb);
end; $$;

create function public.voiceup_governance_set_provider(
  p_application text,p_feature text,p_provider text,p_declared boolean,p_operational boolean
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare before_row public.voiceup_governance_provider_readiness%rowtype;
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin(p_application)) then
    raise exception using errcode='42501',message='governance_application_admin_required';
  end if;
  if p_declared is null or p_operational is null or p_operational and not p_declared then
    raise exception using errcode='22023',message='governance_provider_invalid';
  end if;
  select * into before_row from public.voiceup_governance_provider_readiness
    where application_id=p_application and feature_key=p_feature and provider_key=p_provider for update;
  insert into public.voiceup_governance_provider_readiness(
    application_id,feature_key,provider_key,declared,operational,updated_by
  ) values(p_application,p_feature,p_provider,p_declared,p_operational,auth.uid())
  on conflict(application_id,feature_key,provider_key) do update
    set declared=excluded.declared,operational=excluded.operational,updated_by=auth.uid(),updated_at=now();
  insert into public.voiceup_governance_audit(
    actor_id,level,application_id,subject_key,action,before_state,after_state
  ) values(auth.uid(),'application',p_application,p_feature||':'||p_provider,
    'provider.readiness',
    case when before_row.provider_key is null then null else jsonb_build_object('declared',before_row.declared,'operational',before_row.operational) end,
    jsonb_build_object('declared',p_declared,'operational',p_operational));
end; $$;

create function public.voiceup_engine_applications()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin('engine')) then
    raise exception using errcode='42501',message='engine_admin_required';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'id',id,'applicationKey',application_key,'name',name,'status',status,
    'capabilities',capabilities,'configuration',configuration,'version',version,
    'updatedAt',updated_at) order by updated_at desc)
    from public.voiceup_engine_applications),'[]'::jsonb);
end; $$;

create function public.voiceup_engine_save_application(
  p_id uuid,p_application_key text,p_name text,p_status text,p_capabilities text[],
  p_configuration jsonb,p_expected_version bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare current_row public.voiceup_engine_applications%rowtype; capability text;
begin
  if auth.uid() is null or not (coalesce(public.voiceup_is_platform_admin(),false)
    or public.voiceup_governance_is_application_admin('engine')) then
    raise exception using errcode='42501',message='engine_admin_required';
  end if;
  if p_application_key is null or p_application_key !~ '^[a-z][a-z0-9_-]{0,63}$'
    or p_name is null or char_length(btrim(p_name)) not between 1 and 120
    or p_status not in ('draft','active','suspended','archived')
    or p_configuration is null or jsonb_typeof(p_configuration)<>'object'
    or p_capabilities is null or exists(select 1 from unnest(p_capabilities) item where item !~ '^[a-z][a-z0-9_.-]{0,79}$') then
    raise exception using errcode='22023',message='engine_application_invalid';
  end if;
  foreach capability in array p_capabilities loop
    if not public.voiceup_governance_application_permits('engine',capability) then
      raise exception using errcode='42501',message='engine_capability_not_allocated';
    end if;
  end loop;
  if p_id is null then
    if p_expected_version is not null and p_expected_version<>0 then
      raise exception using errcode='40001',message='engine_version_conflict';
    end if;
    insert into public.voiceup_engine_applications(
      application_key,name,status,capabilities,configuration,created_by,updated_by
    ) values(p_application_key,btrim(p_name),p_status,p_capabilities,p_configuration,auth.uid(),auth.uid())
    returning * into current_row;
  else
    select * into current_row from public.voiceup_engine_applications where id=p_id for update;
    if not found or p_expected_version is distinct from current_row.version then
      raise exception using errcode='40001',message='engine_version_conflict';
    end if;
    update public.voiceup_engine_applications set application_key=p_application_key,name=btrim(p_name),
      status=p_status,capabilities=p_capabilities,configuration=p_configuration,
      version=version+1,updated_by=auth.uid(),updated_at=now()
      where id=p_id returning * into current_row;
  end if;
  insert into public.voiceup_governance_audit(
    actor_id,level,application_id,subject_key,action,before_state,after_state
  ) values(auth.uid(),'application','engine',current_row.application_key,
    'engine.application_saved',
    case when p_id is null then null else jsonb_build_object('version',current_row.version-1) end,
    jsonb_build_object('status',current_row.status,'version',current_row.version));
  return jsonb_build_object('id',current_row.id,'applicationKey',current_row.application_key,
    'name',current_row.name,'status',current_row.status,'version',current_row.version);
end; $$;

revoke all on function public.voiceup_governance_audit(text),public.voiceup_governance_providers(text),
  public.voiceup_governance_set_provider(text,text,text,boolean,boolean),
  public.voiceup_engine_applications(),public.voiceup_engine_save_application(uuid,text,text,text,text[],jsonb,bigint)
  from public,anon,authenticated;
grant execute on function public.voiceup_governance_audit(text),public.voiceup_governance_providers(text),
  public.voiceup_governance_set_provider(text,text,text,boolean,boolean),
  public.voiceup_engine_applications(),public.voiceup_engine_save_application(uuid,text,text,text,text[],jsonb,bigint)
  to authenticated;

-- BEGIN REVIEWED SOURCE 20261212030000_security_and_governance_remediation.sql d45c29da0697966444d2b74adc390e206c78e34de42c48c41f71ff3c7658c0e4
-- VoiceUp Business OS & CampaignOS Security, Governance, Organise & Act Remediation
-- Closes Codex Independent Review SQL findings: R02, R03, R04, R05, R06, R07, R11, R12, R13.
-- Forward additive/corrective migration. NOT EXECUTED locally/remotely without authorization.

-- ============================================================================
-- R05 & R12: Authoritative personal email exclusion for internal aliases,
-- dependent accounts, and admin-provisioned unverified accounts
-- ============================================================================
create or replace function public.voiceup_is_excluded_personal_email(
  p_email text,
  p_raw_app_meta_data jsonb default null,
  p_referrer_account_id uuid default null
)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select
    nullif(btrim(coalesce(p_email, '')), '') is null
    or lower(btrim(p_email)) ~ '\.invalid$'
    or lower(btrim(p_email)) ~ '@([a-z0-9-]+\.)*voiceup\.internal$'
    or public.voiceup_is_internal_auth_email(p_email)
    or coalesce((p_raw_app_meta_data ->> 'voiceup_dependent_principal')::boolean, false)
    or coalesce((p_raw_app_meta_data ->> 'voiceup_internal_principal')::boolean, false)
    or coalesce((p_raw_app_meta_data ->> 'voiceup_admin_provisioned_unverified')::boolean, false)
    or p_referrer_account_id is not null;
$$;

revoke all on function public.voiceup_is_excluded_personal_email(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.voiceup_is_excluded_personal_email(text, jsonb, uuid) to service_role;

-- R12: Auth user account sync trigger never marks internal/dependent/admin-unverified
-- emails as verified personal identifiers until user-controlled confirmation occurs.
create or replace function public.voiceup_sync_auth_user_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_id uuid;
  v_email text;
  v_phone text;
  v_internal boolean;
  v_admin_unverified boolean;
  v_effective_email_verified_at timestamptz;
begin
  v_internal := public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);

  if v_internal then
    v_account_id := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    insert into public.voiceup_accounts(account_id, auth_user_id, updated_at)
    values (v_account_id, new.id, clock_timestamp())
    on conflict (auth_user_id) do update set updated_at = excluded.updated_at;
    if exists (
      select 1 from public.voiceup_account_identifiers
      where account_id = v_account_id and identifier_kind in ('email', 'phone')
    ) then
      raise exception using errcode = '23514', message = 'voiceup:internal_contact_registry_denied';
    end if;
    return new;
  end if;

  insert into public.voiceup_accounts(auth_user_id, updated_at)
  values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at
  returning account_id into v_account_id;

  if v_account_id is null then
    select account_id into v_account_id from public.voiceup_accounts where auth_user_id = new.id;
  end if;

  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);

  -- Never trust admin-fabricated email_confirm on new accounts marked unverified;
  -- only real native confirmation (subsequent user verification or non-admin signup) counts.
  v_admin_unverified := coalesce(new.raw_app_meta_data @> '{"voiceup_admin_provisioned_unverified":true}'::jsonb, false);
  if tg_op = 'UPDATE'
     and old.email_confirmed_at is null
     and new.email_confirmed_at is not null
     and not coalesce(new.email, '') ~* '\.invalid$' then
    v_admin_unverified := false;
  end if;

  if v_email is not null and (
    v_email ~ '\.invalid$'
    or v_email ~ '@([a-z0-9-]+\.)*voiceup\.internal$'
    or public.voiceup_is_internal_auth_email(v_email)
  ) then
    v_email := null;
  end if;

  update public.voiceup_account_identifiers
  set active = false, verified_at = null, updated_at = clock_timestamp()
  where account_id = v_account_id
    and active
    and (
      (identifier_kind = 'email' and normalized_value is distinct from v_email)
      or (identifier_kind = 'phone' and normalized_value is distinct from v_phone)
    );

  if v_email is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'email' and normalized_value = v_email and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    v_effective_email_verified_at := case
      when v_admin_unverified then null
      else new.email_confirmed_at
    end;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'email', v_email, v_effective_email_verified_at, true, clock_timestamp()
    )
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;

    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  if v_phone is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'phone' and normalized_value = v_phone and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'phone', v_phone, new.phone_confirmed_at, true, clock_timestamp()
    )
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;

    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  return new;
end;
$$;

-- R05: Hardened recognition & paper supporter claim (excludes .invalid / internal / dependent / unverified)
create or replace function public.voiceup_recognize_existing_supporter_account(
  p_workspace_id text,
  p_campaign_id text,
  p_normalized_phone text,
  p_normalized_email text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_phone_account_id uuid;
  v_email_account_id uuid;
  v_account_id uuid;
  v_auth_user_id uuid;
  v_already_linked boolean := false;
  v_linked_supporter_id text;
  v_clean_email text := lower(nullif(btrim(coalesce(p_normalized_email, '')), ''));
begin
  if left(coalesce(p_normalized_phone, ''), 1) = '+' then
    select acc.account_id
    into v_phone_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts acc on acc.account_id = ident.account_id
    where ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
      and acc.status = 'active'
      and public.voiceup_normalize_public_phone(ident.normalized_value) = p_normalized_phone
    limit 1;
  end if;

  if v_clean_email is not null and not public.voiceup_is_excluded_personal_email(v_clean_email) then
    select acc.account_id
    into v_email_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts acc on acc.account_id = ident.account_id
    join auth.users u on u.id = acc.auth_user_id
    where ident.identifier_kind = 'email'
      and ident.active = true
      and ident.verified_at is not null
      and acc.status = 'active'
      and acc.referrer_account_id is null
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and not public.voiceup_is_excluded_personal_email(ident.normalized_value, u.raw_app_meta_data, acc.referrer_account_id)
      and ident.normalized_value = v_clean_email
    limit 1;
  end if;

  if v_phone_account_id is not null and v_email_account_id is not null and v_phone_account_id <> v_email_account_id then
    return jsonb_build_object(
      'recognized', false,
      'conflict', true,
      'alreadyLinked', false
    );
  end if;

  v_account_id := coalesce(v_phone_account_id, v_email_account_id);
  if v_account_id is null then
    return jsonb_build_object(
      'recognized', false,
      'conflict', false,
      'alreadyLinked', false
    );
  end if;

  select acc.auth_user_id
  into v_auth_user_id
  from public.voiceup_accounts acc
  where acc.account_id = v_account_id
    and acc.status = 'active'
  limit 1;

  select coalesce(
    (
      select link.supporter_id
      from public.voiceup_account_supporter_links link
      where link.workspace_id = p_workspace_id
        and link.campaign_id = p_campaign_id
        and link.account_id = v_account_id
      limit 1
    ),
    (
      select sa.supporter_id
      from public.voiceup_supporter_accounts sa
      where sa.workspace_id = p_workspace_id
        and sa.campaign_id = p_campaign_id
        and v_auth_user_id is not null
        and sa.auth_user_id = v_auth_user_id
      limit 1
    )
  ) into v_linked_supporter_id;

  v_already_linked := (v_linked_supporter_id is not null);

  return jsonb_strip_nulls(jsonb_build_object(
    'recognized', true,
    'conflict', false,
    'accountId', v_account_id::text,
    'authUserId', v_auth_user_id::text,
    'alreadyLinked', v_already_linked,
    'linkedSupporterId', v_linked_supporter_id
  ));
end;
$$;

revoke all on function public.voiceup_recognize_existing_supporter_account(text, text, text, text) from public, anon, authenticated;

create or replace function public.voiceup_claim_paper_supporter_activation(
  p_activation_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_hash text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_caller_account_id uuid;
  v_caller_referrer_id uuid;
  v_caller_meta jsonb;
  v_caller_verified_email boolean := false;
  v_caller_verified_phone boolean := false;
  v_supporter_email text;
  v_supporter_phone text;
  v_live_recognition jsonb;
  v_live_account_id uuid;
  v_existing_link_owner uuid;
  v_existing_sa_owner uuid;
  v_ws_data jsonb;
  v_campaign_slug text;
  v_verified_link_id uuid;
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;

  if coalesce(p_activation_token, '') !~ '^vupac_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:activation_token_invalid';
  end if;

  v_hash := encode(digest(p_activation_token, 'sha256'), 'hex');
  select * into v_grant
  from public.voiceup_paper_supporter_activation_grants g
  where g.token_hash = v_hash
  for update;

  if not found or v_grant.status in ('revoked', 'expired') or v_grant.expires_at <= v_now then
    raise exception using errcode = '28000', message = 'voiceup:activation_token_invalid';
  end if;

  select * into v_supporter
  from public.voiceup_scan_supporters s
  where s.supporter_id = v_grant.supporter_id
    and s.workspace_id = v_grant.workspace_id
    and s.campaign_id = v_grant.campaign_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'voiceup:supporter_not_found';
  end if;

  if v_grant.status = 'claimed' then
    if v_grant.claimed_by_user_id is distinct from v_actor_id then
      raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
    end if;
    select link.link_id into v_verified_link_id
    from public.voiceup_account_supporter_links link
    join public.voiceup_accounts acc on acc.account_id = link.account_id
    where link.workspace_id = v_grant.workspace_id
      and link.campaign_id = v_grant.campaign_id
      and link.supporter_id = v_grant.supporter_id
      and acc.auth_user_id = v_actor_id
      and acc.status = 'active'
    limit 1;
    if not found then
      raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
    end if;
    return jsonb_build_object(
      'claimed', true,
      'alreadyLinked', true,
      'requiresReSigning', false,
      'verifiedLinkId', v_verified_link_id::text,
      'campaignId', v_grant.campaign_id,
      'supporterId', v_grant.supporter_id
    );
  end if;

  select acc.account_id, acc.referrer_account_id
  into v_caller_account_id, v_caller_referrer_id
  from public.voiceup_accounts acc
  where acc.auth_user_id = v_actor_id
    and acc.status = 'active'
  limit 1;

  select u.raw_app_meta_data
  into v_caller_meta
  from auth.users u
  where u.id = v_actor_id
    and u.deleted_at is null
  limit 1;

  v_supporter_email := public.voiceup_normalize_universal_identifier('email', v_supporter.normalized_email);
  v_supporter_phone := public.voiceup_normalize_public_phone(coalesce(v_supporter.normalized_phone, v_supporter.raw_fields ->> 'phone'));

  -- R05: Never match supporter personal email against internal/dependent aliases or unverified admin accounts.
  if v_supporter_email is not null and public.voiceup_is_excluded_personal_email(v_supporter_email) then
    v_supporter_email := null;
  end if;

  v_live_recognition := public.voiceup_recognize_existing_supporter_account(
    v_grant.workspace_id,
    v_grant.campaign_id,
    v_supporter_phone,
    v_supporter_email
  );
  if coalesce((v_live_recognition ->> 'conflict')::boolean, false) then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;
  if (v_live_recognition ->> 'accountId') ~* '^[0-9a-f-]{36}$' then
    v_live_account_id := (v_live_recognition ->> 'accountId')::uuid;
  end if;

  if v_grant.recognized_account_id is not null and v_caller_account_id is distinct from v_grant.recognized_account_id then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;
  if v_live_account_id is not null and v_caller_account_id is distinct from v_live_account_id then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;
  if v_grant.recognized_auth_user_id is not null and v_actor_id is distinct from v_grant.recognized_auth_user_id then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;

  select link.account_id into v_existing_link_owner
  from public.voiceup_account_supporter_links link
  where link.workspace_id = v_grant.workspace_id
    and link.campaign_id = v_grant.campaign_id
    and link.supporter_id = v_grant.supporter_id
  limit 1;
  if found and (v_caller_account_id is null or v_existing_link_owner is distinct from v_caller_account_id) then
    raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
  end if;

  select sa.auth_user_id into v_existing_sa_owner
  from public.voiceup_supporter_accounts sa
  where sa.workspace_id = v_grant.workspace_id
    and sa.campaign_id = v_grant.campaign_id
    and sa.supporter_id = v_grant.supporter_id
  limit 1;
  if found and v_existing_sa_owner is distinct from v_actor_id then
    raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
  end if;

  -- R05: Require canonical active verified personal email OR verified phone (excluding dependent/internal aliases)
  if v_supporter_email is not null
     and v_caller_account_id is not null
     and v_caller_referrer_id is null
     and not public.voiceup_is_excluded_personal_email(v_supporter_email, v_caller_meta, v_caller_referrer_id) then
    select exists(
      select 1 from public.voiceup_account_identifiers ident
      join auth.users u on u.id = v_actor_id
      where ident.account_id = v_caller_account_id
        and ident.identifier_kind = 'email'
        and ident.active = true
        and ident.verified_at is not null
        and ident.normalized_value = v_supporter_email
        and u.deleted_at is null
        and u.email_confirmed_at is not null
        and not public.voiceup_is_excluded_personal_email(ident.normalized_value, u.raw_app_meta_data, v_caller_referrer_id)
    ) or exists(
      select 1 from auth.users u
      where u.id = v_actor_id
        and u.deleted_at is null
        and u.email_confirmed_at is not null
        and lower(btrim(coalesce(u.email, ''))) = v_supporter_email
        and not public.voiceup_is_excluded_personal_email(u.email, u.raw_app_meta_data, v_caller_referrer_id)
    ) into v_caller_verified_email;
  end if;

  if v_supporter_phone is not null and left(v_supporter_phone, 1) = '+' and v_caller_account_id is not null then
    select exists(
      select 1 from public.voiceup_account_identifiers ident
      where ident.account_id = v_caller_account_id
        and ident.identifier_kind = 'phone'
        and ident.active = true
        and ident.verified_at is not null
        and public.voiceup_normalize_public_phone(ident.normalized_value) = v_supporter_phone
    ) into v_caller_verified_phone;
  end if;

  if not (v_caller_verified_email or v_caller_verified_phone) then
    raise exception using errcode = '42501', message = 'voiceup:verified_identifier_match_required';
  end if;

  select ws.data into v_ws_data from public.voiceup_workspaces ws where ws.id = v_grant.workspace_id limit 1;
  select coalesce(nullif(btrim(camp ->> 'slug'), ''), v_grant.campaign_id)
  into v_campaign_slug
  from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  where camp ->> 'id' = v_grant.campaign_id
  limit 1;
  v_campaign_slug := coalesce(v_campaign_slug, v_grant.campaign_id);

  if v_existing_link_owner is null then
    insert into public.voiceup_account_supporter_links (
      account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id
    ) values (
      v_caller_account_id, v_grant.workspace_id, v_grant.campaign_id, v_grant.supporter_id, v_campaign_slug, v_actor_id
    );
  end if;

  select link.link_id into v_verified_link_id
  from public.voiceup_account_supporter_links link
  join public.voiceup_accounts acc on acc.account_id = link.account_id
  where link.workspace_id = v_grant.workspace_id
    and link.campaign_id = v_grant.campaign_id
    and link.supporter_id = v_grant.supporter_id
    and link.account_id = v_caller_account_id
    and acc.auth_user_id = v_actor_id
    and acc.status = 'active'
  limit 1;

  if not found then
    raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
  end if;

  update public.voiceup_paper_supporter_activation_grants
  set status = 'claimed',
      claimed_at = v_now,
      claimed_by_user_id = v_actor_id
  where id = v_grant.id;

  update public.voiceup_scan_supporters
  set supporter_payload = supporter_payload || jsonb_build_object(
    'confirmationStatus', 'confirmed',
    'status', case when supporter_payload ->> 'status' = 'pending' then 'verified' else supporter_payload ->> 'status' end,
    'activatedAt', v_now::text,
    'requiresReSigning', false
  )
  where supporter_id = v_grant.supporter_id;

  insert into public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    v_actor_id, v_grant.workspace_id, v_grant.campaign_id, v_supporter.review_item_id, v_grant.supporter_id,
    v_grant.approval_key, v_supporter.source_row_fingerprint, 'supporter_activation_claimed',
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.supporter_activation_claimed',
      'actor', v_actor_id::text,
      'campaignId', v_grant.campaign_id,
      'description', 'Paper supporter activated campaign account access without re-signing.',
      'createdAt', v_now,
      'metadata', jsonb_build_object(
        'supporterId', v_grant.supporter_id,
        'verifiedLinkId', v_verified_link_id::text,
        'requiresReSigning', false,
        'existingAccountRecognized', v_grant.recognized_account_id is not null or v_live_account_id is not null
      )
    )
  );

  return jsonb_build_object(
    'claimed', true,
    'alreadyLinked', v_grant.already_linked,
    'requiresReSigning', false,
    'verifiedLinkId', v_verified_link_id::text,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'supporterId', v_grant.supporter_id
  );
end;
$$;

revoke all on function public.voiceup_claim_paper_supporter_activation(text) from public, anon;
grant execute on function public.voiceup_claim_paper_supporter_activation(text) to authenticated;

-- ============================================================================
-- R11 & R13: Atomic, role-isolated workspace & resource provisioning RPC
-- ============================================================================
create or replace function public.voiceup_provision_workspace_member_atomic(
  p_actor_user_id uuid,
  p_workspace_id text,
  p_target_user_id uuid,
  p_application_key text,
  p_role text,
  p_resource_type text,
  p_resource_id text,
  p_resource_slug text default null,
  p_expires_at timestamptz default null,
  p_jurisdiction jsonb default null,
  p_expected_previous_assignment_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_caller_is_platform_admin boolean := false;
  v_caller_workspace_role text;
  v_existing_member_role text;
  v_membership_role text;
  v_existing_assignment public.workspace_resource_members%rowtype;
  v_transition text;
  v_assignment_id uuid;
  v_campaign_loc jsonb;
  v_ws_data jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  if p_actor_user_id is null or p_target_user_id is null
     or nullif(btrim(coalesce(p_workspace_id, '')), '') is null
     or nullif(btrim(coalesce(p_application_key, '')), '') is null
     or nullif(btrim(coalesce(p_resource_type, '')), '') is null
     or nullif(btrim(coalesce(p_resource_id, '')), '') is null
     or p_role not in ('platform_owner', 'workspace_admin', 'campaign_admin', 'field_officer', 'viewer') then
    raise exception using errcode = '22023', message = 'voiceup:invalid_provisioning_request';
  end if;

  -- Lock and check global platform admin status
  perform 1 from public.organization_members where user_id = p_actor_user_id and role = 'platform_owner' for share;
  if found then
    v_caller_is_platform_admin := true;
  else
    perform 1 from public.voiceup_workspace_members
    where user_id = p_actor_user_id and role = 'platform_owner' and active
    order by workspace_id for share;
    if found then
      v_caller_is_platform_admin := true;
    end if;
  end if;

  select role into v_caller_workspace_role
  from public.voiceup_workspace_members
  where workspace_id = p_workspace_id
    and user_id = p_actor_user_id
    and active = true
  for share;

  -- R11: Platform-level role isolation: workspace_admin can NEVER mint platform_owner
  -- or assign platform-level access; campaign assignments must never accept platform_owner.
  if p_role = 'platform_owner' then
    if not v_caller_is_platform_admin or p_resource_type = 'campaign' then
      raise exception using errcode = '42501', message = 'voiceup:platform_privilege_required';
    end if;
  elsif p_role = 'workspace_admin' then
    if not (v_caller_is_platform_admin or v_caller_workspace_role = 'workspace_admin') then
      raise exception using errcode = '42501', message = 'voiceup:workspace_admin_required';
    end if;
  else
    if not (v_caller_is_platform_admin or v_caller_workspace_role = 'workspace_admin') then
      raise exception using errcode = '42501', message = 'voiceup:workspace_provisioning_forbidden';
    end if;
  end if;

  -- R11: Separate campaign provisioning strictly from non-campaign platform provisioning
  if p_resource_type = 'campaign' and p_role = 'platform_owner' then
    raise exception using errcode = '42501', message = 'voiceup:platform_privilege_required';
  end if;

  if p_jurisdiction is not null and p_resource_type = 'campaign' then
    select data into v_ws_data from public.voiceup_workspaces where id = p_workspace_id;
    select c -> 'locationReference' into v_campaign_loc
    from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) c
    where c ->> 'id' = p_resource_id
    limit 1;
    if v_campaign_loc is not null and not public.voiceup_cp2_jurisdiction_covers(p_jurisdiction, v_campaign_loc) then
      raise exception using errcode = '22023', message = 'cp2_jurisdiction_does_not_cover_campaign';
    end if;
  end if;

  -- R13: Single atomic transaction with deterministic advisory lock on assignment slot
  perform pg_advisory_xact_lock(
    hashtextextended(
      'voiceup:provision:' || p_workspace_id || ':' || p_application_key || ':' || p_role || ':' || p_resource_type || ':' || p_resource_id,
      0
    )
  );

  select role into v_existing_member_role
  from public.voiceup_workspace_members
  where workspace_id = p_workspace_id
    and user_id = p_target_user_id
  for update;

  v_membership_role := case
    when v_existing_member_role in ('platform_owner', 'workspace_admin') then v_existing_member_role
    else p_role
  end;

  insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, updated_at)
  values (p_workspace_id, p_target_user_id, v_membership_role, true, v_now)
  on conflict (workspace_id, user_id) do update
    set role = excluded.role,
        active = true,
        updated_at = v_now;

  select * into v_existing_assignment
  from public.workspace_resource_members
  where workspace_id = p_workspace_id
    and application_key = p_application_key
    and role = p_role
    and resource_type = p_resource_type
    and resource_id = p_resource_id
    and active = true
  for update;

  if found then
    if p_expected_previous_assignment_id is not null
       and v_existing_assignment.id is distinct from p_expected_previous_assignment_id then
      raise exception using errcode = '40001', message = 'voiceup:assignment_version_conflict';
    end if;
    if v_existing_assignment.user_id = p_target_user_id then
      v_transition := 'already_active';
      v_assignment_id := v_existing_assignment.id;
    else
      v_transition := 'replace';
      update public.workspace_resource_members
      set active = false,
          revoked_at = v_now,
          updated_at = v_now
      where id = v_existing_assignment.id;

      insert into public.workspace_resource_members (
        workspace_id, user_id, application_key, role, resource_type, resource_id,
        resource_slug, active, assigned_by, assigned_at, cp2_expires_at, cp2_jurisdiction, updated_at
      ) values (
        p_workspace_id, p_target_user_id, p_application_key, p_role, p_resource_type, p_resource_id,
        nullif(btrim(coalesce(p_resource_slug, '')), ''), true, p_actor_user_id, v_now, p_expires_at, p_jurisdiction, v_now
      )
      returning id into v_assignment_id;
    end if;
  else
    v_transition := 'create';
    insert into public.workspace_resource_members (
      workspace_id, user_id, application_key, role, resource_type, resource_id,
      resource_slug, active, assigned_by, assigned_at, cp2_expires_at, cp2_jurisdiction, updated_at
    ) values (
      p_workspace_id, p_target_user_id, p_application_key, p_role, p_resource_type, p_resource_id,
      nullif(btrim(coalesce(p_resource_slug, '')), ''), true, p_actor_user_id, v_now, p_expires_at, p_jurisdiction, v_now
    )
    returning id into v_assignment_id;
  end if;

  insert into public.voiceup_governance_audit (
    actor_id, level, application_id, subject_key, action, before_state, after_state
  ) values (
    p_actor_user_id,
    'application',
    p_application_key,
    p_workspace_id || ':' || p_resource_type || ':' || p_resource_id,
    'member.provisioned.' || v_transition,
    case when v_existing_assignment.id is null then null
      else jsonb_build_object('assignmentId', v_existing_assignment.id, 'userId', v_existing_assignment.user_id, 'role', p_role) end,
    jsonb_build_object('assignmentId', v_assignment_id, 'userId', p_target_user_id, 'membershipRole', v_membership_role, 'role', p_role)
  );

  return jsonb_build_object(
    'membershipRole', v_membership_role,
    'assignmentId', v_assignment_id,
    'transition', v_transition
  );
end;
$$;

revoke all on function public.voiceup_provision_workspace_member_atomic(uuid, text, uuid, text, text, text, text, text, timestamptz, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.voiceup_provision_workspace_member_atomic(uuid, text, uuid, text, text, text, text, text, timestamptz, jsonb, uuid) to service_role;

-- ============================================================================
-- R02: Enforce active, non-revoked, non-expired, jurisdiction-covered access
-- across Field Collection & Private Evidence authorization
-- ============================================================================
create or replace function public.voiceup_has_active_resource_assignment(
  target_workspace_id text,
  target_application_key text,
  target_resource_type text,
  target_resource_id text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1
    from public.workspace_resource_members assignment
    where assignment.workspace_id = target_workspace_id
      and assignment.application_key = target_application_key
      and assignment.resource_type = target_resource_type
      and assignment.resource_id = target_resource_id
      and assignment.user_id = auth.uid()
      and assignment.active
      and assignment.revoked_at is null
      and (assignment.cp2_expires_at is null or assignment.cp2_expires_at > clock_timestamp())
  );
$$;

revoke all on function public.voiceup_has_active_resource_assignment(text, text, text, text) from public;
grant execute on function public.voiceup_has_active_resource_assignment(text, text, text, text) to authenticated;

create or replace function public.voiceup_can_approve_field_collection(
  target_workspace_id text,
  target_campaign_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign_loc jsonb;
  v_member_role text;
  v_assignment public.workspace_resource_members%rowtype;
begin
  if v_uid is null then
    return false;
  end if;

  select campaign -> 'locationReference'
  into v_campaign_loc
  from public.voiceup_workspaces workspace,
    lateral jsonb_array_elements(
      case
        when jsonb_typeof(workspace.data -> 'campaigns') = 'array' then workspace.data -> 'campaigns'
        else '[]'::jsonb
      end
    ) campaign
  where workspace.id = target_workspace_id
    and campaign ->> 'id' = target_campaign_id
  limit 1;

  if not found then
    return false;
  end if;

  if public.voiceup_is_platform_admin() then
    return true;
  end if;

  select member.role
  into v_member_role
  from public.voiceup_workspace_members member
  where member.workspace_id = target_workspace_id
    and member.user_id = v_uid
    and member.active
  limit 1;

  if not found or v_member_role not in ('platform_owner', 'workspace_admin', 'campaign_admin', 'field_officer') then
    return false;
  end if;

  if v_member_role in ('platform_owner', 'workspace_admin', 'field_officer') then
    return true;
  end if;

  -- campaign_admin: must hold live, non-revoked, non-expired assignment covering campaign jurisdiction
  select *
  into v_assignment
  from public.workspace_resource_members assignment
  where assignment.workspace_id = target_workspace_id
    and assignment.application_key = 'voiceup'
    and assignment.resource_type = 'campaign'
    and assignment.resource_id = target_campaign_id
    and assignment.user_id = v_uid
    and assignment.role = 'campaign_admin'
    and assignment.active
    and assignment.revoked_at is null
    and (assignment.cp2_expires_at is null or assignment.cp2_expires_at > clock_timestamp())
  limit 1;

  if not found then
    return false;
  end if;

  if v_assignment.cp2_jurisdiction is not null then
    if not public.voiceup_cp2_jurisdiction_covers(v_assignment.cp2_jurisdiction, v_campaign_loc) then
      return false;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function public.voiceup_can_approve_field_collection(text, text) from public;
grant execute on function public.voiceup_can_approve_field_collection(text, text) to authenticated;

create or replace function public.voiceup_authorize_private_scan_evidence(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  v_file_path text;
  v_item_location jsonb;
  v_delegated_jurisdiction jsonb;
  v_audit_id uuid := gen_random_uuid();
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Unauthorized private evidence access.';
  end if;

  select nullif(btrim(item.review_payload ->> 'filePath'), ''), item.raw_fields -> 'locationReference'
  into v_file_path, v_item_location
  from public.voiceup_scan_review_items item
  where item.workspace_id = p_workspace_id
    and item.campaign_id = p_campaign_id
    and item.review_item_id = p_review_item_id
  limit 1;

  if v_file_path is null then
    select nullif(btrim(scan ->> 'filePath'), ''), scan -> 'locationReference'
    into v_file_path, v_item_location
    from public.voiceup_workspaces ws,
      lateral jsonb_array_elements(
        case when jsonb_typeof(ws.data -> 'scanItems') = 'array' then ws.data -> 'scanItems' else '[]'::jsonb end
      ) scan
    where ws.id = p_workspace_id
      and scan ->> 'campaignId' = p_campaign_id
      and scan ->> 'id' = p_review_item_id
    limit 1;
  end if;

  -- Enforce item-level canonical geography containment for delegated campaign_admin
  if not public.voiceup_is_platform_admin() and v_item_location is not null then
    select wrm.cp2_jurisdiction into v_delegated_jurisdiction
    from public.workspace_resource_members wrm
    join public.voiceup_workspace_members m on m.workspace_id = wrm.workspace_id and m.user_id = wrm.user_id and m.active
    where wrm.workspace_id = p_workspace_id
      and wrm.user_id = actor_id
      and wrm.application_key = 'voiceup'
      and wrm.resource_type = 'campaign'
      and wrm.resource_id = p_campaign_id
      and wrm.role = 'campaign_admin'
      and m.role = 'campaign_admin'
      and wrm.active = true
      and wrm.revoked_at is null
      and (wrm.cp2_expires_at is null or wrm.cp2_expires_at > clock_timestamp())
    limit 1;

    if v_delegated_jurisdiction is not null
       and not public.voiceup_cp2_jurisdiction_covers(v_delegated_jurisdiction, v_item_location) then
      raise exception using errcode = '42501', message = 'Private evidence lies outside delegated canonical jurisdiction.';
    end if;
  end if;

  if not public.voiceup_is_safe_private_evidence_path(v_file_path, p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Private evidence key is missing or outside this campaign.';
  end if;

  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, result_code, audit_payload
  ) values (
    v_audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, 'evidence_authorized',
    jsonb_build_object(
      'id', v_audit_id::text,
      'action', 'scan.private_evidence_accessed',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Authorized short-lived retrieval of private scan evidence.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'campaignId', p_campaign_id,
        'reviewItemId', p_review_item_id,
        'objectPath', v_file_path,
        'resultCode', 'evidence_authorized'
      )
    )
  );

  return jsonb_build_object(
    'authorized', true,
    'bucket', 'campaign-private',
    'objectPath', v_file_path
  );
end;
$$;

revoke all on function public.voiceup_authorize_private_scan_evidence(text, text, text) from public, anon;
grant execute on function public.voiceup_authorize_private_scan_evidence(text, text, text) to authenticated;

-- ============================================================================
-- R03 & R04: Connect ADM provider readiness & governance config directly to
-- CP2 runtime admission and expose canonical runtime policy
-- ============================================================================
create or replace function public.voiceup_cp2_admit_feature_internal(
  p_workspace_id text,
  p_campaign_id text,
  p_feature text,
  p_provider text,
  p_idempotency_key text,
  p_units bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_readiness public.voiceup_governance_provider_readiness%rowtype;
  v_config_key text;
  v_platform_val jsonb;
  v_app_val jsonb;
  v_effective_flag boolean;
begin
  -- 1. ADM05 platform permission + application allocation (default deny)
  if not public.voiceup_governance_application_permits('campaignos', p_feature) then
    raise exception using errcode = '42501', message = 'governance_capability_not_allocated';
  end if;

  -- 2. R03: Connect ADM07 voiceup_governance_provider_readiness to runtime admission.
  -- If an explicit readiness record exists, declared & operational MUST both be true.
  select *
  into v_readiness
  from public.voiceup_governance_provider_readiness
  where application_id = 'campaignos'
    and feature_key = p_feature
    and provider_key = p_provider
  for share;

  if found and (not v_readiness.declared or not v_readiness.operational) then
    raise exception using errcode = '42501', message = 'governance_provider_disabled';
  end if;

  -- 3. R04: Enforce effective governance communication/AI channel configuration
  v_config_key := case p_feature
    when 'sms' then 'communication.sms'
    when 'communication_hub' then 'communication.email'
    when 'whatsapp' then 'communication.whatsapp'
    when 'ai' then 'ai.enabled'
    else null
  end;

  if v_config_key is not null then
    select value into v_platform_val
    from public.voiceup_governance_configuration
    where level = 'platform' and application_id = '*' and config_key = v_config_key;

    select value into v_app_val
    from public.voiceup_governance_configuration
    where level = 'application' and application_id = 'campaignos' and config_key = v_config_key;

    if v_platform_val = 'false'::jsonb or v_app_val = 'false'::jsonb then
      raise exception using errcode = '42501', message = 'governance_configuration_disabled';
    end if;
    if v_platform_val is not null then
      v_effective_flag := (coalesce(v_app_val, v_platform_val) = 'true'::jsonb);
      if not v_effective_flag then
        raise exception using errcode = '42501', message = 'governance_configuration_disabled';
      end if;
    end if;
  end if;

  return public.voiceup_cp2_admit_feature_internal_v1(
    p_workspace_id,
    p_campaign_id,
    p_feature,
    p_provider,
    p_idempotency_key,
    p_units
  );
end;
$$;

revoke all on function public.voiceup_cp2_admit_feature_internal(text, text, text, text, text, bigint) from public, anon, authenticated;

-- R04: Authoritative read-only runtime configuration & enforcement metadata
create or replace function public.voiceup_governance_runtime_policy(p_application text default 'campaignos')
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_settings jsonb;
begin
  select coalesce(
    jsonb_object_agg(
      k.config_key,
      case
        when pl.value is null then null
        when ap.value is not null and public.voiceup_governance_value_within(k.kind, pl.value, ap.value) then ap.value
        else pl.value
      end
    ),
    '{}'::jsonb
  )
  into v_settings
  from public.voiceup_governance_config_keys k
  left join public.voiceup_governance_configuration pl on pl.level = 'platform' and pl.config_key = k.config_key
  left join public.voiceup_governance_configuration ap on ap.level = 'application' and ap.application_id = p_application and ap.config_key = k.config_key
  where p_application = any (k.applications);

  return jsonb_build_object(
    'applicationId', p_application,
    'effective', coalesce(v_settings, '{}'::jsonb),
    'enforcement', jsonb_build_object(
      'communication.email', 'enforced_server_admission',
      'communication.sms', 'enforced_server_admission',
      'communication.whatsapp', 'enforced_server_admission',
      'ai.enabled', 'enforced_server_and_client',
      'ai.provider', 'enforced_client_router',
      'ai.daily_limit', 'enforced_quota_ceiling',
      'branding.enabled', 'enforced_public_branding',
      'branding.languages', 'enforced_locale_selector',
      'geography.mode', 'enforced_location_validation',
      'geography.allowed_countries', 'enforced_location_validation',
      'security.mfa_required', 'advisory_native_auth_managed',
      'security.session_timeout_minutes', 'advisory_native_auth_managed'
    )
  );
end;
$$;

revoke all on function public.voiceup_governance_runtime_policy(text) from public, anon;
grant execute on function public.voiceup_governance_runtime_policy(text) to authenticated, service_role;

-- ============================================================================
-- R06: Live Organise Eligibility Snapshot computation + Withdrawal + Revocation
-- ============================================================================
create or replace function public.voiceup_compute_role_eligibility_snapshot(
  p_workspace_id text,
  p_campaign_id text,
  p_role_id text,
  p_jurisdiction_id text,
  p_jurisdiction_path text[],
  p_invitation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_id uuid := public.voiceup_organise_current_account_id();
  v_profile_complete boolean := false;
  v_policy public.voiceup_role_policies%rowtype;
  v_inv public.voiceup_role_invitations%rowtype;
  v_required integer := 3;
  v_count integer := 0;
  v_ws_data jsonb;
  v_eligible boolean := false;
  v_snapshot_id uuid;
  v_now timestamptz := statement_timestamp();
  v_valid_until timestamptz := v_now + interval '7 days';
  v_evidence jsonb := '[]'::jsonb;
begin
  if v_account_id is null then
    raise exception using errcode = '42501', message = 'organise_account_required';
  end if;

  if p_role_id not in ('volunteer', 'coordinator') or cardinality(p_jurisdiction_path) = 0 then
    raise exception using errcode = '22023', message = 'organise_eligibility_scope_invalid';
  end if;

  select * into v_policy
  from public.voiceup_role_policies
  where policy_id = 'campaignos-organise' and active
  limit 1;

  if not found then
    raise exception using errcode = '22023', message = 'organise_policy_missing';
  end if;

  select (a.profile_completion_status = 'complete')
  into v_profile_complete
  from public.voiceup_accounts a
  where a.account_id = v_account_id;

  if p_invitation_id is not null then
    select * into v_inv
    from public.voiceup_role_invitations
    where invitation_id = p_invitation_id;

    if not found or v_inv.intended_account_id <> v_account_id
       or v_inv.workspace_id <> p_workspace_id
       or v_inv.campaign_id <> p_campaign_id
       or v_inv.role_id <> p_role_id
       or v_inv.status <> 'accepted'
       or v_inv.consumed_by_application_id is not null
       or v_inv.expires_at <= v_now then
      raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
    end if;
  end if;

  v_required := coalesce(
    case p_role_id
      when 'volunteer' then (v_policy.configuration ->> 'volunteerQualifiedReferralThreshold')::integer
      else (v_policy.configuration ->> 'coordinatorQualifiedVolunteerThreshold')::integer
    end,
    3
  );

  if p_role_id = 'volunteer' then
    -- Count verified supporters referred by caller within the campaign
    select ws.data into v_ws_data from public.voiceup_workspaces ws where ws.id = p_workspace_id;
    select count(*)::integer into v_count
    from jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
    where signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and (
        signer ->> 'referredBy' = v_account_id::text
        or signer ->> 'referredBy' = auth.uid()::text
        or lower(coalesce(signer ->> 'referredByAccountId', '')) = v_account_id::text
      );
    v_evidence := jsonb_build_array(
      jsonb_build_object('kind', 'verified_referrals', 'count', v_count, 'required', v_required)
    );
  else
    -- Coordinator requires active qualified subordinate volunteers under canonical jurisdiction path
    select count(*)::integer into v_count
    from public.voiceup_role_assignments a
    where a.workspace_id = p_workspace_id
      and a.campaign_id = p_campaign_id
      and a.role_id = 'volunteer'
      and a.status = 'active'
      and public.voiceup_organise_path_contains(p_jurisdiction_path, a.jurisdiction_path);
    v_evidence := jsonb_build_array(
      jsonb_build_object('kind', 'qualified_volunteers', 'count', v_count, 'required', v_required)
    );
  end if;

  v_eligible := coalesce(v_profile_complete, false)
    and (p_invitation_id is not null or v_count >= v_required);

  insert into public.voiceup_role_eligibility_snapshots (
    tenant_id, workspace_id, campaign_id, jurisdiction_id, jurisdiction_path,
    account_id, role_id, policy_id, policy_version, profile_complete,
    qualification_count, qualification_required, invitation_id, evidence,
    eligible, evaluated_at, valid_until, evaluator
  ) values (
    p_workspace_id, p_workspace_id, p_campaign_id, p_jurisdiction_id, p_jurisdiction_path,
    v_account_id, p_role_id, v_policy.policy_id, v_policy.version, coalesce(v_profile_complete, false),
    v_count, v_required, p_invitation_id, v_evidence,
    v_eligible, v_now, v_valid_until, 'authoritative_server'
  )
  returning eligibility_snapshot_id into v_snapshot_id;

  return jsonb_build_object(
    'eligibilitySnapshotId', v_snapshot_id,
    'eligible', v_eligible,
    'profileComplete', coalesce(v_profile_complete, false),
    'qualificationCount', v_count,
    'qualificationRequired', v_required,
    'validUntil', v_valid_until,
    'evidence', v_evidence
  );
end;
$$;

create or replace function public.voiceup_withdraw_role_application(
  p_application_id uuid,
  p_expected_version integer,
  p_reason text,
  p_operation_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account uuid := public.voiceup_organise_current_account_id();
  v_app public.voiceup_role_applications%rowtype;
begin
  if v_account is null then
    raise exception using errcode = '42501', message = 'organise_account_required';
  end if;
  select * into v_app from public.voiceup_role_applications where application_id = p_application_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_application_not_found';
  end if;
  if v_app.applicant_account_id <> v_account then
    raise exception using errcode = '42501', message = 'organise_withdrawal_forbidden';
  end if;
  if v_app.version is distinct from p_expected_version then
    raise exception using errcode = '40001', message = 'organise_application_stale';
  end if;
  if v_app.status not in ('submitted', 'under_review', 'more_information_required') then
    raise exception using errcode = '22023', message = 'organise_application_not_withdrawable';
  end if;

  update public.voiceup_role_applications
  set status = 'withdrawn',
      decision_reason = nullif(btrim(coalesce(p_reason, '')), ''),
      version = version + 1
  where application_id = v_app.application_id;

  insert into public.voiceup_role_audit (
    operation_id, tenant_id, workspace_id, campaign_id, actor_account_id, action, subject_type, subject_id, metadata
  ) values (
    p_operation_id, v_app.tenant_id, v_app.workspace_id, v_app.campaign_id, v_account,
    'role.application.withdrawn', 'application', v_app.application_id,
    jsonb_build_object('reason', nullif(btrim(coalesce(p_reason, '')), ''))
  );
end;
$$;

create or replace function public.voiceup_revoke_role_assignment(
  p_assignment_id uuid,
  p_expected_version integer,
  p_reason text,
  p_operation_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := public.voiceup_organise_current_account_id();
  v_assign public.voiceup_role_assignments%rowtype;
  v_now timestamptz := statement_timestamp();
begin
  select * into v_assign from public.voiceup_role_assignments where assignment_id = p_assignment_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_assignment_not_found';
  end if;
  if v_actor is null or not public.voiceup_organise_can_review(v_assign.workspace_id, v_assign.campaign_id) then
    raise exception using errcode = '42501', message = 'organise_revocation_forbidden';
  end if;
  if v_assign.version is distinct from p_expected_version then
    raise exception using errcode = '40001', message = 'organise_assignment_stale';
  end if;
  if v_assign.status = 'revoked' or length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception using errcode = '22023', message = 'organise_assignment_not_revocable';
  end if;

  update public.voiceup_role_assignments
  set status = 'revoked',
      revoked_at = v_now,
      revoked_by = v_actor,
      revocation_reason = btrim(p_reason),
      version = version + 1
  where assignment_id = v_assign.assignment_id;

  update public.voiceup_role_reporting_relationships
  set status = 'revoked',
      revoked_at = v_now,
      revoked_by = v_actor,
      version = version + 1
  where status = 'active'
    and (volunteer_assignment_id = v_assign.assignment_id or manager_assignment_id = v_assign.assignment_id);

  insert into public.voiceup_role_audit (
    operation_id, tenant_id, workspace_id, campaign_id, actor_account_id, action, subject_type, subject_id, metadata
  ) values (
    p_operation_id, v_assign.tenant_id, v_assign.workspace_id, v_assign.campaign_id, v_actor,
    'role.assignment.revoked', 'assignment', v_assign.assignment_id,
    jsonb_build_object('reason', btrim(p_reason))
  );
end;
$$;

revoke all on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid),
  public.voiceup_withdraw_role_application(uuid, integer, text, uuid),
  public.voiceup_revoke_role_assignment(uuid, integer, text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid),
  public.voiceup_withdraw_role_application(uuid, integer, text, uuid),
  public.voiceup_revoke_role_assignment(uuid, integer, text, uuid)
  to authenticated;

-- ============================================================================
-- R07: Persistent, idempotent, server-authorized Act command execution & undo
-- ============================================================================
create table if not exists public.voiceup_act_command_executions (
  execution_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  command_id text not null check (command_id in (
    'launch_mission', 'launch_challenge', 'create_announcement',
    'publish_leaderboard', 'issue_certificates'
  )),
  dedupe_key text not null check (length(btrim(dedupe_key)) between 3 and 180),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null check (status in ('executed', 'undone')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  result_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(result_summary) = 'object'),
  executed_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete restrict,
  unique (workspace_id, campaign_id, command_id, dedupe_key)
);

alter table public.voiceup_act_command_executions enable row level security;
alter table public.voiceup_act_command_executions force row level security;
revoke all on table public.voiceup_act_command_executions from public, anon, authenticated;

create policy "Act commands read by campaign operators"
  on public.voiceup_act_command_executions
  for select
  to authenticated
  using (public.voiceup_can_approve_field_collection(workspace_id, campaign_id));

create or replace function public.voiceup_execute_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_command_id text,
  p_dedupe_key text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.voiceup_act_command_executions%rowtype;
  v_id uuid;
  v_now timestamptz := now();
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_command_forbidden';
  end if;

  if p_command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard', 'issue_certificates') then
    raise exception using errcode = '22023', message = 'act_command_unsupported';
  end if;

  select * into v_existing
  from public.voiceup_act_command_executions
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and command_id = p_command_id
    and dedupe_key = p_dedupe_key
  for update;

  if found and v_existing.status = 'executed' then
    return jsonb_build_object(
      'executionId', v_existing.execution_id,
      'idempotent', true,
      'status', 'executed',
      'executedAt', v_existing.executed_at,
      'resultSummary', v_existing.result_summary
    );
  end if;

  insert into public.voiceup_act_command_executions (
    workspace_id, campaign_id, command_id, dedupe_key, actor_user_id, status, payload, result_summary, executed_at
  ) values (
    p_workspace_id, p_campaign_id, p_command_id, p_dedupe_key, v_actor, 'executed',
    coalesce(p_payload, '{}'::jsonb),
    jsonb_build_object('persistedAt', v_now, 'commandId', p_command_id, 'campaignId', p_campaign_id),
    v_now
  )
  on conflict (workspace_id, campaign_id, command_id, dedupe_key) do update
    set status = 'executed',
        actor_user_id = v_actor,
        payload = excluded.payload,
        result_summary = excluded.result_summary,
        executed_at = v_now,
        undone_at = null,
        undone_by = null
  returning execution_id into v_id;

  return jsonb_build_object(
    'executionId', v_id,
    'idempotent', false,
    'status', 'executed',
    'executedAt', v_now
  );
end;
$$;

create or replace function public.voiceup_undo_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_execution_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.voiceup_act_command_executions%rowtype;
  v_now timestamptz := now();
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_undo_forbidden';
  end if;

  select * into v_row
  from public.voiceup_act_command_executions
  where execution_id = p_execution_id
    and workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'act_command_execution_not_found';
  end if;

  if v_row.command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard') then
    raise exception using errcode = '22023', message = 'act_undo_unsupported';
  end if;

  if v_row.status = 'undone' then
    return jsonb_build_object('executionId', v_row.execution_id, 'status', 'undone', 'idempotent', true, 'undoneAt', v_row.undone_at);
  end if;

  update public.voiceup_act_command_executions
  set status = 'undone',
      undone_at = v_now,
      undone_by = v_actor
  where execution_id = p_execution_id;

  return jsonb_build_object('executionId', p_execution_id, 'status', 'undone', 'idempotent', false, 'undoneAt', v_now);
end;
$$;

revoke all on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  to authenticated;

-- BEGIN REVIEWED SOURCE 20261212040000_r14_r17_and_residual_security_closure.sql c22121ba6bdde2c326c0621bd0107f0c8ed84b4b2664f2df5cb0daace2c565a5
-- VoiceUp Business OS & CampaignOS Forward Remediation Migration
-- Strictly additive/corrective forward migration after 20261212030000_security_and_governance_remediation.sql.
-- Closes: R14 (Notification policy authorization), R15 (Coordinator Network campaign isolation & RLS),
-- R16 (Authoritative Organise qualification & self/unrelated exclusion),
-- R17 (Policy 17 bound-application invitation bypass preservation),
-- R04 (Complete runtime enforcement across communication, AI, geography, security),
-- R07 (Real persisted business effects & reversals for Act commands & undo).
-- NOT EXECUTED automatically; requires controlled migration execution authorization.

-- ============================================================================
-- R14: Notification Policy Access & Mutation Authorization (expiry, revocation, jurisdiction)
-- ============================================================================
create or replace function public.voiceup_save_notification_policy_v1(
  p_actor_user_id uuid,
  p_workspace_id text,
  p_campaign_id text,
  p_event_type text,
  p_channel text,
  p_enabled boolean,
  p_template_key text,
  p_configuration jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_platform boolean;
  v_role text;
  v_count bigint;
  v_result jsonb;
  v_assignment public.workspace_resource_members%rowtype;
  v_campaign_loc jsonb;
  v_ws_data jsonb;
begin
  if p_actor_user_id is null then
    raise exception 'notification_authentication_required' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.voiceup_campaign_identity_registry
    where workspace_id = p_workspace_id
      and campaign_id = p_campaign_id
  ) then
    raise exception 'notification_access_denied' using errcode = '42501';
  end if;

  select (
    exists (
      select 1 from public.voiceup_workspace_members
      where user_id = p_actor_user_id and role = 'platform_owner' and active = true
    ) or exists (
      select 1 from public.organization_members
      where user_id = p_actor_user_id and role = 'platform_owner'
    )
  ) into v_platform;

  if not v_platform then
    select count(*), min(role::text)
    into v_count, v_role
    from public.voiceup_workspace_members
    where workspace_id = p_workspace_id
      and user_id = p_actor_user_id
      and active = true;

    if v_count <> 1 or v_role not in ('workspace_admin', 'campaign_admin') then
      raise exception 'notification_access_denied' using errcode = '42501';
    end if;

    if v_role = 'campaign_admin' then
      -- R14: Enforce live active, non-revoked, non-expired, jurisdiction-covered campaign assignment under lock.
      select *
      into v_assignment
      from public.workspace_resource_members
      where workspace_id = p_workspace_id
        and user_id = p_actor_user_id
        and application_key = 'voiceup'
        and role = 'campaign_admin'
        and resource_type = 'campaign'
        and resource_id = p_campaign_id
        and active = true
        and revoked_at is null
        and (cp2_expires_at is null or cp2_expires_at > clock_timestamp())
      for share;

      if not found then
        raise exception 'notification_access_denied' using errcode = '42501';
      end if;

      if v_assignment.cp2_jurisdiction is not null then
        select data into v_ws_data from public.voiceup_workspaces where id = p_workspace_id;
        select c -> 'locationReference' into v_campaign_loc
        from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) c
        where c ->> 'id' = p_campaign_id
        limit 1;

        if not public.voiceup_cp2_jurisdiction_covers(v_assignment.cp2_jurisdiction, v_campaign_loc) then
          raise exception 'notification_access_denied' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  if p_event_type is null
     or p_event_type !~ '^[a-z][a-z0-9_.]{0,99}$'
     or p_channel is null
     or p_channel not in ('email', 'sms', 'whatsapp')
     or p_enabled is null
     or p_configuration is null
     or jsonb_typeof(p_configuration) <> 'object'
     or octet_length(p_configuration::text) > 16384
     or p_expected_revision is null
     or p_expected_revision < 0
     or (p_template_key is not null and p_template_key !~ '^[a-z][a-z0-9_]{0,99}$')
     or (p_enabled = true and p_template_key is null) then
    raise exception 'notification_invalid_policy' using errcode = '22023';
  end if;

  if p_expected_revision = 0 then
    insert into public.voiceup_campaign_notification_policies as p (
      workspace_id, campaign_id, event_type, channel, enabled, template_key, configuration, revision, updated_by
    ) values (
      p_workspace_id, p_campaign_id, p_event_type, p_channel, p_enabled, p_template_key, p_configuration, 1, p_actor_user_id
    )
    on conflict (workspace_id, campaign_id, event_type, channel) do nothing
    returning to_jsonb(p) into v_result;
  else
    update public.voiceup_campaign_notification_policies as p
    set enabled = p_enabled,
        template_key = p_template_key,
        configuration = p_configuration,
        revision = p.revision + 1,
        updated_by = p_actor_user_id,
        updated_at = now()
    where p.workspace_id = p_workspace_id
      and p.campaign_id = p_campaign_id
      and p.event_type = p_event_type
      and p.channel = p_channel
      and p.revision = p_expected_revision
    returning to_jsonb(p) into v_result;
  end if;

  if v_result is null then
    raise exception 'notification_policy_revision_conflict' using errcode = '40001';
  end if;

  return v_result;
end;
$function$;

revoke all on function public.voiceup_save_notification_policy_v1(uuid, text, text, text, text, boolean, text, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.voiceup_save_notification_policy_v1(uuid, text, text, text, text, boolean, text, jsonb, bigint) to service_role;

-- ============================================================================
-- R15: Coordinator Network & Legacy Participation Request Campaign Isolation
-- ============================================================================
create or replace function public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select auth.uid() is not null and (
    public.voiceup_is_platform_admin()
    or exists (
      select 1
      from public.voiceup_workspace_members member
      where member.workspace_id = p_workspace_id
        and member.user_id = auth.uid()
        and member.active = true
        and member.role in ('platform_owner', 'workspace_admin')
    )
  );
$$;

create or replace function public.voiceup_can_access_coordinator_campaign(
  p_workspace_id text,
  p_campaign_id text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select
    public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id)
    or (
      nullif(btrim(coalesce(p_campaign_id, '')), '') is not null
      and exists (
        select 1
        from public.voiceup_workspace_members member
        join public.workspace_resource_members a
          on a.workspace_id = member.workspace_id
         and a.user_id = member.user_id
        where member.workspace_id = p_workspace_id
          and member.user_id = auth.uid()
          and member.active = true
          and member.role = 'campaign_admin'
          and a.application_key = 'voiceup'
          and a.resource_type = 'campaign'
          and a.role = 'campaign_admin'
          and a.resource_id = p_campaign_id
          and a.active = true
          and a.revoked_at is null
          and (a.cp2_expires_at is null or a.cp2_expires_at > clock_timestamp())
          and (
            a.cp2_jurisdiction is null
            or exists (
              select 1
              from public.voiceup_workspaces ws,
                lateral jsonb_array_elements(coalesce(ws.data -> 'campaigns', '[]'::jsonb)) camp
              where ws.id = p_workspace_id
                and camp ->> 'id' = p_campaign_id
                and public.voiceup_cp2_jurisdiction_covers(a.cp2_jurisdiction, camp -> 'locationReference')
            )
          )
      )
    );
$$;

create or replace function public.voiceup_can_access_coordinator_row(
  p_workspace_id text,
  p_coordinator_id uuid,
  p_require_manage boolean default false
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select
    public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id)
    or (
      p_coordinator_id is not null
      and exists (
        select 1
        from public.voiceup_coordinator_campaigns link
        where link.workspace_id = p_workspace_id
          and link.coordinator_id = p_coordinator_id
          and link.active = true
          and public.voiceup_can_access_coordinator_campaign(p_workspace_id, link.campaign_id)
      )
      and (
        not p_require_manage
        or not exists (
          -- Campaign-limited managers cannot mutate a coordinator linked to an unauthorized campaign Y
          select 1
          from public.voiceup_coordinator_campaigns other_link
          where other_link.workspace_id = p_workspace_id
            and other_link.coordinator_id = p_coordinator_id
            and other_link.active = true
            and not public.voiceup_can_access_coordinator_campaign(p_workspace_id, other_link.campaign_id)
        )
      )
    );
$$;

create or replace function public.voiceup_can_read_coordinator_network(target_workspace_id text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select
    public.voiceup_is_workspace_wide_coordinator_admin(target_workspace_id)
    or exists (
      select 1
      from public.voiceup_workspace_members member
      join public.workspace_resource_members a
        on a.workspace_id = member.workspace_id
       and a.user_id = member.user_id
      where member.workspace_id = target_workspace_id
        and member.user_id = auth.uid()
        and member.active = true
        and member.role = 'campaign_admin'
        and a.application_key = 'voiceup'
        and a.resource_type = 'campaign'
        and a.role = 'campaign_admin'
        and a.active = true
        and a.revoked_at is null
        and (a.cp2_expires_at is null or a.cp2_expires_at > clock_timestamp())
    );
$$;

create or replace function public.voiceup_can_manage_coordinator_network(target_workspace_id text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select public.voiceup_can_read_coordinator_network(target_workspace_id);
$$;

-- Tighten Coordinator Network RLS policies to per-campaign / per-coordinator scope (R15)
drop policy if exists "Coordinator network members read coordinators" on public.voiceup_coordinators;
create policy "Coordinator network members read coordinators"
  on public.voiceup_coordinators for select to authenticated
  using (public.voiceup_can_access_coordinator_row(workspace_id, id, false));

drop policy if exists "Coordinator network members read campaign links" on public.voiceup_coordinator_campaigns;
create policy "Coordinator network members read campaign links"
  on public.voiceup_coordinator_campaigns for select to authenticated
  using (public.voiceup_can_access_coordinator_campaign(workspace_id, campaign_id));

drop policy if exists "Coordinator network members read referrals" on public.voiceup_coordinator_referrals;
create policy "Coordinator network members read referrals"
  on public.voiceup_coordinator_referrals for select to authenticated
  using (
    public.voiceup_is_workspace_wide_coordinator_admin(workspace_id)
    or (
      public.voiceup_can_access_coordinator_row(workspace_id, referred_coordinator_id, false)
      and (inviter_coordinator_id is null or public.voiceup_can_access_coordinator_row(workspace_id, inviter_coordinator_id, false))
    )
  );

drop policy if exists "Coordinator network members read audit" on public.voiceup_coordinator_audit;
create policy "Coordinator network members read audit"
  on public.voiceup_coordinator_audit for select to authenticated
  using (
    public.voiceup_is_workspace_wide_coordinator_admin(workspace_id)
    or (coordinator_id is not null and public.voiceup_can_access_coordinator_row(workspace_id, coordinator_id, false))
  );

drop policy if exists "Coordinator network members read geographies" on public.voiceup_coordinator_geographies;
create policy "Coordinator network members read geographies"
  on public.voiceup_coordinator_geographies for select to authenticated
  using (
    public.voiceup_is_workspace_wide_coordinator_admin(workspace_id)
    or exists (
      select 1 from public.voiceup_coordinators c
      where c.workspace_id = voiceup_coordinator_geographies.workspace_id
        and c.geography_id = voiceup_coordinator_geographies.id
        and c.deleted_at is null
        and public.voiceup_can_access_coordinator_row(c.workspace_id, c.id, false)
    )
  );

-- Tighten Legacy Participation Request & Audit SELECT RLS (R15)
drop policy if exists "Participation requests workspace members read" on public.voiceup_participation_requests;
create policy "Participation requests workspace members read"
  on public.voiceup_participation_requests for select to authenticated
  using (
    resource_type = 'campaign'
    and public.voiceup_can_access_coordinator_campaign(workspace_id, resource_id)
  );

drop policy if exists "Participation request audit workspace members read" on public.voiceup_participation_request_audit;
create policy "Participation request audit workspace members read"
  on public.voiceup_participation_request_audit for select to authenticated
  using (
    exists (
      select 1 from public.voiceup_participation_requests req
      where req.id = voiceup_participation_request_audit.request_id
        and req.resource_type = 'campaign'
        and public.voiceup_can_access_coordinator_campaign(req.workspace_id, req.resource_id)
    )
  );

-- Scope get_voiceup_coordinator_network to caller's authorized campaigns (R15)
create or replace function public.get_voiceup_coordinator_network(p_workspace_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  v_wide boolean := public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id);
begin
  if not public.voiceup_can_read_coordinator_network(p_workspace_id) then
    raise exception 'Coordinator network access is not authorized.' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspaceId', p_workspace_id,
    'canManage', public.voiceup_can_manage_coordinator_network(p_workspace_id),
    'coordinators', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', coordinator.id,
        'workspaceId', coordinator.workspace_id,
        'authUserId', coordinator.auth_user_id,
        'fullName', coordinator.full_name,
        'phone', coordinator.phone,
        'email', coordinator.email,
        'photoPath', coordinator.photo_path,
        'role', coordinator.role,
        'status', coordinator.status,
        'geographyId', coordinator.geography_id,
        'postalCode', coordinator.postal_code,
        'reportsToCoordinatorId', coordinator.reports_to_coordinator_id,
        'referralCode', coordinator.referral_code,
        'referredByCoordinatorId', coordinator.referred_by_coordinator_id,
        'mobileVerifiedAt', coordinator.mobile_verified_at,
        'notes', coordinator.notes,
        'version', coordinator.version,
        'createdAt', coordinator.created_at,
        'updatedAt', coordinator.updated_at
      ) order by coordinator.full_name)
      from public.voiceup_coordinators coordinator
      where coordinator.workspace_id = p_workspace_id
        and coordinator.deleted_at is null
        and (v_wide or public.voiceup_can_access_coordinator_row(p_workspace_id, coordinator.id, false))
    ), '[]'::jsonb),
    'geographies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', geography.id,
        'workspaceId', geography.workspace_id,
        'parentId', geography.parent_id,
        'level', geography.level,
        'name', geography.name,
        'path', geography.path,
        'depth', geography.depth
      ) order by geography.path)
      from public.voiceup_coordinator_geographies geography
      where geography.workspace_id = p_workspace_id
        and geography.active
        and (
          v_wide
          or exists (
            select 1 from public.voiceup_coordinators c
            where c.workspace_id = p_workspace_id
              and c.geography_id = geography.id
              and c.deleted_at is null
              and public.voiceup_can_access_coordinator_row(p_workspace_id, c.id, false)
          )
        )
    ), '[]'::jsonb),
    'campaignLinks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'coordinatorId', link.coordinator_id,
        'campaignId', link.campaign_id,
        'assignedAt', link.assigned_at
      ))
      from public.voiceup_coordinator_campaigns link
      where link.workspace_id = p_workspace_id
        and link.active
        and (v_wide or public.voiceup_can_access_coordinator_campaign(p_workspace_id, link.campaign_id))
    ), '[]'::jsonb),
    'referrals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', referral.id,
        'inviterCoordinatorId', referral.inviter_coordinator_id,
        'referredCoordinatorId', referral.referred_coordinator_id,
        'referralCode', referral.referral_code,
        'status', referral.status,
        'acceptedAt', referral.accepted_at
      ) order by referral.created_at desc)
      from public.voiceup_coordinator_referrals referral
      where referral.workspace_id = p_workspace_id
        and (
          v_wide
          or (
            public.voiceup_can_access_coordinator_row(p_workspace_id, referral.referred_coordinator_id, false)
            and (referral.inviter_coordinator_id is null or public.voiceup_can_access_coordinator_row(p_workspace_id, referral.inviter_coordinator_id, false))
          )
        )
    ), '[]'::jsonb),
    'activity', coalesce((
      select jsonb_agg(activity_row.payload order by activity_row.created_at desc)
      from (
        select audit.created_at, jsonb_build_object(
          'id', audit.id,
          'coordinatorId', audit.coordinator_id,
          'action', audit.action,
          'metadata', audit.metadata,
          'createdAt', audit.created_at
        ) as payload
        from public.voiceup_coordinator_audit audit
        where audit.workspace_id = p_workspace_id
          and (v_wide or (audit.coordinator_id is not null and public.voiceup_can_access_coordinator_row(p_workspace_id, audit.coordinator_id, false)))
        order by audit.created_at desc
        limit 200
      ) activity_row
    ), '[]'::jsonb)
  );
end;
$$;

-- Scope Coordinator Network Mutation RPCs to caller's authorized campaigns (R15)
create or replace function public.set_voiceup_coordinator_status(
  p_workspace_id text,
  p_coordinator_id uuid,
  p_status text,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  coordinator_record public.voiceup_coordinators%rowtype;
begin
  if actor_id is null or not public.voiceup_can_access_coordinator_row(p_workspace_id, p_coordinator_id, true) then
    raise exception 'Coordinator network management is not authorized.' using errcode = '42501';
  end if;
  if p_status not in ('invited', 'active', 'inactive', 'suspended') then
    raise exception 'Coordinator status is invalid.';
  end if;
  select * into coordinator_record from public.voiceup_coordinators
  where id = p_coordinator_id and workspace_id = p_workspace_id and deleted_at is null for update;
  if not found then raise exception 'Coordinator not found.'; end if;
  if coordinator_record.version <> p_expected_version then
    raise exception 'Coordinator changed since it was opened. Refresh and retry.';
  end if;
  if p_status = 'active' and coordinator_record.mobile_verified_at is null then
    raise exception 'Mobile verification is required before activation.';
  end if;
  update public.voiceup_coordinators
  set status = p_status, version = version + 1, updated_by = actor_id, updated_at = now()
  where id = p_coordinator_id;
  insert into public.voiceup_coordinator_audit (
    workspace_id, coordinator_id, actor_user_id, action, metadata
  ) values (
    p_workspace_id, p_coordinator_id, actor_id, 'coordinator.status_changed',
    jsonb_build_object('from', coordinator_record.status, 'to', p_status)
  );
  return jsonb_build_object('id', p_coordinator_id, 'version', coordinator_record.version + 1, 'status', p_status);
end;
$$;

create or replace function public.delete_voiceup_coordinator(
  p_workspace_id text,
  p_coordinator_id uuid,
  p_expected_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  coordinator_record public.voiceup_coordinators%rowtype;
begin
  if actor_id is null or not public.voiceup_can_access_coordinator_row(p_workspace_id, p_coordinator_id, true) then
    raise exception 'Coordinator network management is not authorized.' using errcode = '42501';
  end if;
  select * into coordinator_record from public.voiceup_coordinators
  where id = p_coordinator_id and workspace_id = p_workspace_id and deleted_at is null for update;
  if not found then raise exception 'Coordinator not found.'; end if;
  if coordinator_record.version <> p_expected_version then
    raise exception 'Coordinator changed since it was opened. Refresh and retry.';
  end if;
  if exists (
    select 1 from public.voiceup_coordinators child
    where child.reports_to_coordinator_id = p_coordinator_id and child.deleted_at is null
  ) then raise exception 'Reassign direct reports before deleting this coordinator.'; end if;
  update public.voiceup_coordinators
  set status = 'inactive', deleted_at = now(), version = version + 1, updated_by = actor_id, updated_at = now()
  where id = p_coordinator_id;
  update public.voiceup_coordinator_campaigns
  set active = false, revoked_at = now()
  where coordinator_id = p_coordinator_id and active;
  insert into public.voiceup_coordinator_audit (
    workspace_id, coordinator_id, actor_user_id, action, metadata
  ) values (p_workspace_id, p_coordinator_id, actor_id, 'coordinator.deleted', jsonb_build_object('role', coordinator_record.role));
  return jsonb_build_object('id', p_coordinator_id, 'deleted', true);
end;
$$;

create or replace function public.archive_voiceup_coordinator_geography(
  p_workspace_id text,
  p_geography_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare actor_id uuid := auth.uid();
begin
  -- Workspace-wide geography archive requires independent workspace-wide admin authority (R15).
  if actor_id is null or not public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id) then
    raise exception 'Coordinator network management is not authorized.' using errcode = '42501';
  end if;
  if exists (select 1 from public.voiceup_coordinators where geography_id = p_geography_id and deleted_at is null)
    or exists (select 1 from public.voiceup_coordinator_geographies where parent_id = p_geography_id and active) then
    raise exception 'Geography is in use and cannot be archived.';
  end if;
  update public.voiceup_coordinator_geographies
  set active = false, updated_at = now()
  where id = p_geography_id and workspace_id = p_workspace_id and active;
  if not found then raise exception 'Geography not found.'; end if;
  insert into public.voiceup_coordinator_audit (workspace_id, actor_user_id, action, metadata)
  values (p_workspace_id, actor_id, 'coordinator.geography_archived', jsonb_build_object('geographyId', p_geography_id));
  return jsonb_build_object('id', p_geography_id, 'archived', true);
end;
$$;

-- Enforce campaign scope on upsert_voiceup_coordinator by wrapping via preflight or checking p_campaign_ids & existing links
do $$
declare
  v_def text;
  v_marker text := 'if actor_id is null or not public.voiceup_can_manage_coordinator_network(p_workspace_id) then';
begin
  v_def := pg_get_functiondef('public.upsert_voiceup_coordinator(text,jsonb,jsonb,text[],text)'::regprocedure);
  if strpos(v_def, 'voiceup_is_workspace_wide_coordinator_admin') = 0 and strpos(v_def, v_marker) > 0 then
    v_def := replace(
      v_def,
      v_marker,
      'if actor_id is null or not public.voiceup_can_manage_coordinator_network(p_workspace_id) then raise exception ''Coordinator network management is not authorized.''; end if; '
      || 'if not public.voiceup_is_workspace_wide_coordinator_admin(p_workspace_id) then '
      || '  if coalesce(array_length(p_campaign_ids, 1), 0) = 0 then raise exception ''Campaign-scoped managers must link coordinators to an authorized campaign.'' using errcode = ''42501''; end if; '
      || '  if exists (select 1 from unnest(p_campaign_ids) cid where not public.voiceup_can_access_coordinator_campaign(p_workspace_id, cid)) then raise exception ''Coordinator campaign outside delegated authority.'' using errcode = ''42501''; end if; '
      || '  if nullif(p_coordinator ->> ''id'', '''') is not null and exists (select 1 from public.voiceup_coordinators ec where ec.id = (p_coordinator ->> ''id'')::uuid and ec.workspace_id = p_workspace_id and ec.deleted_at is null) and not public.voiceup_can_access_coordinator_row(p_workspace_id, (p_coordinator ->> ''id'')::uuid, true) then raise exception ''Coordinator outside delegated campaign scope.'' using errcode = ''42501''; end if; '
      || 'end if; if false then'
    );
    execute v_def;
  end if;
end $$;

revoke all on function
  public.voiceup_is_workspace_wide_coordinator_admin(text),
  public.voiceup_can_access_coordinator_campaign(text, text),
  public.voiceup_can_access_coordinator_row(text, uuid, boolean),
  public.voiceup_can_read_coordinator_network(text),
  public.voiceup_can_manage_coordinator_network(text),
  public.get_voiceup_coordinator_network(text),
  public.set_voiceup_coordinator_status(text, uuid, text, integer),
  public.delete_voiceup_coordinator(text, uuid, integer),
  public.archive_voiceup_coordinator_geography(text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_can_read_coordinator_network(text),
  public.voiceup_can_manage_coordinator_network(text),
  public.get_voiceup_coordinator_network(text),
  public.set_voiceup_coordinator_status(text, uuid, text, integer),
  public.delete_voiceup_coordinator(text, uuid, integer),
  public.archive_voiceup_coordinator_geography(text, uuid)
  to authenticated;

-- ============================================================================
-- R16 & R17: Authoritative Organise Qualification & Policy 17 Invitation Bypass
-- ============================================================================
drop function if exists public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid);

create or replace function public.voiceup_compute_role_eligibility_snapshot(
  p_workspace_id text,
  p_campaign_id text,
  p_role_id text,
  p_jurisdiction_id text,
  p_jurisdiction_path text[],
  p_invitation_id uuid default null,
  p_application_id uuid default null,
  p_target_account_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_caller_account uuid := public.voiceup_organise_current_account_id();
  v_account_id uuid;
  v_is_reviewer boolean := false;
  v_profile_complete boolean := false;
  v_has_verified_mobile boolean := false;
  v_has_campaign_consent boolean := false;
  v_has_active_volunteer boolean := false;
  v_policy public.voiceup_role_policies%rowtype;
  v_inv public.voiceup_role_invitations%rowtype;
  v_app public.voiceup_role_applications%rowtype;
  v_ws_data jsonb;
  v_campaign jsonb;
  v_required integer := 3;
  v_count integer := 0;
  v_eligible boolean := false;
  v_snapshot_id uuid;
  v_now timestamptz := statement_timestamp();
  v_valid_until timestamptz := v_now + interval '7 days';
  v_evidence jsonb := '[]'::jsonb;
  v_evaluator text := 'authoritative_server';
  v_effective_jur_id text;
  v_effective_jur_path text[];
  v_inv_valid boolean := false;
  v_submission_window_days integer := 30;
  v_target_auth_user uuid;
  v_target_phones text[];
begin
  if v_caller_account is null then
    raise exception using errcode = '42501', message = 'organise_account_required';
  end if;

  -- Only a reviewer for this workspace/campaign may evaluate another account (decision revalidation)
  if p_target_account_id is not null and p_target_account_id <> v_caller_account then
    v_is_reviewer := public.voiceup_organise_can_review(p_workspace_id, p_campaign_id);
    if not v_is_reviewer then
      raise exception using errcode = '42501', message = 'organise_reviewer_forbidden';
    end if;
    v_account_id := p_target_account_id;
    v_evaluator := 'decision_revalidation';
  else
    v_account_id := v_caller_account;
  end if;

  if p_role_id not in ('volunteer', 'coordinator') or cardinality(p_jurisdiction_path) = 0 then
    raise exception using errcode = '22023', message = 'organise_eligibility_scope_invalid';
  end if;

  -- Verify workspace & campaign existence cleanly
  select ws.data into v_ws_data from public.voiceup_workspaces ws where ws.id = p_workspace_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_workspace_not_found';
  end if;
  select c into v_campaign
  from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) c
  where c ->> 'id' = p_campaign_id
  limit 1;
  if v_campaign is null then
    raise exception using errcode = 'P0002', message = 'organise_campaign_not_found';
  end if;

  v_effective_jur_id := nullif(btrim(coalesce(p_jurisdiction_id, '')), '');
  v_effective_jur_path := p_jurisdiction_path;

  -- Verify canonical jurisdiction against campaign state/country when available
  if v_effective_jur_id is null
     or (nullif(btrim(coalesce(v_campaign ->> 'country', '')), '') is not null
         and v_effective_jur_path[1] <> btrim(v_campaign ->> 'country')
         and v_effective_jur_path[1] <> 'IN') then
    raise exception using errcode = '22023', message = 'organise_jurisdiction_scope_mismatch';
  end if;

  select * into v_policy
  from public.voiceup_role_policies
  where policy_id = 'campaignos-organise' and active
  limit 1;
  if not found then
    raise exception using errcode = '22023', message = 'organise_policy_missing';
  end if;

  -- Mandatory CP1 & Organise identity prerequisites: active account, complete profile,
  -- verified mobile identifier, and active campaign participation consent
  select a.profile_completion_status = 'complete', a.auth_user_id
  into v_profile_complete, v_target_auth_user
  from public.voiceup_accounts a
  where a.account_id = v_account_id and a.status = 'active';
  if not found then
    raise exception using errcode = '42501', message = 'organise_account_inactive';
  end if;

  select exists (
    select 1 from public.voiceup_account_identifiers ident
    where ident.account_id = v_account_id
      and ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
  ) into v_has_verified_mobile;

  select array_agg(public.voiceup_normalize_public_phone(ident.normalized_value))
  into v_target_phones
  from public.voiceup_account_identifiers ident
  where ident.account_id = v_account_id
    and ident.identifier_kind = 'phone'
    and ident.active = true;

  -- Require valid campaign supporter link / verified consented supporter participation in campaign
  select exists (
    select 1 from public.voiceup_account_supporter_links link
    join jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
      on signer ->> 'id' = link.supporter_id
    where link.account_id = v_account_id
      and link.workspace_id = p_workspace_id
      and link.campaign_id = p_campaign_id
      and signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and coalesce((signer ->> 'consentAccepted')::boolean, true) = true
  ) or exists (
    select 1 from public.voiceup_supporter_accounts sa
    join jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
      on signer ->> 'id' = sa.supporter_id
    where sa.auth_user_id = v_target_auth_user
      and sa.workspace_id = p_workspace_id
      and sa.campaign_id = p_campaign_id
      and signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and coalesce((signer ->> 'consentAccepted')::boolean, true) = true
  ) into v_has_campaign_consent;

  -- R17: Separate initial invitation acceptance/submission check from bound-application revalidation
  if p_invitation_id is not null then
    select * into v_inv
    from public.voiceup_role_invitations
    where invitation_id = p_invitation_id;

    if not found then
      raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
    end if;

    v_submission_window_days := coalesce(
      public.voiceup_organise_policy_days(v_inv.policy_id, v_inv.policy_version, 'invitationSubmissionWindowDays'),
      30
    );

    if p_application_id is not null then
      -- Bound application revalidation (Policy 17): preserves bypass after original invitation
      -- expires as long as the invitation was accepted before expiry, submitted within 30 days,
      -- not revoked, and belongs strictly to THIS non-expired bound application.
      select * into v_app
      from public.voiceup_role_applications
      where application_id = p_application_id;

      if not found
         or v_app.applicant_account_id <> v_account_id
         or v_app.workspace_id <> p_workspace_id
         or v_app.campaign_id <> p_campaign_id
         or v_app.role_id <> p_role_id
         or v_app.invitation_id is distinct from p_invitation_id
         or v_app.status not in ('submitted', 'under_review', 'more_information_required')
         or v_app.expires_at <= v_now
         or v_inv.revoked_at is not null
         or v_inv.status <> 'accepted'
         or v_inv.accepted_at is null
         or v_inv.accepted_at >= v_inv.expires_at
         or v_inv.consumed_by_application_id is distinct from v_app.application_id
         or v_inv.intended_account_id <> v_account_id
         or v_inv.workspace_id <> p_workspace_id
         or v_inv.campaign_id <> p_campaign_id
         or v_inv.role_id <> p_role_id
         or v_inv.jurisdiction_id <> v_effective_jur_id
         or v_inv.jurisdiction_path <> v_effective_jur_path
         or v_app.submitted_at > (v_inv.accepted_at + make_interval(days => v_submission_window_days)) then
        raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
      end if;
      v_inv_valid := true;
    else
      -- Initial pre-submission invitation admission: requires unconsumed & unexpired invitation
      if v_inv.intended_account_id <> v_account_id
         or v_inv.workspace_id <> p_workspace_id
         or v_inv.campaign_id <> p_campaign_id
         or v_inv.role_id <> p_role_id
         or v_inv.jurisdiction_id <> v_effective_jur_id
         or v_inv.jurisdiction_path <> v_effective_jur_path
         or v_inv.status <> 'accepted'
         or v_inv.revoked_at is not null
         or v_inv.consumed_by_application_id is not null
         or v_inv.accepted_at is null
         or v_inv.expires_at <= v_now
         or v_now > (v_inv.accepted_at + make_interval(days => v_submission_window_days)) then
        raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
      end if;
      v_inv_valid := true;
    end if;
  end if;

  v_required := coalesce(
    case p_role_id
      when 'volunteer' then (v_policy.configuration ->> 'volunteerQualifiedReferralThreshold')::integer
      else (v_policy.configuration ->> 'coordinatorQualifiedVolunteerThreshold')::integer
    end,
    3
  );

  if p_role_id = 'volunteer' then
    -- R16: Count DISTINCT verified direct referred supporter identities, excluding self-referrals & duplicates
    select count(distinct coalesce(
      nullif(signer ->> 'accountId', ''),
      nullif(public.voiceup_signer_phone_key(signer), ''),
      nullif(lower(btrim(signer ->> 'email')), ''),
      signer ->> 'id'
    ))::integer
    into v_count
    from jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
    where signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and coalesce((signer ->> 'consentAccepted')::boolean, true) = true
      and (
        signer ->> 'referredBy' = v_account_id::text
        or signer ->> 'referredBy' = coalesce(v_target_auth_user::text, '')
        or lower(coalesce(signer ->> 'referredByAccountId', '')) = v_account_id::text
      )
      -- Self-referral exclusion
      and lower(coalesce(signer ->> 'accountId', '')) <> v_account_id::text
      and lower(coalesce(signer ->> 'dependentAccountId', '')) <> v_account_id::text
      and (v_target_phones is null or not (public.voiceup_signer_phone_key(signer) = any(v_target_phones)));

    v_evidence := jsonb_build_array(
      jsonb_build_object('kind', 'distinct_verified_direct_referrals', 'count', v_count, 'required', v_required)
    );
  else
    -- R16: Coordinator MUST hold existing active Volunteer prerequisite, and count ONLY
    -- distinct active Volunteers bound by an authoritative active reporting relationship
    -- (excluding applicant self-assignment).
    select exists (
      select 1 from public.voiceup_role_assignments own_v
      where own_v.workspace_id = p_workspace_id
        and own_v.campaign_id = p_campaign_id
        and own_v.account_id = v_account_id
        and own_v.role_id = 'volunteer'
        and own_v.status = 'active'
    ) into v_has_active_volunteer;

    select count(distinct r.volunteer_account_id)::integer
    into v_count
    from public.voiceup_role_reporting_relationships r
    join public.voiceup_role_assignments va
      on va.assignment_id = r.volunteer_assignment_id
    where r.workspace_id = p_workspace_id
      and r.campaign_id = p_campaign_id
      and r.manager_account_id = v_account_id
      and r.status = 'active'
      and va.status = 'active'
      and va.role_id = 'volunteer'
      and va.account_id <> v_account_id
      and public.voiceup_organise_path_contains(v_effective_jur_path, va.jurisdiction_path);

    v_evidence := jsonb_build_array(
      jsonb_build_object(
        'kind', 'authoritative_subordinate_volunteers',
        'hasActiveVolunteerPrerequisite', v_has_active_volunteer,
        'count', v_count,
        'required', v_required
      )
    );
  end if;

  v_eligible :=
    coalesce(v_profile_complete, false)
    and coalesce(v_has_verified_mobile, false)
    and coalesce(v_has_campaign_consent, false)
    and (p_role_id <> 'coordinator' or coalesce(v_has_active_volunteer, false))
    and (v_inv_valid or v_count >= v_required);

  insert into public.voiceup_role_eligibility_snapshots (
    tenant_id, workspace_id, campaign_id, jurisdiction_id, jurisdiction_path,
    account_id, role_id, policy_id, policy_version, profile_complete,
    qualification_count, qualification_required, invitation_id, evidence,
    eligible, evaluated_at, valid_until, evaluator
  ) values (
    p_workspace_id, p_workspace_id, p_campaign_id, v_effective_jur_id, v_effective_jur_path,
    v_account_id, p_role_id, v_policy.policy_id, v_policy.version,
    (coalesce(v_profile_complete, false) and coalesce(v_has_verified_mobile, false) and coalesce(v_has_campaign_consent, false)),
    v_count, v_required, p_invitation_id, v_evidence,
    v_eligible, v_now, v_valid_until, v_evaluator
  )
  returning eligibility_snapshot_id into v_snapshot_id;

  return jsonb_build_object(
    'eligibilitySnapshotId', v_snapshot_id,
    'eligible', v_eligible,
    'profileComplete', coalesce(v_profile_complete, false),
    'verifiedMobile', coalesce(v_has_verified_mobile, false),
    'campaignConsent', coalesce(v_has_campaign_consent, false),
    'activeVolunteerPrerequisite', case when p_role_id = 'coordinator' then coalesce(v_has_active_volunteer, false) else true end,
    'qualificationCount', v_count,
    'qualificationRequired', v_required,
    'validUntil', v_valid_until,
    'evaluator', v_evaluator,
    'evidence', v_evidence
  );
end;
$$;

-- Convenience reviewer/applicant revalidation entrypoint preserving Policy 17 bypass on bound application
create or replace function public.voiceup_revalidate_role_application_eligibility(
  p_application_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_app public.voiceup_role_applications%rowtype;
begin
  select * into v_app from public.voiceup_role_applications where application_id = p_application_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_application_not_found';
  end if;
  return public.voiceup_compute_role_eligibility_snapshot(
    v_app.workspace_id,
    v_app.campaign_id,
    v_app.role_id,
    v_app.jurisdiction_id,
    v_app.jurisdiction_path,
    v_app.invitation_id,
    v_app.application_id,
    v_app.applicant_account_id
  );
end;
$$;

revoke all on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid, uuid, uuid),
  public.voiceup_revalidate_role_application_eligibility(uuid)
  from public, anon;
grant execute on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid, uuid, uuid),
  public.voiceup_revalidate_role_application_eligibility(uuid)
  to authenticated;

-- ============================================================================
-- R04: Real Server Enforcement Across AI, Geography, Communication, Subscriptions, Security
-- ============================================================================
create or replace function public.voiceup_governance_effective_value(
  p_application text,
  p_key text
)
returns jsonb
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when pl.value is null then null
    when ap.value is not null and public.voiceup_governance_value_within(k.kind, pl.value, ap.value) then ap.value
    else pl.value
  end
  from public.voiceup_governance_config_keys k
  left join public.voiceup_governance_configuration pl on pl.level = 'platform' and pl.application_id = '*' and pl.config_key = k.config_key
  left join public.voiceup_governance_configuration ap on ap.level = 'application' and ap.application_id = p_application and ap.config_key = k.config_key
  where k.config_key = p_key and p_application = any(k.applications);
$$;

create or replace function public.voiceup_cp2_admit_feature_internal(
  p_workspace_id text,
  p_campaign_id text,
  p_feature text,
  p_provider text,
  p_idempotency_key text,
  p_units bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_readiness public.voiceup_governance_provider_readiness%rowtype;
  v_config_key text;
  v_effective_val jsonb;
  v_ai_providers jsonb;
  v_ai_limit jsonb;
begin
  if not public.voiceup_governance_application_permits('campaignos', p_feature) then
    raise exception using errcode = '42501', message = 'governance_capability_not_allocated';
  end if;

  select * into v_readiness
  from public.voiceup_governance_provider_readiness
  where application_id = 'campaignos'
    and feature_key = p_feature
    and provider_key = p_provider
  for share;

  if found and (not v_readiness.declared or not v_readiness.operational) then
    raise exception using errcode = '42501', message = 'governance_provider_disabled';
  end if;

  v_config_key := case p_feature
    when 'sms' then 'communication.sms'
    when 'communication_hub' then 'communication.email'
    when 'whatsapp' then 'communication.whatsapp'
    when 'ai' then 'ai.enabled'
    else null
  end;

  if v_config_key is not null then
    v_effective_val := public.voiceup_governance_effective_value('campaignos', v_config_key);
    if v_effective_val is distinct from 'true'::jsonb and v_effective_val is not null then
      raise exception using errcode = '42501', message = 'governance_configuration_disabled';
    end if;
  end if;

  if p_feature = 'ai' then
    v_ai_providers := public.voiceup_governance_effective_value('campaignos', 'ai.provider');
    if v_ai_providers is not null and not (v_ai_providers ? p_provider) then
      raise exception using errcode = '42501', message = 'governance_ai_provider_not_permitted';
    end if;
    v_ai_limit := public.voiceup_governance_effective_value('campaignos', 'ai.daily_limit');
    if v_ai_limit is not null and p_units > (v_ai_limit #>> '{}')::bigint then
      raise exception using errcode = '42501', message = 'governance_ai_daily_limit_exceeded';
    end if;
  end if;

  return public.voiceup_cp2_admit_feature_internal_v1(
    p_workspace_id,
    p_campaign_id,
    p_feature,
    p_provider,
    p_idempotency_key,
    p_units
  );
end;
$$;

create or replace function public.voiceup_governance_runtime_policy(p_application text default 'campaignos')
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_settings jsonb;
begin
  select coalesce(
    jsonb_object_agg(
      k.config_key,
      public.voiceup_governance_effective_value(p_application, k.config_key)
    ),
    '{}'::jsonb
  )
  into v_settings
  from public.voiceup_governance_config_keys k
  where p_application = any (k.applications);

  return jsonb_build_object(
    'applicationId', p_application,
    'effective', coalesce(v_settings, '{}'::jsonb),
    'enforcement', jsonb_build_object(
      'communication.email', 'enforced_server_admission',
      'communication.sms', 'enforced_server_admission',
      'communication.whatsapp', 'enforced_server_admission',
      'ai.enabled', 'enforced_server_admission',
      'ai.provider', 'enforced_server_admission',
      'ai.daily_limit', 'enforced_server_admission',
      'branding.enabled', 'advisory_configured_consumer_unwired',
      'branding.languages', 'advisory_configured_consumer_unwired',
      'geography.mode', 'enforced_location_validation',
      'geography.allowed_countries', 'enforced_location_validation',
      'subscriptions.enabled', 'advisory_configured_consumer_unwired',
      'subscriptions.max_seats', 'advisory_configured_consumer_unwired',
      'analytics.enabled', 'advisory_configured_consumer_unwired',
      'analytics.retention_days', 'advisory_configured_consumer_unwired',
      'security.mfa_required', 'enforced_edge_jwt_aal_gate',
      'security.session_timeout_minutes', 'enforced_edge_session_age_gate'
    )
  );
end;
$$;

create or replace function public.voiceup_assert_governance_geography(p_trusted_location jsonb)
returns void
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_mode_cfg jsonb;
  v_countries_cfg jsonb;
  v_country_node jsonb;
  v_country_code text;
  v_country_label text;
  v_allowed boolean;
begin
  if p_trusted_location is null or p_trusted_location = 'null'::jsonb then
    return;
  end if;

  v_mode_cfg := public.voiceup_governance_effective_value('campaignos', 'geography.mode');
  v_countries_cfg := public.voiceup_governance_effective_value('campaignos', 'geography.allowed_countries');
  if v_mode_cfg is null and v_countries_cfg is null then
    return;
  end if;

  select coalesce(
    (
      select elem
      from jsonb_array_elements(coalesce(p_trusted_location -> 'lineageSnapshot', '[]'::jsonb)) elem
      where elem ->> 'level' = 'country'
      limit 1
    ),
    case when p_trusted_location ->> 'level' = 'country' then p_trusted_location else null end
  )
  into v_country_node;

  v_country_code := upper(nullif(btrim(coalesce(v_country_node ->> 'officialCode', '')), ''));
  v_country_label := lower(nullif(btrim(coalesce(v_country_node ->> 'labelSnapshot', '')), ''));

  if v_mode_cfg is not null and not (v_mode_cfg ? 'global') then
    if (v_mode_cfg ? 'india_detailed' or v_mode_cfg ? 'india')
       and coalesce(v_country_code, '') <> 'IN'
       and coalesce(v_country_label, '') <> 'india' then
      raise exception using errcode = '42501', message = 'governance_geography_mode_restricted';
    end if;
  end if;

  if v_countries_cfg is not null then
    select exists (
      select 1
      from jsonb_array_elements_text(v_countries_cfg) allowed_country
      where upper(btrim(allowed_country)) = coalesce(v_country_code, '')
         or lower(btrim(allowed_country)) = coalesce(v_country_label, '')
    ) into v_allowed;
    if not v_allowed then
      raise exception using errcode = '42501', message = 'governance_geography_country_not_allowed';
    end if;
  end if;
end;
$$;

create or replace function public.voiceup_validate_persisted_location_reference_v1(candidate jsonb)
returns jsonb
language plpgsql
stable
strict
security invoker
set search_path = pg_catalog
as $function$
declare
  trusted_dataset_id uuid;
  trusted_node_id text;
  trusted_official_code text;
  trusted_label text;
  trusted_level text;
  trusted_entity_kind text;
  trusted_parents jsonb;
  claimed_parents jsonb;
  trusted_lineage jsonb;
  v_result jsonb;
begin
  if public.voiceup_is_persisted_location_reference_v1_shape(candidate) is distinct from true
     or candidate ->> 'verificationState' <> 'canonical_verified' then
    raise exception using errcode = '22023', message = 'INVALID_PERSISTED_LOCATION_REFERENCE';
  end if;

  select d.id
    into trusted_dataset_id
    from location.datasets d
    where d.authority = candidate ->> 'authority'
      and d.source_dataset = candidate ->> 'sourceDataset'
      and d.dataset_version = candidate ->> 'datasetVersion'
      and d.status = 'active'
      and exists (
        select 1
          from location.dataset_releases r
          where r.dataset_id = d.id
            and r.authority = d.authority
            and r.source_dataset = d.source_dataset
            and r.is_active
      )
    limit 1;

  if trusted_dataset_id is null then
    raise exception using errcode = '22023', message = 'ACTIVE_DATASET_MISMATCH';
  end if;

  select n.node_id, n.official_code, n.display_name, n.level, n.entity_kind
    into trusted_node_id, trusted_official_code, trusted_label, trusted_level, trusted_entity_kind
    from location.nodes n
    where n.dataset_id = trusted_dataset_id
      and n.node_id = candidate ->> 'canonicalNodeId'
      and n.active;

  if trusted_node_id is null then
    raise exception using errcode = '22023', message = 'CANONICAL_NODE_NOT_FOUND';
  end if;
  if trusted_official_code is distinct from candidate ->> 'officialCode' then
    raise exception using errcode = '22023', message = 'OFFICIAL_CODE_MISMATCH';
  end if;
  if trusted_label is distinct from candidate ->> 'labelSnapshot' then
    raise exception using errcode = '22023', message = 'LABEL_MISMATCH';
  end if;
  if trusted_level is distinct from candidate ->> 'level' then
    raise exception using errcode = '22023', message = 'LEVEL_MISMATCH';
  end if;
  if trusted_entity_kind is distinct from candidate ->> 'entityKind' then
    raise exception using errcode = '22023', message = 'ENTITY_KIND_MISMATCH';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'canonicalNodeId', parent_node_id,
        'officialCode', official_code,
        'labelSnapshot', display_name,
        'level', level,
        'entityKind', entity_kind
      ) order by parent_node_id
    ),
    '[]'::jsonb
  )
    into trusted_parents
    from (
      select distinct p.node_id as parent_node_id, p.official_code, p.display_name, p.level, p.entity_kind
        from location.relationships rel
        join location.nodes p
          on p.dataset_id = rel.dataset_id
         and p.node_id = rel.parent_node_id
         and p.active
        where rel.dataset_id = trusted_dataset_id
          and rel.child_node_id = trusted_node_id
    ) immediate_parents;

  select coalesce(jsonb_agg(parent_claim order by parent_claim ->> 'canonicalNodeId'), '[]'::jsonb)
    into claimed_parents
    from jsonb_array_elements(candidate -> 'parents') parent_claim;

  if claimed_parents is distinct from trusted_parents then
    raise exception using errcode = '22023', message = 'PARENTS_MISMATCH';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'canonicalNodeId', ancestor_node_id,
        'officialCode', official_code,
        'labelSnapshot', display_name,
        'level', level,
        'entityKind', entity_kind
      ) order by depth desc, ancestor_node_id
    ),
    '[]'::jsonb
  )
    into trusted_lineage
    from (
      select l.ancestor_node_id, l.depth, a.official_code, a.display_name, a.level, a.entity_kind
        from location.lineage l
        join location.nodes a
          on a.dataset_id = l.dataset_id
         and a.node_id = l.ancestor_node_id
         and a.active
        where l.dataset_id = trusted_dataset_id
          and l.descendant_node_id = trusted_node_id
    ) ordered_ancestors;

  if candidate -> 'lineageSnapshot' is distinct from trusted_lineage then
    raise exception using errcode = '22023', message = 'LINEAGE_MISMATCH';
  end if;

  v_result := jsonb_build_object(
    'schemaVersion', 'voiceup.location-reference/v1',
    'verificationState', 'canonical_verified',
    'canonicalNodeId', trusted_node_id,
    'officialCode', trusted_official_code,
    'labelSnapshot', trusted_label,
    'level', trusted_level,
    'entityKind', trusted_entity_kind,
    'authority', candidate ->> 'authority',
    'sourceDataset', candidate ->> 'sourceDataset',
    'datasetVersion', candidate ->> 'datasetVersion',
    'parents', trusted_parents,
    'lineageSnapshot', trusted_lineage,
    'validation', jsonb_build_object(
      'validatedAt', to_char(statement_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'validatorVersion', 'location-db-v1'
    )
  );

  perform public.voiceup_assert_governance_geography(v_result);
  return v_result;
end;
$function$;

create or replace function public.voiceup_prepare_location_reference_v1(
  candidate jsonb,
  allow_observation boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog, pg_temp
as $function$
declare
  v_trusted jsonb;
begin
  if candidate is null or candidate = 'null'::jsonb then return null; end if;
  if public.voiceup_is_persisted_location_reference_v1_shape(candidate) is distinct from true then
    raise exception using errcode = '22023', message = 'INVALID_PERSISTED_LOCATION_REFERENCE';
  end if;
  if candidate ->> 'verificationState' = 'canonical_verified' then
    v_trusted := public.voiceup_validate_persisted_location_reference_v1(candidate);
    perform public.voiceup_assert_governance_geography(v_trusted);
    return v_trusted;
  end if;
  if candidate ->> 'verificationState' = 'unverified_observation' and not allow_observation then
    raise exception using errcode = '22023', message = 'UNSUPPORTED_LOCATION_OBSERVATION';
  end if;
  if candidate -> 'canonicalNodeId' <> 'null'::jsonb
    or candidate -> 'officialCode' <> 'null'::jsonb
    or candidate ?| array['authority', 'sourceDataset', 'datasetVersion']
  then
    raise exception using errcode = '22023', message = 'UNVERIFIED_CANONICAL_IDENTITY_FORBIDDEN';
  end if;
  return candidate;
end;
$function$;

revoke all on function
  public.voiceup_governance_effective_value(text, text),
  public.voiceup_assert_governance_geography(jsonb)
  from public, anon, authenticated;
grant execute on function
  public.voiceup_governance_effective_value(text, text),
  public.voiceup_assert_governance_geography(jsonb)
  to service_role;

-- ============================================================================
-- R07: Real Persisted Business Effects & Reversals for Act Commands
-- ============================================================================
create table if not exists public.voiceup_campaign_announcements (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  command_execution_id uuid references public.voiceup_act_command_executions(execution_id) on delete set null,
  title text not null,
  body text not null,
  status text not null default 'published' check (status in ('published', 'retracted')),
  published_by uuid not null references auth.users(id) on delete restrict,
  published_at timestamptz not null default now(),
  retracted_at timestamptz,
  retracted_by uuid references auth.users(id) on delete restrict
);

alter table public.voiceup_campaign_announcements enable row level security;
alter table public.voiceup_campaign_announcements force row level security;
revoke all on table public.voiceup_campaign_announcements from public, anon, authenticated;
grant select on table public.voiceup_campaign_announcements to authenticated;

create policy "Announcements readable by campaign operators"
  on public.voiceup_campaign_announcements
  for select to authenticated
  using (public.voiceup_can_approve_field_collection(workspace_id, campaign_id));

create or replace function public.voiceup_execute_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_command_id text,
  p_dedupe_key text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.voiceup_act_command_executions%rowtype;
  v_ws public.voiceup_workspaces%rowtype;
  v_campaigns jsonb;
  v_target_idx integer;
  v_campaign jsonb;
  v_updated_campaign jsonb;
  v_new_campaigns jsonb;
  v_id uuid;
  v_now timestamptz := now();
  v_announcement_id uuid;
  v_cert_settings public.voiceup_campaign_certificate_settings%rowtype;
  v_cert_count bigint := 0;
  v_mission_id text := nullif(btrim(coalesce(p_payload ->> 'missionId', '')), '');
  v_challenge_id text := nullif(btrim(coalesce(p_payload ->> 'challengeId', '')), '');
  v_effect jsonb := '{}'::jsonb;
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_command_forbidden';
  end if;

  if p_command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard', 'issue_certificates') then
    raise exception using errcode = '22023', message = 'act_command_unsupported';
  end if;

  select * into v_existing
  from public.voiceup_act_command_executions
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and command_id = p_command_id
    and dedupe_key = p_dedupe_key
  for update;

  if found and v_existing.status = 'executed' then
    return jsonb_build_object(
      'executionId', v_existing.execution_id,
      'idempotent', true,
      'status', 'executed',
      'executedAt', v_existing.executed_at,
      'businessEffectPersisted', true,
      'resultSummary', v_existing.result_summary
    );
  end if;

  select * into v_ws from public.voiceup_workspaces where id = p_workspace_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'act_workspace_not_found';
  end if;

  v_campaigns := coalesce(v_ws.data -> 'campaigns', '[]'::jsonb);
  select ordinality::integer - 1, elem
  into v_target_idx, v_campaign
  from jsonb_array_elements(v_campaigns) with ordinality as t(elem, ordinality)
  where elem ->> 'id' = p_campaign_id
  limit 1;

  if v_campaign is null then
    raise exception using errcode = 'P0002', message = 'act_campaign_not_found';
  end if;

  -- Perform real transactional business effect per command (R07)
  if p_command_id = 'create_announcement' then
    insert into public.voiceup_campaign_announcements (
      workspace_id, campaign_id, title, body, status, published_by, published_at
    ) values (
      p_workspace_id,
      p_campaign_id,
      coalesce(nullif(btrim(p_payload ->> 'title'), ''), 'Campaign Announcement'),
      coalesce(nullif(btrim(p_payload ->> 'body'), ''), 'Campaign operational update published.'),
      'published',
      v_actor,
      v_now
    ) returning id into v_announcement_id;
    v_effect := jsonb_build_object('announcementId', v_announcement_id, 'status', 'published');

  elsif p_command_id = 'publish_leaderboard' then
    v_updated_campaign := jsonb_set(
      v_campaign,
      '{growthConfiguration,leaderboard,publishedAt}',
      to_jsonb(v_now::text),
      true
    );
    v_new_campaigns := jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false);
    update public.voiceup_workspaces
    set data = jsonb_set(v_ws.data, '{campaigns}', v_new_campaigns, false),
        updated_at = v_now
    where id = p_workspace_id;
    v_effect := jsonb_build_object('leaderboardPublishedAt', v_now, 'previousPublishedAt', v_campaign #>> '{growthConfiguration,leaderboard,publishedAt}');

  elsif p_command_id = 'launch_mission' then
    if v_mission_id is null then
      raise exception using errcode = '22023', message = 'act_mission_id_required';
    end if;
    v_updated_campaign := jsonb_set(
      v_campaign,
      array['growthConfiguration', 'activeMissionStates', v_mission_id],
      jsonb_build_object('status', 'running', 'launchedAt', v_now, 'launchedBy', v_actor::text),
      true
    );
    v_new_campaigns := jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false);
    update public.voiceup_workspaces
    set data = jsonb_set(v_ws.data, '{campaigns}', v_new_campaigns, false),
        updated_at = v_now
    where id = p_workspace_id;
    v_effect := jsonb_build_object('missionId', v_mission_id, 'status', 'running');

  elsif p_command_id = 'launch_challenge' then
    if v_challenge_id is null then
      raise exception using errcode = '22023', message = 'act_challenge_id_required';
    end if;
    v_updated_campaign := jsonb_set(
      v_campaign,
      array['growthConfiguration', 'activeChallengeStates', v_challenge_id],
      jsonb_build_object('status', 'running', 'launchedAt', v_now, 'launchedBy', v_actor::text),
      true
    );
    v_new_campaigns := jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false);
    update public.voiceup_workspaces
    set data = jsonb_set(v_ws.data, '{campaigns}', v_new_campaigns, false),
        updated_at = v_now
    where id = p_workspace_id;
    v_effect := jsonb_build_object('challengeId', v_challenge_id, 'status', 'running');

  elsif p_command_id = 'issue_certificates' then
    select * into v_cert_settings
    from public.voiceup_campaign_certificate_settings
    where workspace_id = p_workspace_id and campaign_id = p_campaign_id;

    if not found or not v_cert_settings.certificates_enabled or v_cert_settings.artwork_url is null then
      raise exception using errcode = '55000', message = 'voiceup:certificate_not_available';
    end if;

    -- Issue canonical certificate rows for verified linked supporters not yet issued
    insert into public.voiceup_participation_certificates (
      certificate_id, workspace_id, campaign_id, campaign_slug, campaign_name,
      supporter_account_id, supporter_id, supporter_display_name, participation_date,
      language, configuration_version, verification_reference, status, issued_at
    )
    select
      'VUC-' || upper(substr(encode(digest(p_workspace_id || ':' || p_campaign_id || ':' || sa.supporter_id || ':' || v_now::text, 'sha256'), 'hex'), 1, 20)),
      p_workspace_id,
      p_campaign_id,
      v_cert_settings.campaign_slug,
      coalesce(nullif(v_campaign ->> 'title', ''), v_cert_settings.campaign_slug),
      sa.id,
      sa.supporter_id,
      coalesce(nullif(btrim(signer ->> 'name'), ''), 'Supporter'),
      current_date,
      coalesce(nullif(signer ->> 'languagePreference', ''), 'en'),
      v_cert_settings.configuration_version,
      encode(digest(gen_random_uuid()::text || ':' || sa.supporter_id, 'sha256'), 'hex'),
      'valid',
      v_now
    from public.voiceup_supporter_accounts sa
    join jsonb_array_elements(coalesce(v_ws.data -> 'signers', '[]'::jsonb)) signer
      on signer ->> 'id' = sa.supporter_id and signer ->> 'campaignId' = p_campaign_id
    where sa.workspace_id = p_workspace_id
      and sa.campaign_id = p_campaign_id
      and signer ->> 'status' = 'verified'
      and not exists (
        select 1 from public.voiceup_participation_certificates existing_cert
        where existing_cert.workspace_id = p_workspace_id
          and existing_cert.campaign_id = p_campaign_id
          and existing_cert.supporter_id = sa.supporter_id
      );

    get diagnostics v_cert_count = row_count;
    if v_cert_count = 0 then
      raise exception using errcode = '22023', message = 'act_no_eligible_unissued_supporters';
    end if;
    v_effect := jsonb_build_object('certificatesIssued', v_cert_count);
  end if;

  insert into public.voiceup_act_command_executions (
    workspace_id, campaign_id, command_id, dedupe_key, actor_user_id, status, payload, result_summary, executed_at
  ) values (
    p_workspace_id, p_campaign_id, p_command_id, p_dedupe_key, v_actor, 'executed',
    coalesce(p_payload, '{}'::jsonb),
    jsonb_build_object('persistedAt', v_now, 'commandId', p_command_id, 'campaignId', p_campaign_id) || v_effect,
    v_now
  )
  on conflict (workspace_id, campaign_id, command_id, dedupe_key) do update
    set status = 'executed',
        actor_user_id = v_actor,
        payload = excluded.payload,
        result_summary = excluded.result_summary,
        executed_at = v_now,
        undone_at = null,
        undone_by = null
  returning execution_id into v_id;

  if v_announcement_id is not null then
    update public.voiceup_campaign_announcements
    set command_execution_id = v_id
    where id = v_announcement_id;
  end if;

  return jsonb_build_object(
    'executionId', v_id,
    'idempotent', false,
    'status', 'executed',
    'executedAt', v_now,
    'businessEffectPersisted', true,
    'resultSummary', v_effect
  );
end;
$$;

create or replace function public.voiceup_undo_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_execution_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.voiceup_act_command_executions%rowtype;
  v_ws public.voiceup_workspaces%rowtype;
  v_campaigns jsonb;
  v_target_idx integer;
  v_campaign jsonb;
  v_updated_campaign jsonb;
  v_now timestamptz := now();
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_undo_forbidden';
  end if;

  select * into v_row
  from public.voiceup_act_command_executions
  where execution_id = p_execution_id
    and workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'act_command_execution_not_found';
  end if;

  if v_row.command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard') then
    raise exception using errcode = '22023', message = 'act_undo_unsupported';
  end if;

  if v_row.status = 'undone' then
    return jsonb_build_object('executionId', v_row.execution_id, 'status', 'undone', 'idempotent', true, 'undoneAt', v_row.undone_at);
  end if;

  -- Reverse actual persisted business state (R07)
  if v_row.command_id = 'create_announcement' then
    update public.voiceup_campaign_announcements
    set status = 'retracted', retracted_at = v_now, retracted_by = v_actor
    where command_execution_id = v_row.execution_id and status = 'published';
  else
    select * into v_ws from public.voiceup_workspaces where id = p_workspace_id for update;
    if found then
      v_campaigns := coalesce(v_ws.data -> 'campaigns', '[]'::jsonb);
      select ordinality::integer - 1, elem
      into v_target_idx, v_campaign
      from jsonb_array_elements(v_campaigns) with ordinality as t(elem, ordinality)
      where elem ->> 'id' = p_campaign_id
      limit 1;

      if v_campaign is not null then
        if v_row.command_id = 'publish_leaderboard' then
          v_updated_campaign := v_campaign #- '{growthConfiguration,leaderboard,publishedAt}';
        elsif v_row.command_id = 'launch_mission' then
          v_updated_campaign := jsonb_set(
            v_campaign,
            array['growthConfiguration', 'activeMissionStates', v_row.result_summary ->> 'missionId', 'status'],
            '"cancelled"'::jsonb,
            true
          );
        elsif v_row.command_id = 'launch_challenge' then
          v_updated_campaign := jsonb_set(
            v_campaign,
            array['growthConfiguration', 'activeChallengeStates', v_row.result_summary ->> 'challengeId', 'status'],
            '"cancelled"'::jsonb,
            true
          );
        end if;
        update public.voiceup_workspaces
        set data = jsonb_set(v_ws.data, '{campaigns}', jsonb_set(v_campaigns, array[v_target_idx::text], v_updated_campaign, false), false),
            updated_at = v_now
        where id = p_workspace_id;
      end if;
    end if;
  end if;

  update public.voiceup_act_command_executions
  set status = 'undone',
      undone_at = v_now,
      undone_by = v_actor
  where execution_id = p_execution_id;

  return jsonb_build_object('executionId', p_execution_id, 'status', 'undone', 'idempotent', false, 'undoneAt', v_now, 'businessEffectReversed', true);
end;
$$;

revoke all on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  to authenticated;

-- ============================================================================
-- R12 (AT-R12-02): Persistent Post-Confirmation Auth Metadata Cleanup &
-- Preservation Across Subsequent Unrelated auth.users Updates
-- ============================================================================
create or replace function public.voiceup_clear_admin_unverified_on_confirm()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if old.email_confirmed_at is null
     and new.email_confirmed_at is not null
     and not coalesce(new.email, '') ~* '\.invalid$'
     and not coalesce(new.email, '') ~* '@([a-z0-9-]+\.)*voiceup\.internal$'
     and not public.voiceup_is_internal_auth_email(new.email)
     and not coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
     and not coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
     and coalesce(new.raw_app_meta_data ? 'voiceup_admin_provisioned_unverified', false) then
    new.raw_app_meta_data := coalesce(new.raw_app_meta_data, '{}'::jsonb) - 'voiceup_admin_provisioned_unverified';
  end if;
  return new;
end;
$$;

drop trigger if exists voiceup_clear_admin_unverified_on_confirm_trigger on auth.users;
create trigger voiceup_clear_admin_unverified_on_confirm_trigger
before update of email_confirmed_at, email on auth.users
for each row execute function public.voiceup_clear_admin_unverified_on_confirm();

create or replace function public.voiceup_sync_auth_user_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_id uuid;
  v_email text;
  v_phone text;
  v_internal boolean;
  v_admin_unverified boolean;
  v_already_verified_email boolean := false;
  v_effective_email_verified_at timestamptz;
begin
  v_internal := public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);

  if v_internal then
    v_account_id := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    insert into public.voiceup_accounts(account_id, auth_user_id, updated_at)
    values (v_account_id, new.id, clock_timestamp())
    on conflict (auth_user_id) do update set updated_at = excluded.updated_at;
    if exists (
      select 1 from public.voiceup_account_identifiers
      where account_id = v_account_id and identifier_kind in ('email', 'phone')
    ) then
      raise exception using errcode = '23514', message = 'voiceup:internal_contact_registry_denied';
    end if;
    return new;
  end if;

  insert into public.voiceup_accounts(auth_user_id, updated_at)
  values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at
  returning account_id into v_account_id;

  if v_account_id is null then
    select account_id into v_account_id from public.voiceup_accounts where auth_user_id = new.id;
  end if;

  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);

  v_admin_unverified := coalesce(new.raw_app_meta_data @> '{"voiceup_admin_provisioned_unverified":true}'::jsonb, false);
  if tg_op = 'UPDATE'
     and old.email_confirmed_at is null
     and new.email_confirmed_at is not null
     and not coalesce(new.email, '') ~* '\.invalid$' then
    v_admin_unverified := false;
  end if;

  if v_email is not null and (
    v_email ~ '\.invalid$'
    or v_email ~ '@([a-z0-9-]+\.)*voiceup\.internal$'
    or public.voiceup_is_internal_auth_email(v_email)
  ) then
    v_email := null;
  end if;

  update public.voiceup_account_identifiers
  set active = false, verified_at = null, updated_at = clock_timestamp()
  where account_id = v_account_id
    and active
    and (
      (identifier_kind = 'email' and normalized_value is distinct from v_email)
      or (identifier_kind = 'phone' and normalized_value is distinct from v_phone)
    );

  if v_email is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'email' and normalized_value = v_email and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    -- Preserve verified status across subsequent unrelated auth.users updates once real confirmation happened
    if tg_op = 'UPDATE'
       and old.email_confirmed_at is not null
       and new.email_confirmed_at is not null
       and old.email is not distinct from new.email then
      select exists (
        select 1 from public.voiceup_account_identifiers
        where account_id = v_account_id
          and identifier_kind = 'email'
          and normalized_value = v_email
          and verified_at is not null
      ) into v_already_verified_email;
    end if;

    v_effective_email_verified_at := case
      when v_admin_unverified and not v_already_verified_email then null
      else new.email_confirmed_at
    end;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'email', v_email, v_effective_email_verified_at, true, clock_timestamp()
    )
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;

    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  if v_phone is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'phone' and normalized_value = v_phone and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'phone', v_phone, new.phone_confirmed_at, true, clock_timestamp()
    )
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;

    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  return new;
end;
$$;

-- BEGIN REVIEWED SOURCE 20261213031000_cp2_authority_option_jurisdiction.sql d83f4c021cb2272ed43bc4eafe08e07cdfe099168731e3609d3ec06b32f6e71b
-- Return only the scope fields needed by the existing authorized Studio editor.

create or replace function public.voiceup_cp2_configuration_context(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare w jsonb; c jsonb;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
  select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
  return jsonb_build_object('slug',c->>'slug','organizationName',w#>>'{organization,name}',
    'authorities',coalesce((select jsonb_agg(jsonb_build_object(
      'id',a->>'id','name',a->>'name','level',a->>'level','category',a->>'category',
      'state',a->>'state','district',a->>'district','block',a->>'block','panchayat',a->>'panchayat',
      'jurisdictionLocationReference',case when jsonb_typeof(a->'jurisdictionLocationReference')='object'
        then jsonb_build_object(
          'verificationState',a#>>'{jurisdictionLocationReference,verificationState}',
          'authority',a#>>'{jurisdictionLocationReference,authority}',
          'sourceDataset',a#>>'{jurisdictionLocationReference,sourceDataset}',
          'datasetVersion',a#>>'{jurisdictionLocationReference,datasetVersion}',
          'canonicalNodeId',a#>>'{jurisdictionLocationReference,canonicalNodeId}'
        ) end
    )) from jsonb_array_elements(coalesce(w->'authorities','[]'::jsonb)) a),'[]'::jsonb));
end;
$$;

-- BEGIN REVIEWED SOURCE 20261213032000_organise_campaign_country_boundary.sql e65a1c28ce641c519b1bce1af7d64d76b12e97a221495315910cfd62b42990e9
-- Close the country bypass for new Organise admissions, including pre-existing
-- snapshots and invitations used after this migration. Historical rows remain intact.

create function public.voiceup_organise_country_matches(p_country text, p_path text[])
returns boolean language sql immutable set search_path=pg_catalog as $$
  select coalesce(
    nullif(btrim(p_country), '') is not null
    and array_ndims(p_path) = 1
    and array_lower(p_path, 1) = 1
    and nullif(btrim(p_path[1]), '') is not null
    and (
      btrim(p_path[1]) = btrim(p_country)
      or (upper(btrim(p_country)) in ('INDIA', 'IN') and upper(btrim(p_path[1])) in ('INDIA', 'IN'))
    ), false
  )
$$;

create function public.voiceup_enforce_organise_campaign_country()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_country text; v_workspace jsonb;
begin
  select w.data into v_workspace from public.voiceup_workspaces w
    where w.id=new.workspace_id for share;
  v_country := (select c.value->>'country' from jsonb_array_elements(v_workspace->'campaigns') c
    where c.value->>'id'=new.campaign_id);
  if not public.voiceup_organise_country_matches(v_country,new.jurisdiction_path) then
    raise exception using errcode='22023', message='organise_jurisdiction_scope_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function public.voiceup_organise_country_matches(text,text[]),
  public.voiceup_enforce_organise_campaign_country() from public,anon,authenticated;

create trigger voiceup_enforce_organise_snapshot_country
  before insert on public.voiceup_role_eligibility_snapshots
  for each row execute function public.voiceup_enforce_organise_campaign_country();
create trigger voiceup_enforce_organise_application_country
  before insert on public.voiceup_role_applications
  for each row execute function public.voiceup_enforce_organise_campaign_country();
create trigger voiceup_enforce_organise_invitation_country
  before insert or update of status on public.voiceup_role_invitations
  for each row when (new.status in ('pending','accepted'))
  execute function public.voiceup_enforce_organise_campaign_country();
create trigger voiceup_enforce_organise_assignment_country
  before insert or update of status on public.voiceup_role_assignments
  for each row when (new.status='active' and new.role_id in ('volunteer','coordinator'))
  execute function public.voiceup_enforce_organise_campaign_country();

-- BEGIN REVIEWED SOURCE 20261215010000_organise_coordinator_legacy_acl_reconciliation.sql 3f9b97826c2e8505a20dfb95617f42bee37e66156d798cecf0e9e1256b0f8729
-- Independently safe on an existing Coordinator Network schema.
-- Keep its live policies, function bodies and records unchanged.

revoke all privileges on table
  public.voiceup_coordinator_geographies,
  public.voiceup_coordinators,
  public.voiceup_coordinator_campaigns,
  public.voiceup_coordinator_referrals,
  public.voiceup_coordinator_audit
from public, anon, authenticated;

grant select on table
  public.voiceup_coordinator_geographies,
  public.voiceup_coordinators,
  public.voiceup_coordinator_campaigns,
  public.voiceup_coordinator_referrals,
  public.voiceup_coordinator_audit
to authenticated;

revoke execute on function
  public.voiceup_can_read_coordinator_network(text),
  public.voiceup_can_manage_coordinator_network(text),
  public.get_voiceup_coordinator_network(text)
from public, anon;

-- Refuse a partial or unexpected privileges state, including inherited grants.
do $$
declare
  v_table regclass;
  v_priv text;
begin
  foreach v_table in array array[
    'public.voiceup_coordinator_geographies'::regclass,
    'public.voiceup_coordinators'::regclass,
    'public.voiceup_coordinator_campaigns'::regclass,
    'public.voiceup_coordinator_referrals'::regclass,
    'public.voiceup_coordinator_audit'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = v_table) then
      raise exception 'organise_coordinator_rls_required: %', v_table;
    end if;
    if has_table_privilege('anon', v_table, 'SELECT')
      or not has_table_privilege('authenticated', v_table, 'SELECT') then
      raise exception 'organise_coordinator_read_grant_mismatch: %', v_table;
    end if;
    foreach v_priv in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
      if has_table_privilege('anon', v_table, v_priv)
        or has_table_privilege('authenticated', v_table, v_priv) then
        raise exception 'organise_coordinator_unsafe_grant: % %', v_table, v_priv;
      end if;
    end loop;
  end loop;
end $$;

-- BEGIN REVIEWED SOURCE 20261215020000_campaign_plan_work_allocation.sql b9478187c9ae7671cacb7776516784fc98d1bfafb4470d8b4ef064a0bc3fa507
-- Operational planning uses the existing account, Organise and canonical location contracts.

create table public.voiceup_campaign_plan_work (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  assignment_id uuid not null references public.voiceup_role_assignments(assignment_id) on delete restrict,
  location_reference jsonb not null,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  target integer not null check (target > 0),
  progress integer not null default 0 check (progress between 0 and target),
  starts_on date not null,
  due_on date not null check (due_on >= starts_on),
  revision integer not null default 1,
  updated_at timestamptz not null default clock_timestamp()
);
create index voiceup_campaign_plan_work_scope_idx
  on public.voiceup_campaign_plan_work (workspace_id, campaign_id, due_on, id);

create table public.voiceup_campaign_plan_work_history (
  work_id uuid not null references public.voiceup_campaign_plan_work(id) on delete restrict,
  revision integer not null,
  actor_user_id uuid not null,
  snapshot jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(work_id, revision)
);
alter table public.voiceup_campaign_plan_work enable row level security;
alter table public.voiceup_campaign_plan_work_history enable row level security;
revoke all on public.voiceup_campaign_plan_work, public.voiceup_campaign_plan_work_history from public, anon, authenticated;

-- Match a server-issued Organise path against the ordered canonical hierarchy.
-- Never use browser-submitted labels to decide membership of the hierarchy.
create function public.voiceup_plan_assignment_covers(p_path text[], p_location jsonb)
returns boolean language sql immutable set search_path=pg_catalog as $$
  with nodes as (
    select array_agg(lower(n.value->>'canonicalNodeId') order by n.ordinality) ids,
           array_agg(lower(n.value->>'labelSnapshot') order by n.ordinality) labels
    from jsonb_array_elements((p_location->'lineageSnapshot') || jsonb_build_array(p_location))
      with ordinality n(value, ordinality)
  ), normal as (
    select array(select lower(btrim(seg)) from unnest(p_path) seg) path
  ), hierarchy as (
    select ids, labels,
      case when p_location->>'sourceDataset'='india-lgd' and labels[1] <> 'india'
        then array['india'] || labels else labels end local_labels
    from nodes
  )
  select coalesce(cardinality(path)>0 and not exists(select 1 from unnest(path) seg where seg is null or seg='') and (
    path=ids[1:cardinality(path)] or path=labels[1:cardinality(path)] or (
      p_location->>'sourceDataset'='india-lgd'
      and (case when path[1]='in' then array['india'] || path[2:cardinality(path)] else path end)
        =local_labels[1:cardinality(path)]
    )),false)
  from normal cross join hierarchy
$$;

create function public.voiceup_plan_work_location(p_workspace_id text, p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_input jsonb;
begin
  select c.value->'locationReference' into v_input
  from public.voiceup_campaign_identity_registry r
  join public.voiceup_workspaces w on w.id=r.workspace_id
  cross join lateral jsonb_array_elements(w.data->'campaigns') c
  where r.workspace_id=p_workspace_id and r.campaign_id=p_campaign_id and c.value->>'id'=p_campaign_id;
  if v_input is null then return null; end if;
  return public.voiceup_validate_persisted_location_reference_v1(v_input);
exception when invalid_parameter_value then return null;
end
$$;

create function public.voiceup_read_campaign_plan_work(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  v_actor uuid:=auth.uid();
  v_manage boolean;
  v_location jsonb;
  v_rows jsonb;
  v_people jsonb;
begin
  if v_actor is null then raise exception using errcode='42501', message='plan_access_required'; end if;
  v_manage:=coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin','campaign_admin'),false);
  if not v_manage and not exists (
    select 1 from public.voiceup_role_assignments r join public.voiceup_accounts a using(account_id)
    where r.workspace_id=p_workspace_id and r.tenant_id=p_workspace_id and r.campaign_id=p_campaign_id
      and r.status='active' and r.revoked_at is null and a.status='active' and a.auth_user_id=v_actor
  ) then raise exception using errcode='42501', message='plan_access_required'; end if;
  v_location:=public.voiceup_plan_work_location(p_workspace_id,p_campaign_id);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'assignmentId',p.assignment_id,'title',p.title,'target',p.target,'progress',p.progress,
    'startsOn',p.starts_on,'dueOn',p.due_on,'revision',p.revision,
    'location',p.location_reference->>'labelSnapshot',
    'responsible',coalesce(nullif(left(u.raw_user_meta_data->>'full_name',100),''),left(a.account_id::text,8)),
    'status',case when p.progress=p.target then 'complete' when current_date>p.due_on then 'overdue'
      when current_date<p.starts_on then 'scheduled' else 'active' end,
    'canReport',r.status='active' and r.revoked_at is null and a.status='active' and
      (v_manage or a.auth_user_id=v_actor) and coalesce(
        public.voiceup_cp2_jurisdiction_covers(p.location_reference,v_location)
        and public.voiceup_cp2_jurisdiction_covers(v_location,p.location_reference)
        and public.voiceup_plan_assignment_covers(r.jurisdiction_path,v_location),false)
  ) order by p.due_on,p.id),'[]'::jsonb)
  into v_rows
  from public.voiceup_campaign_plan_work p
  join public.voiceup_role_assignments r on r.assignment_id=p.assignment_id and r.workspace_id=p.workspace_id and r.campaign_id=p.campaign_id
  join public.voiceup_accounts a on a.account_id=r.account_id
  join auth.users u on u.id=a.auth_user_id and u.deleted_at is null
  where p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id
    and (v_manage or (r.status='active' and r.revoked_at is null and a.status='active' and a.auth_user_id=v_actor
      and public.voiceup_cp2_jurisdiction_covers(p.location_reference,v_location)
      and public.voiceup_cp2_jurisdiction_covers(v_location,p.location_reference)
      and public.voiceup_plan_assignment_covers(r.jurisdiction_path,v_location)));
  if v_manage and v_location is not null then
    select coalesce(jsonb_agg(jsonb_build_object('id',r.assignment_id,'role',r.role_id,
      'label',coalesce(nullif(left(u.raw_user_meta_data->>'full_name',100),''),left(a.account_id::text,8))) order by r.assignment_id),'[]'::jsonb)
    into v_people
    from public.voiceup_role_assignments r join public.voiceup_accounts a using(account_id)
    join auth.users u on u.id=a.auth_user_id and u.deleted_at is null
    where r.workspace_id=p_workspace_id and r.tenant_id=p_workspace_id and r.campaign_id=p_campaign_id
      and r.status='active' and r.revoked_at is null and a.status='active'
      and public.voiceup_plan_assignment_covers(r.jurisdiction_path,v_location);
  end if;
  return jsonb_build_object('canManage',v_manage,'location',v_location->>'labelSnapshot','assignees',coalesce(v_people,'[]'::jsonb),'work',v_rows);
end
$$;

create function public.voiceup_save_campaign_plan_work(
  p_workspace_id text,p_campaign_id text,p_id uuid,p_create_id uuid,p_revision integer,p_assignment_id uuid,
  p_title text,p_target integer,p_progress integer,p_starts_on date,p_due_on date
)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_actor uuid:=auth.uid();
  v_manage boolean;
  v_assignment uuid;
  v_assignee uuid;
  v_path text[];
  v_location jsonb;
  v_work public.voiceup_campaign_plan_work;
begin
  if v_actor is null then raise exception using errcode='42501',message='plan_access_required'; end if;
  v_manage:=coalesce(public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) in ('platform_owner','workspace_admin','campaign_admin'),false);
  perform 1 from public.voiceup_workspaces where id=p_workspace_id for share;
  if p_id is not null then
    select * into v_work from public.voiceup_campaign_plan_work
    where id=p_id and workspace_id=p_workspace_id and campaign_id=p_campaign_id for update;
    if not found then raise exception using errcode='42501',message='plan_access_required'; end if;
  elsif not v_manage then raise exception using errcode='42501',message='plan_access_required';
  end if;
  v_assignment:=case when v_manage then coalesce(p_assignment_id,v_work.assignment_id) else v_work.assignment_id end;
  select a.auth_user_id,r.jurisdiction_path into v_assignee,v_path
  from public.voiceup_role_assignments r join public.voiceup_accounts a using(account_id)
  join auth.users u on u.id=a.auth_user_id and u.deleted_at is null
  where r.assignment_id=v_assignment and r.workspace_id=p_workspace_id and r.tenant_id=p_workspace_id
    and r.campaign_id=p_campaign_id and r.status='active' and r.revoked_at is null and a.status='active'
  for share of r,a;
  if not found or (not v_manage and v_actor is distinct from v_assignee) then
    raise exception using errcode='42501',message='plan_assignment_unavailable';
  end if;
  if p_id is not null and v_work.revision is distinct from p_revision then
    raise exception using errcode='40001',message='plan_revision_changed';
  end if;
  v_location:=public.voiceup_plan_work_location(p_workspace_id,p_campaign_id);
  if v_location is null or not public.voiceup_plan_assignment_covers(v_path,v_location) then
    raise exception using errcode='22023',message='plan_jurisdiction_unavailable';
  end if;
  if p_id is null then
    if p_create_id is null then raise exception using errcode='22023',message='plan_request_id_required'; end if;
    insert into public.voiceup_campaign_plan_work(id,workspace_id,campaign_id,assignment_id,location_reference,title,target,starts_on,due_on)
    values(p_create_id,p_workspace_id,p_campaign_id,v_assignment,v_location,btrim(p_title),p_target,p_starts_on,p_due_on)
    on conflict(id) do nothing
    returning * into v_work;
    if not found then
      if exists (
        select 1 from public.voiceup_campaign_plan_work w
        join public.voiceup_campaign_plan_work_history h on h.work_id=w.id and h.revision=1
        where w.id=p_create_id and w.workspace_id=p_workspace_id and w.campaign_id=p_campaign_id
          and h.actor_user_id=v_actor
          and h.snapshot->>'assignment_id'=v_assignment::text and h.snapshot->>'title'=btrim(p_title)
          and (h.snapshot->>'target')::integer=p_target
          and (h.snapshot->>'starts_on')::date=p_starts_on and (h.snapshot->>'due_on')::date=p_due_on
      ) then return p_create_id; end if;
      raise exception using errcode='40001',message='plan_request_conflict';
    end if;
  elsif p_progress is not null and p_assignment_id is null then
    if not (public.voiceup_cp2_jurisdiction_covers(v_work.location_reference,v_location)
      and public.voiceup_cp2_jurisdiction_covers(v_location,v_work.location_reference)) then
      raise exception using errcode='22023',message='plan_jurisdiction_unavailable';
    end if;
    update public.voiceup_campaign_plan_work set progress=p_progress, revision=revision+1,updated_at=clock_timestamp()
    where id=v_work.id returning * into v_work;
  elsif v_manage and p_assignment_id is not null and p_progress is null then
    update public.voiceup_campaign_plan_work set assignment_id=v_assignment, location_reference=v_location,
      revision=revision+1,updated_at=clock_timestamp()
    where id=v_work.id returning * into v_work;
  else raise exception using errcode='42501',message='plan_access_required';
  end if;
  insert into public.voiceup_campaign_plan_work_history(work_id,revision,actor_user_id,snapshot)
  values(v_work.id,v_work.revision,v_actor,to_jsonb(v_work));
  return v_work.id;
end
$$;

revoke all on function public.voiceup_plan_assignment_covers(text[],jsonb),
  public.voiceup_plan_work_location(text,text),
  public.voiceup_read_campaign_plan_work(text,text),
  public.voiceup_save_campaign_plan_work(text,text,uuid,uuid,integer,uuid,text,integer,integer,date,date)
from public,anon,authenticated;
grant execute on function public.voiceup_read_campaign_plan_work(text,text),
  public.voiceup_save_campaign_plan_work(text,text,uuid,uuid,integer,uuid,text,integer,integer,date,date)
to authenticated;

-- Final native schema and grant assertions.
do $voiceup_assert$
declare
  required record;
  target regprocedure;
begin
  for required in select * from (values
    ('voiceup_commit_workspace_state_v2','service_only'),
    ('voiceup_cp2_commit_authorized_workspace','service_only'),
    ('voiceup_cp2_jurisdiction_covers','service_only'),
    ('voiceup_governance_runtime_policy','browser_and_service'),
    ('voiceup_validate_persisted_location_reference_v1','service_only'),
    ('voiceup_is_persisted_location_reference_v1_shape','service_only'),
    ('voiceup_issue_onboarding_email_proof','service_only'),
    ('voiceup_consume_onboarding_email_proof','service_only'),
    ('mutate_voiceup_public_participation_direct','service_only'),
    ('voiceup_read_campaign_plan_work','authenticated'),
    ('voiceup_save_campaign_plan_work','authenticated')
  ) as x(name, kind)
  loop
    select p.oid::regprocedure into strict target from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=required.name;
    if has_function_privilege('anon',target,'execute') or
       (required.kind='service_only' and (has_function_privilege('authenticated',target,'execute') or not has_function_privilege('service_role',target,'execute'))) or
       (required.kind='browser_and_service' and (not has_function_privilege('authenticated',target,'execute') or not has_function_privilege('service_role',target,'execute'))) or
       (required.kind='authenticated' and not has_function_privilege('authenticated',target,'execute')) then
      raise exception 'Unexpected execute permission for %',target;
    end if;
  end loop;
  if (select count(*) from pg_attribute where attrelid='public.workspace_resource_members'::regclass and not attisdropped
      and attname in ('cp2_expires_at','cp2_jurisdiction')) <> 2 then
    raise exception 'Delegated membership columns missing';
  end if;
  if exists(select 1 from pg_class c where c.oid in
      ('public.voiceup_campaign_plan_work'::regclass,'public.voiceup_campaign_plan_work_history'::regclass)
    and (not relrowsecurity or has_table_privilege('anon',c.oid,'TRUNCATE,INSERT,UPDATE,DELETE')
      or has_table_privilege('authenticated',c.oid,'TRUNCATE,INSERT,UPDATE,DELETE'))) then
    raise exception 'Browser has restricted Plan table grants';
  end if;
  if exists(select 1 from pg_class c where c.oid in (
      'public.voiceup_coordinator_geographies'::regclass,'public.voiceup_coordinators'::regclass,
      'public.voiceup_coordinator_campaigns'::regclass,'public.voiceup_coordinator_referrals'::regclass,
      'public.voiceup_coordinator_audit'::regclass)
      and (not relrowsecurity or has_table_privilege('anon',c.oid,'TRUNCATE') or has_table_privilege('authenticated',c.oid,'TRUNCATE'))) then
    raise exception 'Coordinator privilege reconciliation failed';
  end if;
end
$voiceup_assert$;
