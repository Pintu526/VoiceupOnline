// Recovery storage for locally prepared documents (signed-out preparation -> authenticated submission).
// Privacy model:
//  * Files never leave the device here; this is NOT an upload.
//  * Every preparation is a separate record with its own id, bound to ONE workspace + campaign, with creation and
//    expiry timestamps. A record is only ever offered for the scope it was prepared for, never transferred silently.
//  * Records expire (default 2 h, shared-browser safe), are purged on every access, and can be cancelled.
//  * Documents are removed only after durable server registration is confirmed (removeFilesBySha256) or on cancel/expiry.
//  * Storage failures are reported to the caller (never swallowed) so the UI can offer a local download instead.
export const PREPARATION_TTL_MS = 2 * 60 * 60 * 1000;

export interface PreparedFile { name: string; type: string; sha256: string; size: number; blob: Blob }
export interface PreparationRecord {
  id: string; workspaceId: string; campaignId: string; createdAt: number; expiresAt: number; files: PreparedFile[];
}
export type StashResult = { ok: true; id: string } | { ok: false; reason: "storage_unavailable" | "quota_or_write_failed" };

const DB = "voiceup-fc-guest-drafts"; const STORE = "preparations";
const memory = new Map<string, PreparationRecord>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: "id" }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | null): Promise<{ ok: boolean; value?: T }> {
  return openDb().then((db) => {
    if (!db) return { ok: false };
    return new Promise((resolve) => {
      try {
        const t = db.transaction(STORE, mode); const req = run(t.objectStore(STORE));
        t.oncomplete = () => { db.close(); resolve({ ok: true, value: req?.result as T }); };
        t.onerror = () => { db.close(); resolve({ ok: false }); }; t.onabort = () => { db.close(); resolve({ ok: false }); };
      } catch { db.close(); resolve({ ok: false }); }
    });
  });
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newId(): string { return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`); }

export async function purgeExpiredPreparations(now = Date.now()): Promise<number> {
  let removed = 0;
  for (const [id, rec] of [...memory]) if (rec.expiresAt <= now) { memory.delete(id); removed += 1; }
  const all = await tx<PreparationRecord[]>("readonly", (s) => s.getAll());
  for (const rec of all.value ?? []) if (rec.expiresAt <= now) { await tx("readwrite", (s) => s.delete(rec.id)); removed += 1; }
  return removed;
}

/** Create (or replace, when `existingId` is given) a preparation for one workspace + campaign. */
export async function savePreparation(
  scope: { workspaceId: string; campaignId: string }, files: File[], existingId?: string, now = Date.now()
): Promise<StashResult> {
  const prepared: PreparedFile[] = [];
  for (const f of files) prepared.push({ name: f.name, type: f.type, size: f.size, blob: f, sha256: await sha256Hex(f) });
  const record: PreparationRecord = {
    id: existingId ?? newId(), workspaceId: scope.workspaceId, campaignId: scope.campaignId,
    createdAt: now, expiresAt: now + PREPARATION_TTL_MS, files: prepared
  };
  memory.set(record.id, record); // always keep the in-page copy, even when IndexedDB is unavailable
  const wrote = await tx("readwrite", (s) => s.put(record));
  if (!wrote.ok) return { ok: false, reason: typeof indexedDB === "undefined" ? "storage_unavailable" : "quota_or_write_failed" };
  return { ok: true, id: record.id };
}

/** Preparations for exactly this scope that have not expired. Never returns another campaign's documents. */
export async function listPreparationsForScope(scope: { workspaceId: string; campaignId: string }, now = Date.now()): Promise<PreparationRecord[]> {
  await purgeExpiredPreparations(now);
  const stored = (await tx<PreparationRecord[]>("readonly", (s) => s.getAll())).value ?? [];
  const merged = new Map<string, PreparationRecord>();
  for (const r of [...stored, ...memory.values()]) merged.set(r.id, r);
  return [...merged.values()].filter((r) => r.workspaceId === scope.workspaceId && r.campaignId === scope.campaignId && r.expiresAt > now)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Remove ONLY files whose content hash is confirmed durably persisted; delete the record when it becomes empty. */
export async function removeFilesBySha256(id: string, persisted: ReadonlySet<string>): Promise<number> {
  const rec = memory.get(id) ?? (await tx<PreparationRecord>("readonly", (s) => s.get(id))).value;
  if (!rec) return 0;
  const keep = rec.files.filter((f) => !persisted.has(f.sha256));
  const removed = rec.files.length - keep.length;
  if (removed === 0) return 0;
  if (keep.length === 0) { memory.delete(id); await tx("readwrite", (s) => s.delete(id)); }
  else { const next = { ...rec, files: keep }; memory.set(id, next); await tx("readwrite", (s) => s.put(next)); }
  return removed;
}
/** Explicit cancel / "not my account" / shared-browser cleanup. */
export async function cancelPreparation(id: string): Promise<void> { memory.delete(id); await tx("readwrite", (s) => s.delete(id)); }
export async function cancelAllPreparations(): Promise<void> {
  memory.clear(); await tx("readwrite", (s) => s.clear());
}
export function preparedFileToFile(p: PreparedFile): File { return new File([p.blob], p.name, { type: p.type }); }
