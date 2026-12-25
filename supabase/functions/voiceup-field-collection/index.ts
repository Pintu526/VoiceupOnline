import {
  corsHeaders,
  createAdminClient,
  enforceRuntimeSecurityGovernance,
  getUser,
  jsonResponse,
  parseJson
} from "../_shared/voiceup.ts";
import { verifyOperationalScopes } from "./operationalScopes.ts";

function sanitizePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "file";
}

function getBearerToken(req: Request): string {
  return req.headers.get("authorization") ?? "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  if (Deno.env.get("VOICEUP_FIELD_COLLECTION_ENABLED") !== "true") {
    return jsonResponse({ code: "field_collection_not_available" }, 503);
  }

  try {
    const admin = createAdminClient();
    const body = await parseJson(req);
    const action = typeof body?.action === "string" ? body.action.trim() : "";
    const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId.trim() : "";
    const campaignId = typeof body?.campaignId === "string" ? body.campaignId.trim() : "";

    if (!action) {
      return jsonResponse({ code: "invalid_action", error: "Missing Field Collection action." }, 400);
    }

    const expectedWorkerSecret = (Deno.env.get("FC_DURABLE_WORKER_SECRET") ?? "").trim();
    const providedWorkerSecret = (req.headers.get("x-fc-worker-secret") ?? "").trim();
    const WORKER_ACTIONS = new Set([
      "run_durable_worker_tick",
      "get_queue_backpressure_status",
      "claim_processing_jobs",
      "heartbeat_processing_job",
      "worker_persist_sheet_rows",
      "complete_processing_job",
      "fail_processing_job"
    ]);
    const isConfiguredCronWorker =
      WORKER_ACTIONS.has(action)
      && expectedWorkerSecret.length >= 16
      && providedWorkerSecret.length === expectedWorkerSecret.length
      && providedWorkerSecret === expectedWorkerSecret;

    const user = isConfiguredCronWorker ? null : await getUser(req);
    if (!isConfiguredCronWorker && !user?.id) {
      return jsonResponse({ code: "authentication_required", error: "Authentication is required." }, 401);
    }

    if (!isConfiguredCronWorker) {
      await enforceRuntimeSecurityGovernance(req, admin);
    }

    // Create a user-scoped Supabase client forwarding caller JWT so auth.uid() RPCs remain caller-enforced
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.57.4");
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const callerClient = createClient(url, anonKey, {
      global: { headers: { Authorization: getBearerToken(req) } },
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const authorizeScope = async ({ workspaceId, campaignId }: { workspaceId: string; campaignId: string }) => {
      const { data, error } = await callerClient.rpc("voiceup_fc_actor_authorization", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId
      });
      if (error) throw new Error("fc_scope_authorization_unavailable");
      return data;
    };

    // Action 1: Discover all authorized campaigns for this Collector / Volunteer / Reviewer / Coordinator / Admin without Campaign Admin role
    if (action === "list_operational_campaigns") {
      if (!user?.id) return jsonResponse({ code: "authentication_required" }, 401);
      const discovery = await Promise.all([
        admin.from("voiceup_accounts").select("account_id").eq("auth_user_id", user.id).eq("status", "active").limit(1),
        admin
          .from("voiceup_coordinators")
          .select("id, workspace_id, role, status, voiceup_coordinator_campaigns(campaign_id, active)")
          .eq("auth_user_id", user.id)
          .eq("status", "active")
          .is("deleted_at", null),
        admin
          .from("workspace_resource_members")
          .select("workspace_id, resource_id, role, cp2_expires_at, revoked_at")
          .eq("user_id", user.id)
          .eq("application_key", "voiceup")
          .eq("resource_type", "campaign")
          .eq("active", true)
          .is("revoked_at", null),
        admin.from("voiceup_workspace_members").select("workspace_id, role, active").eq("user_id", user.id).eq("active", true),
        admin
          .from("voiceup_field_collection_assignments")
          .select("workspace_id, campaign_id, operational_role, status")
          .eq("actor_user_id", user.id)
          .eq("status", "active")
      ]);

      if (discovery.some((query) => query.error)) throw new Error("fc_scope_discovery_unavailable");
      const [{ data: accountRows }, { data: coordRows }, { data: wrmRows }, { data: membershipRows }, { data: fcAssignRows }] = discovery;
      const accountId = accountRows?.[0]?.account_id ? String(accountRows[0].account_id) : null;
      const roleResult = accountId ? await admin
        .from("voiceup_role_assignments")
        .select("workspace_id, campaign_id")
        .eq("account_id", accountId)
        .eq("status", "active") : null;
      if (roleResult?.error) throw new Error("fc_scope_discovery_unavailable");
      const roleAssignments = roleResult?.data ?? [];

      const scopes: Array<{ workspaceId: string; campaignId: string }> = [];
      for (const row of [...roleAssignments, ...(fcAssignRows ?? [])]) {
        scopes.push({ workspaceId: String(row.workspace_id), campaignId: String(row.campaign_id) });
      }
      for (const coordinator of coordRows ?? []) {
        const links = Array.isArray(coordinator.voiceup_coordinator_campaigns)
          ? coordinator.voiceup_coordinator_campaigns : [];
        for (const link of links) {
          if (link?.active && link.campaign_id) {
            scopes.push({ workspaceId: String(coordinator.workspace_id), campaignId: String(link.campaign_id) });
          }
        }
      }
      for (const assignment of wrmRows ?? []) {
        if (assignment.cp2_expires_at && Date.parse(String(assignment.cp2_expires_at)) <= Date.now()) continue;
        scopes.push({ workspaceId: String(assignment.workspace_id), campaignId: String(assignment.resource_id) });
      }

      const adminWorkspaceIds = (membershipRows ?? [])
        .filter((membership) => membership.role === "workspace_admin" || membership.role === "platform_owner")
        .map((membership) => String(membership.workspace_id));
      if (adminWorkspaceIds.length) {
        const { data: campaigns, error } = await admin.from("voiceup_campaign_identity_registry")
          .select("workspace_id, campaign_id").in("workspace_id", adminWorkspaceIds).limit(100);
        if (error) throw new Error("fc_scope_discovery_unavailable");
        for (const row of campaigns ?? []) {
          scopes.push({ workspaceId: String(row.workspace_id), campaignId: String(row.campaign_id) });
        }
      }

      const campaigns = await verifyOperationalScopes(scopes, user.id, authorizeScope);
      return jsonResponse({
        actorUserId: user.id,
        verifiedScopeContract: 1,
        accountId,
        campaigns
      });
    }

    if (!workspaceId || !campaignId) {
      return jsonResponse({ code: "invalid_campaign_scope", error: "workspaceId and campaignId are required." }, 400);
    }

    const authContext = isConfiguredCronWorker
      ? { authorized: true, canCapture: false, canReview: true, operationalRole: "service_worker", jurisdictionPath: [] }
      : (
          await callerClient.rpc("voiceup_fc_actor_authorization", {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId
          })
        ).data;

    if (!authContext?.authorized) {
      return jsonResponse(
        {
          code: authContext?.reason ?? "fc_access_denied",
          error: "Not authorized for this campaign's Field Collection workspace."
        },
        403
      );
    }

    // Bind interactive worker identities to the authenticated actor.
    if (!isConfiguredCronWorker && WORKER_ACTIONS.has(action)) {
      const suppliedWorkerId = String(body.workerId ?? "").trim();
      if (suppliedWorkerId) {
        if (!user) return jsonResponse({ code: "unauthorized" }, 401);
        const prefix = `${user.id}:`;
        const localId = suppliedWorkerId.startsWith(prefix)
          ? suppliedWorkerId.slice(prefix.length)
          : suppliedWorkerId;
        body.workerId = `${prefix}${localId.slice(0, 80)}`;
      }
    }

    if (action === "get_portal_context") {
      const [
        { data: batches, error: batchesError },
        { data: summary, error: summaryError },
        { data: templates, error: templatesError },
        { data: rules, error: rulesError }
      ] = await Promise.all([
        callerClient
          .from("voiceup_field_collection_batches")
          .select("batch_id, capture_source, status, total_sheets, processed_sheets, total_rows, approved_rows, failed_rows, assigned_reviewer_user_id, assigned_collector_user_id, client_batch_key, created_at, updated_at")
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .order("updated_at", { ascending: false })
          .limit(25),
        callerClient.rpc("voiceup_fc_operational_summary_v1", {
          p_workspace_id: workspaceId,
          p_campaign_id: campaignId
        }),
        admin
          .from("voiceup_field_collection_layout_templates")
          .select("*")
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .eq("active", true)
          .order("version", { ascending: false })
          .limit(20),
        admin
          .from("voiceup_field_collection_correction_rules")
          .select("rule_id, field_name, source_pattern, replacement_value, version, created_at")
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .eq("active", true)
          .order("created_at", { ascending: false })
          .limit(50)
      ]);

      if (batchesError ||
          summaryError || templatesError || rulesError) {
        return jsonResponse({
          code: "fc_portal_context_unavailable"
        }, 503);
      }

      return jsonResponse({
        authorization: authContext,
        recentBatches: batches ?? [],
        activeQueueDepth: summary?.activeQueueDepth ?? null,
        failedJobsCount: summary?.failedJobsCount ?? null,
        operationalSummary: summary ?? null,
        layoutTemplates: templates ?? [],
        correctionRules: rules ?? []
      });
    }

    if (action === "create_or_resume_batch") {
      const { data: batch, error: batchErr } = await callerClient.rpc("voiceup_fc_create_or_resume_batch_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_capture_source: typeof body.captureSource === "string" ? body.captureSource : "mixed",
        p_client_batch_key: typeof body.clientBatchKey === "string" ? body.clientBatchKey : null,
        p_location_reference: body.locationReference ?? null
      });
      if (batchErr) {
        return jsonResponse({ code: "fc_batch_create_failed", error: batchErr.message }, 400);
      }
      return jsonResponse({ batch });
    }

    if (action === "prepare_upload_and_register_source_document") {
      if (!authContext.canCapture) {
        return jsonResponse({ code: "fc_capture_forbidden" }, 403);
      }
      const batchId = String(body.batchId ?? "").trim();
      const filename = sanitizePathSegment(String(body.sourceFilename ?? "document.pdf"));
      const fileSha256 = String(body.fileSha256 ?? "").trim().toLowerCase();
      const byteSize = Math.trunc(Number(body.byteSize ?? 0));
      const pageCount = Math.max(1, Math.trunc(Number(body.pageCount ?? 1)));
      const pageDimensions = Array.isArray(body.pageDimensions) ? body.pageDimensions : [];

      if (!batchId || !/^[0-9a-f]{64}$/.test(fileSha256) || byteSize <= 0 || byteSize > 104857600) {
        return jsonResponse({ code: "fc_invalid_source_document", error: "Invalid batchId, PDF SHA-256, or byteSize." }, 400);
      }

      const objectPath = `${sanitizePathSegment(workspaceId)}/${sanitizePathSegment(campaignId)}/source-pdfs/${sanitizePathSegment(batchId)}/${fileSha256.slice(0, 16)}-${filename}`;
      const { data: docReg, error: docErr } = await callerClient.rpc("voiceup_fc_register_source_document_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_batch_id: batchId,
        p_source_filename: filename,
        p_file_sha256: fileSha256,
        p_byte_size: byteSize,
        p_page_count: pageCount,
        p_private_storage_path: objectPath,
        p_page_dimensions: pageDimensions
      });
      if (docErr) {
        return jsonResponse({ code: "fc_source_document_register_failed", error: docErr.message }, 400);
      }

      if (docReg?.alreadyStored && docReg?.uploadVerified) {
        return jsonResponse({
          ...docReg,
          signedUploadUrl: null,
          objectPath: docReg?.document?.private_storage_path ?? objectPath
        });
      }

      const targetPath = docReg?.document?.private_storage_path ?? objectPath;
      const { data: signedUpload, error: signErr } = await admin.storage
        .from("campaign-private")
        .createSignedUploadUrl(targetPath);
      if (signErr || !signedUpload?.signedUrl) {
        return jsonResponse({ code: "fc_signed_upload_failed", error: signErr?.message ?? "Unable to issue PDF upload URL." }, 500);
      }

      return jsonResponse({
        ...docReg,
        signedUploadUrl: signedUpload.signedUrl,
        signedToken: signedUpload.token,
        objectPath: targetPath
      });
    }

    if (action === "confirm_source_document_upload") {
      if (!authContext.canCapture) {
        return jsonResponse({ code: "fc_capture_forbidden" }, 403);
      }
      const documentId = String(body.documentId ?? "").trim();
      if (!documentId) {
        return jsonResponse({ code: "fc_invalid_source_document_id", error: "documentId is required." }, 400);
      }
      const { data: confirmed, error: confErr } = await callerClient.rpc("voiceup_fc_confirm_source_document_upload_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_document_id: documentId
      });
      if (confErr) {
        return jsonResponse({ code: "fc_source_document_confirm_failed", error: confErr.message }, 400);
      }
      return jsonResponse({ confirmed: confirmed === true });
    }

    if (action === "prepare_upload_and_register_sheet") {
      if (!authContext.canCapture) {
        return jsonResponse({ code: "fc_capture_forbidden" }, 403);
      }
      const batchId = String(body.batchId ?? "").trim();
      const sourceKind = String(body.sourceKind ?? "upload");
      const filename = sanitizePathSegment(String(body.sourceFilename ?? "sheet.jpg"));
      const pageNumber = Math.max(1, Math.trunc(Number(body.sourcePageNumber ?? 1)));
      const fileSha256 = String(body.fileSha256 ?? "").trim().toLowerCase();
      const byteSize = Math.trunc(Number(body.byteSize ?? 0));

      if (!batchId || !/^[0-9a-f]{64}$/.test(fileSha256) || byteSize <= 0 || byteSize > 52428800) {
        return jsonResponse({ code: "fc_invalid_sheet_metadata", error: "Invalid batchId, fileSha256, or byteSize." }, 400);
      }

      const objectPath = `${sanitizePathSegment(workspaceId)}/${sanitizePathSegment(campaignId)}/batches/${sanitizePathSegment(batchId)}/${fileSha256.slice(0, 16)}-${pageNumber}-${filename}`;
      const enrichedQuality = {
        ...(body.quality && typeof body.quality === "object" ? body.quality : {}),
        ...(typeof body.originalDocumentId === "string" && body.originalDocumentId ? { originalDocumentId: body.originalDocumentId } : {}),
        ...(typeof body.originalDocumentSha256 === "string" && body.originalDocumentSha256 ? { originalDocumentSha256: body.originalDocumentSha256 } : {}),
        ...(typeof body.sourcePageCount === "number" ? { sourcePageCount: body.sourcePageCount } : {}),
        ...(typeof body.width === "number" && body.width > 0 ? { width: body.width } : {}),
        ...(typeof body.height === "number" && body.height > 0 ? { height: body.height } : {})
      };

      const { data: regResult, error: regErr } = await callerClient.rpc("voiceup_fc_register_sheet_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_batch_id: batchId,
        p_source_kind: sourceKind,
        p_source_filename: filename,
        p_source_page_number: pageNumber,
        p_file_sha256: fileSha256,
        p_byte_size: byteSize,
        p_private_storage_path: objectPath,
        p_quality: enrichedQuality
      });
      if (regErr) {
        return jsonResponse({ code: "fc_sheet_register_failed", error: regErr.message }, 400);
      }
      if (!regResult?.accepted) {
        return jsonResponse(regResult, regResult?.duplicateImage ? 409 : 429);
      }

      const targetPath = String(regResult?.sheet?.private_storage_path ?? "");
      const expectedPrefix = `${sanitizePathSegment(workspaceId)}/${sanitizePathSegment(campaignId)}/batches/`;

      if (!targetPath.startsWith(expectedPrefix)
          || targetPath.split("/").some(segment => segment === "." || segment === "..")) {
        return jsonResponse({ code: "fc_invalid_storage_path" }, 400);
      }

      if (regResult?.resumedUpload === true) {
        const { data: confirmation, error: confirmErr } = await callerClient.rpc(
          "voiceup_fc_confirm_sheet_upload_v1",
          {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId,
            p_sheet_id: regResult.sheet.sheet_id,
            p_request_ocr: false
          }
        );

        if (confirmErr) {
          return jsonResponse({ code: "fc_sheet_confirm_failed", error: confirmErr.message }, 400);
        }

        if (confirmation?.confirmed === true) {
          return jsonResponse({
            ...regResult,
            uploadVerified: true,
            signedUploadUrl: null,
            objectPath: targetPath
          });
        }
      }

      const { data: signedUpload, error: signErr } = await admin.storage
        .from("campaign-private")
        .createSignedUploadUrl(targetPath);
      if (signErr || !signedUpload?.signedUrl) {
        return jsonResponse({ code: "fc_signed_upload_failed", error: signErr?.message ?? "Unable to issue private upload URL." }, 500);
      }

      return jsonResponse({
        ...regResult,
        signedUploadUrl: signedUpload.signedUrl,
        signedToken: signedUpload.token,
        objectPath: targetPath
      });
    }


    if (action === "confirm_sheet_upload") {
      if (!authContext.canCapture) {
        return jsonResponse({ code: "fc_capture_forbidden" }, 403);
      }

      const sheetId = String(body.sheetId ?? "").trim();

      if (!sheetId) {
        return jsonResponse({ code: "fc_invalid_sheet_id" }, 400);
      }

      const { data: confirmation, error: confirmErr } = await callerClient.rpc(
        "voiceup_fc_confirm_sheet_upload_v1",
        {
          p_workspace_id: workspaceId,
          p_campaign_id: campaignId,
          p_sheet_id: sheetId,
          p_request_ocr: body.requestOcr === true
        }
      );

      if (confirmErr) {
        return jsonResponse({
          code: "fc_sheet_confirm_failed",
          error: confirmErr.message
        }, 400);
      }

      return jsonResponse(confirmation);
    }

    if (action === "list_review_rows") {
      if (!authContext.canReview && authContext.operationalRole !== "collector") {
        return jsonResponse({ code: "fc_review_forbidden" }, 403);
      }
      // claimed=true returns only this reviewer's active lease (parallel review); otherwise the normal keyset page.
      const { data: reviewPage, error: pageErr } = body.parked === true
        ? await callerClient.rpc("voiceup_fc_parked_rows_v1", {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId,
            p_limit: Math.max(1, Math.min(100, Math.trunc(Number(body.limit ?? 100))))
          })
        : body.claimed === true
        ? await callerClient.rpc("voiceup_fc_claimed_rows_v1", {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId,
            p_limit: Math.max(1, Math.min(100, Math.trunc(Number(body.limit ?? 100))))
          })
        : await callerClient.rpc("voiceup_fc_list_review_rows_v1", {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId,
            p_status: typeof body.status === "string" ? body.status : "needs_review",
            p_cursor_created_at: typeof body.cursorCreatedAt === "string" ? body.cursorCreatedAt : null,
            p_cursor_row_id: typeof body.cursorRowId === "string" ? body.cursorRowId : null,
            p_limit: Math.max(1, Math.min(100, Math.trunc(Number(body.limit ?? 25))))
          });
      if (pageErr) {
        return jsonResponse({ code: "fc_review_list_failed", error: pageErr.message }, 400);
      }
      const rawItems = Array.isArray(reviewPage?.items) ? reviewPage.items : [];
      // Attach short-lived signed evidence URLs only for rows authorized by the SQL cursor query
      const pathCache = new Map<string, string>();
      const signPrivatePath = async (storagePath: unknown): Promise<string | null> => {
        const path = typeof storagePath === "string" ? storagePath : "";
        const expectedPrefix = `${sanitizePathSegment(workspaceId)}/${sanitizePathSegment(campaignId)}/`;
        if (!path || !path.startsWith(expectedPrefix)
          || path.split("/").some(segment => segment === "." || segment === "..")) {
          return null;
        }
        if (!pathCache.has(path)) {
          // Shortened preview TTL reduces residual bearer-URL exposure after role revocation.
          const { data: signed } = await admin.storage.from("campaign-private").createSignedUrl(path, 60);
          if (signed?.signedUrl) pathCache.set(path, signed.signedUrl);
        }
        return pathCache.get(path) ?? null;
      };
      const itemsWithUrls = await Promise.all(
        rawItems.map(async (row: { privateStoragePath?: string; originalDocumentStoragePath?: string }) => ({
          ...row,
          signedEvidenceUrl: await signPrivatePath(row.privateStoragePath),
          signedOriginalDocumentUrl: await signPrivatePath(row.originalDocumentStoragePath)
        }))
      );
      return jsonResponse({ ...reviewPage, items: itemsWithUrls });
    }

    if (action === "upsert_sheet_rows") {
      if (!authContext.canCapture && !authContext.canReview) {
        return jsonResponse({ code: "fc_row_write_forbidden" }, 403);
      }
      const batchId = String(body.batchId ?? "").trim();
      const sheetId = String(body.sheetId ?? "").trim();
      const rowsInput = Array.isArray(body.rows) ? body.rows : [];
      if (!batchId || !sheetId || rowsInput.length > 200) {
        return jsonResponse({ code: "fc_invalid_rows_payload", error: "Provide valid batchId, sheetId, and 0..200 extracted rows." }, 400);
      }

      const { data: upsertResult, error: upsertErr } = await callerClient.rpc("voiceup_fc_upsert_sheet_rows_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_batch_id: batchId,
        p_sheet_id: sheetId,
        p_rows: rowsInput
      });

      if (upsertErr) {
        return jsonResponse({ code: "fc_row_upsert_failed", error: upsertErr.message }, 400);
      }

      return jsonResponse(upsertResult);
    }

    if (action === "record_row_attestation") {
      if (!authContext.canCapture && !authContext.canReview) {
        return jsonResponse({ code: "fc_attestation_forbidden" }, 403);
      }
      const rowId = String(body.rowId ?? "").trim();
      const sheetId = String(body.sheetId ?? "").trim();
      const sheetRowIndex = typeof body.sheetRowIndex === "number" ? Math.trunc(body.sheetRowIndex) : 0;
      if ((!rowId && !(sheetId && sheetRowIndex >= 1)) || !body.consent || typeof body.consent !== "object") {
        return jsonResponse({ code: "fc_attestation_invalid", error: "rowId (or sheetId and sheetRowIndex) and consent are required." }, 400);
      }
      const note = typeof body.note === "string" ? body.note : null;
      const { data: attestRes, error: attestErr } = rowId
        ? await callerClient.rpc("voiceup_fc_record_row_attestation_v1", {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId,
            p_row_id: rowId,
            p_consent: body.consent,
            p_note: note
          })
        : await callerClient.rpc("voiceup_fc_record_sheet_row_attestation_v1", {
            p_workspace_id: workspaceId,
            p_campaign_id: campaignId,
            p_sheet_id: sheetId,
            p_sheet_row_index: sheetRowIndex,
            p_consent: body.consent,
            p_note: note
          });
      if (attestErr) {
        return jsonResponse({ code: "fc_attestation_failed", error: attestErr.message }, 400);
      }
      return jsonResponse(attestRes);
    }

    if (action === "get_row_attestations") {
      const rowIds = Array.isArray(body.rowIds) ? body.rowIds.map((x: unknown) => String(x)).slice(0, 500) : [];
      const { data: attRows, error: attErr } = await callerClient.rpc("voiceup_fc_get_row_attestations_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_row_ids: rowIds
      });
      if (attErr) {
        return jsonResponse({ code: "fc_attestation_failed", error: attErr.message }, 400);
      }
      return jsonResponse({ attestations: attRows ?? [] });
    }

    if (action === "approve_review_row") {
      if (!authContext.canApprove) {
        return jsonResponse({ code: "fc_approval_forbidden", error: "Approval permission required." }, 403);
      }
      const rowId = String(body.rowId ?? "").trim();
      const expectedVersion = typeof body.expectedVersion === "number" ? Math.trunc(body.expectedVersion) : null;
      if (!rowId) {
        return jsonResponse({ code: "fc_invalid_row_id", error: "rowId is required." }, 400);
      }
      const { data: approvalRes, error: appErr } = await callerClient.rpc("voiceup_fc_approve_row_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_row_id: rowId,
        p_expected_version: expectedVersion,
        p_fields: body.fields && typeof body.fields === "object" ? body.fields : null,
        p_consent: body.consent && typeof body.consent === "object" ? body.consent : {}
      });
      if (appErr) {
        return jsonResponse({ code: "fc_approval_failed", error: appErr.message }, 400);
      }
      return jsonResponse(approvalRes);
    }

    if (action === "approve_review_batch") {
      if (!authContext.canApprove) {
        return jsonResponse({ code: "fc_approval_forbidden", error: "Approval permission required." }, 403);
      }
      const items = Array.isArray(body.items) ? body.items : [];
      if (items.length === 0 || items.length > 100) {
        return jsonResponse({ code: "fc_invalid_batch_payload", error: "Provide 1..100 rows to approve." }, 400);
      }
      if (body.atomic === true) {
        const { data: atomicRes, error: atomicErr } = await callerClient.rpc("voiceup_fc_approve_batch_atomic_v1", {
          p_workspace_id: workspaceId,
          p_campaign_id: campaignId,
          p_items: items
        });
        if (atomicErr) {
          return jsonResponse({ code: "fc_atomic_batch_failed", error: atomicErr.message }, 400);
        }
        return jsonResponse(atomicRes);
      }
      const outcomes: Array<Record<string, unknown>> = [];
      let approved = 0;
      let alreadyApproved = 0;
      let duplicateBlocked = 0;
      let failed = 0;

      for (const item of items) {
        const rowId = typeof item?.rowId === "string" ? item.rowId.trim() : "";
        if (!rowId) continue;
        const { data: res, error: err } = await callerClient.rpc("voiceup_fc_approve_row_v1", {
          p_workspace_id: workspaceId,
          p_campaign_id: campaignId,
          p_row_id: rowId,
          p_expected_version: typeof item.expectedVersion === "number" ? Math.trunc(item.expectedVersion) : null,
          p_fields: item.fields && typeof item.fields === "object" ? item.fields : null,
          p_consent: item.consent && typeof item.consent === "object" ? item.consent : {}
        });
        if (err) {
          failed += 1;
          outcomes.push({ rowId, code: "system_error", blocking: true, message: err.message });
          continue;
        }
        outcomes.push(res as Record<string, unknown>);
        const code = String((res as { code?: string })?.code ?? "");
        if (code === "approval_completed") approved += 1;
        else if (code === "approval_already_completed") alreadyApproved += 1;
        else if (code.includes("duplicate_blocked")) duplicateBlocked += 1;
        else failed += 1;
      }

      return jsonResponse({
        total: outcomes.length,
        approved,
        alreadyApproved,
        duplicateBlocked,
        failed,
        outcomes
      });
    }

    if (action === "reject_or_correct_row") {
      if (!authContext.canReview) {
        return jsonResponse({ code: "fc_review_forbidden", error: "Reviewer permission required." }, 403);
      }
      const rowId = String(body.rowId ?? "").trim();
      const rowAction = String(body.rowAction ?? "").trim();
      if (!rowId || !rowAction) {
        return jsonResponse({ code: "fc_invalid_row_action", error: "rowId and rowAction are required." }, 400);
      }
      const { data: res, error: err } = await callerClient.rpc("voiceup_fc_reject_or_correct_row_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_row_id: rowId,
        p_expected_version: typeof body.expectedVersion === "number" ? Math.trunc(body.expectedVersion) : null,
        p_action: rowAction,
        p_fields: body.fields && typeof body.fields === "object" ? body.fields : null,
        p_reason: typeof body.reason === "string" ? body.reason : null
      });
      if (err) {
        return jsonResponse({ code: "fc_row_update_failed", error: err.message }, 400);
      }
      return jsonResponse(res);
    }

    if (action === "claim_processing_jobs") {
      if (!authContext.canCapture && !authContext.canReview) {
        return jsonResponse({ code: "fc_worker_forbidden" }, 403);
      }
      const workerId = String(body.workerId ?? `worker-${user?.id ?? "svc"}`).slice(0, 120);
      const jobKind = String(body.jobKind ?? "ocr_extract");
      const limit = Math.max(1, Math.min(20, Math.trunc(Number(body.limit ?? 5))));
      const claimClient = isConfiguredCronWorker ? admin : callerClient;
      const claimFunction = isConfiguredCronWorker
        ? "voiceup_fc_dequeue_campaign_jobs_v1"
        : "voiceup_fc_dequeue_scoped_jobs_v1";
      if (!isConfiguredCronWorker && !body.workerId) {
        return jsonResponse({ code: "fc_worker_id_required" }, 400);
      }
      const { data: claimed, error: claimErr } = await (claimClient.rpc as typeof callerClient.rpc)(claimFunction, {
        p_worker_id: workerId,
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_job_kind: jobKind,
        p_limit: limit,
        p_lease_seconds: 120
      });
      if (claimErr) {
        return jsonResponse({ code: "fc_claim_failed", error: claimErr.message }, 400);
      }

      const jobs = Array.isArray(claimed) ? claimed : [];
      const jobsWithEvidence = await Promise.all(
        jobs.map(async (job: { sheet_id?: string | null; batch_id?: string | null }) => {
          if (!job.sheet_id || !job.batch_id) return job;
          const { data: sheet } = await admin
            .from("voiceup_field_collection_sheets")
            .select("sheet_id, private_storage_path, file_sha256, byte_size, image_width, image_height, source_filename, source_page_number, source_page_count, original_document_id, original_document_sha256, original_document_storage_path")
            .eq("sheet_id", job.sheet_id)
            .eq("batch_id", job.batch_id)
            .eq("workspace_id", workspaceId)
            .eq("campaign_id", campaignId)
            .maybeSingle();
          if (!sheet?.private_storage_path) return job;

          const prefix = `${sanitizePathSegment(workspaceId)}/${sanitizePathSegment(campaignId)}/`;

          const validPath = (path: string, folder: string) =>
            path.startsWith(`${prefix}${folder}/${job.batch_id}/`) &&
            !path.split("/").some(segment => segment === "." || segment === "..");

          if (!validPath(sheet.private_storage_path, "batches")) {
            return job;
          }

          if (sheet.original_document_storage_path &&
              !validPath(sheet.original_document_storage_path, "source-pdfs")) {
            return job;
          }
          const [{ data: signed }, signedDocRes] = await Promise.all([
            admin.storage.from("campaign-private").createSignedUrl(sheet.private_storage_path, 60),
            sheet.original_document_storage_path
              ? admin.storage.from("campaign-private").createSignedUrl(sheet.original_document_storage_path, 60)
              : Promise.resolve({ data: null })
          ]);
          return {
            ...job,
            sheet: {
              ...sheet,
              signedEvidenceUrl: signed?.signedUrl ?? null,
              signedOriginalDocumentUrl: signedDocRes?.data?.signedUrl ?? null
            }
          };
        })
      );

      return jsonResponse({ workerId, jobs: jobsWithEvidence });
    }

    if (action === "heartbeat_processing_job") {
      if (!authContext.canCapture && !authContext.canReview) {
        return jsonResponse({ code: "fc_worker_forbidden" }, 403);
      }
      const jobId = String(body.jobId ?? "").trim();
      const { data: scopedJob } = await admin
        .from("voiceup_field_collection_jobs")
        .select("job_id, batch_id, lease_owner")
        .eq("job_id", jobId)
        .eq("workspace_id", workspaceId)
        .eq("campaign_id", campaignId)
        .maybeSingle();
      if (!scopedJob) return jsonResponse({ code: "fc_job_not_found" }, 404);

      if (!isConfiguredCronWorker) {
        if (!user || !body.workerId ||
            scopedJob.lease_owner !== String(body.workerId) ||
            !String(body.workerId).startsWith(`${user.id}:`)) {
          return jsonResponse({ code: "fc_lease_forbidden" }, 403);
        }

        const { data: visibleBatch, error: scopeError } = await callerClient
          .from("voiceup_field_collection_batches")
          .select("batch_id")
          .eq("batch_id", scopedJob.batch_id)
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .maybeSingle();

        if (scopeError || !visibleBatch) {
          return jsonResponse({ code: "fc_lease_scope_forbidden" }, 403);
        }
      }


      const { data: ok, error: hbErr } = await admin.rpc("voiceup_fc_heartbeat_job_v1", {
        p_job_id: jobId,
        p_worker_id: String(body.workerId ?? ""),
        p_lease_seconds: 120
      });
      if (hbErr) return jsonResponse({ code: "fc_heartbeat_failed", error: hbErr.message }, 400);
      return jsonResponse({ extended: ok === true });
    }

    if (action === "complete_processing_job") {
      if (!authContext.canCapture && !authContext.canReview) {
        return jsonResponse({ code: "fc_worker_forbidden" }, 403);
      }
      const jobId = String(body.jobId ?? "").trim();
      const { data: scopedJob } = await admin
        .from("voiceup_field_collection_jobs")
        .select("job_id, batch_id, lease_owner")
        .eq("job_id", jobId)
        .eq("workspace_id", workspaceId)
        .eq("campaign_id", campaignId)
        .maybeSingle();
      if (!scopedJob) return jsonResponse({ code: "fc_job_not_found" }, 404);

      if (!isConfiguredCronWorker) {
        if (!user || !body.workerId ||
            scopedJob.lease_owner !== String(body.workerId) ||
            !String(body.workerId).startsWith(`${user.id}:`)) {
          return jsonResponse({ code: "fc_lease_forbidden" }, 403);
        }

        const { data: visibleBatch, error: scopeError } = await callerClient
          .from("voiceup_field_collection_batches")
          .select("batch_id")
          .eq("batch_id", scopedJob.batch_id)
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .maybeSingle();

        if (scopeError || !visibleBatch) {
          return jsonResponse({ code: "fc_lease_scope_forbidden" }, 403);
        }
      }


      const { data: ok, error: compErr } = await admin.rpc("voiceup_fc_complete_job_v1", {
        p_job_id: jobId,
        p_worker_id: String(body.workerId ?? ""),
        p_result: body.result && typeof body.result === "object" ? body.result : {}
      });
      if (compErr) return jsonResponse({ code: "fc_complete_failed", error: compErr.message }, 400);
      return jsonResponse({ completed: ok === true });
    }

    if (action === "fail_processing_job") {
      if (!authContext.canCapture && !authContext.canReview) {
        return jsonResponse({ code: "fc_worker_forbidden" }, 403);
      }
      const jobId = String(body.jobId ?? "").trim();
      const { data: scopedJob } = await admin
        .from("voiceup_field_collection_jobs")
        .select("job_id, batch_id, lease_owner")
        .eq("job_id", jobId)
        .eq("workspace_id", workspaceId)
        .eq("campaign_id", campaignId)
        .maybeSingle();
      if (!scopedJob) return jsonResponse({ code: "fc_job_not_found" }, 404);

      if (!isConfiguredCronWorker) {
        if (!user || !body.workerId ||
            scopedJob.lease_owner !== String(body.workerId) ||
            !String(body.workerId).startsWith(`${user.id}:`)) {
          return jsonResponse({ code: "fc_lease_forbidden" }, 403);
        }

        const { data: visibleBatch, error: scopeError } = await callerClient
          .from("voiceup_field_collection_batches")
          .select("batch_id")
          .eq("batch_id", scopedJob.batch_id)
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .maybeSingle();

        if (scopeError || !visibleBatch) {
          return jsonResponse({ code: "fc_lease_scope_forbidden" }, 403);
        }
      }


      const { data: nextStatus, error: failErr } = await admin.rpc("voiceup_fc_fail_job_v1", {
        p_job_id: jobId,
        p_worker_id: String(body.workerId ?? ""),
        p_error: String(body.error ?? "worker_processing_failed"),
        p_retry_delay_seconds: Math.max(5, Math.min(3600, Math.trunc(Number(body.retryDelaySeconds ?? 30))))
      });
      if (failErr) return jsonResponse({ code: "fc_fail_report_failed", error: failErr.message }, 400);
      return jsonResponse({ status: nextStatus });
    }

    if (action === "worker_persist_sheet_rows") {
      if (!isConfiguredCronWorker) {
        return jsonResponse({ code: "fc_worker_secret_required" }, 403);
      }
      const jobId = String(body.jobId ?? "").trim();
      const workerId = String(body.workerId ?? "").trim();
      const rowsInput = Array.isArray(body.rows) ? body.rows : [];
      if (!jobId || !workerId || rowsInput.length > 200) {
        return jsonResponse({ code: "fc_invalid_worker_rows_payload" }, 400);
      }
      const { data: scopedJob } = await admin
        .from("voiceup_field_collection_jobs")
        .select("job_id")
        .eq("job_id", jobId)
        .eq("workspace_id", workspaceId)
        .eq("campaign_id", campaignId)
        .maybeSingle();
      if (!scopedJob) return jsonResponse({ code: "fc_job_not_found" }, 404);

      const { data: persistRes, error: persistErr } = await admin.rpc("voiceup_fc_service_persist_job_rows_v1", {
        p_job_id: jobId,
        p_worker_id: workerId,
        p_rows: rowsInput
      });
      if (persistErr) return jsonResponse({ code: "fc_worker_persist_failed", error: persistErr.message }, 400);
      return jsonResponse(persistRes);
    }

    if (action === "get_queue_backpressure_status") {
      const rpcClient = isConfiguredCronWorker ? admin : callerClient;
      const { data: status, error: statusErr } = await (rpcClient.rpc as typeof callerClient.rpc)("voiceup_fc_queue_backpressure_status_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId
      });
      if (statusErr) return jsonResponse({ code: "fc_queue_status_failed", error: statusErr.message }, 400);
      return jsonResponse({ backpressure: status });
    }

    // FC-R06: Bounded, resumable server-side durable worker tick (reclaims expired leases and drains jobs without requiring an open browser)
    if (action === "run_durable_worker_tick") {
      if (!isConfiguredCronWorker && (
        authContext.campaignWide !== true ||
        (!authContext.canReview && !authContext.canAssign)
      )) {
        return jsonResponse({ code: "fc_worker_tick_forbidden" }, 403);
      }
      const workerId = String(body.workerId ?? `fc-srv-worker-${crypto.randomUUID().slice(0, 8)}`).slice(0, 120);
      const { data: reaped } = await admin.rpc("voiceup_fc_reap_expired_leases_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_limit: 50
      });
      const { data: bp } = await admin.rpc("voiceup_fc_queue_backpressure_status_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId
      });
      const recommendedLimit = Math.max(0, Math.min(5, Math.trunc(Number(bp?.recommendedWorkerLimit ?? 5))));
      const throttled = Boolean(bp?.processingThrottled ?? bp?.backpressureActive);
      if (throttled || recommendedLimit === 0) {
        return jsonResponse({
          workerId,
          backpressureActive: true,
          reaped: reaped ?? { reapedTotal: 0, requeued: 0, deadLettered: 0 },
          claimed: 0,
          succeeded: 0,
          routedManual: 0,
          retried: 0
        });
      }

      const { data: claimed, error: claimErr } = await admin.rpc("voiceup_fc_dequeue_campaign_jobs_v1", {
        p_worker_id: workerId,
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_job_kind: "ocr_extract",
        p_limit: recommendedLimit,
        p_lease_seconds: 90
      });
      if (claimErr) {
        return jsonResponse({ code: "fc_worker_tick_claim_failed", error: claimErr.message }, 400);
      }

      let succeeded = 0;
      let routedManual = 0;
      let retried = 0;
      for (const job of Array.isArray(claimed) ? claimed : []) {
        try {
          const preRows = Array.isArray(job?.payload?.preExtractedRows) ? job.payload.preExtractedRows : null;
          if (preRows && preRows.length > 0) {
            const { data: persistRes, error: persistErr } = await admin.rpc("voiceup_fc_service_persist_job_rows_v1", {
              p_job_id: job.job_id,
              p_worker_id: workerId,
              p_rows: preRows
            });
            if (persistErr || !persistRes?.completeReconciliation) {
              throw new Error(persistErr?.message ?? "Server persistence incomplete");
            }
            const { data: completion, error: completionError } = await admin.rpc("voiceup_fc_complete_job_v1", {
              p_job_id: job.job_id,
              p_worker_id: workerId,
              p_result: {
                outcome: "consensus_persisted",
                persistenceAttemptId: persistRes.persistenceAttemptId,
                expectedRowCount: persistRes.expectedUniqueRowCount,
                extractedRows: persistRes.expectedUniqueRowCount,
                zeroRowsRoutedToManual: false,
                leaseAttempt: job.attempts,
                provider: "server-preextracted"
              }
            });
              if (completionError || completion !== true) {
                throw new Error(completionError?.message ?? "Server job completion rejected");
              }
            succeeded += 1;
          } else if (Number(job.attempts ?? 1) >= 2) {
            // Browser closed before OCR completed after prior attempt: route durably to manual review with full evidence retained
            const { data: manualRes, error: manualErr } = await admin.rpc("voiceup_fc_service_persist_job_rows_v1", {
              p_job_id: job.job_id,
              p_worker_id: workerId,
              p_rows: []
            });
            if (manualErr || !manualRes?.zeroRowsRoutedToManual) {
              throw new Error(manualErr?.message ?? "Zero-row manual fallback persistence failed");
            }
            const { data: completion, error: completionError } = await admin.rpc("voiceup_fc_complete_job_v1", {
              p_job_id: job.job_id,
              p_worker_id: workerId,
              p_result: {
                outcome: "zero_rows_manual_required",
                persistenceAttemptId: manualRes.persistenceAttemptId,
                expectedRowCount: 0,
                extractedRows: 0,
                zeroRowsRoutedToManual: true,
                leaseAttempt: job.attempts,
                provider: "server-manual-fallback"
              }
            });
              if (completionError || completion !== true) {
                throw new Error(completionError?.message ?? "Server job completion rejected");
              }
            routedManual += 1;
          } else {
            // Release cleanly with short retry window so headless or interactive OCR worker can process binary image
            await admin.rpc("voiceup_fc_fail_job_v1", {
              p_job_id: job.job_id,
              p_worker_id: workerId,
              p_error: "awaiting_ocr_worker_execution",
              p_retry_delay_seconds: 15
            });
            retried += 1;
          }
        } catch (err) {
          await admin.rpc("voiceup_fc_fail_job_v1", {
            p_job_id: job.job_id,
            p_worker_id: workerId,
            p_error: err instanceof Error ? err.message : "server_worker_error",
            p_retry_delay_seconds: 30
          });
          retried += 1;
        }
      }

      return jsonResponse({
        workerId,
        backpressureActive: false,
        reaped: reaped ?? { reapedTotal: 0, requeued: 0, deadLettered: 0 },
        claimed: Array.isArray(claimed) ? claimed.length : 0,
        succeeded,
        routedManual,
        retried
      });
    }

    if (action === "allocate_work") {
      if (!authContext.canAssign) {
        return jsonResponse({ code: "fc_assignment_forbidden", error: "Coordinator or Admin permission required." }, 403);
      }
      const { data: updatedBatch, error: allocErr } = await callerClient.rpc("voiceup_fc_allocate_work_v1", {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_batch_id: String(body.batchId ?? ""),
        p_assigned_reviewer_user_id: typeof body.assignedReviewerUserId === "string" && body.assignedReviewerUserId ? body.assignedReviewerUserId : null,
        p_assigned_collector_user_id: typeof body.assignedCollectorUserId === "string" && body.assignedCollectorUserId ? body.assignedCollectorUserId : null
      });
      if (allocErr) return jsonResponse({ code: "fc_allocation_failed", error: allocErr.message }, 400);
      return jsonResponse({ batch: updatedBatch });
    }

    if (action === "save_layout_template") {
      if (!user) return jsonResponse({ code: "unauthorized" }, 401);
      if (authContext.campaignWide !== true || (!authContext.canReview && !authContext.canAssign)) {
        return jsonResponse({ code: "fc_template_forbidden" }, 403);
      }
      const templateName = String(body.templateName ?? "").trim().slice(0, 80);
      if (!templateName) {
        return jsonResponse({ code: "fc_invalid_template", error: "templateName is required." }, 400);
      }
      const { data: existingVersions } = await admin
        .from("voiceup_field_collection_layout_templates")
        .select("version")
        .eq("workspace_id", workspaceId)
        .eq("campaign_id", campaignId)
        .eq("template_name", templateName)
        .order("version", { ascending: false })
        .limit(1);
      const nextVersion = ((existingVersions?.[0]?.version as number | undefined) ?? 0) + 1;
      const { data: saved, error: tplErr } = await admin
        .from("voiceup_field_collection_layout_templates")
        .insert({
          workspace_id: workspaceId,
          campaign_id: campaignId,
          template_name: templateName,
          version: nextVersion,
          column_map: body.columnMap && typeof body.columnMap === "object" ? body.columnMap : {},
          header_defaults: body.headerDefaults && typeof body.headerDefaults === "object" ? body.headerDefaults : {},
          // Printed header words of the blank form (no personal data). Sanitised and capped; recognition compares sheets to it.
          header_signature: Array.isArray(body.headerSignature)
            ? Array.from(new Set(body.headerSignature
                .filter((t: unknown): t is string => typeof t === "string")
                .map((t: string) => t.normalize("NFC").toLowerCase().trim().slice(0, 40))
                .filter((t: string) => t.length >= 2)))
                .slice(0, 60)
            : [],
          approved_by: user?.id
        })
        .select()
        .single();
      if (tplErr) return jsonResponse({ code: "fc_template_save_failed", error: tplErr.message }, 400);
      // Older versions stay for audit but stop competing in recognition.
      await admin
        .from("voiceup_field_collection_layout_templates")
        .update({ active: false })
        .eq("workspace_id", workspaceId)
        .eq("campaign_id", campaignId)
        .eq("template_name", templateName)
        .lt("version", nextVersion);
      return jsonResponse({ template: saved });
    }

    if (action === "save_correction_rule") {
      if (!user) return jsonResponse({ code: "unauthorized" }, 401);
      if (authContext.campaignWide !== true || !authContext.canReview) {
        return jsonResponse({ code: "fc_rule_forbidden" }, 403);
      }
      const fieldName = String(body.fieldName ?? "").trim();
      const sourcePattern = String(body.sourcePattern ?? "").trim();
      const replacementValue = String(body.replacementValue ?? "").trim();
      if (!["village", "district", "state", "header_label"].includes(fieldName) || !sourcePattern || !replacementValue) {
        return jsonResponse({ code: "fc_invalid_rule", error: "Valid fieldName, sourcePattern, and replacementValue are required." }, 400);
      }
      const { data: rule, error: ruleErr } = await admin
        .from("voiceup_field_collection_correction_rules")
        .insert({
          workspace_id: workspaceId,
          campaign_id: campaignId,
          field_name: fieldName,
          source_pattern: sourcePattern,
          replacement_value: replacementValue,
          created_by: user?.id
        })
        .select()
        .single();
      if (ruleErr) return jsonResponse({ code: "fc_rule_save_failed", error: ruleErr.message }, 400);
      return jsonResponse({ rule });
    }

    if (action === "check_duplicate_supporters") {
      if (!authContext.canReview && !authContext.canCapture) {
        return jsonResponse({ code: "fc_duplicate_check_forbidden" }, 403);
      }
      const phones = Array.isArray(body.phones) ? body.phones.map((p: unknown) => String(p).replace(/\D/g, "").slice(-10)).filter((p: string) => /^[6-9]\d{9}$/.test(p)).slice(0, 100) : [];
      if (!phones.length) return jsonResponse({ matches: [] });

      const [{ data: paperMatches, error: paperError }, { data: wsRow, error: workspaceError }] = await Promise.all([
        admin
          .from("voiceup_scan_supporters")
          .select("supporter_id, normalized_name, normalized_phone")
          .eq("workspace_id", workspaceId)
          .eq("campaign_id", campaignId)
          .in("normalized_phone", phones),
        admin
          .from("voiceup_workspaces")
          .select("data")
          .eq("id", workspaceId)
          .maybeSingle()
      ]);

      if (paperError || workspaceError || !wsRow) return jsonResponse({ code: "fc_duplicate_check_unavailable" }, 503);
      const matches: Array<{ phone: string; source: "paper" | "online"; supporterId: string; name: string }> = [];
      for (const pm of paperMatches ?? []) {
        if (pm.normalized_phone) {
          matches.push({
            phone: String(pm.normalized_phone),
            source: "paper",
            supporterId: authContext.campaignWide === true ? String(pm.supporter_id) : "",
            name: authContext.campaignWide === true ? String(pm.normalized_name ?? "") : ""
          });
        }
      }
      const signers = Array.isArray(wsRow?.data?.signers) ? wsRow.data.signers : [];
      const phoneSet = new Set(phones);
      for (const s of signers) {
        if (s?.campaignId !== campaignId) continue;
        const digits = String(s.phone ?? s.mobile ?? "").replace(/\D/g, "").slice(-10);
        if (phoneSet.has(digits)) {
          matches.push({
            phone: digits,
            source: "online",
            supporterId: authContext.campaignWide === true ? String(s.id ?? "") : "",
            name: authContext.campaignWide === true ? String(s.name ?? "") : ""
          });
        }
      }
      return jsonResponse({ matches });
    }

    if (action === "retry_failed_jobs") {
      const batchId = typeof body.batchId === "string" ? body.batchId.trim() : "";

      if (batchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(batchId)) {
        return jsonResponse({ code: "fc_invalid_batch_id" }, 400);
      }

      const { data, error } = await callerClient.rpc(
        "voiceup_fc_retry_failed_jobs_v1",
        {
          p_workspace_id: workspaceId,
          p_campaign_id: campaignId,
          p_batch_id: batchId || null
        }
      );

      if (error) {
        return jsonResponse(
          { code: "fc_retry_failed" },
          error.code === "42501" ? 403 : 400
        );
      }

      return jsonResponse(data);
    }

    // Authorized original download (IR-12): re-verifies caller authorization on every retrieval
    // and streams private bytes directly with no-store headers (zero bearer signed-URL exposure).
    if (action === "download_authorized_document") {
      const kind = typeof body.kind === "string" ? body.kind.trim() : "";
      const documentId = typeof body.documentId === "string" ? body.documentId.trim() : "";
      if ((kind !== "source_pdf" && kind !== "sheet") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentId)) {
        return jsonResponse({ code: "fc_invalid_document_request" }, 400);
      }
      const { data: allowed, error: allowErr } = await callerClient.rpc("voiceup_fc_authorize_document_download_v1", {
        p_workspace_id: workspaceId, p_campaign_id: campaignId, p_kind: kind, p_id: documentId
      });
      if (allowErr || !allowed?.path) return jsonResponse({ code: "document_download_forbidden" }, 403);
      const { data: fileBlob, error: downloadErr } = await admin.storage
        .from("campaign-private")
        .download(String(allowed.path));
      if (downloadErr || !fileBlob) return jsonResponse({ code: "fc_download_unavailable" }, 404);
      const safeFilename = String(allowed.filename ?? "document").replace(/[\r\n"\\\/]+/g, "_").slice(0, 120) || "document";
      return new Response(fileBlob, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": fileBlob.type || "application/octet-stream",
          "Content-Disposition": `attachment; filename="${safeFilename}"`,
          "Cache-Control": "private, no-store, max-age=0",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }

    // Legacy short-lived signed URL fallback (tightened to 60s; prefer download_authorized_document).
    if (action === "get_document_download_url") {
      const kind = typeof body.kind === "string" ? body.kind.trim() : "";
      const documentId = typeof body.documentId === "string" ? body.documentId.trim() : "";
      if ((kind !== "source_pdf" && kind !== "sheet") || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentId)) {
        return jsonResponse({ code: "fc_invalid_document_request" }, 400);
      }
      const { data: allowed, error: allowErr } = await callerClient.rpc("voiceup_fc_authorize_document_download_v1", {
        p_workspace_id: workspaceId, p_campaign_id: campaignId, p_kind: kind, p_id: documentId
      });
      if (allowErr || !allowed?.path) return jsonResponse({ code: "document_download_forbidden" }, 403);
      const { data: signed, error: signErr } = await admin.storage
        .from("campaign-private")
        .createSignedUrl(String(allowed.path), 60, { download: String(allowed.filename ?? "document") });
      if (signErr || !signed?.signedUrl) return jsonResponse({ code: "fc_download_unavailable" }, 500);
      return jsonResponse({ url: signed.signedUrl, filename: allowed.filename, expiresInSeconds: 60 });
    }

    return jsonResponse({ code: "unsupported_action", error: `Unsupported action: ${action}` }, 400);
  } catch (error) {
    if (error instanceof Response) return error;
    return jsonResponse({ error: error instanceof Error ? error.message : "Field Collection request failed." }, 500);
  }
});
