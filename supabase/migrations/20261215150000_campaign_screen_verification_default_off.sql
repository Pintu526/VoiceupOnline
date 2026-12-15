CREATE OR REPLACE FUNCTION public.mutate_voiceup_public_participation_direct(p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_phone text, p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean, p_location_reference jsonb, p_has_requested_location_reference boolean, p_requested_location_reference jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare v_phone text; v_campaign jsonb; v_token text; v_token_hash text; v_challenge_id uuid;
  v_result jsonb; v_supporter_id text; v_data jsonb; v_signers jsonb; v_audit jsonb; v_now timestamptz := clock_timestamp();
  v_request_hash text; v_prior record;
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
  if (
       v_campaign ? 'studioPolicy'
       and v_campaign->'studioPolicy' <> 'null'::jsonb
       and v_campaign->'studioVerificationUsesCampaignFlags'
           is distinct from 'true'::jsonb
     )
     or (
       v_campaign ? 'screenOtpEnabled'
       and v_campaign->'screenOtpEnabled'
           is distinct from 'false'::jsonb
     )
     or (
       v_campaign ? 'smsOtpEnabled'
       and v_campaign->'smsOtpEnabled'
           is distinct from 'false'::jsonb
     ) then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  -- Exact replay only; never disclose a profile or rotate a claim grant.
  v_request_hash := encode(digest(jsonb_build_array(
    p_workspace_id, p_campaign_id, p_campaign_slug, v_phone,
    p_idempotency_key, p_payload, p_has_location_reference,
    p_location_reference, p_has_requested_location_reference,
    p_requested_location_reference)::text, 'sha256'), 'hex');
  select ch.* into v_prior from public.voiceup_otp_challenges ch
  where ch.workspace_id = p_workspace_id and ch.purpose = 'public-signing'
    and ch.metadata ->> 'campaignId' = p_campaign_id
    and ch.metadata ->> 'directParticipation' = 'true'
    and ch.metadata ->> 'submitIdempotencyKey' = p_idempotency_key
    and ch.metadata ->> 'verificationMethod' = 'direct'
  order by ch.verified_at desc limit 1;
  if found then
    if v_prior.metadata ->> 'directRequestHash' is distinct from v_request_hash
      or v_prior.phone_hash is distinct from encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex')
      or not exists (
        select 1 from public.voiceup_signing_creation_provenance proof
        where proof.workspace_id = p_workspace_id and proof.campaign_id = p_campaign_id
          and proof.supporter_id = v_prior.metadata ->> 'supporterId'
          and proof.challenge_token_hash = v_prior.metadata ->> 'verificationTokenHash'
          and proof.completed_signing_hash = encode(digest(p_workspace_id || ':' || p_campaign_id || ':' || p_idempotency_key, 'sha256'), 'hex')
          and proof.completed_at is not null
      ) then
      raise exception using errcode = '23505', message = 'voiceup:idempotency_conflict';
    end if;
    return jsonb_build_object('ok', true, 'action', 'submit_support',
      'outcome', 'screen_submission_received', 'directReplay', true,
      'message', 'Your support has been recorded.');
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
      'directParticipation', true, 'directRequestHash', v_request_hash),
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

  -- Optional ownership issuance must not invalidate completed participation.
  begin
    if public.voiceup_signing_claim_is_proven(p_workspace_id, p_campaign_id, v_supporter_id, p_idempotency_key, v_token) then
      declare v_grant jsonb;
      begin
        v_grant := public.voiceup_issue_supporter_account_claim_grant(p_workspace_id, p_campaign_id, v_supporter_id, p_idempotency_key);
        if v_grant ->> 'issued' = 'true' then
          v_result := v_result || jsonb_build_object('supporterAccountClaimGrant', jsonb_build_object('token', v_grant ->> 'token', 'expiresAt', v_grant ->> 'expiresAt'));
        end if;
      end;
    end if;
  exception when others then
    raise warning 'voiceup:optional_claim_issuance_failed [%]', SQLSTATE;
  end;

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