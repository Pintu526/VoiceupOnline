// Practice service for the petition page: the same calls the page makes, answered from memory with sample data.
// It is modelled on tests/manual/a187106r-browser-fixture.mjs. It sends no message and stores nothing after it stops.
import { randomBytes, randomUUID } from "node:crypto";
const LGD = { authority: "LGD", sourceDataset: "india-lgd", datasetVersion: "design-sample-v1" };
const node = (nodeId, officialCode, label, level, up = []) => ({ ...LGD, nodeId, officialCode, label, level, entityKind: level,
  parents: up.slice(-1).map(p => ({ nodeId: p.nodeId, officialCode: p.officialCode, level: p.level, relationship: "official_containment", source: LGD })),
  lineage: up.map(p => ({ nodeId: p.nodeId, officialCode: p.officialCode, level: p.level })) });
const india = node("in", "IN", "India", "country"), odisha = node("in:state:od", "21", "Odisha", "state", [india]);
const districts = ["Balasore", "Cuttack", "Ganjam", "Khordha", "Koraput", "Puri", "Sambalpur"].map((d, i) => node(`in:district:s${i}`, String(9001 + i), d, "district", [india, odisha]));
const places = new Map([india, odisha, ...districts].map(p => [p.nodeId, p]));
const normal = phone => { const d = String(phone ?? "").replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, ""); return /^[6-9]\d{9}$/.test(d) ? "+91" + d : null; };
const soon = () => new Date(Date.now() + 3_600_000).toISOString();

export function petitionApi({ origin, campaign, organization, authorities, counts }) {
  const challenges = new Map(), verified = new Map(), signers = new Map(); let added = 0;
  const metrics = () => ({ ...counts, total: counts.total + added, verified: counts.verified + added, online: counts.online + added, progress: Math.min(100, Math.round((counts.verified + added) / campaign.goal * 100)) });
  return async function answer(request, response) {
    const url = new URL(request.url ?? "/", origin);
    if (!/^\/(functions|auth|rest)\/v1\//.test(url.pathname)) return false;
    let raw = ""; for await (const chunk of request) { raw += chunk; if (raw.length > 400000) break; }
    let b = {}; try { b = raw ? JSON.parse(raw) : {}; } catch { /* empty body */ }
    const json = (value, status = 200) => { response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); response.end(JSON.stringify(value)); return true; };
    const fail = (code, message, status = 400) => json({ error: message, msg: message, message, code }, status);
    const route = url.pathname.replace("/functions/v1/", ""); const slug = b.slug ?? b.metadata?.slug ?? b.metadata?.campaignSlug ?? b.campaignSlug;
    if (route === "voiceup-public-campaign") return json({ campaign: slug === campaign.slug ? { campaign, organization, metrics: metrics(), authorities, customLocations: [] } : null });
    if (route === "voiceup-location-catalog-v1") {
      const q = b.query ?? {}; let data;
      if (q.operation === "metadata") data = { namespace: "/v1", readOnly: true };
      else if (q.operation === "node" && places.has(q.nodeId)) data = { node: places.get(q.nodeId) };
      else if (q.operation === "children") data = { parentNodeId: q.parentNodeId, nodes: q.parentNodeId === "in" ? [odisha] : q.parentNodeId === odisha.nodeId ? districts : [] };
      else return fail("invalid_request", "Not in the sample list.");
      return json({ apiVersion: "v1", readOnly: true, dataset: LGD, data });
    }
    if (route === "voiceup-supporter-routing" && b.action === "precheck") return normal(b.phone) ? json({ routingToken: "vusr_" + randomBytes(32).toString("hex"), expiresAt: soon() }) : fail("invalid_phone", "Enter a valid phone number.");
    if (route === "voiceup-otp") {
      const phone = normal(b.phone); if (!phone) return fail("invalid_phone", "Enter a valid phone number.");
      if (b.action === "send") { const id = randomUUID(), otp = String(100000 + randomBytes(4).readUInt32BE() % 900000); challenges.set(id, { phone, otp }); return json({ challengeId: id, resendAfterSeconds: 0, verificationMethod: "screen_otp", otp }); }
      const c = challenges.get(b.challengeId); if (!c) return fail("otp_challenge_not_found", "Verification challenge expired. Request a new code.", 404);
      if (c.phone !== phone || b.code !== c.otp) return fail("invalid_otp", "That code does not match.");
      const token = randomUUID(); verified.set(token, c); return json({ verified: true, verificationToken: token, verificationMethod: "screen_otp", phoneOwnershipVerified: false });
    }
    if (route === "voiceup-public-signing") {
      if (b.action !== "submit_support") return json({ ok: true, signer: null, metrics: metrics(), requests: [] });
      const phone = normal(b.phone ?? b.signer?.phone); if (!phone) return fail("invalid_phone", "Enter a valid phone number.");
      if (verified.get(b.otpVerificationToken ?? b.signer?.otpVerificationToken)?.phone !== phone) return fail("otp_verification_required", "Request a new code.");
      if (signers.has(phone)) return fail("campaign_phone_duplicate", "Support cannot be added again with this mobile number.", 409);
      const signer = { ...b.signer, id: randomUUID(), campaignId: campaign.id, phone, canonicalPhone: phone, signedAt: new Date().toISOString(), status: "verified", source: "online", referralCode: "SAMPLE" + randomBytes(3).toString("hex").toUpperCase() };
      signers.set(phone, signer); added += 1;
      return json({ ok: true, signer, metrics: metrics(), message: "Your support has been recorded.", supporterAccountClaimGrant: { token: "vusc_" + randomBytes(32).toString("hex"), expiresAt: soon() } });
    }
    if (url.pathname === "/auth/v1/user") return fail("session_not_found", "No session.", 401);
    if (url.pathname.startsWith("/rest/v1/")) return json([]);
    return fail("not_in_design_preview", "This part is not in the design preview.", 501);
  };
}
