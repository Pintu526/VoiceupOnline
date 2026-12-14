-- FC09: Complete Field Collection Consent, Private Evidence & Collector Attribution
-- 1. Enforces private-only storage keys (removing/blocking inline data:/blob:/URL fallbacks
--    in review payloads, supporters, and workspace JSON).
-- 2. Separates SELECT / INSERT / UPDATE / DELETE storage permissions on campaign-private,
--    preserving legacy coordinator/supporter workflows while isolating campaign scans and
--    preventing unauthorized replacement or deletion of approved evidence.
-- 3. Validates explicit collector claims against CP1/Organise/Coordinator contracts without
--    inferring verified identity from names or free-text IDs, distinguishing verified
--    active assignments from manually reported historical collectors.
-- 4. Computes authoritative consent version server-side, preserves genuine persisted consent
--    history without trusting client-supplied audit history/timestamps/actors, separates
--    reported capture time from server commit time, and enforces canonical geography bounds.

BEGIN;

CREATE OR REPLACE FUNCTION public.voiceup_is_unsafe_evidence_value(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT coalesce(btrim(p_value), '') <> '' AND (
    btrim(p_value) ~* '^(?:data:|blob:|https?:|file:|//|\\|/)'
    OR btrim(p_value) LIKE '%..%'
  );
$$;

REVOKE ALL ON FUNCTION public.voiceup_is_unsafe_evidence_value(text)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_is_safe_private_evidence_path(
  p_path text,
  p_workspace_id text,
  p_campaign_id text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT nullif(btrim(p_path), '') IS NOT NULL
    AND nullif(btrim(p_workspace_id), '') IS NOT NULL
    AND nullif(btrim(p_campaign_id), '') IS NOT NULL
    AND NOT public.voiceup_is_unsafe_evidence_value(p_path)
    AND left(btrim(p_path), length(btrim(p_workspace_id) || '/' || btrim(p_campaign_id) || '/'))
      = (btrim(p_workspace_id) || '/' || btrim(p_campaign_id) || '/');
$$;

REVOKE ALL ON FUNCTION public.voiceup_is_safe_private_evidence_path(text, text, text)
  FROM public, anon, authenticated;

-- Server-authoritative deterministic consent version (FNV-1a 32-bit over normalized whitespace).
CREATE OR REPLACE FUNCTION public.voiceup_create_consent_version(p_text text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_norm text := regexp_replace(btrim(coalesce(p_text, '')), '\s+', ' ', 'g');
  v_len integer := char_length(v_norm);
  v_hash bigint := 2166136261;
  v_code integer;
  i integer;
BEGIN
  FOR i IN 1..v_len LOOP
    v_code := ascii(substr(v_norm, i, 1));
    v_hash := ((v_hash # v_code) * 16777619) & 4294967295;
  END LOOP;
  RETURN 'consent-v1-' || lpad(to_hex(v_hash), 8, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_create_consent_version(text)
  FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_supporter_fields(p_fields jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_fields jsonb := CASE
    WHEN jsonb_typeof(p_fields) = 'object' THEN p_fields
    ELSE '{}'::jsonb
  END;
BEGIN
  v_fields := v_fields
    - 'accountId'
    - 'verifiedAccountId'
    - 'dependentAccountId'
    - 'authUserId'
    - 'verificationMethod'
    - 'verifiedReviewerUserId'
    - 'reviewedByUserId'
    - 'reviewedAt'
    - 'verifiedCollectorAccountId'
    - 'verifiedCollectorUserId'
    - 'collectorVerificationStatus'
    - 'collectorAttribution'
    - 'consentVersion'
    - 'consentTextSnapshot'
    - 'consentSource'
    - 'consentAcceptedAt'
    - 'serverRecordedAt'
    - 'consentHistory'
    - 'verifiedActorUserId'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified'
    - 'fileUrl'
    - 'scanFileUrl';

  IF public.voiceup_is_unsafe_evidence_value(v_fields ->> 'filePath') THEN
    v_fields := v_fields - 'filePath';
  END IF;
  IF public.voiceup_is_unsafe_evidence_value(v_fields ->> 'scanFilePath') THEN
    v_fields := v_fields - 'scanFilePath';
  END IF;

  RETURN v_fields || jsonb_build_object(
    'otpVerified', false,
    'phoneOwnershipVerified', false,
    'emailOwnershipVerified', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_supporter_fields(jsonb)
  FROM public, anon, authenticated;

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
    - 'verifiedReviewerUserId'
    - 'reviewedByUserId'
    - 'reviewedAt'
    - 'verifiedCollectorAccountId'
    - 'verifiedCollectorUserId'
    - 'collectorVerificationStatus'
    - 'collectorAttribution'
    - 'consentVersion'
    - 'consentTextSnapshot'
    - 'consentSource'
    - 'consentAcceptedAt'
    - 'serverRecordedAt'
    - 'consentHistory'
    - 'verifiedActorUserId'
    - 'otpVerified'
    - 'phoneOwnershipVerified'
    - 'emailOwnershipVerified'
    - 'fileUrl'
    - 'scanFileUrl';

  IF public.voiceup_is_unsafe_evidence_value(v_payload ->> 'filePath') THEN
    v_payload := v_payload - 'filePath';
  END IF;
  IF public.voiceup_is_unsafe_evidence_value(v_payload ->> 'scanFilePath') THEN
    v_payload := v_payload - 'scanFilePath';
  END IF;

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

-- Sanitize client p_consent before storing on initial review-item INSERT so client cannot
-- forge audit history, verified actor attribution, or server timestamps.
CREATE OR REPLACE FUNCTION public.voiceup_sanitize_paper_consent_input(p_consent jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN jsonb_typeof(p_consent) = 'object' THEN
      p_consent
      - 'consentHistory'
      - 'verifiedActorUserId'
      - 'verifiedReviewerUserId'
      - 'reviewedByUserId'
      - 'reviewedAt'
      - 'serverRecordedAt'
      - 'consentAcceptedAt'
      - 'consentVersion'
      - 'consentTextSnapshot'
      - 'consentSource'
      - 'verifiedCollectorAccountId'
      - 'verifiedCollectorUserId'
      - 'collectorVerificationStatus'
      - 'collectorAttribution'
    ELSE '{}'::jsonb
  END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_sanitize_paper_consent_input(jsonb)
  FROM public, anon, authenticated;

-- Strip inline base64/external URL fallbacks from workspace scanItems and scan signers.
CREATE OR REPLACE FUNCTION public.voiceup_merge_authoritative_field_collection_state(
  target_workspace_id text,
  incoming_state jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  result jsonb := coalesce(incoming_state, '{}'::jsonb);
  incoming_scans jsonb;
  incoming_signers jsonb;
  incoming_audits jsonb;
  merged_scans jsonb;
  merged_signers jsonb;
  merged_audits jsonb;
begin
  incoming_scans := case when jsonb_typeof(result -> 'scanItems') = 'array' then result -> 'scanItems' else '[]'::jsonb end;
  incoming_signers := case when jsonb_typeof(result -> 'signers') = 'array' then result -> 'signers' else '[]'::jsonb end;
  incoming_audits := case when jsonb_typeof(result -> 'auditLogs') = 'array' then result -> 'auditLogs' else '[]'::jsonb end;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_scans
  from (
    select (
      public.voiceup_sanitize_paper_review_payload(review.review_payload)
      || jsonb_strip_nulls(jsonb_build_object(
        'id', review.review_item_id,
        'campaignId', review.campaign_id,
        'status', 'Approved',
        'supporterId', review.supporter_id,
        'approvalKey', review.approval_key,
        'uploadFingerprint', review.upload_fingerprint,
        'sourceRowFingerprint', review.source_row_fingerprint,
        'reviewVersion', review.version,
        'historicalLinkUncertain', review.historical_link_uncertain,
        'consentVersion', review.consent ->> 'consentVersion',
        'consentTextSnapshot', review.consent ->> 'consentTextSnapshot',
        'consentSource', review.consent ->> 'consentSource',
        'consentHistory', review.consent -> 'consentHistory',
        'verifiedReviewerUserId', review.consent ->> 'verifiedReviewerUserId',
        'reviewedByUserId', review.consent ->> 'verifiedReviewerUserId',
        'reviewedAt', review.consent ->> 'reviewedAt',
        'reportedCaptureAt', review.consent ->> 'reportedCaptureAt',
        'serverRecordedAt', review.consent ->> 'serverRecordedAt',
        'collectorVerificationStatus', review.consent -> 'collectorAttribution' ->> 'verificationStatus',
        'collectorAttribution', review.consent -> 'collectorAttribution'
      ))
    ) as item
    from public.voiceup_scan_review_items review
    where review.workspace_id = target_workspace_id
      and review.status = 'approved'
    union all
    select (
      (value - 'fileUrl' - 'scanFileUrl')
      || case
        when public.voiceup_is_unsafe_evidence_value(value ->> 'filePath') then jsonb_build_object('filePath', null)
        else '{}'::jsonb
      end
    ) as item
    from jsonb_array_elements(incoming_scans)
    where not exists (
      select 1
      from public.voiceup_scan_review_items authoritative
      where authoritative.workspace_id = target_workspace_id
        and authoritative.status = 'approved'
        and authoritative.review_item_id = value ->> 'id'
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_signers
  from (
    select supporter.supporter_payload - 'fileUrl' - 'scanFileUrl' as item
    from public.voiceup_scan_supporters supporter
    where supporter.workspace_id = target_workspace_id
    union all
    select case
      when (value ->> 'source') in ('scan', 'field')
        then value - 'fileUrl' - 'scanFileUrl'
      else value
    end as item
    from jsonb_array_elements(incoming_signers)
    where not exists (
      select 1
      from public.voiceup_scan_supporters authoritative
      where authoritative.workspace_id = target_workspace_id
        and (
          authoritative.supporter_id = value ->> 'id'
          or authoritative.review_item_id = value ->> 'sourceScanItemId'
        )
    )
  ) merged;

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into merged_audits
  from (
    select item
    from (
      select audit.audit_payload as item
      from public.voiceup_field_collection_audit audit
      where audit.workspace_id = target_workspace_id
      union all
      select value as item
      from jsonb_array_elements(incoming_audits)
      where not exists (
        select 1
        from public.voiceup_field_collection_audit authoritative
        where authoritative.workspace_id = target_workspace_id
          and authoritative.audit_payload ->> 'id' = value ->> 'id'
      )
    ) unsorted
    order by coalesce(unsorted.item ->> 'createdAt', '') desc, coalesce(unsorted.item ->> 'id', '') desc
    limit 500
  ) merged;

  result := jsonb_set(result, '{scanItems}', merged_scans, true);
  result := jsonb_set(result, '{signers}', merged_signers, true);
  result := jsonb_set(result, '{auditLogs}', merged_audits, true);
  return result;
end;
$$;

REVOKE ALL ON FUNCTION public.voiceup_merge_authoritative_field_collection_state(text, jsonb)
  FROM public, anon, authenticated, service_role;

-- Separate Read / Upload / Update / Delete storage permissions on campaign-private.
-- Preserves legitimate legacy coordinator/supporter private-storage workflows while
-- enforcing campaign + tenant isolation and immutable scan evidence protection.
CREATE OR REPLACE FUNCTION public.voiceup_can_read_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  -- Preserve legacy workspace coordinator/supporter private storage reads.
  if v_second in ('coordinators', 'supporters', 'avatars') then
    return public.voiceup_is_workspace_member(v_workspace_id);
  end if;

  -- Campaign scan evidence requires strict workspace + campaign reviewer authorization.
  return public.voiceup_can_approve_field_collection(v_workspace_id, v_second);
end;
$$;

CREATE OR REPLACE FUNCTION public.voiceup_can_upload_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  if v_second = 'coordinators' then
    return public.voiceup_can_manage_private_evidence(v_workspace_id);
  end if;

  if not public.voiceup_can_approve_field_collection(v_workspace_id, v_second) then
    return false;
  end if;

  -- Never allow overwriting or uploading under an already approved scan evidence path.
  if exists (
    select 1
    from public.voiceup_scan_review_items item
    where item.workspace_id = v_workspace_id
      and item.campaign_id = v_second
      and item.status = 'approved'
      and item.review_payload ->> 'filePath' = btrim(p_object_name)
  ) then
    return false;
  end if;

  return true;
end;
$$;

CREATE OR REPLACE FUNCTION public.voiceup_can_update_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  -- Legacy coordinator photo updates remain allowed for workspace evidence managers.
  if v_second = 'coordinators' then
    return public.voiceup_can_manage_private_evidence(v_workspace_id);
  end if;

  -- Campaign evidence objects are immutable write-once artifacts: disallow in-place overwrite.
  return false;
end;
$$;

CREATE OR REPLACE FUNCTION public.voiceup_can_delete_campaign_private_evidence(p_object_name text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
declare
  v_segments text[];
  v_workspace_id text;
  v_second text;
begin
  if auth.uid() is null or nullif(btrim(p_object_name), '') is null then
    return false;
  end if;
  if public.voiceup_is_unsafe_evidence_value(p_object_name) then
    return false;
  end if;

  v_segments := storage.foldername(p_object_name);
  v_workspace_id := nullif(btrim(coalesce(v_segments[1], '')), '');
  v_second := nullif(btrim(coalesce(v_segments[2], '')), '');
  if v_workspace_id is null or v_second is null then
    return false;
  end if;

  if v_second = 'coordinators' then
    return public.voiceup_can_manage_private_evidence(v_workspace_id);
  end if;

  -- Only active platform_owner / workspace_admin (never plain uploaders) can delete
  -- unapproved workspace scan drafts, and approved scan evidence can never be deleted.
  if not (
    public.voiceup_is_platform_admin()
    or exists (
      select 1
      from public.voiceup_workspace_members member
      where member.workspace_id = v_workspace_id
        and member.user_id = auth.uid()
        and member.active
        and member.role in ('platform_owner', 'workspace_admin')
    )
  ) then
    return false;
  end if;

  if exists (
    select 1
    from public.voiceup_scan_review_items item
    where item.workspace_id = v_workspace_id
      and item.campaign_id = v_second
      and item.status = 'approved'
      and item.review_payload ->> 'filePath' = btrim(p_object_name)
  ) then
    return false;
  end if;

  return true;
end;
$$;

REVOKE ALL ON FUNCTION public.voiceup_can_read_campaign_private_evidence(text) FROM public;
REVOKE ALL ON FUNCTION public.voiceup_can_upload_campaign_private_evidence(text) FROM public;
REVOKE ALL ON FUNCTION public.voiceup_can_update_campaign_private_evidence(text) FROM public;
REVOKE ALL ON FUNCTION public.voiceup_can_delete_campaign_private_evidence(text) FROM public;
GRANT EXECUTE ON FUNCTION public.voiceup_can_read_campaign_private_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_can_upload_campaign_private_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_can_update_campaign_private_evidence(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.voiceup_can_delete_campaign_private_evidence(text) TO authenticated;

DROP POLICY IF EXISTS "Campaign private members select" ON storage.objects;
DROP POLICY IF EXISTS "Campaign private members insert" ON storage.objects;
DROP POLICY IF EXISTS "Campaign private members update" ON storage.objects;
DROP POLICY IF EXISTS "Campaign private members delete" ON storage.objects;

CREATE POLICY "Campaign private members select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_read_campaign_private_evidence(name)
  );

CREATE POLICY "Campaign private members insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_upload_campaign_private_evidence(name)
  );

CREATE POLICY "Campaign private members update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_update_campaign_private_evidence(name)
  )
  WITH CHECK (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_update_campaign_private_evidence(name)
  );

CREATE POLICY "Campaign private members delete"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'campaign-private'
    AND public.voiceup_can_delete_campaign_private_evidence(name)
  );

-- Server-side authorization + audit trail before minting signed private evidence URLs.
CREATE OR REPLACE FUNCTION public.voiceup_authorize_private_scan_evidence(
  p_workspace_id text,
  p_campaign_id text,
  p_review_item_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  v_file_path text;
  v_audit_id uuid := gen_random_uuid();
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    raise exception using errcode = '42501', message = 'Unauthorized private evidence access.';
  end if;

  select nullif(btrim(item.review_payload ->> 'filePath'), '')
  into v_file_path
  from public.voiceup_scan_review_items item
  where item.workspace_id = p_workspace_id
    and item.campaign_id = p_campaign_id
    and item.review_item_id = p_review_item_id
  limit 1;

  if v_file_path is null then
    select nullif(btrim(scan ->> 'filePath'), '')
    into v_file_path
    from public.voiceup_workspaces ws,
      lateral jsonb_array_elements(
        case when jsonb_typeof(ws.data -> 'scanItems') = 'array' then ws.data -> 'scanItems' else '[]'::jsonb end
      ) scan
    where ws.id = p_workspace_id
      and scan ->> 'campaignId' = p_campaign_id
      and scan ->> 'id' = p_review_item_id
    limit 1;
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

REVOKE ALL ON FUNCTION public.voiceup_authorize_private_scan_evidence(text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_authorize_private_scan_evidence(text, text, text) TO authenticated;

-- Reuses existing CP1 / Organise / Coordinator identity & campaign-assignment contracts
-- without ever inferring verified identity from names or free-text collector IDs.
CREATE OR REPLACE FUNCTION public.voiceup_resolve_verified_paper_collector(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_fields jsonb,
  p_review_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_assignment_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAssignmentId', p_review_payload ->> 'collectorAssignmentId')), '');
  v_account_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAccountId', p_review_payload ->> 'collectorAccountId')), '');
  v_coordinator_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorCoordinatorId', p_review_payload ->> 'collectorCoordinatorId')), '');
  v_uuid_pattern text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_has_claim boolean := (v_assignment_text IS NOT NULL OR v_account_text IS NOT NULL OR v_coordinator_text IS NOT NULL);
  v_assignment_id uuid;
  v_account_id uuid;
  v_coordinator_id uuid;
  v_resolved_account_id uuid;
  v_resolved_user_id uuid;
  v_resolved_source text;
  v_resolved_role text;
BEGIN
  IF NOT v_has_claim THEN
    RETURN jsonb_build_object('claimed', false, 'verified', false);
  END IF;

  IF v_assignment_text IS NOT NULL THEN
    IF v_assignment_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector assignment identifier.');
    END IF;
    v_assignment_id := v_assignment_text::uuid;
    SELECT assign.account_id, acc.auth_user_id, assign.role_id
    INTO v_resolved_account_id, v_resolved_user_id, v_resolved_role
    FROM public.voiceup_role_assignments assign
    JOIN public.voiceup_accounts acc ON acc.account_id = assign.account_id
    WHERE assign.assignment_id = v_assignment_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND acc.status = 'active'
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'organise_role_assignment',
        'assignmentId', v_assignment_id::text,
        'accountId', v_resolved_account_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;
    RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced Organise collector assignment is inactive or outside this campaign.');
  END IF;

  IF v_coordinator_text IS NOT NULL THEN
    IF v_coordinator_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector coordinator identifier.');
    END IF;
    v_coordinator_id := v_coordinator_text::uuid;
    SELECT coord.auth_user_id, coord.role
    INTO v_resolved_user_id, v_resolved_role
    FROM public.voiceup_coordinators coord
    JOIN public.voiceup_coordinator_campaigns cc
      ON cc.coordinator_id = coord.id
     AND cc.workspace_id = coord.workspace_id
    WHERE coord.id = v_coordinator_id
      AND coord.workspace_id = p_workspace_id
      AND cc.campaign_id = p_campaign_id
      AND cc.active = true
      AND coord.status = 'active'
      AND coord.deleted_at IS NULL
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'coordinator_campaign',
        'coordinatorId', v_coordinator_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;
    RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced coordinator is not active and assigned to this campaign.');
  END IF;

  IF v_account_text IS NOT NULL THEN
    IF v_account_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector CP1 account identifier.');
    END IF;
    v_account_id := v_account_text::uuid;

    -- First check Organise campaign role assignment for this CP1 account
    SELECT assign.assignment_id, acc.auth_user_id, assign.role_id
    INTO v_assignment_id, v_resolved_user_id, v_resolved_role
    FROM public.voiceup_role_assignments assign
    JOIN public.voiceup_accounts acc ON acc.account_id = assign.account_id
    WHERE assign.account_id = v_account_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND acc.status = 'active'
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'organise_role_assignment',
        'assignmentId', v_assignment_id::text,
        'accountId', v_account_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;

    -- Also check active workspace/campaign resource delegation bound to this CP1 account's auth user
    SELECT acc.auth_user_id, wrm.role
    INTO v_resolved_user_id, v_resolved_role
    FROM public.voiceup_accounts acc
    JOIN public.workspace_resource_members wrm ON wrm.user_id = acc.auth_user_id
    WHERE acc.account_id = v_account_id
      AND acc.status = 'active'
      AND wrm.workspace_id = p_workspace_id
      AND wrm.application_key = 'voiceup'
      AND wrm.resource_type = 'campaign'
      AND wrm.resource_id = p_campaign_id
      AND wrm.active = true
      AND wrm.revoked_at IS NULL
      AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_strip_nulls(jsonb_build_object(
        'claimed', true,
        'verified', true,
        'source', 'workspace_resource_member',
        'accountId', v_account_id::text,
        'authUserId', v_resolved_user_id::text,
        'role', v_resolved_role
      ));
    END IF;

    RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced CP1 collector account has no active campaign authorization.');
  END IF;

  RETURN jsonb_build_object('claimed', false, 'verified', false);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_resolve_verified_paper_collector(text, text, jsonb, jsonb)
  FROM public, anon, authenticated;

-- Validates canonical geography identifiers and containment contracts (not name-only comparisons).
CREATE OR REPLACE FUNCTION public.voiceup_validate_paper_canonical_jurisdiction(
  p_workspace_id text,
  p_campaign_id text,
  p_campaign jsonb,
  p_workspace_state jsonb,
  p_supporter_fields jsonb,
  p_review_payload jsonb,
  p_actor_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
STABLE
AS $$
DECLARE
  v_campaign_level text := lower(coalesce(nullif(btrim(p_campaign ->> 'signerLocationRestrictionLevel'), ''), 'none'));
  v_org_level text := lower(coalesce(nullif(btrim(p_workspace_state #>> '{organization,locationGovernance,lockLevel}'), ''), 'none'));
  v_effective_level text;
  v_geography_mode text;
  v_is_global boolean;
  v_scope_claim jsonb;
  v_trusted_scope jsonb;
  v_scope_node jsonb;
  v_candidate_ref jsonb;
  v_trusted_candidate jsonb;
  v_delegated_jurisdiction jsonb;
  v_locked_country text;
BEGIN
  IF public.voiceup_cp1_location_level_rank(v_campaign_level) < 0
     OR public.voiceup_cp1_location_level_rank(v_org_level) < 0 THEN
    RETURN jsonb_build_object('valid', false, 'message', 'Campaign or organization location governance policy is invalid.');
  END IF;

  v_geography_mode := coalesce(
    nullif(p_campaign ->> 'geographyMode', ''),
    CASE
      WHEN nullif(btrim(p_campaign ->> 'country'), '') IS NOT NULL
       AND lower(btrim(p_campaign ->> 'country')) <> 'india' THEN 'global'
      ELSE 'india_detailed'
    END
  );
  v_is_global := (v_geography_mode = 'global');
  IF v_is_global THEN
    v_org_level := 'none';
  END IF;

  IF public.voiceup_cp1_location_level_rank(v_org_level) > public.voiceup_cp1_location_level_rank(v_campaign_level) THEN
    v_effective_level := v_org_level;
    v_scope_claim := p_workspace_state #> '{organization,locationGovernance,locationReference}';
  ELSE
    v_effective_level := v_campaign_level;
    v_scope_claim := p_campaign -> 'locationReference';
  END IF;

  SELECT wrm.cp2_jurisdiction
  INTO v_delegated_jurisdiction
  FROM public.workspace_resource_members wrm
  WHERE wrm.workspace_id = p_workspace_id
    AND wrm.application_key = 'voiceup'
    AND wrm.resource_type = 'campaign'
    AND wrm.resource_id = p_campaign_id
    AND wrm.user_id = p_actor_user_id
    AND wrm.active = true
    AND wrm.revoked_at IS NULL
    AND wrm.cp2_jurisdiction IS NOT NULL
  LIMIT 1;

  v_candidate_ref := coalesce(
    p_supporter_fields -> 'locationReference',
    p_review_payload #> '{parsedSigner,locationReference}',
    p_review_payload -> 'locationReference'
  );
  v_locked_country := CASE
    WHEN v_is_global AND coalesce(p_campaign ->> 'campaignScope', 'local') <> 'global'
      THEN nullif(btrim(p_campaign ->> 'country'), '')
    ELSE NULL
  END;

  IF v_effective_level <> 'none' OR v_delegated_jurisdiction IS NOT NULL OR v_locked_country IS NOT NULL THEN
    IF v_candidate_ref IS NULL OR v_candidate_ref = 'null'::jsonb THEN
      RETURN jsonb_build_object(
        'valid', false,
        'message', 'Verified canonical location within the campaign jurisdiction is required before approval.'
      );
    END IF;
    BEGIN
      v_trusted_candidate := public.voiceup_validate_persisted_location_reference_v1(v_candidate_ref);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'valid', false,
        'message', 'Supporter location must resolve to a valid canonical jurisdiction node.'
      );
    END;

    IF v_locked_country IS NOT NULL AND lower(btrim(coalesce(
      public.voiceup_cp1_location_snapshot_for_level(v_trusted_candidate, 'country') ->> 'labelSnapshot', ''
    ))) <> lower(v_locked_country) THEN
      RETURN jsonb_build_object('valid', false, 'message', 'Supporter country falls outside the campaign jurisdiction.');
    END IF;

    IF v_effective_level <> 'none' THEN
      IF v_scope_claim IS NULL OR v_scope_claim = 'null'::jsonb THEN
        RETURN jsonb_build_object('valid', false, 'message', 'Campaign canonical jurisdiction boundary is not configured.');
      END IF;
      BEGIN
        v_trusted_scope := public.voiceup_validate_persisted_location_reference_v1(v_scope_claim);
      EXCEPTION WHEN OTHERS THEN
        RETURN jsonb_build_object('valid', false, 'message', 'Campaign canonical jurisdiction boundary is invalid.');
      END;
      v_scope_node := public.voiceup_cp1_location_snapshot_for_level(v_trusted_scope, v_effective_level);
      IF v_scope_node IS NULL
         OR v_trusted_scope ->> 'authority' IS DISTINCT FROM v_trusted_candidate ->> 'authority'
         OR v_trusted_scope ->> 'sourceDataset' IS DISTINCT FROM v_trusted_candidate ->> 'sourceDataset'
         OR v_trusted_scope ->> 'datasetVersion' IS DISTINCT FROM v_trusted_candidate ->> 'datasetVersion'
         OR NOT public.voiceup_cp1_location_contains_node(v_trusted_candidate, v_scope_node ->> 'canonicalNodeId') THEN
        RETURN jsonb_build_object('valid', false, 'message', 'Supporter canonical location falls outside the campaign jurisdiction.');
      END IF;
    END IF;

    IF v_delegated_jurisdiction IS NOT NULL
       AND NOT public.voiceup_cp2_jurisdiction_covers(v_delegated_jurisdiction, v_trusted_candidate) THEN
      RETURN jsonb_build_object('valid', false, 'message', 'Supporter location falls outside your delegated reviewer jurisdiction.');
    END IF;

    RETURN jsonb_build_object('valid', true, 'trustedLocationReference', v_trusted_candidate);
  END IF;

  -- When restriction level is 'none', still validate any claimed canonical locationReference so
  -- forged canonical claims cannot enter approved supporters.
  IF v_candidate_ref IS NOT NULL
     AND v_candidate_ref <> 'null'::jsonb
     AND coalesce(v_candidate_ref ->> 'verificationState', '') = 'canonical_verified' THEN
    BEGIN
      v_trusted_candidate := public.voiceup_validate_persisted_location_reference_v1(v_candidate_ref);
      RETURN jsonb_build_object('valid', true, 'trustedLocationReference', v_trusted_candidate);
    EXCEPTION WHEN OTHERS THEN
      RETURN jsonb_build_object('valid', false, 'message', 'Claimed canonical location reference failed active dataset validation.');
    END;
  END IF;

  RETURN jsonb_build_object('valid', true);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_validate_paper_canonical_jurisdiction(text, text, jsonb, jsonb, jsonb, jsonb, uuid)
  FROM public, anon, authenticated;

-- FC09 authoritative paper approval: preserves 100% of FC07.2 + FC08 guarantees while
-- enforcing verified vs historical collector checks, server-derived consent version &
-- history integrity, separated reported/server timestamps, and canonical geography contracts.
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
SET search_path = public, extensions, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  workspace_state jsonb;
  workspace_review_payload jsonb;
  v_campaign jsonb;
  v_consent_config jsonb;
  v_require_explicit_consent boolean := true;
  v_require_purpose boolean := true;
  v_require_collector boolean := true;
  v_require_verified_collector boolean := false;
  v_require_version_match boolean := false;
  v_allow_sms boolean := true;
  v_allow_whatsapp boolean := true;
  v_reported_collector_id text;
  v_reported_collector_name text;
  v_collector_resolution jsonb;
  v_collector_verified boolean := false;
  v_collector_status text := 'reported_unverified';
  v_collector_attribution jsonb;
  v_jurisdiction_check jsonb;
  v_trusted_location jsonb;
  v_consent_purpose text;
  v_evidence_path text;
  v_consent_text_snapshot text;
  v_consent_version text;
  v_client_consent_version text;
  v_reported_capture_at text;
  v_consent_captured_by text;
  v_effective_no_ongoing boolean := false;
  v_effective_sms boolean := false;
  v_effective_whatsapp boolean := false;
  v_server_now timestamptz := clock_timestamp();
  v_sanitized_consent_input jsonb;
  v_structured_consent jsonb;
  v_prior_history jsonb;
  v_history_entry jsonb;
  v_next_history jsonb;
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
  v_sanitized_consent_input := public.voiceup_sanitize_paper_consent_input(p_consent);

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

  select camp
  into v_campaign
  from jsonb_array_elements(
    case when jsonb_typeof(workspace_state -> 'campaigns') = 'array'
      then workspace_state -> 'campaigns' else '[]'::jsonb end
  ) camp
  where camp ->> 'id' = p_campaign_id
  limit 1;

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
        'createdAt', v_server_now,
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
    update public.voiceup_workspaces set data = data, updated_at = v_server_now where id = p_workspace_id;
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
        'createdAt', v_server_now,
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
    v_sanitized_consent_input, v_sanitized_review_payload,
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
      'createdAt', v_server_now,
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
        'createdAt', v_server_now,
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

  v_consent_config := coalesce(v_campaign -> 'fieldCollectionConsentConfig', '{}'::jsonb);
  v_require_explicit_consent := coalesce((v_consent_config ->> 'requireExplicitPaperConsent')::boolean, true);
  v_require_purpose := coalesce((v_consent_config ->> 'requireConsentPurpose')::boolean, true);
  v_require_collector := coalesce((v_consent_config ->> 'requireCollectorAttribution')::boolean, true);
  v_require_verified_collector := coalesce((v_consent_config ->> 'requireVerifiedCollector')::boolean, false);
  v_require_version_match := coalesce((v_consent_config ->> 'requireConsentVersionMatch')::boolean, false);
  v_allow_sms := coalesce((v_consent_config ->> 'allowSmsOptIn')::boolean, true);
  v_allow_whatsapp := coalesce((v_consent_config ->> 'allowWhatsappOptIn')::boolean, true);

  v_reported_collector_id := nullif(btrim(coalesce(v_sanitized_fields ->> 'collectorId', v_sanitized_review_payload ->> 'collectorId')), '');
  v_reported_collector_name := nullif(btrim(coalesce(v_sanitized_fields ->> 'collectorName', v_sanitized_review_payload ->> 'collectorName')), '');
  v_consent_purpose := nullif(btrim(coalesce(p_consent ->> 'consentPurpose', v_sanitized_fields ->> 'consentPurpose', v_sanitized_review_payload ->> 'consentPurpose')), '');
  v_evidence_path := nullif(btrim(coalesce(v_sanitized_review_payload ->> 'filePath', v_sanitized_fields ->> 'scanFilePath')), '');

  -- Derive authoritative consent version purely server-side from campaign/policy consent text.
  v_consent_text_snapshot := regexp_replace(
    btrim(coalesce(
      nullif(v_consent_config ->> 'paperConsentTextSnapshot', ''),
      nullif(v_campaign ->> 'consentText', ''),
      'Paper support consent recorded on signed field form.'
    )),
    '\s+', ' ', 'g'
  );
  v_consent_version := public.voiceup_create_consent_version(v_consent_text_snapshot);
  v_client_consent_version := nullif(btrim(p_consent ->> 'consentVersion'), '');

  -- Resolve verified collector ONLY from explicit active Organise/CP1/Coordinator assignment.
  v_collector_resolution := public.voiceup_resolve_verified_paper_collector(
    p_workspace_id,
    p_campaign_id,
    v_sanitized_fields,
    v_sanitized_review_payload
  );
  v_collector_verified := coalesce((v_collector_resolution ->> 'verified')::boolean, false);

  -- Enforce canonical geography identifiers & containment contracts.
  v_jurisdiction_check := public.voiceup_validate_paper_canonical_jurisdiction(
    p_workspace_id,
    p_campaign_id,
    v_campaign,
    workspace_state,
    v_sanitized_fields,
    v_sanitized_review_payload,
    actor_id
  );
  v_trusted_location := v_jurisdiction_check -> 'trustedLocationReference';

  if v_normalized_name is null or v_normalized_name = '' then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter the supporter name before approval.';
  elsif v_normalized_phone is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Enter a valid supporter phone number before approval.';
  elsif v_require_explicit_consent and coalesce(p_consent ->> 'paperConsentRecorded', 'false') <> 'true' then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper digitization consent is required before approval.';
  elsif v_require_purpose and v_consent_purpose is null then
    v_result_code := 'consent_missing';
    v_safe_message := 'Documented consent purpose is required before approval.';
  elsif v_require_version_match and v_client_consent_version is distinct from v_consent_version then
    v_result_code := 'consent_missing';
    v_safe_message := 'Paper consent version does not match the active campaign consent text.';
  elsif (coalesce((v_collector_resolution ->> 'claimed')::boolean, false) and not v_collector_verified) then
    v_result_code := 'validation_failed';
    v_safe_message := coalesce(v_collector_resolution ->> 'error', 'Collector verification failed.');
  elsif v_require_verified_collector and not v_collector_verified then
    v_result_code := 'validation_failed';
    v_safe_message := 'A verified active campaign collector assignment is required before approval.';
  elsif v_require_collector and not v_collector_verified and v_reported_collector_id is null and v_reported_collector_name is null then
    v_result_code := 'validation_failed';
    v_safe_message := 'Collector attribution (collector ID or collector name) is required before approval.';
  elsif (not v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false))
     or (not v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false)) then
    v_result_code := 'consent_missing';
    v_safe_message := 'Requested communication channel opt-in is disabled by this campaign policy.';
  elsif v_evidence_path is not null and not public.voiceup_is_safe_private_evidence_path(v_evidence_path, p_workspace_id, p_campaign_id) then
    v_result_code := 'validation_failed';
    v_safe_message := 'Private scan evidence path must belong to this workspace and campaign.';
  elsif coalesce((v_jurisdiction_check ->> 'valid')::boolean, false) is distinct from true then
    v_result_code := 'validation_failed';
    v_safe_message := coalesce(v_jurisdiction_check ->> 'message', 'Supporter canonical location falls outside the campaign jurisdiction.');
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
        'createdAt', v_server_now,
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

  -- Inspect client-supplied account references strictly as untrusted duplicate/conflict hints.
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
        'createdAt', v_server_now,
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

  -- 1. Untrusted account hint duplicate check within same campaign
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
          'createdAt', v_server_now,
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

  -- 2. Canonical mobile duplicate detection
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
          'createdAt', v_server_now,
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

  -- 3. Verified email duplicate detection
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
          'createdAt', v_server_now,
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

  -- 4. Implicit CP1 account participation via verified phone owner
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
          'createdAt', v_server_now,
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

  v_collector_status := case
    when v_collector_verified then 'verified_active_assignment'
    else 'reported_unverified'
  end;
  v_collector_attribution := jsonb_strip_nulls(jsonb_build_object(
    'verificationStatus', v_collector_status,
    'reportedCollectorId', v_reported_collector_id,
    'reportedCollectorName', v_reported_collector_name,
    'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
    'verifiedCollectorAssignmentId', case when v_collector_verified then v_collector_resolution ->> 'assignmentId' else null end,
    'verifiedCollectorCoordinatorId', case when v_collector_verified then v_collector_resolution ->> 'coordinatorId' else null end,
    'verifiedCollectorUserId', case when v_collector_verified then v_collector_resolution ->> 'authUserId' else null end,
    'verifiedSource', case when v_collector_verified then v_collector_resolution ->> 'source' else null end,
    'verifiedAt', case when v_collector_verified then v_server_now::text else null end
  ));

  v_effective_no_ongoing := coalesce((p_consent ->> 'noOngoingCommunications')::boolean, false);
  v_effective_sms := (not v_effective_no_ongoing) and v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false);
  v_effective_whatsapp := (not v_effective_no_ongoing) and v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false);
  v_reported_capture_at := nullif(btrim(p_consent ->> 'consentCapturedAt'), '');
  v_consent_captured_by := coalesce(
    nullif(btrim(p_consent ->> 'consentCapturedBy'), ''),
    v_reported_collector_name,
    v_reported_collector_id,
    actor_id::text
  );

  -- Preserve ONLY genuine prior persisted consent history from server DB row; never accept
  -- client-supplied consentHistory, verified actor IDs, or server timestamps.
  v_prior_history := case
    when jsonb_typeof(review.consent -> 'consentHistory') = 'array' then review.consent -> 'consentHistory'
    else '[]'::jsonb
  end;

  v_history_entry := jsonb_strip_nulls(jsonb_build_object(
    'consentVersion', v_consent_version,
    'consentSource', 'paper_field_collection',
    'consentPurpose', v_consent_purpose,
    'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    'smsConsent', v_effective_sms,
    'whatsappConsent', v_effective_whatsapp,
    'noOngoingCommunications', v_effective_no_ongoing,
    'recordedAt', v_server_now::text,
    'serverRecordedAt', v_server_now::text,
    'reportedCaptureAt', v_reported_capture_at,
    'recordedBy', v_consent_captured_by,
    'verifiedActorUserId', actor_id::text,
    'collectorId', v_reported_collector_id,
    'collectorName', v_reported_collector_name,
    'collectorVerificationStatus', v_collector_status,
    'action', 'approved'
  ));

  select coalesce(jsonb_agg(item), '[]'::jsonb)
  into v_next_history
  from (
    select v_history_entry as item
    union all
    select elem as item
    from jsonb_array_elements(v_prior_history) with ordinality t(elem, ord)
    where ord <= 49
  ) hist;

  v_supporter_id := gen_random_uuid()::text;
  v_structured_consent := jsonb_strip_nulls(v_sanitized_consent_input || jsonb_build_object(
    'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    'smsConsent', v_effective_sms,
    'whatsappConsent', v_effective_whatsapp,
    'noOngoingCommunications', v_effective_no_ongoing,
    'consentPurpose', v_consent_purpose,
    'reportedCaptureAt', v_reported_capture_at,
    'consentCapturedAt', v_reported_capture_at,
    'serverRecordedAt', v_server_now::text,
    'consentAcceptedAt', v_server_now::text,
    'consentCapturedBy', v_consent_captured_by,
    'consentVersion', v_consent_version,
    'consentTextSnapshot', v_consent_text_snapshot,
    'consentSource', 'paper_field_collection',
    'verifiedReviewerUserId', actor_id::text,
    'reviewedAt', v_server_now::text,
    'collectorId', v_reported_collector_id,
    'collectorName', v_reported_collector_name,
    'collectorVerificationStatus', v_collector_status,
    'collectorAttribution', v_collector_attribution,
    'consentHistory', v_next_history
  ));

  v_supporter_payload := (v_sanitized_fields - 'collectorAccountId' - 'collectorAssignmentId' - 'collectorCoordinatorId')
    || jsonb_strip_nulls(jsonb_build_object(
      'id', v_supporter_id,
      'campaignId', p_campaign_id,
      'source', 'scan',
      'status', 'pending',
      'signedAt', v_server_now,
      'sourceScanItemId', p_review_item_id,
      'sourceRowFingerprint', p_source_row_fingerprint,
      'approvalKey', p_approval_key,
      'canonicalPhone', v_normalized_phone,
      'locationReference', v_trusted_location,
      'otpVerified', false,
      'phoneOwnershipVerified', false,
      'emailOwnershipVerified', false,
      'paperConsentRecorded', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
      'smsConsent', v_effective_sms,
      'whatsappConsent', v_effective_whatsapp,
      'noOngoingCommunications', v_effective_no_ongoing,
      'consentPurpose', v_consent_purpose,
      'reportedCaptureAt', v_reported_capture_at,
      'consentCapturedAt', v_reported_capture_at,
      'serverRecordedAt', v_server_now::text,
      'consentCapturedBy', v_consent_captured_by,
      'consentAccepted', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
      'consentTextSnapshot', v_consent_text_snapshot,
      'consentVersion', v_consent_version,
      'consentAcceptedAt', v_server_now::text,
      'consentSource', 'paper_field_collection',
      'consentCampaignId', p_campaign_id,
      'consentWorkspaceId', p_workspace_id,
      'collectorId', v_reported_collector_id,
      'collectorName', v_reported_collector_name,
      'collectorVerificationStatus', v_collector_status,
      'collectorAttribution', v_collector_attribution,
      'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
      'verifiedCollectorUserId', case when v_collector_verified then v_collector_resolution ->> 'authUserId' else null end,
      'verifiedReviewerUserId', actor_id::text,
      'reviewedByUserId', actor_id::text,
      'reviewedAt', v_server_now::text,
      'scanFilePath', v_evidence_path,
      'consentEvidence', jsonb_strip_nulls(jsonb_build_object(
        'accepted', true,
        'textSnapshot', v_consent_text_snapshot,
        'version', v_consent_version,
        'acceptedAt', v_server_now::text,
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'source', 'paper_field_collection',
        'campaignId', p_campaign_id,
        'workspaceId', p_workspace_id,
        'collectorId', v_reported_collector_id,
        'collectorName', v_reported_collector_name,
        'collectorVerificationStatus', v_collector_status,
        'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
        'reviewedByUserId', actor_id::text
      )),
      'consents', jsonb_build_object(
        'campaignSupport', jsonb_build_object(
          'granted', coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
          'recordedAt', v_server_now::text,
          'version', v_consent_version,
          'captureSource', 'paper_field_collection',
          'campaignId', p_campaign_id,
          'supporterId', v_supporter_id
        ),
        'campaignCommunication', jsonb_build_object(
          'granted', (v_effective_sms or v_effective_whatsapp) and not v_effective_no_ongoing,
          'recordedAt', v_server_now::text,
          'version', v_consent_version,
          'captureSource', 'paper_field_collection',
          'campaignId', p_campaign_id,
          'supporterId', v_supporter_id
        )
      ),
      'consentHistory', v_next_history
    ));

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
      consent = v_structured_consent,
      review_payload = v_sanitized_review_payload || jsonb_strip_nulls(jsonb_build_object(
        'consentVersion', v_consent_version,
        'consentTextSnapshot', v_consent_text_snapshot,
        'consentSource', 'paper_field_collection',
        'consentHistory', v_next_history,
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'collectorVerificationStatus', v_collector_status,
        'collectorAttribution', v_collector_attribution,
        'verifiedReviewerUserId', actor_id::text,
        'reviewedByUserId', actor_id::text,
        'reviewedAt', v_server_now::text
      )),
      supporter_id = v_supporter_id,
      approval_key = p_approval_key,
      version = version + 1,
      updated_at = v_server_now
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
      'description', 'Approved a Field Collection review item with structured consent and verified attribution.',
      'createdAt', v_server_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'workspaceId', p_workspace_id,
        'reviewItemId', p_review_item_id,
        'supporterId', v_supporter_id,
        'approvalKey', p_approval_key,
        'sourceRowFingerprint', p_source_row_fingerprint,
        'resultCode', 'approval_completed',
        'consentVersion', v_consent_version,
        'consentSource', 'paper_field_collection',
        'reportedCaptureAt', v_reported_capture_at,
        'serverRecordedAt', v_server_now::text,
        'collectorId', v_reported_collector_id,
        'collectorName', v_reported_collector_name,
        'collectorVerificationStatus', v_collector_status,
        'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
        'verifiedReviewerUserId', actor_id::text
      ))
    )
  );

  update public.voiceup_workspaces
  set data = data, updated_at = v_server_now
  where id = p_workspace_id;

  return jsonb_build_object(
    'code', 'approval_completed', 'blocking', false,
    'message', 'The review item was approved and exactly one supporter was created.',
    'reviewItemId', p_review_item_id,
    'supporterId', v_supporter_id
  );
end;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
