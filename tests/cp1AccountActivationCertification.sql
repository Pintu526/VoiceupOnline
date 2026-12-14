-- Run in an isolated CP1 scratch database after the activation migration.
begin;

create function pg_temp.assert_cp1(ok boolean, scenario text) returns void
language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'CP1 failure: %', scenario; end if;
  raise notice 'PASS: %', scenario;
end;
$$;

do $fixture$
declare
  pending uuid := gen_random_uuid();
  recovering uuid := gen_random_uuid();
  unconfirmed uuid := gen_random_uuid();
  existing uuid := gen_random_uuid();
  sequenced uuid := gen_random_uuid();
  account_before uuid;
  first_attempt uuid;
  next_attempt uuid;
  recovery_attempt uuid;
  sequence_attempt uuid;
begin
  if current_database() !~ '^voiceup_cert_cp1_[0-9a-f]{12}$' or (
    inet_server_addr() is not null and (
      inet_server_addr() <> '127.0.0.1'::inet
      or current_setting('listen_addresses') <> '127.0.0.1'
      or replace(current_setting('data_directory'), chr(92), '/') !~ '/VoiceUp-CP1-cert-[A-Za-z0-9]+/pgdata$'
    )
  ) then
    raise exception 'CP1 fixture requires its isolated Unix-socket or dedicated loopback-only temporary cluster';
  end if;

  insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  select id, 'authenticated', 'authenticated', id::text || '@example.invalid', 'fixture-initial-hash',
    case when id <> unconfirmed then now() end,
    jsonb_build_object('voiceup_enrollment_pending', id <> existing), '{}'
  from unnest(array[pending, recovering, unconfirmed, existing, sequenced]) id;

  select account_id into strict account_before from public.voiceup_accounts where auth_user_id = pending;
  perform pg_temp.assert_cp1(not has_function_privilege('anon', 'public.voiceup_begin_password_finalization(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.voiceup_begin_password_finalization(uuid)', 'execute'),
    'public and authenticated roles cannot issue enrollment reservations');

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    perform public.voiceup_begin_password_finalization(pending);
    raise exception 'Missing service-role denial';
  exception when insufficient_privilege then
    perform pg_temp.assert_cp1(sqlerrm = 'voiceup:service_role_required', 'wrong JWT role rejected');
  end;

  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform pg_temp.assert_cp1(public.voiceup_begin_password_finalization(unconfirmed) is null
    and public.voiceup_begin_password_finalization(existing) is null, 'unconfirmed and existing accounts cannot reserve');
  first_attempt := public.voiceup_begin_password_finalization(pending);
  perform pg_temp.assert_cp1(first_attempt is not null and public.voiceup_begin_password_finalization(pending) is null,
    'pending verified account gets only one active reservation');

  update public.voiceup_accounts set password_finalization_reserved_at = clock_timestamp() - interval '31 seconds'
  where auth_user_id = pending;
  next_attempt := public.voiceup_begin_password_finalization(pending);
  perform pg_temp.assert_cp1(next_attempt is not null and next_attempt <> first_attempt, 'timed-out finalization can retry with a new reservation');

  begin
    update auth.users set encrypted_password = 'fixture-old-request', raw_app_meta_data = jsonb_build_object(
      'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', first_attempt) where id = pending;
    raise exception 'Stale provider update succeeded';
  exception when insufficient_privilege then
    perform pg_temp.assert_cp1(sqlerrm = 'voiceup:invalid_enrollment_attempt', 'delayed old provider update cannot replace the retry');
  end;

  begin
    update auth.users set encrypted_password = 'fixture-rollback', raw_app_meta_data = jsonb_build_object(
      'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', next_attempt) where id = pending;
    raise exception using errcode = 'P0002', message = 'rollback fixture update';
  exception when no_data_found then
    perform pg_temp.assert_cp1((select password_finalization_attempt_id = next_attempt from public.voiceup_accounts where auth_user_id = pending)
      and (select encrypted_password = 'fixture-initial-hash' from auth.users where id = pending),
      'provider password and reservation roll back together');
  end;

  update auth.users set raw_app_meta_data = raw_app_meta_data ||
    '{"fixture_marker":"retained","concurrent_marker":"current"}'::jsonb where id = pending;
  update auth.users set encrypted_password = 'fixture-updated-hash', raw_app_meta_data = jsonb_build_object(
    'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', next_attempt,
    'fixture_marker', 'stale', 'unapproved_key', 'discarded') where id = pending;
  perform pg_temp.assert_cp1((select encrypted_password = 'fixture-updated-hash'
      and raw_app_meta_data = '{"voiceup_enrollment_pending":false,"fixture_marker":"retained","concurrent_marker":"current"}'::jsonb from auth.users where id = pending)
    and (select account_id = account_before and password_finalization_attempt_id is null
      and password_finalization_reserved_at is null from public.voiceup_accounts where auth_user_id = pending),
    'successful activation preserves the account ID and consumes its private reservation');

  begin
    update auth.users set encrypted_password = 'fixture-replayed-hash', raw_app_meta_data = jsonb_build_object(
      'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', next_attempt) where id = pending;
    raise exception 'Reservation replay succeeded';
  exception when insufficient_privilege then
    perform pg_temp.assert_cp1(sqlerrm = 'voiceup:invalid_enrollment_attempt', 'replay cannot replace an active password');
  end;

  recovery_attempt := public.voiceup_begin_password_finalization(recovering);
  update auth.users set encrypted_password = 'fixture-recovery-hash' where id = recovering;
  perform pg_temp.assert_cp1(recovery_attempt is not null
    and (select raw_app_meta_data -> 'voiceup_enrollment_pending' = 'false'::jsonb from auth.users where id = recovering)
    and (select password_finalization_attempt_id is null from public.voiceup_accounts where auth_user_id = recovering),
    'native password recovery completes enrollment and cancels stale work');

  update auth.users set encrypted_password = 'fixture-existing-new-hash' where id = existing;
  perform pg_temp.assert_cp1((select encrypted_password = 'fixture-existing-new-hash' from auth.users where id = existing),
    'existing native password changes still work');

  sequence_attempt := public.voiceup_begin_password_finalization(sequenced);
  begin
    update auth.users set encrypted_password = 'fixture-sequenced-bad' where id = sequenced;
    update auth.users set raw_app_meta_data = jsonb_build_object(
      'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', first_attempt) where id = sequenced;
    raise exception 'Wrong nonce accepted after password-first provider write';
  exception when insufficient_privilege then
    perform pg_temp.assert_cp1((select encrypted_password = 'fixture-initial-hash'
      and raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb from auth.users where id = sequenced)
      and (select password_finalization_attempt_id = sequence_attempt
        and password_finalization_write_transaction is null from public.voiceup_accounts where auth_user_id = sequenced),
      'wrong provider nonce rolls back password-first write and restores reservation');
  end;
  update auth.users set raw_app_meta_data = raw_app_meta_data || '{"current_marker":"preserved"}'::jsonb where id = sequenced;
  update auth.users set encrypted_password = 'fixture-sequenced-good' where id = sequenced;
  update auth.users set raw_app_meta_data = jsonb_build_object(
    'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', sequence_attempt, 'current_marker', 'stale') where id = sequenced;
  perform pg_temp.assert_cp1((select encrypted_password = 'fixture-sequenced-good'
      and raw_app_meta_data = '{"voiceup_enrollment_pending":false,"current_marker":"preserved"}'::jsonb from auth.users where id = sequenced),
    'password-first then metadata provider transaction preserves exact nonce and locked metadata');
  set constraints auth.voiceup_clear_enrollment_transaction_proof_trigger immediate;
  perform pg_temp.assert_cp1((select password_finalization_write_transaction is null
      and password_finalization_write_attempt_id is null and password_finalization_write_reserved_at is null
      and password_finalization_attempt_id is null from public.voiceup_accounts where auth_user_id = sequenced),
    'deferred trigger removes private transaction proof before commit');
  begin
    update auth.users set raw_app_meta_data = jsonb_build_object(
      'voiceup_enrollment_pending', false, 'voiceup_enrollment_attempt', sequence_attempt) where id = sequenced;
    raise exception 'Cleaned transaction proof was replayed';
  exception when insufficient_privilege then
    perform pg_temp.assert_cp1(sqlerrm = 'voiceup:invalid_enrollment_attempt', 'metadata-only nonce replay fails without transaction proof');
  end;
  set constraints auth.voiceup_clear_enrollment_transaction_proof_trigger deferred;
end;
$fixture$;

rollback;
