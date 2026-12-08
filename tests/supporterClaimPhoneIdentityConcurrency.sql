-- Only for the schema-only, network-isolated A187.105R scratch database.
-- Committed synthetic rows are necessary for visibility from both connections.
DO $guard$
BEGIN
  IF current_database() !~ '^voiceup_cert_a187105r_[0-9a-f]{12}$' OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'Concurrency fixture requires its isolated scratch database';
  END IF;
END;
$guard$;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SET search_path = public, extensions, pg_temp;
CREATE TEMP TABLE a187105r_race(actor uuid, token text, workspace_id text, campaign_id text, supporter_id text);

BEGIN;
DO $setup$
DECLARE
  actor uuid := gen_random_uuid();
  w text := 'a187105r-race-workspace';
  c text := 'a187105r-race-campaign';
  slug text := 'a187105r-race';
  campaign jsonb := jsonb_build_object('id',c,'slug',slug,'status','Published','title','Race fixture',
    'screenOtpEnabled',false,'smsOtpEnabled',false,'requiredFields',jsonb_build_array('name','phone'));
  signed jsonb;
BEGIN
  INSERT INTO public.voiceup_supporter_claim_contract(singleton) VALUES (true) ON CONFLICT DO NOTHING;
  INSERT INTO auth.users(id,aud,role,phone,phone_confirmed_at,raw_app_meta_data,raw_user_meta_data)
  VALUES (actor,'authenticated','authenticated','919000157491',now(),'{}','{}');
  INSERT INTO public.voiceup_workspaces(id,data) VALUES(w,jsonb_build_object(
    'organization',jsonb_build_object('id','a187105r-race-org','subscriptionStatus','Active'),
    'campaigns',jsonb_build_array(campaign),'signers','[]'::jsonb));
  INSERT INTO public.voiceup_public_campaign_index(workspace_id,campaign_id,slug,status,campaign)
  VALUES(w,c,slug,'Published',campaign) ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  signed := public.mutate_voiceup_public_participation_direct(w,c,slug,'9000157491','a187105r-race-signing-attempt',
    '{"profile":{"name":"Race Fixture"},"consents":{"campaignSupport":{"granted":true,"version":"1"}}}',
    '{}',false,NULL,false,NULL);
  IF signed #>> '{supporterAccountClaimGrant,token}' IS NULL THEN RAISE EXCEPTION 'Missing race fixture grant'; END IF;
  INSERT INTO a187105r_race VALUES(actor,signed #>> '{supporterAccountClaimGrant,token}',w,c,signed #>> '{signer,id}');
END;
$setup$;
COMMIT;

DO $race$
DECLARE
  fixture record;
  connection text;
  query text;
  winner jsonb;
  survivor_count int;
  ownership_count int;
  link_count int;
  spent_count int;
  deadline timestamptz := clock_timestamp() + interval '8 seconds';
BEGIN
  SELECT * INTO STRICT fixture FROM a187105r_race;
  FOREACH connection IN ARRAY ARRAY['first','second'] LOOP
    PERFORM dblink_connect(connection,format('dbname=%s user=supabase_admin application_name=a187105r-%s',
      current_database(),connection));
    PERFORM dblink_exec(connection,'SET ROLE authenticated');
    PERFORM dblink_exec(connection,format('SET request.jwt.claim.sub = %L',fixture.actor::text));
    PERFORM dblink_exec(connection,'SET request.jwt.claim.role = authenticated');
  END LOOP;
  query := format('select public.voiceup_claim_supporter_account(%L)', fixture.token);

  PERFORM dblink_exec('first','BEGIN');
  SELECT v.result INTO STRICT winner FROM dblink('first',query) AS v(result jsonb);
  IF winner ->> 'claimed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'First claim failed'; END IF;
  IF dblink_send_query('second',query) <> 1 THEN RAISE EXCEPTION 'Second claim did not start'; END IF;
  LOOP
    PERFORM pg_stat_clear_snapshot();
    EXIT WHEN EXISTS (
      SELECT 1 FROM pg_stat_activity WHERE application_name = 'a187105r-second' AND wait_event_type = 'Lock'
    );
    IF clock_timestamp() > deadline THEN RAISE EXCEPTION 'Second claim did not wait for the first'; END IF;
    PERFORM pg_sleep(0.05);
  END LOOP;
  PERFORM dblink_exec('first','COMMIT');
  SELECT count(*) INTO survivor_count FROM dblink_get_result('second',false) AS v(result jsonb);
  IF survivor_count <> 0 OR dblink_error_message('second') NOT LIKE '%voiceup:claim_grant_invalid%' THEN
    RAISE EXCEPTION 'Second claim was not rejected as consumed';
  END IF;
  PERFORM dblink_disconnect('first');
  PERFORM dblink_disconnect('second');

  SELECT count(*) INTO ownership_count FROM public.voiceup_supporter_accounts
  WHERE workspace_id=fixture.workspace_id AND campaign_id=fixture.campaign_id AND supporter_id=fixture.supporter_id
    AND auth_user_id=fixture.actor;
  SELECT count(*) INTO link_count FROM public.voiceup_account_supporter_links
  WHERE workspace_id=fixture.workspace_id AND campaign_id=fixture.campaign_id AND supporter_id=fixture.supporter_id
    AND linked_by_auth_user_id=fixture.actor;
  SELECT count(*) INTO spent_count FROM public.voiceup_supporter_account_claim_grants
  WHERE workspace_id=fixture.workspace_id AND campaign_id=fixture.campaign_id AND supporter_id=fixture.supporter_id
    AND consumed_by=fixture.actor AND consumed_at IS NOT NULL;
  IF ARRAY[ownership_count,link_count,spent_count] <> ARRAY[1,1,1] THEN
    RAISE EXCEPTION 'Concurrent claim did not leave exactly one complete ownership mapping';
  END IF;
  RAISE NOTICE 'PASS: two authenticated connections contend for one grant; exactly one claim, link and consumption';
END;
$race$;
