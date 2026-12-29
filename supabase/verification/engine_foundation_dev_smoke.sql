-- Read-only Engine foundation smoke check for Development (runs inside a transaction that is rolled back).
-- Expect NOTICE lines that all start with PASS, then ROLLBACK. Nothing is kept.
\set ON_ERROR_STOP on
begin;
do $smoke$
declare n integer; err text;
begin
  select count(*) into n from engine.capability_release;
  if n <> 25 then raise exception 'FAIL registry releases: % (expected 25)', n; end if;
  raise notice 'PASS registry: 25 releases';
  select count(*) into n from engine.capability_release where certification <> 'uncertified';
  if n <> 0 then raise notice 'INFO certified releases present: %', n; else raise notice 'PASS nothing certified by seeding'; end if;
  if has_schema_privilege('anon', 'engine', 'usage') or has_schema_privilege('authenticated', 'engine', 'usage') then
    raise exception 'FAIL engine schema reachable by API roles';
  end if;
  raise notice 'PASS engine schema not reachable by anon or authenticated';
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname like 'voiceup\_engine\_%' and has_function_privilege('anon', p.oid, 'execute');
  if n <> 38 then raise exception 'FAIL anon can execute % Engine functions (expected 38: the public reading functions, and counting a visit)', n; end if;
  raise notice 'PASS anon executes only the 38 public functions';
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.proname like 'voiceup\_engine\_%' and pg_get_function_identity_arguments(p.oid) like 'p_actor%'
      and has_function_privilege('authenticated', p.oid, 'execute');
  if n <> 0 then raise exception 'FAIL authenticated can execute % service-only Engine commands', n; end if;
  raise notice 'PASS service-only commands not executable by authenticated';
  begin
    perform public.voiceup_engine_runtime('no-such-application', null);
    raise exception 'FAIL runtime returned an unknown installation';
  exception when sqlstate 'EN404' then raise notice 'PASS runtime returns EN404 for an unknown installation';
  end;
  select count(*) into n from supabase_migrations.schema_migrations where version in ('20261219010000', '20261219010100');
  if n <> 2 then raise exception 'FAIL ledger rows: % (expected 2)', n; end if;
  raise notice 'PASS ledger records both Engine migrations';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261221090000';
  if n <> 1 then raise exception 'FAIL forward migration 20261221090000 not recorded'; end if;
  if position('response.headers' in pg_get_functiondef('public.voiceup_engine_runtime(text,text)'::regprocedure)) = 0
     or position('''contracts''' in pg_get_functiondef('public.voiceup_engine_runtime(text,text)'::regprocedure)) = 0 then
    raise exception 'FAIL runtime does not serve release contracts and ETag';
  end if;
  raise notice 'PASS runtime serves release contracts and ETag (20261221090000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261221110000';
  if n <> 1 then raise exception 'FAIL forward migration 20261221110000 not recorded'; end if;
  if to_regclass('engine.owner_draft') is null
     or position('private, no-cache' in pg_get_functiondef('public.voiceup_engine_runtime(text,text)'::regprocedure)) = 0
     or has_function_privilege('anon', 'public.voiceup_engine_owner_drafts()', 'execute') then
    raise exception 'FAIL owner drafts or private runtime caching missing';
  end if;
  raise notice 'PASS owner drafts and private runtime caching (20261221110000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261221130000';
  if n <> 1 then raise exception 'FAIL forward migration 20261221130000 not recorded'; end if;
  if to_regclass('engine.owner_draft_revision_floor') is null
     or position('for update' in pg_get_functiondef('public.voiceup_engine_save_owner_draft(text,bigint,jsonb)'::regprocedure)) = 0
     or not exists (select 1 from pg_trigger where tgname = 'application_version_approval' and not tgisinternal) then
    raise exception 'FAIL review corrections ENG-IR-001/002 missing';
  end if;
  raise notice 'PASS draft creation serialized and approval metadata authoritative (20261221130000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261222010000';
  if n <> 1 then raise exception 'FAIL forward migration 20261222010000 not recorded'; end if;
  if to_regprocedure('engine.set_active_version(uuid,integer,integer,text,text)') is null
     or to_regprocedure('public.voiceup_engine_upgrade_impact(uuid,integer)') is null
     or position('engine.set_active_version' in pg_get_functiondef('public.voiceup_engine_set_active_version(uuid,integer,integer,text)'::regprocedure)) = 0 then
    raise exception 'FAIL breaking-change acknowledgement not enforced';
  end if;
  raise notice 'PASS breaking-change acknowledgement enforced by the database (20261222010000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261222030000';
  if n <> 1 then raise exception 'FAIL forward migration 20261222030000 not recorded'; end if;
  if to_regclass('engine.certification_evidence') is null or to_regclass('engine.provisioning_request') is null
     or exists (select 1 from engine.installation i where not exists (select 1 from engine.provisioning_request q
                where q.workspace_id = i.workspace_id and q.idempotency_key = i.creation_idempotency_key)) then
    raise exception 'FAIL certification evidence or provisioning request records missing';
  end if;
  raise notice 'PASS certification evidence contract and provisioning idempotency records (20261222030000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261222110000';
  if n <> 1 then raise exception 'FAIL forward migration 20261222110000 not recorded'; end if;
  if to_regprocedure('public.voiceup_engine_portal(uuid,text)') is null
     or has_function_privilege('anon', 'public.voiceup_engine_portal(uuid,text)', 'execute')
     or position('capabilityConfiguration' in pg_get_functiondef('public.voiceup_engine_runtime(text,text)'::regprocedure)) = 0 then
    raise exception 'FAIL portal permissions or public configuration projection missing';
  end if;
  raise notice 'PASS portal permissions and public configuration projection (20261222110000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261222130000';
  if n <> 1 then raise exception 'FAIL forward migration 20261222130000 not recorded'; end if;
  if to_regclass('engine.portal_confirmation') is null
     or has_function_privilege('anon', 'public.voiceup_engine_confirm_portal_access(uuid,uuid,text,boolean,text)', 'execute')
     or position('idempotency_version_unknown' in pg_get_functiondef('public.voiceup_engine_provision_installation(text,integer,text,text,text,text)'::regprocedure)) = 0
     or position('version_reused' in pg_get_functiondef('public.voiceup_engine_publish_version(uuid,text,bigint,text,jsonb,jsonb)'::regprocedure)) = 0
     or position('portal_confirmation' in pg_get_functiondef('engine.portal_access(uuid,uuid,text)'::regprocedure)) = 0 then
    raise exception 'FAIL final review corrections ENG-IR-011/012/013 missing';
  end if;
  raise notice 'PASS final review corrections (20261222130000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261224090000';
  if n <> 1 then raise exception 'FAIL forward migration 20261224090000 not recorded'; end if;
  if to_regclass('engine.licence_grant') is null
     or has_table_privilege('authenticated', 'engine.commercial_subscription', 'select')
     or has_function_privilege('anon', 'public.voiceup_engine_saas_provision_marketplace(uuid,jsonb,text)', 'execute')
     or has_function_privilege('authenticated', 'engine.apply_grants(uuid,uuid,uuid,jsonb,boolean)', 'execute')
     or position('marketplace_live' in pg_get_functiondef('public.voiceup_engine_runtime(text,text)'::regprocedure)) = 0 then
    raise exception 'FAIL commercial hierarchy missing or reachable without its functions';
  end if;
  raise notice 'PASS commercial hierarchy (20261224090000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261224093000';
  if n <> 1 then raise exception 'FAIL forward migration 20261224093000 not recorded'; end if;
  if to_regclass('engine.trade_order') is null
     or has_table_privilege('authenticated', 'engine.quotation', 'select')
     or has_function_privilege('anon', 'public.voiceup_engine_market_place_order(uuid,integer,bigint,jsonb,timestamptz,text)', 'execute')
     or not has_function_privilege('anon', 'public.voiceup_engine_market_browse(text,jsonb)', 'execute') then
    raise exception 'FAIL marketplace operations missing or wrongly granted';
  end if;
  raise notice 'PASS marketplace operations (20261224093000)';
  select count(*) into n from supabase_migrations.schema_migrations where version in ('20261224150000', '20261224151000');
  if n <> 2 then raise exception 'FAIL forward migrations 20261224150000 and 20261224151000 not recorded'; end if;
  if to_regclass('engine.checkout') is null or to_regclass('engine.ledger_entry') is null
     or has_table_privilege('authenticated', 'engine.order_detail', 'select')
     or not has_function_privilege('anon', 'public.voiceup_engine_market_listing(uuid)', 'execute') then
    raise exception 'FAIL checkout, bookings or after-sales missing or wrongly granted';
  end if;
  raise notice 'PASS checkout, bookings and after-sales (20261224150000, 20261224151000)';
  select count(*) into n from supabase_migrations.schema_migrations where version in ('20261224160000', '20261224161000', '20261224162000', '20261224163000', '20261224164000', '20261224165000', '20261224166000', '20261224167000', '20261224168000', '20261224169000', '20261224170000', '20261224171000', '20261224172000', '20261224173000', '20261224174000', '20261224175000', '20261224176000', '20261224177000', '20261224178000', '20261224179000', '20261224180000', '20261224181000', '20261224182000', '20261224183000', '20261224184000', '20261224185000', '20261224186000', '20261224187000');
  if n <> 28 then raise exception 'FAIL forward migrations 20261224160000 to 20261224187000 not all recorded'; end if;
  if to_regclass('engine.workflow_run') is null or to_regclass('engine.payment_intent') is null or to_regclass('engine.purchase_order') is null or to_regclass('engine.stock_lot') is null or to_regclass('engine.connection') is null
     or has_table_privilege('authenticated', 'engine.connection', 'select') or has_table_privilege('authenticated', 'engine.payment_account', 'select')
     or has_function_privilege('authenticated', 'public.voiceup_engine_connection_call(text,text,jsonb)', 'execute') or not has_function_privilege('service_role', 'public.voiceup_engine_workflow_tick(integer)', 'execute')
     or not has_function_privilege('service_role', 'public.voiceup_engine_run_due()', 'execute') or has_function_privilege('authenticated', 'public.voiceup_engine_run_due()', 'execute') or has_table_privilege('authenticated', 'engine.customer_note', 'select') or has_table_privilege('anon', 'engine.trust_paper', 'select')
     or exists (select 1 from engine.payment_account where mode <> 'test') then
    raise exception 'FAIL automation, payments, buying teams, stock, policies or connections missing or wrongly granted';
  end if;
  raise notice 'PASS automation to customers (20261224160000 to 20261224187000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261225070000';
  if n <> 1 then raise exception 'FAIL forward migration 20261225070000 not recorded'; end if;
  if position('invitation_role_invalid' in pg_get_functiondef('public.voiceup_engine_saas_accept_invitation(uuid)'::regprocedure)) = 0
     or has_function_privilege('anon', 'public.voiceup_engine_saas_accept_invitation(uuid)', 'execute') then
    raise exception 'FAIL invitation role hardening missing or reachable by anon (20261225070000)';
  end if;
  raise notice 'PASS invitation role hardening (20261225070000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261226001000';
  if n <> 1 then raise exception 'FAIL forward migration 20261226001000 not recorded'; end if;
  if exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where (s.nspname = 'engine' or s.nspname = 'public' and starts_with(p.proname, 'voiceup_engine_'))
      and p.prokind = 'f' and p.prosrc ~* '\mcurrent_date\M' and not coalesce('TimeZone=Asia/Kolkata' = any(p.proconfig), false)) then
    raise exception 'FAIL an Engine function does not count its day in India (20261226001000)';
  end if;
  raise notice 'PASS the day in India (20261226001000)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261228131500';
  if n <> 1 then raise exception 'FAIL forward migration 20261228131500 not recorded'; end if;
  if to_regclass('engine.earlier_terms') is null or position('has_earlier_terms' in pg_get_functiondef('engine.participant_covers(uuid,uuid,text[],text[])'::regprocedure)) = 0 or has_function_privilege('anon', 'engine.keep_earlier_terms(uuid,uuid)', 'execute') then raise exception 'FAIL engine_seller_terms (20261228131500)'; end if;
  raise notice 'PASS engine seller terms (20261228131500)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261228132500';
  if n <> 1 then raise exception 'FAIL forward migration 20261228132500 not recorded'; end if;
  if to_regprocedure('public.voiceup_engine_start_workspace(text)') is null or has_function_privilege('anon', 'public.voiceup_engine_start_workspace(text)', 'execute') or not has_function_privilege('authenticated', 'public.voiceup_engine_start_workspace(text)', 'execute') or position('x.created_by = v_actor' in pg_get_functiondef('public.voiceup_engine_saas_create_business(jsonb,text)'::regprocedure)) = 0 then raise exception 'FAIL engine_own_workspace (20261228132500)'; end if;
  raise notice 'PASS engine own workspace (20261228132500)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261228142500';
  if n <> 1 then raise exception 'FAIL forward migration 20261228142500 not recorded'; end if;
  if to_regclass('engine.seller_offer') is null or to_regprocedure('public.voiceup_engine_seller_answer(uuid,boolean,text)') is null then raise exception 'FAIL engine_seller_consent (20261228142500)'; end if;
  raise notice 'PASS engine seller consent (20261228142500)';
  select count(*) into n from supabase_migrations.schema_migrations where version = '20261228143500';
  if n <> 1 then raise exception 'FAIL forward migration 20261228143500 not recorded'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'engine' and table_name = 'commercial_plan' and column_name = 'valid_days') then raise exception 'FAIL engine_plan_length (20261228143500)'; end if;
  raise notice 'PASS engine plan length (20261228143500)';
end $smoke$;
rollback;
