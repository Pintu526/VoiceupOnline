-- FC07.2: Authoritative duplicate identity protection for Field Collection paper approvals.
-- Reuses existing canonical phone normalization, CP1 identity contracts, and
-- idempotent approval ledger without merging accounts or transferring ownership.
BEGIN;

-- Sanitize untrusted paper supporter fields before any persistence path,
-- stripping ownership claims and forcing unverified contact flags.
CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_supporter_fields(p_fields jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT (
    CASE
      WHEN jsonb_typeof(p_fields) = 'object' THEN p_fields
      ELSE '{}'::jsonb
    END
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified'
  ) || jsonb_build_object(
    'otpVerified', false,
    'phoneOwnershipVerified', false,
    'emailOwnershipVerified', false
  );
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_supporter_fields(jsonb)
  FROM public, anon, authenticated;

-- Sanitize review payloads (top-level and nested parsedSigner/supporter objects)
-- before the initial review-item INSERT and every subsequent persistence path.
CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_review_payload(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_payload jsonb := CASE
    WHEN jsonb_typeof(p_payload) = 'object' THEN p_payload
    ELSE '{}'::jsonb
  END;
BEGIN
  v_payload := v_payload
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified';

  IF v_payload ? 'parsedSigner' AND jsonb_typeof(v_payload -> 'parsedSigner') = 'object' THEN
    v_payload := jsonb_set(
      v_payload,
      '{parsedSigner}',
      public.voiceup_sanitize_paper_supporter_fields(v_payload -> 'parsedSigner'),
      true
    );
  END IF;

  IF v_payload ? 'supporter' AND jsonb_typeof(v_payload -> 'supporter') = 'object' THEN
    v_payload := jsonb_set(
      v_payload,
      '{supporter}',
      public.voiceup_sanitize_paper_supporter_fields(v_payload -> 'supporter'),
      true
    );
  END IF;

  RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_review_payload(jsonb)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approve_voiceup_scan_review_item(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text,
  p_expected_version integer,
  p_upload_fingerprint text,
  p_source_reference text,
  p_source_row_fingerprint text,
  p_approval_key text,
  p_review_payload jsonb,
  p_supporter_fields jsonb,
  p_consent jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  workspace_state jsonb;
  workspace_review_payload jsonb;
  review public.voiceup_scan_review_items%rowtype;
  existing_ledger public.voiceup_scan_approval_ledger%rowtype;
  duplicate_supporter public.voiceup_scan_supporters%rowtype;
  v_supporter_id text;
  v_supporter_payload jsonb;
  v_sanitized_fields jsonb;
  v_sanitized_review_payload jsonb;
  audit_id uuid;
  expected_source_row_fingerprint text;
  expected_approval_key text;
  v_normalized_name text;
  v_normalized_email text;
  v_normalized_phone text;
  v_hint_account_values text[];
  v_hint_distinct_count integer := 0;
  v_hint_account_text text;
  v_hint_account_id uuid;
  v_phone_owner_account_id uuid;
  v_email_owner_account_id uuid;
  v_trusted_account_id uuid;
  v_has_conflicting_identity boolean := false;
  v_supporter_identity_key text;
  v_duplicate_supporter_id text;
  v_result_code text;
  v_safe_message text;
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    return jsonb_build_object(
      'code', 'unauthorized', 'blocking', true,
      'message', 'You are not authorized to approve this Field Collection review item.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Sanitize client payloads before initial review-item persistence and every write path.
  v_sanitized_fields := public.voiceup_sanitize_paper_supporter_fields(p_supporter_fields);
  v_sanitized_review_payload := public.voiceup_sanitize_paper_review_payload(p_review_payload);

  select data into workspace_state
  from public.voiceup_workspaces
  where id = p_workspace_id
  for update;

  if workspace_state is null then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The Field Collection workspace could not be found.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select scan
  into workspace_review_payload
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'scanItems') = 'array'
      then workspace_state -> 'scanItems' else '[]'::jsonb end
  ) scan
  where scan ->> 'id' = p_review_item_id
    and scan ->> 'campaignId' = p_campaign_id
  limit 1;

  expected_source_row_fingerprint := public.voiceup_identity_key(
    'voiceup-source-row-v1',
    array[p_workspace_id, p_campaign_id, p_upload_fingerprint, p_source_reference]
  );
  expected_approval_key := public.voiceup_identity_key(
    'voiceup-approval-v1',
    array[p_workspace_id, p_campaign_id, p_review_item_id, expected_source_row_fingerprint]
  );

  if p_source_row_fingerprint <> expected_source_row_fingerprint
    or p_approval_key <> expected_approval_key then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'The approval identity is invalid. Refresh the review item and try again.',
      'reviewItemId', p_review_item_id
    );
  end if;

  select * into existing_ledger
  from public.voiceup_scan_approval_ledger ledger
  where ledger.approval_key = p_approval_key;

  if found then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, existing_ledger.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'approval_already_completed',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_retried',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Repeated Field Collection approval returned the existing supporter.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'supporterId', existing_ledger.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'approval_already_completed'
        )
      )
    );
    update public.voiceup_workspaces set data = data, updated_at = now() where id = p_workspace_id;
    return jsonb_build_object(
      'code', 'approval_already_completed', 'blocking', false,
      'message', 'This review item was already approved. The existing supporter was returned.',
      'reviewItemId', p_review_item_id,
      'supporterId', existing_ledger.supporter_id
    );
  end if;

  if workspace_review_payload is not null
    and coalesce(workspace_review_payload ->> 'status', 'Needs review') <> 'Needs review' then
    return jsonb_build_object(
      'code', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'already_approved' else 'validation_failed' end,
      'blocking', workspace_review_payload ->> 'status' <> 'Approved',
      'message', case when workspace_review_payload ->> 'status' = 'Approved'
        then 'This review item is already approved.'
        else 'Only review items that still need review can be approved.' end,
      'reviewItemId', p_review_item_id,
      'supporterId', workspace_review_payload ->> 'supporterId'
    );
  end if;

  select * into duplicate_supporter
  from public.voiceup_scan_supporters supporter
  where supporter.workspace_id = p_workspace_id
    and supporter.campaign_id = p_campaign_id
    and supporter.source_row_fingerprint = p_source_row_fingerprint
  limit 1;

  if found and duplicate_supporter.review_item_id <> p_review_item_id then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, duplicate_supporter.supporter_id,
      p_approval_key, p_source_row_fingerprint, 'same_source_row_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A duplicate source row was blocked during Field Collection approval.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'matchedSupporterId', duplicate_supporter.supporter_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'same_source_row_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'same_source_row_blocked', 'blocking', true,
      'message', 'This source row has already produced a supporter in this campaign.',
      'reviewItemId', p_review_item_id,
      'matchedSupporterId', duplicate_supporter.supporter_id
    );
  end if;

  insert into public.voiceup_scan_review_items (
    review_item_id, workspace_id, campaign_id, upload_fingerprint,
    source_row_fingerprint, status, raw_fields, consent, review_payload, version
  ) values (
    p_review_item_id, p_workspace_id, p_campaign_id, p_upload_fingerprint,
    p_source_row_fingerprint, 'needs_review', v_sanitized_fields,
    coalesce(p_consent, '{}'::jsonb), v_sanitized_review_payload,
    greatest(coalesce(p_expected_version, 1), 1)
  ) on conflict (review_item_id) do nothing;

  select * into review
  from public.voiceup_scan_review_items item
  where item.review_item_id = p_review_item_id
  for update;

  if not found or review.workspace_id <> p_workspace_id or review.campaign_id <> p_campaign_id then
    return jsonb_build_object(
      'code', 'review_item_not_found', 'blocking', true,
      'message', 'The review item could not be found in this campaign.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status = 'approved' and review.supporter_id is not null then
    return jsonb_build_object(
      'code', 'already_approved', 'blocking', false,
      'message', 'This review item is already approved.',
      'reviewItemId', p_review_item_id,
      'supporterId', review.supporter_id
    );
  end if;

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
    source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
    p_source_row_fingerprint, 'approval_requested',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approval_requested',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Field Collection approval requested.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_requested'
      )
    )
  );

  if review.version <> coalesce(p_expected_version, 1) then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, 'stale_review_version',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.approval_conflict',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'A stale Field Collection approval was rejected.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'stale_review_version'
        )
      )
    );
    return jsonb_build_object(
      'code', 'stale_review_version', 'blocking', true,
      'message', 'This review item changed in another session. Refresh before approving.',
      'reviewItemId', p_review_item_id
    );
  end if;

  if review.status <> 'needs_review' then
    return jsonb_build_object(
      'code', 'validation_failed', 'blocking', true,
      'message', 'Only review items that still need review can be approved.',
      'reviewItemId', p_review_item_id
    );
  end if;

  v_normalized_name := public.voiceup_normalize_person_name(v_sanitized_fields ->> 'name');
  v_normalized_email := public.voiceup_normalize_universal_identifier('email', v_sanitized_fields ->> 'email');
  v_normalized_phone := public.voiceup_normalize_public_phone(v_sanitized_fields ->> 'phone');

  if v_normalized_name is null or v_normalized_name = '' then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter the supporter name before approval.';
  elsif v_normalized_phone is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter a valid supporter phone number before approval.';
  elsif coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper digitization consent is required before approval.';
  end if;

  if v_result_code is not null then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, approval_key,
      source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, p_approval_key,
      p_source_row_fingerprint, v_result_code,
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', case when v_result_code = 'consent_missing' then 'scan.consent_missing' else 'scan.validation_failed' end,
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', v_safe_message,
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', v_result_code
        )
      )
    );
    return jsonb_build_object(
      'code', v_result_code, 'blocking', true, 'message', v_safe_message,
      'reviewItemId', p_review_item_id
    );
  end if;

  -- Inspect client-supplied account references from p_supporter_fields and p_review_payload
  -- strictly as untrusted duplicate/conflict hints. They NEVER establish verified identity
  -- or proof of ownership.
  v_hint_account_values := array[
    lower(nullif(btrim(p_supporter_fields ->> 'accountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_supporter_fields ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'accountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'verifiedAccountId'), '')),
    lower(nullif(btrim(p_review_payload ->> 'dependentAccountId'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{parsedSigner,dependentAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,accountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,verifiedAccountId}'), '')),
    lower(nullif(btrim(p_review_payload #>> '{supporter,dependentAccountId}'), ''))
  ];

  select count(distinct val)
  into v_hint_distinct_count
  from unnest(v_hint_account_values) val
  where val is not null;

  if v_hint_distinct_count > 1 then
    v_has_conflicting_identity := true;
  elsif v_hint_distinct_count = 1 then
    select val into v_hint_account_text
    from unnest(v_hint_account_values) val
    where val is not null
    limit 1;
    if v_hint_account_text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_hint_account_id := v_hint_account_text::uuid;
    end if;
  end if;

  -- Resolve verified account identity ONLY from trusted CP1 server-side evidence:
  -- active voiceup_accounts owning active, verified identifiers in voiceup_account_identifiers.
  if left(v_normalized_phone, 1) = '+' then
    select account.account_id
    into v_phone_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'phone'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
    limit 1;
  end if;

  if v_normalized_email is not null then
    select account.account_id
    into v_email_owner_account_id
    from public.voiceup_account_identifiers ident
    join public.voiceup_accounts account on account.account_id = ident.account_id
    where ident.identifier_kind = 'email'
      and ident.active = true
      and ident.verified_at is not null
      and account.status = 'active'
      and ident.normalized_value = v_normalized_email
    limit 1;
  end if;

  if v_phone_owner_account_id is not null
    and v_email_owner_account_id is not null
    and v_phone_owner_account_id <> v_email_owner_account_id then
    v_has_conflicting_identity := true;
  end if;

  v_trusted_account_id := coalesce(v_phone_owner_account_id, v_email_owner_account_id);
  if v_hint_account_id is not null
    and v_trusted_account_id is not null
    and v_hint_account_id <> v_trusted_account_id then
    v_has_conflicting_identity := true;
  end if;

  if v_has_conflicting_identity then
    insert into public.voiceup_field_collection_audit (
      actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
      approval_key, source_row_fingerprint, result_code, audit_payload
    ) values (
      actor_id, p_workspace_id, p_campaign_id, p_review_item_id, null,
      p_approval_key, p_source_row_fingerprint, 'conflicting_identity_blocked',
      jsonb_build_object(
        'id', gen_random_uuid()::text,
        'action', 'scan.duplicate_blocked',
        'actor', actor_id::text,
        'campaignId', p_campaign_id,
        'description', 'Conflicting verified identities were blocked during Field Collection approval.',
        'createdAt', now(),
        'metadata', jsonb_build_object(
          'workspaceId', p_workspace_id,
          'reviewItemId', p_review_item_id,
          'approvalKey', p_approval_key,
          'sourceRowFingerprint', p_source_row_fingerprint,
          'resultCode', 'conflicting_identity_blocked'
        )
      )
    );
    return jsonb_build_object(
      'code', 'conflicting_identity_blocked', 'blocking', true,
      'message', 'Conflicting verified identities cannot be merged or approved for this supporter.',
      'reviewItemId', p_review_item_id
    );
  end if;

  -- 1. Untrusted account hint duplicate check within the same campaign
  -- (only when neither canonical phone nor verified email already identifies the match).
  if v_hint_account_id is not null and v_phone_owner_account_id is null and v_email_owner_account_id is null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and link.account_id = v_hint_account_id
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.account_id = v_hint_account_id
          and account.status = 'active'
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and dp.account_id = v_hint_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and (
            lower(nullif(btrim(signer ->> 'accountId'), '')) = v_hint_account_id::text
            or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_hint_account_id::text
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_account_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_account_duplicate_blocked', 'blocking', true,
        'message', 'A supporter for this verified account already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
    v_duplicate_supporter_id := null;
  end if;

  -- 2. Canonical mobile duplicate detection within the same campaign.
  if v_normalized_phone is not null then
    select * into duplicate_supporter
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = p_workspace_id
      and supporter.campaign_id = p_campaign_id
      and public.voiceup_normalize_public_phone(coalesce(nullif(btrim(supporter.raw_fields ->> 'phone'), ''), supporter.normalized_phone)) = v_normalized_phone
    limit 1;

    if found then
      v_duplicate_supporter_id := duplicate_supporter.supporter_id;
    else
      select coalesce(
        (
          select signer ->> 'id'
          from jsonb_array_elements(
            case when jsonb_typeof(workspace_state -> 'signers') = 'array'
              then workspace_state -> 'signers' else '[]'::jsonb end
          ) signer
          where signer ->> 'campaignId' = p_campaign_id
            and public.voiceup_signer_phone_key(signer) = v_normalized_phone
          limit 1
        ),
        (
          select link.supporter_id
          from public.voiceup_account_supporter_links link
          join public.voiceup_accounts account on account.account_id = link.account_id
          join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
          where link.workspace_id = p_workspace_id
            and link.campaign_id = p_campaign_id
            and account.status = 'active'
            and ident.identifier_kind = 'phone'
            and ident.active = true
            and ident.verified_at is not null
            and left(v_normalized_phone, 1) = '+'
            and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
          limit 1
        ),
        (
          select sa.supporter_id
          from public.voiceup_supporter_accounts sa
          join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
          join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
          where sa.workspace_id = p_workspace_id
            and sa.campaign_id = p_campaign_id
            and account.status = 'active'
            and ident.identifier_kind = 'phone'
            and ident.active = true
            and ident.verified_at is not null
            and left(v_normalized_phone, 1) = '+'
            and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone
          limit 1
        )
      ) into v_duplicate_supporter_id;
    end if;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'exact_phone_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified phone duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'exact_phone_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'exact_phone_duplicate_blocked', 'blocking', true,
        'message', 'A supporter with this verified phone already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  -- 3. Verified email duplicate detection within the same campaign.
  -- Only authoritatively verified emails (CP1 verified identifiers or ownership-verified
  -- signers) qualify; unverified OCR-extracted emails are never treated as verified.
  if v_normalized_email is not null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        join public.voiceup_accounts account on account.account_id = link.account_id
        join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and account.status = 'active'
          and ident.identifier_kind = 'email'
          and ident.active = true
          and ident.verified_at is not null
          and ident.normalized_value = v_normalized_email
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.status = 'active'
          and ident.identifier_kind = 'email'
          and ident.active = true
          and ident.verified_at is not null
          and ident.normalized_value = v_normalized_email
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_normalized_email
          and (
            coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
            or exists (
              select 1
              from public.voiceup_accounts account
              join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
              where account.status = 'active'
                and ident.identifier_kind = 'email'
                and ident.active = true
                and ident.verified_at is not null
                and ident.normalized_value = v_normalized_email
                and (
                  account.account_id::text = lower(nullif(btrim(signer ->> 'accountId'), ''))
                  or account.account_id::text = lower(nullif(btrim(signer ->> 'dependentAccountId'), ''))
                )
            )
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_email_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified email duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_email_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_email_duplicate_blocked', 'blocking', true,
        'message', 'A supporter with this verified email already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  -- 4. Implicit CP1 account participation via verified phone owner within the same campaign
  -- (for example when the account's existing campaign supporter used another identifier).
  if v_phone_owner_account_id is not null then
    select coalesce(
      (
        select link.supporter_id
        from public.voiceup_account_supporter_links link
        where link.workspace_id = p_workspace_id
          and link.campaign_id = p_campaign_id
          and link.account_id = v_phone_owner_account_id
        limit 1
      ),
      (
        select sa.supporter_id
        from public.voiceup_supporter_accounts sa
        join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
        where sa.workspace_id = p_workspace_id
          and sa.campaign_id = p_campaign_id
          and account.account_id = v_phone_owner_account_id
          and account.status = 'active'
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and dp.account_id = v_phone_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select dp.canonical_supporter_id
        from public.voiceup_dependent_participations dp
        where dp.workspace_id = p_workspace_id
          and dp.campaign_id = p_campaign_id
          and v_email_owner_account_id is not null
          and dp.account_id = v_email_owner_account_id
          and dp.canonical_supporter_id is not null
        limit 1
      ),
      (
        select signer ->> 'id'
        from jsonb_array_elements(
          case when jsonb_typeof(workspace_state -> 'signers') = 'array'
            then workspace_state -> 'signers' else '[]'::jsonb end
        ) signer
        where signer ->> 'campaignId' = p_campaign_id
          and (
            lower(nullif(btrim(signer ->> 'accountId'), '')) = v_phone_owner_account_id::text
            or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_phone_owner_account_id::text
          )
        limit 1
      )
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', 'scan.duplicate_blocked',
          'actor', actor_id::text,
          'campaignId', p_campaign_id,
          'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', now(),
          'metadata', jsonb_build_object(
            'workspaceId', p_workspace_id,
            'reviewItemId', p_review_item_id,
            'matchedSupporterId', v_duplicate_supporter_id,
            'approvalKey', p_approval_key,
            'sourceRowFingerprint', p_source_row_fingerprint,
            'resultCode', 'verified_account_duplicate_blocked'
          )
        )
      );
      return jsonb_build_object(
        'code', 'verified_account_duplicate_blocked', 'blocking', true,
        'message', 'A supporter for this verified account already exists in this campaign.',
        'reviewItemId', p_review_item_id,
        'matchedSupporterId', v_duplicate_supporter_id
      );
    end if;
  end if;

  v_supporter_identity_key := case
    when v_normalized_phone is not null then public.voiceup_identity_key(
      'voiceup-supporter-phone-v1', array[p_workspace_id, p_campaign_id, v_normalized_phone]
    )
    when v_normalized_email is not null then public.voiceup_identity_key(
      'voiceup-supporter-email-v1', array[p_workspace_id, p_campaign_id, v_normalized_email]
    )
    else public.voiceup_identity_key(
      'voiceup-supporter-source-name-v1',
      array[p_workspace_id, p_campaign_id, v_normalized_name, p_source_row_fingerprint]
    )
  end;

  v_supporter_id := gen_random_uuid()::text;
  v_supporter_payload := v_sanitized_fields
    || jsonb_build_object(
      'id', v_supporter_id,
      'campaignId', p_campaign_id,
      'source', 'scan',
      'status', 'pending',
      'signedAt', now(),
      'sourceScanItemId', p_review_item_id,
      'sourceRowFingerprint', p_source_row_fingerprint,
      'approvalKey', p_approval_key,
      'canonicalPhone', v_normalized_phone,
      'otpVerified', false,
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false,
      'paperConsentRecorded', true
    );

  insert into public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint,
    supporter_identity_key, normalized_name, normalized_email, normalized_phone,
    raw_fields, supporter_payload
  ) values (
    v_supporter_id, p_workspace_id, p_campaign_id, p_review_item_id, p_source_row_fingerprint,
    v_supporter_identity_key, v_normalized_name, v_normalized_email, v_normalized_phone,
    v_sanitized_fields, v_supporter_payload
  );

  update public.voiceup_scan_review_items
  set status = 'approved',
      raw_fields = v_sanitized_fields,
      normalized_name = v_normalized_name,
      normalized_email = v_normalized_email,
      normalized_phone = v_normalized_phone,
      consent = coalesce(p_consent, '{}'::jsonb),
      review_payload = v_sanitized_review_payload,
      supporter_id = v_supporter_id,
      approval_key = p_approval_key,
      version = version + 1,
      updated_at = now()
  where review_item_id = p_review_item_id;

  insert into public.voiceup_scan_approval_ledger (
    approval_key, review_item_id, workspace_id, campaign_id, source_row_fingerprint,
    supporter_id, actor_user_id, duplicate_decision, result_status
  ) values (
    p_approval_key, p_review_item_id, p_workspace_id, p_campaign_id, p_source_row_fingerprint,
    v_supporter_id, actor_id, 'no_duplicate', 'approval_completed'
  );

  audit_id := gen_random_uuid();
  insert into public.voiceup_field_collection_audit (
    id, actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) values (
    audit_id, actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_supporter_id,
    p_approval_key, p_source_row_fingerprint, 'approval_completed',
    jsonb_build_object(
      'id', audit_id::text,
      'action', 'scan.approved',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Approved a Field Collection review item.',
      'createdAt', now(),
      'metadata', jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'supporterId', v_supporter_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_completed'
      )
    )
  );

  update public.voiceup_workspaces
  set data = data, updated_at = now()
  where id = p_workspace_id;

  return jsonb_build_object(
    'code', 'approval_completed', 'blocking', false,
    'message', 'The review item was approved and exactly one supporter was created.',
    'reviewItemId', p_review_item_id,
    'supporterId', v_supporter_id
  );
end;
$$;

-- Defense in depth on voiceup_scan_supporters: guard ALL INSERT and UPDATE operations
-- (including normalized_email, normalized_phone, raw_fields, supporter_payload, workspace_id, campaign_id)
-- so direct writes cannot inject ownership/verification claims or diverge raw/normalized/projected fields.
CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_data jsonb;
  v_phone text := public.voiceup_signer_phone_key(NEW.raw_fields || jsonb_build_object(
    'canonicalPhone', NEW.normalized_phone));
  v_old_phone text;
  v_raw_email text := public.voiceup_normalize_universal_identifier('email', NEW.raw_fields ->> 'email');
  v_col_email text := public.voiceup_normalize_universal_identifier('email', NEW.normalized_email);
  v_payload_email text := public.voiceup_normalize_universal_identifier('email', NEW.supporter_payload ->> 'email');
  v_email text := coalesce(v_payload_email, v_raw_email, v_col_email);
  v_old_email text;
  v_phone_owner_account_id uuid;
  v_email_owner_account_id uuid;
BEGIN
  SELECT data INTO v_data FROM public.voiceup_workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  IF TG_OP = 'INSERT'
    OR NEW.supporter_payload IS DISTINCT FROM OLD.supporter_payload
    OR NEW.raw_fields IS DISTINCT FROM OLD.raw_fields
    OR NEW.normalized_phone IS DISTINCT FROM OLD.normalized_phone
    OR NEW.normalized_email IS DISTINCT FROM OLD.normalized_email
    OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id
    OR NEW.campaign_id IS DISTINCT FROM OLD.campaign_id
    OR NEW.supporter_id IS DISTINCT FROM OLD.supporter_id
  THEN
    IF NEW.supporter_payload ->> 'campaignId' IS DISTINCT FROM NEW.campaign_id
      OR NEW.supporter_payload ->> 'id' IS DISTINCT FROM NEW.supporter_id
      OR public.voiceup_signer_phone_key(NEW.supporter_payload) IS DISTINCT FROM v_phone
      OR (
        nullif(btrim(coalesce(NEW.normalized_phone, '')), '') IS NOT NULL
        AND public.voiceup_normalize_public_phone(NEW.normalized_phone) IS DISTINCT FROM v_phone
      )
      OR v_payload_email IS DISTINCT FROM coalesce(v_raw_email, v_col_email)
      OR v_col_email IS DISTINCT FROM v_payload_email
    THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_paper_signer_projection';
    END IF;

    IF coalesce(NEW.supporter_payload ->> 'otpVerified', 'false') = 'true'
      OR coalesce(NEW.supporter_payload ->> 'phoneOwnershipVerified', 'false') = 'true'
      OR coalesce(NEW.supporter_payload ->> 'emailOwnershipVerified', 'false') = 'true'
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'accountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'verifiedAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'dependentAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.supporter_payload ->> 'authUserId', '')), '') IS NOT NULL
      OR coalesce(NEW.raw_fields ->> 'otpVerified', 'false') = 'true'
      OR coalesce(NEW.raw_fields ->> 'phoneOwnershipVerified', 'false') = 'true'
      OR coalesce(NEW.raw_fields ->> 'emailOwnershipVerified', 'false') = 'true'
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'accountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'verifiedAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'dependentAccountId', '')), '') IS NOT NULL
      OR nullif(btrim(coalesce(NEW.raw_fields ->> 'authUserId', '')), '') IS NOT NULL
    THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:unverified_paper_identity_claim';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    v_old_phone := public.voiceup_signer_phone_key(OLD.raw_fields || jsonb_build_object(
      'canonicalPhone', OLD.normalized_phone));
    v_old_email := public.voiceup_normalize_universal_identifier(
      'email',
      coalesce(
        nullif(btrim(OLD.supporter_payload ->> 'email'), ''),
        nullif(btrim(OLD.raw_fields ->> 'email'), ''),
        OLD.normalized_email
      )
    );
    IF NEW.workspace_id = OLD.workspace_id
      AND NEW.campaign_id = OLD.campaign_id
      AND NEW.supporter_id = OLD.supporter_id
      AND v_phone IS NOT DISTINCT FROM v_old_phone
      AND v_email IS NOT DISTINCT FROM v_old_email
    THEN
      RETURN NEW;
    END IF;
  END IF;

  IF v_phone IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:invalid_phone';
  END IF;

  IF left(v_phone, 1) = '+' THEN
    SELECT account.account_id INTO v_phone_owner_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts account ON account.account_id = ident.account_id
    WHERE ident.identifier_kind = 'phone'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND account.status = 'active'
      AND public.voiceup_normalize_public_phone(ident.normalized_value) = v_phone
    LIMIT 1;
  END IF;

  IF v_email IS NOT NULL THEN
    SELECT account.account_id INTO v_email_owner_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts account ON account.account_id = ident.account_id
    WHERE ident.identifier_kind = 'email'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND account.status = 'active'
      AND ident.normalized_value = v_email
    LIMIT 1;
  END IF;

  IF v_phone_owner_account_id IS NOT NULL
    AND v_email_owner_account_id IS NOT NULL
    AND v_phone_owner_account_id <> v_email_owner_account_id THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:conflicting_identity';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.voiceup_scan_supporters existing
    WHERE existing.workspace_id = NEW.workspace_id AND existing.campaign_id = NEW.campaign_id
      AND existing.supporter_id <> NEW.supporter_id
      AND public.voiceup_signer_phone_key(existing.raw_fields || jsonb_build_object(
        'canonicalPhone', existing.normalized_phone)) = v_phone
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_data -> 'signers') = 'array'
      THEN v_data -> 'signers' ELSE '[]'::jsonb END) signer
    WHERE signer ->> 'campaignId' = NEW.campaign_id
      AND signer ->> 'id' IS DISTINCT FROM NEW.supporter_id
      AND public.voiceup_signer_phone_key(signer) = v_phone
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_phone_duplicate';
  END IF;

  IF v_phone_owner_account_id IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.voiceup_account_supporter_links link
      WHERE link.workspace_id = NEW.workspace_id
        AND link.campaign_id = NEW.campaign_id
        AND link.account_id = v_phone_owner_account_id
        AND link.supporter_id IS DISTINCT FROM NEW.supporter_id
    ) OR EXISTS (
      SELECT 1 FROM public.voiceup_supporter_accounts sa
      JOIN public.voiceup_accounts account ON account.auth_user_id = sa.auth_user_id
      WHERE sa.workspace_id = NEW.workspace_id
        AND sa.campaign_id = NEW.campaign_id
        AND account.account_id = v_phone_owner_account_id
        AND account.status = 'active'
        AND sa.supporter_id IS DISTINCT FROM NEW.supporter_id
    ) OR EXISTS (
      SELECT 1 FROM public.voiceup_dependent_participations dp
      WHERE dp.workspace_id = NEW.workspace_id
        AND dp.campaign_id = NEW.campaign_id
        AND dp.account_id = v_phone_owner_account_id
        AND dp.canonical_supporter_id IS NOT NULL
        AND dp.canonical_supporter_id IS DISTINCT FROM NEW.supporter_id
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_account_duplicate';
  END IF;

  IF v_email IS NOT NULL AND (
    EXISTS (
      SELECT 1
      FROM public.voiceup_account_supporter_links link
      JOIN public.voiceup_accounts account ON account.account_id = link.account_id
      JOIN public.voiceup_account_identifiers ident ON ident.account_id = account.account_id
      WHERE link.workspace_id = NEW.workspace_id
        AND link.campaign_id = NEW.campaign_id
        AND link.supporter_id IS DISTINCT FROM NEW.supporter_id
        AND account.status = 'active'
        AND ident.identifier_kind = 'email'
        AND ident.active = true
        AND ident.verified_at IS NOT NULL
        AND ident.normalized_value = v_email
    ) OR EXISTS (
      SELECT 1
      FROM public.voiceup_supporter_accounts sa
      JOIN public.voiceup_accounts account ON account.auth_user_id = sa.auth_user_id
      JOIN public.voiceup_account_identifiers ident ON ident.account_id = account.account_id
      WHERE sa.workspace_id = NEW.workspace_id
        AND sa.campaign_id = NEW.campaign_id
        AND sa.supporter_id IS DISTINCT FROM NEW.supporter_id
        AND account.status = 'active'
        AND ident.identifier_kind = 'email'
        AND ident.active = true
        AND ident.verified_at IS NOT NULL
        AND ident.normalized_value = v_email
    ) OR (
      v_email_owner_account_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.voiceup_dependent_participations dp
        WHERE dp.workspace_id = NEW.workspace_id
          AND dp.campaign_id = NEW.campaign_id
          AND dp.account_id = v_email_owner_account_id
          AND dp.canonical_supporter_id IS NOT NULL
          AND dp.canonical_supporter_id IS DISTINCT FROM NEW.supporter_id
      )
    ) OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_data -> 'signers') = 'array'
        THEN v_data -> 'signers' ELSE '[]'::jsonb END) signer
      WHERE signer ->> 'campaignId' = NEW.campaign_id
        AND signer ->> 'id' IS DISTINCT FROM NEW.supporter_id
        AND public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_email
        AND coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'voiceup:campaign_verified_email_duplicate';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate()
  FROM public, anon, authenticated;

-- Fire on ALL INSERT/UPDATE operations on voiceup_scan_supporters so normalized_email
-- or identity column updates cannot bypass the guard.
DROP TRIGGER IF EXISTS voiceup_scan_campaign_phone_integrity ON public.voiceup_scan_supporters;
CREATE TRIGGER voiceup_scan_campaign_phone_integrity
  BEFORE INSERT OR UPDATE ON public.voiceup_scan_supporters
  FOR EACH ROW EXECUTE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate();

-- Sanitize review_items on direct writes, forbid forging historical_link_uncertain
-- to bypass supporter validation, and preserve genuine historical rows and recovery.
CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_review_item_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.raw_fields IS DISTINCT FROM OLD.raw_fields THEN
    NEW.raw_fields := public.voiceup_sanitize_paper_supporter_fields(NEW.raw_fields);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.review_payload IS DISTINCT FROM OLD.review_payload THEN
    NEW.review_payload := public.voiceup_sanitize_paper_review_payload(NEW.review_payload);
  END IF;

  IF TG_OP = 'INSERT' AND coalesce(NEW.historical_link_uncertain, false) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:historical_link_uncertain_immutable';
  END IF;
  IF TG_OP = 'UPDATE'
    AND coalesce(NEW.historical_link_uncertain, false)
    AND NOT coalesce(OLD.historical_link_uncertain, false)
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:historical_link_uncertain_immutable';
  END IF;

  IF NEW.status = 'approved' AND (
    TG_OP = 'INSERT'
    OR OLD.status IS DISTINCT FROM 'approved'
    OR NEW.supporter_id IS DISTINCT FROM OLD.supporter_id
    OR (
      coalesce(OLD.historical_link_uncertain, false)
      AND NOT coalesce(NEW.historical_link_uncertain, false)
    )
  ) THEN
    IF NEW.supporter_id IS NULL OR NOT EXISTS (
      SELECT 1
      FROM public.voiceup_scan_supporters supporter
      WHERE supporter.supporter_id = NEW.supporter_id
        AND supporter.workspace_id = NEW.workspace_id
        AND supporter.campaign_id = NEW.campaign_id
        AND supporter.review_item_id = NEW.review_item_id
    ) THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'voiceup:review_approval_requires_supporter';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_guard_scan_review_item_integrity()
  FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS voiceup_scan_review_item_integrity ON public.voiceup_scan_review_items;
CREATE TRIGGER voiceup_scan_review_item_integrity
  BEFORE INSERT OR UPDATE ON public.voiceup_scan_review_items
  FOR EACH ROW EXECUTE FUNCTION public.voiceup_guard_scan_review_item_integrity();

NOTIFY pgrst, 'reload schema';
COMMIT;
