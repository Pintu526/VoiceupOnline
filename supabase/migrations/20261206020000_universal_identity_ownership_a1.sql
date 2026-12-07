-- A1: extend existing fresh-signing grants, never historical claims.
BEGIN;
ALTER TABLE public.voiceup_supporter_account_claim_grants
  ALTER COLUMN email_hash DROP NOT NULL,
  ADD COLUMN phone_hash text CHECK (phone_hash IS NULL OR length(phone_hash) = 64),
  ADD CONSTRAINT voiceup_claim_identifier_present CHECK (email_hash IS NOT NULL OR phone_hash IS NOT NULL);
CREATE OR REPLACE FUNCTION public.voiceup_issue_supporter_account_claim_grant(p_workspace_id text, p_campaign_id text, p_supporter_id text, p_signing_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_enabled_at timestamptz;
  v_workspace_data jsonb;
  v_signer jsonb;
  v_signer_count bigint;
  v_history jsonb;
  v_signing_completed_at timestamptz;
  v_normalized_email text;
  v_email_hash text;
  v_phone_hash text;
  v_phone text;
  v_signing_proof_hash text;
  v_token text;
  v_token_hash text;
  v_grant public.voiceup_supporter_account_claim_grants%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  if nullif(btrim(p_workspace_id), '') is null
    or nullif(btrim(p_campaign_id), '') is null
    or nullif(btrim(p_supporter_id), '') is null
    or nullif(btrim(p_signing_idempotency_key), '') is null
  then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  select contract.enabled_at
    into v_enabled_at
  from public.voiceup_supporter_claim_contract contract
  where contract.singleton = true;

  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = p_workspace_id
  for update;

  if not found then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  select count(*), (jsonb_agg(signer) -> 0)
    into v_signer_count, v_signer
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
  where signer ->> 'campaignId' = p_campaign_id
    and signer ->> 'id' = p_supporter_id;

  if v_signer_count <> 1
    or not (
      coalesce(v_signer ->> 'supportSubmittedAt', '') <> ''
      or (
        v_signer ->> 'source' = 'online'
        and v_signer ->> 'status' = 'verified'
        and coalesce(v_signer ->> 'signedAt', '') <> ''
      )
    )
  then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  select history
    into v_history
  from jsonb_array_elements(
    coalesce(v_workspace_data -> 'publicParticipationIdempotency', '[]'::jsonb)
  ) history
  where history ->> 'key' = p_signing_idempotency_key
    and history ->> 'campaignId' = p_campaign_id
    and history ->> 'action' = 'submit_support'
    and history #>> '{result,signer,id}' = p_supporter_id
  limit 1;

  if v_history is null then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end if;

  begin
    v_signing_completed_at := (v_history ->> 'createdAt')::timestamptz;
  exception when others then
    raise exception using errcode = '22023', message = 'voiceup:invalid_claim_grant_request';
  end;

  if v_enabled_at is null or v_signing_completed_at < v_enabled_at then
    raise exception using errcode = '42501', message = 'voiceup:legacy_supporter_unclaimable';
  end if;

  v_normalized_email := lower(btrim(coalesce(v_signer ->> 'email', '')));
  if length(v_normalized_email) <= 254 and v_normalized_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    v_email_hash := encode(digest(v_normalized_email, 'sha256'), 'hex');
  end if;
  v_phone := public.voiceup_normalize_public_phone(coalesce(v_signer ->> 'canonicalPhone', v_signer ->> 'phone'));
  if v_phone is not null then
    v_phone_hash := encode(digest(v_phone, 'sha256'), 'hex');
  end if;
  if v_email_hash is null and v_phone_hash is null then
    return jsonb_build_object('issued', false, 'code', 'identifier_unavailable');
  end if;

  if exists (
    select 1
    from public.voiceup_supporter_accounts account
    where account.workspace_id = p_workspace_id
      and account.campaign_id = p_campaign_id
      and account.supporter_id = p_supporter_id
  ) then
    return jsonb_build_object('issued', false, 'code', 'supporter_already_claimed');
  end if;

  v_signing_proof_hash := encode(digest(
    p_workspace_id || ':' || p_campaign_id || ':' || p_signing_idempotency_key,
    'sha256'
  ), 'hex');
  if not exists (
    select 1 from public.voiceup_signing_creation_provenance proof
    where proof.workspace_id = p_workspace_id and proof.campaign_id = p_campaign_id
      and proof.supporter_id = p_supporter_id
      and proof.completed_signing_hash = v_signing_proof_hash
  ) then
    raise exception using errcode = '42501', message = 'voiceup:claim_creation_proof_required';
  end if;
  v_token := 'vusc_' || encode(gen_random_bytes(32), 'hex');
  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');

  select grant_row.*
    into v_grant
  from public.voiceup_supporter_account_claim_grants grant_row
  where grant_row.workspace_id = p_workspace_id
    and grant_row.campaign_id = p_campaign_id
    and grant_row.supporter_id = p_supporter_id
  for update;

  if found then
    if v_grant.consumed_at is not null then
      return jsonb_build_object('issued', false, 'code', 'supporter_already_claimed');
    end if;

    update public.voiceup_supporter_account_claim_grants
    set signing_proof_hash = v_signing_proof_hash,
        token_hash = v_token_hash,
        email_hash = v_email_hash,
        phone_hash = v_phone_hash,
        signing_completed_at = v_signing_completed_at,
        issued_at = v_now,
        expires_at = v_now + interval '24 hours',
        consumed_at = null,
        consumed_by = null,
        revoked_at = null
    where id = v_grant.id;
  else
    insert into public.voiceup_supporter_account_claim_grants (
      workspace_id,
      campaign_id,
      supporter_id,
      signing_proof_hash,
      token_hash,
      email_hash,
      phone_hash,
      signing_completed_at,
      issued_at,
      expires_at
    ) values (
      p_workspace_id,
      p_campaign_id,
      p_supporter_id,
      v_signing_proof_hash,
      v_token_hash,
      v_email_hash,
      v_phone_hash,
      v_signing_completed_at,
      v_now,
      v_now + interval '24 hours'
    );
  end if;

  return jsonb_build_object(
    'issued', true,
    'token', v_token,
    'expiresAt', v_now + interval '24 hours'
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.voiceup_claim_supporter_account(p_claim_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_auth_email text;
  v_email_confirmed_at timestamptz;
  v_auth_phone text;
  v_phone_confirmed_at timestamptz;
  v_universal_id uuid;
  v_slug text;
  v_token_hash text;
  v_grant public.voiceup_supporter_account_claim_grants%rowtype;
  v_workspace_data jsonb;
  v_signer jsonb;
  v_signer_count bigint;
  v_signer_email_hash text;
  v_account_id uuid;
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;

  select lower(btrim(coalesce(users.email, ''))), users.email_confirmed_at,
    public.voiceup_normalize_public_phone(users.phone), users.phone_confirmed_at
    into v_auth_email, v_email_confirmed_at, v_auth_phone, v_phone_confirmed_at
  from auth.users users
  where users.id = v_actor_id
    and users.deleted_at is null;

  if not found or ((v_email_confirmed_at is null or v_auth_email = '') and (v_phone_confirmed_at is null or v_auth_phone is null)) then
    raise exception using errcode = '28000', message = 'voiceup:verified_identifier_required';
  end if;

  if coalesce(p_claim_token, '') !~ '^vusc_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  v_token_hash := encode(digest(p_claim_token, 'sha256'), 'hex');
  select grant_row.*
    into v_grant
  from public.voiceup_supporter_account_claim_grants grant_row
  where grant_row.token_hash = v_token_hash;
  if not found then raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid'; end if;
  perform 1 from public.voiceup_workspaces where id = v_grant.workspace_id for update;
  select grant_row.* into v_grant from public.voiceup_supporter_account_claim_grants grant_row
  where grant_row.token_hash = v_token_hash for update;

  if not found
    or v_grant.consumed_at is not null
    or v_grant.revoked_at is not null
    or v_grant.expires_at <= v_now
    or v_grant.claim_kind <> 'fresh_signing'
    or not (coalesce(v_email_confirmed_at is not null and v_grant.email_hash = encode(digest(v_auth_email, 'sha256'), 'hex'), false)
      or coalesce(v_phone_confirmed_at is not null and v_grant.phone_hash = encode(digest(v_auth_phone, 'sha256'), 'hex'), false))
  then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = v_grant.workspace_id
  for update;

  if not found then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  select count(*), (jsonb_agg(signer) -> 0)
    into v_signer_count, v_signer
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
  where signer ->> 'campaignId' = v_grant.campaign_id
    and signer ->> 'id' = v_grant.supporter_id;

  if v_signer_count <> 1 then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  v_signer_email_hash := encode(digest(
    lower(btrim(coalesce(v_signer ->> 'email', ''))),
    'sha256'
  ), 'hex');

  if not (coalesce(v_email_confirmed_at is not null and v_signer_email_hash = v_grant.email_hash and v_grant.email_hash = encode(digest(v_auth_email, 'sha256'), 'hex'), false)
    or coalesce(v_phone_confirmed_at is not null and v_grant.phone_hash = encode(digest(v_auth_phone, 'sha256'), 'hex')
      and v_grant.phone_hash = encode(digest(public.voiceup_normalize_public_phone(coalesce(v_signer ->> 'canonicalPhone', v_signer ->> 'phone')), 'sha256'), 'hex'), false))
    or not (
      coalesce(v_signer ->> 'supportSubmittedAt', '') <> ''
      or (
        v_signer ->> 'source' = 'online'
        and v_signer ->> 'status' = 'verified'
        and coalesce(v_signer ->> 'signedAt', '') <> ''
      )
    )
  then
    raise exception using errcode = '28000', message = 'voiceup:claim_grant_invalid';
  end if;

  begin
    insert into public.voiceup_supporter_accounts (
      auth_user_id,
      workspace_id,
      campaign_id,
      supporter_id,
      claim_grant_id,
      claimed_at
    ) values (
      v_actor_id,
      v_grant.workspace_id,
      v_grant.campaign_id,
      v_grant.supporter_id,
      v_grant.id,
      v_now
    )
    returning id into v_account_id;
  exception when unique_violation then
    raise exception using errcode = '23505', message = 'voiceup:supporter_already_claimed';
  end;

  update public.voiceup_supporter_account_claim_grants
  set consumed_at = v_now,
      consumed_by = v_actor_id
  where id = v_grant.id
    and consumed_at is null
    and revoked_at is null;

  if not found then
    raise exception using errcode = '40001', message = 'voiceup:claim_grant_already_consumed';
  end if;

  select account_id into v_universal_id from public.voiceup_accounts where auth_user_id = v_actor_id and status = 'active';
  select normalized_slug into v_slug from public.voiceup_campaign_identity_registry where workspace_id = v_grant.workspace_id and campaign_id = v_grant.campaign_id;
  if v_universal_id is null or v_slug is null then
    raise exception using errcode = '42501', message = 'voiceup:identity_context_unavailable';
  end if;
  insert into public.voiceup_account_supporter_links(account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id)
  values (v_universal_id, v_grant.workspace_id, v_grant.campaign_id, v_grant.supporter_id, v_slug, v_actor_id)
  on conflict do nothing;
  if not exists (select 1 from public.voiceup_account_supporter_links where account_id = v_universal_id and workspace_id = v_grant.workspace_id and campaign_id = v_grant.campaign_id and supporter_id = v_grant.supporter_id) then
    raise exception using errcode = '23505', message = 'voiceup:identity_context_conflict';
  end if;
  return jsonb_build_object(
    'claimed', true,
    'accountId', v_account_id,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'supporterId', v_grant.supporter_id,
    'claimedAt', v_now
  );
end;
$function$;
CREATE OR REPLACE FUNCTION public.voiceup_p0_screen_mutation_legacy(p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_action text, p_phone text, p_verification_token text, p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean, p_location_reference jsonb, p_has_requested_location_reference boolean, p_requested_location_reference jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_phone text;
  v_now timestamptz := clock_timestamp();
  v_challenge record;
  v_method text;
  v_email text;
  v_bound_supporter_id text;
  v_existing_signer jsonb;
  v_workspace_data jsonb;
  v_updated_signers jsonb;
  v_updated_audit_logs jsonb;
  v_result jsonb;
  v_result_supporter_id text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception using errcode = '42501', message = 'voiceup:service_role_required';
  end if;

  v_phone := public.voiceup_normalize_public_phone(p_phone);
  if v_phone is null or length(coalesce(p_verification_token, '')) < 24 then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  select challenge.*
    into v_challenge
  from public.voiceup_otp_challenges challenge
  where challenge.workspace_id = p_workspace_id
    and challenge.purpose = 'public-signing'
    and challenge.verified_at is not null
    and challenge.expires_at > v_now
    and challenge.phone_hash = encode(digest(p_workspace_id || ':' || v_phone, 'sha256'), 'hex')
    and challenge.metadata ->> 'verificationTokenHash' =
      encode(digest(p_verification_token, 'sha256'), 'hex')
    and challenge.metadata ->> 'slug' = p_campaign_slug
    and coalesce(challenge.metadata ->> 'campaignId', p_campaign_id) = p_campaign_id
  order by challenge.verified_at desc
  limit 1
  for update;

  if not found then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  v_method := coalesce(v_challenge.metadata ->> 'verificationMethod', 'phone_otp');
  if v_method <> 'screen_otp' then
    return public.mutate_voiceup_public_participation_with_location(
      p_workspace_id, p_campaign_id, p_campaign_slug, p_action, p_phone,
      p_verification_token, p_idempotency_key, p_payload, p_server_metadata,
      p_has_location_reference, p_location_reference,
      p_has_requested_location_reference, p_requested_location_reference
    );
  end if;

  if coalesce(v_challenge.metadata ->> 'phoneOwnershipVerified', '') <> 'false' then
    raise exception using errcode = '28000', message = 'voiceup:otp_verification_required';
  end if;

  if p_action = 'submit_support' then
    v_email := btrim(coalesce(p_payload #>> '{profile,email}', ''));
    if v_email <> '' and (length(v_email) > 254
      or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
    then
      raise exception using errcode = '22023', message = 'voiceup:invalid_email';
    end if;
  end if;

  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = p_workspace_id
  for update;
  if not found then
    raise exception using errcode = '22023', message = 'voiceup:campaign_unavailable';
  end if;

  select signer
    into v_existing_signer
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer
  where signer ->> 'campaignId' = p_campaign_id
    and public.voiceup_signer_phone_key(signer) = v_phone
  order by coalesce(signer ->> 'supportSubmittedAt', signer ->> 'signedAt', signer ->> 'createdAt', '') desc
  limit 1;

  v_bound_supporter_id := nullif(v_challenge.metadata ->> 'supporterId', '');
  if v_bound_supporter_id is null then
    if p_action <> 'submit_support' then
      raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
    end if;
    if v_existing_signer is not null then
      raise exception using errcode = '23505', message = 'voiceup:screen_verification_existing_supporter';
    end if;
  else
    if v_existing_signer is null or v_existing_signer ->> 'id' <> v_bound_supporter_id then
      raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
    end if;
    if p_action = 'submit_support'
      and coalesce(v_challenge.metadata ->> 'submitIdempotencyKey', '') <> p_idempotency_key
    then
      raise exception using errcode = '23505', message = 'voiceup:screen_verification_existing_supporter';
    end if;
  end if;

  v_result := public.mutate_voiceup_public_participation_with_location(
    p_workspace_id, p_campaign_id, p_campaign_slug, p_action, p_phone,
    p_verification_token, p_idempotency_key, p_payload,
    coalesce(p_server_metadata, '{}'::jsonb) || jsonb_build_object(
      'verificationMethod', 'screen_otp',
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false
    ),
    p_has_location_reference, p_location_reference,
    p_has_requested_location_reference, p_requested_location_reference
  );

  if coalesce((v_result ->> 'ok')::boolean, false) is not true then
    return v_result;
  end if;
  v_result_supporter_id := nullif(v_result #>> '{signer,id}', '');
  if v_result_supporter_id is null
    or (v_bound_supporter_id is not null and v_result_supporter_id <> v_bound_supporter_id)
  then
    raise exception using errcode = '28000', message = 'voiceup:screen_verification_submit_required';
  end if;

  if v_bound_supporter_id is null then
    update public.voiceup_otp_challenges
    set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
      'supporterId', v_result_supporter_id,
      'submitIdempotencyKey', p_idempotency_key,
      'supporterBoundAt', v_now
    )
    where id = v_challenge.id
      and coalesce(metadata ->> 'supporterId', '') = '';
    if not found then
      raise exception using errcode = '40001', message = 'voiceup:screen_verification_already_consumed';
    end if;
  end if;

  -- Refresh after the delegated atomic mutation so no newly written signer,
  -- location, consent, idempotency, or audit data can be overwritten.
  select workspace.data
    into v_workspace_data
  from public.voiceup_workspaces workspace
  where workspace.id = p_workspace_id
  for update;

  select coalesce(jsonb_agg(
    case when signer ->> 'id' = v_result_supporter_id then
      signer || jsonb_build_object(
        'otpVerified', false,
        'verificationMethod', 'screen_otp',
        'phoneOwnershipVerified', false,
        'emailOwnershipVerified', false
      )
    else signer end
  ), '[]'::jsonb)
    into v_updated_signers
  from jsonb_array_elements(coalesce(v_workspace_data -> 'signers', '[]'::jsonb)) signer;

  select coalesce(jsonb_agg(
    case when audit ->> 'idempotencyKey' = p_idempotency_key then
      jsonb_set(
        audit,
        '{metadata}',
        coalesce(audit -> 'metadata', '{}'::jsonb) || jsonb_build_object(
          'verificationMethod', 'screen_otp',
          'phoneOwnershipVerified', false,
          'emailOwnershipVerified', false
        ),
        true
      )
    else audit end
  ), '[]'::jsonb)
    into v_updated_audit_logs
  from jsonb_array_elements(coalesce(v_workspace_data -> 'auditLogs', '[]'::jsonb)) audit;

  update public.voiceup_workspaces
  set data = v_workspace_data || jsonb_build_object(
        'signers', v_updated_signers,
        'auditLogs', v_updated_audit_logs
      ),
      updated_at = v_now
  where id = p_workspace_id;

  v_result := v_result || jsonb_build_object(
    'signer', coalesce(v_result -> 'signer', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false,
      'verificationMethod', 'screen_otp',
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false
    ),
    'profile', coalesce(v_result -> 'profile', '{}'::jsonb) || jsonb_build_object(
      'otpVerified', false,
      'verificationMethod', 'screen_otp',
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false
    )
  );
  return v_result;
end;
$function$;
CREATE OR REPLACE FUNCTION public.mutate_voiceup_public_participation_direct(p_workspace_id text, p_campaign_id text, p_campaign_slug text, p_phone text, p_idempotency_key text, p_payload jsonb, p_server_metadata jsonb, p_has_location_reference boolean, p_location_reference jsonb, p_has_requested_location_reference boolean, p_requested_location_reference jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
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
CREATE OR REPLACE FUNCTION public.voiceup_resolve_authenticated_supporter_routing(p_workspace_id text, p_campaign_id text, p_routing_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
declare
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_precheck public.voiceup_supporter_routing_prechecks%rowtype;
  v_account public.voiceup_supporter_accounts%rowtype;
  v_outcome text := 'eligible_to_sign';
begin
  if v_actor_id is null then
    raise exception using errcode = '28000', message = 'voiceup:authentication_required';
  end if;
  if not exists (
    select 1 from auth.users users
    where users.id = v_actor_id and users.deleted_at is null
      and ((nullif(btrim(coalesce(users.email, '')), '') is not null and users.email_confirmed_at is not null)
        or (nullif(btrim(coalesce(users.phone, '')), '') is not null and users.phone_confirmed_at is not null))
  ) then
    raise exception using errcode = '28000', message = 'voiceup:verified_email_required';
  end if;
  if coalesce(p_routing_token, '') !~ '^vusr_[0-9a-f]{64}$' then
    raise exception using errcode = '28000', message = 'voiceup:routing_token_invalid';
  end if;

  select item.* into v_precheck
  from public.voiceup_supporter_routing_prechecks item
  where item.token_hash = encode(digest(p_routing_token, 'sha256'), 'hex')
    and item.workspace_id = p_workspace_id and item.campaign_id = p_campaign_id
  for update;
  if not found or v_precheck.expires_at <= v_now
    or (v_precheck.resolved_by is not null and v_precheck.resolved_by <> v_actor_id)
  then
    raise exception using errcode = '28000', message = 'voiceup:routing_token_invalid';
  end if;

  update public.voiceup_supporter_routing_prechecks
    set resolved_at = v_now, resolved_by = v_actor_id where id = v_precheck.id;

  select account.* into v_account
  from public.voiceup_supporter_accounts account
  where account.workspace_id = p_workspace_id
    and account.campaign_id = p_campaign_id
    and account.supporter_id = v_precheck.matched_supporter_id
    and account.auth_user_id = v_actor_id;
  if found then v_outcome := 'existing_participation'; end if;

  insert into public.voiceup_supporter_routing_audit
    (workspace_id, campaign_id, precheck_id, actor_id, event_type, outcome)
  values (p_workspace_id, p_campaign_id, v_precheck.id, v_actor_id, 'authenticated_resolution', v_outcome);
  if v_outcome = 'existing_participation' then
    return jsonb_build_object('ok', true, 'route', v_outcome, 'accountId', v_account.id);
  end if;
  return jsonb_build_object('ok', true, 'route', v_outcome);
end;
$function$;

COMMIT;
