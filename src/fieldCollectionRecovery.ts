import type { ScanReviewItem } from "./types.ts";
import { clearProfile, profileKey, readSnapshot, writeSnapshot } from "./fieldCollection/profileRecovery.ts";

export const OFFLINE_DRAFT_RETENTION_MS = 12 * 60 * 60 * 1000;
const DRAFT_KEY_PREFIX = "voiceup:fc13:drafts:";
const SESSION_AES_KEY_PREFIX = "voiceup:fc13:session-aes:";
const BATCH_KEY_PREFIX = "voiceup:fc02:batch:";
const STAGING_DB_NAME = "voiceup_fc_upload_staging_v1";
const STAGING_STORE_NAME = "staged_files";

export type FieldCollectionRecoveryErrorCode =
  | "account_scope_required"
  | "crypto_unavailable"
  | "storage_unavailable"
  | "storage_quota_exceeded"
  | "decryption_failed"
  | "expired";

export interface FieldCollectionRecoveryScope {
  accountKey: string;
  workspaceId: string;
  campaignId: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  length?: number;
  key?(index: number): string | null;
}

export interface ResumableBatchFileState {
  originalSha?: string;
  fileName: string;
  size: number;
  mimeType?: string;
  sha256: string;
  stagedKey?: string;
  stagedInIndexedDb: boolean;
  recoveryMode: "staged_binary" | "reselect_required";
  status: "pending" | "uploading" | "uploaded" | "failed";
  error?: string;
}

export interface ResumableFieldCollectionBatch {
  accountKey: string;
  workspaceId: string;
  campaignId: string;
  sourceBatchId: string;
  paused: boolean;
  updatedAt: string;
  files: ResumableBatchFileState[];
}

export interface OfflineReviewDraft {
  reviewItemId: string;
  accountKey: string;
  workspaceId: string;
  campaignId: string;
  baseReviewVersion: number;
  parsedSigner: ScanReviewItem["parsedSigner"];
  collectorId?: string;
  collectorName?: string;
  sourceBatchId?: string;
  paperConsentRecorded?: boolean;
  smsConsent?: boolean;
  whatsappConsent?: boolean;
  noOngoingCommunications?: boolean;
  consentPurpose?: string;
  consentCapturedAt?: string;
  savedAt: string;
}

export interface OfflineDraftReadResult {
  ok: boolean;
  drafts: OfflineReviewDraft[];
  errorCode?: FieldCollectionRecoveryErrorCode;
  errorMessage?: string;
}

export interface OfflineDraftWriteResult {
  ok: boolean;
  savedCount: number;
  errorCode?: FieldCollectionRecoveryErrorCode;
  errorMessage?: string;
}

export interface OfflineDraftReconciliationResult {
  applicable: OfflineReviewDraft[];
  staleConflicts: Array<{
    reviewItemId: string;
    draftVersion: number;
    serverVersion: number;
    serverStatus: ScanReviewItem["status"];
  }>;
}

interface EncryptedDraftEnvelope {
  v: 2;
  alg: "AES-GCM";
  iv: string;
  ct: string;
  savedAt: string;
  expiresAt: string;
  dirtyIds: string[];
}

const memoryAesKeys = new Map<string, CryptoKey>();
const memoryStagedFiles = new Map<string, { name: string; type: string; bytes: Uint8Array }>();

function getSafeStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function getSafeSessionStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function getSubtleCrypto(): SubtleCrypto | null {
  const c = globalThis.crypto;
  return c && c.subtle ? c.subtle : null;
}

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function normalizeScopePart(value: string | undefined): string {
  return (value ?? "").trim();
}

export function offlineDraftStorageKey(workspaceId: string, campaignId: string, accountKey = ""): string {
  const safeAccount = normalizeScopePart(accountKey);
  return safeAccount
    ? `${DRAFT_KEY_PREFIX}${safeAccount}:${workspaceId || "default"}:${campaignId}`
    : `${DRAFT_KEY_PREFIX}${workspaceId || "default"}:${campaignId}`;
}

export function resumableBatchStorageKey(workspaceId: string, campaignId: string, accountKey = ""): string {
  const safeAccount = normalizeScopePart(accountKey);
  return safeAccount
    ? `${BATCH_KEY_PREFIX}${safeAccount}:${workspaceId || "default"}:${campaignId}`
    : `${BATCH_KEY_PREFIX}${workspaceId || "default"}:${campaignId}`;
}

function sessionKeySlot(accountKey: string, workspaceId: string): string {
  return `${SESSION_AES_KEY_PREFIX}${accountKey}:${workspaceId || "default"}`;
}

function sanitizeDraftParsedSigner(parsed: ScanReviewItem["parsedSigner"]): ScanReviewItem["parsedSigner"] {
  const { scanFileUrl: _dropUrl, scanFilePath, ...rest } = parsed;
  const safePath =
    scanFilePath && !/^(?:data:|blob:|https?:|file:|\/\/)/i.test(scanFilePath.trim()) && !scanFilePath.includes("..")
      ? scanFilePath
      : undefined;
  return {
    ...rest,
    scanFileUrl: undefined,
    scanFilePath: safePath,
    otpVerified: false,
    phoneOwnershipVerified: false,
    emailOwnershipVerified: false
  };
}

export function buildOfflineReviewDraft(
  item: ScanReviewItem,
  options: {
    accountKey: string;
    workspaceId: string;
    now?: string;
  }
): OfflineReviewDraft {
  return {
    reviewItemId: item.id,
    accountKey: normalizeScopePart(options.accountKey),
    workspaceId: normalizeScopePart(options.workspaceId),
    campaignId: item.campaignId,
    baseReviewVersion: item.reviewVersion ?? 1,
    parsedSigner: sanitizeDraftParsedSigner(item.parsedSigner),
    collectorId: item.collectorId,
    collectorName: item.collectorName,
    sourceBatchId: item.sourceBatchId,
    paperConsentRecorded: item.paperConsentRecorded,
    smsConsent: item.smsConsent,
    whatsappConsent: item.whatsappConsent,
    noOngoingCommunications: item.noOngoingCommunications,
    consentPurpose: item.consentPurpose,
    consentCapturedAt: item.consentCapturedAt,
    savedAt: options.now ?? new Date().toISOString()
  };
}

async function getOrCreateSessionAesKey(
  accountKey: string,
  workspaceId: string,
  createIfMissing: boolean,
  sessionStorage?: StorageLike
): Promise<CryptoKey | null> {
  const subtle = getSubtleCrypto();
  if (!subtle) return null;
  const slot = sessionKeySlot(accountKey, workspaceId);
  if (!sessionStorage && typeof indexedDB !== "undefined") {
    try {
      const legacyStore = getSafeSessionStorage();
      const previous = legacyStore?.getItem(slot);
      const legacy = previous ? await subtle.importKey("raw", new Uint8Array(fromBase64(previous)),
        { name: "AES-GCM" }, false, ["encrypt","decrypt"]) : undefined;
      const key = await profileKey(accountKey, workspaceId, createIfMissing, legacy);
      if (previous && key) legacyStore?.removeItem(slot);
      return key;
    } catch { return null; }
  }
  const existing = memoryAesKeys.get(slot);
  if (existing) return existing;

  const sStore = getSafeSessionStorage(sessionStorage);
  if (sStore) {
    const rawStored = sStore.getItem(slot);
    if (rawStored) {
      try {
        const keyBytes = fromBase64(rawStored);
        const rawCopy = new Uint8Array(keyBytes.length);
        rawCopy.set(keyBytes);
        const imported = await subtle.importKey(
          "raw",
          rawCopy,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"]
        );
        memoryAesKeys.set(slot, imported);
        return imported;
      } catch {
        sStore.removeItem(slot);
      }
    }
  }

  if (!createIfMissing) return null;
  const rawKey = new Uint8Array(32);
  globalThis.crypto.getRandomValues(rawKey);
  const imported = await subtle.importKey(
    "raw",
    rawKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
  memoryAesKeys.set(slot, imported);
  if (sStore) {
    try {
      sStore.setItem(slot, toBase64(rawKey));
    } catch {
      // SessionStorage unavailable — key still lives safely in memory for this session.
    }
  }
  return imported;
}

export async function readOfflineReviewDrafts(
  scope: FieldCollectionRecoveryScope,
  options?: {
    storage?: StorageLike;
    sessionStorage?: StorageLike;
    nowMs?: number;
  }
): Promise<OfflineDraftReadResult> {
  const accountKey = normalizeScopePart(scope.accountKey);
  const workspaceId = normalizeScopePart(scope.workspaceId);
  const campaignId = normalizeScopePart(scope.campaignId);
  if (!accountKey || !workspaceId || !campaignId) {
    return {
      ok: false,
      drafts: [],
      errorCode: "account_scope_required",
      errorMessage: "Authenticated account, workspace, and campaign scope are required for recovery."
    };
  }

  const store = getSafeStorage(options?.storage);
  if (!store) {
    return {
      ok: false,
      drafts: [],
      errorCode: "storage_unavailable",
      errorMessage: "Browser storage is unavailable for reading saved drafts."
    };
  }

  const key = offlineDraftStorageKey(workspaceId, campaignId, accountKey);
  let raw: string | null = null;
  try {
    raw = (!options?.storage && typeof indexedDB !== "undefined"
      ? await readSnapshot(accountKey,key) : undefined) ?? store.getItem(key);
  } catch {
    return {
      ok: false,
      drafts: [],
      errorCode: "storage_unavailable",
      errorMessage: "Could not access local draft storage."
    };
  }
  if (!raw) {
    return { ok: true, drafts: [] };
  }

  try {
    const envelope = JSON.parse(raw) as Partial<EncryptedDraftEnvelope>;
    if (!envelope || envelope.v !== 2 || envelope.alg !== "AES-GCM" || typeof envelope.iv !== "string" || typeof envelope.ct !== "string") {
      // Purge any legacy/untrusted plaintext record immediately.
      if(!options?.storage && typeof indexedDB !== "undefined") await writeSnapshot(accountKey,key,null);
      store.removeItem(key);
      return {
        ok: false,
        drafts: [],
        errorCode: "decryption_failed",
        errorMessage: "Unsupported or unencrypted draft payload was discarded for security."
      };
    }

    const nowMs = options?.nowMs ?? Date.now();
    const expiresMs = envelope.expiresAt ? Date.parse(envelope.expiresAt) : NaN;
    if (!Number.isFinite(expiresMs) || nowMs > expiresMs) {
      if(!options?.storage && typeof indexedDB !== "undefined") await writeSnapshot(accountKey,key,null);
      store.removeItem(key);
      return {
        ok: true,
        drafts: [],
        errorCode: "expired",
        errorMessage: "Saved offline drafts expired after retention window."
      };
    }

    const subtle = getSubtleCrypto();
    const aesKey = await getOrCreateSessionAesKey(accountKey, workspaceId, false, options?.sessionStorage);
    if (!subtle || !aesKey) {
      return {
        ok: false,
        drafts: [],
        errorCode: !subtle ? "crypto_unavailable" : "decryption_failed",
        errorMessage: "The protected draft key is unavailable in this browser profile."
      };
    }

    const iv = new Uint8Array(fromBase64(envelope.iv));
    const ct = new Uint8Array(fromBase64(envelope.ct));
    const aad = new TextEncoder().encode(`${accountKey}|${workspaceId}|${campaignId}`);
    const plaintext = await subtle.decrypt({ name: "AES-GCM", iv, additionalData: aad }, aesKey, ct);
    const decoded = JSON.parse(new TextDecoder().decode(plaintext));
    if (!Array.isArray(decoded)) {
      return { ok: true, drafts: [] };
    }
    const filtered = decoded.filter(
      (entry): entry is OfflineReviewDraft =>
        Boolean(
          entry
          && typeof entry.reviewItemId === "string"
          && entry.accountKey === accountKey
          && entry.workspaceId === workspaceId
          && entry.campaignId === campaignId
          && entry.parsedSigner
        )
    );
    return { ok: true, drafts: filtered };
  } catch {
    return {
      ok: false,
      drafts: [],
      errorCode: "decryption_failed",
      errorMessage: "Saved encrypted draft could not be decrypted for this account session."
    };
  }
}

// Serialize edits by scope across tabs when Web Locks is available. Only merge
// the edited row so another operator's unrelated drafts are never replaced by
// a stale in-memory snapshot. Do not evict a draft to admit the 61st edit.
export async function persistReviewEdit(scope:FieldCollectionRecoveryScope, draft:OfflineReviewDraft):Promise<boolean> {
  if (draft.accountKey!==scope.accountKey || draft.workspaceId!==scope.workspaceId ||
      draft.campaignId!==scope.campaignId) return false;
  const update=async()=>{
    const saved=await readOfflineReviewDrafts(scope);
    if(!saved.ok) return false;
    const edits=new Map(saved.drafts.map(item=>[item.reviewItemId,item]));
    const prior=edits.get(draft.reviewItemId);
    if(prior && prior.baseReviewVersion>draft.baseReviewVersion) return false;
    edits.set(draft.reviewItemId,draft);
    if(edits.size>60) return false;
    const result=await writeOfflineReviewDrafts(scope,[...edits.values()],new Set(edits.keys()));
    return result.ok && result.savedCount===edits.size;
  };
  const lock=offlineDraftStorageKey(scope.workspaceId,scope.campaignId,scope.accountKey);
  return globalThis.navigator?.locks ? navigator.locks.request(lock,update) : update();
}

export async function writeOfflineReviewDrafts(
  scope: FieldCollectionRecoveryScope,
  drafts: readonly OfflineReviewDraft[],
  dirtyIds: ReadonlySet<string>,
  options?: {
    storage?: StorageLike;
    sessionStorage?: StorageLike;
    retentionMs?: number;
    nowMs?: number;
  }
): Promise<OfflineDraftWriteResult> {
  const accountKey = normalizeScopePart(scope.accountKey);
  const workspaceId = normalizeScopePart(scope.workspaceId);
  const campaignId = normalizeScopePart(scope.campaignId);
  if (!accountKey || !workspaceId || !campaignId) {
    return {
      ok: false,
      savedCount: 0,
      errorCode: "account_scope_required",
      errorMessage: "Authenticated account, workspace, and campaign scope are required before saving drafts."
    };
  }

  const store = getSafeStorage(options?.storage);
  if (!store) {
    return {
      ok: false,
      savedCount: 0,
      errorCode: "storage_unavailable",
      errorMessage: "Offline draft storage is unavailable in this browser context."
    };
  }

  const key = offlineDraftStorageKey(workspaceId, campaignId, accountKey);
  // Persist ONLY dirty modified rows; never dump untouched pending records.
  const dirtyOnly = drafts
    .filter((d) => dirtyIds.has(d.reviewItemId) && d.campaignId === campaignId)
    .slice(0, 60)
    .map((d) => ({
      ...d,
      accountKey,
      workspaceId,
      parsedSigner: sanitizeDraftParsedSigner(d.parsedSigner)
    }));

  if (!dirtyOnly.length) {
    try {
      if(!options?.storage && typeof indexedDB !== "undefined") await writeSnapshot(accountKey,key,null);
      store.removeItem(key);
      return { ok: true, savedCount: 0 };
    } catch {
      return {
        ok: false,
        savedCount: 0,
        errorCode: "storage_unavailable",
        errorMessage: "Could not clear empty offline draft slot."
      };
    }
  }

  const subtle = getSubtleCrypto();
  const aesKey = await getOrCreateSessionAesKey(accountKey, workspaceId, true, options?.sessionStorage);
  if (!subtle || !aesKey) {
    return {
      ok: false,
      savedCount: 0,
      errorCode: "crypto_unavailable",
      errorMessage: "Web Crypto AES-GCM encryption is unavailable; refusing to persist plaintext PII."
    };
  }

  try {
    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);
    const aad = new TextEncoder().encode(`${accountKey}|${workspaceId}|${campaignId}`);
    const encoded = new TextEncoder().encode(JSON.stringify(dirtyOnly));
    const encrypted = new Uint8Array(
      await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, aesKey, encoded)
    );
    const nowMs = options?.nowMs ?? Date.now();
    const ttl = Math.max(60_000, options?.retentionMs ?? OFFLINE_DRAFT_RETENTION_MS);
    const envelope: EncryptedDraftEnvelope = {
      v: 2,
      alg: "AES-GCM",
      iv: toBase64(iv),
      ct: toBase64(encrypted),
      savedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + ttl).toISOString(),
      dirtyIds: dirtyOnly.map((d) => d.reviewItemId)
    };
    if(!options?.storage && typeof indexedDB !== "undefined") {
      await writeSnapshot(accountKey,key,JSON.stringify(envelope));
      store.removeItem(key);
    } else store.setItem(key, JSON.stringify(envelope));
    return { ok: true, savedCount: dirtyOnly.length };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    const isQuota = msg.toLowerCase().includes("quota");
    return {
      ok: false,
      savedCount: 0,
      errorCode: isQuota ? "storage_quota_exceeded" : "storage_unavailable",
      errorMessage: isQuota
        ? "Offline draft storage quota exceeded. Please connect online to approve or sync pending edits."
        : "Offline encrypted draft could not be saved to browser storage."
    };
  }
}

export function reconcileOfflineDraftsWithServer(
  drafts: readonly OfflineReviewDraft[],
  serverItems: readonly ScanReviewItem[],
  expectedScope?: Partial<FieldCollectionRecoveryScope>
): OfflineDraftReconciliationResult {
  const byId = new Map(serverItems.map((item) => [item.id, item]));
  const applicable: OfflineReviewDraft[] = [];
  const staleConflicts: OfflineDraftReconciliationResult["staleConflicts"] = [];

  for (const draft of drafts) {
    if (expectedScope?.accountKey && draft.accountKey !== expectedScope.accountKey) continue;
    if (expectedScope?.workspaceId && draft.workspaceId !== expectedScope.workspaceId) continue;
    if (expectedScope?.campaignId && draft.campaignId !== expectedScope.campaignId) continue;
    const serverItem = byId.get(draft.reviewItemId);
    if (!serverItem) continue;
    const serverVersion = serverItem.reviewVersion ?? 1;
    if (serverItem.status !== "Needs review" || serverVersion !== draft.baseReviewVersion) {
      staleConflicts.push({
        reviewItemId: draft.reviewItemId,
        draftVersion: draft.baseReviewVersion,
        serverVersion,
        serverStatus: serverItem.status
      });
      continue;
    }
    applicable.push(draft);
  }
  return { applicable, staleConflicts };
}

export async function computeFileSha256(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  const subtle = getSubtleCrypto();
  if (!subtle) {
    throw new Error("Web Crypto SHA-256 verification is unavailable in this environment.");
  }
  const digest = await subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function openUploadStagingDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(STAGING_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STAGING_STORE_NAME)) {
          db.createObjectStore(STAGING_STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function buildStagedUploadKey(
  scope: FieldCollectionRecoveryScope,
  sourceBatchId: string,
  index: number,
  fileName: string
): string {
  return `${scope.accountKey}:${scope.workspaceId}:${scope.campaignId}:${sourceBatchId}:${index}:${fileName}`;
}

export async function stageBatchFileBinary(
  stagedKey: string,
  file: Blob & { name?: string }
): Promise<boolean> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const db = await openUploadStagingDb();
  if (!db) {
    memoryStagedFiles.set(stagedKey, {
      name: file.name ?? "scan.jpg",
      type: file.type || "image/jpeg",
      bytes
    });
    return false;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STAGING_STORE_NAME, "readwrite");
      tx.objectStore(STAGING_STORE_NAME).put({
        key: stagedKey,
        name: file.name ?? "scan.jpg",
        type: file.type || "image/jpeg",
        bytes: bytes.buffer,
        stagedAt: Date.now()
      });
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadStagedBatchFileBinary(stagedKey: string): Promise<File | null> {
  const mem = memoryStagedFiles.get(stagedKey);
  if (mem) {
    const copy = new Uint8Array(mem.bytes.length);
    copy.set(mem.bytes);
    return new File([copy.buffer], mem.name, { type: mem.type });
  }
  const db = await openUploadStagingDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STAGING_STORE_NAME, "readonly");
      const req = tx.objectStore(STAGING_STORE_NAME).get(stagedKey);
      req.onsuccess = () => {
        const row = req.result as { name: string; type: string; bytes: ArrayBuffer } | undefined;
        db.close();
        if (!row?.bytes) {
          resolve(null);
          return;
        }
        resolve(new File([row.bytes], row.name, { type: row.type }));
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteStagedBatchFileBinary(stagedKey: string): Promise<void> {
  memoryStagedFiles.delete(stagedKey);
  const db = await openUploadStagingDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STAGING_STORE_NAME, "readwrite");
      tx.objectStore(STAGING_STORE_NAME).delete(stagedKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function verifyReselectedBatchFile(
  expected: Pick<ResumableBatchFileState, "fileName" | "size" | "sha256">,
  candidate: File
): Promise<{ matched: boolean; reason?: string; actualSha256?: string }> {
  if (candidate.size !== expected.size) {
    return {
      matched: false,
      reason: `File size mismatch for ${expected.fileName}: expected ${expected.size} bytes, got ${candidate.size} bytes.`
    };
  }
  const actualSha256 = await computeFileSha256(candidate);
  if (expected.sha256 && actualSha256 !== expected.sha256) {
    return {
      matched: false,
      reason: `File content checksum mismatch for ${expected.fileName}. Please select the original interrupted file.`,
      actualSha256
    };
  }
  return { matched: true, actualSha256 };
}

export function readResumableBatch(
  scope: FieldCollectionRecoveryScope,
  storage?: StorageLike
): ResumableFieldCollectionBatch | null {
  const accountKey = normalizeScopePart(scope.accountKey);
  const workspaceId = normalizeScopePart(scope.workspaceId);
  const campaignId = normalizeScopePart(scope.campaignId);
  const store = getSafeStorage(storage);
  if (!store || !accountKey || !workspaceId || !campaignId) return null;
  try {
    const raw = store.getItem(resumableBatchStorageKey(workspaceId, campaignId, accountKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ResumableFieldCollectionBatch>;
    if (
      !parsed
      || parsed.accountKey !== accountKey
      || parsed.workspaceId !== workspaceId
      || parsed.campaignId !== campaignId
      || typeof parsed.sourceBatchId !== "string"
      || !Array.isArray(parsed.files)
    ) {
      return null;
    }
    return {
      accountKey,
      workspaceId,
      campaignId,
      sourceBatchId: parsed.sourceBatchId,
      paused: Boolean(parsed.paused),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      files: parsed.files
    };
  } catch {
    return null;
  }
}

export function writeResumableBatch(
  scope: FieldCollectionRecoveryScope,
  batch: ResumableFieldCollectionBatch | null,
  storage?: StorageLike
): { ok: boolean; errorMessage?: string } {
  const accountKey = normalizeScopePart(scope.accountKey);
  const workspaceId = normalizeScopePart(scope.workspaceId);
  const campaignId = normalizeScopePart(scope.campaignId);
  const store = getSafeStorage(storage);
  if (!store || !accountKey || !workspaceId || !campaignId) {
    return { ok: false, errorMessage: "Storage or account scope unavailable for resumable batch state." };
  }
  const key = resumableBatchStorageKey(workspaceId, campaignId, accountKey);
  try {
    if (!batch || !batch.files.length) {
      store.removeItem(key);
      return { ok: true };
    }
    store.setItem(key, JSON.stringify({
      ...batch,
      accountKey,
      workspaceId,
      campaignId
    }));
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      errorMessage: err instanceof Error ? err.message : "Could not persist resumable upload state."
    };
  }
}

export async function clearAccountFieldCollectionRecovery(options?: {
  accountKey?: string;
  storage?: StorageLike;
  sessionStorage?: StorageLike;
}): Promise<void> {
  const accountFilter = normalizeScopePart(options?.accountKey);
  if (!options?.storage && typeof indexedDB !== "undefined") await clearProfile(accountFilter);
  for (const key of [...memoryAesKeys.keys()]) {
    if (!accountFilter || key.startsWith(`${SESSION_AES_KEY_PREFIX}${accountFilter}:`)) {
      memoryAesKeys.delete(key);
    }
  }
  for (const key of [...memoryStagedFiles.keys()]) {
    if (!accountFilter || key.startsWith(`${accountFilter}:`)) {
      memoryStagedFiles.delete(key);
    }
  }

  const removeMatchingKeys = (store: StorageLike | null, prefixes: string[]) => {
    if (!store) return;
    const keysToRemove: string[] = [];
    if (typeof store.length === "number" && typeof store.key === "function") {
      for (let i = 0; i < store.length; i += 1) {
        const k = store.key(i);
        if (!k) continue;
        if (prefixes.some((p) => k.startsWith(p))) {
          if (!accountFilter || k.includes(accountFilter)) {
            keysToRemove.push(k);
          }
        }
      }
    }
    for (const k of keysToRemove) {
      try {
        store.removeItem(k);
      } catch {
        // Ignore individual remove errors during logout sweep.
      }
    }
  };

  removeMatchingKeys(getSafeStorage(options?.storage), [DRAFT_KEY_PREFIX, BATCH_KEY_PREFIX]);
  removeMatchingKeys(getSafeSessionStorage(options?.sessionStorage), [SESSION_AES_KEY_PREFIX]);

  const db = await openUploadStagingDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STAGING_STORE_NAME, "readwrite");
        const store = tx.objectStore(STAGING_STORE_NAME);
        if (!accountFilter) {
          store.clear();
        } else {
          const req = store.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) return;
            if (typeof cursor.key === "string" && cursor.key.startsWith(`${accountFilter}:`)) {
              cursor.delete();
            }
            cursor.continue();
          };
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  }
}
