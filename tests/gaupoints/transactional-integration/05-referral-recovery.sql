\set ON_ERROR_STOP on
BEGIN;

DO $test$
DECLARE
  t timestamptz := now();
  n integer;
  s text;
  u uuid;
  g uuid;
  result jsonb;
  parent_balance bigint;
  completed_count integer;
BEGIN
  FOR n IN 0..2 LOOP
    s := 'gp_referral_recovery_' || n;
    u := gen_random_uuid();

    INSERT INTO auth.users(id) VALUES (u);

    INSERT INTO public.voiceup_supporter_account_claim_grants(
      workspace_id,campaign_id,supporter_id,
      signing_proof_hash,token_hash,email_hash,
      signing_completed_at,expires_at
    )
    VALUES (
      'gp_p0_fixture','gp_p0_campaign',s,
      encode(extensions.digest(convert_to(s||'proof','UTF8'),'sha256'),'hex'),
      encode(extensions.digest(convert_to(s||'token','UTF8'),'sha256'),'hex'),
      encode(extensions.digest(convert_to(s||'email','UTF8'),'sha256'),'hex'),
      t,t+interval '1 day'
    )
    RETURNING id INTO g;

    INSERT INTO public.voiceup_supporter_accounts(
      auth_user_id,workspace_id,campaign_id,supporter_id,claim_grant_id
    )
    VALUES (
      u,'gp_p0_fixture','gp_p0_campaign',s,g
    );
  END LOOP;

  UPDATE public.voiceup_workspaces
  SET data = jsonb_build_object(
    'signers',jsonb_build_array(
      jsonb_build_object(
        'id','gp_referral_recovery_0',
        'campaignId','gp_p0_campaign',
        'source','online',
        'status','verified',
        'signedAt',t,
        'referralCode','ROOTRECOVERY'
      ),
      jsonb_build_object(
        'id','gp_referral_recovery_1',
        'campaignId','gp_p0_campaign',
        'source','online',
        'status','verified',
        'signedAt',t,
        'referredBy','ROOTRECOVERY'
      ),
      jsonb_build_object(
        'id','gp_referral_recovery_2',
        'campaignId','gp_p0_campaign',
        'source','online',
        'status','verified',
        'signedAt',t,
        'referredBy','ROOTRECOVERY'
      )
    ),
    'publicParticipationIdempotency',jsonb_build_array(
      jsonb_build_object(
        'key','gp_referral_sign_0',
        'campaignId','gp_p0_campaign',
        'action','submit_support',
        'createdAt',t,
        'result',jsonb_build_object(
          'signer',jsonb_build_object('id','gp_referral_recovery_0')
        )
      ),
      jsonb_build_object(
        'key','gp_referral_sign_1',
        'campaignId','gp_p0_campaign',
        'action','submit_support',
        'createdAt',t,
        'result',jsonb_build_object(
          'signer',jsonb_build_object('id','gp_referral_recovery_1')
        )
      ),
      jsonb_build_object(
        'key','gp_referral_sign_2',
        'campaignId','gp_p0_campaign',
        'action','submit_support',
        'createdAt',t,
        'result',jsonb_build_object(
          'signer',jsonb_build_object('id','gp_referral_recovery_2')
        )
      )
    )
  )
  WHERE id='gp_p0_fixture';

  PERFORM set_config('request.jwt.claim.role','service_role',true);

  FOR n IN 0..2 LOOP
    PERFORM public.voiceup_gp_enqueue_awards(
      'gp_p0_fixture','gp_p0_campaign',
      'gp_referral_recovery_'||n,
      'gp_referral_sign_'||n
    );
  END LOOP;

  result := public.voiceup_gp_process_award_queue(50);

  SELECT count(*) INTO completed_count
  FROM public.voiceup_gp_award_queue
  WHERE workspace_id='gp_p0_fixture'
    AND signing_done AND referral_done;

  IF completed_count <> 3 THEN
    RAISE EXCEPTION 'FAIL: Incomplete recovery %, result %',
      completed_count,result;
  END IF;

  SELECT balance INTO parent_balance
  FROM public.voiceup_gp_wallets
  WHERE workspace_id='gp_p0_fixture'
    AND campaign_id='gp_p0_campaign'
    AND supporter_id='gp_referral_recovery_0';

  IF parent_balance IS DISTINCT FROM 1350 THEN
    RAISE EXCEPTION 'FAIL: Parent wallet expected 1350, got %',
      parent_balance;
  END IF;

  RAISE NOTICE 'PASS: Three signing awards recovered';
  RAISE NOTICE 'PASS: Two 300-point referral awards recovered';
  RAISE NOTICE 'PASS: Parent wallet reconciled to 1350 points';

  PERFORM public.voiceup_gp_process_award_queue(50);

  SELECT balance INTO parent_balance
  FROM public.voiceup_gp_wallets
  WHERE workspace_id='gp_p0_fixture'
    AND campaign_id='gp_p0_campaign'
    AND supporter_id='gp_referral_recovery_0';

  IF parent_balance IS DISTINCT FROM 1350 THEN
    RAISE EXCEPTION 'FAIL: Duplicate referral award after retry';
  END IF;

  RAISE NOTICE 'PASS: Referral recovery replay idempotency';
END
$test$;

ROLLBACK;