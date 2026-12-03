\set ON_ERROR_STOP on
\ir _harness.sql

begin;
select pg_temp.p0_commit(
  'p0-cert-' || current_setting('p0.run_id') || '-concurrent-a',
  null,
  '{}',
  pg_temp.p0_campaign_state(
    'p0-cert-' || current_setting('p0.run_id') || '-concurrent-a',
    'p0-org-' || current_setting('p0.run_id') || '-concurrent-a',
    'p0-campaign-' || current_setting('p0.run_id') || '-concurrent-a',
    'p0-cert-' || current_setting('p0.run_id') || '-concurrent-slug'
  )::text,
  '[]',
  '00000000-0000-4000-8000-000000000001',
  'P0 concurrent claim A',
  'true'
);
\echo P0_SESSION_A_READY
select pg_sleep(8);
rollback;
\echo P0_SESSION_A_ROLLED_BACK
