-- Prepared only. Existing permanent UUIDs are the public Account IDs. No owner,
-- historical signer, phone key, earned benefit or password is rewritten.
begin;

do $$ begin
  if exists (select 1 from auth.users where lower(btrim(coalesce(email, ''))) ~ '@([a-z0-9-]+\.)*cp1-auth\.internal\.invalid$'
    or coalesce(raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
    or coalesce(raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)) then
    raise exception 'Existing internal principals require explicit evidence and endpoint review before this migration; no automatic conversion';
  end if;
end $$;

create function public.voiceup_is_internal_auth_email(p_email text)
returns boolean language sql immutable set search_path = pg_catalog
as $$ select coalesce(lower(btrim(p_email)) ~ '@([a-z0-9-]+\.)*cp1-auth\.internal\.invalid$', false) $$;

-- Bound resolver abuse per supplied UUID (including nonexistent UUIDs), without
-- a public account-existence endpoint. No password, address or session stored.
create table public.voiceup_account_password_attempts (
  account_id uuid primary key,
  window_start timestamptz not null,
  attempts integer not null check (attempts > 0)
);
alter table public.voiceup_account_password_attempts enable row level security;
revoke all on public.voiceup_account_password_attempts from public, anon, authenticated, service_role;

create function public.voiceup_admit_account_password_login(p_account_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_attempts integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_account_id is null then
    raise exception using errcode = '42501', message = 'voiceup:authentication_denied';
  end if;
  insert into public.voiceup_account_password_attempts(account_id, window_start, attempts)
  values (p_account_id, clock_timestamp(), 1)
  on conflict (account_id) do update set
    attempts = case when voiceup_account_password_attempts.window_start <= clock_timestamp() - interval '1 minute' then 1 else least(voiceup_account_password_attempts.attempts + 1, 31) end,
    window_start = case when voiceup_account_password_attempts.window_start <= clock_timestamp() - interval '1 minute' then clock_timestamp() else voiceup_account_password_attempts.window_start end
  returning attempts into v_attempts;
  return v_attempts <= 30;
end;
$$;

create function public.voiceup_resolve_account_password_login(p_account_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_result jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:authentication_denied';
  end if;
  select jsonb_build_object('authUserId', u.id,
    'kind', case when u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null then 'email' else 'phone' end,
    'value', case when u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null then lower(btrim(u.email)) else u.phone end)
  into v_result
  from public.voiceup_accounts a join auth.users u on u.id = a.auth_user_id
  where a.account_id = p_account_id and a.status = 'active' and a.referrer_approval_status = 'not_required'
    and u.deleted_at is null
    and not public.voiceup_is_internal_auth_email(u.email)
    and not coalesce(u.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
    and not coalesce(u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    and ((u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null)
      or (u.phone_confirmed_at is not null and nullif(btrim(u.phone), '') is not null));
  return v_result;
end;
$$;

-- Fail closed while internal-principal native endpoint and evidence consumers
-- are uncertified. There is deliberately no switch or exception to enable this
-- guard through client metadata, service API signup, or an environment typo.
-- Existing ordinary users and existing ownership records are not modified.
create function public.voiceup_guard_uncertified_internal_principal()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if public.voiceup_is_internal_auth_email(new.email)
     or public.voiceup_is_internal_auth_email(new.email_change)
     or coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false)
     or coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false) then
    raise exception using errcode = '42501', message = 'voiceup:internal_provisioning_not_certified';
  end if;
  return new;
end;
$$;
create trigger voiceup_guard_uncertified_internal_principal_trigger
before insert or update of email, email_change, raw_app_meta_data on auth.users
for each row execute function public.voiceup_guard_uncertified_internal_principal();

-- Permanent means permanent even for privileged application writers.
create function public.voiceup_preserve_account_principal()
returns trigger language plpgsql set search_path = pg_catalog
as $$ begin
  if new.account_id is distinct from old.account_id or new.auth_user_id is distinct from old.auth_user_id then
    raise exception using errcode = '23514', message = 'voiceup:permanent_account_change_denied';
  end if;
  return new;
end; $$;
create trigger voiceup_preserve_account_principal_trigger
before update of account_id, auth_user_id on public.voiceup_accounts
for each row execute function public.voiceup_preserve_account_principal();

revoke all on function public.voiceup_is_internal_auth_email(text),
 public.voiceup_guard_uncertified_internal_principal(), public.voiceup_preserve_account_principal(),
 public.voiceup_admit_account_password_login(uuid), public.voiceup_resolve_account_password_login(uuid)
 from public, anon, authenticated;
grant execute on function public.voiceup_is_internal_auth_email(text) to service_role;
grant execute on function public.voiceup_admit_account_password_login(uuid), public.voiceup_resolve_account_password_login(uuid) to service_role;
commit;
