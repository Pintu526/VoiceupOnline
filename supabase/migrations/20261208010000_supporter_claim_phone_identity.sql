-- A187.105R: canonical signing keys and protected, country-qualified claim evidence.
BEGIN;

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

COMMIT;
