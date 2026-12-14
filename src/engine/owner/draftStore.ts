import { normalizeDraft, type BusinessDraft } from "./drafts.ts";
import { draftId } from "./routes.ts";

export const draftStorageKey = "voiceup.engine.owner.drafts.v2";
const legacyKey = "voiceup.engine.owner.drafts.v1";
const lockKey = "voiceup.engine.owner.drafts.write.v2";
export const draftLimit = 20;
export interface SavedDraft extends BusinessDraft { revision: number }

type DraftStorage = Pick<Storage, "getItem" | "setItem">;
export type DraftWriteGate = <T>(operation: () => T) => Promise<T>;

export class DraftConflict extends Error {
  constructor() { super("This draft changed in another tab."); }
}
export function createDraftGate(locks?: Pick<LockManager, "request">): DraftWriteGate {
  return async (operation) => {
    if (!locks) throw new Error("Safe draft serialization is unavailable.");
    return locks.request(lockKey, { mode: "exclusive" }, operation);
  };
}

export function readDrafts(storage: Pick<Storage, "getItem">): SavedDraft[] {
  const current = storage.getItem(draftStorageKey);
  const raw = current ?? storage.getItem(legacyKey);
  if (raw === null) return [];
  if (raw.length > 100_000) throw new Error("Draft storage limit exceeded.");
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list) || list.length > draftLimit) throw new Error("Invalid draft storage.");
  const drafts = list.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid draft.");
    const { revision, ...value } = item as SavedDraft;
    const draft = normalizeDraft(current === null && value.model === "service" ? { ...value, catalogue: true } : value);
    const version = current === null ? 1 : revision;
    if (!draft || !Number.isSafeInteger(version) || version < 1) throw new Error("Invalid draft revision.");
    return { ...draft, revision: version };
  });
  if (new Set(drafts.map(({ id }) => id)).size !== drafts.length) throw new Error("Duplicate draft identity.");
  return drafts;
}

export function saveDraft(storage: DraftStorage, gate: DraftWriteGate, draft: BusinessDraft, expected: number | null) {
  const safe = normalizeDraft(draft);
  if (!safe) return Promise.reject(new Error("Invalid draft."));
  return gate(() => {
    const drafts = readDrafts(storage);
    const prior = drafts.find(({ id }) => id === safe.id);
    if ((prior?.revision ?? null) !== expected) throw new DraftConflict();
    const revision = (prior?.revision ?? 0) + 1;
    if (!Number.isSafeInteger(revision)) throw new Error("Draft revision limit reached.");
    const next = [{ ...safe, revision }, ...drafts.filter(({ id }) => id !== safe.id)];
    if (next.length > draftLimit) throw new Error("Draft limit reached.");
    storage.setItem(draftStorageKey, JSON.stringify(next));
    return next[0];
  });
}

export function deleteDraft(storage: DraftStorage, gate: DraftWriteGate, id: string, expected: number) {
  return gate(() => {
    const drafts = readDrafts(storage);
    if (!draftId.test(id) || !drafts.some((draft) => draft.id === id && draft.revision === expected)) {
      throw new DraftConflict();
    }
    const next = drafts.filter((draft) => draft.id !== id);
    storage.setItem(draftStorageKey, JSON.stringify(next));
    return next;
  });
}
