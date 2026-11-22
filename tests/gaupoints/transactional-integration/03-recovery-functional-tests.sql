\set ON_ERROR_STOP on

BEGIN;

DO $test$
DECLARE
  v_result jsonb;
  v_count integer;
  v_signing_done boolean;
  v_referral_done boolean;
BEGIN
  -- RECOVERY_VERIFIED_IDENTITY_FIX
  -- Reuse the verified identity contract from 02-transactional-tests.sql.
  DECLARE
    v_auth_user uuid := gen_random_uuid();
    v_claim_grant uuid;
    v_signed_at timestamptz := now();
  BEGIN
    INSERT INTO auth.users(id)
    VALUES (v_auth_user);

    INSERT INTO public.voiceup_supporter_account_claim_grants(
      workspace_id,campaign_id,supporter_id,
      signing_proof_hash,token_hash,email_hash,
      signing_completed_at,expires_at
    )
    VALUES (
      'gp_p0_fixture','gp_p0_campaign','gp_recovery_supporter_001',
      encode(extensions.digest(convert_to('gp_recovery_supporter_001proof','UTF8'),'sha256'),'hex'),
      encode(extensions.digest(convert_to('gp_recovery_supporter_001token','UTF8'),'sha256'),'hex'),
      encode(extensions.digest(convert_to('gp_recovery_supporter_001email','UTF8'),'sha256'),'hex'),
      v_signed_at,v_signed_at + interval '1 day'
    )
    RETURNING id INTO v_claim_grant;

    INSERT INTO public.voiceup_supporter_accounts(
      auth_user_id,workspace_id,campaign_id,supporter_id,claim_grant_id
    )
    VALUES (
      v_auth_user,'gp_p0_fixture','gp_p0_campaign',
      'gp_recovery_supporter_001',v_claim_grant
    );

    UPDATE public.voiceup_workspaces
    SET data = jsonb_set(
      data,
      '{signers}',
      jsonb_build_array(
        jsonb_build_object(
          'id','gp_recovery_supporter_001',
          'campaignId','gp_p0_campaign',
          'source','online',
          'status','verified',
          'signedAt',v_signed_at
        )
      ),
      true
    )
    WHERE id='gp_p0_fixture';
  END;
  -- Match the signing evidence contract required by the enqueue RPC.
  UPDATE public.voiceup_workspaces
  SET data = jsonb_set(
    data,
    '{publicParticipationIdempotency}',
    jsonb_build_array(
      jsonb_build_object(
        'campaignId','gp_p0_campaign',
        'action','submit_support',
        'key','gp_recovery_test_001',
        'createdAt',(SELECT (s->>'signedAt')::timestamptz FROM public.voiceup_workspaces w, LATERAL jsonb_array_elements(w.data->'signers') s WHERE w.id='gp_p0_fixture' AND s->>'id'='gp_recovery_supporter_001'),
        'result',jsonb_build_object(
          'signer',jsonb_build_object('id','gp_recovery_supporter_001')
        )
      )
    ),
    true
  )
  WHERE id='gp_p0_fixture';

  -- Service-role execution context.
  PERFORM set_config('request.jwt.claim.role','service_role',true);

  v_result := public.voiceup_gp_enqueue_awards(
    'gp_p0_fixture','gp_p0_campaign',
    'gp_recovery_supporter_001','gp_recovery_test_001'
  );

  IF coalesce((v_result->>'queued')::boolean,false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: Valid signing enqueue';
  END IF;
  RAISE NOTICE 'PASS: Valid signing evidence accepted';

  PERFORM public.voiceup_gp_enqueue_awards(
    'gp_p0_fixture','gp_p0_campaign',
    'gp_recovery_supporter_001','gp_recovery_test_001'
  );

  SELECT count(*) INTO v_count
  FROM public.voiceup_gp_award_queue
  WHERE workspace_id='gp_p0_fixture'
    AND signing_key='gp_recovery_test_001';

  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: Duplicate queue entry';
  END IF;
  RAISE NOTICE 'PASS: Queue idempotency';

  BEGIN
    PERFORM public.voiceup_gp_enqueue_awards(
      'gp_p0_fixture','gp_p0_campaign',
      'gp_recovery_supporter_001','nonexistent_signing_key'
    );
    RAISE EXCEPTION 'FAIL: Missing evidence accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'gaupoints:signing_evidence_missing' THEN
      RAISE;
    END IF;
  END;
  RAISE NOTICE 'PASS: Missing signing evidence rejected';

  v_result := public.voiceup_gp_process_award_queue(50);

  SELECT signing_done,referral_done
  INTO v_signing_done,v_referral_done
  FROM public.voiceup_gp_award_queue
  WHERE workspace_id='gp_p0_fixture'
    AND signing_key='gp_recovery_test_001';

  RAISE NOTICE 'Worker result: %',v_result;

  RAISE NOTICE 'Recovery diagnostic: %', (
    SELECT jsonb_build_object(
      'attempts',attempts,
      'signing_done',signing_done,
      'referral_done',referral_done,
      'last_error',last_error
    )
    FROM public.voiceup_gp_award_queue
    WHERE workspace_id='gp_p0_fixture'
      AND signing_key='gp_recovery_test_001'
  );
  RAISE NOTICE 'Signing done: %, Referral done: %',
    v_signing_done,v_referral_done;

  IF NOT coalesce(v_signing_done,false) THEN
    RAISE EXCEPTION 'FAIL: Signing award not completed';
  END IF;

  RAISE NOTICE 'PASS: Signing recovery processed';

  PERFORM public.voiceup_gp_process_award_queue(50);

  SELECT count(*) INTO v_count
  FROM public.voiceup_gp_award_queue
  WHERE workspace_id='gp_p0_fixture'
    AND signing_key='gp_recovery_test_001';

  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL: Recovery replay created duplicate queue entry';
  END IF;

  SELECT balance INTO v_count
  FROM public.voiceup_gp_wallets
  WHERE workspace_id='gp_p0_fixture'
    AND campaign_id='gp_p0_campaign'
    AND supporter_id='gp_recovery_supporter_001';

  IF v_count IS DISTINCT FROM 750 THEN
    RAISE EXCEPTION 'FAIL: Recovery wallet balance expected 750, got %',v_count;
  END IF;

  RAISE NOTICE 'PASS: Recovery wallet reconciliation (750 points)';
  RAISE NOTICE 'PASS: Recovery replay queue idempotency';
END
$test$;

ROLLBACK;