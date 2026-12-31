import { validFile, validManifest, type CampaignFile } from "../../../src/campaignStudio/media.ts";
import { sha256Hex } from "./voiceup.ts";

export const assetBucket = "voiceup-creation-private";
export async function trialAssetScope(user: string) {
  const suffix = (await sha256Hex("voiceup-onboarding:" + user)).slice(0,32);
  return { workspaceId: "workspace-onboarding-" + suffix, campaignId: "cmp-trial-" + suffix };
}
export async function assetFolder(workspace: string, campaign: string) {
  return await sha256Hex(JSON.stringify([workspace, campaign]));
}
export function publishedFile(campaign: Record<string,unknown> | null | undefined, id: string) {
  const files=campaign?.campaignMedia;
  return validManifest(files) ? files.find(item=>item.id===id) : undefined;
}
export async function assetKey(folder: string, file: CampaignFile) {
  if (!validFile(file)) throw new Error("Invalid attachment");
  // Include all display metadata in the key, independently of JSON property ordering.
  return folder + "/" + await sha256Hex(JSON.stringify([file.id,file.name,file.mime,file.size,file.alt]));
}
