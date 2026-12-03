\set ON_ERROR_STOP on
\ir _harness.sql

begin;
set local lock_timeout = '2s';
do $p0$
declare
  v_failed boolean := false;
  v_error text;
  v_state text;
begin
  begin
    perform pg_temp.p0_commit(
      'p0-cert-' || current_setting('p0.run_id') || '-concurrent-b',
      null,
      '{}',
      pg_temp.p0_campaign_state(
        'p0-cert-' || current_setting('p0.run_id') || '-concurrent-b',
        'p0-org-' || current_setting('p0.run_id') || '-concurrent-b',
        'p0-campaign-' || current_setting('p0.run_id') || '-concurrent-b',
        'p0-cert-' || current_setting('p0.run_id') || '-concurrent-slug'
      )::text,
      '[]',
      '00000000-0000-4000-8000-000000000001',
      'P0 concurrent claim B',
      'true'
    );
  exception when others then
    v_failed := true;
    v_error := sqlerrm;
    v_state := sqlstate;
  end;
  if not v_failed
     or v_state not in ('55P03', '57014')
     or v_error !~* '(lock timeout|canceling statement)' then
    raise exception 'Concurrent claim was not serialized by the canonical unique ownership constraint; state=%, error=%', v_state, v_error;
  end if;
end;
$p0$;
rollback;
\echo P0_SESSION_B_SERIALIZED_AND_ROLLED_BACK
