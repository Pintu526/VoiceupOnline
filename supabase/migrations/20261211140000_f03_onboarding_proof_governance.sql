begin;

alter table public.voiceup_otp_policies
  add column if not exists default_channel text;

update public.voiceup_otp_policies
set default_channel = case
  when email_enabled then 'email'
  when sms_enabled then 'sms'
  when whatsapp_enabled then 'whatsapp'
  else 'email'
end
where default_channel is null;

alter table public.voiceup_otp_policies
  alter column default_channel set default 'email',
  alter column default_channel set not null;

do $constraint$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.voiceup_otp_policies'::regclass
      and conname = 'voiceup_otp_policies_default_channel_check'
  ) then
    alter table public.voiceup_otp_policies
      add constraint voiceup_otp_policies_default_channel_check
      check (default_channel in ('email', 'sms', 'whatsapp'));
  end if;
end
$constraint$;

create unique index if not exists voiceup_otp_onboarding_email_auth_event_uidx
  on public.voiceup_otp_challenges ((metadata->>'authEventKey'))
  where purpose = 'onboarding'
    and metadata->>'channel' = 'email'
    and coalesce(metadata->>'authEventKey', '') <> '';

create or replace function public.voiceup_issue_onboarding_email_proof(
  p_workspace_id text,
  p_identifier_hash text,
  p_verification_token_hash text,
  p_auth_event_key text,
  p_auth_user_id uuid,
  p_auth_email_hash text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_existing public.voiceup_otp_challenges;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if coalesce(p_auth_event_key, '') = '' or p_expires_at <= clock_timestamp() then
    return jsonb_build_object('status', 'invalid');
  end if;

  insert into public.voiceup_otp_challenges (
    workspace_id,
    phone_hash,
    code_hash,
    purpose,
    metadata,
    expires_at,
    verified_at
  ) values (
    p_workspace_id,
    p_identifier_hash,
    p_verification_token_hash,
    'onboarding',
    jsonb_build_object(
      'provider', 'supabase-auth',
      'channel', 'email',
      'verificationMethod', 'email_otp',
      'emailOwnershipVerified', 'true',
      'authUserId', p_auth_user_id::text,
      'authEmailHash', p_auth_email_hash,
      'authEventKey', p_auth_event_key,
      'verificationTokenHash', p_verification_token_hash
    ),
    p_expires_at,
    clock_timestamp()
  )
  on conflict do nothing;

  select challenge.*
    into v_existing
  from public.voiceup_otp_challenges challenge
  where challenge.workspace_id = p_workspace_id
    and challenge.phone_hash = p_identifier_hash
    and challenge.purpose = 'onboarding'
    and challenge.metadata->>'channel' = 'email'
    and challenge.metadata->>'authEventKey' = p_auth_event_key
  limit 1;

  if v_existing.id is null then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_existing.consumed_at is not null or v_existing.expires_at <= clock_timestamp() then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_existing.metadata->>'authUserId' <> p_auth_user_id::text
    or v_existing.metadata->>'authEmailHash' <> p_auth_email_hash
    or v_existing.metadata->>'verificationTokenHash' <> p_verification_token_hash then
    return jsonb_build_object('status', 'invalid');
  end if;
  return jsonb_build_object('status', 'active');
end;
$function$;

create or replace function public.voiceup_consume_onboarding_email_proof(
  p_workspace_id text,
  p_identifier_hash text,
  p_verification_token_hash text,
  p_auth_user_id uuid,
  p_auth_email_hash text
)
returns jsonb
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

  update public.voiceup_otp_challenges challenge
  set consumed_at = clock_timestamp()
  where challenge.id = (
    select candidate.id
    from public.voiceup_otp_challenges candidate
    where candidate.workspace_id = p_workspace_id
      and candidate.phone_hash = p_identifier_hash
      and candidate.purpose = 'onboarding'
      and candidate.metadata->>'channel' = 'email'
      and candidate.metadata->>'provider' = 'supabase-auth'
      and candidate.metadata->>'verificationMethod' = 'email_otp'
      and candidate.metadata->>'emailOwnershipVerified' = 'true'
      and candidate.metadata->>'authUserId' = p_auth_user_id::text
      and candidate.metadata->>'authEmailHash' = p_auth_email_hash
      and candidate.metadata->>'verificationTokenHash' = p_verification_token_hash
      and candidate.verified_at is not null
      and candidate.consumed_at is null
      and candidate.expires_at > clock_timestamp()
    order by candidate.created_at desc
    limit 1
    for update skip locked
  )
  and challenge.consumed_at is null
  returning challenge.id into v_challenge_id;

  return jsonb_build_object(
    'status',
    case when v_challenge_id is null then 'invalid' else 'redeemed' end
  );
end;
$function$;

revoke all on function public.voiceup_issue_onboarding_email_proof(text, text, text, text, uuid, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.voiceup_issue_onboarding_email_proof(text, text, text, text, uuid, text, timestamptz)
  to service_role;

revoke all on function public.voiceup_consume_onboarding_email_proof(text, text, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.voiceup_consume_onboarding_email_proof(text, text, text, uuid, text)
  to service_role;

commit;
