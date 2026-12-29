-- Read-only preflight before applying the Engine foundation to Development. Runs in a READ ONLY transaction and is
-- rolled back. Stops (non-zero exit) if prerequisites are missing; reports whether the Engine is already applied.
\set ON_ERROR_STOP on
begin transaction read only;
do $preflight$
declare applied integer; engine_exists boolean;
begin
  raise notice 'PASS connected as % to database % (server %)', current_user, current_database(), current_setting('server_version');
  if to_regclass('supabase_migrations.schema_migrations') is null then
    raise exception 'FAIL supabase_migrations.schema_migrations not found: this is not a Supabase project database.';
  end if;
  if to_regprocedure('public.voiceup_governance_is_application_admin(text)') is null
     or to_regprocedure('public.voiceup_is_platform_admin()') is null
     or to_regclass('public.voiceup_accounts') is null or to_regclass('public.voiceup_engine_applications') is null
     or to_regprocedure('extensions.digest(bytea,text)') is null then
    raise exception 'FAIL Business OS prerequisites missing (governance, identity or pgcrypto); nothing will be applied.';
  end if;
  raise notice 'PASS Business OS prerequisites present';
  select count(*) into applied from supabase_migrations.schema_migrations where version in ('20261219010000', '20261219010100');
  engine_exists := to_regnamespace('engine') is not null;
  if applied = 2 and engine_exists then
    raise notice 'ALREADY APPLIED Engine foundation is in the ledger; Apply will be skipped';
  elsif applied = 0 and not engine_exists then
    raise notice 'PASS Engine foundation not yet applied';
  else
    raise exception 'FAIL inconsistent state: ledger rows %, engine schema %. Stop and review.', applied, engine_exists;
  end if;
end $preflight$;
select count(*) = 2 as engine_applied from supabase_migrations.schema_migrations
  where version in ('20261219010000', '20261219010100') \gset
\if :engine_applied
\echo ENGINE_ALREADY_APPLIED
\else
\echo ENGINE_NOT_APPLIED
\endif
-- Forward migrations (ENGINE_DEV_FORWARD in scripts/engine/compose-engine-dev-apply.mjs), one line each.
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261221090000') as fwd_20261221090000 \gset
\if :fwd_20261221090000
\echo FORWARD_APPLIED 20261221090000
\else
\echo FORWARD_PENDING 20261221090000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261221110000') as fwd_20261221110000 \gset
\if :fwd_20261221110000
\echo FORWARD_APPLIED 20261221110000
\else
\echo FORWARD_PENDING 20261221110000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261221130000') as fwd_20261221130000 \gset
\if :fwd_20261221130000
\echo FORWARD_APPLIED 20261221130000
\else
\echo FORWARD_PENDING 20261221130000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261222010000') as fwd_20261222010000 \gset
\if :fwd_20261222010000
\echo FORWARD_APPLIED 20261222010000
\else
\echo FORWARD_PENDING 20261222010000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261222030000') as fwd_20261222030000 \gset
\if :fwd_20261222030000
\echo FORWARD_APPLIED 20261222030000
\else
\echo FORWARD_PENDING 20261222030000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261222110000') as fwd_20261222110000 \gset
\if :fwd_20261222110000
\echo FORWARD_APPLIED 20261222110000
\else
\echo FORWARD_PENDING 20261222110000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261222130000') as fwd_20261222130000 \gset
\if :fwd_20261222130000
\echo FORWARD_APPLIED 20261222130000
\else
\echo FORWARD_PENDING 20261222130000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224090000') as fwd_20261224090000 \gset
\if :fwd_20261224090000
\echo FORWARD_APPLIED 20261224090000
\else
\echo FORWARD_PENDING 20261224090000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224093000') as fwd_20261224093000 \gset
\if :fwd_20261224093000
\echo FORWARD_APPLIED 20261224093000
\else
\echo FORWARD_PENDING 20261224093000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224150000') as fwd_20261224150000 \gset
\if :fwd_20261224150000
\echo FORWARD_APPLIED 20261224150000
\else
\echo FORWARD_PENDING 20261224150000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224151000') as fwd_20261224151000 \gset
\if :fwd_20261224151000
\echo FORWARD_APPLIED 20261224151000
\else
\echo FORWARD_PENDING 20261224151000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224160000') as fwd_20261224160000 \gset
\if :fwd_20261224160000
\echo FORWARD_APPLIED 20261224160000
\else
\echo FORWARD_PENDING 20261224160000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224161000') as fwd_20261224161000 \gset
\if :fwd_20261224161000
\echo FORWARD_APPLIED 20261224161000
\else
\echo FORWARD_PENDING 20261224161000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224162000') as fwd_20261224162000 \gset
\if :fwd_20261224162000
\echo FORWARD_APPLIED 20261224162000
\else
\echo FORWARD_PENDING 20261224162000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224163000') as fwd_20261224163000 \gset
\if :fwd_20261224163000
\echo FORWARD_APPLIED 20261224163000
\else
\echo FORWARD_PENDING 20261224163000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224164000') as fwd_20261224164000 \gset
\if :fwd_20261224164000
\echo FORWARD_APPLIED 20261224164000
\else
\echo FORWARD_PENDING 20261224164000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224165000') as fwd_20261224165000 \gset
\if :fwd_20261224165000
\echo FORWARD_APPLIED 20261224165000
\else
\echo FORWARD_PENDING 20261224165000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224166000') as fwd_20261224166000 \gset
\if :fwd_20261224166000
\echo FORWARD_APPLIED 20261224166000
\else
\echo FORWARD_PENDING 20261224166000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224167000') as fwd_20261224167000 \gset
\if :fwd_20261224167000
\echo FORWARD_APPLIED 20261224167000
\else
\echo FORWARD_PENDING 20261224167000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224168000') as fwd_20261224168000 \gset
\if :fwd_20261224168000
\echo FORWARD_APPLIED 20261224168000
\else
\echo FORWARD_PENDING 20261224168000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224169000') as fwd_20261224169000 \gset
\if :fwd_20261224169000
\echo FORWARD_APPLIED 20261224169000
\else
\echo FORWARD_PENDING 20261224169000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224170000') as fwd_20261224170000 \gset
\if :fwd_20261224170000
\echo FORWARD_APPLIED 20261224170000
\else
\echo FORWARD_PENDING 20261224170000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224171000') as fwd_20261224171000 \gset
\if :fwd_20261224171000
\echo FORWARD_APPLIED 20261224171000
\else
\echo FORWARD_PENDING 20261224171000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224172000') as fwd_20261224172000 \gset
\if :fwd_20261224172000
\echo FORWARD_APPLIED 20261224172000
\else
\echo FORWARD_PENDING 20261224172000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224173000') as fwd_20261224173000 \gset
\if :fwd_20261224173000
\echo FORWARD_APPLIED 20261224173000
\else
\echo FORWARD_PENDING 20261224173000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224174000') as fwd_20261224174000 \gset
\if :fwd_20261224174000
\echo FORWARD_APPLIED 20261224174000
\else
\echo FORWARD_PENDING 20261224174000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224175000') as fwd_20261224175000 \gset
\if :fwd_20261224175000
\echo FORWARD_APPLIED 20261224175000
\else
\echo FORWARD_PENDING 20261224175000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224176000') as fwd_20261224176000 \gset
\if :fwd_20261224176000
\echo FORWARD_APPLIED 20261224176000
\else
\echo FORWARD_PENDING 20261224176000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224177000') as fwd_20261224177000 \gset
\if :fwd_20261224177000
\echo FORWARD_APPLIED 20261224177000
\else
\echo FORWARD_PENDING 20261224177000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224178000') as fwd_20261224178000 \gset
\if :fwd_20261224178000
\echo FORWARD_APPLIED 20261224178000
\else
\echo FORWARD_PENDING 20261224178000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224179000') as fwd_20261224179000 \gset
\if :fwd_20261224179000
\echo FORWARD_APPLIED 20261224179000
\else
\echo FORWARD_PENDING 20261224179000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224180000') as fwd_20261224180000 \gset
\if :fwd_20261224180000
\echo FORWARD_APPLIED 20261224180000
\else
\echo FORWARD_PENDING 20261224180000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224181000') as fwd_20261224181000 \gset
\if :fwd_20261224181000
\echo FORWARD_APPLIED 20261224181000
\else
\echo FORWARD_PENDING 20261224181000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224182000') as fwd_20261224182000 \gset
\if :fwd_20261224182000
\echo FORWARD_APPLIED 20261224182000
\else
\echo FORWARD_PENDING 20261224182000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224183000') as fwd_20261224183000 \gset
\if :fwd_20261224183000
\echo FORWARD_APPLIED 20261224183000
\else
\echo FORWARD_PENDING 20261224183000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224184000') as fwd_20261224184000 \gset
\if :fwd_20261224184000
\echo FORWARD_APPLIED 20261224184000
\else
\echo FORWARD_PENDING 20261224184000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224185000') as fwd_20261224185000 \gset
\if :fwd_20261224185000
\echo FORWARD_APPLIED 20261224185000
\else
\echo FORWARD_PENDING 20261224185000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224186000') as fwd_20261224186000 \gset
\if :fwd_20261224186000
\echo FORWARD_APPLIED 20261224186000
\else
\echo FORWARD_PENDING 20261224186000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261224187000') as fwd_20261224187000 \gset
\if :fwd_20261224187000
\echo FORWARD_APPLIED 20261224187000
\else
\echo FORWARD_PENDING 20261224187000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261225070000') as fwd_20261225070000 \gset
\if :fwd_20261225070000
\echo FORWARD_APPLIED 20261225070000
\else
\echo FORWARD_PENDING 20261225070000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261226001000') as fwd_20261226001000 \gset
\if :fwd_20261226001000
\echo FORWARD_APPLIED 20261226001000
\else
\echo FORWARD_PENDING 20261226001000
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261228131500') as fwd_20261228131500 \gset
\if :fwd_20261228131500
\echo FORWARD_APPLIED 20261228131500
\else
\echo FORWARD_PENDING 20261228131500
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261228132500') as fwd_20261228132500 \gset
\if :fwd_20261228132500
\echo FORWARD_APPLIED 20261228132500
\else
\echo FORWARD_PENDING 20261228132500
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261228142500') as fwd_20261228142500 \gset
\if :fwd_20261228142500
\echo FORWARD_APPLIED 20261228142500
\else
\echo FORWARD_PENDING 20261228142500
\endif
select exists (select 1 from supabase_migrations.schema_migrations where version = '20261228143500') as fwd_20261228143500 \gset
\if :fwd_20261228143500
\echo FORWARD_APPLIED 20261228143500
\else
\echo FORWARD_PENDING 20261228143500
\endif
rollback;
