-- Residual FC09 collector closure + FC10 Field Collection communications & supporter activation.
-- Additive forward migration on top of 20261211150000; preserves existing FC07.2, FC08, FC09, CP1, CP2, Organise, and F03 contracts.

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Eligible Field Collection collector role contract across Organise, Coordinator Network, and CP2 delegation.
CREATE OR REPLACE FUNCTION public.voiceup_is_eligible_paper_collector_role(
  p_source text,
  p_role text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT CASE lower(coalesce(btrim(p_source), ''))
    WHEN 'organise_role_assignment' THEN lower(coalesce(btrim(p_role), '')) IN (
      'volunteer', 'coordinator', 'field_coordinator', 'ward_coordinator',
      'panchayat_coordinator', 'block_coordinator', 'district_coordinator',
      'state_coordinator', 'national_coordinator', 'field_officer',
      'campaign_admin', 'workspace_admin'
    )
    WHEN 'coordinator_campaign' THEN lower(coalesce(btrim(p_role), '')) IN (
      'national_coordinator', 'state_coordinator', 'district_coordinator',
      'block_coordinator', 'panchayat_coordinator', 'ward_coordinator', 'field_coordinator'
    )
    WHEN 'workspace_resource_member' THEN lower(coalesce(btrim(p_role), '')) IN (
      'field_officer', 'coordinator', 'volunteer', 'campaign_admin', 'workspace_admin'
    )
    ELSE false
  END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_is_eligible_paper_collector_role(text, text)
  FROM public, anon, authenticated;

-- Checks whether an Organise jurisdiction_path covers the paper document/supporter geography.
-- Supports both canonicalNodeId paths and normalized hierarchy label paths.
CREATE OR REPLACE FUNCTION public.voiceup_organise_jurisdiction_covers_paper(
  p_assignment_path text[],
  p_location_ref jsonb,
  p_supporter_fields jsonb,
  p_campaign jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_norm_assign text[];
  v_candidate_ids text[] := array[]::text[];
  v_candidate_labels text[] := array[]::text[];
  v_len integer;
  v_state text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'state', p_campaign ->> 'state')), ''));
  v_district text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'district', p_campaign ->> 'district')), ''));
  v_block text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'block', p_campaign ->> 'block')), ''));
  v_panchayat text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'panchayat', p_campaign ->> 'panchayat')), ''));
  v_country text := lower(nullif(btrim(coalesce(p_supporter_fields ->> 'country', p_campaign ->> 'country', 'India')), ''));
BEGIN
  IF p_assignment_path IS NULL OR cardinality(p_assignment_path) = 0 THEN
    RETURN false;
  END IF;

  SELECT coalesce(array_agg(lower(btrim(seg)) ORDER BY ord), array[]::text[])
  INTO v_norm_assign
  FROM unnest(p_assignment_path) WITH ORDINALITY AS t(seg, ord)
  WHERE nullif(btrim(seg), '') IS NOT NULL;

  v_len := cardinality(v_norm_assign);
  IF v_len = 0 THEN
    RETURN false;
  END IF;

  -- Global/national root assignment covers all locations inside campaign
  IF v_len = 1 AND v_norm_assign[1] IN ('global', 'all', 'national', 'india') THEN
    RETURN true;
  END IF;

  IF p_location_ref IS NOT NULL AND jsonb_typeof(p_location_ref) = 'object' THEN
    SELECT coalesce(array_agg(lower(btrim(entry ->> 'canonicalNodeId'))), array[]::text[]),
           coalesce(array_agg(lower(btrim(entry ->> 'labelSnapshot'))), array[]::text[])
    INTO v_candidate_ids, v_candidate_labels
    FROM (
      SELECT elem AS entry
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p_location_ref -> 'lineageSnapshot') = 'array'
          THEN p_location_ref -> 'lineageSnapshot' ELSE '[]'::jsonb END
      ) AS elem
      UNION ALL
      SELECT p_location_ref AS entry
    ) nodes;

    IF v_norm_assign <@ v_candidate_ids OR v_norm_assign <@ v_candidate_labels THEN
      RETURN true;
    END IF;
    -- Canonical location was provided explicitly and assignment path does not contain any ancestor/node match
    RETURN false;
  END IF;

  -- Fallback when campaign restriction is none and only text fields exist
  SELECT array_remove(array[v_country, v_state, v_district, v_block, v_panchayat], NULL)
  INTO v_candidate_labels;

  IF cardinality(v_candidate_labels) = 0 THEN
    RETURN true;
  END IF;

  -- Every segment in assignment path must appear in the paper supporter's hierarchy chain
  RETURN v_norm_assign <@ v_candidate_labels;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_organise_jurisdiction_covers_paper(text[], jsonb, jsonb, jsonb)
  FROM public, anon, authenticated;

-- Checks whether a coordinator geography node covers the paper document location.
CREATE OR REPLACE FUNCTION public.voiceup_coordinator_geography_covers_paper(
  p_geography_id uuid,
  p_workspace_id text,
  p_location_ref jsonb,
  p_supporter_fields jsonb,
  p_campaign jsonb
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_geo record;
  v_level text;
  v_expected_name text;
  v_candidate_names text[];
BEGIN
  IF p_geography_id IS NULL THEN
    RETURN true;
  END IF;

  SELECT geo.level, geo.normalized_name, geo.path, geo.active
  INTO v_geo
  FROM public.voiceup_coordinator_geographies geo
  WHERE geo.id = p_geography_id
    AND geo.workspace_id = p_workspace_id
    AND geo.active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  v_level := lower(coalesce(v_geo.level, ''));
  IF v_level = 'country' THEN
    RETURN true;
  END IF;

  IF p_location_ref IS NOT NULL AND jsonb_typeof(p_location_ref) = 'object' THEN
    SELECT coalesce(array_agg(lower(btrim(node ->> 'labelSnapshot'))), array[]::text[])
    INTO v_candidate_names
    FROM (
      SELECT elem AS node
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(p_location_ref -> 'lineageSnapshot') = 'array'
          THEN p_location_ref -> 'lineageSnapshot' ELSE '[]'::jsonb END
      ) elem
      UNION ALL
      SELECT p_location_ref AS node
    ) n
    WHERE lower(coalesce(node ->> 'level', '')) = v_level;

    IF cardinality(v_candidate_names) > 0 THEN
      RETURN lower(btrim(v_geo.normalized_name)) = ANY(v_candidate_names);
    END IF;
    RETURN false;
  END IF;

  v_expected_name := CASE v_level
    WHEN 'state' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'state', p_campaign ->> 'state')), ''))
    WHEN 'district' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'district', p_campaign ->> 'district')), ''))
    WHEN 'block' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'block', p_campaign ->> 'block')), ''))
    WHEN 'panchayat' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'panchayat', p_campaign ->> 'panchayat')), ''))
    WHEN 'ward' THEN lower(nullif(btrim(coalesce(p_supporter_fields ->> 'panchayat', p_supporter_fields ->> 'address', p_campaign ->> 'panchayat')), ''))
    ELSE NULL
  END;

  IF v_expected_name IS NULL THEN
    RETURN true;
  END IF;

  RETURN lower(btrim(v_geo.normalized_name)) = v_expected_name;
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_coordinator_geography_covers_paper(uuid, text, jsonb, jsonb, jsonb)
  FROM public, anon, authenticated;

-- Replace 4-arg collector resolver with full multi-claim conflict validation, eligible role +
-- jurisdiction verification, and explicit separation of authenticated collector vs reviewer-attested assignment.
DROP FUNCTION IF EXISTS public.voiceup_resolve_verified_paper_collector(text, text, jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.voiceup_resolve_verified_paper_collector(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_fields jsonb,
  p_review_payload jsonb,
  p_actor_user_id uuid DEFAULT auth.uid(),
  p_trusted_location jsonb DEFAULT NULL,
  p_campaign jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_assignment_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAssignmentId', p_review_payload ->> 'collectorAssignmentId')), '');
  v_account_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorAccountId', p_review_payload ->> 'collectorAccountId')), '');
  v_coordinator_text text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorCoordinatorId', p_review_payload ->> 'collectorCoordinatorId')), '');
  v_reported_collector_id text := nullif(btrim(coalesce(p_supporter_fields ->> 'collectorId', p_review_payload ->> 'collectorId')), '');
  v_uuid_pattern text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_has_claim boolean := (v_assignment_text IS NOT NULL OR v_account_text IS NOT NULL OR v_coordinator_text IS NOT NULL);

  v_assignment_id uuid;
  v_assign_account_id uuid;
  v_assign_user_id uuid;
  v_assign_role text;
  v_assign_path text[];

  v_coordinator_id uuid;
  v_coord_user_id uuid;
  v_coord_role text;
  v_coord_geo_id uuid;

  v_account_id uuid;
  v_account_user_id uuid;
  v_account_assign_id uuid;
  v_account_role text;
  v_account_source text;
  v_wrm_jurisdiction jsonb;

  v_resolved_account_id uuid;
  v_resolved_user_id uuid;
  v_resolved_source text;
  v_resolved_role text;
  v_resolved_assignment_id uuid;
  v_resolved_coordinator_id uuid;
  v_is_authenticated_collector boolean := false;
  v_verification_status text;
  v_proof_basis text;
BEGIN
  -- Also detect conflicting multi-source collector claims inside nested payload vs top-level
  IF (
    v_assignment_text IS NOT NULL
    AND p_supporter_fields ->> 'collectorAssignmentId' IS NOT NULL
    AND p_review_payload ->> 'collectorAssignmentId' IS NOT NULL
    AND lower(btrim(p_supporter_fields ->> 'collectorAssignmentId')) <> lower(btrim(p_review_payload ->> 'collectorAssignmentId'))
  ) OR (
    v_account_text IS NOT NULL
    AND p_supporter_fields ->> 'collectorAccountId' IS NOT NULL
    AND p_review_payload ->> 'collectorAccountId' IS NOT NULL
    AND lower(btrim(p_supporter_fields ->> 'collectorAccountId')) <> lower(btrim(p_review_payload ->> 'collectorAccountId'))
  ) OR (
    v_coordinator_text IS NOT NULL
    AND p_supporter_fields ->> 'collectorCoordinatorId' IS NOT NULL
    AND p_review_payload ->> 'collectorCoordinatorId' IS NOT NULL
    AND lower(btrim(p_supporter_fields ->> 'collectorCoordinatorId')) <> lower(btrim(p_review_payload ->> 'collectorCoordinatorId'))
  ) THEN
    RETURN jsonb_build_object(
      'claimed', true,
      'verified', false,
      'conflicting', true,
      'error', 'Conflicting collector identity claims supplied across review and supporter payloads.'
    );
  END IF;

  IF NOT v_has_claim THEN
    RETURN jsonb_build_object(
      'claimed', false,
      'verified', false,
      'authenticatedCollector', false,
      'verificationStatus', 'reported_unverified'
    );
  END IF;

  -- Evaluate ALL supplied collector claims instead of returning on the first match.
  IF v_assignment_text IS NOT NULL THEN
    IF v_assignment_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector assignment identifier.');
    END IF;
    v_assignment_id := v_assignment_text::uuid;

    SELECT assign.account_id, acc.auth_user_id, assign.role_id, assign.jurisdiction_path
    INTO v_assign_account_id, v_assign_user_id, v_assign_role, v_assign_path
    FROM public.voiceup_role_assignments assign
    JOIN public.voiceup_accounts acc ON acc.account_id = assign.account_id
    WHERE assign.assignment_id = v_assignment_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND acc.status = 'active'
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced Organise collector assignment is inactive or outside this campaign.');
    END IF;

    IF NOT public.voiceup_is_eligible_paper_collector_role('organise_role_assignment', v_assign_role) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced Organise assignment role is not eligible for Field Collection attribution.');
    END IF;

    IF NOT public.voiceup_organise_jurisdiction_covers_paper(v_assign_path, p_trusted_location, p_supporter_fields, p_campaign) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Collector assignment jurisdiction does not cover this paper document location.');
    END IF;
  END IF;

  IF v_coordinator_text IS NOT NULL THEN
    IF v_coordinator_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector coordinator identifier.');
    END IF;
    v_coordinator_id := v_coordinator_text::uuid;

    SELECT coord.auth_user_id, coord.role, coord.geography_id
    INTO v_coord_user_id, v_coord_role, v_coord_geo_id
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

    IF NOT FOUND THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced coordinator is not active and assigned to this campaign.');
    END IF;

    IF NOT public.voiceup_is_eligible_paper_collector_role('coordinator_campaign', v_coord_role) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced coordinator role is not eligible for Field Collection attribution.');
    END IF;

    IF NOT public.voiceup_coordinator_geography_covers_paper(v_coord_geo_id, p_workspace_id, p_trusted_location, p_supporter_fields, p_campaign) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Coordinator geography does not cover this paper document location.');
    END IF;
  END IF;

  IF v_account_text IS NOT NULL THEN
    IF v_account_text !~* v_uuid_pattern THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Invalid collector CP1 account identifier.');
    END IF;
    v_account_id := v_account_text::uuid;

    SELECT acc.auth_user_id
    INTO v_account_user_id
    FROM public.voiceup_accounts acc
    WHERE acc.account_id = v_account_id
      AND acc.status = 'active'
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced CP1 collector account is inactive or does not exist.');
    END IF;

    -- Prefer active eligible Organise campaign assignment matching this jurisdiction
    SELECT assign.assignment_id, assign.role_id, assign.jurisdiction_path
    INTO v_account_assign_id, v_account_role, v_assign_path
    FROM public.voiceup_role_assignments assign
    WHERE assign.account_id = v_account_id
      AND assign.tenant_id = p_workspace_id
      AND assign.workspace_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.status = 'active'
      AND public.voiceup_is_eligible_paper_collector_role('organise_role_assignment', assign.role_id)
      AND public.voiceup_organise_jurisdiction_covers_paper(assign.jurisdiction_path, p_trusted_location, p_supporter_fields, p_campaign)
    ORDER BY assign.approved_at DESC
    LIMIT 1;

    IF FOUND THEN
      v_account_source := 'organise_role_assignment';
    ELSE
      SELECT wrm.role, wrm.cp2_jurisdiction
      INTO v_account_role, v_wrm_jurisdiction
      FROM public.workspace_resource_members wrm
      WHERE wrm.user_id = v_account_user_id
        AND wrm.workspace_id = p_workspace_id
        AND wrm.application_key = 'voiceup'
        AND wrm.resource_type = 'campaign'
        AND wrm.resource_id = p_campaign_id
        AND wrm.active = true
        AND wrm.revoked_at IS NULL
        AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
        AND public.voiceup_is_eligible_paper_collector_role('workspace_resource_member', wrm.role)
        AND (
          wrm.cp2_jurisdiction IS NULL
          OR (p_trusted_location IS NOT NULL AND public.voiceup_cp2_jurisdiction_covers(wrm.cp2_jurisdiction, p_trusted_location))
        )
      LIMIT 1;

      IF FOUND THEN
        v_account_source := 'workspace_resource_member';
      ELSE
        -- Also allow an active linked coordinator row owned by this CP1 account's auth_user_id
        IF v_account_user_id IS NOT NULL THEN
          SELECT coord.id, coord.role
          INTO v_resolved_coordinator_id, v_account_role
          FROM public.voiceup_coordinators coord
          JOIN public.voiceup_coordinator_campaigns cc
            ON cc.coordinator_id = coord.id
           AND cc.workspace_id = coord.workspace_id
          WHERE coord.workspace_id = p_workspace_id
            AND coord.auth_user_id = v_account_user_id
            AND cc.campaign_id = p_campaign_id
            AND cc.active = true
            AND coord.status = 'active'
            AND coord.deleted_at IS NULL
            AND public.voiceup_is_eligible_paper_collector_role('coordinator_campaign', coord.role)
            AND public.voiceup_coordinator_geography_covers_paper(coord.geography_id, p_workspace_id, p_trusted_location, p_supporter_fields, p_campaign)
          LIMIT 1;
          IF FOUND THEN
            v_account_source := 'coordinator_campaign';
          END IF;
        END IF;
      END IF;
    END IF;

    IF v_account_source IS NULL THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'error', 'Referenced CP1 collector account has no eligible campaign role covering this jurisdiction.');
    END IF;
  END IF;

  -- Cross-claim identity conflict checks across assignment, coordinator, and CP1 account
  IF v_assignment_id IS NOT NULL AND v_account_id IS NOT NULL AND v_assign_account_id IS DISTINCT FROM v_account_id THEN
    RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Collector assignment belongs to a different CP1 account.');
  END IF;

  IF v_assignment_id IS NOT NULL AND v_coordinator_id IS NOT NULL THEN
    IF v_assign_user_id IS NULL OR v_coord_user_id IS NULL OR v_assign_user_id IS DISTINCT FROM v_coord_user_id THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Collector assignment and coordinator identifiers refer to different users.');
    END IF;
  END IF;

  IF v_coordinator_id IS NOT NULL AND v_account_id IS NOT NULL THEN
    IF v_coord_user_id IS NULL OR v_account_user_id IS NULL OR v_coord_user_id IS DISTINCT FROM v_account_user_id THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Coordinator and CP1 collector account refer to different users.');
    END IF;
  END IF;

  IF v_reported_collector_id IS NOT NULL AND v_reported_collector_id ~* v_uuid_pattern THEN
    IF (
      (v_assignment_id IS NOT NULL AND lower(v_reported_collector_id) <> lower(v_assignment_id::text))
      AND (v_account_id IS NOT NULL AND lower(v_reported_collector_id) <> lower(v_account_id::text))
      AND (v_coordinator_id IS NOT NULL AND lower(v_reported_collector_id) <> lower(v_coordinator_id::text))
    ) OR (
      v_assignment_id IS NOT NULL AND v_account_id IS NULL AND v_coordinator_id IS NULL
      AND lower(v_reported_collector_id) <> lower(v_assignment_id::text)
      AND lower(v_reported_collector_id) <> lower(coalesce(v_assign_account_id::text, ''))
    ) OR (
      v_coordinator_id IS NOT NULL AND v_assignment_id IS NULL AND v_account_id IS NULL
      AND lower(v_reported_collector_id) <> lower(v_coordinator_id::text)
    ) OR (
      v_account_id IS NOT NULL AND v_assignment_id IS NULL AND v_coordinator_id IS NULL
      AND lower(v_reported_collector_id) <> lower(v_account_id::text)
    ) THEN
      RETURN jsonb_build_object('claimed', true, 'verified', false, 'conflicting', true, 'error', 'Reported collector UUID conflicts with verified collector claims.');
    END IF;
  END IF;

  -- Consolidate verified identity & distinguish authenticated self-attribution vs reviewer-attested assignment
  IF v_assignment_id IS NOT NULL THEN
    v_resolved_source := 'organise_role_assignment';
    v_resolved_assignment_id := v_assignment_id;
    v_resolved_account_id := v_assign_account_id;
    v_resolved_user_id := v_assign_user_id;
    v_resolved_role := v_assign_role;
    v_resolved_coordinator_id := v_coordinator_id;
  ELSIF v_coordinator_id IS NOT NULL THEN
    v_resolved_source := 'coordinator_campaign';
    v_resolved_coordinator_id := v_coordinator_id;
    v_resolved_account_id := v_account_id;
    v_resolved_user_id := v_coord_user_id;
    v_resolved_role := v_coord_role;
  ELSE
    v_resolved_source := v_account_source;
    v_resolved_assignment_id := v_account_assign_id;
    v_resolved_account_id := v_account_id;
    v_resolved_user_id := v_account_user_id;
    v_resolved_role := v_account_role;
  END IF;

  v_is_authenticated_collector := (
    p_actor_user_id IS NOT NULL
    AND v_resolved_user_id IS NOT NULL
    AND v_resolved_user_id = p_actor_user_id
  );

  IF v_is_authenticated_collector THEN
    v_verification_status := 'verified_authenticated_collector';
    v_proof_basis := 'authenticated_actor_with_active_eligible_assignment';
  ELSE
    v_verification_status := 'reviewer_attested_collector_assignment';
    v_proof_basis := 'reviewer_attested_active_eligible_assignment_not_custody_proof';
  END IF;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'claimed', true,
    'verified', true,
    'conflicting', false,
    'authenticatedCollector', v_is_authenticated_collector,
    'verificationStatus', v_verification_status,
    'proofBasis', v_proof_basis,
    'source', v_resolved_source,
    'assignmentId', v_resolved_assignment_id::text,
    'coordinatorId', v_resolved_coordinator_id::text,
    'accountId', v_resolved_account_id::text,
    'authUserId', v_resolved_user_id::text,
    'role', v_resolved_role
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_resolve_verified_paper_collector(text, text, jsonb, jsonb, uuid, jsonb, jsonb)
  FROM public, anon, authenticated;

-- 2. FC10: Supporter Activation Grants & Durable Field Collection Communications Outbox

CREATE TABLE IF NOT EXISTS public.voiceup_paper_supporter_activation_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  approval_key text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  recognized_account_id uuid REFERENCES public.voiceup_accounts(account_id) ON DELETE SET NULL,
  recognized_auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  already_linked boolean NOT NULL DEFAULT false,
  requires_resigning boolean NOT NULL DEFAULT false CHECK (requires_resigning = false),
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'claimed', 'existing_account_recognized', 'expired', 'revoked')
  ),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  claimed_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, campaign_id, supporter_id)
);

CREATE INDEX IF NOT EXISTS voiceup_paper_activation_grants_scope_idx
  ON public.voiceup_paper_supporter_activation_grants (workspace_id, campaign_id, status, created_at DESC);

ALTER TABLE public.voiceup_paper_supporter_activation_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_paper_supporter_activation_grants FROM public, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.voiceup_field_collection_communication_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL REFERENCES public.voiceup_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  supporter_id text NOT NULL REFERENCES public.voiceup_scan_supporters(supporter_id) ON DELETE CASCADE,
  review_item_id text NOT NULL REFERENCES public.voiceup_scan_review_items(review_item_id) ON DELETE CASCADE,
  approval_key text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
  template_key text NOT NULL DEFAULT 'paper_support_confirmation',
  locale text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'hi', 'or')),
  destination_masked text NOT NULL,
  destination_hash text,
  activation_grant_id uuid REFERENCES public.voiceup_paper_supporter_activation_grants(id) ON DELETE SET NULL,
  existing_account_recognized boolean NOT NULL DEFAULT false,
  existing_account_id uuid REFERENCES public.voiceup_accounts(account_id) ON DELETE SET NULL,
  consent_version text NOT NULL,
  provider_ready boolean NOT NULL DEFAULT false,
  rendered_subject text,
  rendered_preview text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN (
      'queued',
      'blocked_no_consent',
      'blocked_provider_disabled',
      'blocked_invalid_destination',
      'sending',
      'sent',
      'delivered',
      'failed',
      'suppressed',
      'cancelled'
    )
  ),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at timestamptz,
  last_error_code text,
  last_error_message text,
  provider_message_id text,
  idempotency_key text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (workspace_id, campaign_id, supporter_id, channel, template_key)
);

CREATE INDEX IF NOT EXISTS voiceup_fc_outbox_scope_idx
  ON public.voiceup_field_collection_communication_outbox (workspace_id, campaign_id, status, created_at DESC);

ALTER TABLE public.voiceup_field_collection_communication_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.voiceup_field_collection_communication_outbox FROM public, anon, authenticated;

-- Safe non-mutating CP1 account recognition: recognizes an existing active verified phone/email
-- CP1 account without merging accounts or overwriting ownership.
CREATE OR REPLACE FUNCTION public.voiceup_recognize_existing_supporter_account(
  p_workspace_id text,
  p_campaign_id text,
  p_normalized_phone text,
  p_normalized_email text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone_account_id uuid;
  v_email_account_id uuid;
  v_account_id uuid;
  v_auth_user_id uuid;
  v_already_linked boolean := false;
  v_linked_supporter_id text;
BEGIN
  IF left(coalesce(p_normalized_phone, ''), 1) = '+' THEN
    SELECT acc.account_id
    INTO v_phone_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts acc ON acc.account_id = ident.account_id
    WHERE ident.identifier_kind = 'phone'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND acc.status = 'active'
      AND public.voiceup_normalize_public_phone(ident.normalized_value) = p_normalized_phone
    LIMIT 1;
  END IF;

  IF nullif(btrim(p_normalized_email), '') IS NOT NULL
     AND lower(btrim(p_normalized_email)) !~ '\.invalid$'
     AND lower(btrim(p_normalized_email)) !~ '@([a-z0-9-]+\.)*voiceup\.internal$' THEN
    SELECT acc.account_id
    INTO v_email_account_id
    FROM public.voiceup_account_identifiers ident
    JOIN public.voiceup_accounts acc ON acc.account_id = ident.account_id
    JOIN auth.users u ON u.id = acc.auth_user_id
    WHERE ident.identifier_kind = 'email'
      AND ident.active = true
      AND ident.verified_at IS NOT NULL
      AND acc.status = 'active'
      AND acc.referrer_account_id IS NULL
      AND u.deleted_at IS NULL
      AND u.email_confirmed_at IS NOT NULL
      AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_dependent_principal')::boolean, false)
      AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_internal_principal')::boolean, false)
      AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_admin_provisioned_unverified')::boolean, false)
      AND ident.normalized_value = lower(btrim(p_normalized_email))
    LIMIT 1;
  END IF;

  IF v_phone_account_id IS NOT NULL AND v_email_account_id IS NOT NULL AND v_phone_account_id <> v_email_account_id THEN
    RETURN jsonb_build_object(
      'recognized', false,
      'conflict', true,
      'alreadyLinked', false
    );
  END IF;

  v_account_id := coalesce(v_phone_account_id, v_email_account_id);
  IF v_account_id IS NULL THEN
    RETURN jsonb_build_object(
      'recognized', false,
      'conflict', false,
      'alreadyLinked', false
    );
  END IF;

  SELECT acc.auth_user_id
  INTO v_auth_user_id
  FROM public.voiceup_accounts acc
  WHERE acc.account_id = v_account_id
    AND acc.status = 'active'
  LIMIT 1;

  SELECT coalesce(
    (
      SELECT link.supporter_id
      FROM public.voiceup_account_supporter_links link
      WHERE link.workspace_id = p_workspace_id
        AND link.campaign_id = p_campaign_id
        AND link.account_id = v_account_id
      LIMIT 1
    ),
    (
      SELECT sa.supporter_id
      FROM public.voiceup_supporter_accounts sa
      WHERE sa.workspace_id = p_workspace_id
        AND sa.campaign_id = p_campaign_id
        AND v_auth_user_id IS NOT NULL
        AND sa.auth_user_id = v_auth_user_id
      LIMIT 1
    )
  ) INTO v_linked_supporter_id;

  v_already_linked := (v_linked_supporter_id IS NOT NULL);

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'recognized', true,
    'conflict', false,
    'accountId', v_account_id::text,
    'authUserId', v_auth_user_id::text,
    'alreadyLinked', v_already_linked,
    'linkedSupporterId', v_linked_supporter_id
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_recognize_existing_supporter_account(text, text, text, text)
  FROM public, anon, authenticated;

-- Renders multilingual (en / hi / or) campaign-specific paper supporter notification previews.
CREATE OR REPLACE FUNCTION public.voiceup_render_field_collection_message(
  p_channel text,
  p_locale text,
  p_campaign jsonb,
  p_supporter_name text,
  p_activation_url_preview text,
  p_existing_account boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_locale text := CASE WHEN lower(coalesce(p_locale, 'en')) IN ('en', 'hi', 'or') THEN lower(p_locale) ELSE 'en' END;
  v_title text := coalesce(
    nullif(btrim(p_campaign #>> array['localizedContent', v_locale, 'title']), ''),
    nullif(btrim(p_campaign ->> 'title'), ''),
    'VoiceUp Campaign'
  );
  v_custom_tpl text;
  v_custom_subject text;
  v_default_body text;
  v_default_subject text;
BEGIN
  v_custom_tpl := CASE p_channel
    WHEN 'email' THEN nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'emailBody']), '')
    WHEN 'whatsapp' THEN nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'whatsapp']), '')
    ELSE nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'sms']), '')
  END;

  v_custom_subject := nullif(btrim(p_campaign #>> array['fieldCollectionCommunicationConfig', 'templates', v_locale, 'emailSubject']), '');

  v_default_body := CASE v_locale
    WHEN 'hi' THEN CASE WHEN p_existing_account
      THEN 'VoiceUp: {campaignName} के लिए आपका कागज़ी समर्थन स्वीकृत हो गया है। दोबारा हस्ताक्षर किए बिना अपने मौजूदा VoiceUp खाते से इसे जोड़ने के लिए खोलें: {activationUrl}'
      ELSE 'VoiceUp: {campaignName} के लिए आपका कागज़ी समर्थन दर्ज हो गया है। दोबारा हस्ताक्षर किए बिना अपनी स्थिति देखने के लिए खोलें: {activationUrl}' END
    WHEN 'or' THEN CASE WHEN p_existing_account
      THEN 'VoiceUp: {campaignName} ପାଇଁ ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ଅନୁମୋଦିତ ହୋଇଛି। ପୁଣି ସାଇନ୍ ନକରି ଆପଣଙ୍କ ବିଦ୍ୟମାନ VoiceUp ଆକାଉଣ୍ଟରେ ଦେଖିବା ପାଇଁ ଖୋଲନ୍ତୁ: {activationUrl}'
      ELSE 'VoiceUp: {campaignName} ପାଇଁ ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ରେକର୍ଡ ହୋଇଛି। ପୁଣି ସାଇନ୍ ନକରି ସ୍ଥିତି ଦେଖିବା ପାଇଁ ଖୋଲନ୍ତୁ: {activationUrl}' END
    ELSE CASE WHEN p_existing_account
      THEN 'VoiceUp: Your paper support for {campaignName} is approved. Open to view with your existing account without signing again: {activationUrl}'
      ELSE 'VoiceUp: Your paper support for {campaignName} has been recorded. Confirm and activate without signing again: {activationUrl}' END
  END;

  v_default_subject := CASE v_locale
    WHEN 'hi' THEN '{campaignName} — समर्थन पुष्टि और खाता सक्रियण'
    WHEN 'or' THEN '{campaignName} — ସମର୍ଥନ ନିଶ୍ଚିତକରଣ ଏବଂ ଆକାଉଣ୍ଟ ସକ୍ରିୟକରଣ'
    ELSE '{campaignName} — Support Confirmation & Account Access'
  END;

  v_custom_tpl := coalesce(v_custom_tpl, v_default_body);
  v_custom_tpl := replace(replace(replace(
    v_custom_tpl,
    '{campaignName}', v_title),
    '{supporterName}', coalesce(nullif(btrim(p_supporter_name), ''), 'Supporter')),
    '{confirmationUrl}', coalesce(p_activation_url_preview, '')
  );
  v_custom_tpl := replace(v_custom_tpl, '{activationUrl}', coalesce(p_activation_url_preview, ''));

  v_custom_subject := replace(replace(
    coalesce(v_custom_subject, v_default_subject),
    '{campaignName}', v_title),
    '{supporterName}', coalesce(nullif(btrim(p_supporter_name), ''), 'Supporter')
  );

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'locale', v_locale,
    'subject', CASE WHEN p_channel = 'email' THEN v_custom_subject ELSE NULL END,
    'body', v_custom_tpl
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_render_field_collection_message(text, text, jsonb, text, text, boolean)
  FROM public, anon, authenticated;

-- Enqueue post-commit supporter activation & multi-channel outbox items inside committed approval transaction.
-- Never creates notifications for unapproved or blocked supporters; disabled paid providers remain disabled by default.
CREATE OR REPLACE FUNCTION public.voiceup_enqueue_field_collection_communications(
  p_workspace_id text,
  p_campaign_id text,
  p_supporter_id text,
  p_review_item_id text,
  p_approval_key text,
  p_campaign jsonb,
  p_supporter_payload jsonb,
  p_consent jsonb,
  p_actor_user_id uuid,
  p_origin text DEFAULT 'https://voiceup.live'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_comm_cfg jsonb := coalesce(p_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  v_provider_cfg jsonb := coalesce(v_comm_cfg -> 'providerReadiness', '{}'::jsonb);
  v_recognition jsonb;
  v_recognized boolean := false;
  v_recognized_account_id uuid;
  v_recognized_auth_user_id uuid;
  v_already_linked boolean := false;
  v_token text;
  v_token_hash text;
  v_grant_id uuid;
  v_grant_issued boolean := false;
  v_origin text := coalesce(nullif(regexp_replace(btrim(coalesce(p_origin, '')), '/+$', ''), ''), 'https://voiceup.live');
  v_slug text := nullif(btrim(p_campaign ->> 'slug'), '');
  v_preview_url text;
  v_locale text;
  v_consent_version text := coalesce(nullif(btrim(p_supporter_payload ->> 'consentVersion'), ''), 'consent-v1-unknown');
  v_no_ongoing boolean := coalesce((p_supporter_payload ->> 'noOngoingCommunications')::boolean, false);
  v_paper_consent boolean := coalesce((p_supporter_payload ->> 'paperConsentRecorded')::boolean, false);
  v_sms_consent boolean := coalesce((p_supporter_payload ->> 'smsConsent')::boolean, false);
  v_wa_consent boolean := coalesce((p_supporter_payload ->> 'whatsappConsent')::boolean, false);
  v_email text := public.voiceup_normalize_universal_identifier('email', p_supporter_payload ->> 'email');
  v_phone text := public.voiceup_normalize_public_phone(coalesce(p_supporter_payload ->> 'canonicalPhone', p_supporter_payload ->> 'phone'));
  v_channels text[] := array['sms', 'whatsapp', 'email'];
  v_channel text;
  v_channel_enabled boolean;
  v_provider_ready boolean;
  v_has_consent boolean;
  v_valid_dest boolean;
  v_dest_masked text;
  v_dest_hash text;
  v_status text;
  v_err_code text;
  v_err_msg text;
  v_idempotency_key text;
  v_rendered jsonb;
  v_queued_count integer := 0;
  v_blocked_count integer := 0;
BEGIN
  IF v_origin !~* '^https?://' THEN
    v_origin := 'https://voiceup.live';
  END IF;

  -- Strictly verify supporter already exists in committed voiceup_scan_supporters table
  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = p_supporter_id
    AND s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('enqueued', false, 'reason', 'supporter_not_committed');
  END IF;

  v_locale := CASE
    WHEN lower(coalesce(p_supporter_payload ->> 'languagePreference', '')) IN ('en', 'hi', 'or')
      THEN lower(p_supporter_payload ->> 'languagePreference')
    ELSE 'en'
  END;

  v_recognition := public.voiceup_recognize_existing_supporter_account(
    p_workspace_id,
    p_campaign_id,
    v_phone,
    v_email
  );
  v_recognized := coalesce((v_recognition ->> 'recognized')::boolean, false);
  v_already_linked := coalesce((v_recognition ->> 'alreadyLinked')::boolean, false);
  IF v_recognition ->> 'accountId' ~* '^[0-9a-f-]{36}$' THEN
    v_recognized_account_id := (v_recognition ->> 'accountId')::uuid;
  END IF;
  IF v_recognition ->> 'authUserId' ~* '^[0-9a-f-]{36}$' THEN
    v_recognized_auth_user_id := (v_recognition ->> 'authUserId')::uuid;
  END IF;

  SELECT id INTO v_grant_id
  FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.workspace_id = p_workspace_id
    AND g.campaign_id = p_campaign_id
    AND g.supporter_id = p_supporter_id
  LIMIT 1;

  IF NOT FOUND THEN
    v_token := 'vupac_' || encode(gen_random_bytes(32), 'hex');
    v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
    INSERT INTO public.voiceup_paper_supporter_activation_grants (
      workspace_id, campaign_id, supporter_id, approval_key, token_hash,
      recognized_account_id, recognized_auth_user_id, already_linked,
      requires_resigning, status, expires_at
    ) VALUES (
      p_workspace_id, p_campaign_id, p_supporter_id, p_approval_key, v_token_hash,
      v_recognized_account_id, v_recognized_auth_user_id, v_already_linked,
      false,
      CASE WHEN v_already_linked THEN 'existing_account_recognized' ELSE 'active' END,
      v_now + interval '30 days'
    )
    ON CONFLICT (workspace_id, campaign_id, supporter_id) DO NOTHING
    RETURNING id INTO v_grant_id;

    IF v_grant_id IS NOT NULL THEN
      v_grant_issued := true;
    ELSE
      SELECT id INTO v_grant_id
      FROM public.voiceup_paper_supporter_activation_grants g
      WHERE g.workspace_id = p_workspace_id
        AND g.campaign_id = p_campaign_id
        AND g.supporter_id = p_supporter_id
      LIMIT 1;
      v_token := NULL;
    END IF;
  END IF;

  v_preview_url := CASE
    WHEN v_slug IS NOT NULL THEN v_origin || '/c/' || v_slug || '?confirm=<opaque-one-time-token>'
    ELSE v_origin || '/account?confirm=<opaque-one-time-token>'
  END;

  FOREACH v_channel IN ARRAY v_channels LOOP
    v_channel_enabled := CASE v_channel
      WHEN 'sms' THEN coalesce((v_comm_cfg ->> 'smsEnabled')::boolean, false)
      WHEN 'whatsapp' THEN coalesce((v_comm_cfg ->> 'whatsappEnabled')::boolean, false)
      WHEN 'email' THEN coalesce((v_comm_cfg ->> 'emailEnabled')::boolean, false)
      ELSE false
    END;

    -- Disabled paid providers remain disabled by default unless explicitly ready.
    v_provider_ready := coalesce((v_provider_cfg ->> v_channel)::boolean, false);

    IF NOT v_channel_enabled AND v_channel IN ('sms', 'whatsapp') THEN
      -- Check if supporter explicitly opted in via SMS/WhatsApp while provider disabled
      IF NOT ((v_channel = 'sms' AND v_sms_consent) OR (v_channel = 'whatsapp' AND v_wa_consent)) THEN
        CONTINUE;
      END IF;
    ELSIF NOT v_channel_enabled AND v_channel = 'email' THEN
      CONTINUE;
    END IF;

    v_has_consent := v_paper_consent AND NOT v_no_ongoing AND CASE v_channel
      WHEN 'sms' THEN v_sms_consent
      WHEN 'whatsapp' THEN v_wa_consent
      WHEN 'email' THEN true
      ELSE false
    END;

    IF v_channel IN ('sms', 'whatsapp') THEN
      v_valid_dest := (v_phone IS NOT NULL AND length(regexp_replace(v_phone, '[^0-9]', '', 'g')) >= 10);
      v_dest_masked := CASE
        WHEN v_phone IS NULL THEN 'missing'
        ELSE repeat('*', greatest(0, length(v_phone) - 4)) || right(v_phone, 4)
      END;
      v_dest_hash := CASE WHEN v_phone IS NULL THEN NULL ELSE encode(digest(v_phone, 'sha256'), 'hex') END;
    ELSE
      v_valid_dest := (v_email IS NOT NULL AND v_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$');
      v_dest_masked := CASE
        WHEN v_email IS NULL THEN 'missing'
        ELSE left(split_part(v_email, '@', 1), 1) || '***@' || split_part(v_email, '@', 2)
      END;
      v_dest_hash := CASE WHEN v_email IS NULL THEN NULL ELSE encode(digest(v_email, 'sha256'), 'hex') END;
    END IF;

    IF NOT v_has_consent THEN
      v_status := 'blocked_no_consent';
      v_err_code := 'consent_not_granted';
      v_err_msg := 'Supporter did not opt into this communication channel or opted out of ongoing updates.';
    ELSIF NOT v_valid_dest THEN
      v_status := 'blocked_invalid_destination';
      v_err_code := 'invalid_destination';
      v_err_msg := 'Missing or invalid communication destination.';
    ELSIF NOT v_channel_enabled OR NOT v_provider_ready THEN
      v_status := 'blocked_provider_disabled';
      v_err_code := 'provider_disabled';
      v_err_msg := 'Channel provider is disabled by default configuration.';
    ELSE
      v_status := 'queued';
      v_err_code := NULL;
      v_err_msg := NULL;
    END IF;

    v_idempotency_key := public.voiceup_identity_key(
      'fc10-outbox-v1',
      array[p_workspace_id, p_campaign_id, p_supporter_id, v_channel, 'paper_support_confirmation']
    );

    v_rendered := public.voiceup_render_field_collection_message(
      v_channel,
      v_locale,
      p_campaign,
      coalesce(p_supporter_payload ->> 'name', 'Supporter'),
      v_preview_url,
      v_recognized
    );

    INSERT INTO public.voiceup_field_collection_communication_outbox (
      workspace_id, campaign_id, supporter_id, review_item_id, approval_key,
      channel, template_key, locale, destination_masked, destination_hash,
      activation_grant_id, existing_account_recognized, existing_account_id,
      consent_version, provider_ready, rendered_subject, rendered_preview,
      status, last_error_code, last_error_message, idempotency_key, created_by
    ) VALUES (
      p_workspace_id, p_campaign_id, p_supporter_id, p_review_item_id, p_approval_key,
      v_channel, 'paper_support_confirmation', v_locale, v_dest_masked, v_dest_hash,
      v_grant_id, v_recognized, v_recognized_account_id,
      v_consent_version, v_provider_ready, v_rendered ->> 'subject', v_rendered ->> 'body',
      v_status, v_err_code, v_err_msg, v_idempotency_key, p_actor_user_id
    )
    ON CONFLICT (workspace_id, campaign_id, supporter_id, channel, template_key) DO NOTHING;

    IF FOUND THEN
      IF v_status = 'queued' THEN
        v_queued_count := v_queued_count + 1;
      ELSE
        v_blocked_count := v_blocked_count + 1;
      END IF;

      INSERT INTO public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) VALUES (
        p_actor_user_id, p_workspace_id, p_campaign_id, p_review_item_id, p_supporter_id,
        p_approval_key, v_supporter.source_row_fingerprint,
        CASE WHEN v_status = 'queued' THEN 'notification_queued' ELSE 'notification_blocked' END,
        jsonb_build_object(
          'id', gen_random_uuid()::text,
          'action', CASE WHEN v_status = 'queued' THEN 'scan.notification_queued' ELSE 'scan.notification_blocked' END,
          'actor', p_actor_user_id::text,
          'campaignId', p_campaign_id,
          'description', CASE WHEN v_status = 'queued'
            THEN 'Queued durable paper supporter confirmation notification after committed approval.'
            ELSE coalesce(v_err_msg, 'Paper supporter confirmation was suppressed by policy or consent.') END,
          'createdAt', v_now,
          'metadata', jsonb_strip_nulls(jsonb_build_object(
            'workspaceId', p_workspace_id,
            'supporterId', p_supporter_id,
            'channel', v_channel,
            'locale', v_locale,
            'status', v_status,
            'errorCode', v_err_code,
            'consentVersion', v_consent_version,
            'existingAccountRecognized', v_recognized,
            'activationGrantId', v_grant_id::text
          ))
        )
      );
    END IF;
  END LOOP;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'enqueued', true,
    'activationGrantId', v_grant_id::text,
    'activationToken', CASE WHEN v_grant_issued THEN v_token ELSE NULL END,
    'existingAccountRecognized', v_recognized,
    'existingAccountId', v_recognized_account_id::text,
    'alreadyLinked', v_already_linked,
    'requiresReSigning', false,
    'queuedCount', v_queued_count,
    'blockedCount', v_blocked_count
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_enqueue_field_collection_communications(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, text)
  FROM public, anon, authenticated;

-- Update approve_voiceup_scan_review_item to invoke the closed residual FC09 collector attribution
-- resolver AND trigger FC10 communications & activation ONLY after committed supporter persistence.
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
  p_consent jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
declare
  actor_id uuid := auth.uid();
  v_server_now timestamptz := now();
  workspace_state jsonb;
  v_campaign jsonb;
  v_consent_config jsonb;
  v_require_explicit_consent boolean;
  v_require_purpose boolean;
  v_require_collector boolean;
  v_require_verified_collector boolean;
  v_require_version_match boolean;
  v_allow_sms boolean;
  v_allow_whatsapp boolean;
  v_consent_text_snapshot text;
  v_consent_version text;
  v_client_consent_version text;
  v_reported_capture_at text;
  v_consent_purpose text;
  v_consent_captured_by text;
  v_reported_collector_id text;
  v_reported_collector_name text;
  v_collector_resolution jsonb;
  v_collector_verified boolean := false;
  v_collector_authenticated boolean := false;
  v_collector_status text;
  v_collector_attribution jsonb;
  v_jurisdiction_check jsonb;
  v_trusted_location jsonb;
  v_evidence_path text;
  v_effective_no_ongoing boolean;
  v_effective_sms boolean;
  v_effective_whatsapp boolean;
  v_prior_history jsonb;
  v_history_entry jsonb;
  v_next_history jsonb;
  v_structured_consent jsonb;
  v_sanitized_consent_input jsonb;
  workspace_review_payload jsonb;
  existing_ledger public.voiceup_scan_approval_ledger%rowtype;
  review public.voiceup_scan_review_items%rowtype;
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
  v_comm_result jsonb;
begin
  if actor_id is null or not public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) then
    return jsonb_build_object(
      'code', 'unauthorized', 'blocking', true,
      'message', 'You are not authorized to approve this Field Collection review item.',
      'reviewItemId', p_review_item_id
    );
  end if;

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
        'description', 'Repeated Field Collection approval returned the existing supporter without duplicate notifications.',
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

  -- Validate canonical location FIRST so collector jurisdiction validation uses trusted canonical node.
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

  -- Resolve collector using eligible role + jurisdiction checks, conflict rejection,
  -- and explicit authenticated vs reviewer-attested distinction.
  v_collector_resolution := public.voiceup_resolve_verified_paper_collector(
    p_workspace_id,
    p_campaign_id,
    v_sanitized_fields,
    v_sanitized_review_payload,
    actor_id,
    v_trusted_location,
    v_campaign
  );
  v_collector_verified := coalesce((v_collector_resolution ->> 'verified')::boolean, false);
  v_collector_authenticated := coalesce((v_collector_resolution ->> 'authenticatedCollector')::boolean, false);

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
    v_safe_message := 'An eligible active campaign collector assignment covering this jurisdiction is required before approval.';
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

  -- Untrusted client identity hints for duplicate/conflict protection ONLY.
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

  -- Duplicate checks preserved verbatim (verified account hints, canonical mobile, verified email, dependent participations)
  if v_hint_account_id is not null and v_phone_owner_account_id is null and v_email_owner_account_id is null then
    select coalesce(
      (select link.supporter_id from public.voiceup_account_supporter_links link
       where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and link.account_id = v_hint_account_id limit 1),
      (select sa.supporter_id from public.voiceup_supporter_accounts sa
       join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
       where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.account_id = v_hint_account_id and account.status = 'active' limit 1),
      (select dp.canonical_supporter_id from public.voiceup_dependent_participations dp
       where dp.workspace_id = p_workspace_id and dp.campaign_id = p_campaign_id and dp.account_id = v_hint_account_id and dp.canonical_supporter_id is not null limit 1),
      (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
       where signer ->> 'campaignId' = p_campaign_id and (lower(nullif(btrim(signer ->> 'accountId'), '')) = v_hint_account_id::text or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_hint_account_id::text) limit 1)
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'verified_account_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'verified_account_duplicate_blocked', 'blocking', true, 'message', 'A supporter for this verified account already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
    v_duplicate_supporter_id := null;
  end if;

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
        (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
         where signer ->> 'campaignId' = p_campaign_id and public.voiceup_signer_phone_key(signer) = v_normalized_phone limit 1),
        (select link.supporter_id from public.voiceup_account_supporter_links link join public.voiceup_accounts account on account.account_id = link.account_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
         where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'phone' and ident.active = true and ident.verified_at is not null and left(v_normalized_phone, 1) = '+' and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone limit 1),
        (select sa.supporter_id from public.voiceup_supporter_accounts sa join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
         where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'phone' and ident.active = true and ident.verified_at is not null and left(v_normalized_phone, 1) = '+' and public.voiceup_normalize_public_phone(ident.normalized_value) = v_normalized_phone limit 1)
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
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified phone duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'exact_phone_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'exact_phone_duplicate_blocked', 'blocking', true, 'message', 'A supporter with this verified phone already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
  end if;

  if v_normalized_email is not null then
    select coalesce(
      (select link.supporter_id from public.voiceup_account_supporter_links link join public.voiceup_accounts account on account.account_id = link.account_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
       where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'email' and ident.active = true and ident.verified_at is not null and ident.normalized_value = v_normalized_email limit 1),
      (select sa.supporter_id from public.voiceup_supporter_accounts sa join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
       where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.status = 'active' and ident.identifier_kind = 'email' and ident.active = true and ident.verified_at is not null and ident.normalized_value = v_normalized_email limit 1),
      (select dp.canonical_supporter_id from public.voiceup_dependent_participations dp
       where dp.workspace_id = p_workspace_id and dp.campaign_id = p_campaign_id and v_email_owner_account_id is not null and dp.account_id = v_email_owner_account_id and dp.canonical_supporter_id is not null limit 1),
      (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
       where signer ->> 'campaignId' = p_campaign_id and public.voiceup_normalize_universal_identifier('email', signer ->> 'email') = v_normalized_email
         and (coalesce(signer ->> 'emailOwnershipVerified', 'false') = 'true'
           or exists (select 1 from public.voiceup_accounts account join public.voiceup_account_identifiers ident on ident.account_id = account.account_id
             where account.status = 'active' and ident.identifier_kind = 'email' and ident.active = true and ident.verified_at is not null and ident.normalized_value = v_normalized_email
               and (account.account_id::text = lower(nullif(btrim(signer ->> 'accountId'), '')) or account.account_id::text = lower(nullif(btrim(signer ->> 'dependentAccountId'), ''))))) limit 1)
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_email_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified email duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'verified_email_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'verified_email_duplicate_blocked', 'blocking', true, 'message', 'A supporter with this verified email already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
  end if;

  if v_trusted_account_id is not null then
    select coalesce(
      (select link.supporter_id from public.voiceup_account_supporter_links link
       where link.workspace_id = p_workspace_id and link.campaign_id = p_campaign_id and link.account_id = v_trusted_account_id limit 1),
      (select sa.supporter_id from public.voiceup_supporter_accounts sa
       join public.voiceup_accounts account on account.auth_user_id = sa.auth_user_id
       where sa.workspace_id = p_workspace_id and sa.campaign_id = p_campaign_id and account.account_id = v_trusted_account_id and account.status = 'active' limit 1),
      (select dp.canonical_supporter_id from public.voiceup_dependent_participations dp
       where dp.workspace_id = p_workspace_id and dp.campaign_id = p_campaign_id and dp.account_id = v_trusted_account_id and dp.canonical_supporter_id is not null limit 1),
      (select signer ->> 'id' from jsonb_array_elements(case when jsonb_typeof(workspace_state -> 'signers') = 'array' then workspace_state -> 'signers' else '[]'::jsonb end) signer
       where signer ->> 'campaignId' = p_campaign_id and (lower(nullif(btrim(signer ->> 'accountId'), '')) = v_trusted_account_id::text or lower(nullif(btrim(signer ->> 'dependentAccountId'), '')) = v_trusted_account_id::text) limit 1)
    ) into v_duplicate_supporter_id;

    if v_duplicate_supporter_id is not null then
      insert into public.voiceup_field_collection_audit (
        actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
        approval_key, source_row_fingerprint, result_code, audit_payload
      ) values (
        actor_id, p_workspace_id, p_campaign_id, p_review_item_id, v_duplicate_supporter_id,
        p_approval_key, p_source_row_fingerprint, 'verified_account_duplicate_blocked',
        jsonb_build_object(
          'id', gen_random_uuid()::text, 'action', 'scan.duplicate_blocked', 'actor', actor_id::text,
          'campaignId', p_campaign_id, 'description', 'A verified account duplicate was blocked during Field Collection approval.',
          'createdAt', v_server_now,
          'metadata', jsonb_build_object('workspaceId', p_workspace_id, 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id, 'approvalKey', p_approval_key, 'sourceRowFingerprint', p_source_row_fingerprint, 'resultCode', 'verified_account_duplicate_blocked')
        )
      );
      return jsonb_build_object('code', 'verified_account_duplicate_blocked', 'blocking', true, 'message', 'A supporter for this verified account already exists in this campaign.', 'reviewItemId', p_review_item_id, 'matchedSupporterId', v_duplicate_supporter_id);
    end if;
  end if;

  v_supporter_identity_key := case
    when v_normalized_phone is not null then public.voiceup_identity_key('voiceup-supporter-phone-v1', array[p_workspace_id, p_campaign_id, v_normalized_phone])
    when v_normalized_email is not null then public.voiceup_identity_key('voiceup-supporter-email-v1', array[p_workspace_id, p_campaign_id, v_normalized_email])
    else public.voiceup_identity_key('voiceup-supporter-source-name-v1', array[p_workspace_id, p_campaign_id, v_normalized_name, p_source_row_fingerprint])
  end;

  v_collector_status := coalesce(
    nullif(v_collector_resolution ->> 'verificationStatus', ''),
    'reported_unverified'
  );
  v_collector_attribution := jsonb_strip_nulls(jsonb_build_object(
    'verificationStatus', v_collector_status,
    'authenticatedCollector', v_collector_authenticated,
    'proofBasis', v_collector_resolution ->> 'proofBasis',
    'reportedCollectorId', v_reported_collector_id,
    'reportedCollectorName', v_reported_collector_name,
    'verifiedCollectorAccountId', case when v_collector_verified then v_collector_resolution ->> 'accountId' else null end,
    'verifiedCollectorAssignmentId', case when v_collector_verified then v_collector_resolution ->> 'assignmentId' else null end,
    'verifiedCollectorCoordinatorId', case when v_collector_verified then v_collector_resolution ->> 'coordinatorId' else null end,
    'verifiedCollectorUserId', case when v_collector_verified then v_collector_resolution ->> 'authUserId' else null end,
    'verifiedSource', case when v_collector_verified then v_collector_resolution ->> 'source' else null end,
    'verifiedRole', case when v_collector_verified then v_collector_resolution ->> 'role' else null end,
    'verifiedAt', case when v_collector_verified then v_server_now::text else null end
  ));

  v_effective_no_ongoing := coalesce((p_consent ->> 'noOngoingCommunications')::boolean, false);
  v_effective_sms := (not v_effective_no_ongoing) and v_allow_sms and coalesce((p_consent ->> 'smsConsent')::boolean, false);
  v_effective_whatsapp := (not v_effective_no_ongoing) and v_allow_whatsapp and coalesce((p_consent ->> 'whatsappConsent')::boolean, false);
  v_reported_capture_at := nullif(btrim(p_consent ->> 'consentCapturedAt'), '');
  v_consent_captured_by := coalesce(nullif(btrim(p_consent ->> 'consentCapturedBy'), ''), v_reported_collector_name, v_reported_collector_id, actor_id::text);

  v_prior_history := case when jsonb_typeof(review.consent -> 'consentHistory') = 'array' then review.consent -> 'consentHistory' else '[]'::jsonb end;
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
      'existingAccountRecognized', v_trusted_account_id is not null,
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
      'verifiedCollectorAccountId', case when v_collector_authenticated then v_collector_resolution ->> 'accountId' else null end,
      'verifiedCollectorUserId', case when v_collector_authenticated then v_collector_resolution ->> 'authUserId' else null end,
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
        'verifiedCollectorAccountId', case when v_collector_authenticated then v_collector_resolution ->> 'accountId' else null end,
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

  -- 1. Commit authoritative supporter row first
  insert into public.voiceup_scan_supporters (
    supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint,
    supporter_identity_key, normalized_name, normalized_email, normalized_phone,
    raw_fields, supporter_payload
  ) values (
    v_supporter_id, p_workspace_id, p_campaign_id, p_review_item_id, p_source_row_fingerprint,
    v_supporter_identity_key, v_normalized_name, v_normalized_email, v_normalized_phone,
    v_sanitized_fields, v_supporter_payload
  );

  -- 2. Mark review item approved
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

  -- 3. Insert idempotent approval ledger
  insert into public.voiceup_scan_approval_ledger (
    approval_key, review_item_id, workspace_id, campaign_id, source_row_fingerprint,
    supporter_id, actor_user_id, duplicate_decision, result_status
  ) values (
    p_approval_key, p_review_item_id, p_workspace_id, p_campaign_id, p_source_row_fingerprint,
    v_supporter_id, actor_id, 'no_duplicate', 'approval_completed'
  );

  -- 4. Insert approval audit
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
        'verifiedCollectorAccountId', case when v_collector_authenticated then v_collector_resolution ->> 'accountId' else null end,
        'verifiedReviewerUserId', actor_id::text
      ))
    )
  );

  -- 5. ONLY after committed supporter persistence & ledger commit, trigger supporter activation grant
  --    and policy/consent-governed durable outbox communications.
  v_comm_result := public.voiceup_enqueue_field_collection_communications(
    p_workspace_id,
    p_campaign_id,
    v_supporter_id,
    p_review_item_id,
    p_approval_key,
    v_campaign,
    v_supporter_payload,
    v_structured_consent,
    actor_id,
    coalesce(nullif(btrim(p_review_payload ->> 'publicOrigin'), ''), 'https://voiceup.live')
  );

  update public.voiceup_workspaces
  set data = data, updated_at = v_server_now
  where id = p_workspace_id;

  return jsonb_strip_nulls(jsonb_build_object(
    'code', 'approval_completed', 'blocking', false,
    'message', 'The review item was approved and exactly one supporter was created.',
    'reviewItemId', p_review_item_id,
    'supporterId', v_supporter_id,
    'collectorVerificationStatus', v_collector_status,
    'activationGrantId', v_comm_result ->> 'activationGrantId',
    'activationToken', v_comm_result ->> 'activationToken',
    'existingAccountRecognized', coalesce((v_comm_result ->> 'existingAccountRecognized')::boolean, false),
    'alreadyLinked', coalesce((v_comm_result ->> 'alreadyLinked')::boolean, false),
    'requiresReSigning', false,
    'queuedNotifications', coalesce((v_comm_result ->> 'queuedCount')::integer, 0),
    'blockedNotifications', coalesce((v_comm_result ->> 'blockedCount')::integer, 0)
  ));
end;
$$;

-- Authorized campaign reviewer listing of durable outbox & activation readiness (masked only, zero raw PII tokens).
CREATE OR REPLACE FUNCTION public.voiceup_list_field_collection_communications(
  p_workspace_id text,
  p_campaign_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor_id uuid := auth.uid();
  v_items jsonb;
BEGIN
  IF actor_id IS NULL OR NOT public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection communications access.';
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', o.id::text,
    'workspaceId', o.workspace_id,
    'campaignId', o.campaign_id,
    'supporterId', o.supporter_id,
    'reviewItemId', o.review_item_id,
    'channel', o.channel,
    'templateKey', o.template_key,
    'locale', o.locale,
    'destinationMasked', o.destination_masked,
    'status', o.status,
    'attemptCount', o.attempt_count,
    'maxAttempts', o.max_attempts,
    'providerReady', o.provider_ready,
    'existingAccountRecognized', o.existing_account_recognized,
    'consentVersion', o.consent_version,
    'renderedSubject', o.rendered_subject,
    'renderedPreview', o.rendered_preview,
    'lastErrorCode', o.last_error_code,
    'lastErrorMessage', o.last_error_message,
    'providerMessageId', o.provider_message_id,
    'createdAt', o.created_at,
    'updatedAt', o.updated_at,
    'sentAt', o.sent_at
  )) ORDER BY o.created_at DESC), '[]'::jsonb)
  INTO v_items
  FROM public.voiceup_field_collection_communication_outbox o
  WHERE o.workspace_id = p_workspace_id
    AND o.campaign_id = p_campaign_id;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_list_field_collection_communications(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_list_field_collection_communications(text, text) TO authenticated;

-- Reviewer retry for failed / provider-disabled outbox records: re-validates policy, consent & provider readiness.
CREATE OR REPLACE FUNCTION public.voiceup_retry_field_collection_notification(
  p_workspace_id text,
  p_campaign_id text,
  p_outbox_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  actor_id uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.voiceup_field_collection_communication_outbox%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_workspace_state jsonb;
  v_campaign jsonb;
  v_comm_cfg jsonb;
  v_provider_ready boolean := false;
  v_channel_enabled boolean := false;
  v_has_consent boolean := false;
  v_next_status text;
  v_err_code text;
  v_err_msg text;
BEGIN
  IF actor_id IS NULL OR NOT public.voiceup_can_approve_field_collection(p_workspace_id, p_campaign_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection retry.';
  END IF;

  SELECT * INTO v_row
  FROM public.voiceup_field_collection_communication_outbox o
  WHERE o.id = p_outbox_id
    AND o.workspace_id = p_workspace_id
    AND o.campaign_id = p_campaign_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('retried', false, 'code', 'not_found', 'message', 'Notification outbox record not found.');
  END IF;

  IF v_row.status NOT IN ('failed', 'blocked_provider_disabled') THEN
    RETURN jsonb_build_object('retried', false, 'code', 'not_retryable', 'status', v_row.status, 'message', 'Only failed or provider-disabled notifications can be retried.');
  END IF;

  IF v_row.attempt_count >= v_row.max_attempts THEN
    RETURN jsonb_build_object('retried', false, 'code', 'max_attempts_reached', 'status', v_row.status, 'message', 'Maximum retry attempts reached.');
  END IF;

  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = v_row.supporter_id
    AND s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('retried', false, 'code', 'supporter_missing', 'message', 'Supporter record was not found.');
  END IF;

  SELECT data INTO v_workspace_state FROM public.voiceup_workspaces WHERE id = p_workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_workspace_state -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = p_campaign_id
  LIMIT 1;

  v_comm_cfg := coalesce(v_campaign -> 'fieldCollectionCommunicationConfig', '{}'::jsonb);
  v_channel_enabled := CASE v_row.channel
    WHEN 'sms' THEN coalesce((v_comm_cfg ->> 'smsEnabled')::boolean, false)
    WHEN 'whatsapp' THEN coalesce((v_comm_cfg ->> 'whatsappEnabled')::boolean, false)
    WHEN 'email' THEN coalesce((v_comm_cfg ->> 'emailEnabled')::boolean, false)
    ELSE false
  END;
  v_provider_ready := coalesce((v_comm_cfg #>> array['providerReadiness', v_row.channel])::boolean, false);

  v_has_consent := coalesce((v_supporter.supporter_payload ->> 'paperConsentRecorded')::boolean, false)
    AND NOT coalesce((v_supporter.supporter_payload ->> 'noOngoingCommunications')::boolean, false)
    AND CASE v_row.channel
      WHEN 'sms' THEN coalesce((v_supporter.supporter_payload ->> 'smsConsent')::boolean, false)
      WHEN 'whatsapp' THEN coalesce((v_supporter.supporter_payload ->> 'whatsappConsent')::boolean, false)
      WHEN 'email' THEN true
      ELSE false
    END;

  IF NOT v_has_consent THEN
    v_next_status := 'blocked_no_consent';
    v_err_code := 'consent_not_granted';
    v_err_msg := 'Consent is no longer active for this channel.';
  ELSIF NOT v_channel_enabled OR NOT v_provider_ready THEN
    v_next_status := 'blocked_provider_disabled';
    v_err_code := 'provider_disabled';
    v_err_msg := 'Channel provider remains disabled by configuration.';
  ELSE
    v_next_status := 'queued';
    v_err_code := NULL;
    v_err_msg := NULL;
  END IF;

  UPDATE public.voiceup_field_collection_communication_outbox
  SET status = v_next_status,
      provider_ready = v_provider_ready,
      attempt_count = attempt_count + 1,
      last_error_code = v_err_code,
      last_error_message = v_err_msg,
      next_attempt_at = CASE WHEN v_next_status = 'queued' THEN v_now ELSE NULL END,
      updated_at = v_now
  WHERE id = v_row.id;

  INSERT INTO public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) VALUES (
    actor_id, p_workspace_id, p_campaign_id, v_row.review_item_id, v_row.supporter_id,
    v_row.approval_key, v_supporter.source_row_fingerprint,
    CASE WHEN v_next_status = 'queued' THEN 'notification_retried' ELSE 'notification_blocked' END,
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.notification_retried',
      'actor', actor_id::text,
      'campaignId', p_campaign_id,
      'description', 'Reviewed and retried Field Collection notification outbox item.',
      'createdAt', v_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'outboxId', v_row.id::text,
        'channel', v_row.channel,
        'status', v_next_status,
        'attemptCount', v_row.attempt_count + 1
      ))
    )
  );

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'retried', v_next_status = 'queued',
    'status', v_next_status,
    'attemptCount', v_row.attempt_count + 1,
    'message', coalesce(v_err_msg, 'Notification queued for delivery.')
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_retry_field_collection_notification(text, text, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_retry_field_collection_notification(text, text, uuid) TO authenticated;

-- Service-role delivery outcome callback for worker / webhook reconciliation.
CREATE OR REPLACE FUNCTION public.voiceup_record_field_collection_delivery_outcome(
  p_outbox_id uuid,
  p_status text,
  p_provider_message_id text DEFAULT NULL,
  p_error_code text DEFAULT NULL,
  p_error_message text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_row public.voiceup_field_collection_communication_outbox%rowtype;
BEGIN
  IF coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:service_role_required';
  END IF;

  IF p_status NOT IN ('sending', 'sent', 'delivered', 'failed', 'suppressed', 'cancelled') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid delivery status.';
  END IF;

  SELECT * INTO v_row
  FROM public.voiceup_field_collection_communication_outbox o
  WHERE o.id = p_outbox_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'code', 'not_found');
  END IF;

  UPDATE public.voiceup_field_collection_communication_outbox
  SET status = p_status,
      provider_message_id = coalesce(nullif(btrim(p_provider_message_id), ''), provider_message_id),
      last_error_code = CASE WHEN p_status = 'failed' THEN nullif(btrim(p_error_code), '') ELSE NULL END,
      last_error_message = CASE WHEN p_status = 'failed' THEN nullif(btrim(p_error_message), '') ELSE NULL END,
      attempt_count = CASE WHEN p_status = 'failed' THEN least(attempt_count + 1, max_attempts) ELSE attempt_count END,
      sent_at = CASE WHEN p_status IN ('sent', 'delivered') THEN coalesce(sent_at, v_now) ELSE sent_at END,
      updated_at = v_now
  WHERE id = p_outbox_id;

  INSERT INTO public.voiceup_field_collection_audit (
    workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, result_code, audit_payload
  ) VALUES (
    v_row.workspace_id, v_row.campaign_id, v_row.review_item_id, v_row.supporter_id,
    v_row.approval_key, 'notification_' || p_status,
    jsonb_build_object(
      'id', gen_random_uuid()::text,
      'action', 'scan.notification_' || p_status,
      'actor', 'service_role',
      'campaignId', v_row.campaign_id,
      'description', 'Recorded Field Collection notification delivery outcome.',
      'createdAt', v_now,
      'metadata', jsonb_strip_nulls(jsonb_build_object(
        'outboxId', v_row.id::text,
        'channel', v_row.channel,
        'status', p_status,
        'providerMessageId', p_provider_message_id,
        'errorCode', p_error_code
      ))
    )
  );

  RETURN jsonb_build_object('updated', true, 'status', p_status);
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_record_field_collection_delivery_outcome(uuid, text, text, text, text) FROM public, anon, authenticated;

-- Privacy-preserving resolution of an opaque paper supporter activation link (?confirm=vupac_...).
-- Never leaks phone/email/address and explicitly reports requiresReSigning=false.
CREATE OR REPLACE FUNCTION public.voiceup_resolve_paper_supporter_activation(
  p_activation_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_hash text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_ws jsonb;
  v_campaign jsonb;
BEGIN
  IF coalesce(p_activation_token, '') !~ '^vupac_[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('valid', false, 'code', 'activation_token_invalid');
  END IF;

  v_hash := encode(digest(p_activation_token, 'sha256'), 'hex');
  SELECT * INTO v_grant
  FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.token_hash = v_hash
  LIMIT 1;

  IF NOT FOUND OR v_grant.status = 'revoked' OR v_grant.expires_at <= v_now THEN
    RETURN jsonb_build_object('valid', false, 'code', 'activation_token_expired_or_invalid');
  END IF;

  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = v_grant.supporter_id
    AND s.workspace_id = v_grant.workspace_id
    AND s.campaign_id = v_grant.campaign_id
  LIMIT 1;

  SELECT data INTO v_ws FROM public.voiceup_workspaces WHERE id = v_grant.workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = v_grant.campaign_id
  LIMIT 1;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'valid', true,
    'status', v_grant.status,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'campaignSlug', v_campaign ->> 'slug',
    'campaignTitle', v_campaign ->> 'title',
    'supporterId', v_grant.supporter_id,
    'supporterDisplayName', coalesce(nullif(btrim(v_supporter.supporter_payload ->> 'name'), ''), 'Supporter'),
    'paperApproved', true,
    'requiresReSigning', false,
    'existingAccountRecognized', v_grant.recognized_account_id IS NOT NULL,
    'alreadyLinked', v_grant.already_linked OR v_grant.status = 'claimed',
    'approvedAt', v_supporter.created_at
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_resolve_paper_supporter_activation(text) FROM public;
GRANT EXECUTE ON FUNCTION public.voiceup_resolve_paper_supporter_activation(text) TO anon, authenticated;

-- Authenticated activation/linking of a committed paper supporter WITHOUT re-signing and WITHOUT merging
-- distinct CP1 accounts or transferring supporter ownership. Revalidates live CP1 ownership at claim time
-- and verifies the persisted voiceup_account_supporter_links mapping before marking any grant claimed.
CREATE OR REPLACE FUNCTION public.voiceup_claim_paper_supporter_activation(
  p_activation_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_actor_id uuid := auth.uid();
  v_hash text;
  v_grant public.voiceup_paper_supporter_activation_grants%rowtype;
  v_supporter public.voiceup_scan_supporters%rowtype;
  v_caller_account_id uuid;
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
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:authentication_required';
  END IF;

  IF coalesce(p_activation_token, '') !~ '^vupac_[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:activation_token_invalid';
  END IF;

  v_hash := encode(digest(p_activation_token, 'sha256'), 'hex');
  SELECT * INTO v_grant
  FROM public.voiceup_paper_supporter_activation_grants g
  WHERE g.token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND OR v_grant.status IN ('revoked', 'expired') OR v_grant.expires_at <= v_now THEN
    RAISE EXCEPTION USING ERRCODE = '28000', MESSAGE = 'voiceup:activation_token_invalid';
  END IF;

  SELECT * INTO v_supporter
  FROM public.voiceup_scan_supporters s
  WHERE s.supporter_id = v_grant.supporter_id
    AND s.workspace_id = v_grant.workspace_id
    AND s.campaign_id = v_grant.campaign_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'voiceup:supporter_not_found';
  END IF;

  IF v_grant.status = 'claimed' THEN
    IF v_grant.claimed_by_user_id IS DISTINCT FROM v_actor_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
    END IF;
    SELECT link.link_id INTO v_verified_link_id
    FROM public.voiceup_account_supporter_links link
    JOIN public.voiceup_accounts acc ON acc.account_id = link.account_id
    WHERE link.workspace_id = v_grant.workspace_id
      AND link.campaign_id = v_grant.campaign_id
      AND link.supporter_id = v_grant.supporter_id
      AND acc.auth_user_id = v_actor_id
      AND acc.status = 'active'
    LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
    END IF;
    RETURN jsonb_build_object(
      'claimed', true,
      'alreadyLinked', true,
      'requiresReSigning', false,
      'verifiedLinkId', v_verified_link_id::text,
      'campaignId', v_grant.campaign_id,
      'supporterId', v_grant.supporter_id
    );
  END IF;

  SELECT acc.account_id
  INTO v_caller_account_id
  FROM public.voiceup_accounts acc
  WHERE acc.auth_user_id = v_actor_id
    AND acc.status = 'active'
  LIMIT 1;

  -- Revalidate live CP1 ownership & identifiers at claim time (never trust stale recognition snapshots alone).
  v_supporter_email := public.voiceup_normalize_universal_identifier('email', v_supporter.normalized_email);
  v_supporter_phone := public.voiceup_normalize_public_phone(coalesce(v_supporter.normalized_phone, v_supporter.raw_fields ->> 'phone'));

  v_live_recognition := public.voiceup_recognize_existing_supporter_account(
    v_grant.workspace_id,
    v_grant.campaign_id,
    v_supporter_phone,
    v_supporter_email
  );
  IF coalesce((v_live_recognition ->> 'conflict')::boolean, false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;
  IF (v_live_recognition ->> 'accountId') ~* '^[0-9a-f-]{36}$' THEN
    v_live_account_id := (v_live_recognition ->> 'accountId')::uuid;
  END IF;

  IF v_grant.recognized_account_id IS NOT NULL AND v_caller_account_id IS DISTINCT FROM v_grant.recognized_account_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;
  IF v_live_account_id IS NOT NULL AND v_caller_account_id IS DISTINCT FROM v_live_account_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;
  IF v_grant.recognized_auth_user_id IS NOT NULL AND v_actor_id IS DISTINCT FROM v_grant.recognized_auth_user_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:cp1_ownership_boundary_preserved';
  END IF;

  -- Check existing supporter links BEFORE modifying any table; never transfer ownership.
  SELECT link.account_id INTO v_existing_link_owner
  FROM public.voiceup_account_supporter_links link
  WHERE link.workspace_id = v_grant.workspace_id
    AND link.campaign_id = v_grant.campaign_id
    AND link.supporter_id = v_grant.supporter_id
  LIMIT 1;
  IF FOUND AND (v_caller_account_id IS NULL OR v_existing_link_owner IS DISTINCT FROM v_caller_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
  END IF;

  SELECT sa.auth_user_id INTO v_existing_sa_owner
  FROM public.voiceup_supporter_accounts sa
  WHERE sa.workspace_id = v_grant.workspace_id
    AND sa.campaign_id = v_grant.campaign_id
    AND sa.supporter_id = v_grant.supporter_id
  LIMIT 1;
  IF FOUND AND v_existing_sa_owner IS DISTINCT FROM v_actor_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
  END IF;

  -- Require caller to hold a verified canonical personal email (excluding internal/.invalid/dependent aliases) or verified phone matching the committed paper supporter
  IF v_supporter_email IS NOT NULL
     AND v_caller_account_id IS NOT NULL
     AND v_supporter_email !~ '\.invalid$'
     AND v_supporter_email !~ '@([a-z0-9-]+\.)*voiceup\.internal$' THEN
    SELECT (
      EXISTS(
        SELECT 1 FROM auth.users u
        JOIN public.voiceup_accounts acc ON acc.auth_user_id = u.id
        WHERE u.id = v_actor_id AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
          AND acc.account_id = v_caller_account_id AND acc.referrer_account_id IS NULL
          AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_dependent_principal')::boolean, false)
          AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_internal_principal')::boolean, false)
          AND NOT coalesce((u.raw_app_meta_data ->> 'voiceup_admin_provisioned_unverified')::boolean, false)
          AND lower(btrim(coalesce(u.email, ''))) = v_supporter_email
          AND lower(btrim(coalesce(u.email, ''))) !~ '\.invalid$'
      ) AND EXISTS(
        SELECT 1 FROM public.voiceup_account_identifiers ident
        WHERE ident.account_id = v_caller_account_id AND ident.identifier_kind = 'email'
          AND ident.active = true AND ident.verified_at IS NOT NULL AND ident.normalized_value = v_supporter_email
      )
    ) INTO v_caller_verified_email;
  END IF;

  IF v_supporter_phone IS NOT NULL AND left(v_supporter_phone, 1) = '+' AND v_caller_account_id IS NOT NULL THEN
    SELECT EXISTS(
      SELECT 1 FROM public.voiceup_account_identifiers ident
      WHERE ident.account_id = v_caller_account_id AND ident.identifier_kind = 'phone'
        AND ident.active = true AND ident.verified_at IS NOT NULL
        AND public.voiceup_normalize_public_phone(ident.normalized_value) = v_supporter_phone
    ) INTO v_caller_verified_phone;
  END IF;

  IF NOT (v_caller_verified_email OR v_caller_verified_phone) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:verified_identifier_match_required';
  END IF;

  -- Ensure verified caller has a CP1 voiceup_accounts record before linking
  IF v_caller_account_id IS NULL THEN
    INSERT INTO public.voiceup_accounts (auth_user_id, status)
    VALUES (v_actor_id, 'active')
    ON CONFLICT (auth_user_id) DO NOTHING;

    SELECT acc.account_id INTO v_caller_account_id
    FROM public.voiceup_accounts acc
    WHERE acc.auth_user_id = v_actor_id
      AND acc.status = 'active'
    LIMIT 1;
  END IF;

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:active_cp1_account_required';
  END IF;

  SELECT ws.data INTO v_ws_data FROM public.voiceup_workspaces ws WHERE ws.id = v_grant.workspace_id LIMIT 1;
  SELECT coalesce(nullif(btrim(camp ->> 'slug'), ''), v_grant.campaign_id)
  INTO v_campaign_slug
  FROM jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = v_grant.campaign_id
  LIMIT 1;
  v_campaign_slug := coalesce(v_campaign_slug, v_grant.campaign_id);

  -- Record authoritative CP1 supporter link (never overwriting another owner)
  IF v_existing_link_owner IS NULL THEN
    INSERT INTO public.voiceup_account_supporter_links (
      account_id, workspace_id, campaign_id, supporter_id, historical_campaign_slug, linked_by_auth_user_id
    ) VALUES (
      v_caller_account_id, v_grant.workspace_id, v_grant.campaign_id, v_grant.supporter_id, v_campaign_slug, v_actor_id
    );
  END IF;

  -- Verify the actual persisted ownership relationship belongs to caller before claiming grant
  SELECT link.link_id INTO v_verified_link_id
  FROM public.voiceup_account_supporter_links link
  JOIN public.voiceup_accounts acc ON acc.account_id = link.account_id
  WHERE link.workspace_id = v_grant.workspace_id
    AND link.campaign_id = v_grant.campaign_id
    AND link.supporter_id = v_grant.supporter_id
    AND link.account_id = v_caller_account_id
    AND acc.auth_user_id = v_actor_id
    AND acc.status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'voiceup:supporter_ownership_conflict';
  END IF;

  UPDATE public.voiceup_paper_supporter_activation_grants
  SET status = 'claimed',
      claimed_at = v_now,
      claimed_by_user_id = v_actor_id
  WHERE id = v_grant.id;

  UPDATE public.voiceup_scan_supporters
  SET supporter_payload = supporter_payload || jsonb_build_object(
    'confirmationStatus', 'confirmed',
    'status', CASE WHEN supporter_payload ->> 'status' = 'pending' THEN 'verified' ELSE supporter_payload ->> 'status' END,
    'activatedAt', v_now::text,
    'requiresReSigning', false
  )
  WHERE supporter_id = v_grant.supporter_id;

  INSERT INTO public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, review_item_id, supporter_id,
    approval_key, source_row_fingerprint, result_code, audit_payload
  ) VALUES (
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
        'existingAccountRecognized', v_grant.recognized_account_id IS NOT NULL OR v_live_account_id IS NOT NULL
      )
    )
  );

  RETURN jsonb_build_object(
    'claimed', true,
    'alreadyLinked', v_grant.already_linked,
    'requiresReSigning', false,
    'verifiedLinkId', v_verified_link_id::text,
    'workspaceId', v_grant.workspace_id,
    'campaignId', v_grant.campaign_id,
    'supporterId', v_grant.supporter_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_claim_paper_supporter_activation(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_claim_paper_supporter_activation(text) TO authenticated;

-- FC12: Server-authoritative Field Collection role-scoped dashboard & audit access.
-- Resolves caller authority ONLY from verified auth.uid(), CP1/CP2/Organise/Coordinator contracts,
-- and filters review queues, supporter metrics, outbox totals, and audit rows by exact role & jurisdiction.
CREATE OR REPLACE FUNCTION public.voiceup_get_field_collection_dashboard(
  p_workspace_id text,
  p_campaign_id text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_account_id uuid;
  v_cp2_role text;
  v_wrm_jurisdiction jsonb;
  v_organise_role text;
  v_organise_path text[];
  v_coord_id uuid;
  v_coord_role text;
  v_coord_geo_id uuid;
  v_authorized_role text;
  v_ws_data jsonb;
  v_campaign jsonb;
  v_scans jsonb;
  v_supporters jsonb;
  v_outbox jsonb;
  v_audit jsonb;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection dashboard access.';
  END IF;

  SELECT acc.account_id INTO v_account_id
  FROM public.voiceup_accounts acc
  WHERE acc.auth_user_id = v_actor_id
    AND acc.status = 'active'
  LIMIT 1;

  v_cp2_role := public.voiceup_cp2_campaign_role(p_workspace_id, p_campaign_id);

  SELECT wrm.cp2_jurisdiction INTO v_wrm_jurisdiction
  FROM public.workspace_resource_members wrm
  WHERE wrm.workspace_id = p_workspace_id
    AND wrm.application_key = 'voiceup'
    AND wrm.resource_type = 'campaign'
    AND wrm.resource_id = p_campaign_id
    AND wrm.user_id = v_actor_id
    AND wrm.active = true
    AND wrm.revoked_at IS NULL
    AND (wrm.cp2_expires_at IS NULL OR wrm.cp2_expires_at > statement_timestamp())
  LIMIT 1;

  IF v_account_id IS NOT NULL THEN
    SELECT assign.role_id, assign.jurisdiction_path
    INTO v_organise_role, v_organise_path
    FROM public.voiceup_role_assignments assign
    WHERE assign.workspace_id = p_workspace_id
      AND assign.tenant_id = p_workspace_id
      AND assign.campaign_id = p_campaign_id
      AND assign.account_id = v_account_id
      AND assign.status = 'active'
    ORDER BY CASE WHEN assign.role_id = 'coordinator' THEN 1 ELSE 2 END
    LIMIT 1;
  END IF;

  SELECT coord.id, coord.role, coord.geography_id
  INTO v_coord_id, v_coord_role, v_coord_geo_id
  FROM public.voiceup_coordinators coord
  JOIN public.voiceup_coordinator_campaigns cc
    ON cc.coordinator_id = coord.id
   AND cc.workspace_id = coord.workspace_id
  WHERE coord.workspace_id = p_workspace_id
    AND cc.campaign_id = p_campaign_id
    AND cc.active = true
    AND coord.auth_user_id = v_actor_id
    AND coord.status = 'active'
    AND coord.deleted_at IS NULL
  LIMIT 1;

  IF v_cp2_role IN ('platform_owner', 'workspace_admin', 'campaign_admin') AND v_wrm_jurisdiction IS NULL THEN
    v_authorized_role := 'campaign_admin';
  ELSIF v_wrm_jurisdiction IS NOT NULL
     OR lower(coalesce(v_organise_role, '')) IN ('coordinator', 'national_coordinator', 'state_coordinator', 'district_coordinator', 'block_coordinator', 'panchayat_coordinator', 'ward_coordinator', 'campaign_admin', 'workspace_admin')
     OR lower(coalesce(v_coord_role, '')) IN ('national_coordinator', 'state_coordinator', 'district_coordinator', 'block_coordinator', 'panchayat_coordinator', 'ward_coordinator') THEN
    v_authorized_role := 'coordinator';
  ELSIF lower(coalesce(v_organise_role, '')) IN ('volunteer', 'field_officer') THEN
    v_authorized_role := 'volunteer';
  ELSIF v_coord_role = 'field_coordinator' OR v_account_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.voiceup_scan_review_items item
    WHERE item.workspace_id = p_workspace_id
      AND item.campaign_id = p_campaign_id
      AND (
        item.review_payload ->> 'capturedByUserId' = v_actor_id::text
        OR item.review_payload ->> 'collectorAccountId' = v_account_id::text
        OR item.raw_fields ->> 'collectorAccountId' = v_account_id::text
      )
  ) THEN
    v_authorized_role := 'collector';
  ELSE
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Unauthorized Field Collection dashboard access.';
  END IF;

  SELECT data INTO v_ws_data FROM public.voiceup_workspaces WHERE id = p_workspace_id LIMIT 1;
  SELECT camp INTO v_campaign
  FROM jsonb_array_elements(coalesce(v_ws_data -> 'campaigns', '[]'::jsonb)) camp
  WHERE camp ->> 'id' = p_campaign_id
  LIMIT 1;

  -- Strictly scope review items & metrics by authorized role & assigned jurisdiction/identity
  WITH scoped_items AS (
    SELECT item.*
    FROM public.voiceup_scan_review_items item
    WHERE item.workspace_id = p_workspace_id
      AND item.campaign_id = p_campaign_id
      AND (
        v_authorized_role = 'campaign_admin'
        OR (
          v_authorized_role = 'coordinator' AND (
            (v_wrm_jurisdiction IS NOT NULL AND item.raw_fields -> 'locationReference' IS NOT NULL
              AND public.voiceup_cp2_jurisdiction_covers(v_wrm_jurisdiction, item.raw_fields -> 'locationReference'))
            OR (v_organise_path IS NOT NULL
              AND public.voiceup_organise_jurisdiction_covers_paper(v_organise_path, item.raw_fields -> 'locationReference', item.raw_fields, v_campaign))
            OR (v_coord_id IS NOT NULL
              AND public.voiceup_coordinator_geography_covers_paper(v_coord_geo_id, p_workspace_id, item.raw_fields -> 'locationReference', item.raw_fields, v_campaign))
          )
        )
        OR (
          v_authorized_role = 'volunteer'
          AND v_organise_path IS NOT NULL
          AND public.voiceup_organise_jurisdiction_covers_paper(v_organise_path, item.raw_fields -> 'locationReference', item.raw_fields, v_campaign)
        )
        OR (
          v_authorized_role = 'collector' AND (
            item.review_payload ->> 'capturedByUserId' = v_actor_id::text
            OR (v_account_id IS NOT NULL AND (
              item.review_payload ->> 'collectorAccountId' = v_account_id::text
              OR item.raw_fields ->> 'collectorAccountId' = v_account_id::text
            ))
            OR (v_coord_id IS NOT NULL AND (
              item.review_payload ->> 'collectorCoordinatorId' = v_coord_id::text
              OR item.raw_fields ->> 'collectorCoordinatorId' = v_coord_id::text
            ))
          )
        )
      )
  )
  SELECT coalesce(jsonb_agg(item.review_payload || jsonb_build_object(
    'status', CASE item.status WHEN 'approved' THEN 'Approved' WHEN 'rejected' THEN 'Rejected' ELSE 'Needs review' END,
    'reviewVersion', item.version,
    'supporterId', item.supporter_id
  )), '[]'::jsonb)
  INTO v_scans
  FROM scoped_items item;

  -- Scoped supporters (volunteers/collectors see only supporters linked to their own scoped items)
  SELECT coalesce(jsonb_agg(s.supporter_payload), '[]'::jsonb)
  INTO v_supporters
  FROM public.voiceup_scan_supporters s
  WHERE s.workspace_id = p_workspace_id
    AND s.campaign_id = p_campaign_id
    AND (
      v_authorized_role = 'campaign_admin'
      OR (
        v_authorized_role = 'coordinator' AND (
          (v_wrm_jurisdiction IS NOT NULL AND s.supporter_payload -> 'locationReference' IS NOT NULL
            AND public.voiceup_cp2_jurisdiction_covers(v_wrm_jurisdiction, s.supporter_payload -> 'locationReference'))
          OR (v_organise_path IS NOT NULL
            AND public.voiceup_organise_jurisdiction_covers_paper(v_organise_path, s.supporter_payload -> 'locationReference', s.raw_fields, v_campaign))
          OR (v_coord_id IS NOT NULL
            AND public.voiceup_coordinator_geography_covers_paper(v_coord_geo_id, p_workspace_id, s.supporter_payload -> 'locationReference', s.raw_fields, v_campaign))
        )
      )
      OR (
        v_authorized_role = 'collector'
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(v_scans) sc WHERE sc ->> 'supporterId' = s.supporter_id
        )
      )
    );

  -- Outbox rows strictly restricted to campaign_admin and matching-jurisdiction coordinator
  SELECT CASE
    WHEN v_authorized_role IN ('campaign_admin', 'coordinator') THEN (
      SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', o.id::text,
        'channel', o.channel,
        'status', o.status,
        'supporterId', o.supporter_id,
        'createdAt', o.created_at
      ))), '[]'::jsonb)
      FROM public.voiceup_field_collection_communication_outbox o
      WHERE o.workspace_id = p_workspace_id
        AND o.campaign_id = p_campaign_id
        AND (
          v_authorized_role = 'campaign_admin'
          OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_supporters) sp WHERE sp ->> 'id' = o.supporter_id)
        )
    )
    ELSE '[]'::jsonb
  END
  INTO v_outbox;

  -- Audit rows scoped strictly to authorized actor/jurisdiction
  SELECT coalesce(jsonb_agg(a.audit_payload ORDER BY a.created_at DESC), '[]'::jsonb)
  INTO v_audit
  FROM public.voiceup_field_collection_audit a
  WHERE a.workspace_id = p_workspace_id
    AND a.campaign_id = p_campaign_id
    AND (
      v_authorized_role = 'campaign_admin'
      OR a.actor_user_id = v_actor_id
      OR (
        v_authorized_role = 'coordinator'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_scans) sc WHERE sc ->> 'id' = a.review_item_id)
      )
    );

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'authorizedRole', v_authorized_role,
    'actorUserId', v_actor_id::text,
    'accountId', v_account_id::text,
    'coordinatorId', v_coord_id::text,
    'jurisdictionScoped', v_authorized_role <> 'campaign_admin',
    'scanItems', v_scans,
    'supporters', v_supporters,
    'outboxItems', v_outbox,
    'auditLogs', v_audit
  ));
END;
$$;

REVOKE ALL ON FUNCTION public.voiceup_get_field_collection_dashboard(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_get_field_collection_dashboard(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
