-- CP1-B/C: narrowly authorized contact-free dependent principals.
-- Prepared only. Auth remains the sole password/session authority.
begin;

create table public.voiceup_dependent_invitations (
  invitation_id uuid primary key default gen_random_uuid(),
  referrer_account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  token_hash text not null unique check (length(token_hash) = 64),
  expires_at timestamptz not null,
  reserved_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (expires_at > created_at),
  check (consumed_at is null or reserved_at is not null)
);

create table public.voiceup_dependent_provisioning_reservations (
  reservation_id uuid primary key default gen_random_uuid(),
  account_id uuid not null unique,
  invitation_id uuid not null references public.voiceup_dependent_invitations(invitation_id) on delete restrict,
  chosen_id text not null,
  internal_email text not null unique,
  secret_hash text not null check (length(secret_hash) = 64),
  auth_user_id uuid unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (expires_at > created_at),
  check (not (consumed_at is not null and cancelled_at is not null))
);

create unique index voiceup_dependent_active_invitation_unique
  on public.voiceup_dependent_provisioning_reservations(invitation_id) where cancelled_at is null;
create unique index voiceup_dependent_active_chosen_id_unique
  on public.voiceup_dependent_provisioning_reservations(chosen_id) where cancelled_at is null;

alter table public.voiceup_dependent_invitations enable row level security;
alter table public.voiceup_dependent_provisioning_reservations enable row level security;
revoke all on public.voiceup_dependent_invitations,
  public.voiceup_dependent_provisioning_reservations from public, anon, authenticated, service_role;

create function public.voiceup_issue_dependent_invitation(p_expected_auth_user_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_referrer uuid; v_token text := 'dep_inv_' || encode(gen_random_bytes(32), 'hex'); v_expiry timestamptz := clock_timestamp() + interval '30 minutes';
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_expected_auth_user_id is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_invitation_denied';
  end if;
  select a.account_id into v_referrer from public.voiceup_accounts a
  where a.auth_user_id = p_expected_auth_user_id and a.status = 'active'
    and (a.referrer_approval_status = 'approved'
      or (a.referrer_approval_status = 'not_required'
        and public.voiceup_has_confirmed_login_identifier(a.auth_user_id)))
  for share;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_invitation_denied'; end if;
  insert into public.voiceup_dependent_invitations(referrer_account_id, token_hash, expires_at)
  values(v_referrer, encode(digest(v_token, 'sha256'), 'hex'), v_expiry);
  return jsonb_build_object('invitationToken', v_token, 'expiresAt', v_expiry);
end;
$$;

create function public.voiceup_reserve_dependent_provisioning(p_invitation_token text, p_chosen_id text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_invite public.voiceup_dependent_invitations%rowtype; v_chosen text; v_account uuid := gen_random_uuid();
  v_secret text := encode(gen_random_bytes(32), 'hex'); v_alias text; v_reservation uuid; v_expiry timestamptz := clock_timestamp() + interval '5 minutes';
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  v_chosen := public.voiceup_normalize_universal_identifier('chosen_user_id', p_chosen_id);
  if v_chosen is null or nullif(btrim(coalesce(p_invitation_token, '')), '') is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  select * into v_invite from public.voiceup_dependent_invitations
  where token_hash = encode(digest(p_invitation_token, 'sha256'), 'hex')
    and reserved_at is null and consumed_at is null and expires_at > clock_timestamp()
  for update;
  if not found or not exists (
    select 1 from public.voiceup_accounts r where r.account_id = v_invite.referrer_account_id
      and r.status = 'active' and (r.referrer_approval_status = 'approved'
        or (r.referrer_approval_status = 'not_required'
          and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  ) then raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied'; end if;
  if exists (select 1 from public.voiceup_account_identifiers where identifier_kind = 'chosen_user_id' and normalized_value = v_chosen and active)
     or exists (select 1 from public.voiceup_dependent_provisioning_reservations where chosen_id = v_chosen and cancelled_at is null) then
    raise exception using errcode = '23505', message = 'voiceup:dependent_provisioning_conflict';
  end if;
  v_alias := 'd-' || v_account::text || '@cp1-auth.internal.invalid';
  insert into public.voiceup_dependent_provisioning_reservations(
    account_id, invitation_id, chosen_id, internal_email, secret_hash, expires_at
  ) values (v_account, v_invite.invitation_id, v_chosen, v_alias, encode(digest(v_secret, 'sha256'), 'hex'), v_expiry)
  returning reservation_id into v_reservation;
  update public.voiceup_dependent_invitations set reserved_at = clock_timestamp() where invitation_id = v_invite.invitation_id;
  return jsonb_build_object('reservationId', v_reservation, 'reservationSecret', v_secret,
    'accountId', v_account, 'chosenId', v_chosen, 'internalEmail', v_alias, 'expiresAt', v_expiry);
end;
$$;

create function public.voiceup_cancel_dependent_provisioning(p_reservation_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_invitation uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied'; end if;
  update public.voiceup_dependent_provisioning_reservations set cancelled_at = clock_timestamp()
  where reservation_id = p_reservation_id and consumed_at is null and cancelled_at is null and auth_user_id is null
  returning invitation_id into v_invitation;
  if v_invitation is not null then
    update public.voiceup_dependent_invitations set reserved_at = null
    where invitation_id = v_invitation and consumed_at is null;
  end if;
end;
$$;

create function public.voiceup_get_dependent_provisioning_result(p_reservation_id uuid, p_reservation_secret text)
returns jsonb language sql stable security definer set search_path = pg_catalog, public
as $$
  select case when auth.role()='service_role' then (
    select jsonb_build_object('status','activation_pending','accountId',r.account_id,'chosenId',r.chosen_id)
    from public.voiceup_dependent_provisioning_reservations r
    where r.reservation_id=p_reservation_id
      and r.secret_hash=encode(digest(p_reservation_secret,'sha256'),'hex')
      and r.auth_user_id is not null and r.consumed_at is not null and r.cancelled_at is null
  ) else null end;
$$;

-- Replaces the CP1-B disabled-state fence with an exact reservation gate.
create or replace function public.voiceup_guard_uncertified_internal_principal()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_old_internal boolean := false; v_new_internal boolean; v_reservation uuid; v_account uuid; v_secret text;
begin
  if tg_op = 'UPDATE' then
    v_old_internal := public.voiceup_is_internal_auth_email(old.email)
      or coalesce(old.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);
  end if;
  v_new_internal := public.voiceup_is_internal_auth_email(new.email)
    or coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    or coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false);
  if not v_new_internal and not v_old_internal then return new; end if;
  if tg_op = 'UPDATE' then
    if not v_old_internal or new.email is distinct from old.email or nullif(btrim(coalesce(new.phone, '')), '') is not null
       or nullif(btrim(coalesce(new.email_change, '')), '') is not null
       or nullif(btrim(coalesce(new.phone_change, '')), '') is not null
       or new.encrypted_password is distinct from old.encrypted_password
       or new.raw_app_meta_data ->> 'voiceup_account_id' is distinct from old.raw_app_meta_data ->> 'voiceup_account_id'
       or new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id' is distinct from old.raw_app_meta_data ->> 'voiceup_dependent_reservation_id'
       or new.raw_app_meta_data -> 'voiceup_dependent_principal' is distinct from 'true'::jsonb
       or new.raw_app_meta_data -> 'voiceup_internal_principal' is distinct from 'true'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:dependent_identity_change_denied';
    end if;
    return new;
  end if;
  begin
    v_reservation := (new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id')::uuid;
    v_account := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    v_secret := new.raw_app_meta_data ->> 'voiceup_dependent_reservation_secret';
  exception when others then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end;
  if new.raw_app_meta_data -> 'voiceup_dependent_principal' is distinct from 'true'::jsonb
     or new.raw_app_meta_data -> 'voiceup_internal_principal' is distinct from 'true'::jsonb
     or nullif(btrim(coalesce(new.phone, '')), '') is not null or new.email_confirmed_at is null
     or not exists (select 1 from public.voiceup_dependent_provisioning_reservations r
       where r.reservation_id = v_reservation and r.account_id = v_account and r.internal_email = lower(btrim(new.email))
         and r.secret_hash = encode(digest(v_secret, 'sha256'), 'hex') and r.expires_at > clock_timestamp()
         and r.consumed_at is null and r.cancelled_at is null and r.auth_user_id is null) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  return new;
end;
$$;

-- Cover every native Auth mutation that could add a contact or replace the
-- provider credential. Password change/recovery remains disabled until a
-- separately approved dependent recovery design exists.
drop trigger if exists voiceup_guard_uncertified_internal_principal_trigger on auth.users;
create trigger voiceup_guard_uncertified_internal_principal_trigger
before insert or update of email,email_change,phone,phone_change,encrypted_password,raw_app_meta_data on auth.users
for each row execute function public.voiceup_guard_uncertified_internal_principal();

-- Internal aliases are never copied into the personal identifier registry.
create or replace function public.voiceup_sync_auth_user_account()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_account_id uuid; v_email text; v_phone text; v_internal boolean;
begin
  v_internal := public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);
  if v_internal then
    v_account_id := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    insert into public.voiceup_accounts(account_id, auth_user_id, updated_at)
    values (v_account_id, new.id, clock_timestamp())
    on conflict (auth_user_id) do update set updated_at = excluded.updated_at;
    if exists (select 1 from public.voiceup_account_identifiers where account_id = v_account_id and identifier_kind in ('email','phone')) then
      raise exception using errcode = '23514', message = 'voiceup:internal_contact_registry_denied';
    end if;
    return new;
  end if;
  insert into public.voiceup_accounts(auth_user_id, updated_at) values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at returning account_id into v_account_id;
  if v_account_id is null then select account_id into v_account_id from public.voiceup_accounts where auth_user_id = new.id; end if;
  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);
  update public.voiceup_account_identifiers set active=false, verified_at=null, updated_at=clock_timestamp()
  where account_id=v_account_id and active and ((identifier_kind='email' and normalized_value is distinct from v_email)
    or (identifier_kind='phone' and normalized_value is distinct from v_phone));
  if v_email is not null then
    if exists(select 1 from public.voiceup_account_identifiers where identifier_kind='email' and normalized_value=v_email and account_id<>v_account_id) then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
    insert into public.voiceup_account_identifiers(account_id,identifier_kind,normalized_value,verified_at,active,updated_at)
    values(v_account_id,'email',v_email,new.email_confirmed_at,true,clock_timestamp())
    on conflict(identifier_kind,normalized_value) do update set verified_at=excluded.verified_at,active=true,updated_at=excluded.updated_at
    where voiceup_account_identifiers.account_id=excluded.account_id;
    if not found then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
  end if;
  if v_phone is not null then
    if exists(select 1 from public.voiceup_account_identifiers where identifier_kind='phone' and normalized_value=v_phone and account_id<>v_account_id) then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
    insert into public.voiceup_account_identifiers(account_id,identifier_kind,normalized_value,verified_at,active,updated_at)
    values(v_account_id,'phone',v_phone,new.phone_confirmed_at,true,clock_timestamp())
    on conflict(identifier_kind,normalized_value) do update set verified_at=excluded.verified_at,active=true,updated_at=excluded.updated_at
    where voiceup_account_identifiers.account_id=excluded.account_id;
    if not found then raise exception using errcode='23505',message='voiceup:identity_conflict'; end if;
  end if;
  return new;
end;
$$;

create function public.voiceup_finalize_dependent_principal()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_res public.voiceup_dependent_provisioning_reservations%rowtype; v_referrer uuid;
begin
  if not (public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)) then return new; end if;
  select * into v_res from public.voiceup_dependent_provisioning_reservations
  where reservation_id=(new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id')::uuid
    and account_id=(new.raw_app_meta_data ->> 'voiceup_account_id')::uuid
    and secret_hash=encode(digest(new.raw_app_meta_data ->> 'voiceup_dependent_reservation_secret','sha256'),'hex')
    and expires_at>clock_timestamp() and consumed_at is null and cancelled_at is null and auth_user_id is null
  for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_provisioning_denied'; end if;
  select i.referrer_account_id into v_referrer from public.voiceup_dependent_invitations i
  where i.invitation_id=v_res.invitation_id and i.reserved_at is not null and i.consumed_at is null for update;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_provisioning_denied'; end if;
  insert into public.voiceup_account_identifiers(account_id,identifier_kind,normalized_value)
  values(v_res.account_id,'chosen_user_id',v_res.chosen_id);
  update public.voiceup_accounts set referrer_account_id=v_referrer,referrer_association_permanent=true,
    referrer_approval_status='pending',status='suspended',updated_at=clock_timestamp()
  where account_id=v_res.account_id and auth_user_id=new.id and status='active' and referrer_account_id is null;
  if not found then raise exception using errcode='42501',message='voiceup:dependent_provisioning_denied'; end if;
  update public.voiceup_dependent_provisioning_reservations set auth_user_id=new.id,consumed_at=clock_timestamp()
  where reservation_id=v_res.reservation_id;
  update public.voiceup_dependent_invitations set consumed_at=clock_timestamp() where invitation_id=v_res.invitation_id;
  update auth.users set raw_app_meta_data=(raw_app_meta_data - 'voiceup_dependent_reservation_secret')
  where id=new.id;
  return new;
end;
$$;

drop trigger if exists zz_voiceup_finalize_dependent_principal_trigger on auth.users;
create trigger zz_voiceup_finalize_dependent_principal_trigger after insert on auth.users
for each row execute function public.voiceup_finalize_dependent_principal();

create or replace function public.voiceup_guard_dependent_identity()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, auth
as $$
declare v_user uuid := case when tg_op='DELETE' then old.user_id else new.user_id end; v_email text; v_dependent boolean;
begin
  select lower(btrim(u.email)), public.voiceup_is_internal_auth_email(u.email)
    and coalesce(u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb,false)
  into v_email,v_dependent from auth.users u where u.id=v_user;
  if not coalesce(v_dependent,false) then return case when tg_op='DELETE' then old else new end; end if;
  if tg_op='INSERT' and new.provider='email' and lower(btrim(new.provider_id))=v_email
     and not exists(select 1 from auth.identities i where i.user_id=v_user) then return new; end if;
  raise exception using errcode='42501',message='voiceup:dependent_identity_link_denied';
end;
$$;

do $$ begin
  if to_regclass('auth.identities') is not null then
    execute 'drop trigger if exists voiceup_guard_dependent_identity_trigger on auth.identities';
    execute 'create trigger voiceup_guard_dependent_identity_trigger before insert or update or delete on auth.identities for each row execute function public.voiceup_guard_dependent_identity()';
  end if;
end $$;

-- Ordinary Account IDs retain their unchanged native password. Approved
-- dependents resolve only to the reserved alias and require the server-keyed
-- provider credential produced by the Edge boundary.
create or replace function public.voiceup_resolve_account_password_login(p_account_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_result jsonb;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='voiceup:authentication_denied'; end if;
  select jsonb_build_object('authUserId',u.id,'kind','email','value',lower(btrim(u.email)),'passwordMode','dependent_peppered')
  into v_result from public.voiceup_accounts a join auth.users u on u.id=a.auth_user_id
  join public.voiceup_dependent_provisioning_reservations r on r.account_id=a.account_id and r.auth_user_id=u.id and r.consumed_at is not null and r.cancelled_at is null
  where a.account_id=p_account_id and a.status='active' and a.referrer_approval_status='approved' and a.referrer_association_permanent
    and u.deleted_at is null and public.voiceup_is_internal_auth_email(u.email)
    and u.raw_app_meta_data @> '{"voiceup_dependent_principal":true,"voiceup_internal_principal":true}'::jsonb;
  if v_result is not null then return v_result; end if;
  select jsonb_build_object('authUserId',u.id,
    'kind',case when u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null then 'email' else 'phone' end,
    'value',case when u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null then lower(btrim(u.email)) else u.phone end,
    'passwordMode','native') into v_result
  from public.voiceup_accounts a join auth.users u on u.id=a.auth_user_id
  where a.account_id=p_account_id and a.status='active' and a.referrer_approval_status='not_required' and u.deleted_at is null
    and not public.voiceup_is_internal_auth_email(u.email)
    and not coalesce(u.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb,false)
    and ((u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null)
      or (u.phone_confirmed_at is not null and nullif(btrim(u.phone),'') is not null));
  return v_result;
end;
$$;

create function public.voiceup_get_dependent_account_manifest(p_expected_auth_user_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog, public
as $$
  select jsonb_build_object('authUserId',a.auth_user_id,'accountId',a.account_id,'chosenId',i.normalized_value,
    'status',a.status,'approvalStatus',a.referrer_approval_status,'profileComplete',a.profile_completion_status='complete',
    'participations',coalesce((select jsonb_agg(jsonb_build_object('id',p.participation_id,'workspaceId',p.workspace_id,
      'campaignId',p.campaign_id,'decision',p.decision)
      order by p.submitted_at desc) from public.voiceup_dependent_participations p where p.account_id=a.account_id),'[]'::jsonb))
  from public.voiceup_accounts a join public.voiceup_account_identifiers i on i.account_id=a.account_id
    and i.identifier_kind='chosen_user_id' and i.active
  join auth.users u on u.id=a.auth_user_id
  where auth.role()='authenticated' and auth.uid()=p_expected_auth_user_id and a.auth_user_id=auth.uid()
    and public.voiceup_is_internal_auth_email(u.email) and u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb;
$$;

revoke all on function public.voiceup_issue_dependent_invitation(uuid),
  public.voiceup_reserve_dependent_provisioning(text,text), public.voiceup_cancel_dependent_provisioning(uuid),
  public.voiceup_get_dependent_provisioning_result(uuid,text) from public,anon,authenticated;
grant execute on function public.voiceup_issue_dependent_invitation(uuid),
  public.voiceup_reserve_dependent_provisioning(text,text), public.voiceup_cancel_dependent_provisioning(uuid),
  public.voiceup_get_dependent_provisioning_result(uuid,text) to service_role;
revoke all on function public.voiceup_get_dependent_account_manifest(uuid) from public,anon,service_role;
grant execute on function public.voiceup_get_dependent_account_manifest(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
