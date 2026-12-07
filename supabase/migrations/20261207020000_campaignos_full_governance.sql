begin;

create extension if not exists pgcrypto;

alter table public.voiceup_otp_challenges
  drop constraint if exists voiceup_otp_challenges_purpose_check,
  add constraint voiceup_otp_challenges_purpose_check
    check (purpose in ('public-signing', 'onboarding', 'coordinator-mobile', 'supporter-phone-claim'));

-- Claim My Number: provider OTP is verified by voiceup-otp before this RPC.
-- Full phone values are not persisted here; the normalized hash and last four
-- digits are sufficient for uniqueness, audit, and support investigation.
create table if not exists public.voiceup_supporter_phone_claims (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  phone_hash text not null check (length(phone_hash) = 64),
  phone_last_four text not null check (phone_last_four ~ '^[0-9]{4}$'),
  provider_channel text not null check (provider_channel in ('sms', 'whatsapp', 'voice')),
  provider_challenge_id uuid not null unique references public.voiceup_otp_challenges(id) on delete restrict,
  campaign_id text,
  status text not null check (status in ('active', 'superseded', 'revoked')),
  claimed_at timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_by uuid references public.voiceup_supporter_phone_claims(id) on delete restrict,
  check ((status = 'active' and superseded_at is null and superseded_by is null)
    or status <> 'active')
);

create table if not exists public.voiceup_supporter_benefit_entitlements (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  phone_claim_id uuid references public.voiceup_supporter_phone_claims(id) on delete restrict,
  campaign_id text not null,
  benefit_kind text not null,
  status text not null default 'provisional' check (status in ('provisional', 'eligible', 'revoked', 'redeemed')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revocation_reason text
);

create table if not exists public.voiceup_supporter_phone_claim_audit (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  claim_id uuid not null references public.voiceup_supporter_phone_claims(id) on delete restrict,
  action text not null check (action in ('claimed', 'superseded', 'revoked', 'dispute_opened', 'dispute_resolved')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.voiceup_supporter_phone_claim_disputes (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.voiceup_supporter_phone_claims(id) on delete restrict,
  opened_for_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'available' check (status in ('available', 'open', 'resolved', 'dismissed')),
  opened_at timestamptz,
  resolved_at timestamptz,
  resolution text,
  created_at timestamptz not null default now()
);

create or replace function public.voiceup_finalize_supporter_phone_claim(
  p_auth_user_id uuid, p_challenge_id uuid, p_challenge_hash text,
  p_normalized_phone text, p_channel text, p_expected_attempt_count integer,
  p_provider_verified boolean, p_campaign_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_challenge public.voiceup_otp_challenges%rowtype;
  v_claim public.voiceup_supporter_phone_claims%rowtype;
  v_phone text := public.voiceup_normalize_universal_identifier('phone', p_normalized_phone);
  v_account_id uuid;
  v_identifier public.voiceup_account_identifiers%rowtype;
  v_now timestamptz := clock_timestamp();
  v_audit_id uuid;
  v_dispute_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_auth_user_id is null or p_challenge_id is null or v_phone is null
     or p_channel is null or p_channel not in ('sms', 'whatsapp')
     or p_normalized_phone !~ '^[1-9][0-9]{7,14}$'
     or p_challenge_hash is distinct from public.voiceup_gp_sha256_hex(
       'supporter-phone-claim:' || p_auth_user_id::text || ':' || p_normalized_phone
     ) then
    raise exception using errcode = '22023', message = 'voiceup:phone_claim_invalid';
  end if;

  select * into v_challenge from public.voiceup_otp_challenges
  where id = p_challenge_id and purpose = 'supporter-phone-claim'
    and workspace_id = 'supporter-phone-claim:' || p_auth_user_id::text
    and phone_hash = p_challenge_hash and metadata ->> 'authUserId' = p_auth_user_id::text
    and metadata ->> 'channel' = p_channel and metadata ->> 'provider' = 'msg91'
    and nullif(metadata ->> 'providerRequestId', '') is not null
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'voiceup:provider_phone_verification_required';
  end if;

  select * into v_claim from public.voiceup_supporter_phone_claims
  where provider_challenge_id = p_challenge_id and auth_user_id = p_auth_user_id;
  if found then
    select id into v_dispute_id from public.voiceup_supporter_phone_claim_disputes where claim_id = v_claim.id limit 1;
    select id into v_audit_id from public.voiceup_supporter_phone_claim_audit where claim_id = v_claim.id and action = 'claimed' limit 1;
  else
    if p_provider_verified is distinct from true or v_challenge.verified_at is not null
       or v_challenge.expires_at <= clock_timestamp()
       or v_challenge.attempt_count is distinct from p_expected_attempt_count then
      raise exception using errcode = '42501', message = 'voiceup:provider_phone_verification_required';
    end if;

    select account_id into v_account_id from public.voiceup_accounts
    where auth_user_id = p_auth_user_id and status = 'active' for update;
    if not found then
      raise exception using errcode = '42501', message = 'voiceup:active_account_required';
    end if;

    -- The universal identifier registry arbitrates concurrent claims, including inactive owners.
    insert into public.voiceup_account_identifiers (account_id, identifier_kind, normalized_value, verified_at)
    values (v_account_id, 'phone', v_phone, v_now)
    on conflict (identifier_kind, normalized_value) do nothing;
    select * into v_identifier from public.voiceup_account_identifiers
    where identifier_kind = 'phone' and normalized_value = v_phone for update;
    if not found or v_identifier.account_id is distinct from v_account_id or not v_identifier.active then
      raise exception using errcode = '42501', message = 'voiceup:phone_ownership_conflict';
    end if;
    update public.voiceup_account_identifiers set verified_at = v_now, updated_at = v_now
    where identifier_id = v_identifier.identifier_id and verified_at is null;

    update public.voiceup_otp_challenges set verified_at = v_now where id = v_challenge.id;
    insert into public.voiceup_supporter_phone_claims (
      auth_user_id, phone_hash, phone_last_four, provider_channel, provider_challenge_id, campaign_id, status
    ) values (
      p_auth_user_id, public.voiceup_gp_sha256_hex(v_phone), right(v_phone, 4), p_channel,
      p_challenge_id, nullif(btrim(p_campaign_id), ''), 'active'
    ) returning * into v_claim;
    insert into public.voiceup_supporter_phone_claim_audit (actor_user_id, claim_id, action, metadata)
    values (p_auth_user_id, v_claim.id, 'claimed', jsonb_build_object('channel', p_channel, 'challengeId', p_challenge_id))
    returning id into v_audit_id;
    insert into public.voiceup_supporter_phone_claim_disputes (claim_id, opened_for_user_id)
    values (v_claim.id, p_auth_user_id) returning id into v_dispute_id;
  end if;

  return jsonb_build_object(
    'claimId', v_claim.id, 'normalizedPhone', v_phone, 'claimedAt', v_claim.claimed_at,
    'supersededClaimIds', '[]'::jsonb, 'revokedBenefitIds', '[]'::jsonb,
    'auditId', v_audit_id, 'disputeId', v_dispute_id
  );
end;
$function$;

revoke all on function public.voiceup_finalize_supporter_phone_claim(uuid, uuid, text, text, text, integer, boolean, text)
  from public, anon, authenticated;
grant execute on function public.voiceup_finalize_supporter_phone_claim(uuid, uuid, text, text, text, integer, boolean, text)
  to service_role;

-- Campaign Studio: immutable snapshots with one active published revision.
create or replace function public.voiceup_governance_campaign_role(p_workspace_id text, p_campaign_id text)
returns text
language sql stable security definer
set search_path = public, pg_temp
as $function$
  select case when count(*) = 1 then min(member.role) end
  from public.voiceup_workspace_members member
  where member.workspace_id = p_workspace_id
    and member.user_id = auth.uid()
    and member.active
    and member.role in ('platform_owner', 'workspace_admin', 'campaign_admin')
    and exists (
      select 1 from public.voiceup_campaign_identity_registry campaign
      where campaign.workspace_id = p_workspace_id and campaign.campaign_id = p_campaign_id
    )
    and (member.role <> 'campaign_admin' or 1 = (
      select count(*) from public.workspace_resource_members assignment
      where assignment.workspace_id = p_workspace_id and assignment.user_id = auth.uid()
        and assignment.application_key = 'voiceup' and assignment.resource_type = 'campaign'
        and assignment.resource_id = p_campaign_id and assignment.role = 'campaign_admin' and assignment.active
    ));
$function$;
revoke all on function public.voiceup_governance_campaign_role(text, text) from public, anon, authenticated;

-- The write and publish RPCs use PostgreSQL's canonical JSONB serialization.
-- Clients preview the persisted snapshot and use the returned server checksum.
create or replace function public.voiceup_campaign_studio_snapshot_checksum(p_snapshot jsonb)
returns text
language sql immutable strict security definer
set search_path = public, pg_temp
as $function$
  select public.voiceup_gp_sha256_hex(p_snapshot::text);
$function$;
revoke all on function public.voiceup_campaign_studio_snapshot_checksum(jsonb) from public, anon;
grant execute on function public.voiceup_campaign_studio_snapshot_checksum(jsonb) to authenticated;

create table if not exists public.voiceup_campaign_studio_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  sequence bigint not null,
  status text not null check (status in ('draft', 'published', 'superseded')),
  schema_version integer not null check (schema_version = 1),
  snapshot jsonb not null,
  checksum text not null check (length(checksum) between 8 and 128),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  published_by uuid references auth.users(id) on delete restrict,
  published_at timestamptz,
  source_revision_id uuid references public.voiceup_campaign_studio_revisions(id) on delete restrict,
  rollback_of_revision_id uuid references public.voiceup_campaign_studio_revisions(id) on delete restrict,
  unique (workspace_id, campaign_id, sequence)
);

create unique index if not exists voiceup_campaign_studio_one_published_idx
  on public.voiceup_campaign_studio_revisions (workspace_id, campaign_id)
  where status = 'published';

create or replace function public.voiceup_save_campaign_studio_draft(
  p_workspace_id text,
  p_campaign_id text,
  p_snapshot jsonb,
  p_checksum text,
  p_source_revision_id uuid default null,
  p_rollback_of_revision_id uuid default null
)
returns public.voiceup_campaign_studio_revisions
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_sequence bigint;
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_write_forbidden';
  end if;
  if jsonb_typeof(p_snapshot) is distinct from 'object'
     or p_checksum is null
     or p_checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(p_snapshot)
     or p_snapshot -> 'schemaVersion' is distinct from '1'::jsonb
     or p_snapshot #>> '{policy,signing,duplicateScope}' is distinct from 'campaign_phone'
     or p_snapshot #> '{policy,signing,consentRequired}' is distinct from 'true'::jsonb
     or jsonb_typeof(p_snapshot #> '{policy,signing,collectLocationAtSigning}') is distinct from 'boolean'
     or p_snapshot #>> '{policy,organize,volunteer,approval}' is distinct from 'manual'
     or p_snapshot #>> '{policy,organize,coordinator,approval}' is distinct from 'manual_higher_authority'
     or p_snapshot #> '{policy,redeem,serverAuthoritativeLedger}' is distinct from 'true'::jsonb then
    raise exception using errcode = '22023', message = 'voiceup:campaign_studio_snapshot_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace_id || ':' || p_campaign_id, 0));
  if (p_source_revision_id is not null and not exists (
    select 1 from public.voiceup_campaign_studio_revisions prior
    where prior.id = p_source_revision_id and prior.workspace_id = p_workspace_id and prior.campaign_id = p_campaign_id
  )) or (p_rollback_of_revision_id is not null and not exists (
    select 1 from public.voiceup_campaign_studio_revisions prior
    where prior.id = p_rollback_of_revision_id and prior.workspace_id = p_workspace_id
      and prior.campaign_id = p_campaign_id and prior.status in ('published', 'superseded')
  )) then
    raise exception using errcode = '22023', message = 'voiceup:campaign_studio_revision_scope_invalid';
  end if;
  select coalesce(max(sequence), 0) + 1 into v_sequence
  from public.voiceup_campaign_studio_revisions
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id;
  insert into public.voiceup_campaign_studio_revisions (
    workspace_id, campaign_id, sequence, status, schema_version, snapshot,
    checksum, created_by, source_revision_id, rollback_of_revision_id
  ) values (
    p_workspace_id, p_campaign_id, v_sequence, 'draft', 1, p_snapshot,
    p_checksum, auth.uid(), p_source_revision_id, p_rollback_of_revision_id
  ) returning * into v_revision;
  return v_revision;
end;
$function$;

create or replace function public.voiceup_publish_campaign_studio_revision(
  p_revision_id uuid,
  p_expected_checksum text
)
returns public.voiceup_campaign_studio_revisions
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_revision public.voiceup_campaign_studio_revisions%rowtype;
begin
  select * into v_revision from public.voiceup_campaign_studio_revisions
  where id = p_revision_id;
  if not found or public.voiceup_governance_campaign_role(v_revision.workspace_id, v_revision.campaign_id) is null then
    raise exception using errcode = '42501', message = 'voiceup:campaign_studio_publish_forbidden';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_revision.workspace_id || ':' || v_revision.campaign_id, 0));
  select * into v_revision from public.voiceup_campaign_studio_revisions
  where id = p_revision_id for update;
  if not found or v_revision.status <> 'draft'
     or p_expected_checksum is distinct from v_revision.checksum
     or v_revision.checksum is distinct from public.voiceup_campaign_studio_snapshot_checksum(v_revision.snapshot) then
    raise exception using errcode = '40001', message = 'voiceup:campaign_studio_preview_stale';
  end if;
  update public.voiceup_campaign_studio_revisions set status = 'superseded'
  where workspace_id = v_revision.workspace_id and campaign_id = v_revision.campaign_id and status = 'published';
  update public.voiceup_campaign_studio_revisions
  set status = 'published', published_by = auth.uid(), published_at = now()
  where id = v_revision.id returning * into v_revision;
  return v_revision;
end;
$function$;

-- ORGANIZE: server-snapshotted evidence and manual, jurisdiction-scoped decisions.
create or replace function public.voiceup_governance_jurisdiction_matches(
  p_workspace_id text, p_jurisdiction_id text, p_path text[], p_level text default null
)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1 from public.voiceup_coordinator_geographies target
    where target.workspace_id = p_workspace_id and target.id::text = p_jurisdiction_id
      and target.active and cardinality(target.path) > 0 and target.path = p_path
      and (p_level is null or p_level = target.level)
  );
$function$;
revoke all on function public.voiceup_governance_jurisdiction_matches(text, text, text[], text)
  from public, anon, authenticated;

create or replace function public.voiceup_governance_jurisdiction_authority(
  p_workspace_id text, p_campaign_id text, p_jurisdiction_id text, p_strict_ancestor boolean
)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $function$
  select count(*) = 1
  from public.voiceup_coordinators reviewer
  join public.voiceup_coordinator_campaigns assignment
    on assignment.coordinator_id = reviewer.id and assignment.workspace_id = reviewer.workspace_id
  join public.voiceup_coordinator_geographies scope
    on scope.id = reviewer.geography_id and scope.workspace_id = reviewer.workspace_id
  join public.voiceup_coordinator_geographies target
    on target.id::text = p_jurisdiction_id and target.workspace_id = reviewer.workspace_id
  where reviewer.workspace_id = p_workspace_id and reviewer.auth_user_id = auth.uid()
    and reviewer.status = 'active' and reviewer.deleted_at is null
    and assignment.campaign_id = p_campaign_id and assignment.active and assignment.revoked_at is null
    and scope.active and target.active and cardinality(scope.path) > 0
    and target.path[1:cardinality(scope.path)] = scope.path
    and (not p_strict_ancestor or scope.depth < target.depth);
$function$;
revoke all on function public.voiceup_governance_jurisdiction_authority(text, text, text, boolean)
  from public, anon, authenticated;

create table if not exists public.voiceup_organize_applications (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  applicant_user_id uuid not null references auth.users(id) on delete restrict,
  application_kind text not null check (application_kind in ('volunteer', 'coordinator')),
  jurisdiction_id text not null,
  jurisdiction_level text not null check (jurisdiction_level in ('country','state','district','block','panchayat','ward')),
  jurisdiction_path text[] not null,
  canonical_location_reference jsonb not null,
  evidence jsonb not null,
  qualified_evidence_count integer not null check (qualified_evidence_count >= 3),
  status text not null default 'pending' check (status in ('pending','approved','rejected','withdrawn')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete restrict,
  review_reason text,
  check ((status = 'pending' and reviewed_at is null and reviewed_by is null)
    or (status in ('approved','rejected') and reviewed_at is not null and reviewed_by is not null and length(btrim(review_reason)) > 0)
    or status = 'withdrawn')
);

create unique index if not exists voiceup_organize_one_pending_application_idx
  on public.voiceup_organize_applications (workspace_id, campaign_id, applicant_user_id, application_kind)
  where status = 'pending';

create table if not exists public.voiceup_organize_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  invited_by uuid not null references auth.users(id) on delete restrict,
  invitee_hash text not null check (length(invitee_hash) = 64),
  jurisdiction_id text not null,
  jurisdiction_path text[] not null,
  role_kind text not null check (role_kind in ('volunteer','coordinator')),
  status text not null default 'pending' check (status in ('pending','accepted','expired','revoked')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at)
);

create or replace function public.voiceup_submit_organize_application(
  p_workspace_id text,
  p_campaign_id text,
  p_applicant_user_id uuid,
  p_application_kind text,
  p_jurisdiction_id text,
  p_jurisdiction_level text,
  p_jurisdiction_path text[],
  p_canonical_location_reference jsonb,
  p_server_evidence jsonb
)
returns public.voiceup_organize_applications
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_count integer;
  v_application public.voiceup_organize_applications%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_application_kind is null or p_application_kind not in ('volunteer','coordinator')
     or jsonb_typeof(p_server_evidence) is distinct from 'object'
     or p_server_evidence ->> 'source' is distinct from 'server'
     or jsonb_typeof(p_server_evidence -> 'qualifiedEvidenceIds') is distinct from 'array'
     or p_server_evidence -> 'accountActivated' is distinct from 'true'::jsonb
     or p_server_evidence -> 'canonicalLocationVerified' is distinct from 'true'::jsonb then
    raise exception using errcode = '22023', message = 'voiceup:organize_server_evidence_required';
  end if;
  if p_jurisdiction_level is null
     or not public.voiceup_governance_jurisdiction_matches(
       p_workspace_id, p_jurisdiction_id, p_jurisdiction_path, p_jurisdiction_level
     ) or not exists (
       select 1 from public.voiceup_campaign_identity_registry campaign
       where campaign.workspace_id = p_workspace_id and campaign.campaign_id = p_campaign_id
     ) then
    raise exception using errcode = '42501', message = 'voiceup:organize_jurisdiction_invalid';
  end if;
  select count(distinct evidence_id)::integer into v_count
  from jsonb_array_elements(p_server_evidence -> 'qualifiedEvidenceIds') evidence(value)
  cross join lateral (select nullif(btrim(evidence.value #>> '{}'), '') as evidence_id) normalized
  where jsonb_typeof(evidence.value) = 'string';
  if v_count < 3 then
    raise exception using errcode = '42501', message = case
      when p_application_kind = 'volunteer' then 'voiceup:three_qualified_direct_referrals_required'
      else 'voiceup:three_approved_volunteers_required' end;
  end if;
  insert into public.voiceup_organize_applications (
    workspace_id, campaign_id, applicant_user_id, application_kind,
    jurisdiction_id, jurisdiction_level, jurisdiction_path,
    canonical_location_reference, evidence, qualified_evidence_count
  ) values (
    p_workspace_id, p_campaign_id, p_applicant_user_id, p_application_kind,
    p_jurisdiction_id, p_jurisdiction_level, p_jurisdiction_path,
    p_canonical_location_reference, p_server_evidence, v_count
  ) returning * into v_application;
  return v_application;
end;
$function$;

create or replace function public.voiceup_create_organize_invitation(
  p_workspace_id text,
  p_campaign_id text,
  p_invitee_hash text,
  p_jurisdiction_id text,
  p_jurisdiction_path text[],
  p_role_kind text,
  p_expires_at timestamptz
)
returns public.voiceup_organize_invitations
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_invitation public.voiceup_organize_invitations%rowtype;
begin
  if p_role_kind is null or p_role_kind not in ('volunteer','coordinator')
     or p_invitee_hash is null or length(p_invitee_hash) <> 64
     or p_expires_at is null or p_expires_at <= now() then
    raise exception using errcode = '22023', message = 'voiceup:organize_invitation_invalid';
  end if;
  if public.voiceup_governance_campaign_role(p_workspace_id, p_campaign_id) is null
     or not public.voiceup_governance_jurisdiction_matches(p_workspace_id, p_jurisdiction_id, p_jurisdiction_path)
     or not public.voiceup_governance_jurisdiction_authority(
       p_workspace_id, p_campaign_id, p_jurisdiction_id, p_role_kind = 'coordinator'
     ) then
    raise exception using errcode = '42501', message = 'voiceup:organize_invitation_forbidden';
  end if;
  insert into public.voiceup_organize_invitations (
    workspace_id, campaign_id, invited_by, invitee_hash,
    jurisdiction_id, jurisdiction_path, role_kind, expires_at
  ) values (
    p_workspace_id, p_campaign_id, auth.uid(), p_invitee_hash,
    p_jurisdiction_id, p_jurisdiction_path, p_role_kind, p_expires_at
  ) returning * into v_invitation;
  return v_invitation;
end;
$function$;

create or replace function public.voiceup_review_organize_application(
  p_application_id uuid,
  p_decision text,
  p_reason text
)
returns public.voiceup_organize_applications
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_application public.voiceup_organize_applications%rowtype;
  v_reviewer_role text;
begin
  if p_decision is null or p_decision not in ('approved','rejected') or nullif(btrim(p_reason), '') is null then
    raise exception using errcode = '22023', message = 'voiceup:manual_review_decision_required';
  end if;
  select * into v_application from public.voiceup_organize_applications where id = p_application_id for update;
  if not found or v_application.status <> 'pending' then
    raise exception using errcode = '40001', message = 'voiceup:organize_application_not_pending';
  end if;
  v_reviewer_role := public.voiceup_governance_campaign_role(v_application.workspace_id, v_application.campaign_id);
  if v_reviewer_role is null or v_application.applicant_user_id = auth.uid()
     or not public.voiceup_governance_jurisdiction_matches(
       v_application.workspace_id, v_application.jurisdiction_id, v_application.jurisdiction_path,
       v_application.jurisdiction_level
     ) or not public.voiceup_governance_jurisdiction_authority(
       v_application.workspace_id, v_application.campaign_id, v_application.jurisdiction_id,
       v_application.application_kind = 'coordinator'
     ) then
    raise exception using errcode = '42501', message = 'voiceup:organize_review_scope_required';
  end if;
  if v_application.application_kind = 'coordinator'
     and coalesce(v_reviewer_role, '') not in ('platform_owner','workspace_admin') then
    raise exception using errcode = '42501', message = 'voiceup:higher_authority_required';
  elsif v_application.application_kind = 'volunteer'
     and coalesce(v_reviewer_role, '') not in ('platform_owner','workspace_admin','campaign_admin') then
    raise exception using errcode = '42501', message = 'voiceup:manual_reviewer_required';
  end if;
  update public.voiceup_organize_applications
  set status = p_decision, reviewed_at = now(), reviewed_by = auth.uid(), review_reason = btrim(p_reason)
  where id = v_application.id returning * into v_application;
  return v_application;
end;
$function$;

-- REDEEM: no raw KYC identifiers, service-reviewed inventory, and an atomic ledger debit.
create or replace function public.voiceup_governance_require_redemption(
  p_workspace_id text, p_campaign_id text, p_auth_user_id uuid
)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $function$
begin
  perform 1 from public.voiceup_gp_campaign_configuration
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id
    and enabled and redeemable for share;
  if not found then
    raise exception using errcode = '42501', message = 'gaupoints:redemption_disabled';
  end if;
  perform 1 from public.voiceup_accounts
  where auth_user_id = p_auth_user_id and status = 'active' and gaupoints_eligible
    and profile_completion_status = 'complete'
    and referrer_approval_status in ('not_required', 'approved') for share;
  if not found then
    raise exception using errcode = '42501', message = 'voiceup:redemption_account_ineligible';
  end if;
end;
$function$;
revoke all on function public.voiceup_governance_require_redemption(text, text, uuid)
  from public, anon, authenticated;

create or replace function public.voiceup_governance_redemption_evidence_valid(p_evidence jsonb)
returns boolean
language sql immutable
set search_path = pg_catalog
as $function$
  select case
    when p_evidence ->> 'source' is distinct from 'server'
      or p_evidence -> 'referralQualified' is distinct from 'true'::jsonb
      or jsonb_typeof(p_evidence -> 'qualifyingEventIds') is distinct from 'array' then false
    else jsonb_array_length(p_evidence -> 'qualifyingEventIds') > 0
      and not exists (
        select 1 from jsonb_array_elements(p_evidence -> 'qualifyingEventIds') event(value)
        where jsonb_typeof(event.value) <> 'string' or nullif(btrim(event.value #>> '{}'), '') is null
      )
  end;
$function$;
revoke all on function public.voiceup_governance_redemption_evidence_valid(jsonb)
  from public, anon, authenticated;

create table if not exists public.voiceup_redeem_kyc_evidence (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  method text not null check (method in ('offline_aadhaar_xml','passport','voter_id','driving_licence','authorized_alternative')),
  provider_reference_hash text not null check (length(provider_reference_hash) = 64),
  status text not null check (status in ('pending','verified','rejected','expired','revoked')),
  verified_by uuid references auth.users(id) on delete restrict,
  verified_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'verified' or (verified_by is not null and verified_at is not null))
);

create table if not exists public.voiceup_redeem_inventory (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  reward_key text not null,
  title text not null,
  points_per_unit bigint not null check (points_per_unit > 0),
  available_quantity bigint not null check (available_quantity >= 0),
  reserved_quantity bigint not null default 0 check (reserved_quantity >= 0 and reserved_quantity <= available_quantity),
  active boolean not null default false,
  approval_required boolean not null default true check (approval_required = true),
  version bigint not null default 1,
  unique (workspace_id, campaign_id, reward_key)
);

create table if not exists public.voiceup_redeem_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  campaign_id text not null,
  supporter_id text not null,
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  inventory_id uuid not null references public.voiceup_redeem_inventory(id) on delete restrict,
  kyc_evidence_id uuid not null references public.voiceup_redeem_kyc_evidence(id) on delete restrict,
  request_key text not null,
  points_requested bigint not null check (points_requested > 0),
  quantity bigint not null check (quantity > 0),
  qualification_evidence jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','executed','cancelled')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete restrict,
  executed_at timestamptz,
  unique (workspace_id, campaign_id, request_key)
);

create or replace function public.voiceup_create_governed_redemption_request(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_id text,
  p_auth_user_id uuid,
  p_inventory_id uuid,
  p_kyc_evidence_id uuid,
  p_request_key text,
  p_quantity bigint,
  p_server_qualification_evidence jsonb
)
returns public.voiceup_redeem_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_inventory public.voiceup_redeem_inventory%rowtype;
  v_request public.voiceup_redeem_requests%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if not exists (
    select 1
    from public.voiceup_supporter_accounts ownership
    where ownership.auth_user_id = p_auth_user_id
      and ownership.workspace_id = p_workspace_id
      and ownership.campaign_id = p_campaign_id
      and ownership.supporter_id = p_supporter_id
  ) then
    raise exception using errcode = '42501',
      message = 'voiceup:redemption_ownership_required';
  end if;

  perform public.voiceup_governance_require_redemption(p_workspace_id, p_campaign_id, p_auth_user_id);
  if p_quantity is null or p_quantity < 1
     or not public.voiceup_governance_redemption_evidence_valid(p_server_qualification_evidence) then
    raise exception using errcode = '22023', message = 'voiceup:redemption_qualification_required';
  end if;
  if not exists (
    select 1 from public.voiceup_redeem_kyc_evidence kyc
    where kyc.id = p_kyc_evidence_id and kyc.auth_user_id = p_auth_user_id
      and kyc.status = 'verified' and (kyc.expires_at is null or kyc.expires_at > now())
  ) then raise exception using errcode = '42501', message = 'voiceup:verified_kyc_required'; end if;
  select * into v_inventory from public.voiceup_redeem_inventory
  where id = p_inventory_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id for update;
  if not found or not v_inventory.active
     or v_inventory.available_quantity - v_inventory.reserved_quantity < p_quantity then
    raise exception using errcode = '40001', message = 'voiceup:redemption_inventory_unavailable';
  end if;
  insert into public.voiceup_redeem_requests (
    workspace_id, campaign_id, supporter_id, auth_user_id, inventory_id,
    kyc_evidence_id, request_key, points_requested, quantity, qualification_evidence
  ) values (
    p_workspace_id, p_campaign_id, p_supporter_id, p_auth_user_id, p_inventory_id,
    p_kyc_evidence_id, p_request_key, v_inventory.points_per_unit * p_quantity,
    p_quantity, p_server_qualification_evidence
  ) returning * into v_request;
  return v_request;
end;
$function$;

create or replace function public.voiceup_review_redemption_request(
  p_request_id uuid,
  p_decision text
)
returns public.voiceup_redeem_requests
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_request public.voiceup_redeem_requests%rowtype;
begin
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception using errcode = '22023', message = 'voiceup:redemption_review_invalid';
  end if;
  select * into v_request from public.voiceup_redeem_requests where id = p_request_id for update;
  if not found or v_request.status <> 'pending' then
    raise exception using errcode = '40001', message = 'voiceup:redemption_not_pending';
  end if;
  if public.voiceup_governance_campaign_role(v_request.workspace_id, v_request.campaign_id) is null
     or v_request.auth_user_id = auth.uid() then
    raise exception using errcode = '42501', message = 'voiceup:redemption_reviewer_required';
  end if;
  update public.voiceup_redeem_requests
  set status = p_decision, reviewed_at = now(), reviewed_by = auth.uid()
  where id = v_request.id returning * into v_request;
  return v_request;
end;
$function$;

create or replace function public.voiceup_execute_approved_redemption(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_request public.voiceup_redeem_requests%rowtype;
  v_inventory public.voiceup_redeem_inventory%rowtype;
  v_balance bigint;
  v_event_key text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  select * into v_request from public.voiceup_redeem_requests where id = p_request_id for update;
  if not found or v_request.status <> 'approved' or v_request.reviewed_by is null
     or v_request.reviewed_at is null or v_request.reviewed_by = v_request.auth_user_id then
    raise exception using errcode = '40001', message = 'voiceup:redemption_manual_approval_required';
  end if;
  if not exists (
    select 1 from public.voiceup_redeem_kyc_evidence kyc
    where kyc.id = v_request.kyc_evidence_id and kyc.auth_user_id = v_request.auth_user_id
      and kyc.status = 'verified' and (kyc.expires_at is null or kyc.expires_at > now())
  ) then raise exception using errcode = '42501', message = 'voiceup:verified_kyc_required'; end if;
  if not exists (
    select 1
    from public.voiceup_supporter_accounts ownership
    where ownership.auth_user_id = v_request.auth_user_id
      and ownership.workspace_id = v_request.workspace_id
      and ownership.campaign_id = v_request.campaign_id
      and ownership.supporter_id = v_request.supporter_id
  ) then
    raise exception using errcode = '42501',
      message = 'voiceup:redemption_ownership_required';
  end if;

  perform public.voiceup_governance_require_redemption(v_request.workspace_id, v_request.campaign_id, v_request.auth_user_id);
  if not public.voiceup_governance_redemption_evidence_valid(v_request.qualification_evidence) then
    raise exception using errcode = '42501', message = 'voiceup:redemption_qualification_required';
  end if;
  select * into v_inventory from public.voiceup_redeem_inventory
  where id = v_request.inventory_id and workspace_id = v_request.workspace_id
    and campaign_id = v_request.campaign_id for update;
  if not found or not v_inventory.active
     or v_inventory.available_quantity - v_inventory.reserved_quantity < v_request.quantity
     or v_request.points_requested <> v_inventory.points_per_unit * v_request.quantity then
    raise exception using errcode = '40001', message = 'voiceup:redemption_inventory_unavailable';
  end if;
  select balance into v_balance from public.voiceup_gp_wallets
  where workspace_id = v_request.workspace_id and campaign_id = v_request.campaign_id
    and supporter_id = v_request.supporter_id for update;
  if v_balance is null or v_balance < v_request.points_requested then
    raise exception using errcode = '22003', message = 'voiceup:insufficient_eligible_points';
  end if;
  v_event_key := public.voiceup_gp_sha256_hex(('campaignos-redeem:' || v_request.id)::text);
  insert into public.voiceup_gp_ledger (
    workspace_id, campaign_id, supporter_id, event_key, event_kind, points, reference_key
  ) values (
    v_request.workspace_id, v_request.campaign_id, v_request.supporter_id,
    v_event_key, 'redemption_debit', -v_request.points_requested, v_request.id::text
  );
  update public.voiceup_gp_wallets set balance = balance - v_request.points_requested, updated_at = now()
  where workspace_id = v_request.workspace_id and campaign_id = v_request.campaign_id and supporter_id = v_request.supporter_id;
  update public.voiceup_redeem_inventory
  set reserved_quantity = reserved_quantity + v_request.quantity, version = version + 1
  where id = v_inventory.id;
  update public.voiceup_redeem_requests set status = 'executed', executed_at = now() where id = v_request.id;
  return jsonb_build_object('executed', true, 'requestId', v_request.id,
    'pointsRedeemed', v_request.points_requested, 'remainingBalance', v_balance - v_request.points_requested);
end;
$function$;

-- All sensitive tables are deny-by-default. Narrow owner reads are added only
-- where the authenticated account must see its own workflow state.
alter table public.voiceup_supporter_phone_claims enable row level security;
alter table public.voiceup_supporter_benefit_entitlements enable row level security;
alter table public.voiceup_supporter_phone_claim_audit enable row level security;
alter table public.voiceup_supporter_phone_claim_disputes enable row level security;
alter table public.voiceup_campaign_studio_revisions enable row level security;
alter table public.voiceup_organize_applications enable row level security;
alter table public.voiceup_organize_invitations enable row level security;
alter table public.voiceup_redeem_kyc_evidence enable row level security;
alter table public.voiceup_redeem_inventory enable row level security;
alter table public.voiceup_redeem_requests enable row level security;

revoke all on table public.voiceup_supporter_phone_claims, public.voiceup_supporter_benefit_entitlements,
  public.voiceup_supporter_phone_claim_audit, public.voiceup_supporter_phone_claim_disputes,
  public.voiceup_campaign_studio_revisions, public.voiceup_organize_applications,
  public.voiceup_organize_invitations, public.voiceup_redeem_kyc_evidence,
  public.voiceup_redeem_inventory, public.voiceup_redeem_requests
from public, anon, authenticated;

create policy "Phone claim owners read own claims" on public.voiceup_supporter_phone_claims
  for select to authenticated using (auth_user_id = auth.uid());
create policy "Phone claim owners read own disputes" on public.voiceup_supporter_phone_claim_disputes
  for select to authenticated using (opened_for_user_id = auth.uid());
create policy "Organize applicants read own applications" on public.voiceup_organize_applications
  for select to authenticated using (applicant_user_id = auth.uid());
create policy "Redeemers read own requests" on public.voiceup_redeem_requests
  for select to authenticated using (auth_user_id = auth.uid());

grant select on public.voiceup_supporter_phone_claims, public.voiceup_supporter_phone_claim_disputes,
  public.voiceup_organize_applications, public.voiceup_redeem_requests to authenticated;

revoke all on function public.voiceup_execute_approved_redemption(uuid) from public, anon, authenticated;
grant execute on function public.voiceup_execute_approved_redemption(uuid) to service_role;
revoke all on function public.voiceup_save_campaign_studio_draft(text, text, jsonb, text, uuid, uuid) from public, anon;
grant execute on function public.voiceup_save_campaign_studio_draft(text, text, jsonb, text, uuid, uuid) to authenticated;
revoke all on function public.voiceup_publish_campaign_studio_revision(uuid, text) from public, anon;
grant execute on function public.voiceup_publish_campaign_studio_revision(uuid, text) to authenticated;
revoke all on function public.voiceup_create_organize_invitation(text, text, text, text, text[], text, timestamptz) from public, anon;
grant execute on function public.voiceup_create_organize_invitation(text, text, text, text, text[], text, timestamptz) to authenticated;
revoke all on function public.voiceup_review_organize_application(uuid, text, text) from public, anon;
grant execute on function public.voiceup_review_organize_application(uuid, text, text) to authenticated;
revoke all on function public.voiceup_review_redemption_request(uuid, text) from public, anon;
grant execute on function public.voiceup_review_redemption_request(uuid, text) to authenticated;

revoke all on function public.voiceup_submit_organize_application(text, text, uuid, text, text, text, text[], jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.voiceup_submit_organize_application(text, text, uuid, text, text, text, text[], jsonb, jsonb)
  to service_role;
revoke all on function public.voiceup_create_governed_redemption_request(text, text, text, uuid, uuid, uuid, text, bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.voiceup_create_governed_redemption_request(text, text, text, uuid, uuid, uuid, text, bigint, jsonb)
  to service_role;

commit;
