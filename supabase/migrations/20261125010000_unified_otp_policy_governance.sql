begin;

create table if not exists public.voiceup_otp_policies (
  id uuid primary key default gen_random_uuid(),
  scope_type text not null check (scope_type in ('platform', 'application')),
  scope_id text not null,
  application_key text not null default 'campaignos',
  verification_required boolean not null default true,
  email_enabled boolean not null default true,
  sms_enabled boolean not null default false,
  whatsapp_enabled boolean not null default false,
  expiry_minutes integer check (expiry_minutes between 1 and 60),
  resend_seconds integer check (resend_seconds between 10 and 600),
  max_sends integer check (max_sends between 1 and 20),
  max_attempts integer check (max_attempts between 1 and 20),
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (scope_type, scope_id, application_key)
);

create table if not exists public.voiceup_otp_policy_audit (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id),
  scope_type text not null,
  scope_id text not null,
  application_key text not null,
  action text not null,
  previous_policy jsonb,
  next_policy jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.voiceup_otp_identity_bindings (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('sms', 'whatsapp')),
  identifier_hash text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  verified_at timestamptz not null,
  last_used_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (channel, identifier_hash, workspace_id)
);

create index if not exists voiceup_otp_identity_bindings_lookup_idx
  on public.voiceup_otp_identity_bindings (channel, identifier_hash, last_used_at desc);

alter table public.voiceup_otp_policies enable row level security;
alter table public.voiceup_otp_policy_audit enable row level security;
alter table public.voiceup_otp_identity_bindings enable row level security;

revoke all on table public.voiceup_otp_policies from public, anon, authenticated;
revoke all on table public.voiceup_otp_policy_audit from public, anon, authenticated;
revoke all on table public.voiceup_otp_identity_bindings from public, anon, authenticated;
grant all on table public.voiceup_otp_policies to service_role;
grant all on table public.voiceup_otp_policy_audit to service_role;
grant all on table public.voiceup_otp_identity_bindings to service_role;

create or replace function public.voiceup_consume_onboarding_otp_v2(
  p_workspace_id text,
  p_identifier_hash text,
  p_verification_token_hash text,
  p_user_id uuid,
  p_channel text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_challenge_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_channel not in ('sms', 'whatsapp') then
    return null;
  end if;

  update public.voiceup_otp_challenges challenge
  set consumed_at = clock_timestamp()
  where challenge.id = (
    select candidate.id
    from public.voiceup_otp_challenges candidate
    where candidate.workspace_id = p_workspace_id
      and candidate.phone_hash = p_identifier_hash
      and candidate.purpose = 'onboarding'
      and candidate.verified_at is not null
      and candidate.consumed_at is null
      and candidate.expires_at > clock_timestamp()
      and candidate.metadata->>'provider' = 'msg91'
      and candidate.metadata->>'channel' = p_channel
      and candidate.metadata->>'verificationTokenHash' = p_verification_token_hash
      and candidate.metadata->>'authUserId' = p_user_id::text
      and case when p_channel = 'sms'
        then candidate.metadata->>'phoneOwnershipVerified' = 'true'
        else candidate.metadata->>'whatsappOwnershipVerified' = 'true'
      end
    order by candidate.created_at desc
    limit 1
    for update skip locked
  )
  and challenge.consumed_at is null
  returning challenge.id into v_challenge_id;

  return v_challenge_id;
end;
$function$;

revoke all on function public.voiceup_consume_onboarding_otp_v2(text, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.voiceup_consume_onboarding_otp_v2(text, text, text, uuid, text)
  to service_role;

comment on table public.voiceup_otp_policies is
  'Server-only hierarchical OTP governance. Missing rows resolve to required email-only verification.';
comment on table public.voiceup_otp_identity_bindings is
  'Provider-verified non-email identity bindings used for secure onboarding restoration.';

commit;
