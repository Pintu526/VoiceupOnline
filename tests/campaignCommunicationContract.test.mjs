import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAuthorityCommunicationPreview,
  buildManualCommunicationLinks,
  communicationRateLimitGuard,
  communicationStatusLabel,
  createCommunicationFingerprint,
  duplicateCommunicationGuard,
  isManualChannel
} from "../src/communication/campaignCommunication.ts";

test("authority communication preview uses explicit safe authority contract", () => {
  const preview = buildAuthorityCommunicationPreview({
    channel: "official_email",
    authority: { name: "District Officer", department: "Revenue", designation: "Collector", email: "verified@example.test" },
    subject: "Professional appeal",
    body: "Specific appeal",
    approved: true
  });
  assert.equal(preview.recipient, "verified@example.test");
  assert.equal(preview.authority?.department, "Revenue");
  assert.equal(preview.approved, true);
});

test("manual links are channel-specific and do not activate providers", () => {
  const preview = buildAuthorityCommunicationPreview({
    channel: "whatsapp",
    authority: { name: "District Officer", department: "", designation: "" },
    subject: "Appeal",
    body: "Please review",
    approved: true
  });
  const links = buildManualCommunicationLinks(preview, "https://example.test/campaign");
  assert.match(links.whatsapp, /^https:\/\/wa\.me\/\?text=/);
  assert.match(links.sms, /^sms:\?body=/);
  assert.match(links.email, /^mailto:/);
  assert.equal(isManualChannel("government_portal"), true);
  assert.equal(isManualChannel("physical_submission"), true);
  assert.equal(isManualChannel("official_email"), true);
});

test("duplicate and rate guards protect manual repetition", () => {
  const fingerprint = createCommunicationFingerprint("sms", "9999999999", "Appeal", "Please review");
  const history = [{ fingerprint, updatedAt: new Date(Date.now() - 1000).toISOString() }];
  assert.equal(duplicateCommunicationGuard(history, fingerprint), true);
  assert.equal(duplicateCommunicationGuard(history, "different"), false);
  assert.equal(communicationRateLimitGuard([{ fingerprint, at: Date.now() }], Date.now(), 60_000, 1), true);
});

test("status labels distinguish verified delivery and self-reported submission", () => {
  assert.equal(communicationStatusLabel("delivered", "en"), "Delivered (verified)");
  assert.equal(communicationStatusLabel("self_reported_submission", "hi"), "स्वयं रिपोर्ट की गई प्रस्तुति");
  assert.equal(communicationStatusLabel("official_acknowledgment", "or"), "ସରକାରୀ ସ୍ୱୀକୃତି");
});

test("a portal address opens only when it is a plain https address", () => {
  const link = portalUrl => buildManualCommunicationLinks(buildAuthorityCommunicationPreview({
    channel: "government_portal", authority: { name: "O", department: "", designation: "", portalUrl }, subject: "S", body: "B", approved: true }), "https://example.test/").governmentPortal;
  assert.equal(link("https://janasunani.odisha.gov.in/"), "https://janasunani.odisha.gov.in/");
  for (const bad of ["javascript:alert(1)", "http://example.test/", "data:text/html,x", "https://user:pass@example.test/", "", undefined]) assert.equal(link(bad), undefined);
});
