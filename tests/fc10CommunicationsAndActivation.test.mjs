import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG,
  createConfirmationQueueItems,
  createEnvironmentActivationUrl,
  createSecureConfirmationLinkDesign,
  emailConfirmationAdapter,
  renderFieldCollectionNotificationMessage,
  resolveCampaignCommunicationPolicy,
  retryConfirmationQueueItem,
  smsConfirmationAdapter,
  whatsappConfirmationAdapter
} from "../src/confirmationQueue.ts";
import {
  hasCompletePaperConsent,
  hasConflictingCollectorClaims,
  paperReviewCopy,
  resolveCampaignPaperConsentPolicy
} from "../src/paperScanCapture.ts";

const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const timestamp = "2026-12-11T19:00:00.000Z";

function makeSigner(extra = {}) {
  return {
    id: "sup-1",
    name: "Asha Devi",
    phone: "9876543210",
    email: "asha@example.org",
    sourceScanItemId: "scan-1",
    languagePreference: "en",
    paperConsentRecorded: true,
    smsConsent: true,
    whatsappConsent: true,
    noOngoingCommunications: false,
    consentVersion: "consent-v1-12345678",
    status: "pending",
    ...extra
  };
}

function makeCampaign(extra = {}) {
  return {
    id: "camp-1",
    title: "Clean Water Mission",
    slug: "clean-water-mission",
    consentText: "I support Clean Water Mission.",
    localizedContent: {
      hi: { title: "स्वच्छ जल मिशन" },
      or: { title: "ସ୍ୱଚ୍ଛ ଜଳ ମିଶନ୍" }
    },
    ...extra
  };
}

// ---- PART 1: Residual FC09 Collector Attribution Closure Tests ----

test("Residual FC09: client rejects malformed/conflicting collector UUID claims while preserving human collector badge IDs", () => {
  assert.equal(
    hasConflictingCollectorClaims({
      collectorId: "COL-77",
      collectorAssignmentId: UUID_1
    }),
    false,
    "Non-UUID manual badge ID paired with assignment UUID should remain valid"
  );

  assert.equal(
    hasConflictingCollectorClaims({
      collectorId: UUID_2,
      collectorAssignmentId: UUID_1
    }),
    true,
    "UUID in collectorId conflicting with collectorAssignmentId must be rejected"
  );

  assert.equal(
    hasConflictingCollectorClaims({
      collectorAssignmentId: "not-a-uuid"
    }),
    true
  );

  const policy = resolveCampaignPaperConsentPolicy({ consentText: "Test consent" });
  const baseScan = {
    id: "scan-c1",
    campaignId: "camp-1",
    fileName: "form.jpg",
    extractedText: "",
    parsedSigner: {
      name: "Asha Devi",
      email: "",
      phone: "9876543210",
      whatsappNumber: "",
      telegramHandle: "",
      otpVerified: false,
      selectedAuthorityId: "",
      selectedAuthorityName: "",
      state: "Odisha",
      district: "Puri",
      block: "Pipili",
      panchayat: "Pipili GP",
      address: "Main Road",
      postalCode: "752104",
      comment: ""
    },
    status: "Needs review",
    createdAt: timestamp,
    collectorId: UUID_2,
    collectorAssignmentId: UUID_1,
    paperConsentRecorded: true,
    consentPurpose: "Paper campaign petition",
    consentCapturedAt: timestamp
  };

  assert.equal(
    hasCompletePaperConsent(baseScan, policy),
    false,
    "Preflight must block review item when collector UUID claims conflict"
  );

  for (const lang of ["en", "hi", "or"]) {
    assert.ok(paperReviewCopy[lang].verifiedCollectorBadge.length > 0);
    assert.ok(paperReviewCopy[lang].reviewerAttestedAssignmentBadge.length > 0);
    assert.notEqual(
      paperReviewCopy[lang].verifiedCollectorBadge,
      paperReviewCopy[lang].reviewerAttestedAssignmentBadge,
      `${lang} UI must distinguish authenticated collector vs reviewer-attested assignment`
    );
  }
});

// ---- PART 2: FC10 Provider Readiness, Consent, Templates, Links, Idempotency & Retry ----

test("FC10: disabled paid providers remain disabled by default and never mark unconfigured channels queued", () => {
  assert.equal(smsConfirmationAdapter.enabled, false);
  assert.equal(whatsappConfirmationAdapter.enabled, false);
  assert.equal(emailConfirmationAdapter.enabled, false);
  assert.equal(DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG.emailEnabled, false);
  assert.equal(DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG.smsEnabled, false);
  assert.equal(DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG.whatsappEnabled, false);
  assert.equal(DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG.providerReadiness.sms, false);
  assert.equal(DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG.providerReadiness.whatsapp, false);
  assert.equal(DEFAULT_FIELD_COLLECTION_COMMUNICATION_CONFIG.providerReadiness.email, false);

  const policy = resolveCampaignCommunicationPolicy(makeCampaign());
  assert.equal(policy.emailEnabled, false);
  assert.equal(policy.smsEnabled, false);
  assert.equal(policy.whatsappEnabled, false);
  assert.equal(policy.providerReadiness.sms, false);
  assert.equal(policy.providerReadiness.whatsapp, false);
  assert.equal(policy.providerReadiness.email, false);

  let seq = 0;
  const items = createConfirmationQueueItems({
    workspaceId: "ws-1",
    campaign: makeCampaign({
      fieldCollectionCommunicationConfig: { smsEnabled: true, whatsappEnabled: true, emailEnabled: true }
    }),
    signer: makeSigner(),
    currentQueue: [],
    createId: () => `q-${++seq}`,
    now: timestamp
  });

  assert.equal(items.length, 3);
  for (const item of items) {
    assert.equal(
      item.status,
      "blocked_provider_disabled",
      `${item.channel} must remain blocked_provider_disabled when paid provider readiness is off`
    );
    assert.equal(item.providerReady, false);
  }
});

test("FC10: queue creation enforces consent, skips duplicate/rejected signers, deduplicates per channel, and supports retry", () => {
  const configuredCampaign = makeCampaign({
    fieldCollectionCommunicationConfig: {
      emailEnabled: true,
      smsEnabled: true,
      whatsappEnabled: true,
      providerReadiness: { email: true, sms: true, whatsapp: true }
    }
  });
  const integrations = {
    smsProvider: "MSG91",
    smsSenderId: "VOICEU",
    whatsappProvider: "Gupshup",
    whatsappSenderId: "919999999999",
    emailProvider: "Resend",
    emailSender: "noreply@voiceup.live"
  };

  let seq = 0;
  const blockedDuplicate = createConfirmationQueueItems({
    workspaceId: "ws-1",
    campaign: configuredCampaign,
    signer: makeSigner({ status: "duplicate" }),
    currentQueue: [],
    createId: () => `q-${++seq}`,
    integrations
  });
  assert.equal(blockedDuplicate.length, 0, "Duplicate/failed approvals must never enqueue notifications");

  const optedOut = createConfirmationQueueItems({
    workspaceId: "ws-1",
    campaign: configuredCampaign,
    signer: makeSigner({ noOngoingCommunications: true }),
    currentQueue: [],
    createId: () => `q-${++seq}`,
    integrations
  });
  assert.equal(optedOut.every((i) => i.status === "blocked_no_consent"), true);

  const firstRun = createConfirmationQueueItems({
    workspaceId: "ws-1",
    campaign: configuredCampaign,
    signer: makeSigner({ existingAccountRecognized: true }),
    currentQueue: [],
    createId: () => `q-${++seq}`,
    now: timestamp,
    activationToken: `vupac_${"a".repeat(64)}`,
    runtimeOrigin: "https://staging.voiceup.live",
    integrations
  });
  assert.equal(firstRun.length, 3);
  assert.equal(firstRun.every((i) => i.status === "queued"), true);
  assert.equal(firstRun[0].existingAccountRecognized, true);
  assert.match(firstRun[0].renderedPreview ?? "", /^https:\/\/staging\.voiceup\.live\/c\/clean-water-mission\?confirm=vupac_|clean-water-mission\?confirm=vupac_/);
  assert.ok(!firstRun[0].destinationMasked.includes("9876543210"), "Masked destination must not expose full raw phone");

  // Retry idempotency: running creation again against same supporter must produce zero duplicates
  const duplicateRetryRun = createConfirmationQueueItems({
    workspaceId: "ws-1",
    campaign: configuredCampaign,
    signer: makeSigner(),
    currentQueue: firstRun,
    createId: () => `q-${++seq}`,
    integrations
  });
  assert.equal(duplicateRetryRun.length, 0, "Idempotent queue creation must prevent duplicate channel entries");

  // Failed item retry increments attemptCount and re-queues only when policy & consent hold
  const failedItem = { ...firstRun[0], status: "failed", attemptCount: 1, maxAttempts: 5 };
  const retried = retryConfirmationQueueItem(failedItem, {
    campaign: configuredCampaign,
    signer: makeSigner(),
    integrations,
    now: timestamp
  });
  assert.equal(retried.status, "queued");
  assert.equal(retried.attemptCount, 2);
});

test("FC10: renders campaign-specific multilingual templates (en/hi/or) and environment-correct activation URLs without re-signing", () => {
  const linkDesign = createSecureConfirmationLinkDesign("clean-water-mission");
  assert.equal(linkDesign.requiresReSigning, false);
  assert.equal(linkDesign.storage, "sha256_token_hash_only");

  const stagingUrl = createEnvironmentActivationUrl("clean-water-mission", `vupac_${"b".repeat(64)}`, {
    runtimeOrigin: "https://staging.voiceup.live"
  });
  assert.equal(
    stagingUrl,
    `https://staging.voiceup.live/c/clean-water-mission?confirm=vupac_${"b".repeat(64)}`
  );

  const customCampaign = makeCampaign({
    fieldCollectionCommunicationConfig: {
      templates: {
        en: {
          emailSubject: "{campaignName} Confirmed",
          emailBody: "Hello {supporterName}, open {activationUrl}"
        },
        hi: { sms: "{campaignName}: {supporterName} खोलें {activationUrl}" },
        or: { whatsapp: "{campaignName}: {supporterName} ଖୋଲନ୍ତୁ {activationUrl}" }
      }
    }
  });

  const enEmail = renderFieldCollectionNotificationMessage({
    channel: "email",
    locale: "en",
    campaign: customCampaign,
    supporterName: "Asha",
    activationUrl: stagingUrl
  });
  assert.equal(enEmail.subject, "Clean Water Mission Confirmed");
  assert.equal(enEmail.body, `Hello Asha, open ${stagingUrl}`);

  const hiSms = renderFieldCollectionNotificationMessage({
    channel: "sms",
    locale: "hi",
    campaign: customCampaign,
    supporterName: "आशा",
    activationUrl: stagingUrl
  });
  assert.match(hiSms.body, /स्वच्छ जल मिशन: आशा खोलें/);

  const orWa = renderFieldCollectionNotificationMessage({
    channel: "whatsapp",
    locale: "or",
    campaign: customCampaign,
    supporterName: "ଆଶା",
    activationUrl: stagingUrl
  });
  assert.match(orWa.body, /ସ୍ୱଚ୍ଛ ଜଳ ମିଶନ୍: ଆଶା ଖୋଲନ୍ତୁ/);

  const existingRecognitionDefault = renderFieldCollectionNotificationMessage({
    channel: "sms",
    locale: "en",
    campaign: makeCampaign(),
    activationUrl: stagingUrl,
    existingAccountRecognized: true
  });
  assert.match(existingRecognitionDefault.body, /without signing again/i);
});

test("Residual FC09 & FC10 SQL migration, backend, App, CampaignsTab, ScansTab, and PublicCampaignPage contracts verify end-to-end", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261211160000_fc10_communications_and_supporter_activation.sql", import.meta.url),
    "utf8"
  );
  const backend = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const campaignsTab = readFileSync(new URL("../src/pages/app/CampaignsTab.tsx", import.meta.url), "utf8");
  const scansTab = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  const publicPage = readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8");

  // Residual FC09 collector SQL closure
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_is_eligible_paper_collector_role\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_organise_jurisdiction_covers_paper\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_coordinator_geography_covers_paper\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_resolve_verified_paper_collector\(/);
  assert.match(sql, /verified_authenticated_collector/);
  assert.match(sql, /reviewer_attested_collector_assignment/);
  assert.match(sql, /Conflicting collector identity claims|refer to different users|different CP1 account/);

  // FC10 SQL tables, outbox deduplication, activation grants & CP1 boundaries
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.voiceup_paper_supporter_activation_grants/);
  assert.match(sql, /requires_resigning boolean NOT NULL DEFAULT false CHECK \(requires_resigning = false\)/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.voiceup_field_collection_communication_outbox/);
  assert.match(sql, /UNIQUE \(workspace_id, campaign_id, supporter_id, channel, template_key\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_recognize_existing_supporter_account\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_enqueue_field_collection_communications\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_list_field_collection_communications\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_retry_field_collection_notification\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_record_field_collection_delivery_outcome\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_resolve_paper_supporter_activation\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.voiceup_claim_paper_supporter_activation\(/);
  assert.match(sql, /voiceup:cp1_ownership_boundary_preserved/);
  assert.match(sql, /v_comm_result := public\.voiceup_enqueue_field_collection_communications\(/);

  // Frontend/backend integration markers
  assert.match(backend, /export async function listFieldCollectionCommunications\(/);
  assert.match(backend, /export async function retryFieldCollectionNotification\(/);
  assert.match(backend, /export async function resolvePaperSupporterActivation\(/);
  assert.match(backend, /export async function claimPaperSupporterActivation\(/);
  assert.match(app, /listFieldCollectionCommunications\(workspaceId,\s*campaignId\)/);
  assert.match(app, /resolvePublicOrigin\(\{ runtimeOrigin: window\.location\.origin \}\)/);
  assert.match(campaignsTab, /resolveCampaignCommunicationPolicy\(campaignDraft\)/);
  assert.match(scansTab, /reviewerAttestedAssignmentBadge/);
  assert.match(scansTab, /retryFieldCollectionNotification/);
  assert.match(publicPage, /resolvePaperSupporterActivation/);
  assert.match(publicPage, /claimPaperSupporterActivation/);
  assert.match(publicPage, /No Re-Signing/);
});
