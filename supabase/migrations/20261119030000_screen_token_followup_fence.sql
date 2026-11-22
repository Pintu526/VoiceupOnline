-- COORDINATED RELEASE ONLY: this fence disables screen-token follow-ups.
-- Do not apply until the neutral submit RPC and client are deployed together;
-- the old success view offers optional post-sign actions that will no longer work.
-- This migration alone does not neutralize the existing submit response oracle.
BEGIN;

-- Preserve the currently installed implementation, and fail rather than
-- replacing an unrelated or previously renamed function.
do $fence$
begin
  if to_regprocedure('public.voiceup_p0_verification_context_legacy(text,text,text,text,text)') is not null
     or to_regprocedure('public.voiceup_p0_screen_mutation_legacy(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)') is not null
  then
    raise exception 'P0 screen fence legacy function names already exist';
  end if;
  if to_regprocedure('public.voiceup_public_verification_context(text,text,text,text,text)') is null
     or to_regprocedure('public.mutate_voiceup_public_participation_screen_safe(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)') is null
  then
    raise exception 'P0 screen fence requires existing public participation functions';
  end if;
  alter function public.voiceup_public_verification_context(text,text,text,text,text)
    rename to voiceup_p0_verification_context_legacy;
  alter function public.mutate_voiceup_public_participation_screen_safe(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)
    rename to voiceup_p0_screen_mutation_legacy;
end;
$fence$;

revoke all on function public.voiceup_p0_verification_context_legacy(text,text,text,text,text)
  from public, anon, authenticated, service_role;
revoke all on function public.voiceup_p0_screen_mutation_legacy(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb)
  from public, anon, authenticated, service_role;

create function public.voiceup_p0_is_screen_challenge(
  p_workspace_id text, p_campaign_id text, p_campaign_slug text,
  p_phone text, p_verification_token text
) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $function$
declare
  v_phone text;
  v_method text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_verification_token, '')) < 24 then
    return false;
  end if;
  select coalesce(challenge.metadata ->> 'verificationMethod', 'phone_otp')
    into v_method
  from public.voiceup_otp_challenges challenge
  where challenge.workspace_id = p_workspace_id
    and challenge.purpose = 'public-signing'
    and challenge.verified_at is not null
    and challenge.expires_at > clock_timestamp()
    and challenge.phone_hash = encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex')
    and challenge.metadata ->> 'verificationTokenHash' = encode(digest(p_verification_token, 'sha256'), 'hex')
    and challenge.metadata ->> 'slug' = p_campaign_slug
    and coalesce(challenge.metadata ->> 'campaignId', p_campaign_id) = p_campaign_id
  order by challenge.verified_at desc
  limit 1 for update;
  return coalesce(v_method = 'screen_otp', false);
end;
$function$;
revoke all on function public.voiceup_p0_is_screen_challenge(text,text,text,text,text)
  from public, anon, authenticated, service_role;

create function public.voiceup_public_verification_context(
  p_workspace_id text, p_campaign_id text, p_campaign_slug text,
  p_phone text, p_verification_token text
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if public.voiceup_p0_is_screen_challenge(p_workspace_id, p_campaign_id, p_campaign_slug, p_phone, p_verification_token) then
    raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
  end if;
  return public.voiceup_p0_verification_context_legacy(p_workspace_id, p_campaign_id, p_campaign_slug, p_phone, p_verification_token);
end;
$function$;
revoke all on function public.voiceup_public_verification_context(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.voiceup_public_verification_context(text,text,text,text,text) to service_role;

create function public.mutate_voiceup_public_participation_screen_safe(
  p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_action text,
  p_phone text, p_verification_token text, p_idempotency_key text,
  p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean,
  p_location_reference jsonb, p_has_requested_location_reference boolean,
  p_requested_location_reference jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;
  if p_action is distinct from 'submit_support'
     and public.voiceup_p0_is_screen_challenge(p_workspace_id, p_campaign_id, p_campaign_slug, p_phone, p_verification_token)
  then
    raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
  end if;
  return public.voiceup_p0_screen_mutation_legacy(
    p_workspace_id, p_campaign_id, p_campaign_slug, p_action, p_phone,
    p_verification_token, p_idempotency_key, p_payload, p_server_metadata,
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );
end;
$function$;
revoke all on function public.mutate_voiceup_public_participation_screen_safe(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.mutate_voiceup_public_participation_screen_safe(text,text,text,text,text,text,text,jsonb,jsonb,boolean,jsonb,boolean,jsonb) to service_role;

do $search_path$
declare v_schema text;
begin
  select n.nspname into v_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgcrypto';
  if v_schema is null then raise exception 'pgcrypto is required for screen token fence'; end if;
  execute format('alter function public.voiceup_p0_is_screen_challenge(text,text,text,text,text) set search_path = public, %I, pg_temp', v_schema);
end;
$search_path$;

notify pgrst, 'reload schema';
COMMIT;
