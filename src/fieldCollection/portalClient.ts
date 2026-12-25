import { registrationQuality, storageOutcome, type SheetStorageConfirmation } from "./storageLifecycle.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";
import type { DocumentFields } from "../documentIntelligence/index.ts";
import type {
  AdaptiveCorrectionRule,
  BatchApprovalResult,
  ClaimedProcessingJob,
  FieldCollectionActorAuthorization,
  OperationalCampaignScope,
  OperationalSummarySnapshot,
  PaperConsentAttestation,
  RowApprovalOutcome,
  RowPersistenceSummary,
  ServerFieldCollectionBatch,
  ServerReviewRowItem,
  SheetLayoutTemplate,
  StagedOriginalPdfEvidence
} from "./types.ts";

export interface FieldCollectionPortalContextResponse {
  authorization: FieldCollectionActorAuthorization;
  recentBatches: ServerFieldCollectionBatch[];
  activeQueueDepth: number;
  failedJobsCount?: number;
  operationalSummary?: OperationalSummarySnapshot | null;
  layoutTemplates?: SheetLayoutTemplate[];
  correctionRules?: AdaptiveCorrectionRule[];
}

export interface RegisterSheetResponse {
  accepted: boolean;
  duplicateImage?: boolean;
  reason?: string;
  existingSheetId?: string;
  existingBatchId?: string;
  signedUploadUrl?: string;
  signedToken?: string;
  objectPath?: string;
  sheet?: { sheet_id: string };
  confirmation?: SheetStorageConfirmation;
}

export async function confirmStoredSheet(workspaceId: string, campaignId: string, sheetId: string, requestOcr: boolean, fetcher: typeof fetch = fetch): Promise<SheetStorageConfirmation> {
  const result = await invokeFieldCollectionFunction<SheetStorageConfirmation>(
    { action: "confirm_sheet_upload", workspaceId, campaignId, sheetId, requestOcr }, fetcher
  );
  storageOutcome(result, sheetId, requestOcr);
  return result;
}

function getEnvConfig(): { url: string; anonKey: string } | null {
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
  const url = metaEnv?.VITE_SUPABASE_URL;
  const anonKey = metaEnv?.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export async function invokeFieldCollectionFunction<T>(
  payload: Record<string, unknown>,
  fetcher: typeof fetch = fetch
): Promise<T> {
  const cfg = getEnvConfig();
  if (!cfg) {
    throw new Error("Supabase configuration is unavailable for Field Collection.");
  }
  const client = getVoiceupSupabaseClient(cfg.url, cfg.anonKey);
  const { data: sessionData, error: sessionErr } = await client.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (sessionErr || !accessToken) {
    throw new Error("Active authenticated session is required for Field Collection.");
  }

  const response = await fetcher(`${cfg.url.replace(/\/$/, "")}/functions/v1/voiceup-field-collection`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: cfg.anonKey,
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify(payload)
  });

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Registration uses 409 for an explicitly rejected duplicate. Preserve the
    // typed rejection so the batch reports the blocked page and never uploads it.
    if (response.status === 409 && payload.action === "prepare_upload_and_register_sheet" &&
        body?.accepted === false && body?.duplicateImage === true && body?.reason === "fc_duplicate_sheet_image") {
      return body as T;
    }
    const message = typeof body?.error === "string"
      ? body.error
      : typeof body?.code === "string"
        ? body.code
        : `Field Collection error (${response.status})`;
    const err = new Error(message) as Error & { status?: number; payload?: unknown };
    err.status = response.status;
    err.payload = body;
    throw err;
  }
  return body as T;
}

export async function listOperationalFieldCampaigns(
  fetcher?: typeof fetch
): Promise<{ actorUserId: string; accountId: string | null; campaigns: OperationalCampaignScope[]; verifiedScopeContract?: 1 }> {
  return invokeFieldCollectionFunction({ action: "list_operational_campaigns" }, fetcher);
}

export async function getFieldCollectionPortalContext(
  workspaceId: string,
  campaignId: string,
  fetcher?: typeof fetch
): Promise<FieldCollectionPortalContextResponse> {
  return invokeFieldCollectionFunction(
    { action: "get_portal_context", workspaceId, campaignId },
    fetcher
  );
}

export async function createOrResumeFieldCollectionBatch(
  workspaceId: string,
  campaignId: string,
  options: { captureSource?: "camera" | "upload" | "pdf" | "manual" | "mixed"; clientBatchKey?: string; locationReference?: Record<string, string> | null },
  fetcher?: typeof fetch
): Promise<{ batch: ServerFieldCollectionBatch }> {
  return invokeFieldCollectionFunction(
    {
      action: "create_or_resume_batch",
      workspaceId,
      campaignId,
      captureSource: options.captureSource ?? "mixed",
      clientBatchKey: options.clientBatchKey ?? null,
      locationReference: options.locationReference ?? null
    },
    fetcher
  );
}

export async function uploadOriginalPdfToPrivateStorage(
  workspaceId: string,
  campaignId: string,
  batchId: string,
  pdf: StagedOriginalPdfEvidence,
  fetcher: typeof fetch = fetch
): Promise<{
  documentId: string;
  fileSha256: string;
  privateStoragePath: string;
  alreadyStored: boolean;
  uploadVerified: boolean;
}> {
  const reg = await invokeFieldCollectionFunction<{
    accepted: boolean;
    alreadyStored?: boolean;
    uploadVerified?: boolean;
    signedUploadUrl?: string | null;
    objectPath?: string;
    document?: { document_id: string; file_sha256: string; private_storage_path: string };
  }>(
    {
      action: "prepare_upload_and_register_source_document",
      workspaceId,
      campaignId,
      batchId,
      sourceFilename: pdf.file.name,
      fileSha256: pdf.sha256,
      byteSize: pdf.byteSize,
      pageCount: pdf.pageCount,
      pageDimensions: pdf.pageDimensions
    },
    fetcher
  );

  const documentId = reg.document?.document_id ?? "";
  const privateStoragePath = reg.document?.private_storage_path ?? reg.objectPath ?? "";
  if (!reg.accepted || !documentId) {
    throw new Error("Original PDF source document registration failed.");
  }

  if (!reg.signedUploadUrl && !(reg.alreadyStored && reg.uploadVerified)) {
    throw new Error("PDF storage is not confirmed.");
  }

  if (reg.signedUploadUrl) {
    const putRes = await fetcher(reg.signedUploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: pdf.file
    });
    if (!putRes.ok) {
      throw new Error(`Original PDF private upload failed (${putRes.status}).`);
    }
    const confirmation = await invokeFieldCollectionFunction<{ confirmed: boolean }>(
      {
        action: "confirm_source_document_upload",
        workspaceId,
        campaignId,
        documentId
      },
      fetcher
    );

    if (confirmation.confirmed !== true) {
      throw new Error("PDF storage confirmation failed. Retry the upload.");
    }
  }

  return {
    documentId,
    fileSha256: reg.document?.file_sha256 ?? pdf.sha256,
    privateStoragePath,
    alreadyStored: Boolean(reg.alreadyStored),
    uploadVerified: true
  };
}

export async function uploadSheetToPrivateStorage(
  workspaceId: string,
  campaignId: string,
  batchId: string,
  sheet: {
    sourceKind: "camera" | "upload" | "pdf_page";
    sourceFilename: string;
    sourcePageNumber: number;
    sourcePageCount?: number;
    width?: number;
    height?: number;
    originalDocumentId?: string;
    sourcePdfSha256?: string;
    fileSha256: string;
    byteSize: number;
    blob: Blob;
    quality: unknown;
  },
  fetcher: typeof fetch = fetch,
  requestOcr: boolean = true
): Promise<RegisterSheetResponse> {
  const reg = await invokeFieldCollectionFunction<RegisterSheetResponse>(
    {
      action: "prepare_upload_and_register_sheet",
      workspaceId,
      campaignId,
      batchId,
      sourceKind: sheet.sourceKind,
      sourceFilename: sheet.sourceFilename,
      sourcePageNumber: sheet.sourcePageNumber,
      sourcePageCount: sheet.sourcePageCount,
      width: sheet.width,
      height: sheet.height,
      originalDocumentId: sheet.originalDocumentId,
      originalDocumentSha256: sheet.sourcePdfSha256,
      fileSha256: sheet.fileSha256,
      byteSize: sheet.byteSize,
      quality: registrationQuality(sheet.quality)
    },
    fetcher
  );

  if (!reg.accepted) {
    return reg;
  }

  const sheetId = reg.sheet?.sheet_id;

  if (!sheetId) {
    throw new Error("Sheet registration did not return an identifier.");
  }

  if (reg.signedUploadUrl) {
    if (sheet.blob.size === 0 || sheet.blob.size !== sheet.byteSize) {
      throw new Error("Original image binary is missing or incomplete.");
    }

    const putRes = await fetcher(reg.signedUploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": sheet.blob.type || "image/jpeg"
      },
      body: sheet.blob
    });

    if (!putRes.ok) {
      throw new Error(`Private evidence upload failed (${putRes.status}).`);
    }
  }

  const confirmation = await confirmStoredSheet(workspaceId, campaignId, sheetId, requestOcr, fetcher);
  return { ...reg, confirmation };
}

export async function saveReconciledSheetRows(
  workspaceId: string,
  campaignId: string,
  batchId: string,
  sheetId: string,
  rows: readonly Record<string, unknown>[],
  fetcher?: typeof fetch
): Promise<RowPersistenceSummary> {
  return invokeFieldCollectionFunction(
    {
      action: "upsert_sheet_rows",
      workspaceId,
      campaignId,
      batchId,
      sheetId,
      rows
    },
    fetcher
  );
}

export async function listPaginatedReviewRows(
  workspaceId: string,
  campaignId: string,
  options: {
    status?: string | null;
    cursorCreatedAt?: string | null;
    cursorRowId?: string | null;
    limit?: number;
    /** Only the rows this reviewer has claimed (parallel review). */
    claimed?: boolean;
    /** Only incomplete (parked) records in this user's scope. */
    parked?: boolean;
  } = {},
  fetcher?: typeof fetch
): Promise<{ items: ServerReviewRowItem[]; limit: number; operationalRole: string }> {
  return invokeFieldCollectionFunction(
    {
      action: "list_review_rows",
      workspaceId,
      campaignId,
      status: options.status === undefined ? "needs_review" : options.status,
      cursorCreatedAt: options.cursorCreatedAt ?? null,
      cursorRowId: options.cursorRowId ?? null,
      limit: options.limit ?? 25,
      claimed: options.claimed === true,
      parked: options.parked === true
    },
    fetcher
  );
}

export async function approveServerReviewRow(
  workspaceId: string,
  campaignId: string,
  params: {
    rowId: string;
    expectedVersion: number;
    fields: DocumentFields;
    consent: PaperConsentAttestation;
  },
  fetcher?: typeof fetch
): Promise<RowApprovalOutcome> {
  return invokeFieldCollectionFunction(
    {
      action: "approve_review_row",
      workspaceId,
      campaignId,
      rowId: params.rowId,
      expectedVersion: params.expectedVersion,
      fields: params.fields,
      consent: params.consent
    },
    fetcher
  );
}

export type RowAttestation = {
  rowId: string;
  paperConsentRecorded: boolean;
  smsConsent: boolean;
  whatsappConsent: boolean;
  noOngoingCommunications: boolean;
  collectorNote: string | null;
  attestedAt: string;
};

/** Collector records what the participant ticked on paper. The reviewer still confirms at approval. */
export async function recordRowAttestation(
  workspaceId: string,
  campaignId: string,
  params: {
    rowId?: string;
    sheetId?: string;
    sheetRowIndex?: number;
    consent: Omit<RowAttestation, "rowId" | "collectorNote" | "attestedAt">;
    note?: string;
  },
  fetcher?: typeof fetch
): Promise<{ rowId: string; recorded: boolean }> {
  return invokeFieldCollectionFunction(
    {
      action: "record_row_attestation",
      workspaceId,
      campaignId,
      rowId: params.rowId,
      sheetId: params.sheetId,
      sheetRowIndex: params.sheetRowIndex,
      consent: params.consent,
      note: params.note ?? null
    },
    fetcher
  );
}

export async function getRowAttestations(
  workspaceId: string,
  campaignId: string,
  rowIds: ReadonlyArray<string>,
  fetcher?: typeof fetch
): Promise<{ attestations: RowAttestation[] }> {
  return invokeFieldCollectionFunction(
    { action: "get_row_attestations", workspaceId, campaignId, rowIds },
    fetcher
  );
}

export async function approveServerReviewBatch(
  workspaceId: string,
  campaignId: string,
  items: ReadonlyArray<{
    rowId: string;
    expectedVersion: number;
    fields: DocumentFields;
    consent: PaperConsentAttestation;
  }>,
  fetcher?: typeof fetch
): Promise<BatchApprovalResult> {
  return invokeFieldCollectionFunction(
    {
      action: "approve_review_batch",
      workspaceId,
      campaignId,
      items
    },
    fetcher
  );
}

export async function rejectOrCorrectServerReviewRow(
  workspaceId: string,
  campaignId: string,
  params: {
    rowId: string;
    expectedVersion: number;
    rowAction: "reject" | "correct_and_requeue" | "save_draft";
    fields?: DocumentFields;
    reason?: string;
  },
  fetcher?: typeof fetch
): Promise<{ code: string; blocking: boolean; rowId?: string; reviewStatus?: string; rowVersion?: number; message?: string }> {
  return invokeFieldCollectionFunction(
    {
      action: "reject_or_correct_row",
      workspaceId,
      campaignId,
      rowId: params.rowId,
      expectedVersion: params.expectedVersion,
      rowAction: params.rowAction,
      fields: params.fields,
      reason: params.reason
    },
    fetcher
  );
}

export async function retryFailedFieldCollectionJobs(
  workspaceId: string,
  campaignId: string,
  batchId?: string,
  fetcher?: typeof fetch
): Promise<{ requeued: number }> {
  return invokeFieldCollectionFunction(
    { action: "retry_failed_jobs", workspaceId, campaignId, batchId },
    fetcher
  );
}

export async function claimProcessingJobs(
  workspaceId: string,
  campaignId: string,
  options: { workerId: string; jobKind?: string; limit?: number },
  fetcher?: typeof fetch
): Promise<{ workerId: string; jobs: ClaimedProcessingJob[] }> {
  return invokeFieldCollectionFunction(
    {
      action: "claim_processing_jobs",
      workspaceId,
      campaignId,
      workerId: options.workerId,
      jobKind: options.jobKind ?? "ocr_extract",
      limit: options.limit ?? 5
    },
    fetcher
  );
}

export async function heartbeatProcessingJob(
  workspaceId: string,
  campaignId: string,
  jobId: string,
  workerId: string,
  fetcher?: typeof fetch
): Promise<{ extended: boolean }> {
  return invokeFieldCollectionFunction(
    { action: "heartbeat_processing_job", workspaceId, campaignId, jobId, workerId },
    fetcher
  );
}

export async function completeProcessingJob(
  workspaceId: string,
  campaignId: string,
  jobId: string,
  workerId: string,
  result: Record<string, unknown>,
  fetcher?: typeof fetch
): Promise<{ completed: boolean }> {
  return invokeFieldCollectionFunction(
    { action: "complete_processing_job", workspaceId, campaignId, jobId, workerId, result },
    fetcher
  );
}

export async function failProcessingJob(
  workspaceId: string,
  campaignId: string,
  jobId: string,
  workerId: string,
  error: string,
  retryDelaySeconds = 30,
  fetcher?: typeof fetch
): Promise<{ status: string }> {
  return invokeFieldCollectionFunction(
    { action: "fail_processing_job", workspaceId, campaignId, jobId, workerId, error, retryDelaySeconds },
    fetcher
  );
}

export async function allocateFieldCollectionWork(
  workspaceId: string,
  campaignId: string,
  params: { batchId: string; assignedReviewerUserId?: string | null; assignedCollectorUserId?: string | null },
  fetcher?: typeof fetch
): Promise<{ batch: ServerFieldCollectionBatch }> {
  return invokeFieldCollectionFunction(
    { action: "allocate_work", workspaceId, campaignId, ...params },
    fetcher
  );
}

export async function saveSheetLayoutTemplate(
  workspaceId: string,
  campaignId: string,
  params: { templateName: string; columnMap: Record<string, string>; headerDefaults: Partial<DocumentFields>; headerSignature?: string[] },
  fetcher?: typeof fetch
): Promise<{ template: SheetLayoutTemplate }> {
  return invokeFieldCollectionFunction(
    { action: "save_layout_template", workspaceId, campaignId, ...params },
    fetcher
  );
}

export async function saveAdaptiveCorrectionRule(
  workspaceId: string,
  campaignId: string,
  params: { fieldName: "village" | "district" | "state" | "header_label"; sourcePattern: string; replacementValue: string },
  fetcher?: typeof fetch
): Promise<{ rule: AdaptiveCorrectionRule }> {
  return invokeFieldCollectionFunction(
    { action: "save_correction_rule", workspaceId, campaignId, ...params },
    fetcher
  );
}

export async function checkServerDuplicateSupporters(
  workspaceId: string,
  campaignId: string,
  phones: string[],
  fetcher?: typeof fetch
): Promise<{ matches: Array<{ phone: string; source: "paper" | "online"; supporterId: string; name: string }> }> {
  return invokeFieldCollectionFunction(
    { action: "check_duplicate_supporters", workspaceId, campaignId, phones },
    fetcher
  );
}

export async function getQueueBackpressureStatus(
  workspaceId: string,
  campaignId: string,
  fetcher?: typeof fetch
): Promise<{
  backpressure: {
    queued: number;
    activeLeased: number;
    expiredLeases: number;
    retryScheduled: number;
    deadLetter: number;
    maxConcurrentLeases: number;
    backpressureActive: boolean;
    recommendedWorkerLimit: number;
  };
}> {
  return invokeFieldCollectionFunction(
    { action: "get_queue_backpressure_status", workspaceId, campaignId },
    fetcher
  );
}

export async function runDurableServerWorkerTick(
  workspaceId: string,
  campaignId: string,
  workerId?: string,
  fetcher?: typeof fetch
): Promise<{
  workerId: string;
  backpressureActive: boolean;
  reaped: { reapedTotal: number; requeued: number; deadLettered: number };
  claimed: number;
  succeeded: number;
  routedManual: number;
  retried: number;
}> {
  return invokeFieldCollectionFunction(
    { action: "run_durable_worker_tick", workspaceId, campaignId, workerId },
    fetcher
  );
}

/**
 * Self-registers the signed-in caller as a restricted uploader (existing "collector" role: own batches only).
 * Succeeds only when a campaign administrator opted the campaign in and the caller has a verified email.
 */
export async function joinAsFieldUploader(
  workspaceId: string,
  campaignId: string
): Promise<{ joined: boolean; alreadyAuthorized?: boolean; operationalRole?: string }> {
  const cfg = getEnvConfig();
  if (!cfg) throw new Error("Supabase configuration is unavailable for Field Collection.");
  const client = getVoiceupSupabaseClient(cfg.url, cfg.anonKey);
  const { data, error } = await client.rpc("voiceup_fc_join_as_uploader_v1", { p_workspace_id: workspaceId, p_campaign_id: campaignId });
  if (error) throw new Error(error.message || "uploader_join_failed");
  return data as { joined: boolean; alreadyAuthorized?: boolean; operationalRole?: string };
}

export interface FieldCollectionDocumentItem {
  kind: "source_pdf" | "sheet"; id: string; filename: string; byteSize: number; sha256: string;
  pageCount: number; batchId: string | null; createdAt: string; ownedByMe: boolean;
}

/** Own-document history (restricted uploaders see only their own; administrators see the campaign). */
export async function listMyFieldCollectionDocuments(workspaceId: string, campaignId: string, limit = 50): Promise<FieldCollectionDocumentItem[]> {
  const cfg = getEnvConfig();
  if (!cfg) throw new Error("Supabase configuration is unavailable for Field Collection.");
  const client = getVoiceupSupabaseClient(cfg.url, cfg.anonKey);
  const { data, error } = await client.rpc("voiceup_fc_list_my_documents_v1", { p_workspace_id: workspaceId, p_campaign_id: campaignId, p_limit: limit });
  if (error) throw new Error(error.message || "document_list_failed");
  return (data ?? []) as FieldCollectionDocumentItem[];
}

export async function getFieldCollectionDocumentDownloadUrl(
  workspaceId: string, campaignId: string, kind: "source_pdf" | "sheet", documentId: string, fetcher?: typeof fetch
): Promise<{ url: string; filename: string }> {
  return invokeFieldCollectionFunction({ action: "get_document_download_url", workspaceId, campaignId, kind, documentId }, fetcher);
}

/** Revocation-checked streaming download (IR-12): re-verifies authorization on every fetch, zero bearer signed URL. */
export async function downloadFieldCollectionDocument(
  workspaceId: string, campaignId: string, kind: "source_pdf" | "sheet", documentId: string, fallbackFilename: string, fetcher: typeof fetch = fetch
): Promise<{ blob: Blob; filename: string }> {
  const cfg = getEnvConfig();
  if (!cfg) throw new Error("Supabase configuration is unavailable for Field Collection.");
  const client = getVoiceupSupabaseClient(cfg.url, cfg.anonKey);
  const { data: sessionData, error: sessionErr } = await client.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (sessionErr || !accessToken) throw new Error("Active authenticated session is required for Field Collection.");
  const response = await fetcher(`${cfg.url.replace(/\/$/, "")}/functions/v1/voiceup-field-collection`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: cfg.anonKey,
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({ action: "download_authorized_document", workspaceId, campaignId, kind, documentId })
  });
  if (!response.ok) {
    throw new Error(response.status === 403 ? "document_download_forbidden" : `Field Collection download failed (${response.status})`);
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const filename = match?.[1] || fallbackFilename;
  return { blob: await response.blob(), filename };
}

/** Server-side public campaign resolution (published + opted-in only). Returns null when unavailable; never trusts URL ids. */
export async function resolvePublicUploadScope(campaignSlug: string): Promise<{ workspaceId: string; campaignId: string; slug: string } | null> {
  const cfg = getEnvConfig();
  if (!cfg) return null;
  const client = getVoiceupSupabaseClient(cfg.url, cfg.anonKey);
  const { data, error } = await client.rpc("voiceup_fc_resolve_public_campaign_scope_v1", { p_slug: campaignSlug });
  if (error || !data || typeof data !== "object") return null;
  const d = data as { workspaceId?: string; campaignId?: string; slug?: string };
  return d.workspaceId && d.campaignId ? { workspaceId: d.workspaceId, campaignId: d.campaignId, slug: d.slug ?? campaignSlug } : null;
}

export interface FieldCollectionDocumentPage {
  items: Array<FieldCollectionDocumentItem & { isOriginal: boolean; mediaType: "pdf" | "image"; uploaderId?: string | null; state?: string | null; district?: string | null }>;
  hasMore: boolean;
  nextCursor: { createdAt: string; id: string } | null;
}
export interface FieldCollectionDocumentFilters {
  media?: "pdf" | "image"; origin?: "original" | "derived_page"; from?: string; to?: string;
  batch?: string; uploader?: string; state?: string; district?: string;
}

/** Server-side keyset pagination over the existing source-document and sheet metadata (no duplicate archive store). */
export async function listFieldCollectionDocumentsPage(
  workspaceId: string, campaignId: string,
  options: { limit?: number; cursor?: { createdAt: string; id: string } | null; filters?: FieldCollectionDocumentFilters } = {}
): Promise<FieldCollectionDocumentPage> {
  const cfg = getEnvConfig();
  if (!cfg) throw new Error("Supabase configuration is unavailable for Field Collection.");
  const client = getVoiceupSupabaseClient(cfg.url, cfg.anonKey);
  const f = options.filters ?? {};
  const { data, error } = await client.rpc("voiceup_fc_list_documents_page_v1", {
    p_workspace_id: workspaceId, p_campaign_id: campaignId, p_limit: options.limit ?? 50,
    p_after_created: options.cursor?.createdAt ?? null, p_after_id: options.cursor?.id ?? null,
    p_media: f.media ?? null, p_origin: f.origin ?? null, p_from: f.from || null, p_to: f.to || null,
    p_batch: f.batch || null, p_uploader: f.uploader || null, p_state: f.state?.trim() || null, p_district: f.district?.trim() || null
  });
  if (error) throw new Error(error.message || "document_page_failed");
  return data as FieldCollectionDocumentPage;
}
