import type { ScanReviewItem, Signer } from "./types";
import type { ScanApprovalResultCode, ScanApprovalRpcResult } from "./backend";
import { canonicalPublicSigningPhone } from "./publicSigningJourney.ts";
import { normalizeAccountId, normalizeEmailIdentifier } from "./universalIdentity.ts";

export type PaperBatchRowOutcomeStatus =
  | "approved"
  | "already_approved"
  | "duplicate_blocked"
  | "validation_failed"
  | "consent_missing"
  | "stale_conflict"
  | "failed";

export interface PaperBatchRowOutcome {
  reviewItemId: string;
  fileName: string;
  supporterName: string;
  code: ScanApprovalResultCode | "local_preflight";
  status: PaperBatchRowOutcomeStatus;
  blocking: boolean;
  retryable: boolean;
  message: string;
  supporterId?: string;
  matchedSupporterId?: string;
}

export interface PaperBatchProgress {
  batchId: string;
  completed: number;
  total: number;
  currentReviewItemId?: string;
}

export interface PaperScanApprovalRunOptions {
  onProgress?: (progress: PaperBatchProgress) => void;
}

export interface ScanApprovalCounts {
  approved: number;
  skippedAlreadyApproved: number;
  skippedDuplicate: number;
  validationFailed: number;
  consentMissing: number;
  staleConflict: number;
  failed: number;
  operatorMessage?: string;
  batchId?: string;
  outcomes?: PaperBatchRowOutcome[];
}

export function createScanApprovalCounts(): ScanApprovalCounts {
  return {
    approved: 0,
    skippedAlreadyApproved: 0,
    skippedDuplicate: 0,
    validationFailed: 0,
    consentMissing: 0,
    staleConflict: 0,
    failed: 0
  };
}

export function attachScanApprovalMeta(
  counts: ScanApprovalCounts,
  meta: { batchId?: string; outcomes?: PaperBatchRowOutcome[] }
): ScanApprovalCounts {
  Object.defineProperties(counts, {
    ...(meta.batchId !== undefined
      ? { batchId: { value: meta.batchId, enumerable: false, configurable: true, writable: true } }
      : {}),
    ...(meta.outcomes !== undefined
      ? { outcomes: { value: meta.outcomes, enumerable: false, configurable: true, writable: true } }
      : {})
  });
  return counts;
}

export function isRetryablePaperApprovalCode(
  code: ScanApprovalResultCode | "local_preflight"
): boolean {
  return code === "system_error" || code === "stale_review_version";
}

export function classifyPaperBatchOutcomeStatus(
  code: ScanApprovalResultCode | "local_preflight"
): PaperBatchRowOutcomeStatus {
  if (code === "approval_completed") return "approved";
  if (
    code === "approval_already_completed"
    || code === "existing_supporter_returned"
    || code === "already_approved"
  ) return "already_approved";
  if (
    code === "exact_phone_duplicate_blocked"
    || code === "verified_account_duplicate_blocked"
    || code === "verified_email_duplicate_blocked"
    || code === "conflicting_identity_blocked"
    || code === "same_source_row_blocked"
  ) return "duplicate_blocked";
  if (code === "validation_failed") return "validation_failed";
  if (code === "consent_missing" || code === "local_preflight") return "consent_missing";
  if (code === "stale_review_version") return "stale_conflict";
  return "failed";
}

export function createPaperBatchRowOutcome(
  scan: ScanReviewItem,
  result: {
    code: ScanApprovalResultCode | "local_preflight";
    blocking: boolean;
    message: string;
    supporterId?: string;
    matchedSupporterId?: string;
  }
): PaperBatchRowOutcome {
  return {
    reviewItemId: scan.id,
    fileName: scan.fileName,
    supporterName: scan.parsedSigner?.name?.trim() || scan.fileName,
    code: result.code,
    status: classifyPaperBatchOutcomeStatus(result.code),
    blocking: result.blocking,
    retryable: isRetryablePaperApprovalCode(result.code),
    message: result.message,
    supporterId: result.supporterId,
    matchedSupporterId: result.matchedSupporterId
  };
}

export function mergeBatchRowOutcomes(
  existing: readonly PaperBatchRowOutcome[],
  updates: readonly PaperBatchRowOutcome[]
): PaperBatchRowOutcome[] {
  const byReviewId = new Map<string, PaperBatchRowOutcome>();
  for (const outcome of existing) byReviewId.set(outcome.reviewItemId, outcome);
  for (const outcome of updates) byReviewId.set(outcome.reviewItemId, outcome);
  return [...byReviewId.values()];
}

export function selectRetryableBatchRows(
  scans: readonly ScanReviewItem[],
  outcomes: readonly PaperBatchRowOutcome[] | undefined
): ScanReviewItem[] {
  if (!outcomes?.length) return [];
  const retryableIds = new Set(
    outcomes.filter((outcome) => outcome.retryable).map((outcome) => outcome.reviewItemId)
  );
  if (retryableIds.size === 0) return [];
  const selected = new Map<string, ScanReviewItem>();
  for (const scan of scans) {
    if (retryableIds.has(scan.id) && scan.status === "Needs review" && !selected.has(scan.id)) {
      selected.set(scan.id, scan);
    }
  }
  return [...selected.values()];
}

export function countScanApprovalResult(
  counts: ScanApprovalCounts,
  code: ScanApprovalResultCode
): void {
  if (code === "approval_completed") counts.approved += 1;
  else if (
    code === "approval_already_completed"
    || code === "existing_supporter_returned"
    || code === "already_approved"
  ) counts.skippedAlreadyApproved += 1;
  else if (
    code === "exact_phone_duplicate_blocked"
    || code === "verified_account_duplicate_blocked"
    || code === "verified_email_duplicate_blocked"
    || code === "conflicting_identity_blocked"
    || code === "same_source_row_blocked"
  ) {
    counts.skippedDuplicate += 1;
  } else if (code === "validation_failed") counts.validationFailed += 1;
  else if (code === "consent_missing") counts.consentMissing += 1;
  else if (code === "stale_review_version") counts.staleConflict += 1;
  else counts.failed += 1;
}

export async function runPaperScanApprovalBatch(
  campaignId: string,
  scans: readonly ScanReviewItem[],
  approve: (scan: ScanReviewItem) => Promise<ScanApprovalRpcResult & { supporter?: Signer }>,
  options?: PaperScanApprovalRunOptions
) {
  const counts = createScanApprovalCounts();
  const completedSupporterIds = new Set<string>();
  const committedSupporters: Signer[] = [];
  const outcomes: PaperBatchRowOutcome[] = [];
  const processed = new Set<string>();
  const batchId = `field-approval:${campaignId}:${scans.map((scan) => scan.id).sort().join(",")}`;
  let completed = 0;

  for (const scan of scans) {
    if (processed.has(scan.id)) {
      counts.skippedDuplicate += 1;
      outcomes.push(createPaperBatchRowOutcome(scan, {
        code: "same_source_row_blocked",
        blocking: true,
        message: "Duplicate review row in the same batch request."
      }));
      completed += 1;
      options?.onProgress?.({ batchId, completed, total: scans.length, currentReviewItemId: scan.id });
      continue;
    }
    processed.add(scan.id);
    if (scan.campaignId !== campaignId || scan.status === "Rejected") {
      counts.failed += 1;
      outcomes.push(createPaperBatchRowOutcome(scan, {
        code: "system_error",
        blocking: true,
        message: scan.status === "Rejected"
          ? "Rejected review items cannot be approved."
          : "Scan item does not belong to the active campaign."
      }));
      completed += 1;
      options?.onProgress?.({ batchId, completed, total: scans.length, currentReviewItemId: scan.id });
      continue;
    }
    try {
      const result = await approve(scan);
      if (result.reviewItemId !== scan.id || (result.code === "approval_completed" && !result.supporterId)) {
        counts.failed += 1;
        outcomes.push(createPaperBatchRowOutcome(scan, {
          code: "system_error",
          blocking: true,
          message: "Server response did not confirm a matching supporter record."
        }));
        completed += 1;
        options?.onProgress?.({ batchId, completed, total: scans.length, currentReviewItemId: scan.id });
        continue;
      }
      countScanApprovalResult(counts, result.code);
      outcomes.push(createPaperBatchRowOutcome(scan, result));
      if (scans.length === 1) counts.operatorMessage = result.message;
      if (result.code === "approval_completed" && result.supporterId) {
        completedSupporterIds.add(result.supporterId);
        if (result.supporter?.id === result.supporterId
            && result.supporter.campaignId === campaignId
            && result.supporter.sourceScanItemId === scan.id) {
          committedSupporters.push(result.supporter);
        }
      }
    } catch {
      // A transport failure can follow a commit. Reconcile from the server and
      // reuse the original approval key if the operator retries this row.
      counts.failed += 1;
      outcomes.push(createPaperBatchRowOutcome(scan, {
        code: "system_error",
        blocking: true,
        message: "The review item could not be approved safely. Retry after refreshing."
      }));
    }
    completed += 1;
    options?.onProgress?.({ batchId, completed, total: scans.length, currentReviewItemId: scan.id });
  }

  return attachScanApprovalMeta(counts, { batchId, outcomes }) && { counts, completedSupporterIds, committedSupporters, outcomes };
}

export async function approvePaperBatchWithRecovery(
  scans: ScanReviewItem[],
  approve: (
    scans: ScanReviewItem | ScanReviewItem[],
    options?: PaperScanApprovalRunOptions
  ) => Promise<ScanApprovalCounts>,
  options?: PaperScanApprovalRunOptions
): Promise<ScanApprovalCounts> {
  const uniqueScans = [...new Map(scans.map((row) => [row.id, row])).values()];
  try {
    return await approve(scans, options);
  } catch {
    // A lost batch response may include committed approvals. Retry the same
    // rows through the existing idempotent RPC and report each resulting status.
    const counts = createScanApprovalCounts();
    const outcomes: PaperBatchRowOutcome[] = [];
    const batchId = `recovery:${uniqueScans.map((scan) => scan.id).sort().join(",")}`;
    let completed = 0;
    for (const scan of uniqueScans) {
      try {
        const row = await approve(scan);
        counts.approved += row.approved;
        counts.skippedAlreadyApproved += row.skippedAlreadyApproved;
        counts.skippedDuplicate += row.skippedDuplicate;
        counts.validationFailed += row.validationFailed;
        counts.consentMissing += row.consentMissing;
        counts.staleConflict += row.staleConflict;
        counts.failed += row.failed;
        if (row.outcomes?.length) {
          outcomes.push(...row.outcomes);
        } else {
          const inferredCode: ScanApprovalResultCode =
            row.approved > 0 ? "approval_completed"
              : row.skippedAlreadyApproved > 0 ? "approval_already_completed"
                : row.skippedDuplicate > 0 ? "exact_phone_duplicate_blocked"
                  : row.validationFailed > 0 ? "validation_failed"
                    : row.consentMissing > 0 ? "consent_missing"
                      : row.staleConflict > 0 ? "stale_review_version"
                        : "system_error";
          outcomes.push(createPaperBatchRowOutcome(scan, {
            code: inferredCode,
            blocking: inferredCode !== "approval_completed" && inferredCode !== "approval_already_completed",
            message: row.operatorMessage || inferredCode
          }));
        }
      } catch {
        counts.failed += 1;
        outcomes.push(createPaperBatchRowOutcome(scan, {
          code: "system_error",
          blocking: true,
          message: "The review item could not be approved safely. Retry after refreshing."
        }));
      }
      completed += 1;
      options?.onProgress?.({ batchId, completed, total: uniqueScans.length, currentReviewItemId: scan.id });
    }
    return attachScanApprovalMeta(counts, { batchId, outcomes });
  }
}

export async function retryFailedPaperBatch(
  scans: readonly ScanReviewItem[],
  previousOutcomes: readonly PaperBatchRowOutcome[],
  approve: (
    scans: ScanReviewItem | ScanReviewItem[],
    options?: PaperScanApprovalRunOptions
  ) => Promise<ScanApprovalCounts>,
  options?: PaperScanApprovalRunOptions
): Promise<{ counts: ScanApprovalCounts; mergedOutcomes: PaperBatchRowOutcome[]; retriedCount: number }> {
  const retryRows = selectRetryableBatchRows(scans, previousOutcomes);
  if (retryRows.length === 0) {
    return {
      counts: createScanApprovalCounts(),
      mergedOutcomes: [...previousOutcomes],
      retriedCount: 0
    };
  }
  const counts = await approvePaperBatchWithRecovery(retryRows, approve, options);
  const mergedOutcomes = mergeBatchRowOutcomes(previousOutcomes, counts.outcomes ?? []);
  return { counts, mergedOutcomes, retriedCount: retryRows.length };
}

export function mergeApprovedPaperSupporters(
  current: readonly Signer[],
  authoritative: readonly Signer[]
): Signer[] {
  const ids = new Set(authoritative.map((signer) => signer.id));
  const sources = new Set(authoritative
    .filter((signer) => signer.sourceScanItemId)
    .map((signer) => JSON.stringify([signer.campaignId, signer.sourceScanItemId])));
  return [
    ...authoritative,
    ...current.filter((signer) => !ids.has(signer.id)
      && !sources.has(JSON.stringify([signer.campaignId, signer.sourceScanItemId])))
  ];
}

interface PlanScanApprovalsInput {
  campaignId: string;
  requestedScanItemIds: string[];
  scanItems: ScanReviewItem[];
  signers: Signer[];
  createSigner: (scan: ScanReviewItem, currentSigners: Signer[]) => Signer;
}

export interface ScanApprovalPlan {
  newSigners: Signer[];
  approvedScanItemIds: string[];
  counts: ScanApprovalCounts;
}

export function planScanApprovals({
  campaignId,
  requestedScanItemIds,
  scanItems,
  signers,
  createSigner
}: PlanScanApprovalsInput): ScanApprovalPlan {
  const counts = createScanApprovalCounts();
  const newSigners: Signer[] = [];
  const approvedScanItemIds = new Set<string>();
  const processedRequestIds = new Set<string>();
  const scanItemsById = new Map(scanItems.map((item) => [item.id, item]));
  const workingSigners = [...signers];

  for (const requestedScanItemId of requestedScanItemIds) {
    if (processedRequestIds.has(requestedScanItemId)) {
      counts.skippedDuplicate += 1;
      continue;
    }
    processedRequestIds.add(requestedScanItemId);

    const scan = scanItemsById.get(requestedScanItemId);
    if (!scan || scan.campaignId !== campaignId || scan.status === "Rejected") {
      counts.failed += 1;
      continue;
    }
    if (scan.status === "Approved") {
      counts.skippedAlreadyApproved += 1;
      continue;
    }

    const linkedSigner = workingSigners.find(
      (signer) =>
        signer.campaignId === campaignId &&
        signer.source === "scan" &&
        signer.sourceScanItemId === scan.id
    );
    if (linkedSigner) {
      counts.skippedDuplicate += 1;
      approvedScanItemIds.add(scan.id);
      continue;
    }

    const identityCheck = evaluatePaperApprovalIdentity({
      campaignId,
      candidate: scan.parsedSigner,
      existingSigners: workingSigners
    });
    if (identityCheck.blocked) {
      counts.skippedDuplicate += 1;
      continue;
    }

    try {
      const signer = createSigner(scan, workingSigners);
      if (signer.sourceScanItemId !== scan.id) {
        throw new Error("Created scan supporter is missing its source scan item identifier.");
      }
      newSigners.push(signer);
      workingSigners.unshift(signer);
      approvedScanItemIds.add(scan.id);
      counts.approved += 1;
    } catch {
      counts.failed += 1;
    }
  }

  return {
    newSigners,
    approvedScanItemIds: [...approvedScanItemIds],
    counts
  };
}

export interface ScanApprovalLock {
  startSingle: (scanItemId: string) => boolean;
  finishSingle: (scanItemId: string) => void;
  startBatch: (scanItemIds: string[]) => boolean;
  finishBatch: () => void;
  isScanLocked: (scanItemId: string) => boolean;
  isBatchLocked: () => boolean;
  hasSingleLocks: () => boolean;
}

export function createScanApprovalLock(): ScanApprovalLock {
  const lockedScanItemIds = new Set<string>();
  let batchLocked = false;

  return {
    startSingle(scanItemId) {
      if (batchLocked || lockedScanItemIds.has(scanItemId)) return false;
      lockedScanItemIds.add(scanItemId);
      return true;
    },
    finishSingle(scanItemId) {
      if (!batchLocked) lockedScanItemIds.delete(scanItemId);
    },
    startBatch(scanItemIds) {
      if (batchLocked || lockedScanItemIds.size > 0 || scanItemIds.length === 0) return false;
      batchLocked = true;
      scanItemIds.forEach((scanItemId) => lockedScanItemIds.add(scanItemId));
      return true;
    },
    finishBatch() {
      if (!batchLocked) return;
      batchLocked = false;
      lockedScanItemIds.clear();
    },
    isScanLocked(scanItemId) {
      return lockedScanItemIds.has(scanItemId);
    },
    isBatchLocked() {
      return batchLocked;
    },
    hasSingleLocks() {
      return !batchLocked && lockedScanItemIds.size > 0;
    }
  };
}

const PROTECTED_PAPER_IDENTITY_KEYS = new Set([
  "accountId",
  "verifiedAccountId",
  "dependentAccountId",
  "authUserId",
  "verificationMethod",
  "verifiedReviewerUserId",
  "reviewedByUserId",
  "reviewedAt",
  "verifiedCollectorAccountId",
  "verifiedCollectorUserId",
  "collectorVerificationStatus",
  "collectorAttribution",
  "consentVersion",
  "consentTextSnapshot",
  "consentSource",
  "consentAcceptedAt",
  "serverRecordedAt",
  "consentHistory",
  "verifiedActorUserId"
]);

const PROTECTED_PAPER_VERIFICATION_KEYS = new Set([
  ...PROTECTED_PAPER_IDENTITY_KEYS,
  "otpVerified",
  "phoneOwnershipVerified",
  "emailOwnershipVerified"
]);

const UNSAFE_INLINE_EVIDENCE_KEYS = new Set([
  "fileUrl",
  "scanFileUrl"
]);

function isUnsafeInlineEvidenceValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^(?:data:|blob:|https?:|file:|\/\/)/i.test(trimmed) || trimmed.includes("..");
}

function stripProtectedKeys(
  record: Record<string, unknown>,
  keysToStrip: ReadonlySet<string>
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (keysToStrip.has(key) || UNSAFE_INLINE_EVIDENCE_KEYS.has(key)) continue;
    if ((key === "filePath" || key === "scanFilePath") && isUnsafeInlineEvidenceValue(value)) continue;
    sanitized[key] = value;
  }
  return sanitized;
}

/**
 * Strip account/ownership claims and force unverified contact flags so
 * OCR-extracted or paper-entered details are never treated as verified identity.
 */
export function sanitizePaperSupporterFields<T extends Record<string, unknown>>(
  fields: T
): Omit<T, "accountId" | "verifiedAccountId" | "dependentAccountId" | "authUserId" | "verificationMethod"> & {
  otpVerified: false;
  phoneOwnershipVerified: false;
  emailOwnershipVerified: false;
} {
  return {
    ...stripProtectedKeys(fields, PROTECTED_PAPER_IDENTITY_KEYS),
    otpVerified: false,
    phoneOwnershipVerified: false,
    emailOwnershipVerified: false
  } as Omit<T, "accountId" | "verifiedAccountId" | "dependentAccountId" | "authUserId" | "verificationMethod"> & {
    otpVerified: false;
    phoneOwnershipVerified: false;
    emailOwnershipVerified: false;
  };
}

/**
 * Strip ownership and verification-claim injections from top-level review payloads
 * and nested parsedSigner objects before persistence or RPC submission.
 */
export function sanitizePaperReviewPayload(payload: ScanReviewItem): ScanReviewItem {
  const record = payload as unknown as Record<string, unknown>;
  const sanitizedTop = stripProtectedKeys(record, PROTECTED_PAPER_VERIFICATION_KEYS);
  const parsedSigner = payload.parsedSigner && typeof payload.parsedSigner === "object"
    ? sanitizePaperSupporterFields(payload.parsedSigner as unknown as Record<string, unknown>)
    : payload.parsedSigner;
  return {
    ...sanitizedTop,
    parsedSigner
  } as unknown as ScanReviewItem;
}

export interface VerifiedAccountIdentityRecord {
  accountId: string;
  status?: "active" | "suspended" | "closed";
  verifiedEmails?: readonly string[];
  verifiedPhones?: readonly string[];
  participatingCampaigns?: ReadonlyArray<{
    campaignId: string;
    supporterId: string;
  }>;
}

export interface PaperApprovalIdentityCandidate {
  phone?: string;
  email?: string;
  /** Server-resolved CP1 account identity only; never populated from client input. */
  trustedAccountId?: string;
  /** Untrusted client hints; used only as duplicate/conflict hints, never proof of ownership. */
  accountId?: string;
  verifiedAccountId?: string;
  dependentAccountId?: string;
}

export interface PaperIdentityConflictResult {
  blocked: boolean;
  code?:
    | "conflicting_identity_blocked"
    | "verified_account_duplicate_blocked"
    | "exact_phone_duplicate_blocked"
    | "verified_email_duplicate_blocked";
  matchedSupporterId?: string;
}

function normalizeValidEmail(value: string | undefined): string | null {
  if (!value) return null;
  const normalized = normalizeEmailIdentifier(value);
  return normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ? normalized
    : null;
}

function findAccountCampaignSupporter(
  account: VerifiedAccountIdentityRecord,
  campaignId: string,
  existingSigners: readonly Signer[]
): string | undefined {
  const linkMatch = account.participatingCampaigns?.find((entry) => entry.campaignId === campaignId);
  if (linkMatch) return linkMatch.supporterId;
  const accountId = normalizeAccountId(account.accountId);
  if (!accountId) return undefined;
  return existingSigners.find(
    (signer) =>
      signer.campaignId === campaignId
      && (normalizeAccountId(signer.accountId ?? "") === accountId
        || normalizeAccountId(signer.dependentAccountId ?? "") === accountId)
  )?.id;
}

/**
 * Shared Business OS identity evaluation for Field Collection paper approvals.
 * Checks server-resolved CP1 account identity, canonical mobile, and verified email
 * within a single campaign without merging accounts, transferring ownership, or
 * letting untrusted client account IDs establish verified identity.
 */
export function evaluatePaperApprovalIdentity(input: {
  campaignId: string;
  candidate: PaperApprovalIdentityCandidate;
  existingSigners: readonly Signer[];
  verifiedAccounts?: readonly VerifiedAccountIdentityRecord[];
}): PaperIdentityConflictResult {
  const activeAccounts = (input.verifiedAccounts ?? [])
    .filter((account) => (account.status ?? "active") === "active")
    .map((account) => ({
      ...account,
      accountId: normalizeAccountId(account.accountId) ?? ""
    }))
    .filter((account) => account.accountId !== "");

  const accountsById = new Map(activeAccounts.map((account) => [account.accountId, account]));

  const rawUntrustedHints = [
    input.candidate.verifiedAccountId,
    input.candidate.accountId,
    input.candidate.dependentAccountId
  ]
    .map((value) => (value ? value.trim().toLowerCase() : ""))
    .filter(Boolean);
  if (new Set(rawUntrustedHints).size > 1) {
    return { blocked: true, code: "conflicting_identity_blocked" };
  }

  const hintAccountId = rawUntrustedHints[0] ? normalizeAccountId(rawUntrustedHints[0]) : null;
  const hintAccount = hintAccountId ? accountsById.get(hintAccountId) ?? null : null;

  const trustedAccountId = input.candidate.trustedAccountId
    ? normalizeAccountId(input.candidate.trustedAccountId)
    : null;
  const serverTrustedAccount = trustedAccountId ? accountsById.get(trustedAccountId) ?? null : null;

  const candidatePhone = canonicalPublicSigningPhone(input.candidate.phone);
  const candidateEmail = normalizeValidEmail(input.candidate.email);

  const phoneOwner = candidatePhone
    ? activeAccounts.find((account) =>
        account.verifiedPhones?.some((phone) => canonicalPublicSigningPhone(phone) === candidatePhone)
      ) ?? null
    : null;
  const emailOwner = candidateEmail
    ? activeAccounts.find((account) =>
        account.verifiedEmails?.some((email) => normalizeValidEmail(email) === candidateEmail)
      ) ?? null
    : null;

  if (
    (phoneOwner && emailOwner && phoneOwner.accountId !== emailOwner.accountId)
    || (serverTrustedAccount && phoneOwner && serverTrustedAccount.accountId !== phoneOwner.accountId)
    || (serverTrustedAccount && emailOwner && serverTrustedAccount.accountId !== emailOwner.accountId)
  ) {
    return { blocked: true, code: "conflicting_identity_blocked" };
  }

  const resolvedTrustedAccount = serverTrustedAccount ?? phoneOwner ?? emailOwner;
  if (hintAccountId && resolvedTrustedAccount && hintAccountId !== resolvedTrustedAccount.accountId) {
    return { blocked: true, code: "conflicting_identity_blocked" };
  }

  const explicitAccountToCheck = serverTrustedAccount ?? (!phoneOwner && !emailOwner ? hintAccount : null);
  if (explicitAccountToCheck) {
    const matchedSupporterId = findAccountCampaignSupporter(explicitAccountToCheck, input.campaignId, input.existingSigners);
    if (matchedSupporterId) {
      return { blocked: true, code: "verified_account_duplicate_blocked", matchedSupporterId };
    }
  }

  if (candidatePhone) {
    const phoneSignerMatch = input.existingSigners.find(
      (signer) =>
        signer.campaignId === input.campaignId
        && (canonicalPublicSigningPhone(signer.phone) === candidatePhone
          || canonicalPublicSigningPhone(signer.canonicalPhone) === candidatePhone)
    );
    if (phoneSignerMatch) {
      return { blocked: true, code: "exact_phone_duplicate_blocked", matchedSupporterId: phoneSignerMatch.id };
    }
    for (const account of activeAccounts) {
      if (!account.verifiedPhones?.some((phone) => canonicalPublicSigningPhone(phone) === candidatePhone)) continue;
      const matchedSupporterId = findAccountCampaignSupporter(account, input.campaignId, input.existingSigners);
      if (matchedSupporterId) {
        return { blocked: true, code: "exact_phone_duplicate_blocked", matchedSupporterId };
      }
    }
  }

  if (candidateEmail) {
    const verifiedEmailSignerMatch = input.existingSigners.find((signer) => {
      if (signer.campaignId !== input.campaignId) return false;
      if (normalizeValidEmail(signer.email) !== candidateEmail) return false;
      if (signer.emailOwnershipVerified === true) return true;
      const signerAccountId = normalizeAccountId(signer.accountId ?? signer.dependentAccountId ?? "");
      const signerAccount = signerAccountId ? accountsById.get(signerAccountId) : undefined;
      return Boolean(signerAccount?.verifiedEmails?.some((email) => normalizeValidEmail(email) === candidateEmail));
    });
    if (verifiedEmailSignerMatch) {
      return { blocked: true, code: "verified_email_duplicate_blocked", matchedSupporterId: verifiedEmailSignerMatch.id };
    }
    for (const account of activeAccounts) {
      if (!account.verifiedEmails?.some((email) => normalizeValidEmail(email) === candidateEmail)) continue;
      const matchedSupporterId = findAccountCampaignSupporter(account, input.campaignId, input.existingSigners);
      if (matchedSupporterId) {
        return { blocked: true, code: "verified_email_duplicate_blocked", matchedSupporterId };
      }
    }
  }

  if (phoneOwner) {
    const matchedSupporterId = findAccountCampaignSupporter(phoneOwner, input.campaignId, input.existingSigners);
    if (matchedSupporterId) {
      return { blocked: true, code: "verified_account_duplicate_blocked", matchedSupporterId };
    }
  }

  return { blocked: false };
}
