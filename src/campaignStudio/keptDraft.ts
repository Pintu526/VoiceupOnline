// What a person wrote in the studio and has not saved, kept on this device so that a closed tab or a lost line takes nothing away.
import type { Campaign } from "../types.ts";

export interface KeptDraft { at: string; basis: string; draft: Campaign }
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const key = (workspace: string, campaign: string) => `voiceup-studio-draft:${workspace || "local"}:${campaign}`;
const store = (): Store | undefined => { try { return window.localStorage; } catch { return undefined; } };
/** Pictures chosen from the device can be very large: they are left out, and the person is told. Passwords never belong here. */
const light = (draft: Campaign): Campaign => ({ ...Object.fromEntries(Object.entries(draft).map(([name, value]) => [name, typeof value === "string" && value.length > 60_000 ? "" : value])), adminPasscode: "" }) as Campaign;

/** `basis` is the saved state the draft started from: once the campaign was saved by somebody else, the old draft is not offered blindly. */
export function keepDraft(workspace: string, campaign: string, draft: Campaign, basis: string, at = new Date().toISOString(), to = store()): boolean {
  try { to?.setItem(key(workspace, campaign), JSON.stringify({ at, basis, draft: light(draft) } satisfies KeptDraft)); return Boolean(to); } catch { return false; }
}
export function keptDraft(workspace: string, campaign: string, from = store()): KeptDraft | undefined {
  try { const kept = JSON.parse(from?.getItem(key(workspace, campaign)) ?? "null") as KeptDraft | null; return kept && typeof kept.at === "string" && typeof kept.draft?.title === "string" ? kept : undefined; } catch { return undefined; }
}
export function forgetDraft(workspace: string, campaign: string, from = store()): void { try { from?.removeItem(key(workspace, campaign)); } catch { /* nothing kept */ } }
/** Puts the kept words over the present campaign. What the device did not keep, and who may administer it, stays as it is now. */
export function withKept(present: Campaign, kept: KeptDraft): Campaign {
  const words = Object.fromEntries(Object.entries(kept.draft).filter(([name, value]) => name !== "adminPasscode" && name !== "id" && !(value === "" && (present as unknown as Record<string, unknown>)[name])));
  return { ...present, ...words, status: present.status };
}
