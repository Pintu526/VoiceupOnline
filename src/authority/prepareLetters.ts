// One draft for each office. Nothing is approved or sent: every draft is read and approved on its own afterwards.
import { createAuthorityCommunications, type LetterInput } from "../businessOs/authorityCommunications.ts";

type Service = Pick<ReturnType<typeof createAuthorityCommunications>, "list" | "act">;
export interface OfficeLetter { officeId: string; input: LetterInput }
export type Prepared = { officeId: string; result: "kept" | "already" | "failed"; error?: unknown };
/** `known` remembers the record of each office, so that pressing the button again changes the same drafts and makes no second ones. */
export type KnownDrafts = Map<string, { id: string; revision: number; request?: string; sent?: string }>;
/** The server takes twenty steps a minute from one person. Some are left for everything else they do. */
export const lettersAtOnce = 15;

export async function prepareLetters(service: Service, letters: readonly OfficeLetter[], known: KnownDrafts, newId: () => string = () => crypto.randomUUID()): Promise<Prepared[]> {
  const out: Prepared[] = [];
  for (const { officeId, input } of letters.slice(0, lettersAtOnce)) {
    try {
      const old = known.get(officeId);
      if (!old) { // somebody may have begun the same letter already, perhaps on another device
        const { items } = await service.list({ authority: officeId, search: [...input.subject].slice(0, 200).join(""), limit: 50 });
        if (items.some(item => item.subject === input.subject && item.locale === input.locale && !["withdrawn", "failed"].includes(item.status) && !item.closedOn)) { out.push({ officeId, result: "already" }); continue; }
      }
      const id = old?.id ?? newId(), revision = old?.revision ?? 0, sent = JSON.stringify(input);
      // An answer that was lost on the way: the same words are asked for with the same number, so the server keeps them once.
      const request = old?.request && old.sent === sent ? old.request : newId();
      known.set(officeId, { id, revision, request, sent });
      const kept = await service.act("save_draft", id, revision, input, request);
      known.set(officeId, { id, revision: kept.revision }); out.push({ officeId, result: "kept" });
    } catch (error) { out.push({ officeId, result: "failed", error }); if (/too_fast|denied/.test(String(error))) break; }
  }
  return out;
}
