\set ON_ERROR_STOP on
BEGIN;
DO $gp_test$
DECLARE
 t timestamptz := now();
 u uuid;
 s text;
 g uuid;
 j jsonb;
 b bigint;
 n integer;
BEGIN
 -- The activation was committed in a prior transaction; now() is after activation.
 IF t < (SELECT awards_enabled_at FROM public.voiceup_gp_campaign_configuration WHERE workspace_id='gp_p0_fixture' AND campaign_id='gp_p0_campaign') THEN RAISE EXCEPTION 'FAIL: activation clock'; END IF;
 FOR n IN 0..2 LOOP
   s := 'gp_p0_supporter_' || n;
   u := gen_random_uuid();
   INSERT INTO auth.users(id) VALUES (u);
   INSERT INTO public.voiceup_supporter_account_claim_grants(workspace_id,campaign_id,supporter_id,signing_proof_hash,token_hash,email_hash,signing_completed_at,expires_at)
   VALUES ('gp_p0_fixture','gp_p0_campaign',s,encode(extensions.digest(convert_to(s||'proof','UTF8'),'sha256'),'hex'),encode(extensions.digest(convert_to(s||'token','UTF8'),'sha256'),'hex'),encode(extensions.digest(convert_to(s||'email','UTF8'),'sha256'),'hex'),t,t+interval '1 day') RETURNING id INTO g;
   INSERT INTO public.voiceup_supporter_accounts(auth_user_id,workspace_id,campaign_id,supporter_id,claim_grant_id) VALUES (u,'gp_p0_fixture','gp_p0_campaign',s,g);
 END LOOP;
 UPDATE public.voiceup_workspaces SET data = jsonb_build_object(
 'signers',jsonb_build_array(
 jsonb_build_object('id','gp_p0_supporter_0','campaignId','gp_p0_campaign','source','online','status','verified','signedAt',t,'referralCode','ROOTGP'),
 jsonb_build_object('id','gp_p0_supporter_1','campaignId','gp_p0_campaign','source','online','status','verified','signedAt',t,'referredBy','ROOTGP'),
 jsonb_build_object('id','gp_p0_supporter_2','campaignId','gp_p0_campaign','source','online','status','verified','signedAt',t,'referredBy','ROOTGP')),
 'publicParticipationIdempotency',jsonb_build_array(
 jsonb_build_object('key','gp_p0_sign_0','campaignId','gp_p0_campaign','action','submit_support','createdAt',t,'result',jsonb_build_object('signer',jsonb_build_object('id','gp_p0_supporter_0'))),
 jsonb_build_object('key','gp_p0_sign_1','campaignId','gp_p0_campaign','action','submit_support','createdAt',t,'result',jsonb_build_object('signer',jsonb_build_object('id','gp_p0_supporter_1'))),
 jsonb_build_object('key','gp_p0_sign_2','campaignId','gp_p0_campaign','action','submit_support','createdAt',t,'result',jsonb_build_object('signer',jsonb_build_object('id','gp_p0_supporter_2'))))
 ) WHERE id='gp_p0_fixture';
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 FOR n IN 0..2 LOOP
   j := public.voiceup_gp_award_verified_signing('gp_p0_fixture','gp_p0_campaign','gp_p0_supporter_'||n,'gp_p0_sign_'||n);
   IF j->>'applied' <> 'true' OR (j->>'points')::bigint <> 750 THEN RAISE EXCEPTION 'FAIL: configurable signing award % %',n,j; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: Three configurable 750-point signing awards';
 j := public.voiceup_gp_award_verified_signing('gp_p0_fixture','gp_p0_campaign','gp_p0_supporter_1','gp_p0_sign_1');
 IF j->>'code' <> 'already_awarded' THEN RAISE EXCEPTION 'FAIL: signing replay %',j; END IF;
 RAISE NOTICE 'PASS: Signing idempotency';
 FOR n IN 1..2 LOOP
   j := public.voiceup_gp_award_verified_referral('gp_p0_fixture','gp_p0_campaign','gp_p0_supporter_'||n,'gp_p0_sign_'||n);
   IF j->>'applied' <> 'true' OR (j->>'points')::bigint <> 300 THEN RAISE EXCEPTION 'FAIL: referral award % %',n,j; END IF;
 END LOOP;
 RAISE NOTICE 'PASS: Two 300-point referral awards';
 j := public.voiceup_gp_award_verified_referral('gp_p0_fixture','gp_p0_campaign','gp_p0_supporter_1','gp_p0_sign_1');
 IF j->>'code' <> 'already_awarded' THEN RAISE EXCEPTION 'FAIL: referral replay %',j; END IF;
 RAISE NOTICE 'PASS: Referral idempotency';
 SELECT balance INTO b FROM public.voiceup_gp_wallets WHERE workspace_id='gp_p0_fixture' AND campaign_id='gp_p0_campaign' AND supporter_id='gp_p0_supporter_0';
 IF b <> 1350 THEN RAISE EXCEPTION 'FAIL: parent wallet expected 1350, got %',b; END IF;
 RAISE NOTICE 'PASS: Parent wallet reconciliation (750+300+300)';
 j := public.voiceup_gp_settle_qualified_round('gp_p0_fixture','gp_p0_campaign','gp_p0_supporter_0',1);
 IF j->>'applied' <> 'true' OR (j->>'contributedPoints')::bigint <> 675 OR (j->>'pendingPoints')::bigint <> 675 THEN RAISE EXCEPTION 'FAIL: round settlement %',j; END IF;
 RAISE NOTICE 'PASS: Qualified round, 675 points held pending';
 j := public.voiceup_gp_settle_qualified_round('gp_p0_fixture','gp_p0_campaign','gp_p0_supporter_0',1);
 IF j->>'code' <> 'round_already_completed' THEN RAISE EXCEPTION 'FAIL: round replay %',j; END IF;
 RAISE NOTICE 'PASS: Round replay idempotency';
 SELECT balance INTO b FROM public.voiceup_gp_wallets WHERE workspace_id='gp_p0_fixture' AND campaign_id='gp_p0_campaign' AND supporter_id='gp_p0_supporter_0';
 IF b <> 675 THEN RAISE EXCEPTION 'FAIL: post-round balance %',b; END IF;
 RAISE NOTICE 'PASS: Post-round wallet balance 675';
END;
$gp_test$;
ROLLBACK;
SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.voiceup_gp_ledger WHERE workspace_id='gp_p0_fixture') THEN 'PASS: Transactional rollback left no ledger entries' ELSE 'FAIL: rollback residue' END;

