// Real concurrent claim redemption on NATIVE PostgreSQL (embedded-postgres binaries), many separate connections.
// Opt-in: set NATIVE_PG_DIR to a directory where `npm i embedded-postgres pg` was run. Skipped with a reason otherwise.
// Nothing here touches Supabase or any network database; the cluster is a throwaway temp directory.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildFixture } from "./support/pncDbFixture.mjs";

const dir = process.env.NATIVE_PG_DIR;
const have = dir && existsSync(join(dir, "node_modules", "embedded-postgres")) && existsSync(join(dir, "node_modules", "pg"));
const skip = have ? false : "Native PostgreSQL not available (set NATIVE_PG_DIR). Concurrent redemption NOT verified natively.";

const WS = "w1", C1 = "c1";
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const OWNER = "00000000-0000-0000-0000-0000000000b9";
const STRANGER = "00000000-0000-0000-0000-0000000000b8";
const SVC = "00000000-0000-0000-0000-0000000000f0";

test("concurrent redemption of multiple tokens: one link, one claim event, strangers refused", { skip, timeout: 120000 }, async () => {
  const load = (m) => import(pathToFileURL(join(dir, "node_modules", m, "dist", "index.js")).href).catch(() => import(pathToFileURL(join(dir, "node_modules", m, "lib", "index.js")).href));
  const EmbeddedPostgres = (await import(pathToFileURL(join(dir, "node_modules", "embedded-postgres", "dist", "index.js")).href)).default;
  const pgMod = await import(pathToFileURL(join(dir, "node_modules", "pg", "lib", "index.js")).href);
  const { Client } = pgMod.default ?? pgMod;
  const dataDir = mkdtempSync(join(tmpdir(), "pnc-native-"));
  const port = 54000 + Math.floor(Math.random() * 900);
  const server = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password: "pw", port, persistent: false });
  await server.initialise();
  await server.start();
  const connect = async () => { const c = new Client({ host: "127.0.0.1", port, user: "postgres", password: "pw", database: "postgres" }); await c.connect(); return c; };
  const clients = [];
  try {
    const admin = await connect(); clients.push(admin);
    const db = { exec: (sql) => admin.query(sql), query: async (sql, params) => admin.query(sql, params) };
    const fx = await buildFixture(db);
    const q = (sql, params) => fx.sql(sql, params);
    await q("INSERT INTO voiceup_workspaces (id, data) VALUES ($1,$2)", [WS, JSON.stringify({ campaigns: [{ id: C1, slug: "clean-water", title: "Clean Water", fieldCollectionCommunicationConfig: { smsEnabled: true, emailEnabled: true, providerReadiness: { sms: true, email: true } } }] })]);
    for (const [id, e] of [[ADMIN, "admin"], [OWNER, "owner"], [STRANGER, "stranger"], [SVC, "svc"]]) await q("INSERT INTO auth.users (id,email,email_confirmed_at,raw_app_meta_data) VALUES ($1,$2,now(),'{}')", [id, `${e}@u.test`]);
    await q("INSERT INTO stub_campaign_roles VALUES ($1,$2,$3,'campaign_admin')", [ADMIN, WS, C1]);
    await q("INSERT INTO voiceup_scan_review_items (review_item_id, workspace_id, campaign_id, approval_key, raw_fields, review_payload, supporter_id) VALUES ('ri-S9',$1,$2,'ak-S9','{}','{}','S9')", [WS, C1]);
    await q("INSERT INTO voiceup_scan_supporters (supporter_id, workspace_id, campaign_id, review_item_id, source_row_fingerprint, normalized_email, normalized_phone, raw_fields, supporter_payload) VALUES ('S9',$1,$2,'ri-S9','fp-S9','s9@x.test','9000000009','{}',$3)", [WS, C1, JSON.stringify({ id: "S9", name: "Name S9", paperConsentRecorded: true, smsConsent: true, emailConsent: true })]);
    const [{ account_id }] = await q("INSERT INTO voiceup_accounts (auth_user_id) VALUES ($1) RETURNING account_id", [OWNER]);
    await q("INSERT INTO voiceup_account_identifiers (account_id, identifier_kind, normalized_value, verified_at) VALUES ($1,'phone','+919000000009', now())", [account_id]);
    await q("INSERT INTO voiceup_accounts (auth_user_id) VALUES ($1)", [STRANGER]);
    await q(`INSERT INTO voiceup_field_collection_communication_outbox (workspace_id, campaign_id, supporter_id, review_item_id, approval_key, channel, template_key, destination_masked, destination_hash, consent_version, rendered_preview, idempotency_key, created_by)
      SELECT 'w1','c1','S9','ri-S9','ak-S9', ch, 'participant_services_invite','m', encode(digest(d,'sha256'),'hex'),'v','p','idem-s9-'||ch, $1 FROM (VALUES ('sms','+919000000009'),('email','s9@x.test')) v(ch,d)`, [ADMIN]);
    const rows = await q("SELECT id FROM voiceup_field_collection_communication_outbox WHERE supporter_id='S9'");
    const tokens = [];
    for (const r of rows) tokens.push(/confirm=(vupac_[0-9a-f]{64})/.exec((await fx.rpc("service_role", SVC, "voiceup_prepare_participant_delivery", { p_outbox_id: r.id })).linkPath)[1]);
    await q("UPDATE voiceup_field_collection_communication_outbox SET status='queued' WHERE id=$1", [rows[0].id]);
    tokens.push(/confirm=(vupac_[0-9a-f]{64})/.exec((await fx.rpc("service_role", SVC, "voiceup_prepare_participant_delivery", { p_outbox_id: rows[0].id })).linkPath)[1]);
    assert.equal(new Set(tokens).size, 3);

    // 24 simultaneous claims on 24 separate connections: 3 tokens x 4 owner attempts + 3 tokens x 4 stranger attempts.
    const attempts = [];
    for (let i = 0; i < 4; i++) for (const t of tokens) { attempts.push([OWNER, t]); attempts.push([STRANGER, t]); }
    const conns = [];
    for (let i = 0; i < attempts.length; i++) { const c = await connect(); clients.push(c); conns.push(c); await c.query("SET ROLE authenticated"); await c.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [attempts[i][0]]); }
    const results = await Promise.allSettled(attempts.map(([, t], i) => conns[i].query("SELECT public.voiceup_claim_paper_supporter_activation($1) r", [t])));
    const outcome = results.map((r, i) => ({ who: attempts[i][0], ok: r.status === "fulfilled", msg: r.status === "rejected" ? String(r.reason.message) : "" }));
    const ownerOk = outcome.filter((o) => o.who === OWNER);
    const strangerOk = outcome.filter((o) => o.who === STRANGER);
    assert.ok(ownerOk.every((o) => o.ok), `owner attempts all succeed idempotently: ${JSON.stringify(ownerOk.filter((o) => !o.ok))}`);
    assert.ok(strangerOk.every((o) => !o.ok && /supporter_ownership_conflict|verified_identifier_match_required/.test(o.msg)), `strangers all refused: ${JSON.stringify(strangerOk)}`);
    assert.equal((await q("SELECT count(*)::int n FROM voiceup_account_supporter_links WHERE supporter_id='S9'"))[0].n, 1);
    assert.equal((await q("SELECT count(*)::int n FROM voiceup_account_supporter_links WHERE supporter_id='S9' AND account_id=$1", [account_id]))[0].n, 1, "linked to the rightful owner");
    assert.equal((await q("SELECT count(*)::int n FROM voiceup_field_collection_audit WHERE supporter_id='S9' AND result_code='supporter_activation_claimed'"))[0].n, 1);
    assert.equal((await q("SELECT status FROM voiceup_paper_supporter_activation_grants WHERE supporter_id='S9'"))[0].status, "claimed");

  } finally {
    for (const c of clients) await c.end().catch(() => {});
    await server.stop().catch(() => {});
    rmSync(dataDir, { recursive: true, force: true });
  }
});
