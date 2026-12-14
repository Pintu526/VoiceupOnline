\set ON_ERROR_STOP on

begin;

create extension if not exists dblink;
create extension if not exists pgtap;

select plan(11);
select set_config('request.jwt.claim.role', 'service_role', true);

create temporary table f03_cert_context (
  fixture_key text primary key,
  workspace_id text not null,
  identifier_hash text not null,
  auth_event_key text not null,
  token_hash text not null,
  auth_user_id uuid not null,
  auth_email_hash text not null
) on commit drop;

insert into f03_cert_context
select
  'f03-' || gen_random_uuid()::text,
  'f03-workspace-' || gen_random_uuid()::text,
  'f03-email-' || gen_random_uuid()::text,
  'f03-event-' || gen_random_uuid()::text,
  'f03-token-' || gen_random_uuid()::text,
  gen_random_uuid(),
  'f03-owner-' || gen_random_uuid()::text;

create temporary table f03_issue_results (
  connection_name text primary key,
  status text not null
) on commit drop;

create temporary table f03_redeem_results (
  connection_name text primary key,
  status text not null
) on commit drop;

select dblink_connect(
  'f03_issue_a',
  format('dbname=%I', current_database())
);
select dblink_connect(
  'f03_issue_b',
  format('dbname=%I', current_database())
);

select dblink_exec(
  'f03_issue_a',
  $command$set request.jwt.claim.role = 'service_role'$command$
);
select dblink_exec(
  'f03_issue_b',
  $command$set request.jwt.claim.role = 'service_role'$command$
);

select dblink_send_query(
  'f03_issue_a',
  format(
    $query$
      with synchronized as materialized (select pg_sleep(0.1))
      select public.voiceup_issue_onboarding_email_proof(
        %L, %L, %L, %L, %L::uuid, %L, clock_timestamp() + interval '10 minutes'
      )->>'status' from synchronized;
    $query$,
    workspace_id,
    identifier_hash,
    token_hash,
    auth_event_key,
    auth_user_id,
    auth_email_hash
  )
)
from f03_cert_context;

select dblink_send_query(
  'f03_issue_b',
  format(
    $query$
      with synchronized as materialized (select pg_sleep(0.1))
      select public.voiceup_issue_onboarding_email_proof(
        %L, %L, %L, %L, %L::uuid, %L, clock_timestamp() + interval '10 minutes'
      )->>'status' from synchronized;
    $query$,
    workspace_id,
    identifier_hash,
    token_hash,
    auth_event_key,
    auth_user_id,
    auth_email_hash
  )
)
from f03_cert_context;

insert into f03_issue_results
select 'f03_issue_a', status
from dblink_get_result('f03_issue_a') as result(status text);
insert into f03_issue_results
select 'f03_issue_b', status
from dblink_get_result('f03_issue_b') as result(status text);

select is(
  (select count(*)::integer from f03_issue_results),
  2,
  'both concurrent issuance calls complete'
);
select is(
  (select array_agg(status order by status) from f03_issue_results),
  array['active', 'active']::text[],
  'both concurrent issuance calls return active'
);
select is(
  (
    select count(*)::integer
    from public.voiceup_otp_challenges
    where purpose = 'onboarding'
      and metadata->>'authEventKey' = (select auth_event_key from f03_cert_context)
  ),
  1,
  'concurrent issuance creates exactly one challenge'
);

select dblink_connect(
  'f03_redeem_a',
  format('dbname=%I', current_database())
);
select dblink_connect(
  'f03_redeem_b',
  format('dbname=%I', current_database())
);

select dblink_exec(
  'f03_redeem_a',
  $command$set request.jwt.claim.role = 'service_role'$command$
);
select dblink_exec(
  'f03_redeem_b',
  $command$set request.jwt.claim.role = 'service_role'$command$
);

select dblink_send_query(
  'f03_redeem_a',
  format(
    $query$
      with synchronized as materialized (select pg_sleep(0.1))
      select public.voiceup_consume_onboarding_email_proof(
        %L, %L, %L, %L::uuid, %L
      )->>'status' from synchronized;
    $query$,
    workspace_id,
    identifier_hash,
    token_hash,
    auth_user_id,
    auth_email_hash
  )
)
from f03_cert_context;

select dblink_send_query(
  'f03_redeem_b',
  format(
    $query$
      with synchronized as materialized (select pg_sleep(0.1))
      select public.voiceup_consume_onboarding_email_proof(
        %L, %L, %L, %L::uuid, %L
      )->>'status' from synchronized;
    $query$,
    workspace_id,
    identifier_hash,
    token_hash,
    auth_user_id,
    auth_email_hash
  )
)
from f03_cert_context;

insert into f03_redeem_results
select 'f03_redeem_a', status
from dblink_get_result('f03_redeem_a') as result(status text);
insert into f03_redeem_results
select 'f03_redeem_b', status
from dblink_get_result('f03_redeem_b') as result(status text);

select is(
  (select array_agg(status order by status) from f03_redeem_results),
  array['invalid', 'redeemed']::text[],
  'concurrent redemption returns exactly one success'
);

select is(
  (
    select count(*)::integer
    from public.voiceup_otp_challenges
    where purpose = 'onboarding'
      and metadata->>'authEventKey' = (select auth_event_key from f03_cert_context)
      and consumed_at is not null
  ),
  1,
  'concurrent redemption consumes exactly one challenge'
);

select is(
  (
    select public.voiceup_consume_onboarding_email_proof(
      workspace_id,
      identifier_hash,
      token_hash,
      auth_user_id,
      auth_email_hash
    )->>'status'
    from f03_cert_context
  ),
  'invalid',
  'replayed proof is rejected'
);

select dblink_connect(
  'f03_expiry',
  format('dbname=%I', current_database())
);
select dblink_exec(
  'f03_expiry',
  $command$set request.jwt.claim.role = 'service_role'$command$
);

select dblink_send_query(
  'f03_expiry',
  format(
    $query$
      select public.voiceup_issue_onboarding_email_proof(
        %L, %L, %L, %L, %L::uuid, %L, clock_timestamp() + interval '50 milliseconds'
      )->>'status';
    $query$,
    workspace_id,
    identifier_hash,
    'f03-expired-token-' || fixture_key,
    'f03-expired-event-' || fixture_key,
    auth_user_id,
    auth_email_hash
  )
)
from f03_cert_context;

select is(
  (
    select status
    from dblink_get_result('f03_expiry') as result(status text)
  ),
  'active',
  'short-lived proof can be issued'
);

select * from dblink_get_result('f03_expiry') as drained(status text);
select pg_sleep(0.1);

select dblink_send_query(
  'f03_expiry',
  format(
    $query$
      select public.voiceup_consume_onboarding_email_proof(
        %L, %L, %L, %L::uuid, %L
      )->>'status';
    $query$,
    workspace_id,
    identifier_hash,
    'f03-expired-token-' || fixture_key,
    auth_user_id,
    auth_email_hash
  )
)
from f03_cert_context;

select is(
  (
    select status
    from dblink_get_result('f03_expiry') as result(status text)
  ),
  'invalid',
  'expired proof is rejected'
);

select dblink_connect(
  'f03_identity',
  format('dbname=%I', current_database())
);
select dblink_exec(
  'f03_identity',
  $command$set request.jwt.claim.role = 'service_role'$command$
);

select dblink_send_query(
  'f03_identity',
  format(
    $query$
      select public.voiceup_consume_onboarding_email_proof(
        %L, %L, %L, %L::uuid, %L
      )->>'status';
    $query$,
    workspace_id,
    identifier_hash,
    token_hash,
    auth_user_id,
    'wrong-email-owner-' || fixture_key
  )
)
from f03_cert_context;

select is(
  (
    select status
    from dblink_get_result('f03_identity') as result(status text)
  ),
  'invalid',
  'wrong identity proof is rejected'
);

select dblink_connect(
  'f03_unauthorized',
  format('dbname=%I', current_database())
);
select dblink_exec(
  'f03_unauthorized',
  'set role anon'
);

do $unauthorized_issue$
declare
  v_context f03_cert_context%rowtype;
begin
  select * into v_context from f03_cert_context;
  begin
    perform * from dblink('f03_unauthorized',
    format(
      $query$
        select public.voiceup_issue_onboarding_email_proof(
          %L, %L, %L, %L, %L::uuid, %L, clock_timestamp() + interval '1 minute'
        );
      $query$,
      v_context.workspace_id,
      v_context.identifier_hash,
      v_context.token_hash,
      v_context.auth_event_key,
      v_context.auth_user_id,
      v_context.auth_email_hash
    )
    ) as result(value jsonb);
    raise exception 'expected unauthorized issuance to fail';
  exception when insufficient_privilege then
    perform set_config('f03.issue_denied', 'true', true);
  end;
end
$unauthorized_issue$;

do $unauthorized_consume$
declare
  v_context f03_cert_context%rowtype;
begin
  select * into v_context from f03_cert_context;
  begin
    perform * from dblink('f03_unauthorized',
    format(
      $query$
        select public.voiceup_consume_onboarding_email_proof(
          %L, %L, %L, %L::uuid, %L
        );
      $query$,
      v_context.workspace_id,
      v_context.identifier_hash,
      v_context.token_hash,
      v_context.auth_user_id,
      v_context.auth_email_hash
    )
    ) as result(value jsonb);
    raise exception 'expected unauthorized redemption to fail';
  exception when insufficient_privilege then
    perform set_config('f03.consume_denied', 'true', true);
  end;
end
$unauthorized_consume$;

select is(
  current_setting('f03.issue_denied')::boolean,
  true,
  'anon cannot issue onboarding email proof'
);
select is(
  current_setting('f03.consume_denied')::boolean,
  true,
  'anon cannot consume onboarding email proof'
);

select dblink_disconnect('f03_issue_a');
select dblink_disconnect('f03_issue_b');
select dblink_disconnect('f03_redeem_a');
select dblink_disconnect('f03_redeem_b');
select dblink_disconnect('f03_expiry');
select dblink_disconnect('f03_identity');
select dblink_disconnect('f03_unauthorized');

-- The independent sessions committed their synthetic rows outside this transaction.
select dblink_connect('f03_cleanup', format('dbname=%I', current_database()));
select dblink_exec('f03_cleanup', format(
  'delete from public.voiceup_otp_challenges where workspace_id = %L and purpose = %L',
  workspace_id, 'onboarding'
))
from f03_cert_context;
select dblink_disconnect('f03_cleanup');

select * from finish();

rollback;
