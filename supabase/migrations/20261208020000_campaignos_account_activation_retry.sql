begin;

alter table public.voiceup_accounts
  add column if not exists password_finalization_attempt_id uuid,
  add column if not exists password_finalization_write_transaction bigint,
  add column if not exists password_finalization_write_attempt_id uuid,
  add column if not exists password_finalization_write_reserved_at timestamptz;

-- The provider carries this short-lived reservation into its Auth update. The
-- Auth transaction checks it before persisting a password, even after a timeout.
create function public.voiceup_begin_password_finalization(p_auth_user_id uuid)
returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_attempt uuid := gen_random_uuid();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  update public.voiceup_accounts a
  set password_finalization_reserved_at = clock_timestamp(),
      password_finalization_attempt_id = v_attempt,
      updated_at = clock_timestamp()
  where a.auth_user_id = p_auth_user_id
    and a.status = 'active'
    and (a.password_finalization_attempt_id is null
         or a.password_finalization_reserved_at < clock_timestamp() - interval '30 seconds')
    and exists (
      select 1 from auth.users u
      where u.id = a.auth_user_id
        and u.raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb
        and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
    );

  if not found then return null; end if;
  return v_attempt;
end;
$function$;

revoke all on function public.voiceup_begin_password_finalization(uuid) from public, anon, authenticated;
grant execute on function public.voiceup_begin_password_finalization(uuid) to service_role;

create function public.voiceup_guard_enrollment_password_update()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_token text := new.raw_app_meta_data ->> 'voiceup_enrollment_attempt';
  v_pending boolean := coalesce(old.raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb, false);
  v_password_changed boolean := new.encrypted_password is distinct from old.encrypted_password;
begin
  if v_token is not null then
    if new.raw_app_meta_data -> 'voiceup_enrollment_pending' is distinct from 'false'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;

    if v_pending and v_password_changed then
      -- Supports providers which persist password and metadata in one statement.
      update public.voiceup_accounts a
      set password_finalization_write_transaction = txid_current(),
          password_finalization_write_attempt_id = a.password_finalization_attempt_id,
          password_finalization_write_reserved_at = a.password_finalization_reserved_at,
          password_finalization_reserved_at = null,
          password_finalization_attempt_id = null,
          updated_at = clock_timestamp()
      where a.auth_user_id = old.id and a.status = 'active'
        and a.password_finalization_attempt_id::text = v_token
        and a.password_finalization_reserved_at >= clock_timestamp() - interval '30 seconds';
      if not found then
        raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
      end if;
    elsif not v_pending and not v_password_changed then
      -- GoTrue 2.194 writes password FIRST, then app metadata in the SAME
      -- transaction. The password trigger privately carries the exact reserved
      -- attempt to this second statement. Never authorize a new password here.
      perform 1 from public.voiceup_accounts a
      where a.auth_user_id = old.id and a.status = 'active'
        and a.password_finalization_write_transaction = txid_current()
        and a.password_finalization_write_attempt_id::text = v_token
        and a.password_finalization_write_reserved_at >= clock_timestamp() - interval '30 seconds'
      for update;
      if not found then
        raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
      end if;
    else
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;

    -- Ignore stale provider snapshots and any unrelated metadata changes in an
    -- enrollment request. Only the locked Auth row's current keys survive.
    new.raw_app_meta_data := jsonb_set(
      old.raw_app_meta_data - 'voiceup_enrollment_attempt',
      '{voiceup_enrollment_pending}', 'false'::jsonb
    );
  elsif v_pending and v_password_changed then
    -- Native authenticated recovery is still supported. For an enrollment
    -- worker, GoTrue's later metadata statement MUST carry the correct nonce;
    -- an invalid/stale nonce aborts its whole transaction, including this write.
    if new.raw_app_meta_data -> 'voiceup_enrollment_pending' is distinct from 'true'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;
    update public.voiceup_accounts a
    set password_finalization_write_transaction = txid_current(),
        password_finalization_write_attempt_id = a.password_finalization_attempt_id,
        password_finalization_write_reserved_at = a.password_finalization_reserved_at,
        password_finalization_reserved_at = null,
        password_finalization_attempt_id = null,
        updated_at = clock_timestamp()
    where a.auth_user_id = old.id and a.status = 'active';
    if not found then
      raise exception using errcode = '42501', message = 'voiceup:invalid_enrollment_attempt';
    end if;
    new.raw_app_meta_data := jsonb_set(new.raw_app_meta_data, '{voiceup_enrollment_pending}', 'false'::jsonb);
  end if;
  return new;
end;
$function$;

revoke all on function public.voiceup_guard_enrollment_password_update() from public, anon, authenticated;

create trigger voiceup_guard_enrollment_password_update_trigger
before update of encrypted_password, raw_app_meta_data on auth.users
for each row execute function public.voiceup_guard_enrollment_password_update();

-- The proof may authorize only later statements of this exact transaction.
-- Remove it before commit; rollback restores both password and reservation.
create function public.voiceup_clear_enrollment_transaction_proof()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  update public.voiceup_accounts a
  set password_finalization_write_transaction = null,
      password_finalization_write_attempt_id = null,
      password_finalization_write_reserved_at = null
  where a.auth_user_id = new.id
    and a.password_finalization_write_transaction = txid_current();
  return null;
end;
$function$;
revoke all on function public.voiceup_clear_enrollment_transaction_proof() from public, anon, authenticated;
create constraint trigger voiceup_clear_enrollment_transaction_proof_trigger
after update on auth.users deferrable initially deferred
for each row execute function public.voiceup_clear_enrollment_transaction_proof();

-- A code is submitted to Auth only for the signed-in owner's pending change.
create function public.voiceup_has_pending_identifier_change(p_auth_user_id uuid, p_kind text, p_value text)
returns boolean
language sql stable security definer set search_path = pg_catalog, public
as $function$
  select coalesce(auth.role(), '') = 'service_role' and exists (
    select 1 from auth.users u where u.id = p_auth_user_id and (
      (p_kind = 'email' and public.voiceup_normalize_universal_identifier('email', u.email_change) = p_value)
      or (p_kind = 'phone' and public.voiceup_normalize_universal_identifier('phone', u.phone_change) = p_value)
    )
  );
$function$;

revoke all on function public.voiceup_has_pending_identifier_change(uuid, text, text) from public, anon, authenticated;
grant execute on function public.voiceup_has_pending_identifier_change(uuid, text, text) to service_role;

notify pgrst, 'reload schema';
commit;
