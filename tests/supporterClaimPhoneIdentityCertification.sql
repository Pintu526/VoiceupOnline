-- Run after the forward migration in the same transaction, on an isolated
-- fixture database. The caller rolls this transaction back.
SET LOCAL search_path = public, extensions, pg_temp;

CREATE FUNCTION pg_temp.campaignos_105_assert(ok boolean, check_name text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'A187.105R failed: %', check_name; END IF;
  RAISE NOTICE 'PASS: %', check_name;
END;
$$;

CREATE FUNCTION pg_temp.campaignos_105_context(principal uuid, jwt_role text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', coalesce(principal::text, ''), true);
  PERFORM set_config('request.jwt.claim.role', jwt_role, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', principal, 'role', jwt_role)::text, true);
END;
$$;

CREATE FUNCTION pg_temp.campaignos_105_expect_denied(claim_token text, check_name text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM public.voiceup_claim_supporter_account(claim_token);
    RAISE EXCEPTION 'A187.105R incorrectly accepted: %', check_name;
  EXCEPTION WHEN SQLSTATE '28000' THEN
    PERFORM pg_temp.campaignos_105_assert(SQLERRM = 'voiceup:claim_grant_invalid', check_name);
  END;
END;
$$;

DO $fixture$
<<cert>>
DECLARE
  tag text := 'a187105r-' || replace(gen_random_uuid()::text, '-', '');
  workspace_id text := tag || '-w';
  campaign_id text := tag || '-c';
  owner_id uuid := gen_random_uuid();
  email_owner uuid := gen_random_uuid();
  dual_owner uuid := gen_random_uuid();
  international_owner uuid := gen_random_uuid();
  foreign_owner uuid := gen_random_uuid();
  collision_owner uuid := gen_random_uuid();
  cases record;
  payload jsonb;
  receipt jsonb;
  verification_token text;
  claim_token text;
  key text;
  signer_id text;
  grant_id uuid;
  outcome jsonb;
  stored_hash text;
BEGIN
  PERFORM pg_temp.campaignos_105_assert(
    (SELECT bool_and(public.voiceup_normalize_public_phone(x) = '+919000157421')
     FROM unnest(ARRAY['9000157421','09000157421','919000157421','+919000157421']) x),
    'four Indian spellings share one canonical key');
  PERFORM pg_temp.campaignos_105_assert(
    public.voiceup_normalize_public_phone('+6581234567') = '+6581234567'
    AND public.voiceup_normalize_public_phone('+916581234567') = '+916581234567'
    AND public.voiceup_normalize_public_phone('+915812345678') IS NULL
    AND public.voiceup_claim_auth_phone_identity('6581234567') IS NULL
    AND public.voiceup_claim_auth_phone_identity('919000157421') = '+919000157421',
    'international identity, country-code collision prevention, and native Auth shape');
  PERFORM pg_temp.campaignos_105_assert(
    NOT has_table_privilege('anon', 'public.voiceup_signing_creation_provenance', 'SELECT')
    AND NOT has_table_privilege('authenticated', 'public.voiceup_signing_creation_provenance', 'UPDATE')
    AND NOT has_table_privilege('service_role', 'public.voiceup_signing_creation_provenance', 'INSERT')
    AND has_function_privilege('authenticated', 'public.voiceup_claim_supporter_account(text)', 'EXECUTE'),
    'provenance permissions and authenticated claim entry point preserved');

  INSERT INTO auth.users (id, aud, role, email, phone, email_confirmed_at, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  VALUES
    (owner_id, 'authenticated','authenticated',NULL,'919000157421',NULL,now(),'{}','{}'),
    (email_owner, 'authenticated','authenticated',tag || '-email@example.invalid',NULL,now(),NULL,'{}','{}'),
    (dual_owner, 'authenticated','authenticated',tag || '-dual@example.invalid','919000157423',now(),now(),'{}','{}'),
    (international_owner, 'authenticated','authenticated',NULL,'12025550192',NULL,now(),'{}','{}'),
    (foreign_owner, 'authenticated','authenticated',NULL,'+6581234567',NULL,now(),'{}','{}'),
    (collision_owner, 'authenticated','authenticated',NULL,'916581234567',NULL,now(),'{}','{}');

  INSERT INTO public.voiceup_workspaces(id, data) VALUES (workspace_id, jsonb_build_object(
    'organization', jsonb_build_object('id', tag || '-org', 'subscriptionStatus', 'Active'),
    'campaigns', jsonb_build_array(jsonb_build_object(
      'id',campaign_id,'slug',tag,'status','Published','title','Phone certification',
      'screenOtpEnabled',false,'smsOtpEnabled',false,'requiredFields',jsonb_build_array('name','phone'))),
    'signers','[]'::jsonb
  ));
  INSERT INTO public.voiceup_public_campaign_index(workspace_id,campaign_id,slug,status,campaign)
  SELECT cert.workspace_id,cert.campaign_id,tag,'Published',data #> '{campaigns,0}'
  FROM public.voiceup_workspaces WHERE id = cert.workspace_id
  ON CONFLICT DO NOTHING;

  FOR cases IN SELECT * FROM (VALUES
    ('direct','09000157421','+919000157421',owner_id,NULL::text),
    ('screen_otp','919000157422','+919000157422',email_owner,tag || '-email@example.invalid'),
    ('phone_otp','+919000157423','+919000157423',dual_owner,tag || '-dual@example.invalid'),
    ('direct','+12025550192','+12025550192',international_owner,NULL::text),
    ('phone_otp','+6581234567','+6581234567',foreign_owner,NULL::text),
    ('direct','+916581234567','+916581234567',collision_owner,NULL::text)
  ) AS x(method, raw_phone, phone, actor, email)
  LOOP
    PERFORM pg_temp.campaignos_105_context(NULL, 'service_role');
    UPDATE public.voiceup_workspaces SET data = jsonb_set(data, '{campaigns,0}',
      (data #> '{campaigns,0}') || jsonb_build_object(
        'screenOtpEnabled',cases.method = 'screen_otp','smsOtpEnabled',cases.method = 'phone_otp'))
    WHERE id = workspace_id;
    key := tag || '-' || gen_random_uuid()::text;
    payload := jsonb_build_object(
      'profile', jsonb_strip_nulls(jsonb_build_object('name','Certification Fixture','email',cases.email)),
      'consents', jsonb_build_object('campaignSupport', jsonb_build_object('granted',true,'version','1')));

    IF cases.method = 'direct' THEN
      receipt := public.mutate_voiceup_public_participation_direct(
        workspace_id,campaign_id,tag,cases.raw_phone,key,payload,'{}',false,NULL,false,NULL);
      claim_token := receipt #>> '{supporterAccountClaimGrant,token}';
      outcome := public.mutate_voiceup_public_participation_direct(
        workspace_id,campaign_id,tag,cases.phone,key,payload,'{}',false,NULL,false,NULL);
      PERFORM pg_temp.campaignos_105_assert(outcome ->> 'directReplay' = 'true'
        AND NOT outcome ? 'supporterAccountClaimGrant', 'direct replay preserves exact attempt and neutral response');
    ELSE
      verification_token := 'test-' || gen_random_uuid()::text;
      INSERT INTO public.voiceup_otp_challenges(workspace_id,phone_hash,code_hash,purpose,metadata,expires_at,verified_at)
      VALUES(workspace_id,encode(digest(workspace_id || ':' || cases.phone,'sha256'),'hex'),
        encode(digest(verification_token,'sha256'),'hex'),'public-signing',
        jsonb_build_object('slug',tag,'campaignId',campaign_id,'verificationMethod',cases.method,
          'phoneOwnershipVerified',cases.method = 'phone_otp',
          'verificationTokenHash',encode(digest(verification_token,'sha256'),'hex')),
        now() + interval '5 minutes',now());
      receipt := public.mutate_voiceup_public_participation_screen_safe(workspace_id,campaign_id,tag,
        'submit_support',cases.raw_phone,verification_token,key,payload,'{}',false,NULL,false,NULL);
      signer_id := receipt #>> '{signer,id}';
      PERFORM pg_temp.campaignos_105_assert(public.voiceup_signing_claim_is_proven(
        workspace_id,campaign_id,signer_id,key,verification_token), cases.method || ' protected completion proof');
      outcome := public.voiceup_issue_supporter_account_claim_grant(workspace_id,campaign_id,signer_id,key);
      claim_token := outcome ->> 'token';
    END IF;
    signer_id := receipt #>> '{signer,id}';
    PERFORM pg_temp.campaignos_105_assert(receipt #>> '{signer,phone}' = cases.phone AND claim_token IS NOT NULL,
      cases.method || ' stores canonical phone and issues a grant');
    SELECT proof.phone_identity_hash INTO stored_hash
    FROM public.voiceup_signing_creation_provenance proof
    WHERE proof.workspace_id = cert.workspace_id AND proof.campaign_id = cert.campaign_id
      AND proof.supporter_id = signer_id AND proof.completed_at IS NOT NULL;
    PERFORM pg_temp.campaignos_105_assert(stored_hash = encode(digest(cases.phone,'sha256'),'hex'),
      cases.method || ' records exact protected phone evidence');

    SELECT g.id INTO STRICT grant_id FROM public.voiceup_supporter_account_claim_grants g
    WHERE g.workspace_id = cert.workspace_id AND g.campaign_id = cert.campaign_id AND g.supporter_id = signer_id;
    IF cases.actor = owner_id THEN
      BEGIN
        PERFORM public.mutate_voiceup_public_participation_direct(
          workspace_id,campaign_id,tag,cases.phone,key || '-different',payload,'{}',false,NULL,false,NULL);
        RAISE EXCEPTION 'Duplicate signing unexpectedly accepted';
      EXCEPTION WHEN unique_violation THEN
        PERFORM pg_temp.campaignos_105_assert(SQLERRM IN ('voiceup:screen_verification_existing_supporter',
          'voiceup:campaign_phone_duplicate'), 'a second submission for the same canonical phone is refused');
      END;
    END IF;

    PERFORM pg_temp.campaignos_105_context(
      CASE WHEN cases.actor = email_owner THEN owner_id ELSE email_owner END, 'authenticated');
    PERFORM pg_temp.campaignos_105_expect_denied(claim_token, cases.method || ' wrong account cannot claim');
    IF cases.actor = foreign_owner OR cases.actor = collision_owner THEN
      PERFORM pg_temp.campaignos_105_context(
        CASE WHEN cases.actor = foreign_owner THEN collision_owner ELSE foreign_owner END, 'authenticated');
      PERFORM pg_temp.campaignos_105_expect_denied(claim_token, 'different country code cannot claim the same local digits');
    END IF;
    PERFORM pg_temp.campaignos_105_context(cases.actor, 'authenticated');

    IF cases.actor = owner_id THEN
      BEGIN
        UPDATE public.voiceup_supporter_account_claim_grants
        SET issued_at = now() - interval '1 minute', expires_at = now() - interval '1 second' WHERE id = grant_id;
        PERFORM pg_temp.campaignos_105_expect_denied(claim_token,'expired grant');
        RAISE SQLSTATE 'P0002';
      EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
      END;
      BEGIN
        UPDATE public.voiceup_supporter_account_claim_grants SET revoked_at = now() WHERE id = grant_id;
        PERFORM pg_temp.campaignos_105_expect_denied(claim_token,'revoked grant');
        RAISE SQLSTATE 'P0002';
      EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
      END;
      BEGIN
        UPDATE public.voiceup_signing_creation_provenance proof SET phone_identity_hash = NULL
        WHERE proof.workspace_id = cert.workspace_id AND proof.campaign_id = cert.campaign_id AND proof.supporter_id = signer_id;
        PERFORM pg_temp.campaignos_105_expect_denied(claim_token,'historical record lacks protected country evidence');
        RAISE SQLSTATE 'P0002';
      EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
      END;
      BEGIN
        PERFORM public.voiceup_claim_supporter_account(claim_token);
        RAISE SQLSTATE 'P0002';
      EXCEPTION WHEN SQLSTATE 'P0002' THEN NULL;
      END;
      PERFORM pg_temp.campaignos_105_assert(EXISTS (
        SELECT 1 FROM public.voiceup_supporter_account_claim_grants g WHERE g.id = grant_id AND g.consumed_at IS NULL
      ) AND NOT EXISTS (
        SELECT 1 FROM public.voiceup_supporter_accounts a WHERE a.claim_grant_id = grant_id
      ), 'claim rollback preserves both the unused grant and absence of ownership');
    END IF;

    outcome := public.voiceup_claim_supporter_account(claim_token);
    PERFORM pg_temp.campaignos_105_assert(outcome ->> 'claimed' = 'true'
      AND outcome ->> 'workspaceId' = workspace_id AND outcome ->> 'campaignId' = campaign_id
      AND outcome ->> 'supporterId' = signer_id AND EXISTS (
        SELECT 1 FROM public.voiceup_account_supporter_links link
        WHERE link.workspace_id = cert.workspace_id AND link.campaign_id = cert.campaign_id
          AND link.supporter_id = signer_id AND link.linked_by_auth_user_id = cases.actor
      ), cases.method || ' binds exact permanent account, campaign and supporter');
    PERFORM pg_temp.campaignos_105_expect_denied(claim_token, cases.method || ' consumed grant is single-use');
  END LOOP;

  PERFORM pg_temp.campaignos_105_context(NULL, 'service_role');
  UPDATE public.voiceup_workspaces SET data = jsonb_set(data, '{signers}',
    (data -> 'signers') || jsonb_build_array(jsonb_build_object(
      'id',tag || '-legacy','campaignId',cert.campaign_id,'phone','9000157424',
      'canonicalPhone','9000157424','source','online','status','verified','supportSubmittedAt',now())))
  WHERE id = cert.workspace_id;
  FOR cases IN SELECT * FROM (VALUES
    ('9000157424','legacy lossy OTP hash requires a new challenge'),
    ('+919000157424','qualified OTP cannot read an ambiguous historical signer')
  ) AS x(challenge_phone, check_name)
  LOOP
    verification_token := 'test-' || gen_random_uuid()::text;
    INSERT INTO public.voiceup_otp_challenges(workspace_id,phone_hash,code_hash,purpose,metadata,expires_at,verified_at)
    VALUES(workspace_id,encode(digest(workspace_id || ':' || cases.challenge_phone,'sha256'),'hex'),
      encode(digest(verification_token,'sha256'),'hex'),'public-signing',
      jsonb_build_object('slug',tag,'campaignId',campaign_id,'verificationMethod','phone_otp',
        'phoneOwnershipVerified',true,'verificationTokenHash',encode(digest(verification_token,'sha256'),'hex')),
      now() + interval '5 minutes',now());
    BEGIN
      PERFORM public.mutate_voiceup_public_participation_screen_safe(
        workspace_id,campaign_id,tag,'resume_verified_supporter','9000157424',
        verification_token,tag || '-legacy-' || gen_random_uuid()::text,'{}','{}',false,NULL,false,NULL);
      RAISE EXCEPTION 'Historical signer resume unexpectedly accepted';
    EXCEPTION WHEN SQLSTATE '28000' OR unique_violation THEN
      PERFORM pg_temp.campaignos_105_assert(SQLERRM = CASE WHEN left(cases.challenge_phone,1) = '+'
        THEN 'voiceup:campaign_phone_duplicate' ELSE 'voiceup:otp_verification_required' END, cases.check_name);
    END;
  END LOOP;
END;
$fixture$;
