import { createAuthorityCommunications } from "../businessOs/authorityCommunications.ts";
import { getVoiceupSupabaseClient } from "../voiceupSupabaseClient.ts";
import type { Campaign } from "../types.ts";
import type { TrialLetter } from "./letter.ts";

/** Keeps the trial's letter as a draft in the new workspace, as the signed-in organiser and through the same service as every other letter. */
export async function keepTrialLetter(workspaceId: string, campaign: Pick<Campaign, "id" | "selectedAuthorityId" | "ccAuthorityIds">, letter: TrialLetter): Promise<void> {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env, url = env?.VITE_SUPABASE_URL, key = env?.VITE_SUPABASE_ANON_KEY;
  if (!url || !key || !campaign.selectedAuthorityId) throw new Error("authority_history_backend_unavailable");
  const service = createAuthorityCommunications(async (name, args) => getVoiceupSupabaseClient(url, key).rpc(name, args), workspaceId, campaign.id);
  await service.act("save_draft", letter.id, 0, { authorityId: campaign.selectedAuthorityId, copyIds: campaign.ccAuthorityIds ?? [], attachmentIds: [],
    channel: "physical_submission", contact: "", subject: letter.subject.trim(), body: letter.body.trim(), locale: letter.locale, templateVersion: "trial-letter@1" }, letter.request);
}
