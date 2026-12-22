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
rollback;
