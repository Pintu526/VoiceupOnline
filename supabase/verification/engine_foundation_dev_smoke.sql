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
  if n <> 1 then raise exception 'FAIL anon can execute % Engine functions (expected 1: runtime)', n; end if;
  raise notice 'PASS anon executes only voiceup_engine_runtime';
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
end $smoke$;
rollback;
