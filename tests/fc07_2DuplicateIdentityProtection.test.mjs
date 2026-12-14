import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseSignerFromText } from "../src/lib.ts";
import {
  approvePaperBatchWithRecovery,
  countScanApprovalResult,
  createScanApprovalCounts,
  evaluatePaperApprovalIdentity,
  planScanApprovals,
  runPaperScanApprovalBatch,
  sanitizePaperReviewPayload,
  sanitizePaperSupporterFields
} from "../src/scanApproval.ts";

const timestamp = "2026-12-11T10:30:00.000Z";
const accountA = "11111111-1111-4111-8111-111111111111";
const accountB = "22222222-2222-4222-8222-222222222222";

function makeSigner(overrides = {}) {
  return {
    id: "sig-1",
    campaignId: "campaign-1",
    name: "Asha Devi",
    email: "",
    phone: "+919876543210",
    whatsappNumber: "",
    telegramHandle: "",
    otpVerified: false,
    selectedAuthorityId: "",
    selectedAuthorityName: "",
    state: "Odisha",
    district: "Puri",
    block: "",
    panchayat: "",
    address: "",
    postalCode: "",
    comment: "",
    source: "online",
    status: "verified",
    signedAt: timestamp,
    ...overrides
  };
}

function makeScan(id, signerOverrides = {}, extra = {}) {
  return {
    id,
    campaignId: "campaign-1",
    fileName: `${id}.jpg`,
    extractedText: "",
    parsedSigner: {
      name: `Supporter ${id}`,
      email: "",
      phone: "+919811111111",
      whatsappNumber: "",
      telegramHandle: "",
      otpVerified: false,
      phoneOwnershipVerified: false,
      emailOwnershipVerified: false,
      selectedAuthorityId: "",
      selectedAuthorityName: "",
      state: "Odisha",
      district: "Puri",
      block: "",
      panchayat: "",
      address: "",
      postalCode: "",
      comment: "",
      ...signerOverrides
    },
    status: "Needs review",
    createdAt: timestamp,
    reviewVersion: 1,
    ...extra
  };
}

test("canonical mobile duplicate detection blocks equivalent formats in the same campaign only", () => {
  const existing = [makeSigner({ id: "sig-existing", campaignId: "campaign-1", phone: "+919876543210" })];
  for (const variant of ["9876543210", "09876543210", "919876543210", "+91 98765 43210"]) {
    const sameCampaign = evaluatePaperApprovalIdentity({
      campaignId: "campaign-1",
      candidate: { phone: variant },
      existingSigners: existing
    });
    assert.deepEqual(sameCampaign, {
      blocked: true,
      code: "exact_phone_duplicate_blocked",
      matchedSupporterId: "sig-existing"
    });

    const otherCampaign = evaluatePaperApprovalIdentity({
      campaignId: "campaign-2",
      candidate: { phone: variant },
      existingSigners: existing
    });
    assert.deepEqual(otherCampaign, { blocked: false });
  }
});

test("client-supplied accountId/verifiedAccountId/dependentAccountId never establish verified identity, while server-resolved CP1 evidence blocks duplicates", () => {
  const verifiedAccounts = [
    {
      accountId: accountA,
      status: "active",
      verifiedPhones: ["+919876543210"],
      verifiedEmails: ["asha@example.org"],
      participatingCampaigns: [{ campaignId: "campaign-1", supporterId: "sig-cp1" }]
    },
    {
      accountId: accountB,
      status: "active",
      verifiedPhones: ["+919822223333"],
      verifiedEmails: ["bob@example.org"],
      participatingCampaigns: []
    }
  ];

  // Server-resolved CP1 account identity (via trustedAccountId or verified phone/email) blocks same-campaign duplicate.
  const serverResolvedBlocked = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { trustedAccountId: accountA, phone: "+919899998888" },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(serverResolvedBlocked, {
    blocked: true,
    code: "verified_account_duplicate_blocked",
    matchedSupporterId: "sig-cp1"
  });

  // Untrusted client-supplied accountId/verifiedAccountId/dependentAccountId for a non-participating active account
  // must NOT establish verified identity or reject valid non-conflicting paper fields.
  for (const field of ["accountId", "verifiedAccountId", "dependentAccountId"]) {
    const untrustedHintOnly = evaluatePaperApprovalIdentity({
      campaignId: "campaign-1",
      candidate: { [field]: accountB, phone: "+919844445555", email: "paper@example.org" },
      existingSigners: [],
      verifiedAccounts
    });
    assert.deepEqual(untrustedHintOnly, { blocked: false });
  }

  // Untrusted hint that matches an already-participating account still acts as a duplicate review hint.
  const hintDuplicate = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { accountId: accountA.toUpperCase(), phone: "+919844445555" },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(hintDuplicate, {
    blocked: true,
    code: "verified_account_duplicate_blocked",
    matchedSupporterId: "sig-cp1"
  });

  // Same verified account in a different campaign remains independent.
  const otherCampaign = evaluatePaperApprovalIdentity({
    campaignId: "campaign-2",
    candidate: { trustedAccountId: accountA, phone: "+919876543210", email: "asha@example.org" },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(otherCampaign, { blocked: false });
});

test("multiple verified identifiers on the same account do not falsely conflict when one matches", () => {
  const verifiedAccounts = [
    {
      accountId: accountA,
      status: "active",
      verifiedPhones: ["+919811111111", "+919822222222"],
      verifiedEmails: ["primary@example.org", "secondary@example.org"],
      participatingCampaigns: []
    }
  ];

  // Account A has two verified phones and two verified emails; matching one of each on Account A must NOT conflict.
  const matchingPrimary = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: {
      trustedAccountId: accountA,
      phone: "+91 98111 11111",
      email: "secondary@example.org"
    },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(matchingPrimary, { blocked: false });

  // Matching one verified phone on Account A alongside an unverified paper email also must NOT falsely conflict.
  const matchingPhoneWithPaperEmail = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: {
      phone: "+919822222222",
      email: "unverified-paper@example.org"
    },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(matchingPhoneWithPaperEmail, { blocked: false });
});

test("verified email duplicate detection blocks verified campaign emails without blocking unverified OCR emails", () => {
  const existingVerified = [
    makeSigner({
      id: "sig-verified-email",
      phone: "+919800000001",
      email: "Verified@Example.org",
      emailOwnershipVerified: true
    })
  ];
  const existingUnverifiedOcr = [
    makeSigner({
      id: "sig-ocr-email",
      source: "scan",
      status: "pending",
      phone: "+919800000002",
      email: "ocr-only@example.org",
      emailOwnershipVerified: false
    })
  ];

  const verifiedCollision = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { phone: "+919800000099", email: "  verified@example.org " },
    existingSigners: existingVerified
  });
  assert.deepEqual(verifiedCollision, {
    blocked: true,
    code: "verified_email_duplicate_blocked",
    matchedSupporterId: "sig-verified-email"
  });

  // OCR-extracted / unverified email on a prior paper signer must not be treated as verified identity.
  const unverifiedEmailAllowed = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { phone: "+919800000099", email: "ocr-only@example.org" },
    existingSigners: existingUnverifiedOcr
  });
  assert.deepEqual(unverifiedEmailAllowed, { blocked: false });

  // Verified email on a CP1 account participating in the campaign is blocked even if signer JSON omitted email.
  const cp1EmailCollision = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { phone: "+919800000099", email: "asha@example.org" },
    existingSigners: [],
    verifiedAccounts: [
      {
        accountId: accountA,
        status: "active",
        verifiedEmails: ["asha@example.org"],
        participatingCampaigns: [{ campaignId: "campaign-1", supporterId: "sig-cp1-link" }]
      }
    ]
  });
  assert.deepEqual(cp1EmailCollision, {
    blocked: true,
    code: "verified_email_duplicate_blocked",
    matchedSupporterId: "sig-cp1-link"
  });
});

test("conflicting verified identities are blocked without merging accounts or transferring ownership", () => {
  const verifiedAccounts = [
    {
      accountId: accountA,
      status: "active",
      verifiedPhones: ["+919811111111"],
      verifiedEmails: ["alice@example.org"],
      participatingCampaigns: []
    },
    {
      accountId: accountB,
      status: "active",
      verifiedPhones: ["+919822222222"],
      verifiedEmails: ["bob@example.org"],
      participatingCampaigns: []
    }
  ];
  const snapshotBefore = JSON.stringify(verifiedAccounts);

  const phoneEmailConflict = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { phone: "+919811111111", email: "bob@example.org" },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(phoneEmailConflict, {
    blocked: true,
    code: "conflicting_identity_blocked"
  });

  const accountFieldConflict = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { accountId: accountA, verifiedAccountId: accountB, phone: "+919811111111" },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(accountFieldConflict, {
    blocked: true,
    code: "conflicting_identity_blocked"
  });

  const hintVsVerifiedOwnerConflict = evaluatePaperApprovalIdentity({
    campaignId: "campaign-1",
    candidate: { accountId: accountB, phone: "+919811111111" },
    existingSigners: [],
    verifiedAccounts
  });
  assert.deepEqual(hintVsVerifiedOwnerConflict, {
    blocked: true,
    code: "conflicting_identity_blocked"
  });

  assert.equal(JSON.stringify(verifiedAccounts), snapshotBefore);
});

test("OCR-extracted contact details and review payloads strip injected ownership/verification claims", () => {
  const ocrParsed = parseSignerFromText(
    "Name: Ravi Kumar\nPhone: +91 98765 43210\nEmail: ravi@example.org\nState: Odisha\nDistrict: Puri"
  );
  assert.equal(ocrParsed.otpVerified, false);
  assert.equal(ocrParsed.phoneOwnershipVerified, false);
  assert.equal(ocrParsed.emailOwnershipVerified, false);

  const tampered = sanitizePaperSupporterFields({
    ...ocrParsed,
    otpVerified: true,
    phoneOwnershipVerified: true,
    emailOwnershipVerified: true,
    accountId: accountA,
    verifiedAccountId: accountA,
    dependentAccountId: accountB,
    authUserId: "auth-1",
    verificationMethod: "phone_otp"
  });
  assert.equal(tampered.otpVerified, false);
  assert.equal(tampered.phoneOwnershipVerified, false);
  assert.equal(tampered.emailOwnershipVerified, false);
  assert.equal("accountId" in tampered, false);
  assert.equal("verifiedAccountId" in tampered, false);
  assert.equal("dependentAccountId" in tampered, false);
  assert.equal("authUserId" in tampered, false);
  assert.equal("verificationMethod" in tampered, false);

  const tamperedReview = sanitizePaperReviewPayload({
    ...makeScan("scan-injected"),
    accountId: accountA,
    verifiedAccountId: accountA,
    dependentAccountId: accountB,
    authUserId: "auth-1",
    otpVerified: true,
    phoneOwnershipVerified: true,
    emailOwnershipVerified: true,
    parsedSigner: {
      ...ocrParsed,
      otpVerified: true,
      phoneOwnershipVerified: true,
      emailOwnershipVerified: true,
      accountId: accountA,
      verifiedAccountId: accountA,
      dependentAccountId: accountB
    }
  });
  assert.equal("accountId" in tamperedReview, false);
  assert.equal("verifiedAccountId" in tamperedReview, false);
  assert.equal("dependentAccountId" in tamperedReview, false);
  assert.equal("authUserId" in tamperedReview, false);
  assert.equal("otpVerified" in tamperedReview, false);
  assert.equal(tamperedReview.parsedSigner.otpVerified, false);
  assert.equal(tamperedReview.parsedSigner.phoneOwnershipVerified, false);
  assert.equal(tamperedReview.parsedSigner.emailOwnershipVerified, false);
  assert.equal("accountId" in tamperedReview.parsedSigner, false);
});

test("single and batch approval flows protect against duplicate and conflicting identities equally", async () => {
  const counts = createScanApprovalCounts();
  for (const code of [
    "exact_phone_duplicate_blocked",
    "verified_account_duplicate_blocked",
    "verified_email_duplicate_blocked",
    "conflicting_identity_blocked",
    "same_source_row_blocked"
  ]) {
    countScanApprovalResult(counts, code);
  }
  assert.equal(counts.skippedDuplicate, 5);
  assert.equal(counts.approved, 0);
  assert.equal(counts.failed, 0);

  const uniqueScan = makeScan("scan-unique", { phone: "+91 98333 44444", email: "new@example.org" });
  const dupPhoneScan = makeScan("scan-dup-phone", { phone: "09833344444" });
  const dupEmailScan = makeScan("scan-dup-email", { phone: "+91 98444 55555", email: "verified@example.org" });
  const conflictScan = makeScan("scan-conflict", { phone: "+91 98555 66666", email: "conflict@example.org" });
  const existingVerified = [
    makeSigner({ id: "sig-existing-email", phone: "+919800000001", email: "verified@example.org", emailOwnershipVerified: true })
  ];

  const singleBlocked = planScanApprovals({
    campaignId: "campaign-1",
    requestedScanItemIds: [dupEmailScan.id],
    scanItems: [dupEmailScan],
    signers: existingVerified,
    createSigner: (scan) => makeSigner({ id: `signer-${scan.id}`, source: "scan", sourceScanItemId: scan.id, phone: scan.parsedSigner.phone })
  });
  assert.equal(singleBlocked.counts.skippedDuplicate, 1);
  assert.equal(singleBlocked.counts.approved, 0);

  const batchPlan = planScanApprovals({
    campaignId: "campaign-1",
    requestedScanItemIds: [uniqueScan.id, dupPhoneScan.id, dupEmailScan.id],
    scanItems: [uniqueScan, dupPhoneScan, dupEmailScan],
    signers: existingVerified,
    createSigner: (scan) => makeSigner({ id: `signer-${scan.id}`, source: "scan", sourceScanItemId: scan.id, phone: scan.parsedSigner.phone })
  });
  assert.equal(batchPlan.counts.approved, 1);
  assert.equal(batchPlan.counts.skippedDuplicate, 2);
  assert.deepEqual(batchPlan.approvedScanItemIds, ["scan-unique"]);

  const ledger = new Map();
  const rpc = async (row) => {
    if (ledger.has(row.id)) {
      return { code: "approval_already_completed", blocking: false, message: "already", reviewItemId: row.id, supporterId: ledger.get(row.id).id };
    }
    if (row.id === dupPhoneScan.id) return { code: "exact_phone_duplicate_blocked", blocking: true, message: "dup phone", reviewItemId: row.id };
    if (row.id === dupEmailScan.id) return { code: "verified_email_duplicate_blocked", blocking: true, message: "dup email", reviewItemId: row.id };
    if (row.id === conflictScan.id) return { code: "conflicting_identity_blocked", blocking: true, message: "conflict", reviewItemId: row.id };
    const saved = makeSigner({ id: `signer-${row.id}`, source: "scan", sourceScanItemId: row.id, phone: row.parsedSigner.phone });
    ledger.set(row.id, saved);
    return { code: "approval_completed", blocking: false, message: "ok", reviewItemId: row.id, supporterId: saved.id, supporter: saved };
  };

  const batchOutcome = await runPaperScanApprovalBatch(
    "campaign-1",
    [uniqueScan, dupPhoneScan, dupEmailScan, conflictScan],
    rpc
  );
  assert.equal(batchOutcome.counts.approved, 1);
  assert.equal(batchOutcome.counts.skippedDuplicate, 3);
  assert.equal(batchOutcome.committedSupporters.length, 1);

  const recovered = await approvePaperBatchWithRecovery(
    [uniqueScan, dupEmailScan],
    async (arg) => {
      if (Array.isArray(arg)) throw new Error("network lost");
      return (await runPaperScanApprovalBatch("campaign-1", [arg], rpc)).counts;
    }
  );
  assert.equal(recovered.skippedAlreadyApproved, 1);
  assert.equal(recovered.skippedDuplicate, 1);
  assert.equal(recovered.approved, 0);
});

test("App and ScansTab enforce sanitized paper fields, review payloads, and verified-only UI duplicate cues", () => {
  const appSource = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const approvalSource = appSource.slice(
    appSource.indexOf("async function approveScan"),
    appSource.indexOf("async function openPrivateScan")
  );
  assert.match(approvalSource, /sanitizePaperSupporterFields\(scan\.parsedSigner\)/);
  assert.match(approvalSource, /sanitizePaperReviewPayload\(reviewPayload\)/);

  const scansTabSource = readFileSync(new URL("../src/pages/app/ScansTab.tsx", import.meta.url), "utf8");
  assert.match(scansTabSource, /signer\.emailOwnershipVerified === true/);
});

test("FC07.2 SQL migration enforces surgical corrections 1-5 and preserves CP1 workflows", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261211120000_fc07_2_authoritative_duplicate_identity_protection.sql", import.meta.url),
    "utf8"
  );
  assert.match(sql, /^--\s*FC07\.2[\s\S]*BEGIN;[\s\S]*COMMIT;\s*$/);
  assert.doesNotMatch(sql, /\b(drop\s+table|drop\s+column|truncate|delete\s+from)\b/i);
  assert.doesNotMatch(sql, /\b(insert\s+into|update)\s+public\.voiceup_(accounts|account_identifiers|supporter_accounts|account_supporter_links|dependent_participations)\b/i);

  // Finding 2: sanitize p_supporter_fields & p_review_payload BEFORE initial review-item INSERT and on every persistence path.
  const rpcStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.approve_voiceup_scan_review_item");
  const triggerStart = sql.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate");
  const rpcBody = sql.slice(rpcStart, triggerStart);
  assert.ok(rpcBody.indexOf("v_sanitized_fields := public.voiceup_sanitize_paper_supporter_fields(p_supporter_fields);") > 0);
  assert.ok(rpcBody.indexOf("v_sanitized_review_payload := public.voiceup_sanitize_paper_review_payload(p_review_payload);") > 0);
  assert.ok(
    rpcBody.indexOf("v_sanitized_review_payload := public.voiceup_sanitize_paper_review_payload(p_review_payload);")
      < rpcBody.indexOf("insert into public.voiceup_scan_review_items")
  );
  assert.match(rpcBody, /'needs_review',\s*v_sanitized_fields,\s*coalesce\(p_consent, '\{\}'::jsonb\),\s*v_sanitized_review_payload/);
  assert.match(rpcBody, /review_payload = v_sanitized_review_payload/);
  assert.match(sql, /voiceup_sanitize_paper_review_payload[\s\S]*'parsedSigner'[\s\S]*voiceup_sanitize_paper_supporter_fields/);

  // Finding 1 & 3: trusted CP1 identity comes only from voiceup_account_identifiers; untrusted account hints never prove ownership;
  // multi-identifier accounts do not reject a matching verified identifier via "is distinct from".
  assert.doesNotMatch(rpcBody, /from public\.voiceup_accounts account\s+where account\.account_id = v_candidate_account_id/i);
  assert.doesNotMatch(rpcBody, /ident\.normalized_value\)\s+is distinct from v_normalized_phone/i);
  assert.doesNotMatch(rpcBody, /ident\.normalized_value\s+is distinct from v_normalized_email/i);
  assert.match(rpcBody, /v_trusted_account_id := coalesce\(v_phone_owner_account_id, v_email_owner_account_id\)/);

  // Finding 4: trigger covers ALL INSERT/UPDATE operations (including normalized_email, raw_fields, supporter_payload, review_items)
  // without interfering with CP1 activation or dependent-account tables.
  assert.match(sql, /CREATE TRIGGER voiceup_scan_campaign_phone_integrity\s+BEFORE INSERT OR UPDATE ON public\.voiceup_scan_supporters/i);
  assert.match(sql, /NEW\.normalized_email IS DISTINCT FROM OLD\.normalized_email/);
  assert.match(sql, /NEW\.raw_fields ->> 'accountId'/);
  assert.match(sql, /v_payload_email IS DISTINCT FROM coalesce\(v_raw_email, v_col_email\)/);
  assert.match(sql, /v_col_email IS DISTINCT FROM v_payload_email/);
  assert.match(sql, /voiceup:conflicting_identity/);
  assert.match(sql, /voiceup:campaign_account_duplicate/);
  assert.match(sql, /CREATE TRIGGER voiceup_scan_review_item_integrity\s+BEFORE INSERT OR UPDATE ON public\.voiceup_scan_review_items/i);
  assert.match(sql, /voiceup:review_approval_requires_supporter/);

  // Finding 5: result codes align with src/backend.ts ScanApprovalResultCode.
  const backendSource = readFileSync(new URL("../src/backend.ts", import.meta.url), "utf8");
  for (const code of [
    "unauthorized",
    "review_item_not_found",
    "validation_failed",
    "approval_already_completed",
    "already_approved",
    "same_source_row_blocked",
    "stale_review_version",
    "consent_missing",
    "conflicting_identity_blocked",
    "verified_account_duplicate_blocked",
    "exact_phone_duplicate_blocked",
    "verified_email_duplicate_blocked",
    "approval_completed"
  ]) {
    assert.ok(backendSource.includes(`"${code}"`), `backend.ts missing result code ${code}`);
  }
});

test("review item integrity trigger blocks forging historical_link_uncertain while preserving historical recovery", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261211120000_fc07_2_authoritative_duplicate_identity_protection.sql", import.meta.url),
    "utf8"
  );
  const reviewTriggerBody = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_review_item_integrity()")
  );

  // Cannot skip authoritative supporter validation by supplying historical_link_uncertain = true on INSERT or flipping false -> true on UPDATE.
  assert.doesNotMatch(reviewTriggerBody, /NEW\.status\s*=\s*'approved'\s*AND\s*NOT\s*coalesce\(NEW\.historical_link_uncertain,\s*false\)/i);
  assert.match(
    reviewTriggerBody,
    /IF TG_OP = 'INSERT' AND coalesce\(NEW\.historical_link_uncertain, false\) THEN[\s\S]*voiceup:historical_link_uncertain_immutable/
  );
  assert.match(
    reviewTriggerBody,
    /IF TG_OP = 'UPDATE'[\s\S]*coalesce\(NEW\.historical_link_uncertain, false\)[\s\S]*NOT coalesce\(OLD\.historical_link_uncertain, false\)[\s\S]*voiceup:historical_link_uncertain_immutable/
  );

  // Authorized recovery resolving true -> false requires an authoritative supporter row, while untouched pre-existing historical rows remain preserved.
  assert.match(
    reviewTriggerBody,
    /coalesce\(OLD\.historical_link_uncertain, false\)[\s\S]*AND NOT coalesce\(NEW\.historical_link_uncertain, false\)/
  );
  assert.match(reviewTriggerBody, /voiceup:review_approval_requires_supporter/);
});

test("verified email account resolution symmetrically checks campaign-scoped dependent participations", () => {
  const sql = readFileSync(
    new URL("../supabase/migrations/20261211120000_fc07_2_authoritative_duplicate_identity_protection.sql", import.meta.url),
    "utf8"
  );
  const rpcBody = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.approve_voiceup_scan_review_item"),
    sql.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate")
  );
  const supporterTriggerBody = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_campaign_phone_duplicate"),
    sql.indexOf("CREATE OR REPLACE FUNCTION public.voiceup_guard_scan_review_item_integrity")
  );

  // Both RPC and table trigger check voiceup_dependent_participations for v_email_owner_account_id just as for v_phone_owner_account_id.
  assert.match(
    rpcBody,
    /v_email_owner_account_id is not null[\s\S]*dp\.account_id = v_email_owner_account_id[\s\S]*dp\.canonical_supporter_id is not null/
  );
  assert.match(
    supporterTriggerBody,
    /dp\.account_id = v_phone_owner_account_id[\s\S]*voiceup:campaign_account_duplicate/
  );
  assert.match(
    supporterTriggerBody,
    /v_email_owner_account_id IS NOT NULL[\s\S]*dp\.account_id = v_email_owner_account_id[\s\S]*dp\.canonical_supporter_id IS DISTINCT FROM NEW\.supporter_id[\s\S]*voiceup:campaign_verified_email_duplicate/
  );
});
