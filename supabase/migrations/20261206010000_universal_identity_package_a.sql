-- VoiceUp Business OS Universal Identity Framework -- Package A.
-- Additive only. This migration is prepared locally and is not applied by this change.
begin;

create extension if not exists pgcrypto;

create table if not exists public.voiceup_accounts (
  account_id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  referrer_account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  referrer_association_permanent boolean not null default false,
  referrer_approval_status text not null default 'not_required'
    check (referrer_approval_status in ('not_required', 'pending', 'approved', 'rejected')),
  profile_completion_status text not null default 'incomplete'
    check (profile_completion_status in ('incomplete', 'complete')),
  promotion_eligible boolean not null default false,
  gaupoints_eligible boolean not null default false,
  certificate_download_eligible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint voiceup_accounts_future_eligibility_guard check (
    (referrer_approval_status in ('not_required', 'approved') and profile_completion_status = 'complete')
    or (not promotion_eligible and not gaupoints_eligible and not certificate_download_eligible)
  ),
  constraint voiceup_accounts_referrer_shape check (
    (referrer_account_id is null and not referrer_association_permanent)
    or (referrer_account_id is not null and referrer_association_permanent)
  )
);

create table if not exists public.voiceup_account_identifiers (
  identifier_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  identifier_kind text not null check (identifier_kind in ('email', 'phone', 'chosen_user_id')),
  normalized_value text not null,
  verified_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (identifier_kind, normalized_value),
  unique (account_id, identifier_kind, normalized_value),
  constraint voiceup_account_identifiers_not_blank check (
    normalized_value = btrim(normalized_value) and normalized_value <> ''
  )
);

create index if not exists voiceup_account_identifiers_account_idx
  on public.voiceup_account_identifiers(account_id, active, identifier_kind);

create table if not exists public.voiceup_account_enrollment_contexts (
  context_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  campaign_slug text not null,
  supporter_id text not null,
  status text not null default 'activation_pending'
    check (status in ('activation_pending', 'activated', 'conflict', 'expired')),
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  unique (account_id, workspace_id, campaign_id, supporter_id)
);

create table if not exists public.voiceup_account_supporter_links (
  link_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null,
  supporter_id text not null,
  historical_campaign_slug text not null,
  linked_at timestamptz not null default now(),
  linked_by_auth_user_id uuid not null references auth.users(id) on delete restrict,
  unique (workspace_id, campaign_id, supporter_id),
  unique (account_id, workspace_id, campaign_id)
);

comment on table public.voiceup_accounts is
  'Permanent Business OS account identity. auth.users remains the only password authority.';
comment on table public.voiceup_account_identifiers is
  'Server-normalized login identifiers. Chosen IDs are a Package B extension point only.';
comment on table public.voiceup_account_supporter_links is
  'Additive account-to-historical-participation links; signer and referral keys are never rewritten.';

create or replace function public.voiceup_normalize_universal_identifier(
  p_kind text, p_value text
) returns text
language plpgsql immutable set search_path = pg_catalog, public
as $function$
declare v_value text := btrim(coalesce(p_value, '')); v_digits text;
begin
  if p_kind = 'email' then
    v_value := lower(v_value);
    if length(v_value) > 254 or v_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then return null; end if;
    return v_value;
  elsif p_kind = 'phone' then
    v_digits := regexp_replace(v_value, '[^0-9]', '', 'g');
    if length(v_digits) < 8 or length(v_digits) > 15 then return null; end if;
    return '+' || v_digits;
  elsif p_kind = 'chosen_user_id' then
    v_value := lower(v_value);
    if v_value !~ '^[a-z][a-z0-9._-]{3,31}$' then return null; end if;
    return v_value;
  end if;
  return null;
end;
$function$;

create or replace function public.voiceup_sync_auth_user_account()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_account_id uuid; v_email text; v_phone text;
begin
  insert into public.voiceup_accounts(auth_user_id, updated_at)
  values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at
  returning account_id into v_account_id;

  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);

    update public.voiceup_account_identifiers
      set active = false,
          verified_at = null,
          updated_at = clock_timestamp()
      where account_id = v_account_id
        and active = true
        and (
          (identifier_kind = 'email'
            and normalized_value is distinct from v_email)
          or
          (identifier_kind = 'phone'
            and normalized_value is distinct from v_phone)
        );


  if v_email is not null then
    if exists (select 1 from public.voiceup_account_identifiers where identifier_kind = 'email' and normalized_value = v_email and account_id <> v_account_id) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
    insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at, active, updated_at)
    values (v_account_id, 'email', v_email, new.email_confirmed_at, true, clock_timestamp())
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;
    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;

  if v_phone is not null then
    if exists (select 1 from public.voiceup_account_identifiers where identifier_kind = 'phone' and normalized_value = v_phone and account_id <> v_account_id) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
    insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at, active, updated_at)
    values (v_account_id, 'phone', v_phone, new.phone_confirmed_at, true, clock_timestamp())
    on conflict (identifier_kind, normalized_value) do update
      set verified_at = excluded.verified_at,
          active = true,
          updated_at = excluded.updated_at
      where voiceup_account_identifiers.account_id = excluded.account_id;
    if not found then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists voiceup_sync_auth_user_account_trigger on auth.users;
create trigger voiceup_sync_auth_user_account_trigger
after insert or update of email, phone, email_confirmed_at, phone_confirmed_at on auth.users
for each row execute function public.voiceup_sync_auth_user_account();

-- Backfill existing auth principals explicitly; the trigger owns subsequent changes.
insert into public.voiceup_accounts(auth_user_id)
select id from auth.users on conflict (auth_user_id) do nothing;

insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at)
select account.account_id, 'email', public.voiceup_normalize_universal_identifier('email', users.email), users.email_confirmed_at
from auth.users users join public.voiceup_accounts account on account.auth_user_id = users.id
where public.voiceup_normalize_universal_identifier('email', users.email) is not null
on conflict (identifier_kind, normalized_value) do nothing;

insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value, verified_at)
select account.account_id, 'phone', public.voiceup_normalize_universal_identifier('phone', users.phone), users.phone_confirmed_at
from auth.users users join public.voiceup_accounts account on account.auth_user_id = users.id
where public.voiceup_normalize_universal_identifier('phone', users.phone) is not null
on conflict (identifier_kind, normalized_value) do nothing;

create or replace function public.voiceup_preserve_permanent_referrer()
returns trigger language plpgsql set search_path = pg_catalog, public
as $function$
begin
  if old.referrer_account_id is not null and new.referrer_account_id is distinct from old.referrer_account_id then
    raise exception using errcode = '23514', message = 'voiceup:permanent_referrer_change_forbidden';
  end if;
  return new;
end;
$function$;

drop trigger if exists voiceup_preserve_permanent_referrer_trigger on public.voiceup_accounts;
create trigger voiceup_preserve_permanent_referrer_trigger
before update on public.voiceup_accounts for each row execute function public.voiceup_preserve_permanent_referrer();

create or replace function public.voiceup_bind_account_enrollment_context(
  p_auth_user_id uuid, p_campaign_id text, p_campaign_slug text, p_supporter_id text
) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_account_id uuid; v_workspace_id text; v_slug text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if nullif(btrim(coalesce(p_campaign_id, '')), '') is null or nullif(btrim(coalesce(p_supporter_id, '')), '') is null then return; end if;
  select account_id into v_account_id from public.voiceup_accounts where auth_user_id = p_auth_user_id;
  select workspace_id, normalized_slug into v_workspace_id, v_slug
  from public.voiceup_campaign_identity_registry
  where campaign_id = p_campaign_id and normalized_slug = lower(btrim(coalesce(p_campaign_slug, '')));
  if v_account_id is null or v_workspace_id is null then return; end if;
  insert into public.voiceup_account_enrollment_contexts(
    account_id, workspace_id, campaign_id, campaign_slug, supporter_id
  ) values (v_account_id, v_workspace_id, p_campaign_id, v_slug, btrim(p_supporter_id))
  on conflict (account_id, workspace_id, campaign_id, supporter_id) do nothing;
end;
$function$;

create or replace function public.voiceup_activate_account_contexts()
returns integer
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_account public.voiceup_accounts%rowtype; v_context record; v_user auth.users%rowtype;
  v_count integer := 0;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'voiceup:authentication_required'; end if;
  select * into v_account from public.voiceup_accounts where auth_user_id = auth.uid();
  select * into v_user from auth.users where id = auth.uid();
  if v_account.account_id is null or v_account.status is distinct from 'active' or (v_user.email_confirmed_at is null and v_user.phone_confirmed_at is null) then
    raise exception using errcode = '42501', message = 'voiceup:verified_identifier_required';
  end if;
  for v_context in select * from public.voiceup_account_enrollment_contexts
    where account_id = v_account.account_id and status = 'activation_pending' for update
  loop
    -- Universal identity extends the canonical ownership mapping.
    -- A matching email or phone alone never establishes ownership.
    if not exists (
      select 1
      from public.voiceup_supporter_accounts ownership
      where ownership.auth_user_id = auth.uid()
        and ownership.workspace_id = v_context.workspace_id
        and ownership.campaign_id = v_context.campaign_id
        and ownership.supporter_id = v_context.supporter_id
    ) then
      continue;
    end if;
    insert into public.voiceup_account_supporter_links(
      account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id
    ) values (
      v_account.account_id, v_context.workspace_id, v_context.campaign_id,
      v_context.supporter_id, v_context.campaign_slug, auth.uid()
    ) on conflict do nothing;
    -- Confirm the exact ownership link exists before activation.
    -- Never treat an unrelated uniqueness conflict as success.
    if not exists (
      select 1
      from public.voiceup_account_supporter_links link
      where link.account_id = v_account.account_id
        and link.workspace_id = v_context.workspace_id
        and link.campaign_id = v_context.campaign_id
        and link.supporter_id = v_context.supporter_id
    ) then
      update public.voiceup_account_enrollment_contexts
        set status = 'conflict'
        where context_id = v_context.context_id;
      continue;
    end if;

    update public.voiceup_account_enrollment_contexts
      set status = 'activated', activated_at = clock_timestamp() where context_id = v_context.context_id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

-- Direct participation uses the existing screen-safe transaction internally,
-- then atomically expires the private token and records truthful non-ownership evidence.
create or replace function public.mutate_voiceup_public_participation_direct(
  p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_phone text,
  p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb,
  p_has_location_reference boolean, p_location_reference jsonb,
  p_has_requested_location_reference boolean, p_requested_location_reference jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $function$
declare v_phone text; v_campaign jsonb; v_token text; v_token_hash text; v_challenge_id uuid;
  v_result jsonb; v_supporter_id text; v_data jsonb; v_signers jsonb; v_audit jsonb; v_now timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception using errcode = '42501', message = 'voiceup:service_role_required'; end if;
  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_idempotency_key, '')) < 16 then
    raise exception using errcode = '22023', message = 'voiceup:invalid_idempotency_key';
  end if;
  select campaign into v_campaign
  from public.voiceup_workspaces workspace,
    lateral jsonb_array_elements(coalesce(workspace.data -> 'campaigns', '[]'::jsonb)) campaign
  where workspace.id = p_workspace_id and campaign ->> 'id' = p_campaign_id
    and lower(campaign ->> 'slug') = lower(p_campaign_slug) and campaign ->> 'status' = 'Published'
  for update of workspace;
  if v_campaign is null then raise exception using errcode = '22023', message = 'voiceup:campaign_unavailable'; end if;
  if coalesce((v_campaign ->> 'screenOtpEnabled')::boolean, true)
     or coalesce((v_campaign ->> 'smsOtpEnabled')::boolean, false) then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  v_token := 'direct_' || encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
  insert into public.voiceup_otp_challenges(
    workspace_id, phone_hash, code_hash, purpose, metadata, expires_at, verified_at
  ) values (
    p_workspace_id, encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex'),
    encode(digest('direct:' || p_idempotency_key, 'sha256'), 'hex'), 'public-signing',
    jsonb_build_object('slug', p_campaign_slug, 'campaignId', p_campaign_id,
      'verificationMethod', 'screen_otp', 'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false, 'verificationTokenHash', v_token_hash,
      'directParticipation', true),
    v_now + interval '5 minutes', v_now
  ) returning id into v_challenge_id;

  v_result := public.mutate_voiceup_public_participation_screen_safe(
    p_workspace_id, p_campaign_id, p_campaign_slug, 'submit_support', v_phone,
    v_token, p_idempotency_key, p_payload,
    coalesce(p_server_metadata, '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );
  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    update public.voiceup_otp_challenges set expires_at = v_now,
      metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
      where id = v_challenge_id;
    return v_result;
  end if;
  v_supporter_id := nullif(v_result #>> '{signer,id}', '');
  if v_supporter_id is null then raise exception using errcode = '40001', message = 'voiceup:direct_participation_incomplete'; end if;

  -- Require protected creation provenance for this exact signing attempt.
  -- The internal direct-participation token never leaves the database.
  if public.voiceup_signing_claim_is_proven(
    p_workspace_id,
    p_campaign_id,
    v_supporter_id,
    p_idempotency_key,
    v_token
  ) is distinct from true then
    raise exception using errcode = '42501',
      message = 'voiceup:claim_creation_proof_required';
  end if;


  select data into v_data from public.voiceup_workspaces where id = p_workspace_id for update;
  select coalesce(jsonb_agg(case when signer ->> 'id' = v_supporter_id then signer || jsonb_build_object(
    'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false
  ) else signer end), '[]'::jsonb) into v_signers
  from jsonb_array_elements(coalesce(v_data -> 'signers', '[]'::jsonb)) signer;
  select coalesce(jsonb_agg(case when audit ->> 'idempotencyKey' = p_idempotency_key then
    jsonb_set(audit, '{metadata}', coalesce(audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false), true)
    else audit end), '[]'::jsonb) into v_audit
  from jsonb_array_elements(coalesce(v_data -> 'auditLogs', '[]'::jsonb)) audit;
  update public.voiceup_workspaces set data = v_data || jsonb_build_object('signers', v_signers, 'auditLogs', v_audit), updated_at = v_now
    where id = p_workspace_id;
  update public.voiceup_otp_challenges set expires_at = v_now,
    metadata = metadata || jsonb_build_object('verificationMethod', 'direct', 'consumedAt', v_now)
    where id = v_challenge_id;
  return v_result || jsonb_build_object(
    'signer', coalesce(v_result -> 'signer', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false),
    'profile', coalesce(v_result -> 'profile', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false, 'verificationMethod', 'direct', 'phoneOwnershipVerified', false, 'emailOwnershipVerified', false)
  );
end;
$function$;

alter table public.voiceup_accounts enable row level security;
alter table public.voiceup_account_identifiers enable row level security;
alter table public.voiceup_account_enrollment_contexts enable row level security;
alter table public.voiceup_account_supporter_links enable row level security;
revoke all on public.voiceup_accounts, public.voiceup_account_identifiers,
  public.voiceup_account_enrollment_contexts, public.voiceup_account_supporter_links
  from public, anon, authenticated;
grant select on public.voiceup_accounts, public.voiceup_account_identifiers,
  public.voiceup_account_supporter_links to authenticated;
create policy voiceup_accounts_owner_read on public.voiceup_accounts for select to authenticated
  using (auth_user_id = auth.uid());
create policy voiceup_account_identifiers_owner_read on public.voiceup_account_identifiers for select to authenticated
  using (exists (select 1 from public.voiceup_accounts account where account.account_id = voiceup_account_identifiers.account_id and account.auth_user_id = auth.uid()));
create policy voiceup_account_links_owner_read on public.voiceup_account_supporter_links for select to authenticated
  using (exists (select 1 from public.voiceup_accounts account where account.account_id = voiceup_account_supporter_links.account_id and account.auth_user_id = auth.uid()));

revoke all on function public.voiceup_bind_account_enrollment_context(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.voiceup_bind_account_enrollment_context(uuid,text,text,text) to service_role;
revoke all on function public.voiceup_activate_account_contexts() from public, anon;
grant execute on function public.voiceup_activate_account_contexts() to authenticated;
revoke all on function public.mutate_voiceup_public_participation_direct(text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.mutate_voiceup_public_participation_direct(text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) to service_role;

do $direct_search_path$
declare v_schema text;
begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto';
  if v_schema is null then raise exception 'Universal identity Package A requires pgcrypto'; end if;
  execute format('alter function public.mutate_voiceup_public_participation_direct(text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) set search_path = public, %I, pg_temp', v_schema);
end;
$direct_search_path$;

-- Atomic, single-winner password enrollment reservation.
-- No password or OTP is stored in the Business OS account table.

alter table public.voiceup_accounts
  add column if not exists password_finalization_reserved_at timestamptz;

create or replace function public.voiceup_reserve_password_finalization(
  p_auth_user_id uuid
) returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'voiceup:service_role_required';
  end if;

  update public.voiceup_accounts account
  set password_finalization_reserved_at = clock_timestamp(),
      updated_at = clock_timestamp()
  where account.auth_user_id = p_auth_user_id
    and account.status = 'active'
    and account.password_finalization_reserved_at is null
    and exists (
      select 1
      from auth.users u
      where u.id = p_auth_user_id
        and u.raw_app_meta_data -> 'voiceup_enrollment_pending' = 'true'::jsonb
        and (
          u.email_confirmed_at is not null
          or u.phone_confirmed_at is not null
        )
    );

  return found;
end;
$function$;

revoke all on function
  public.voiceup_reserve_password_finalization(uuid)
  from public, anon, authenticated;

grant execute on function
  public.voiceup_reserve_password_finalization(uuid)
  to service_role;

notify pgrst, 'reload schema';
commit;
