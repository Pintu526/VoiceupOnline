\set ON_ERROR_STOP on
BEGIN;

DO $test$
DECLARE
  t timestamptz := now();
  u uuid;
  g uuid;
  result jsonb;
  wallet_balance bigint;
  queue_done boolean;
BEGIN
  UPDATE public.voiceup_workspaces
  SET data = jsonb_build_object(
    'signers',jsonb_build_array(
      jsonb_build_object(
        'id','gp_delayed_claim',
        'campaignId','gp_p0_campaign',
        'source','online',
        'status','verified',
        'signedAt',t
      )
    ),
    'publicParticipationIdempotency',jsonb_build_array(
      jsonb_build_object(
        'key','gp_delayed_sign',
        'campaignId','gp_p0_campaign',
        'action','submit_support',
        'createdAt',t,
        'result',jsonb_build_object(
          'signer',jsonb_build_object('id','gp_delayed_claim')
        )
      )
    )
  )
  WHERE id='gp_p0_fixture';

  PERFORM set_config('request.jwt.claim.role','service_role',true);

  PERFORM public.voiceup_gp_enqueue_awards(
    'gp_p0_fixture','gp_p0_campaign',
    'gp_delayed_claim','gp_delayed_sign'
  );

  result := public.voiceup_gp_process_award_queue(50);

  IF EXISTS (
    SELECT 1 FROM public.voiceup_gp_award_queue
    WHERE supporter_id='gp_delayed_claim'
      AND signing_done
  ) THEN
    RAISE EXCEPTION 'FAIL: Award issued before account claim';
  END IF;

  RAISE NOTICE 'PASS: Unclaimed signing remains pending';

  u := gen_random_uuid();

  INSERT INTO auth.users(id) VALUES (u);

  INSERT INTO public.voiceup_supporter_account_claim_grants(
    workspace_id,campaign_id,supporter_id,
    signing_proof_hash,token_hash,email_hash,
    signing_completed_at,expires_at
  )
  VALUES (
    'gp_p0_fixture','gp_p0_campaign','gp_delayed_claim',
    encode(extensions.digest(convert_to('delayedproof','UTF8'),'sha256'),'hex'),
    encode(extensions.digest(convert_to('delayedtoken','UTF8'),'sha256'),'hex'),
    encode(extensions.digest(convert_to('delayedemail','UTF8'),'sha256'),'hex'),
    t,t+interval '1 day'
  )
  RETURNING id INTO g;

  INSERT INTO public.voiceup_supporter_accounts(
    auth_user_id,workspace_id,campaign_id,supporter_id,claim_grant_id
  )
  VALUES (
    u,'gp_p0_fixture','gp_p0_campaign','gp_delayed_claim',g
  );

  result := public.voiceup_gp_process_award_queue(50);

  SELECT signing_done AND referral_done INTO queue_done
  FROM public.voiceup_gp_award_queue
  WHERE supporter_id='gp_delayed_claim';

  SELECT balance INTO wallet_balance
  FROM public.voiceup_gp_wallets
  WHERE workspace_id='gp_p0_fixture'
    AND campaign_id='gp_p0_campaign'
    AND supporter_id='gp_delayed_claim';

  IF queue_done IS DISTINCT FROM true
     OR wallet_balance IS DISTINCT FROM 750 THEN
    RAISE EXCEPTION 'FAIL: Delayed claim recovery %, balance %',
      queue_done,wallet_balance;
  END IF;

  RAISE NOTICE 'PASS: Account claim recovered 750-point award';

  PERFORM public.voiceup_gp_process_award_queue(50);

  SELECT balance INTO wallet_balance
  FROM public.voiceup_gp_wallets
  WHERE workspace_id='gp_p0_fixture'
    AND campaign_id='gp_p0_campaign'
    AND supporter_id='gp_delayed_claim';

  IF wallet_balance IS DISTINCT FROM 750 THEN
    RAISE EXCEPTION 'FAIL: Duplicate award after retry';
  END IF;

  RAISE NOTICE 'PASS: Account-claim replay idempotency';
END
$test$;

ROLLBACK;