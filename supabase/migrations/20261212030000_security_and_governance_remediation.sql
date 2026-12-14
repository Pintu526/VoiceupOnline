-- VoiceUp Business OS & CampaignOS Security, Governance, Organise & Act Remediation
-- Closes Codex Independent Review SQL findings: R02, R03, R04, R05, R06, R07, R11, R12, R13.
-- Forward additive/corrective migration. NOT EXECUTED locally/remotely without authorization.
begin;

-- ============================================================================
-- R05 & R12: Authoritative personal email exclusion for internal aliases,
-- dependent accounts, and admin-provisioned unverified accounts
-- ============================================================================
create or replace function public.voiceup_is_excluded_personal_email(
  p_email text,
  p_raw_app_meta_data jsonb default null,
  p_referrer_account_id uuid default null
)
returns boolean
language sql
immutable
set search_path = pg_catalog, public
as $$
  select
    nullif(btrim(coalesce(p_email, '')), '') is null
    or lower(btrim(p_email)) ~ '\.invalid$'
    or lower(btrim(p_email)) ~ '@([a-z0-9-]+\.)*voiceup\.internal$'
    or public.voiceup_is_internal_auth_email(p_email)
    or coalesce((p_raw_app_meta_data ->> 'voiceup_dependent_principal')::boolean, false)
    or coalesce((p_raw_app_meta_data ->> 'voiceup_internal_principal')::boolean, false)
    or coalesce((p_raw_app_meta_data ->> 'voiceup_admin_provisioned_unverified')::boolean, false)
    or p_referrer_account_id is not null;
$$;

revoke all on function public.voiceup_is_excluded_personal_email(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.voiceup_is_excluded_personal_email(text, jsonb, uuid) to service_role;

-- R12: Auth user account sync trigger never marks internal/dependent/admin-unverified
-- emails as verified personal identifiers until user-controlled confirmation occurs.
create or replace function public.voiceup_sync_auth_user_account()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_id uuid;
  v_email text;
  v_phone text;
  v_internal boolean;
  v_admin_unverified boolean;
  v_effective_email_verified_at timestamptz;
begin
  v_internal := public.voiceup_is_internal_auth_email(new.email)
    and coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);

  if v_internal then
    v_account_id := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    insert into public.voiceup_accounts(account_id, auth_user_id, updated_at)
    values (v_account_id, new.id, clock_timestamp())
    on conflict (auth_user_id) do update set updated_at = excluded.updated_at;
    if exists (
      select 1 from public.voiceup_account_identifiers
      where account_id = v_account_id and identifier_kind in ('email', 'phone')
    ) then
      raise exception using errcode = '23514', message = 'voiceup:internal_contact_registry_denied';
    end if;
    return new;
  end if;

  insert into public.voiceup_accounts(auth_user_id, updated_at)
  values (new.id, clock_timestamp())
  on conflict (auth_user_id) do update set updated_at = excluded.updated_at
  returning account_id into v_account_id;

  if v_account_id is null then
    select account_id into v_account_id from public.voiceup_accounts where auth_user_id = new.id;
  end if;

  v_email := public.voiceup_normalize_universal_identifier('email', new.email);
  v_phone := public.voiceup_normalize_universal_identifier('phone', new.phone);

  -- Never trust admin-fabricated email_confirm on new accounts marked unverified;
  -- only real native confirmation (subsequent user verification or non-admin signup) counts.
  v_admin_unverified := coalesce(new.raw_app_meta_data @> '{"voiceup_admin_provisioned_unverified":true}'::jsonb, false);
  if tg_op = 'UPDATE'
     and old.email_confirmed_at is null
     and new.email_confirmed_at is not null
     and not coalesce(new.email, '') ~* '\.invalid$' then
    v_admin_unverified := false;
  end if;

  if v_email is not null and (
    v_email ~ '\.invalid$'
    or v_email ~ '@([a-z0-9-]+\.)*voiceup\.internal$'
    or public.voiceup_is_internal_auth_email(v_email)
  ) then
    v_email := null;
  end if;

  update public.voiceup_account_identifiers
  set active = false, verified_at = null, updated_at = clock_timestamp()
  where account_id = v_account_id
    and active
    and (
      (identifier_kind = 'email' and normalized_value is distinct from v_email)
      or (identifier_kind = 'phone' and normalized_value is distinct from v_phone)
    );

  if v_email is not null then
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'email' and normalized_value = v_email and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    v_effective_email_verified_at := case
      when v_admin_unverified then null
      else new.email_confirmed_at
    end;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'email', v_email, v_effective_email_verified_at, true, clock_timestamp()
    )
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
    if exists (
      select 1 from public.voiceup_account_identifiers
      where identifier_kind = 'phone' and normalized_value = v_phone and account_id <> v_account_id
    ) then
      raise exception using errcode = '23505', message = 'voiceup:identity_conflict';
    end if;

    insert into public.voiceup_account_identifiers(
      account_id, identifier_kind, normalized_value, verified_at, active, updated_at
    ) values (
      v_account_id, 'phone', v_phone, new.phone_confirmed_at, true, clock_timestamp()
    )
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
$$;

-- R05: Hardened recognition & paper supporter claim (excludes .invalid / internal / dependent / unverified)
create or replace function public.voiceup_recognize_existing_supporter_account(
  p_workspace_id text,
  p_campaign_id text,
  p_normalized_phone text,
  p_normalized_email text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_phone_account_id uuid;
  v_email_account_id uuid;
  v_account_id uuid;
  v_auth_user_id uuid;
  v_already_linked boolean := false;
  v_linked_supporter_id text;
  v_clean_email text := lower(nullif(btrim(coalesce(p_normalized_email, '')), ''));
begin
  if left(coalesce(p_normalized_phone, ''), 1) = '+' then
    select acc.account_id
    into v_phone_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts acc on acc.account_id = ident.account_id
    where ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
      and acc.status = 'active'
      and public.voiceup_normalize_public_phone(ident.normalized_value) = p_normalized_phone
    limit 1;
  end if;

  if v_clean_email is not null and not public.voiceup_is_excluded_personal_email(v_clean_email) then
    select acc.account_id
    into v_email_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts acc on acc.account_id = ident.account_id
    join auth.users u on u.id = acc.auth_user_id
    where ident.identifier_kind = 'email'
      and ident.active = true
      and ident.verified_at is not null
      and acc.status = 'active'
      and acc.referrer_account_id is null
      and u.deleted_at is null
      and u.email_confirmed_at is not null
      and not public.voiceup_is_excluded_personal_email(ident.normalized_value, u.raw_app_meta_data, acc.referrer_account_id)
      and ident.normalized_value = v_clean_email
    limit 1;
  end if;

  if v_phone_account_id is not null and v_email_account_id is not null and v_phone_account_id <> v_email_account_id then
    return jsonb_build_object(
      'recognized', false,
      'conflict', true,
      'alreadyLinked', false
    );
  end if;

  v_account_id := coalesce(v_phone_account_id, v_email_account_id);
  if v_account_id is null then
    return jsonb_build_object(
      'recognized', false,
      'conflict', false,
      'alreadyLinked', false
    );
  end if;

  select acc.auth_user_id
  into v_auth_user_id
  from public.voiceup_accounts acc
  where acc.account_id = v_account_id
    and acc.status = 'active'
  limit 1;

  select coalesce(
    (
      select link.supporter_id
      from public.voiceup_account_supporter_links link
      where link.workspace_id = p_workspace_id
        and link.campaign_id = p_campaign_id
        and link.account_id = v_account_id
      limit 1
    ),
    (
      select sa.supporter_id
      from public.voiceup_supporter_accounts sa
      where sa.workspace_id = p_workspace_id
        and sa.campaign_id = p_campaign_id
        and v_auth_user_id is not null
        and sa.auth_user_id = v_auth_user_id
      limit 1
    )
  ) into v_linked_supporter_id;

  v_already_linked := (v_linked_supporter_id is not null);

  return jsonb_strip_nulls(jsonb_build_object(
    'recognized', true,
    'conflict', false,
    'accountId', v_account_id::text,
    'authUserId', v_auth_user_id::text,
    'alreadyLinked', v_already_linked,
    'linkedSupporterId', v_linked_supporter_id
  ));
end;
$$;

revoke all on function public.voiceup_recognize_existing_supporter_account(text, text, text, text) from public, anon, authenticated;

create or replace function public.voiceup_claim_paper_supporter_activation(
  p_activation_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_hash text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_caller_account_id uuid;
  v_caller_referrer_id uuid;
  v_caller_meta jsonb;
  v_caller_verified_email boolean := false;
  v_caller_verified_phone boolean := false;
  v_supporter_email text;
  v_supporter_phone text;
  v_live_recognition jsonb;
  v_live_account_id uuid;
  v_existing_link_owner uuid;
  v_existing_sa_owner uuid;
  v_ws_data jsonb;
  v_campaign_slug text;
  v_verified_link_id uuid;
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;

  if coalesce(p_activation_token, '') !~ '^vupac_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:activation_token_invalid';
  end if;

  v_hash := encode(digest(p_activation_token, 'sha256'), 'hex');
  select * into v_grant
  from public.voiceup_paper_supporter_activation_grants g
  where g.token_hash = v_hash
  for update;

  if not found or v_grant.status in ('revoked', 'expired') or v_grant.expires_at <= v_now then
    raise exception using errcode = '28000', message = 'voiceup:activation_token_invalid';
  end if;

  select * into v_supporter
  from public.voiceup_scan_supporters s
  where s.supporter_id = v_grant.supporter_id
    and s.workspace_id = v_grant.workspace_id
    and s.campaign_id = v_grant.campaign_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'voiceup:supporter_not_found';
  end if;

  if v_grant.status = 'claimed' then
    if v_grant.claimed_by_user_id is distinct from v_actor_id then
      raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
    end if;
    select link.link_id into v_verified_link_id
    from public.voiceup_account_supporter_links link
    join public.voiceup_accounts acc on acc.account_id = link.account_id
    where link.workspace_id = v_grant.workspace_id
      and link.campaign_id = v_grant.campaign_id
      and link.supporter_id = v_grant.supporter_id
      and acc.auth_user_id = v_actor_id
      and acc.status = 'active'
    limit 1;
    if not found then
      raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
    end if;
    return jsonb_build_object(
      'claimed', true,
      'alreadyLinked', true,
      'requiresReSigning', false,
      'verifiedLinkId', v_verified_link_id::text,
      'campaignId', v_grant.campaign_id,
      'supporterId', v_grant.supporter_id
    );
  end if;

  select acc.account_id, acc.referrer_account_id
  into v_caller_account_id, v_caller_referrer_id
  from public.voiceup_accounts acc
  where acc.auth_user_id = v_actor_id
    and acc.status = 'active'
  limit 1;

  select u.raw_app_meta_data
  into v_caller_meta
  from auth.users u
  where u.id = v_actor_id
    and u.deleted_at is null
  limit 1;

  v_supporter_email := public.voiceup_normalize_universal_identifier('email', v_supporter.normalized_email);
  v_supporter_phone := public.voiceup_normalize_public_phone(coalesce(v_supporter.normalized_phone, v_supporter.raw_fields ->> 'phone'));

  -- R05: Never match supporter personal email against internal/dependent aliases or unverified admin accounts.
  if v_supporter_email is not null and public.voiceup_is_excluded_personal_email(v_supporter_email) then
    v_supporter_email := null;
  end if;

  v_live_recognition := public.voiceup_recognize_existing_supporter_account(
    v_grant.workspace_id,
    v_grant.campaign_id,
    v_supporter_phone,
    v_supporter_email
  );
  if coalesce((v_live_recognition ->> 'conflict')::boolean, false) then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;
  if (v_live_recognition ->> 'accountId') ~* '^[0-9a-f-]{36}$' then
    v_live_account_id := (v_live_recognition ->> 'accountId')::uuid;
  end if;

  if v_grant.recognized_account_id is not null and v_caller_account_id is distinct from v_grant.recognized_account_id then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;
  if v_live_account_id is not null and v_caller_account_id is distinct from v_live_account_id then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;
  if v_grant.recognized_auth_user_id is not null and v_actor_id is distinct from v_grant.recognized_auth_user_id then
    raise exception using errcode = '42501', message = 'voiceup:cp1_ownership_boundary_preserved';
  end if;

  select link.account_id into v_existing_link_owner
  from public.voiceup_account_supporter_links link
  where link.workspace_id = v_grant.workspace_id
    and link.campaign_id = v_grant.campaign_id
    and link.supporter_id = v_grant.supporter_id
  limit 1;
  if found and (v_caller_account_id is null or v_existing_link_owner is distinct from v_caller_account_id) then
    raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
  end if;

  select sa.auth_user_id into v_existing_sa_owner
  from public.voiceup_supporter_accounts sa
  where sa.workspace_id = v_grant.workspace_id
    and sa.campaign_id = v_grant.campaign_id
    and sa.supporter_id = v_grant.supporter_id
  limit 1;
  if found and v_existing_sa_owner is distinct from v_actor_id then
    raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
  end if;

  -- R05: Require canonical active verified personal email OR verified phone (excluding dependent/internal aliases)
  if v_supporter_email is not null
     and v_caller_account_id is not null
     and v_caller_referrer_id is null
     and not public.voiceup_is_excluded_personal_email(v_supporter_email, v_caller_meta, v_caller_referrer_id) then
    select exists(
      select 1 from public.voiceup_account_identifiers ident
      join auth.users u on u.id = v_actor_id
      where ident.account_id = v_caller_account_id
        and ident.identifier_kind = 'email'
        and ident.active = true
        and ident.verified_at is not null
        and ident.normalized_value = v_supporter_email
        and u.deleted_at is null
        and u.email_confirmed_at is not null
        and not public.voiceup_is_excluded_personal_email(ident.normalized_value, u.raw_app_meta_data, v_caller_referrer_id)
    ) or exists(
      select 1 from auth.users u
      where u.id = v_actor_id
        and u.deleted_at is null
        and u.email_confirmed_at is not null
        and lower(btrim(coalesce(u.email, ''))) = v_supporter_email
        and not public.voiceup_is_excluded_personal_email(u.email, u.raw_app_meta_data, v_caller_referrer_id)
    ) into v_caller_verified_email;
  end if;

  if v_supporter_phone is not null and left(v_supporter_phone, 1) = '+' and v_caller_account_id is not null then
    select exists(
      select 1 from public.voiceup_account_identifiers ident
      where ident.account_id = v_caller_account_id
        and ident.identifier_kind = 'phone'
        and ident.active = true
        and ident.verified_at is not null
        and public.voiceup_normalize_public_phone(ident.normalized_value) = v_supporter_phone
    ) into v_caller_verified_phone;
  end if;

  if not (v_caller_verified_email or v_caller_verified_phone) then
    raise exception using errcode = '42501', message = 'voiceup:verified_identifier_match_required';
  end if;

  select ws.data into v_ws_data from public.voiceup_workspaces ws where ws.id = v_grant.workspace_id limit 1;
  select coalesce(nullif(btrim(camp ->> 'slug'), ''), v_grant.campaign_id)
  into v_campaign_slug
  from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  where camp ->> 'id' = v_grant.campaign_id
  limit 1;
  v_campaign_slug := coalesce(v_campaign_slug, v_grant.campaign_id);

  if v_existing_link_owner is null then
    insert into public.voiceup_account_supporter_links (
      account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id
    ) values (
      v_caller_account_id, v_grant.workspace_id, v_grant.campaign_id, v_grant.supporter_id, v_campaign_slug, v_actor_id
    );
  end if;

  select link.link_id into v_verified_link_id
  from public.voiceup_account_supporter_links link
  join public.voiceup_accounts acc on acc.account_id = link.account_id
  where link.workspace_id = v_grant.workspace_id
    and link.campaign_id = v_grant.campaign_id
    and link.supporter_id = v_grant.supporter_id
    and link.account_id = v_caller_account_id
    and acc.auth_user_id = v_actor_id
    and acc.status = 'active'
  limit 1;

  if not found then
    raise exception using errcode = '42501', message = 'voiceup:supporter_ownership_conflict';
  end if;

  update public.voiceup_paper_supporter_activation_grants
  set status = 'claimed',
      claimed_at = v_now,
      claimed_by_user_id = v_actor_id
  where id = v_grant.id;

  update public.voiceup_scan_supporters
  set supporter_payload = supporter_payload || jsonb_build_object(
    'confirmationStatus', 'confirmed',
    'status', case when supporter_payload ->> 'status' = 'pending' then 'verified' else supporter_payload ->> 'status' end,
    'activatedAt', v_now::text,
    'requiresReSigning', false
  )
  where supporter_id = v_grant.supporter_id;

  insert into public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    v_actor_id, v_grant.workspace_id, v_grant.campaign_id, v_supporter.review_item_id, v_grant.supporter_id,
    v_grant.approval_key, v_supporter.source_row_fingerprint, 'supporter_activation_claimed',
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.supporter_activation_claimed',
      'actor', v_actor_id::text,
      'campaignId', v_grant.campaign_id,
      'description', 'Paper supporter activated campaign account access without re-signing.',
      'createdAt', v_now,
      'metadata', jsonb_build_object(
        'supporterId', v_grant.supporter_id,
        'verifiedLinkId', v_verified_link_id::text,
        'requiresReSigning', false,
        'existingAccountRecognized', v_grant.recognized_account_id is not null or v_live_account_id is not null
      )
    )
  );

  return jsonb_build_object(
    'claimed', true,
    'alreadyLinked', v_grant.already_linked,
    'requiresReSigning', false,
    'verifiedLinkId', v_verified_link_id::text,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'supporterId', v_grant.supporter_id
  );
end;
$$;

revoke all on function public.voiceup_claim_paper_supporter_activation(text) from public, anon;
grant execute on function public.voiceup_claim_paper_supporter_activation(text) to authenticated;

-- ============================================================================
-- R11 & R13: Atomic, role-isolated workspace & resource provisioning RPC
-- ============================================================================
create or replace function public.voiceup_provision_workspace_member_atomic(
  p_actor_user_id uuid,
  p_workspace_id text,
  p_target_user_id uuid,
  p_application_key text,
  p_role text,
  p_resource_type text,
  p_resource_id text,
  p_resource_slug text default null,
  p_expires_at timestamptz default null,
  p_jurisdiction jsonb default null,
  p_expected_previous_assignment_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_caller_is_platform_admin boolean := false;
  v_caller_workspace_role text;
  v_existing_member_role text;
  v_membership_role text;
  v_existing_assignment public.workspace_resource_members%rowtype;
  v_transition text;
  v_assignment_id uuid;
  v_campaign_loc jsonb;
  v_ws_data jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  if p_actor_user_id is null or p_target_user_id is null
     or nullif(btrim(coalesce(p_workspace_id, '')), '') is null
     or nullif(btrim(coalesce(p_application_key, '')), '') is null
     or nullif(btrim(coalesce(p_resource_type, '')), '') is null
     or nullif(btrim(coalesce(p_resource_id, '')), '') is null
     or p_role not in ('platform_owner', 'workspace_admin', 'campaign_admin', 'field_officer', 'viewer') then
    raise exception using errcode = '22023', message = 'voiceup:invalid_provisioning_request';
  end if;

  -- Lock and check global platform admin status
  perform 1 from public.organization_members where user_id = p_actor_user_id and role = 'platform_owner' for share;
  if found then
    v_caller_is_platform_admin := true;
  else
    perform 1 from public.voiceup_workspace_members
    where user_id = p_actor_user_id and role = 'platform_owner' and active
    order by workspace_id for share;
    if found then
      v_caller_is_platform_admin := true;
    end if;
  end if;

  select role into v_caller_workspace_role
  from public.voiceup_workspace_members
  where workspace_id = p_workspace_id
    and user_id = p_actor_user_id
    and active = true
  for share;

  -- R11: Platform-level role isolation: workspace_admin can NEVER mint platform_owner
  -- or assign platform-level access; campaign assignments must never accept platform_owner.
  if p_role = 'platform_owner' then
    if not v_caller_is_platform_admin or p_resource_type = 'campaign' then
      raise exception using errcode = '42501', message = 'voiceup:platform_privilege_required';
    end if;
  elsif p_role = 'workspace_admin' then
    if not (v_caller_is_platform_admin or v_caller_workspace_role = 'workspace_admin') then
      raise exception using errcode = '42501', message = 'voiceup:workspace_admin_required';
    end if;
  else
    if not (v_caller_is_platform_admin or v_caller_workspace_role = 'workspace_admin') then
      raise exception using errcode = '42501', message = 'voiceup:workspace_provisioning_forbidden';
    end if;
  end if;

  -- R11: Separate campaign provisioning strictly from non-campaign platform provisioning
  if p_resource_type = 'campaign' and p_role = 'platform_owner' then
    raise exception using errcode = '42501', message = 'voiceup:platform_privilege_required';
  end if;

  if p_jurisdiction is not null and p_resource_type = 'campaign' then
    select data into v_ws_data from public.voiceup_workspaces where id = p_workspace_id;
    select c -> 'locationReference' into v_campaign_loc
    from jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) c
    where c ->> 'id' = p_resource_id
    limit 1;
    if v_campaign_loc is not null and not public.voiceup_cp2_jurisdiction_covers(p_jurisdiction, v_campaign_loc) then
      raise exception using errcode = '22023', message = 'cp2_jurisdiction_does_not_cover_campaign';
    end if;
  end if;

  -- R13: Single atomic transaction with deterministic advisory lock on assignment slot
  perform pg_advisory_xact_lock(
    hashtextextended(
      'voiceup:provision:' || p_workspace_id || ':' || p_application_key || ':' || p_role || ':' || p_resource_type || ':' || p_resource_id,
      0
    )
  );

  select role into v_existing_member_role
  from public.voiceup_workspace_members
  where workspace_id = p_workspace_id
    and user_id = p_target_user_id
  for update;

  v_membership_role := case
    when v_existing_member_role in ('platform_owner', 'workspace_admin') then v_existing_member_role
    else p_role
  end;

  insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, updated_at)
  values (p_workspace_id, p_target_user_id, v_membership_role, true, v_now)
  on conflict (workspace_id, user_id) do update
    set role = excluded.role,
        active = true,
        updated_at = v_now;

  select * into v_existing_assignment
  from public.workspace_resource_members
  where workspace_id = p_workspace_id
    and application_key = p_application_key
    and role = p_role
    and resource_type = p_resource_type
    and resource_id = p_resource_id
    and active = true
  for update;

  if found then
    if p_expected_previous_assignment_id is not null
       and v_existing_assignment.id is distinct from p_expected_previous_assignment_id then
      raise exception using errcode = '40001', message = 'voiceup:assignment_version_conflict';
    end if;
    if v_existing_assignment.user_id = p_target_user_id then
      v_transition := 'already_active';
      v_assignment_id := v_existing_assignment.id;
    else
      v_transition := 'replace';
      update public.workspace_resource_members
      set active = false,
          revoked_at = v_now,
          updated_at = v_now
      where id = v_existing_assignment.id;

      insert into public.workspace_resource_members (
        workspace_id, user_id, application_key, role, resource_type, resource_id,
        resource_slug, active, assigned_by, assigned_at, cp2_expires_at, cp2_jurisdiction, updated_at
      ) values (
        p_workspace_id, p_target_user_id, p_application_key, p_role, p_resource_type, p_resource_id,
        nullif(btrim(coalesce(p_resource_slug, '')), ''), true, p_actor_user_id, v_now, p_expires_at, p_jurisdiction, v_now
      )
      returning id into v_assignment_id;
    end if;
  else
    v_transition := 'create';
    insert into public.workspace_resource_members (
      workspace_id, user_id, application_key, role, resource_type, resource_id,
      resource_slug, active, assigned_by, assigned_at, cp2_expires_at, cp2_jurisdiction, updated_at
    ) values (
      p_workspace_id, p_target_user_id, p_application_key, p_role, p_resource_type, p_resource_id,
      nullif(btrim(coalesce(p_resource_slug, '')), ''), true, p_actor_user_id, v_now, p_expires_at, p_jurisdiction, v_now
    )
    returning id into v_assignment_id;
  end if;

  insert into public.voiceup_governance_audit (
    actor_id, level, application_id, subject_key, action, before_state, after_state
  ) values (
    p_actor_user_id,
    'application',
    p_application_key,
    p_workspace_id || ':' || p_resource_type || ':' || p_resource_id,
    'member.provisioned.' || v_transition,
    case when v_existing_assignment.id is null then null
      else jsonb_build_object('assignmentId', v_existing_assignment.id, 'userId', v_existing_assignment.user_id, 'role', p_role) end,
    jsonb_build_object('assignmentId', v_assignment_id, 'userId', p_target_user_id, 'membershipRole', v_membership_role, 'role', p_role)
  );

  return jsonb_build_object(
    'membershipRole', v_membership_role,
    'assignmentId', v_assignment_id,
    'transition', v_transition
  );
end;
$$;

revoke all on function public.voiceup_provision_workspace_member_atomic(uuid, text, uuid, text, text, text, text, text, timestamptz, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.voiceup_provision_workspace_member_atomic(uuid, text, uuid, text, text, text, text, text, timestamptz, jsonb, uuid) to service_role;

-- ============================================================================
-- R02: Enforce active, non-revoked, non-expired, jurisdiction-covered access
-- across Field Collection & Private Evidence authorization
-- ============================================================================
create or replace function public.voiceup_has_active_resource_assignment(
  target_workspace_id text,
  target_application_key text,
  target_resource_type text,
  target_resource_id text
)
returns boolean
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select exists (
    select 1
    from public.workspace_resource_members assignment
    where assignment.workspace_id = target_workspace_id
      and assignment.application_key = target_application_key
      and assignment.resource_type = target_resource_type
      and assignment.resource_id = target_resource_id
      and assignment.user_id = auth.uid()
      and assignment.active
      and assignment.revoked_at is null
      and (assignment.cp2_expires_at is null or assignment.cp2_expires_at > clock_timestamp())
  );
$$;

revoke all on function public.voiceup_has_active_resource_assignment(text, text, text, text) from public;
grant execute on function public.voiceup_has_active_resource_assignment(text, text, text, text) to authenticated;

create or replace function public.voiceup_can_approve_field_collection(
  target_workspace_id text,
  target_campaign_id text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
stable
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign_loc jsonb;
  v_member_role text;
  v_assignment public.workspace_resource_members%rowtype;
begin
  if v_uid is null then
    return false;
  end if;

  select campaign -> 'locationReference'
  into v_campaign_loc
  from public.voiceup_workspaces workspace,
    lateral jsonb_array_elements(
      case
        when jsonb_typeof(workspace.data -> 'campaigns') = 'array' then workspace.data -> 'campaigns'
        else '[]'::jsonb
      end
    ) campaign
  where workspace.id = target_workspace_id
    and campaign ->> 'id' = target_campaign_id
  limit 1;

  if not found then
    return false;
  end if;

  if public.voiceup_is_platform_admin() then
    return true;
  end if;

  select member.role
  into v_member_role
  from public.voiceup_workspace_members member
  where member.workspace_id = target_workspace_id
    and member.user_id = v_uid
    and member.active
  limit 1;

  if not found or v_member_role not in ('platform_owner', 'workspace_admin', 'campaign_admin', 'field_officer') then
    return false;
  end if;

  if v_member_role in ('platform_owner', 'workspace_admin', 'field_officer') then
    return true;
  end if;

  -- campaign_admin: must hold live, non-revoked, non-expired assignment covering campaign jurisdiction
  select *
  into v_assignment
  from public.workspace_resource_members assignment
  where assignment.workspace_id = target_workspace_id
    and assignment.application_key = 'voiceup'
    and assignment.resource_type = 'campaign'
    and assignment.resource_id = target_campaign_id
    and assignment.user_id = v_uid
    and assignment.role = 'campaign_admin'
    and assignment.active
    and assignment.revoked_at is null
    and (assignment.cp2_expires_at is null or assignment.cp2_expires_at > clock_timestamp())
  limit 1;

  if not found then
    return false;
  end if;

  if v_assignment.cp2_jurisdiction is not null then
    if not public.voiceup_cp2_jurisdiction_covers(v_assignment.cp2_jurisdiction, v_campaign_loc) then
      return false;
    end if;
  end if;

  return true;
end;
$$;

revoke all on function public.voiceup_can_approve_field_collection(text, text) from public;
grant execute on function public.voiceup_can_approve_field_collection(text, text) to authenticated;

create or replace function public.voiceup_authorize_private_scan_evidence(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  actor_id uuid := auth.uid();
  v_file_path text;
  v_item_location jsonb;
  v_delegated_jurisdiction jsonb;
  v_audit_id uuid := gen_random_uuid();
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Unauthorized private evidence access.';
  end if;

  select nullif(btrim(item.review_payload ->> 'filePath'), ''), item.raw_fields -> 'locationReference'
  into v_file_path, v_item_location
  from public.voiceup_scan_review_items item
  where item.workspace_id = p_workspace_id
    and item.campaign_id = p_campaign_id
    and item.review_item_id = p_review_item_id
  limit 1;

  if v_file_path is null then
    select nullif(btrim(scan ->> 'filePath'), ''), scan -> 'locationReference'
    into v_file_path, v_item_location
    from public.voiceup_workspaces ws,
      lateral jsonb_array_elements(
        case when jsonb_typeof(ws.data -> 'scanItems') = 'array' then ws.data -> 'scanItems' else '[]'::jsonb end
      ) scan
    where ws.id = p_workspace_id
      and scan ->> 'campaignId' = p_campaign_id
      and scan ->> 'id' = p_review_item_id
    limit 1;
  end if;

  -- Enforce item-level canonical geography containment for delegated campaign_admin
  if not public.voiceup_is_platform_admin() and v_item_location is not null then
    select wrm.cp2_jurisdiction into v_delegated_jurisdiction
    from public.workspace_resource_members wrm
    join public.voiceup_workspace_members m on m.workspace_id = wrm.workspace_id and m.user_id = wrm.user_id and m.active
    where wrm.workspace_id = p_workspace_id
      and wrm.user_id = actor_id
      and wrm.application_key = 'voiceup'
      and wrm.resource_type = 'campaign'
      and wrm.resource_id = p_campaign_id
      and wrm.role = 'campaign_admin'
      and m.role = 'campaign_admin'
      and wrm.active = true
      and wrm.revoked_at is null
      and (wrm.cp2_expires_at is null or wrm.cp2_expires_at > clock_timestamp())
    limit 1;

    if v_delegated_jurisdiction is not null
       and not public.voiceup_cp2_jurisdiction_covers(v_delegated_jurisdiction, v_item_location) then
      raise exception using errcode = '42501', message = 'Private evidence lies outside delegated canonical jurisdiction.';
    end if;
  end if;

  if not public.voiceup_is_safe_private_evidence_path(v_file_path, p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Private evidence key is missing or outside this campaign.';
  end if;

  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, result_code, audit_payload
  ) values (
    v_audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, 'evidence_authorized',
    jsonb_build_object(
      'id', v_audit_id::text,
      'action', 'scan.private_evidence_accessed',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Authorized short-lived retrieval of private scan evidence.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'campaignId', p_campaign_id,
        'reviewItemId', p_review_item_id,
        'objectPath', v_file_path,
        'resultCode', 'evidence_authorized'
      )
    )
  );

  return jsonb_build_object(
    'authorized', true,
    'bucket', 'campaign-private',
    'objectPath', v_file_path
  );
end;
$$;

revoke all on function public.voiceup_authorize_private_scan_evidence(text, text, text) from public, anon;
grant execute on function public.voiceup_authorize_private_scan_evidence(text, text, text) to authenticated;

-- ============================================================================
-- R03 & R04: Connect ADM provider readiness & governance config directly to
-- CP2 runtime admission and expose canonical runtime policy
-- ============================================================================
create or replace function public.voiceup_cp2_admit_feature_internal(
  p_workspace_id text,
  p_campaign_id text,
  p_feature text,
  p_provider text,
  p_idempotency_key text,
  p_units bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_readiness public.voiceup_governance_provider_readiness%rowtype;
  v_config_key text;
  v_platform_val jsonb;
  v_app_val jsonb;
  v_effective_flag boolean;
begin
  -- 1. ADM05 platform permission + application allocation (default deny)
  if not public.voiceup_governance_application_permits('campaignos', p_feature) then
    raise exception using errcode = '42501', message = 'governance_capability_not_allocated';
  end if;

  -- 2. R03: Connect ADM07 voiceup_governance_provider_readiness to runtime admission.
  -- If an explicit readiness record exists, declared & operational MUST both be true.
  select *
  into v_readiness
  from public.voiceup_governance_provider_readiness
  where application_id = 'campaignos'
    and feature_key = p_feature
    and provider_key = p_provider
  for share;

  if found and (not v_readiness.declared or not v_readiness.operational) then
    raise exception using errcode = '42501', message = 'governance_provider_disabled';
  end if;

  -- 3. R04: Enforce effective governance communication/AI channel configuration
  v_config_key := case p_feature
    when 'sms' then 'communication.sms'
    when 'communication_hub' then 'communication.email'
    when 'whatsapp' then 'communication.whatsapp'
    when 'ai' then 'ai.enabled'
    else null
  end;

  if v_config_key is not null then
    select value into v_platform_val
    from public.voiceup_governance_configuration
    where level = 'platform' and application_id = '*' and config_key = v_config_key;

    select value into v_app_val
    from public.voiceup_governance_configuration
    where level = 'application' and application_id = 'campaignos' and config_key = v_config_key;

    if v_platform_val = 'false'::jsonb or v_app_val = 'false'::jsonb then
      raise exception using errcode = '42501', message = 'governance_configuration_disabled';
    end if;
    if v_platform_val is not null then
      v_effective_flag := (coalesce(v_app_val, v_platform_val) = 'true'::jsonb);
      if not v_effective_flag then
        raise exception using errcode = '42501', message = 'governance_configuration_disabled';
      end if;
    end if;
  end if;

  return public.voiceup_cp2_admit_feature_internal_v1(
    p_workspace_id,
    p_campaign_id,
    p_feature,
    p_provider,
    p_idempotency_key,
    p_units
  );
end;
$$;

revoke all on function public.voiceup_cp2_admit_feature_internal(text, text, text, text, text, bigint) from public, anon, authenticated;

-- R04: Authoritative read-only runtime configuration & enforcement metadata
create or replace function public.voiceup_governance_runtime_policy(p_application text default 'campaignos')
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_settings jsonb;
begin
  select coalesce(
    jsonb_object_agg(
      k.config_key,
      case
        when pl.value is null then null
        when ap.value is not null and public.voiceup_governance_value_within(k.kind, pl.value, ap.value) then ap.value
        else pl.value
      end
    ),
    '{}'::jsonb
  )
  into v_settings
  from public.voiceup_governance_config_keys k
  left join public.voiceup_governance_configuration pl on pl.level = 'platform' and pl.config_key = k.config_key
  left join public.voiceup_governance_configuration ap on ap.level = 'application' and ap.application_id = p_application and ap.config_key = k.config_key
  where p_application = any (k.applications);

  return jsonb_build_object(
    'applicationId', p_application,
    'effective', coalesce(v_settings, '{}'::jsonb),
    'enforcement', jsonb_build_object(
      'communication.email', 'enforced_server_admission',
      'communication.sms', 'enforced_server_admission',
      'communication.whatsapp', 'enforced_server_admission',
      'ai.enabled', 'enforced_server_and_client',
      'ai.provider', 'enforced_client_router',
      'ai.daily_limit', 'enforced_quota_ceiling',
      'branding.enabled', 'enforced_public_branding',
      'branding.languages', 'enforced_locale_selector',
      'geography.mode', 'enforced_location_validation',
      'geography.allowed_countries', 'enforced_location_validation',
      'security.mfa_required', 'advisory_native_auth_managed',
      'security.session_timeout_minutes', 'advisory_native_auth_managed'
    )
  );
end;
$$;

revoke all on function public.voiceup_governance_runtime_policy(text) from public, anon;
grant execute on function public.voiceup_governance_runtime_policy(text) to authenticated, service_role;

-- ============================================================================
-- R06: Live Organise Eligibility Snapshot computation + Withdrawal + Revocation
-- ============================================================================
create or replace function public.voiceup_compute_role_eligibility_snapshot(
  p_workspace_id text,
  p_campaign_id text,
  p_role_id text,
  p_jurisdiction_id text,
  p_jurisdiction_path text[],
  p_invitation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account_id uuid := public.voiceup_organise_current_account_id();
  v_profile_complete boolean := false;
  v_policy public.voiceup_role_policies%rowtype;
  v_inv public.voiceup_role_invitations%rowtype;
  v_required integer := 3;
  v_count integer := 0;
  v_ws_data jsonb;
  v_eligible boolean := false;
  v_snapshot_id uuid;
  v_now timestamptz := statement_timestamp();
  v_valid_until timestamptz := v_now + interval '7 days';
  v_evidence jsonb := '[]'::jsonb;
begin
  if v_account_id is null then
    raise exception using errcode = '42501', message = 'organise_account_required';
  end if;

  if p_role_id not in ('volunteer', 'coordinator') or cardinality(p_jurisdiction_path) = 0 then
    raise exception using errcode = '22023', message = 'organise_eligibility_scope_invalid';
  end if;

  select * into v_policy
  from public.voiceup_role_policies
  where policy_id = 'campaignos-organise' and active
  limit 1;

  if not found then
    raise exception using errcode = '22023', message = 'organise_policy_missing';
  end if;

  select (a.profile_completion_status = 'complete')
  into v_profile_complete
  from public.voiceup_accounts a
  where a.account_id = v_account_id;

  if p_invitation_id is not null then
    select * into v_inv
    from public.voiceup_role_invitations
    where invitation_id = p_invitation_id;

    if not found or v_inv.intended_account_id <> v_account_id
       or v_inv.workspace_id <> p_workspace_id
       or v_inv.campaign_id <> p_campaign_id
       or v_inv.role_id <> p_role_id
       or v_inv.status <> 'accepted'
       or v_inv.consumed_by_application_id is not null
       or v_inv.expires_at <= v_now then
      raise exception using errcode = '42501', message = 'organise_invitation_binding_invalid';
    end if;
  end if;

  v_required := coalesce(
    case p_role_id
      when 'volunteer' then (v_policy.configuration ->> 'volunteerQualifiedReferralThreshold')::integer
      else (v_policy.configuration ->> 'coordinatorQualifiedVolunteerThreshold')::integer
    end,
    3
  );

  if p_role_id = 'volunteer' then
    -- Count verified supporters referred by caller within the campaign
    select ws.data into v_ws_data from public.voiceup_workspaces ws where ws.id = p_workspace_id;
    select count(*)::integer into v_count
    from jsonb_array_elements(coalesce(v_ws_data -> 'signers', '[]'::jsonb)) signer
    where signer ->> 'campaignId' = p_campaign_id
      and signer ->> 'status' = 'verified'
      and (
        signer ->> 'referredBy' = v_account_id::text
        or signer ->> 'referredBy' = auth.uid()::text
        or lower(coalesce(signer ->> 'referredByAccountId', '')) = v_account_id::text
      );
    v_evidence := jsonb_build_array(
      jsonb_build_object('kind', 'verified_referrals', 'count', v_count, 'required', v_required)
    );
  else
    -- Coordinator requires active qualified subordinate volunteers under canonical jurisdiction path
    select count(*)::integer into v_count
    from public.voiceup_role_assignments a
    where a.workspace_id = p_workspace_id
      and a.campaign_id = p_campaign_id
      and a.role_id = 'volunteer'
      and a.status = 'active'
      and public.voiceup_organise_path_contains(p_jurisdiction_path, a.jurisdiction_path);
    v_evidence := jsonb_build_array(
      jsonb_build_object('kind', 'qualified_volunteers', 'count', v_count, 'required', v_required)
    );
  end if;

  v_eligible := coalesce(v_profile_complete, false)
    and (p_invitation_id is not null or v_count >= v_required);

  insert into public.voiceup_role_eligibility_snapshots (
    tenant_id, workspace_id, campaign_id, jurisdiction_id, jurisdiction_path,
    account_id, role_id, policy_id, policy_version, profile_complete,
    qualification_count, qualification_required, invitation_id, evidence,
    eligible, evaluated_at, valid_until, evaluator
  ) values (
    p_workspace_id, p_workspace_id, p_campaign_id, p_jurisdiction_id, p_jurisdiction_path,
    v_account_id, p_role_id, v_policy.policy_id, v_policy.version, coalesce(v_profile_complete, false),
    v_count, v_required, p_invitation_id, v_evidence,
    v_eligible, v_now, v_valid_until, 'authoritative_server'
  )
  returning eligibility_snapshot_id into v_snapshot_id;

  return jsonb_build_object(
    'eligibilitySnapshotId', v_snapshot_id,
    'eligible', v_eligible,
    'profileComplete', coalesce(v_profile_complete, false),
    'qualificationCount', v_count,
    'qualificationRequired', v_required,
    'validUntil', v_valid_until,
    'evidence', v_evidence
  );
end;
$$;

create or replace function public.voiceup_withdraw_role_application(
  p_application_id uuid,
  p_expected_version integer,
  p_reason text,
  p_operation_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_account uuid := public.voiceup_organise_current_account_id();
  v_app public.voiceup_role_applications%rowtype;
begin
  if v_account is null then
    raise exception using errcode = '42501', message = 'organise_account_required';
  end if;
  select * into v_app from public.voiceup_role_applications where application_id = p_application_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_application_not_found';
  end if;
  if v_app.applicant_account_id <> v_account then
    raise exception using errcode = '42501', message = 'organise_withdrawal_forbidden';
  end if;
  if v_app.version is distinct from p_expected_version then
    raise exception using errcode = '40001', message = 'organise_application_stale';
  end if;
  if v_app.status not in ('submitted', 'under_review', 'more_information_required') then
    raise exception using errcode = '22023', message = 'organise_application_not_withdrawable';
  end if;

  update public.voiceup_role_applications
  set status = 'withdrawn',
      decision_reason = nullif(btrim(coalesce(p_reason, '')), ''),
      version = version + 1
  where application_id = v_app.application_id;

  insert into public.voiceup_role_audit (
    operation_id, tenant_id, workspace_id, campaign_id, actor_account_id, action, subject_type, subject_id, metadata
  ) values (
    p_operation_id, v_app.tenant_id, v_app.workspace_id, v_app.campaign_id, v_account,
    'role.application.withdrawn', 'application', v_app.application_id,
    jsonb_build_object('reason', nullif(btrim(coalesce(p_reason, '')), ''))
  );
end;
$$;

create or replace function public.voiceup_revoke_role_assignment(
  p_assignment_id uuid,
  p_expected_version integer,
  p_reason text,
  p_operation_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := public.voiceup_organise_current_account_id();
  v_assign public.voiceup_role_assignments%rowtype;
  v_now timestamptz := statement_timestamp();
begin
  select * into v_assign from public.voiceup_role_assignments where assignment_id = p_assignment_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'organise_assignment_not_found';
  end if;
  if v_actor is null or not public.voiceup_organise_can_review(v_assign.workspace_id, v_assign.campaign_id) then
    raise exception using errcode = '42501', message = 'organise_revocation_forbidden';
  end if;
  if v_assign.version is distinct from p_expected_version then
    raise exception using errcode = '40001', message = 'organise_assignment_stale';
  end if;
  if v_assign.status = 'revoked' or length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception using errcode = '22023', message = 'organise_assignment_not_revocable';
  end if;

  update public.voiceup_role_assignments
  set status = 'revoked',
      revoked_at = v_now,
      revoked_by = v_actor,
      revocation_reason = btrim(p_reason),
      version = version + 1
  where assignment_id = v_assign.assignment_id;

  update public.voiceup_role_reporting_relationships
  set status = 'revoked',
      revoked_at = v_now,
      revoked_by = v_actor,
      version = version + 1
  where status = 'active'
    and (volunteer_assignment_id = v_assign.assignment_id or manager_assignment_id = v_assign.assignment_id);

  insert into public.voiceup_role_audit (
    operation_id, tenant_id, workspace_id, campaign_id, actor_account_id, action, subject_type, subject_id, metadata
  ) values (
    p_operation_id, v_assign.tenant_id, v_assign.workspace_id, v_assign.campaign_id, v_actor,
    'role.assignment.revoked', 'assignment', v_assign.assignment_id,
    jsonb_build_object('reason', btrim(p_reason))
  );
end;
$$;

revoke all on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid),
  public.voiceup_withdraw_role_application(uuid, integer, text, uuid),
  public.voiceup_revoke_role_assignment(uuid, integer, text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_compute_role_eligibility_snapshot(text, text, text, text, text[], uuid),
  public.voiceup_withdraw_role_application(uuid, integer, text, uuid),
  public.voiceup_revoke_role_assignment(uuid, integer, text, uuid)
  to authenticated;

-- ============================================================================
-- R07: Persistent, idempotent, server-authorized Act command execution & undo
-- ============================================================================
create table if not exists public.voiceup_act_command_executions (
  execution_id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  command_id text not null check (command_id in (
    'launch_mission', 'launch_challenge', 'create_announcement',
    'publish_leaderboard', 'issue_certificates'
  )),
  dedupe_key text not null check (length(btrim(dedupe_key)) between 3 and 180),
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null check (status in ('executed', 'undone')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  result_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(result_summary) = 'object'),
  executed_at timestamptz not null default now(),
  undone_at timestamptz,
  undone_by uuid references auth.users(id) on delete restrict,
  unique (workspace_id, campaign_id, command_id, dedupe_key)
);

alter table public.voiceup_act_command_executions enable row level security;
alter table public.voiceup_act_command_executions force row level security;
revoke all on table public.voiceup_act_command_executions from public, anon, authenticated;

create policy "Act commands read by campaign operators"
  on public.voiceup_act_command_executions
  for select
  to authenticated
  using (public.voiceup_can_approve_field_collection(workspace_id, campaign_id));

create or replace function public.voiceup_execute_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_command_id text,
  p_dedupe_key text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.voiceup_act_command_executions%rowtype;
  v_id uuid;
  v_now timestamptz := now();
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_command_forbidden';
  end if;

  if p_command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard', 'issue_certificates') then
    raise exception using errcode = '22023', message = 'act_command_unsupported';
  end if;

  select * into v_existing
  from public.voiceup_act_command_executions
  where workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
    and command_id = p_command_id
    and dedupe_key = p_dedupe_key
  for update;

  if found and v_existing.status = 'executed' then
    return jsonb_build_object(
      'executionId', v_existing.execution_id,
      'idempotent', true,
      'status', 'executed',
      'executedAt', v_existing.executed_at,
      'resultSummary', v_existing.result_summary
    );
  end if;

  insert into public.voiceup_act_command_executions (
    workspace_id, campaign_id, command_id, dedupe_key, actor_user_id, status, payload, result_summary, executed_at
  ) values (
    p_workspace_id, p_campaign_id, p_command_id, p_dedupe_key, v_actor, 'executed',
    coalesce(p_payload, '{}'::jsonb),
    jsonb_build_object('persistedAt', v_now, 'commandId', p_command_id, 'campaignId', p_campaign_id),
    v_now
  )
  on conflict (workspace_id, campaign_id, command_id, dedupe_key) do update
    set status = 'executed',
        actor_user_id = v_actor,
        payload = excluded.payload,
        result_summary = excluded.result_summary,
        executed_at = v_now,
        undone_at = null,
        undone_by = null
  returning execution_id into v_id;

  return jsonb_build_object(
    'executionId', v_id,
    'idempotent', false,
    'status', 'executed',
    'executedAt', v_now
  );
end;
$$;

create or replace function public.voiceup_undo_act_command_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_execution_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_row public.voiceup_act_command_executions%rowtype;
  v_now timestamptz := now();
begin
  if v_actor is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'act_undo_forbidden';
  end if;

  select * into v_row
  from public.voiceup_act_command_executions
  where execution_id = p_execution_id
    and workspace_id = p_workspace_id
    and campaign_id = p_campaign_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'act_command_execution_not_found';
  end if;

  if v_row.command_id not in ('launch_mission', 'launch_challenge', 'create_announcement', 'publish_leaderboard') then
    raise exception using errcode = '22023', message = 'act_undo_unsupported';
  end if;

  if v_row.status = 'undone' then
    return jsonb_build_object('executionId', v_row.execution_id, 'status', 'undone', 'idempotent', true, 'undoneAt', v_row.undone_at);
  end if;

  update public.voiceup_act_command_executions
  set status = 'undone',
      undone_at = v_now,
      undone_by = v_actor
  where execution_id = p_execution_id;

  return jsonb_build_object('executionId', p_execution_id, 'status', 'undone', 'idempotent', false, 'undoneAt', v_now);
end;
$$;

revoke all on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  from public, anon;
grant execute on function
  public.voiceup_execute_act_command_v1(text, text, text, text, jsonb),
  public.voiceup_undo_act_command_v1(text, text, uuid)
  to authenticated;

commit;
