import type { DetectedSheetLayout, DocumentFieldName, DocumentFields, DocumentImageQuality } from "../documentIntelligence/index.ts";
import type { ReconciledSheetRow, EvidenceBoundingBox } from "../documentIntelligence/consensus.ts";

export type OperationalFieldRole = "collector" | "volunteer" | "reviewer" | "coordinator" | "campaign_admin";

export interface OperationalCampaignScope {
  workspaceId: string;
  campaignId: string;
  operationalRole: OperationalFieldRole | string;
  jurisdictionId?: string;
}

export interface FieldCollectionActorAuthorization {
  authorized: boolean;
  reason?: string;
  workspaceId: string;
  campaignId: string;
  actorUserId?: string;
  accountId?: string | null;
  coordinatorId?: string | null;
  operationalRole: OperationalFieldRole | "none";
  canCapture: boolean;
  canReview: boolean;
  canApprove: boolean;
  canAssign?: boolean;
  campaignWide?: boolean;
  jurisdictionScoped: boolean;
  jurisdictionPath: string[];
}

export interface ServerFieldCollectionBatch {
  batch_id: string;
  capture_source: "camera" | "upload" | "pdf" | "manual" | "mixed";
  status: string;
  total_sheets: number;
  processed_sheets: number;
  total_rows: number;
  approved_rows: number;
  failed_rows: number;
  assigned_reviewer_user_id?: string | null;
  assigned_collector_user_id?: string | null;
  client_batch_key?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OperationalSummarySnapshot {
  totalRows: number;
  pendingReviewRows: number;
  approvedRows: number;
  rejectedRows: number;
  duplicateBlockedRows: number;
  failedRows: number;
  todayProcessedRows: number;
}

export interface SheetLayoutTemplate {
  template_id: string;
  template_name: string;
  version: number;
  column_map: Record<string, string>;
  header_defaults: Partial<DocumentFields>;
  /** Printed header words of the blank form; empty for legacy templates. */
  header_signature?: string[];
  active?: boolean;
  created_at: string;
}

export interface AdaptiveCorrectionRule {
  rule_id: string;
  field_name: "village" | "district" | "state" | "header_label";
  source_pattern: string;
  replacement_value: string;
  version: number;
  created_at: string;
}

/** Per-channel consent exactly as ticked on the original paper sheet. Never inferred. */
export interface PaperChannelConsent {
  smsConsent: boolean;
  whatsappConsent: boolean;
  noOngoingCommunications: boolean;
}

export interface PaperConsentAttestation {
  paperConsentRecorded: boolean;
  consentSource: "paper_field_collection";
  smsConsent?: boolean;
  whatsappConsent?: boolean;
  noOngoingCommunications?: boolean;
  consentPurpose?: string;
}

export interface RowApprovalOutcome {
  code: string;
  blocking: boolean;
  message: string;
  rowId: string;
  supporterId?: string;
  matchedSupporterId?: string;
  rowVersion?: number;
}

export interface BatchApprovalResult {
  total: number;
  approved: number;
  alreadyApproved: number;
  duplicateBlocked: number;
  failed: number;
  outcomes: RowApprovalOutcome[];
}

export interface ServerReviewRowItem {
  /** Present only in the Incomplete view: why the record was parked. */
  followup?: { reasons: string[]; note: string | null; parkedAt: string; parkedBy: string };
  rowId: string;
  sheetId: string;
  batchId: string;
  sheetRowIndex: number;
  reportedSerialNumber: number | null;
  missingBeforeRow: boolean;
  extractedFields: DocumentFields;
  candidateValues: Partial<Record<DocumentFieldName, string[]>>;
  fieldConfidences: Record<string, number>;
  conflictingFields: DocumentFieldName[];
  missingFields: DocumentFieldName[];
  evidenceBbox: EvidenceBoundingBox | null;
  consensusConfidence: number;
  reviewStatus: "pending" | "needs_review" | "approved" | "rejected" | "duplicate_blocked" | "failed";
  failureReason?: string | null;
  supporterId?: string | null;
  rowVersion: number;
  createdAt: string;
  privateStoragePath: string;
  fileSha256?: string | null;
  byteSize?: number | null;
  signedEvidenceUrl?: string | null;
  sourceFilename: string;
  sourcePageNumber: number;
  sourcePageCount?: number | null;
  originalDocumentId?: string | null;
  originalDocumentSha256?: string | null;
  originalDocumentStoragePath?: string | null;
  signedOriginalDocumentUrl?: string | null;
  reviewReasons?: string[];
  jurisdictionLabel?: string;
}

export interface StagedOriginalPdfEvidence {
  file: File;
  sha256: string;
  byteSize: number;
  pageCount: number;
  pageDimensions: Array<{ pageNumber: number; width: number; height: number; pageSha256?: string }>;
  serverDocumentId?: string;
  privateStoragePath?: string;
}

export interface StagedIngestSheet {
  localSheetId: string;
  sourceKind: "camera" | "upload" | "pdf_page";
  sourceFilename: string;
  sourcePageNumber: number;
  sourcePageCount?: number;
  width?: number;
  height?: number;
  blob: Blob;
  byteSize: number;
  fileSha256: string;
  sourcePdfSha256?: string;
  originalDocumentId?: string;
  originalDocumentStoragePath?: string;
  quality: DocumentImageQuality;
  status: "queued" | "duplicate_blocked" | "uploading" | "uploaded" | "ocr_ready" | "needs_manual_transcription" | "failed";
  manualRecoveryRequired?: boolean;
  error?: string;
  serverSheetId?: string;
  reconciledRows?: ReconciledSheetRow[];
  missingSerialNumbers?: number[];
  layoutId?: string;
  pdfTextHint?: string;
  detectedLayout?: DetectedSheetLayout;
  /** Which blank-form template this sheet was matched to; unknown/ambiguous means default parsing and mandatory review. */
  layoutMatch?: { status: "recognized" | "ambiguous" | "unknown" | "no_signatures"; templateName?: string; version?: number; score: number };
}

export interface RowPersistenceSummary {
  manualSlot?: number;
  savedCount: number;
  expectedUniqueRowCount?: number;
  insertedCount?: number;
  updatedCount?: number;
  preservedImmutableCount?: number;
  conflictCount?: number;
  failedCount?: number;
  missingRowIndexes?: number[];
  reconciledRowIndexes?: number[];
  persistenceAttemptId?: string;
  completeReconciliation?: boolean;
  zeroRowsRoutedToManual?: boolean;
}

export interface ClaimedProcessingJob {
  job_id: string;
  workspace_id: string;
  campaign_id: string;
  batch_id: string | null;
  sheet_id: string | null;
  job_kind: "ocr_extract" | "consensus_reconcile" | "batch_approve" | "notification_dispatch";
  status: string;
  attempts: number;
  max_attempts: number;
  lease_owner?: string | null;
  leased_until?: string | null;
  payload: Record<string, unknown>;
  sheet?: {
    sheet_id: string;
    private_storage_path: string;
    file_sha256?: string | null;
    byte_size?: number | null;
    image_width?: number | null;
    image_height?: number | null;
    source_filename: string;
    source_page_number: number;
    source_page_count?: number | null;
    original_document_id?: string | null;
    original_document_sha256?: string | null;
    original_document_storage_path?: string | null;
    signedEvidenceUrl?: string | null;
    signedOriginalDocumentUrl?: string | null;
  };
}

export interface CapacityEstimateInput {
  targetSignatures: number;
  signaturesPerSheet: number;
  averageCompressedSheetKb: number;
  exceptionRateForHumanReview: number;
  dailyActiveReviewers: number;
  reviewsPerReviewerPerHour: number;
  reviewHoursPerDay: number;
  freeLocalOcrSecondsPerSheet: number;
  workerConcurrency: number;
}

export interface CapacityEstimateReport {
  targetSignatures: number;
  estimatedSheets: number;
  estimatedEvidenceStorageGb: number;
  estimatedRowIndexStorageGb: number;
  estimatedExceptionRows: number;
  dailyReviewCapacityRows: number;
  daysToClearHumanReview: number;
  singleWorkerOcrHours: number;
  distributedOcrWallHours: number;
  workspaceJsonAntiBloatBytesSavedPerMillionRowsMb: number;
  backpressureSafe: boolean;
  warnings: string[];
}
