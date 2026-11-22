$ErrorActionPreference = 'Continue'
$container = 'voiceup-p0-disposable-3935df4cf41841ef8ac1ffdc59db43b3'
$root = 'D:\VoiceupOnline-ReleaseCandidates\VOICEUP-UNIFIED-DEVELOPMENT'
$log = Join-Path $root 'tests\gaupoints\p0-validation.log'

$running = @(docker ps --filter "name=^/$container$" --format '{{.Names}}')
if ($LASTEXITCODE -ne 0 -or $running -notcontains $container) {
    throw 'STOP: Disposable PostgreSQL container unavailable.'
}

$image = docker inspect $container --format '{{.Config.Image}}'
if ($LASTEXITCODE -ne 0 -or $image -ne 'postgres:17-alpine') {
    throw 'STOP: Unexpected container image.'
}

$sql = @'
\set ON_ERROR_STOP on
SELECT 'PASS: Database connection';
DO $test$
DECLARE n integer; fn text; role_name text;
BEGIN
 SELECT count(*) INTO n FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('voiceup_gp_wallets','voiceup_gp_ledger','voiceup_gp_campaign_configuration','voiceup_gp_referral_edges','voiceup_gp_round_state','voiceup_gp_redemption_requests');
 IF n<>6 THEN RAISE EXCEPTION 'FAIL: Expected six GauPoints tables, found %',n; END IF;
 RAISE NOTICE 'PASS: Six GauPoints tables';
 SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname='public' AND c.relname IN ('voiceup_gp_wallets','voiceup_gp_ledger','voiceup_gp_campaign_configuration','voiceup_gp_referral_edges','voiceup_gp_round_state','voiceup_gp_redemption_requests') AND c.relrowsecurity;
 IF n<>6 THEN RAISE EXCEPTION 'FAIL: RLS missing on one or more tables'; END IF;
 RAISE NOTICE 'PASS: RLS enabled on six tables';
 SELECT count(*) INTO n FROM public.voiceup_gp_campaign_configuration WHERE enabled OR redeemable;
 IF n<>0 THEN RAISE EXCEPTION 'FAIL: Active or redeemable campaign configuration exists'; END IF;
 RAISE NOTICE 'PASS: Campaigns disabled and redemption disabled';
 SELECT count(*) INTO n FROM pg_trigger WHERE tgrelid='public.voiceup_gp_ledger'::regclass AND tgname='voiceup_gp_ledger_immutable' AND NOT tgisinternal AND tgenabled='O';
 IF n<>1 THEN RAISE EXCEPTION 'FAIL: Ledger immutability trigger missing or disabled'; END IF;
 RAISE NOTICE 'PASS: Ledger immutability trigger enabled';
 SELECT count(*) INTO n FROM pg_trigger WHERE tgrelid='public.voiceup_gp_campaign_configuration'::regclass AND tgname='voiceup_gp_protect_activation_trigger' AND NOT tgisinternal AND tgenabled='O';
 IF n<>1 THEN RAISE EXCEPTION 'FAIL: Activation guard missing or disabled'; END IF;
 RAISE NOTICE 'PASS: Activation guard enabled';
 SELECT count(*) INTO n FROM pg_trigger WHERE tgrelid='public.voiceup_gp_redemption_requests'::regclass AND tgname='voiceup_gp_redemption_request_integrity' AND NOT tgisinternal AND tgenabled='O';
 IF n<>1 THEN RAISE EXCEPTION 'FAIL: Redemption integrity guard missing or disabled'; END IF;
 RAISE NOTICE 'PASS: Redemption integrity guard enabled';
 FOREACH fn IN ARRAY ARRAY['voiceup_gp_award_verified_signing(text,text,text,text)','voiceup_gp_award_verified_referral(text,text,text,text)','voiceup_gp_settle_qualified_round(text,text,text,integer)','voiceup_gp_execute_partial_redemption'] LOOP
   IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname=split_part(fn,'(',1)) THEN RAISE EXCEPTION 'FAIL: Function missing: %',fn; END IF;
   FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
     IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname='public' AND p.proname=split_part(fn,'(',1) AND has_function_privilege(role_name,p.oid,'EXECUTE')) THEN RAISE EXCEPTION 'FAIL: % may execute %',role_name,fn; END IF;
   END LOOP;
 END LOOP;
 RAISE NOTICE 'PASS: Restricted award, round and redemption RPC access';
END
$test$;
'@

$raw = $sql | docker exec -i -u postgres $container `
    psql -X -At -v ON_ERROR_STOP=1 -U postgres -d postgres -f - 2>&1
$exitCode = $LASTEXITCODE
$lines = @($raw | ForEach-Object { "$_" })
$summary = @(
    '=== GAUPOINTS CONSOLIDATED P0 STRUCTURAL VALIDATION ==='
    $lines
    "SQL exit code: $exitCode"
    'Coverage: Structural, RLS, triggers, privileges, fail-closed config'
    'Pending: Award/referral/round transactional integration and UI tests'
    'Environment: Disposable PostgreSQL only'
    'Production modified: NO'
) -join "`r`n"
$summary | Set-Content -LiteralPath $log -Encoding UTF8
Write-Host $summary
Set-Clipboard -Value $summary
if ($exitCode -ne 0 -or @($lines | Where-Object { $_ -match 'FAIL:|ERROR:' }).Count -gt 0) {
    throw 'STOP: P0 structural validation failed.'
}

