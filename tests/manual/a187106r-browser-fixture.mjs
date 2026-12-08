// Browser-only acceptance fixture. All accounts, grants and OTPs are synthetic.
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "vite";
import { canonicalPublicSigningPhone } from "../../supabase/functions/voiceup-public-signing/phone.ts";

const origin = "http://127.0.0.1:4179";
for (const key of Object.keys(process.env)) if (key.startsWith("VITE_")) delete process.env[key];
process.env.VITE_SUPABASE_URL = origin;
process.env.VITE_SUPABASE_ANON_KEY = "fixture-no-real-credentials";

const date = () => new Date().toISOString();
const expires = () => new Date(Date.now() + 3_600_000).toISOString();
const accounts = new Map(), sessions = new Map(), signers = new Map(), grants = new Map();
const challenges = new Map(), verified = new Map(), evidence = [];
const add = (event, facts = {}) => evidence.push({ event, ...facts });
const modeOf = (slug) => slug?.includes("-screen") ? "screen_otp" : slug?.includes("-sms") ? "phone_otp" : "direct";
const metrics = (count = 0) => ({ total: count, verified: count, pending: 0, duplicates: 0, online: count, scanned: 0, progress: count });
const slugOf = (body) => body.slug ?? body.metadata?.slug ?? body.metadata?.campaignSlug;
const fixtureEmail = "existing-supporter@example.invalid";
const fixturePassword = "FixtureOnly-2026!";
function campaign(slug) {
  return { id: slug, slug, title: "Phone acceptance fixture", status: "Published",
    category: "General", description: "Synthetic acceptance campaign.", appealContent: "Synthetic participation.",
    authorityTargetLevel: "national", authoritySelectionMode: "automatic", selectedAuthorityId: "",
    country: "India", geographyMode: "india_detailed", state: "", district: "", block: "", panchayat: "", location: "", postalCode: "",
    shareUrl: origin + "/c/" + slug, adminUrl: "", adminEmail: "", adminPasscode: "",
    heroImage: "", heroImagePosition: "center", heroImageZoom: 1, campaignVideoUrl: "", qrLabel: "",
    socialShareText: "", thankYouMessage: "Your support has been recorded.", participantUpdateMessage: "",
    donationEnabled: false, donationCaption: "", donationUpiId: "", donationQrImage: "", donationPaymentDetails: "",
    maxSignersAllowed: 100, maxScansAllowed: 0,
    requestedActions: [], objectives: [], languages: ["en"], requiredFields: ["name", "phone"],
    consentText: "I consent to this local acceptance fixture.", goal: 100,
    screenOtpEnabled: modeOf(slug) === "screen_otp", smsOtpEnabled: modeOf(slug) === "phone_otp",
    startDate: "2025-01-01", endDate: "2099-01-01", language: "en" };
}
function newAccount(identifier) {
  const email = identifier.includes("@") ? identifier : "";
  const union = { id: randomUUID(), email, phone: email ? "" : identifier.slice(1),
    ...(email ? { email_confirmed_at: date() } : { phone_confirmed_at: date() }),
    aud: "authenticated", role: "authenticated", user_metadata: {}, app_metadata: {}, created_at: date() };
  const account = { user: union, permanentAccountId: randomUUID(), ownerships: [], password: "" };
  accounts.set(identifier, account);
  return account;
}
const existing = newAccount(fixtureEmail);
existing.password = fixturePassword;
function addOwnership(account, slug, signer) {
  const link = { accountId: randomUUID(), workspaceId: "fixture", workspaceName: "Fixture workspace", campaignId: slug,
    campaignSlug: slug, campaignTitle: "Phone acceptance fixture", supporterId: signer.id, supporterName: signer.name,
    referralCode: "fixture-ref", claimedAt: date(), signer };
  account.ownerships.push(link);
  return link;
}
addOwnership(existing, "a187106r-email", { id: "existing-email-signer", name: "Existing email supporter", email: fixtureEmail,
  phone: "+919000157470", signedAt: date(), status: "verified" });
function session(account) {
  const token = [ { alg: "HS256", typ: "JWT" }, { sub: account.user.id, role: "authenticated",
    exp: Math.floor(Date.now()/1000)+3600, session_id: randomUUID() } ].map(x => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".fixture";
  sessions.set(token, account);
  return { access_token: token, refresh_token: token, expires_in: 3600, token_type: "bearer", user: account.user };
}
function json(response, value, status = 200) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}
function error(response, code, message, status = 400) { return json(response, { error: message, msg: message, message, code }, status); }
async function bodyOf(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 400000) throw Error("Fixture request too large");
  }
  return body ? JSON.parse(body) : {};
}

const vite = await createServer({
  envDir: false,
  server: { host: "127.0.0.1", port: 4179, strictPort: true, hmr: false, headers: {
    "Content-Security-Policy": "default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; frame-src 'none'; object-src 'none'; form-action 'self'; base-uri 'self'"
  } },
  plugins: [{
    name: "a187106r-fixture",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", origin);
        const route = url.pathname;
        if (!/^\/(functions\/v1|auth\/v1|rest\/v1|__fixture)\//.test(route)) return next();
        if (request.headers.host !== "127.0.0.1:4179" || (request.headers.origin && request.headers.origin !== origin)) {
          return error(response, "fixture_host", "Loopback only.", 403);
        }
        try {
          const b = await bodyOf(request);
          const current = sessions.get((request.headers.authorization ?? "").replace(/^Bearer /, ""));
          const slug = slugOf(b);
          if (route === "/__fixture/evidence") return json(response, evidence);
          if (route === "/functions/v1/voiceup-public-campaign") {
            if (!/^a187106r-(direct|screen|sms|sms-legacy|email|foreign)$/.test(slug ?? "")) return json(response, { campaign: null });
            return json(response, { campaign: { campaign: campaign(slug), organization: { id: "fixture", name: "Fixture workspace",
              subscriptionStatus: "Active", logoUrl: "", country: "India" }, metrics: metrics(), authorities: [], customLocations: [] } });
          }
          if (route === "/functions/v1/voiceup-supporter-routing" && b.action === "precheck") {
            const phone = canonicalPublicSigningPhone(b.phone);
            if (!phone) return error(response, "invalid_phone", "Enter a valid phone number.");
            add("prechecked", { slug, raw: b.phone, canonical: phone });
            return json(response, { routingToken: "vusr_" + randomBytes(32).toString("hex"), expiresAt: expires() });
          }
          if (route === "/functions/v1/voiceup-otp") {
            const phone = canonicalPublicSigningPhone(b.phone);
            if (!phone) return error(response, "invalid_phone", "Enter a valid phone number.");
            if (b.action === "send") {
              const id = randomUUID(), method = modeOf(slug);
              challenges.set(id, { phone, slug, method, legacy: slug?.endsWith("-legacy") &&
                ![...challenges.values()].some(x => x.slug === slug) });
              add("otp-send", { slug, canonical: phone, raw: b.phone });
              return json(response, { challengeId: id, resendAfterSeconds: 0, verificationMethod: method,
                ...(method === "screen_otp" ? { otp: "123456" } : {}) });
            }
            const c = challenges.get(b.challengeId);
            if (!c || c.legacy) {
              add("legacy-rejected", { slug });
              return error(response, "otp_challenge_not_found", "Verification challenge expired. Request a new code.", 404);
            }
            if (c.phone !== phone || c.slug !== slug || b.code !== "123456") return error(response, "invalid_otp", "Invalid fixture code.");
            const token = randomUUID();
            verified.set(token, c);
            add("otp-verified", { slug, method: c.method, canonical: phone });
            return json(response, { verified: true, verificationToken: token, verificationMethod: c.method,
              phoneOwnershipVerified: c.method === "phone_otp" });
          }
          if (route === "/functions/v1/voiceup-public-signing") {
            if (b.action !== "submit_support") return json(response, { ok: true, signer: null, metrics: metrics(), requests: [] });
            const phone = canonicalPublicSigningPhone(b.phone ?? b.signer?.phone);
            if (!phone) return error(response, "invalid_phone", "Enter a valid phone number.");
            const challenge = verified.get(b.otpVerificationToken ?? b.signer?.otpVerificationToken);
            if (modeOf(slug) !== "direct" && (challenge?.phone !== phone || challenge?.slug !== slug))
              return error(response, "otp_verification_required", "Request a new code.");
            const key = slug + ":" + phone;
            if (signers.has(key)) {
              add("duplicate", { slug, canonical: phone });
              return error(response, "campaign_phone_duplicate", "Support cannot be added again with this mobile number.", 409);
            }
            const signer = { ...b.signer, id: randomUUID(), campaignId: slug, phone, canonicalPhone: phone, signedAt: date(),
              status: "verified", source: "online", referralCode: "fixture-signing-ref" };
            signers.set(key, signer);
            const grant = "vusc_" + randomBytes(32).toString("hex");
            grants.set(grant, { slug, signer });
            add("signed", { slug, canonical: phone, method: modeOf(slug) });
            return json(response, { ok: true, signer, metrics: metrics(1), message: "Your support has been recorded.",
              supporterAccountClaimGrant: { token: grant, expiresAt: expires() } });
          }
          if (route === "/functions/v1/voiceup-universal-identity") {
            if (b.action === "begin_enrollment") {
              const identifier = b.phone || b.email;
              if (!identifier || (b.phone && !b.phone.startsWith("+91"))) return error(response, "invalid_identifier", "Invalid fixture identifier.");
              if (!accounts.has(identifier)) newAccount(identifier);
              add("enrollment", { kind: b.phone ? "phone" : "email", slug: b.campaignSlug });
              return json(response, { accepted: true });
            }
            if (!current || b.expectedAuthUserId !== current.user.id) return error(response, "principal_mismatch", "Fixture principal mismatch.", 403);
            if (b.action === "get_enrollment_status") return json(response, { status: current.password ? "existing_account_authenticated" : "password_required" });
            if (b.action === "finalize_enrollment_password" && b.password?.length >= 12 && !current.password) {
              current.password = b.password;
              add("activated", { kind: current.user.phone ? "phone" : "email" });
              return json(response, { status: "password_activated" });
            }
          }
          if (route === "/auth/v1/verify") {
            const account = accounts.get(b.phone ?? b.email);
            if (!account || b.token !== "123456") return error(response, "invalid_otp", "Fixture code rejected.");
            add("auth-verified", { kind: b.phone ? "phone" : "email" });
            return json(response, session(account));
          }
          if (route === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
            const account = accounts.get(b.phone ?? b.email);
            add("login", { kind: b.phone ? "phone" : "email", requestedPhone: b.phone ?? null, matched: Boolean(account && account.password === b.password) });
            return account && account.password === b.password ? json(response, session(account)) : error(response, "invalid_credentials", "Invalid login credentials.");
          }
          if (route === "/auth/v1/user") return current ? json(response, current.user) : error(response, "session_not_found", "Fixture session unavailable.", 401);
          if (route === "/auth/v1/logout") {
            sessions.delete((request.headers.authorization ?? "").replace(/^Bearer /, ""));
            return json(response, {});
          }
          if (route === "/rest/v1/rpc/voiceup_claim_supporter_account") {
            const g = grants.get(b.p_claim_token);
            if (!current || !g || !(("+" + current.user.phone) === g.signer.phone ||
              (current.user.email && current.user.email === g.signer.email)))
              return error(response, "claim_grant_invalid", "voiceup:claim_grant_invalid", 403);
            grants.delete(b.p_claim_token);
            add("claimed", { slug: g.slug });
            return json(response, addOwnership(current, g.slug, g.signer));
          }
          if (route === "/rest/v1/rpc/voiceup_get_access_manifest") {
            if (!current) return error(response, "no_session", "No fixture session.", 401);
            return json(response, { schemaVersion: 1, user: { ...current.user, permanentAccountId: current.permanentAccountId },
              supporterOwnerships: current.ownerships, hasAuthorizedAccess: current.ownerships.length > 0 });
          }
          if (route === "/rest/v1/rpc/voiceup_read_owned_supporter_dashboard") {
            const link = current?.ownerships.find(x => x.accountId === b.p_account_id);
            if (!link) return error(response, "not_authorized", "Not the fixture owner.", 403);
            add("dashboard", { slug: link.campaignSlug });
            return json(response, { schemaVersion: 1, account: link, workspace: { name: link.workspaceName },
              campaign: campaign(link.campaignSlug), supporter: link.signer, participationRequests: [],
              campaignPath: "/c/" + link.campaignSlug, referralPath: "/r/fixture-ref" });
          }
          if (route === "/rest/v1/voiceup_supporter_accounts") return json(response, current?.ownerships ?? []);
          if (route.startsWith("/rest/v1/")) return json(response, []);
          if (route.startsWith("/functions/v1/")) return json(response, { ok: true, requests: [] });
          return error(response, "fixture_route_missing", "Fixture route was not available.", 404);
        } catch {
          return error(response, "fixture_error", "Fixture request could not be handled.", 500);
        }
      });
    }
  }]
});
await vite.listen();
console.log("A187.106R synthetic browser fixture on " + origin);
