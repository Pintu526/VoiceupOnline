// An invitation to a role. The link carries a secret; the server keeps only its hash and accepts it from the invited account alone.
export interface InvitationLink { id: string; token: string; workspaceId: string; campaignId: string }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, kept = "voiceup-role-invitation";

export const newToken = (random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)) => [...random(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
export async function hashOf(token: string): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map((byte) => byte.toString(16).padStart(2, "0")).join(""); }
/** The secret stands behind the # so that it never reaches a server log or another site. */
export const invitationAddress = (origin: string, link: InvitationLink) => `${origin}/account#${new URLSearchParams({ invitation: `${link.id}.${link.token}`, w: link.workspaceId, c: link.campaignId })}`;
export function readInvitation(hash: string): InvitationLink | undefined {
  const given = new URLSearchParams(hash.replace(/^#/, "")), [id = "", token = ""] = (given.get("invitation") ?? "").split("."), workspaceId = given.get("w") ?? "", campaignId = given.get("c") ?? "";
  return uuid.test(id) && /^[0-9a-f]{64}$/.test(token) && workspaceId && campaignId && workspaceId.length < 200 && campaignId.length < 200 ? { id, token, workspaceId, campaignId } : undefined;
}
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** Signing in leaves this page, so the invitation waits in this tab until it was used. */
export function invitationHere(hash: string, store: Store): InvitationLink | undefined {
  const given = readInvitation(hash);
  try { if (given) { store.setItem(kept, `#${hash.replace(/^#/, "")}`); return given; } return readInvitation(store.getItem(kept) ?? ""); } catch { return given; }
}
export const forgetInvitation = (store: Store) => { try { store.removeItem(kept); } catch { /* nothing kept */ } };
export const validAccountId = (value: string) => uuid.test(value.trim());
/** From the whole country down to the campaign's own place: an invitation can be for any of them. */
export function areasOf(campaign: { country?: string; state?: string; district?: string; block?: string; panchayat?: string }): string[][] {
  const parts = [campaign.country?.trim() || "India", campaign.state, campaign.district, campaign.block, campaign.panchayat].map((part) => part?.trim() ?? ""), areas: string[][] = [];
  for (let at = 0; at < parts.length && parts[at]; at += 1) areas.push(parts.slice(0, at + 1));
  return areas;
}
export type InvitationState = "waiting" | "accepted" | "used" | "over" | "taken_back";
export function stateOf(raw: Record<string, unknown>, now = Date.now()): InvitationState {
  if (raw.consumed_by_application_id) return "used";
  if (["revoked", "cancelled", "declined"].includes(String(raw.status))) return "taken_back";
  if (raw.status === "expired" || Date.parse(String(raw.expires_at ?? "")) <= now) return "over";
  return raw.status === "accepted" ? "accepted" : "waiting";
}
