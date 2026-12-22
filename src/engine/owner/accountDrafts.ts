// R2: server-backed owner drafts. When the owner is signed in with Engine administration rights, drafts are saved to
// the account (engine.owner_draft, expected revision) and appear in every browser. Without that, drafts stay in this
// browser exactly as before. Unsaved edits are always kept in the tab's session storage by the guide (guideSession.ts),
// so a conflict or a failed save never loses work.
import { EngineError, toEngineError } from "../platform/commands.ts";
import { normalizeDraft, type BusinessDraft } from "./drafts.ts";
import { DraftConflict, type SavedDraft } from "./draftStore.ts";
import { applicationKeyFor } from "./ownerJourney.ts";

export interface AccountDraftPlatform {
  createApplication(applicationKey: string, name: string): Promise<unknown>;
  saveOwnerDraft(applicationKey: string, expectedRevision: number | null, source: Record<string, unknown>): Promise<{ revision: number }>;
  ownerDrafts(): Promise<{ applicationKey: string; name: string; revision: number; source: unknown; updatedAt: string; latestVersion: number | null }[]>;
  deleteOwnerDraft(applicationKey: string, expectedRevision: number): Promise<unknown>;
}

export interface AccountDraft extends SavedDraft {
  origin: "account";
  latestVersion: number | null;
  updatedAt: string;
}

/** Drafts stored in the account. Unreadable records are reported, never silently dropped. */
export async function loadAccountDrafts(platform: AccountDraftPlatform): Promise<{ drafts: AccountDraft[]; unreadable: string[] }> {
  const rows = await platform.ownerDrafts();
  if (!Array.isArray(rows)) throw new EngineError(500, "invalid_response");
  const drafts: AccountDraft[] = [];
  const unreadable: string[] = [];
  for (const row of rows) {
    const draft = normalizeDraft(row?.source);
    if (!draft || applicationKeyFor(draft.id) !== row.applicationKey || !Number.isSafeInteger(row.revision) || row.revision < 1) {
      unreadable.push(String(row?.applicationKey ?? "?"));
      continue;
    }
    drafts.push({ ...draft, revision: row.revision, origin: "account", latestVersion: row.latestVersion ?? null, updatedAt: row.updatedAt });
  }
  return { drafts, unreadable };
}

/**
 * Saves at the expected revision; the first save creates the application. A stale revision raises DraftConflict and
 * leaves the server unchanged, so the caller keeps its edits and can open the latest version or save a copy.
 */
export async function saveAccountDraft(platform: AccountDraftPlatform, draft: BusinessDraft, expected: number | null): Promise<SavedDraft> {
  const safe = normalizeDraft(draft);
  if (!safe) throw new Error("Invalid draft.");
  const key = applicationKeyFor(safe.id);
  if (expected === null) {
    try { await platform.createApplication(key, safe.name); } catch (error) {
      const e = toEngineError(error);
      if (!(e.status === 409 && e.code === "application_exists")) throw e;
    }
  }
  try {
    const saved = await platform.saveOwnerDraft(key, expected, { ...safe });
    return { ...safe, revision: saved.revision };
  } catch (error) {
    const e = toEngineError(error);
    if (e.status === 409 && e.code === "draft_revision_conflict") throw new DraftConflict();
    throw e;
  }
}

export async function deleteAccountDraft(platform: AccountDraftPlatform, id: string, expected: number): Promise<void> {
  try { await platform.deleteOwnerDraft(applicationKeyFor(id), expected); } catch (error) {
    const e = toEngineError(error);
    if (e.status === 409) throw new DraftConflict();
    throw e;
  }
}

/**
 * The owner's list: account drafts first (newest first, as served), then drafts that exist only in this browser.
 * A browser draft with the same identity as an account draft is shown once, from the account.
 */
export function mergeDrafts(account: readonly AccountDraft[], browser: readonly SavedDraft[]):
  (AccountDraft | (SavedDraft & { origin: "browser" }))[] {
  const ids = new Set(account.map(({ id }) => id));
  return [...account, ...browser.filter(({ id }) => !ids.has(id)).map((d) => ({ ...d, origin: "browser" as const }))];
}
