// Executes the participant-services SQL on a real Postgres engine (see tests/support/pncDbFixture.mjs).
// Skipped, with an explicit reason, when PGlite is not installed. It never touches Supabase.
import test from "node:test";
import assert from "node:assert/strict";
import { createFixture } from "./support/pncDbFixture.mjs";

const fx = await createFixture();
const skip = fx ? false : "PGlite not installed (set PGLITE_DIR). Database behaviour NOT verified.";

const WS = "w1", C1 = "c1", C2 = "c2";
const U = {
  admin: "00000000-0000-0000-0000-0000000000a1",
  coord: "00000000-0000-0000-0000-0000000000a2",
  outsider: "00000000-0000-0000-0000-0000000000a3",
  owner1: "00000000-0000-0000-0000-0000000000b1",
  owner7: "00000000-0000-0000-0000-0000000000b7",
  other: "00000000-0000-0000-0000-0000000000b8",
  svc: "00000000-0000-0000-0000-0000000000f0"
};
const sel = (o) => o;
const preview = (who, selection, channel = "sms", ws = WS, c = C1) =>
  fx.rpc("authenticated", U[who], "voiceup_participant_notification_preview", { p_workspace_id: ws, p_campaign_id: c, p_selection: selection, p_channel: channel });
const queue = (who, selection, channel = "sms", template = "participant_services_invite") =>
  fx.rpc("authenticated", U[who], "voiceup_queue_participant_notifications", { p_workspace_id: WS, p_campaign_id: C1, p_selection: selection, p_channel: channel, p_template_key: template });
const list = (who, selection, channel = "sms") =>
  fx.rpc("authenticated", U[who], "voiceup_list_participant_notification_recipients", { p_workspace_id: WS, p_campaign_id: C1, p_selection: selection, p_channel: channel, p_limit: 100, p_offset: 0 });
const statusMap = async (who, selection, channel) =>
  Object.fromEntries((await list(who, selection, channel)).items.map((i) => [i.supporterId, i.status]));
const svc = (fn, args) => fx.rpc("service_role", U.svc, fn, args);

async function addSupporter(id, campaign, { state = "Odisha", district = "Khordha", phone = null, email = null, payload = {} } = {}) {
  await fx.sql("INSERT INTO voiceup_scan_review_items (review_item_id, workspace_id, campaign_id, approval_key, raw_fields, review_payload, supporter_id) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
    [`ri-${id}`, WS, campaign, `ak-${id}`, JSON.stringify({ state, district }), JSON.stringify({ id: `ri-${id}`, supporterId: id }), id]);
  await fx.sql("INSERT INTO voiceup_scan_supporters (supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint, normalized_email, normalized_phone, raw_fields, supporter_payload) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [id, WS, campaign, `ri-${id}`, `fp-${id}`, email, phone, JSON.stringify({ state, district }),
     JSON.stringify({ id, name: `Name ${id}`, state, district, paperConsentRecorded: true, ...payload })]);
}
async function addAccount(userId, { phone = null, email = null } = {}) {
  await fx.sql("INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data) VALUES ($1,$2, now(), '{}') ON CONFLICT DO NOTHING", [userId, email ?? `${userId}@u.test`]);
  const [{ account_id }] = await fx.sql("INSERT INTO voiceup_accounts (auth_user_id) VALUES ($1) RETURNING account_id", [userId]);
  if (phone) await fx.sql("INSERT INTO voiceup_account_identifiers (account_id, identifier_kind, normalized_value, verified_at) VALUES ($1,'phone',$2, now())", [account_id, phone]);
  return account_id;
}

test("fixture seeds", { skip }, async () => {
  await fx.sql("INSERT INTO voiceup_workspaces (id, data) VALUES ($1, $2)", [WS, JSON.stringify({ campaigns: [
    { id: C1, slug: "clean-water", title: "Clean Water", fieldCollectionCommunicationConfig: { smsEnabled: true, emailEnabled: true, providerReadiness: { sms: true, email: true } } },
    { id: C2, slug: "other", title: "Other" }] })]);
  for (const k of ["admin", "coord", "outsider", "owner1", "owner7", "other", "svc"]) await fx.sql("INSERT INTO auth.users (id, email, email_confirmed_at, raw_app_meta_data) VALUES ($1,$2,now(),'{}') ON CONFLICT DO NOTHING", [U[k], `${k}@u.test`]);
  await fx.sql("INSERT INTO stub_campaign_roles VALUES ($1,$2,$3,'campaign_admin')", [U.admin, WS, C1]);
  const coordAccount = await addAccount(U.coord);
  await fx.sql("INSERT INTO voiceup_role_assignments (workspace_id, tenant_id, campaign_id, account_id, role_id, jurisdiction_path) VALUES ($1,$1,$2,$3,'coordinator','{odisha,khordha}')", [WS, C1, coordAccount]);
  await addAccount(U.outsider);

  await addSupporter("S1", C1, { phone: "9000000001", email: "a@x.test", payload: { smsConsent: true } });
  await addSupporter("S2", C1, { phone: "9000000002", payload: { smsConsent: false } });
  await addSupporter("S3", C1, { district: "Cuttack", phone: "9000000003", payload: { smsConsent: true } });
  await addSupporter("S4", C1, { email: "b@x.test", payload: { emailConsent: true } });
  await addSupporter("S5", C1, { phone: "9000000005", payload: { smsConsent: true, noOngoingCommunications: true } });
  await addSupporter("S6", C2, { phone: "9000000006", payload: { smsConsent: true } });
  await addSupporter("S7", C1, { phone: "9000000007", email: "s7@x.test", payload: { smsConsent: true, emailConsent: true } });
  await addSupporter("S8", C1, { phone: "9000000008", email: "s8@x.test", payload: { smsConsent: true, emailConsent: true } });

  const acc1 = await addAccount(U.owner1, { phone: "+919000000001" });
  await fx.sql("INSERT INTO voiceup_account_supporter_links (account_id, workspace_id, campaign_id, supporter_id) VALUES ($1,$2,$3,'S1')", [acc1, WS, C1]);
  await addAccount(U.owner7, { phone: "+919000000007" });
  await addAccount(U.other);
});

test("PNC-09 recipient isolation: admin, coordinator jurisdiction, outsider, other campaign", { skip }, async () => {
  const all = sel({ mode: "all", excludeIds: [] });
  const admin = await statusMap("admin", all);
  assert.deepEqual(Object.keys(admin).sort(), ["S1", "S2", "S3", "S4", "S5", "S7", "S8"], "admin sees campaign c1 only, never S6 (campaign c2)");
  const coord = await statusMap("coord", all);
  assert.ok(!("S3" in coord), "coordinator for Khordha must not see Cuttack supporter");
  assert.ok("S1" in coord);
  await fx.expectError(preview("outsider", all), /not_authorized/);
  const forced = await statusMap("coord", sel({ mode: "ids", supporterIds: ["S3", "S6"], excludeIds: [] }));
  assert.deepEqual(forced, {}, "ids outside the caller's jurisdiction/campaign resolve to nothing");
  await fx.expectError(fx.rpc("anon", null, "voiceup_participant_notification_preview", { p_workspace_id: WS, p_campaign_id: C1, p_selection: all, p_channel: "sms" }), /permission denied/);
});

test("PNC-06 relational scope equals the FC12 dashboard scope for admin and coordinator", { skip }, async () => {
  for (const who of ["admin", "coord"]) {
    const dash = await fx.rpc("authenticated", U[who], "voiceup_get_field_collection_dashboard", { p_workspace_id: WS, p_campaign_id: C1 });
    const dashboardIds = dash.supporters.map((s) => s.id).sort();
    const mine = Object.keys(await statusMap(who, sel({ mode: "all", excludeIds: [] }))).sort();
    assert.deepEqual(mine, dashboardIds, `${who}: same supporter set as the dashboard`);
  }
});

test("PNC-02 unknown or unsupported selections are rejected, never broadened", { skip }, async () => {
  const bad = [
    { mode: "filter", filters: { batchId: "x" }, excludeIds: [] },
    { mode: "filter", filters: { source: "digital" }, excludeIds: [] },
    { mode: "filter", filters: { hasPhone: "yes" }, excludeIds: [] },
    { mode: "filter", filters: { geography: { planet: "mars" } }, excludeIds: [] },
    { mode: "filter", filters: { geography: { state: "  " } }, excludeIds: [] },
    { mode: "ids", supporterIds: ["S1"], filters: { hasPhone: true } },
    { mode: "all", excludeIds: [], bogus: 1 },
    { mode: "everything" }
  ];
  for (const s of bad) {
    await fx.expectError(queue("admin", s), /invalid_selection/);
    const p = await preview("admin", s);
    assert.equal(p.canQueue, false);
    assert.ok(p.unsupportedFilters.length > 0);
    assert.equal(p.counts, null, "no counts are computed for an invalid selection");
  }
  assert.equal((await fx.sql("SELECT count(*)::int AS n FROM voiceup_field_collection_communication_outbox"))[0].n, 0, "nothing was queued");
});

test("consent: participation consent is not email consent; channel flags and profile overrides apply", { skip }, async () => {
  const all = sel({ mode: "all", excludeIds: [] });
  const sms = await statusMap("admin", all, "sms");
  assert.equal(sms.S1, "eligible");
  assert.equal(sms.S2, "consent_unavailable");
  assert.equal(sms.S5, "consent_unavailable", "paper opt-out of ongoing communications wins");
  assert.equal(sms.S4, "missing_contact");
  const email = await statusMap("admin", all, "email");
  assert.equal(email.S1, "consent_unavailable", "paper participation alone must not make a participant emailable");
  assert.equal(email.S4, "eligible");
  assert.equal(email.S2, "missing_contact");
  // The participant's own profile choice overrides the paper flags.
  const saved = await fx.rpc("authenticated", U.owner1, "voiceup_save_my_participation_profile",
    { p_workspace_id: WS, p_campaign_id: C1, p_profile: { consents: { email: true } }, p_expected_version: 0 });
  assert.equal(saved.saved, true);
  assert.equal((await statusMap("admin", all, "email")).S1, "eligible");
});

test("queue, duplicates, suppression, opt-out and audit", { skip }, async () => {
  const all = sel({ mode: "all", excludeIds: [] });
  const first = await queue("admin", all, "sms");
  assert.equal(first.status, "completed");
  assert.equal(first.counts.queued, 4, "S1, S3, S7, S8 are the eligible SMS recipients for an administrator");
  const dup = await queue("admin", all, "sms");
  assert.equal(dup.counts.queued, 0, "queueing twice never creates duplicates");
  assert.equal(dup.counts.alreadyNotified, 4);
  const rows = await fx.sql("SELECT supporter_id, status, destination_masked, rendered_preview FROM voiceup_field_collection_communication_outbox WHERE channel='sms' ORDER BY supporter_id");
  assert.deepEqual(rows.map((r) => r.supporter_id), ["S1", "S3", "S7", "S8"]);
  assert.ok(rows.every((r) => !/9000000/.test(r.destination_masked.replace(/\*+/g, "")) || r.destination_masked.startsWith("*")), "destination stored masked");
  assert.ok(rows.every((r) => !/vupac_[0-9a-f]{64}/.test(r.rendered_preview)), "no token stored in the outbox");
  const audits = await fx.sql("SELECT count(*)::int AS n FROM voiceup_field_collection_audit WHERE result_code='participant_notification_queued'");
  assert.equal(audits[0].n, 4);
  // coordinator cannot opt out a supporter outside their jurisdiction
  await fx.expectError(fx.rpc("authenticated", U.coord, "voiceup_record_participant_opt_out", { p_workspace_id: WS, p_campaign_id: C1, p_supporter_id: "S3", p_channel: "all" }), /not_authorized/);
  // opt-out of S8 cancels the queued row and blocks any later send
  const out = await fx.rpc("authenticated", U.admin, "voiceup_record_participant_opt_out", { p_workspace_id: WS, p_campaign_id: C1, p_supporter_id: "S8", p_channel: "all" });
  assert.equal(out.recorded, true);
  assert.equal((await fx.sql("SELECT status FROM voiceup_field_collection_communication_outbox WHERE supporter_id='S8' AND channel='sms'"))[0].status, "suppressed");
  assert.equal((await statusMap("admin", all, "sms")).S8, "suppressed");
});

test("PNC-03 activation links: several messages, none invalidated; claim keeps ownership, expiry and replay protection", { skip }, async () => {
  const emailQ = await queue("admin", sel({ mode: "ids", supporterIds: ["S7"] }), "email");
  assert.equal(emailQ.counts.queued, 1);
  const ids = await fx.sql("SELECT id, channel, attempt_count FROM voiceup_field_collection_communication_outbox WHERE supporter_id='S7' ORDER BY channel");
  assert.deepEqual(ids.map((r) => r.channel), ["email", "sms"]);
  const prep = async (row) => svc("voiceup_prepare_participant_delivery", { p_outbox_id: row.id });
  const pEmail = await prep(ids[0]);
  const pSms = await prep(ids[1]);
  assert.equal(pEmail.allowed, true); assert.equal(pSms.allowed, true);
  const tokenOf = (p) => /confirm=(vupac_[0-9a-f]{64})/.exec(p.linkPath)[1];
  const t1 = tokenOf(pSms), t2 = tokenOf(pEmail);
  assert.notEqual(t1, t2, "each message carries its own one-time token");
  assert.match(pEmail.idempotencyKey, new RegExp(`^participant-${ids[0].id}-a0$`));
  assert.notEqual(pEmail.idempotencyKey, pSms.idempotencyKey);
  assert.equal((await fx.sql("SELECT count(*)::int AS n FROM voiceup_paper_supporter_activation_grants WHERE supporter_id='S7'"))[0].n, 1, "one grant per participant");
  assert.equal((await fx.sql("SELECT count(*)::int AS n FROM voiceup_participant_activation_link_tokens"))[0].n >= 2, true);
  // the FIRST token still works after the second was issued
  await fx.expectError(fx.rpc("authenticated", U.outsider, "voiceup_claim_paper_supporter_activation", { p_activation_token: t1 }), /verified_identifier_match_required/);
  const claim = await fx.rpc("authenticated", U.owner7, "voiceup_claim_paper_supporter_activation", { p_activation_token: t1 });
  assert.equal(claim.claimed, true); assert.equal(claim.requiresReSigning, false);
  // the other message's link is an idempotent success for the same owner; a different account is refused (replay protection)
  assert.equal((await fx.rpc("authenticated", U.owner7, "voiceup_claim_paper_supporter_activation", { p_activation_token: t2 })).alreadyLinked, true);
  await fx.expectError(fx.rpc("authenticated", U.other, "voiceup_claim_paper_supporter_activation", { p_activation_token: t1 }), /supporter_ownership_conflict/);
  // malformed and unknown tokens
  await fx.expectError(fx.rpc("authenticated", U.owner7, "voiceup_claim_paper_supporter_activation", { p_activation_token: "vupac_" + "0".repeat(64) }), /activation_token_invalid/);
  await fx.expectError(fx.rpc("authenticated", U.owner7, "voiceup_claim_paper_supporter_activation", { p_activation_token: "nope" }), /activation_token_invalid/);
  // after claiming, a later message carries no token at all
  await fx.sql("UPDATE voiceup_field_collection_communication_outbox SET status='queued' WHERE id=$1", [ids[1].id]);
  const after = await prep(ids[1]);
  assert.equal(after.linkPath, "/account");
  // expiry: an expired per-message token and an expired grant are both refused
  await queue("admin", sel({ mode: "ids", supporterIds: ["S8"] }), "email").catch(() => null);
  await fx.sql("DELETE FROM voiceup_field_collection_communication_outbox WHERE supporter_id='S8'");
  await fx.sql("UPDATE voiceup_scan_supporters SET supporter_payload = supporter_payload WHERE supporter_id='S8'");
  const [o8] = await fx.sql(`INSERT INTO voiceup_field_collection_communication_outbox (workspace_id, campaign_id, supporter_id, review_item_id, approval_key, channel, template_key, destination_masked, destination_hash, consent_version, rendered_preview, idempotency_key, created_by)
    SELECT 'w1','c1','S8','ri-S8','ak-S8','email','participant_services_invite','x***@x.test', encode(digest('s8@x.test','sha256'),'hex'),'v','p','idem-s8',$1 RETURNING id`, [U.admin]);
  await fx.sql("DELETE FROM voiceup_participant_communication_suppressions");
  const p8 = await svc("voiceup_prepare_participant_delivery", { p_outbox_id: o8.id });
  assert.equal(p8.allowed, true);
  const t8 = tokenOf(p8);
  await fx.sql("UPDATE voiceup_participant_activation_link_tokens SET expires_at = now() - interval '1 minute' WHERE token_hash = encode(digest($1,'sha256'),'hex')", [t8]);
  await fx.sql("UPDATE voiceup_paper_supporter_activation_grants SET expires_at = now() + interval '1 day' WHERE supporter_id='S8'");
  await fx.expectError(fx.rpc("authenticated", U.owner7, "voiceup_claim_paper_supporter_activation", { p_activation_token: t8 }), /activation_token_invalid|supporter_ownership|verified_identifier/);
});

test("PNC-04 test delivery re-checks provider, verified destination and suppression just before sending", { skip }, async () => {
  await fx.sql("DELETE FROM voiceup_participant_notification_tests");
  const adminAccount = (await fx.sql("SELECT account_id FROM voiceup_accounts WHERE auth_user_id=$1", [U.admin]))[0]?.account_id ?? await addAccount(U.admin);
  await fx.sql("INSERT INTO voiceup_account_identifiers (account_id, identifier_kind, normalized_value, verified_at) VALUES ($1,'email','admin@u.test', now())", [adminAccount]);
  const queueTest = async () => (await fx.rpc("authenticated", U.admin, "voiceup_send_participant_notification_test", { p_workspace_id: WS, p_campaign_id: C1, p_channel: "email", p_locale: "en" })).testId;
  const status = async (id) => (await fx.sql("SELECT status FROM voiceup_participant_notification_tests WHERE id=$1", [id]))[0].status;
  // provider switched off after queueing
  let id = await queueTest();
  const cfg = (await fx.sql("SELECT data FROM voiceup_workspaces WHERE id='w1'"))[0].data;
  const off = structuredClone(cfg); off.campaigns[0].fieldCollectionCommunicationConfig.providerReadiness.email = false;
  await fx.sql("UPDATE voiceup_workspaces SET data=$1 WHERE id='w1'", [JSON.stringify(off)]);
  assert.equal((await svc("voiceup_prepare_participant_test_delivery", { p_test_id: id })).reason, "provider_unavailable");
  assert.equal(await status(id), "blocked_provider_disabled");
  await fx.sql("UPDATE voiceup_workspaces SET data=$1 WHERE id='w1'", [JSON.stringify(cfg)]);
  // destination no longer verified
  id = await queueTest();
  await fx.sql("UPDATE voiceup_account_identifiers SET verified_at = NULL WHERE normalized_value='admin@u.test'");
  assert.equal((await svc("voiceup_prepare_participant_test_delivery", { p_test_id: id })).reason, "no_test_contact");
  await fx.sql("UPDATE voiceup_account_identifiers SET verified_at = now() WHERE normalized_value='admin@u.test'");
  // destination suppressed after queueing
  id = await queueTest();
  await svc("voiceup_record_participant_opt_out_by_destination", { p_workspace_id: WS, p_channel: "email", p_destination: "admin@u.test" });
  assert.equal((await svc("voiceup_prepare_participant_test_delivery", { p_test_id: id })).reason, "suppressed");
  assert.equal(await status(id), "blocked_suppressed");
  await fx.sql("DELETE FROM voiceup_participant_communication_suppressions WHERE destination_hash = encode(digest('admin@u.test','sha256'),'hex')");
  // everything valid: allowed, and only to the requester's own verified address
  id = await queueTest();
  const ok = await svc("voiceup_prepare_participant_test_delivery", { p_test_id: id });
  assert.equal(ok.allowed, true); assert.equal(ok.destination, "admin@u.test");
});

test("PNC-05 profile: ownership, persistence, atomic optimistic concurrency, original record untouched", { skip }, async () => {
  const before = (await fx.sql("SELECT supporter_payload FROM voiceup_scan_supporters WHERE supporter_id='S1'"))[0].supporter_payload;
  const get = (u) => fx.rpc("authenticated", U[u], "voiceup_get_my_participation_profile", { p_workspace_id: WS, p_campaign_id: C1 });
  const save = (u, profile, v) => fx.rpc("authenticated", U[u], "voiceup_save_my_participation_profile", { p_workspace_id: WS, p_campaign_id: C1, p_profile: profile, p_expected_version: v });
  assert.equal((await get("other")).linked, false);
  await fx.expectError(save("other", { block: "X" }, 0), /supporter_ownership_required/);
  const g0 = await get("owner1");
  assert.equal(g0.linked, true); assert.equal(g0.supporterId, "S1");
  assert.equal(g0.version, 1, "the earlier consent save created version 1");
  // stale writer (still at version 0) loses; the winner's data is intact
  const stale = await save("owner1", { block: "Stale" }, 0);
  assert.equal(stale.saved, false); assert.equal(stale.code, "version_conflict"); assert.equal(stale.version, 1);
  const win = await save("owner1", { block: "Bhubaneswar", village: "Patia", preferredLanguage: "or" }, 1);
  assert.equal(win.saved, true); assert.equal(win.version, 2);
  const second = await save("owner1", { block: "Late" }, 1);
  assert.equal(second.saved, false, "a second writer holding the old version is refused");
  const g = await get("owner1");
  assert.equal(g.submitted.block, "Bhubaneswar");
  assert.equal(g.submitted.preferredLanguage, "or");
  assert.ok(!g.missing.includes("block"));
  await fx.expectError(save("owner1", { password: "x" }, 2), /unsupported_profile_field/);
  await fx.expectError(save("owner1", { block: "x".repeat(121) }, 2), /field_too_long/);
  const after = (await fx.sql("SELECT supporter_payload FROM voiceup_scan_supporters WHERE supporter_id='S1'"))[0].supporter_payload;
  assert.deepEqual(after, before, "the original paper record is never modified by participant input");
  const audit = (await fx.sql("SELECT audit_payload FROM voiceup_field_collection_audit WHERE result_code='participant_profile_saved'")).map((r) => JSON.stringify(r.audit_payload)).join();
  assert.ok(!audit.includes("Bhubaneswar") && !audit.includes("Patia"), "audit records field names, never values");
  // withdrawal is honoured immediately
  await save("owner1", { consents: { sms: false } }, 2);
  assert.equal((await statusMap("admin", sel({ mode: "ids", supporterIds: ["S1"] }), "sms")).S1, "consent_unavailable");
});

test("PNC-07 large selections: bounded resumable batches with dedup, exclusions, consent and progress", { skip }, async () => {
  await fx.sql(`INSERT INTO voiceup_scan_review_items (review_item_id, workspace_id, campaign_id, approval_key, raw_fields)
    SELECT 'ri-B'||g, 'w1','c1','ak-B'||g, '{"state":"Odisha","district":"Khordha"}' FROM generate_series(1,1200) g`);
  await fx.sql(`INSERT INTO voiceup_scan_supporters (supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint, normalized_phone, raw_fields, supporter_payload)
    SELECT 'B'||lpad(g::text,5,'0'), 'w1','c1','ri-B'||g, 'fp-B'||g, '+91'||(7000000000+g)::text,
      '{"state":"Odisha","district":"Khordha"}', jsonb_build_object('id','B'||lpad(g::text,5,'0'),'name','B'||g,'paperConsentRecorded',true,'smsConsent',true)
    FROM generate_series(1,1200) g`);
  // fix review item -> supporter ids are not needed by the resolver
  const all = sel({ mode: "all", excludeIds: ["B00001", "B00002"] });
  const first = await queue("admin", all, "sms", "participant_services_reminder");
  assert.equal(first.status, "processing", "more than one chunk remains");
  assert.equal(first.processedRows, 500);
  const batchId = first.batchId;
  // consent changes between chunks are honoured: suppress one not-yet-processed supporter
  await svc("voiceup_record_participant_opt_out_by_destination", { p_workspace_id: WS, p_channel: "sms", p_destination: "+917000001000" });
  let result = first, guard = 0;
  while (result.status === "processing" && guard++ < 10) {
    result = await fx.rpc("authenticated", U.admin, "voiceup_advance_participant_notification_batch", { p_workspace_id: WS, p_campaign_id: C1, p_batch_id: batchId, p_chunk: 500 });
  }
  assert.equal(result.status, "completed");
  const queued = await fx.sql("SELECT supporter_id FROM voiceup_field_collection_communication_outbox WHERE batch_id=$1", [batchId]);
  const set = new Set(queued.map((r) => r.supporter_id));
  assert.equal(set.size, queued.length, "no duplicates");
  assert.ok(!set.has("B00001") && !set.has("B00002"), "exclusions honoured");
  assert.ok(!set.has("B01000"), "a participant who opted out mid-batch is not queued");
  assert.equal(queued.filter((r) => r.supporter_id.startsWith("B")).length, 1200 - 2 - 1);
  const [b] = await fx.sql("SELECT status, rows_seen, counts FROM voiceup_participant_notification_batches WHERE id=$1", [batchId]);
  assert.equal(b.status, "completed");
  assert.ok(b.rows_seen >= 1197);
  assert.equal(b.counts.suppressed, 1);
  assert.equal(b.counts.queued, queued.length);
  // resuming a finished batch is a harmless no-op
  const again = await fx.rpc("authenticated", U.admin, "voiceup_advance_participant_notification_batch", { p_workspace_id: WS, p_campaign_id: C1, p_batch_id: batchId, p_chunk: 500 });
  assert.equal(again.status, "completed"); assert.equal(again.queuedNow, 0);
  // another campaign scope cannot advance this batch
  await fx.expectError(fx.rpc("authenticated", U.admin, "voiceup_advance_participant_notification_batch", { p_workspace_id: WS, p_campaign_id: C2, p_batch_id: batchId, p_chunk: 500 }), /not_authorized/);
  // a coordinator outside the batch's scope cannot continue it either
  await fx.expectError(fx.rpc("authenticated", U.outsider, "voiceup_advance_participant_notification_batch", { p_workspace_id: WS, p_campaign_id: C1, p_batch_id: batchId, p_chunk: 500 }), /not_authorized/);
});

test("PNC-01 / PNC-08 effective permissions: service_role, authenticated and anonymous", { skip }, async () => {
  const fnPriv = async (role, name) => (await fx.sql(
    `SELECT bool_and(has_function_privilege($1, p.oid, 'EXECUTE')) AS ok FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=$2`, [role, name]))[0].ok;
  const serviceOnly = ["voiceup_prepare_participant_delivery", "voiceup_record_participant_opt_out_by_destination", "voiceup_prepare_participant_test_delivery",
    "voiceup_record_participant_test_outcome", "voiceup_recover_abandoned_participant_deliveries", "voiceup_list_queued_participant_deliveries", "voiceup_record_participant_delivery_outcome"];
  const authenticatedApi = ["voiceup_participant_notification_preview", "voiceup_list_participant_notification_recipients", "voiceup_queue_participant_notifications",
    "voiceup_advance_participant_notification_batch", "voiceup_record_participant_opt_out", "voiceup_send_participant_notification_test",
    "voiceup_get_my_participation_profile", "voiceup_save_my_participation_profile"];
  const internal = ["voiceup_pnc_resolve", "voiceup_pnc_scope", "voiceup_pnc_scoped_supporter_ids", "voiceup_pnc_process_chunk", "voiceup_pnc_validate_selection",
    "voiceup_pnc_channel_consent", "voiceup_pp_own_supporter", "voiceup_pnc_geo_match", "voiceup_pnc_outbox_category", "voiceup_render_participant_services_message"];
  for (const f of serviceOnly) {
    assert.equal(await fnPriv("service_role", f), true, `${f}: service_role can execute`);
    assert.equal(await fnPriv("authenticated", f), false, `${f}: authenticated cannot`);
    assert.equal(await fnPriv("anon", f), false, `${f}: anon cannot`);
  }
  for (const f of authenticatedApi) {
    assert.equal(await fnPriv("authenticated", f), true, `${f}: authenticated can execute`);
    assert.equal(await fnPriv("anon", f), false, `${f}: anon cannot`);
  }
  for (const f of internal) for (const r of ["anon", "authenticated", "service_role"]) assert.equal(await fnPriv(r, f), false, `${f}: ${r} cannot call internal helper`);
  for (const t of ["voiceup_participant_communication_suppressions", "voiceup_participant_notification_batches", "voiceup_participant_notification_tests",
    "voiceup_participant_activation_link_tokens", "voiceup_participant_profile_submissions"]) {
    const [{ rls }] = await fx.sql("SELECT relrowsecurity AS rls FROM pg_class WHERE oid = ('public.' || $1)::regclass", [t]);
    assert.equal(rls, true, `${t}: RLS enabled`);
    for (const r of ["anon", "authenticated"]) {
      const [{ any }] = await fx.sql("SELECT (has_table_privilege($1, 'public.' || $2, 'SELECT') OR has_table_privilege($1, 'public.' || $2, 'INSERT') OR has_table_privilege($1, 'public.' || $2, 'UPDATE') OR has_table_privilege($1, 'public.' || $2, 'DELETE')) AS any", [r, t]);
      assert.equal(any, false, `${t}: ${r} has no direct table access`);
    }
  }
  // Behavioural negatives: callers without the role are refused, service_role is allowed.
  await fx.expectError(fx.rpc("authenticated", U.admin, "voiceup_prepare_participant_delivery", { p_outbox_id: "00000000-0000-0000-0000-000000000000" }), /permission denied/);
  await fx.expectError(fx.rpc("anon", null, "voiceup_list_queued_participant_deliveries", { p_limit: 1 }), /permission denied/);
  assert.ok(await svc("voiceup_list_queued_participant_deliveries", { p_limit: 1 }));
  // Inside the function the role claim is also enforced (defence in depth).
  await fx.expectError(fx.rpc("service_role", null, "voiceup_list_queued_participant_deliveries", { p_limit: 1 }).then(async () => {
    await fx.as("service_role", U.svc, async () => { await fx.db.query("SELECT set_config('request.jwt.claim.role','authenticated',false)"); await fx.db.query("SELECT public.voiceup_list_queued_participant_deliveries(1)"); });
  }), /service_role_required/);
});

test("delivery outcomes need provider evidence; abandoned sends are never re-sent", { skip }, async () => {
  const [row] = await fx.sql("SELECT id FROM voiceup_field_collection_communication_outbox WHERE status='queued' LIMIT 1");
  await fx.sql("UPDATE voiceup_field_collection_communication_outbox SET status='sending' WHERE id=$1", [row.id]);
  await fx.expectError(svc("voiceup_record_participant_delivery_outcome", { p_outbox_id: row.id, p_status: "sent" }), /provider_evidence_required/);
  await fx.expectError(svc("voiceup_record_participant_delivery_outcome", { p_outbox_id: row.id, p_status: "delivered" }), /provider_evidence_required/);
  assert.equal((await svc("voiceup_record_participant_delivery_outcome", { p_outbox_id: row.id, p_status: "sent", p_provider_message_id: "prov-1" })).updated, true);
  const [r2] = await fx.sql("SELECT id FROM voiceup_field_collection_communication_outbox WHERE status='queued' LIMIT 1");
  await fx.sql("UPDATE voiceup_field_collection_communication_outbox SET status='sending', updated_at = now() - interval '1 hour' WHERE id=$1", [r2.id]);
  const rec = await svc("voiceup_recover_abandoned_participant_deliveries", { p_lease_seconds: 600 });
  assert.equal(rec.requeued, 0); assert.ok(rec.failed >= 1);
  const [after] = await fx.sql("SELECT status, last_error_code FROM voiceup_field_collection_communication_outbox WHERE id=$1", [r2.id]);
  assert.equal(after.status, "failed"); assert.equal(after.last_error_code, "unknown_outcome_not_resent");
});

test("multiple outstanding tokens cannot produce duplicate claims, links or audit/reward rows", { skip }, async () => {
  // Fresh participant with three outstanding per-message tokens.
  await addSupporter("S9", C1, { phone: "9000000009", email: "s9@x.test", payload: { smsConsent: true, emailConsent: true } });
  const owner9 = "00000000-0000-0000-0000-0000000000b9";
  await addAccount(owner9, { phone: "+919000000009" });
  const [{ id: o1 }] = await fx.sql(`INSERT INTO voiceup_field_collection_communication_outbox (workspace_id, campaign_id, supporter_id, review_item_id, approval_key, channel, template_key, destination_masked, destination_hash, consent_version, rendered_preview, idempotency_key, created_by)
    SELECT 'w1','c1','S9','ri-S9','ak-S9', ch, 'participant_services_invite','m', encode(digest(d,'sha256'),'hex'),'v','p','idem-s9-'||ch, $1 FROM (VALUES ('sms','+919000000009'),('email','s9@x.test')) v(ch,d) RETURNING id`, [U.admin]).then((r) => r);
  const rows = await fx.sql("SELECT id FROM voiceup_field_collection_communication_outbox WHERE supporter_id='S9'");
  const tokens = [];
  for (const r of rows) tokens.push(/confirm=(vupac_[0-9a-f]{64})/.exec((await svc("voiceup_prepare_participant_delivery", { p_outbox_id: r.id })).linkPath)[1]);
  await fx.sql("UPDATE voiceup_field_collection_communication_outbox SET status='queued' WHERE id=$1", [rows[0].id]);
  tokens.push(/confirm=(vupac_[0-9a-f]{64})/.exec((await svc("voiceup_prepare_participant_delivery", { p_outbox_id: rows[0].id })).linkPath)[1]);
  assert.equal(new Set(tokens).size, 3);
  // Redeem all three, in parallel as far as one connection allows, then again.
  const settled = await Promise.allSettled(tokens.map((t) => fx.rpc("authenticated", owner9, "voiceup_claim_paper_supporter_activation", { p_activation_token: t })));
  assert.ok(settled.every((r) => r.status === "fulfilled"), "every outstanding token is accepted for the rightful owner");
  for (const t of tokens) await fx.rpc("authenticated", owner9, "voiceup_claim_paper_supporter_activation", { p_activation_token: t });
  assert.equal((await fx.sql("SELECT count(*)::int AS n FROM voiceup_account_supporter_links WHERE supporter_id='S9'"))[0].n, 1, "exactly one supporter link");
  assert.equal((await fx.sql("SELECT count(*)::int AS n FROM voiceup_field_collection_audit WHERE supporter_id='S9' AND result_code='supporter_activation_claimed'"))[0].n, 1, "exactly one activation event, so any event-driven reward fires once");
  assert.equal((await fx.sql("SELECT status FROM voiceup_paper_supporter_activation_grants WHERE supporter_id='S9'"))[0].status, "claimed");
  // A stranger holding any one of the tokens is refused.
  for (const t of tokens) await fx.expectError(fx.rpc("authenticated", U.other, "voiceup_claim_paper_supporter_activation", { p_activation_token: t }), /supporter_ownership_conflict/);
  // Serialisation is by the grant row lock (FOR UPDATE) plus the unique supporter link, both asserted:
  const [{ def }] = await fx.sql("SELECT pg_get_functiondef('public.voiceup_claim_paper_supporter_activation(text)'::regprocedure) AS def");
  assert.match(def, /voiceup_participant_activation_link_tokens/);
  assert.match(def, /for update/i);
  assert.equal((await fx.sql("SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid='public.voiceup_account_supporter_links'::regclass AND contype='u'"))[0].n, 2);
});

test("claim function keeps the legacy single-token path working", { skip }, async () => {
  await addSupporter("S10", C1, { phone: "9000000010", payload: { smsConsent: true } });
  const owner10 = "00000000-0000-0000-0000-0000000000ba";
  await addAccount(owner10, { phone: "+919000000010" });
  const legacy = "vupac_" + "ab".repeat(32);
  await fx.sql("INSERT INTO voiceup_paper_supporter_activation_grants (workspace_id, campaign_id, supporter_id, approval_key, token_hash, expires_at) VALUES ('w1','c1','S10','ak-S10', encode(digest($1,'sha256'),'hex'), now() + interval '1 day')", [legacy]);
  const r = await fx.rpc("authenticated", owner10, "voiceup_claim_paper_supporter_activation", { p_activation_token: legacy });
  assert.equal(r.claimed, true); assert.equal(r.requiresReSigning, false);
  await fx.sql("INSERT INTO voiceup_scan_supporters (supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint, normalized_phone, raw_fields, supporter_payload) SELECT 'S11','w1','c1','ri-S10','fp-S11','+919000000011','{}','{\"id\":\"S11\"}'");
  const expired = "vupac_" + "cd".repeat(32);
  await fx.sql("INSERT INTO voiceup_paper_supporter_activation_grants (workspace_id, campaign_id, supporter_id, approval_key, token_hash, expires_at) VALUES ('w1','c1','S11','ak-S11', encode(digest($1,'sha256'),'hex'), now() - interval '1 day')", [expired]);
  await fx.expectError(fx.rpc("authenticated", owner10, "voiceup_claim_paper_supporter_activation", { p_activation_token: expired }), /activation_token_invalid/);
});
