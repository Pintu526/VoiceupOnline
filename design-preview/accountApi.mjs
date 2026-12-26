// Practice answers for the signed-in account, certificates and invitations. Invented people; no password; nothing leaves this computer.
// It answers only requests that carry the practice sign-in below, so the petition beside it stays a page for visitors.
import { sample } from "./sample.mjs";
const uid = "aaaaaaaa-1111-4111-8111-111111111111", account = "bbbbbbbb-2222-4222-8222-222222222222", supporter = "cccccccc-3333-4333-8333-333333333333", invitationId = "11111111-2222-4333-8444-555555555555", reference = "b".repeat(64);
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), token = [part({ alg: "none" }), part({ sub: uid, exp: 4102444800, aud: "authenticated", role: "authenticated" }), "practice"].join(".");
const user = { id: uid, aud: "authenticated", role: "authenticated", email: "anita@sample.local", email_confirmed_at: "2026-11-01T00:00:00Z", app_metadata: {}, user_metadata: { full_name: "Anita Sample" }, created_at: "2026-11-01T00:00:00Z" };
export const invitationHash = `#invitation=${invitationId}.${"a".repeat(64)}&w=ws&c=cmp-roads`;
/** Signs this browser in as Anita Sample on the practice address and opens the page asked for. */
export const signIn = (to) => `<!doctype html><meta charset="utf-8"><title>Anita Sample</title><script>localStorage.setItem("voiceup-auth-session-v2",${JSON.stringify(JSON.stringify({ access_token: token, refresh_token: "practice", token_type: "bearer", expires_in: 3600, expires_at: 4102444800, user }))});location.replace(${JSON.stringify(to).replace(/</g, "\\u003c")}+location.hash)</script>`;

export function accountApi({ origin }) {
  const { campaign } = sample(origin), title = campaign.title, art = { url: "/design-preview/sample-certificate.png", storagePath: "sample/sample.png", sha256: "a".repeat(64), mimeType: "image/png", width: 1536, height: 1024 };
  let settings = { workspaceId: "ws", campaignId: "cmp-roads", campaignSlug: campaign.slug, certificatesEnabled: true, artwork: art, configurationVersion: 1, issuer: { name: "Safe Streets Forum (sample)", title: "Chairperson" } };
  const own = { accountId: supporter, workspaceId: "ws", workspaceName: "Safe Streets Forum (sample)", campaignId: "cmp-roads", campaignSlug: campaign.slug, campaignTitle: title, supporterId: "S-000659", supporterName: "Anita Sample", referralCode: "ANITA7", claimedAt: "2026-11-20T00:00:00Z" };
  const manifest = { schemaVersion: 1, user: { id: uid, email: user.email, phone: "+919100020000", permanentAccountId: account }, platformAdmin: false, supporterOwnerships: [own], volunteerAssignments: [], coordinatorBindings: [], workspaceMemberships: [{ workspaceId: "ws2", workspaceName: "River Watch (sample)", role: "workspace_admin", permissions: [], campaignAssignments: [] }], hasAuthorizedAccess: true };
  const board = { schemaVersion: 1, account: { accountId: supporter, workspaceId: "ws", campaignId: "cmp-roads", supporterId: own.supporterId, claimedAt: own.claimedAt }, workspace: { name: own.workspaceName }, campaign: { id: "cmp-roads", slug: campaign.slug, title, status: "Published" }, supporter: { id: own.supporterId, name: "Anita Sample", email: user.email, phone: "+919100020000", status: "verified", signedAt: "2026-11-18T09:00:00Z", languagePreference: "en", referralCode: "ANITA7", location: { state: "Odisha", district: "Puri", village: "Badagaon" } }, participationRequests: [{ requestId: "r1", type: "volunteer", role: "volunteer", status: "under_review", geographicScope: {}, submittedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" }], referralPath: `/r/ANITA7`, campaignPath: `/c/${campaign.slug}` };
  const invitation = { invitation_id: invitationId, workspace_id: "ws", campaign_id: "cmp-roads", jurisdiction_id: "India", jurisdiction_path: ["India", "Odisha", "Puri"], role_id: "coordinator", intended_account_id: account, status: "pending", version: 1, created_at: "2026-12-20T00:00:00Z", expires_at: "2099-01-09T00:00:00Z" };
  let applied = [];
  const certificate = { id: "1", certificateId: "VUC-1234567890ABCDEF1234", campaignId: "cmp-roads", campaignSlug: campaign.slug, campaignName: title, supporterDisplayName: "Anita Sample", participationDate: "2026-11-18T09:00:00Z", issuedAt: "2026-11-19T09:00:00Z", status: "valid", language: "en", configurationVersion: 1, verificationReference: reference, verificationPath: `/certificates/verify/VUC-1234567890ABCDEF1234?ref=${reference}`, artwork: art, issuer: settings.issuer };
  let pictures = [{ id: "m1", mediaType: "photo", caption: "Sample picture", moderationStatus: "approved", url: "/design-preview/sample-certificate.png" }, { id: "m2", mediaType: "photo", caption: "Second sample", moderationStatus: "rejected", rejectionReason: "Faces of children can be seen", url: null }];
  return async function answer(req, res) {
    const url = new URL(req.url, origin); if (!/^\/(functions|auth|rest)\/v1\//.test(url.pathname)) return false;
    const cors = { "access-control-allow-origin": req.headers.origin ?? "*", "access-control-allow-headers": "*, authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "*" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return true; }
    if (req.headers.authorization !== `Bearer ${token}` && !(req.headers.referer ?? "").includes("/design-preview/stand.html") && !(req.headers.origin ?? "").endsWith(":4363")) return false;
    let raw = ""; for await (const chunk of req) { raw += chunk; if (raw.length > 4e6) break; } let b = {}; try { b = JSON.parse(raw || "{}"); } catch { /* a file or nothing */ }
    const json = (value, status = 200) => { res.writeHead(status, { ...cors, "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(value)); return true; }, name = url.pathname.split("/").pop();
    if (url.pathname === "/auth/v1/user") return json(user); if (url.pathname === "/auth/v1/logout") return json({});
    if (name === "voiceup_get_access_manifest") return json(manifest); if (name === "voiceup_read_owned_supporter_dashboard") return json(board);
    if (name === "voiceup_get_role_management_snapshot") return json({ policy: null, invitations: [invitation], applications: applied, assignments: [], relationships: [], proposals: [] });
    if (name === "voiceup_accept_role_invitation") { invitation.status = "accepted"; invitation.version = 2; return json(null); }
    if (name === "voiceup_compute_role_eligibility_snapshot") return json({ eligibility_snapshot_id: "e1", eligible: true, profile_complete: true, qualification_count: 0, qualification_required: 0, valid_until: "2099-01-01T00:00:00Z", evidence: [] });
    if (name === "voiceup_submit_role_application") { invitation.consumed_by_application_id = "a1"; return json("a1"); }
    if (name === "voiceup_list_dependent_reviews") return json({ activations: [], participations: [] });
    if (name === "voiceup-certificates") { if (b.action === "admin-read") return json({ settings }); if (b.action === "admin-save") { settings = { ...b.settings, configurationVersion: settings.configurationVersion + 1 }; return json({ settings }); } if (b.action === "list") return json({ certificates: [certificate] }); return json({ error: "Nothing new to give.", code: "certificate_not_available" }); }
    if (name === "voiceup-supporter-media") { if (b.action === "profile_get") return json({ url: null }); if (b.action === "delete_media") pictures = pictures.filter((x) => x.id !== b.mediaId); return json({ items: pictures }); }
    return json({ message: "This practice copy has no server for this step.", code: "practice" }, 501);
  };
}
