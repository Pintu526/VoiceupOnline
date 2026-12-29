// Development deployment of the Engine foundation: static guards always; real application of the composed transaction,
// refusal paths and the smoke script on native PostgreSQL when NATIVE_PG_DIR is set.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { composeEngineDevApply, composeEngineDevForward, ENGINE_DEV_FORWARD, ENGINE_DEV_MIGRATIONS } from "../scripts/engine/compose-engine-dev-apply.mjs";
import { ENGINE_FORWARD_MIGRATIONS } from "./support/engineDb.mjs";
import { nativeSkip } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
// SHA-256 of 20261219010000 and 20261219010100 as reviewed on 18 Dec 2026. Changing a historical migration fails here;
// corrections go into a new forward migration.
const FOUNDATION_TABLES = [...read("supabase/migrations/20261219010000_engine_platform_foundation.sql").matchAll(/create table engine\.([a-z_]+)/g)].map((m) => m[1]);
// Forward migrations as submitted for independent review (24 Dec 2026: the last two); after hosted application they are historical too.
const FORWARD_SHA256 = {
  "20261221090000": "24975fdf88b93a3329b379d1b114c82c2e85a285e82b2270a42f29410545b379",
  "20261221110000": "2c84b4499462f7bc62daf6266d63027b548753fb61254ccbd2d3df6be005b7be",
  "20261221130000": "324fa392668729d1dc4fc333fbe1227ec1acf5fc0af668272db327abb62c7906",
  "20261222010000": "510360b66a5b98adaf4e9c43599112b8c33785c6136413c47ef88cc28a12c7a4",
  "20261222030000": "e07a42866495a2de37388a44e28c5f429489c81ba598b906a2d3a2d325e47e84",
  "20261222110000": "fbd8d140130ffaef922b1ca01c677c9a0ee98af7d9434df7549b0acc14825a22",
  "20261222130000": "f6937de7c78dc2828c0716ebd982ff4b2c98bca3f5d4b8828c6dc21c34faae58",
  "20261224090000": "e4e4b4ae514d32f606d1ca33066cc847a95dfb062a84c32fe0c43d396f532a86",
  "20261224093000": "4d093cd80808aa4c4be2b4d83a1b3b640cac6c5d93ed935849395205da06eb7a",
  "20261224150000": "c3613d58a1e63bcb9ca3c8b103fc47c0b021c0eea9a5680bd7bfe640a3f84d00",
  "20261224151000": "d1ab4285f596979ee084d9122cf4fd9bd19772c6623c932c66dc6767bf5a324e",
  "20261224160000": "a9c7ea34eb4a328a94ed72613d3755029e15434d7e2a592e1baf33a0e73f8eac",
  "20261224161000": "93ae652b832df557b7add0855431496a02e3536805710cf70dfe5a2f3872a87b",
  "20261224162000": "a60c254c64242bdf85951a23450e0613aa61dfa8ce697bca7c08833acf6b313c",
  "20261224163000": "3677520d9e550322cc1065f2c405c783414762a9d4695d5e5cb15d4a431a5a10",
  "20261224164000": "3d0cc28fd9212325e00cee6184fb29d0a6f22a8745c94dff7602e91301bd90bc",
  "20261224165000": "b4edd47c3753720943d4166dfc5c4914ad677d4a01f8efc4961115b91045cfb6",
  "20261224166000": "6ddbd4b4d884e1fb6ba739fff4cd71305f9959e8b9f672b6a9bb50f44680883e",
  "20261224167000": "740e0377f4c368da771d883485ee8743b667586fd61899cd9af4cba7f06dc5ef",
  "20261224168000": "1835109fcb243f2acb5c9b3d44e40b7216b2f6ec5869da3f224ef346acc8afed",
  "20261224169000": "34be96a16e3e4bbb2a0d7c3404362a0499a480f3999cb50369a6711b22602d01",
  "20261224170000": "050567ce76c043a1860ab358e785ac64c89b40b2b91871ab3a65dcc6e870857e",
  "20261224171000": "0bbc009222f7aa3b4ee7e8d3e8687b8a62d8799cd91ff812c0f1ee8a017c4e7b",
  "20261224172000": "87ab4fc3d4c08dc816d330596b02a2a61f4ff9863886603ac6bdaa70d5565ddd",
  "20261224173000": "b9a3dcd2d5583fdfba9800a663fa06be30483ce05ea7045f5e641d88573c868f",
  "20261224174000": "7706b1ba279c9610228d5a33a31b8b1b183a73f5bc36728acf5bfb1a58684987",
  "20261224175000": "4f292dacf398ad02605837c406a42efd79baeda5b7b5fb2a36d46d1b6b01a39f",
  "20261224176000": "f3925f47d6c548aae1203868c2852595240189c3b4b3b99e36accf96c2300cf4",
  "20261224177000": "a1f1fde3f738d00acd69d38076ea64b9b52a9b225d071259a946a04c3b0e8a52",
  "20261224178000": "1885d8a52cb3a4c141384bd4dea3325e68cd20e451d335cc48678761d56fe84c",
  "20261224179000": "6eec9c3302791a562fabefe7ac0300f67af1d00b3c31d2ffb47acc0b6003346f",
  "20261224180000": "7d4597f07f6b05b464342115f0a32bcb3b65d64177984d47e3923911d5d4b69b",
  "20261224181000": "800ccb8f06ca9b4a68e3f1e2f4bec402e80e556ba6c1a753360c8146aedf5251",
  "20261224182000": "f27778eb50d041585343c5e66769e1b0a5caf1f4a1e921caeaec57c4bde8e0e4",
  "20261224183000": "8a63e152a7ab4e8b21d483541a3ecd2e88b359ca2df3ed408db6a73a776f7c95",
  "20261224184000": "22a730230bbfc06890f03000110702ae807f1e6f7401161485d42c9edd7c1e4e",
  "20261224185000": "3e393a60d14a1153ccb5708b9e29f90aa8dd503b7e55d6060876f599da616279",
  "20261224186000": "fc8b4edd6a66086cddc15a1ef7461423f07d34853d27cce4051885764541828b",
  "20261224187000": "32c683b865226ca9634edaf5ecc3495ced6238adf105293539c79a8156c5193c",
  "20261225070000": "6d2b7b1072e8be2453305b86cf10a48ac9b07c5e96ee5ffa2629288c11a3bc98",
  "20261226001000": "0f7dba7aabf245dae21cc79259fc00eedc56dda00f9f3320ac28deb022a0d155",
  "20261228131500": "e9ac15e214299e7ffaf0cc0c733e7910aab57f845e2bff0e61c2a0f5937e74eb",
  "20261228132500": "ace1aa82ff5c273d80a538dd7309914755cf7cbcd423624f7300f6ef5a6d7549",
  "20261228142500": "8e98e7e2ba7fda00548e01d220af144a222b3aaf54cf57739c370d717d16b878",
  "20261228143500": "9f2568c42eb1512163a0334ff367e16bbee89a95723d4ef679029c6f31351ab7"
};
const HISTORICAL_SHA256 = ["be1ba56dcb321c25f8fd1e01984ecd48e69d8f1b231a42b64d371a7aca5baff7", "c39b61508907fe3902ef9225573754191d2e65ec7ace887fc3c15983e1f6438f"];
const forClient = (sql) => sql.replace(/^\\set .*$/gm, "");

test("deployment script is Development-only, never pushes other migrations and keeps secrets out of files", () => {
  const ps = read("scripts/engine/deploy-engine-dev.ps1");
  assert.match(ps, /\$ProjectRef = 'ravweavcfrpiykfgtmbf'/);
  assert.match(ps, /node scripts\/engine\/dev-connection\.mjs/);
  assert.doesNotMatch(ps, /Invoke-Supabase\s+db\s+push|voiceup\.live|seseeabxmnsrhghthemd/);
  assert.match(ps, /APPLY-ENGINE-DEV/);
  assert.match(ps, /Read-Host [^\n]*-AsSecureString/);
  assert.doesNotMatch(ps, /Set-Content[^\n]*DEV_DB_URL|SUPABASE_ACCESS_TOKEN\s*=\s*'/);
  for (const m of ENGINE_DEV_MIGRATIONS) assert.ok(existsSync(new URL(`../supabase/migrations/${m.version}_${m.name}.sql`, import.meta.url)), m.name);
  const sql = composeEngineDevApply();
  assert.equal(sql.match(/^\s*begin;\s*$/gim).length, 1, "one transaction");
  assert.equal(sql.match(/^\s*commit;\s*$/gim).length, 1, "one transaction");
  assert.ok(sql.indexOf("$guard$") < sql.indexOf("create schema if not exists engine"), "guards run before any change");
  const smoke = read("supabase/verification/engine_foundation_dev_smoke.sql");
  assert.match(smoke.trim(), /rollback;$/);
  assert.doesNotMatch(smoke, /\binsert into\b|\bdrop\b|\balter table\b|\bdelete from\b/i);
});

test("forward migrations: one transaction each, foundation required, replay refused, historical migrations untouched", () => {
  assert.deepEqual(ENGINE_DEV_FORWARD.map((m) => `${m.version}_${m.name}`), ENGINE_FORWARD_MIGRATIONS, "deployment and tests apply the same list");
  const preflight = read("supabase/verification/engine_foundation_dev_preflight.sql");
  const smoke = read("supabase/verification/engine_foundation_dev_smoke.sql");
  for (const m of ENGINE_DEV_FORWARD) {
    assert.ok(existsSync(new URL(`../supabase/migrations/${m.version}_${m.name}.sql`, import.meta.url)), m.name);
    assert.ok(existsSync(new URL(`../supabase/rollbacks/${m.version}_${m.name}.rollback.sql`, import.meta.url)), `${m.name} rollback`);
    assert.match(preflight, new RegExp(`FORWARD_PENDING ${m.version}`), "preflight reports every forward migration");
    assert.match(smoke, new RegExp(m.version), "smoke verifies every forward migration");
    const sql = composeEngineDevForward(m.version);
    assert.equal(sql.match(/^\s*begin;\s*$/gim).length, 1, "one transaction");
    assert.equal(sql.match(/^\s*commit;\s*$/gim).length, 1, "one transaction");
    assert.ok(sql.indexOf("$guard$") >= 0 && sql.lastIndexOf("$guard$") < sql.search(/^(create|alter|drop|insert|update|delete)\b/im), "guards run before any change");
    assert.match(sql, new RegExp(`insert into supabase_migrations\\.schema_migrations \\(version, name\\) values \\('${m.version}'`));
    const mIdx = ENGINE_DEV_FORWARD.findIndex((f) => f.version === m.version);
    if (mIdx > 0) {
      const prior = ENGINE_DEV_FORWARD.slice(0, mIdx);
      for (const p of prior) assert.match(sql, new RegExp(`'${p.version}'`), `${m.version} guards predecessor ${p.version}`);
      assert.match(sql, /Required predecessor Engine migration\(s\) missing/, `${m.version} raises on missing predecessor`);
    }
    // A forward migration may add objects but never alters, drops, truncates or deletes from a table an earlier migration created.
    const body = read(`supabase/migrations/${m.version}_${m.name}.sql`);
    for (const table of FOUNDATION_TABLES) {
      assert.doesNotMatch(body, new RegExp(`\\b(alter table|drop table|truncate|delete from)\\s+(only\\s+)?engine\\.${table}\\b`, "i"), `${m.version} touches engine.${table}`);
    }
  }
  assert.ok(FOUNDATION_TABLES.length >= 11, "foundation tables parsed");
  assert.throws(() => composeEngineDevForward("20990101000000"), /Unknown Engine forward migration/);
  // Historical migrations are byte-for-byte what Development receives; their hashes are pinned here.
  const sha = (p) => createHash("sha256").update(readFileSync(new URL(`../supabase/migrations/${p}.sql`, import.meta.url))).digest("hex");
  assert.deepEqual(ENGINE_DEV_MIGRATIONS.map((m) => sha(`${m.version}_${m.name}`)), HISTORICAL_SHA256);
  assert.deepEqual(Object.fromEntries(ENGINE_DEV_FORWARD.map((m) => [m.version, sha(`${m.version}_${m.name}`)])), FORWARD_SHA256,
    "reviewed forward migrations unchanged; corrections go into a new forward migration");
});

test("composed transaction applies once, refuses replays and missing prerequisites; smoke passes", { skip: nativeSkip, timeout: 120000 }, async () => {
  const db = await startEngineDb({ applyEngine: false });
  try {
    await assert.rejects(db.admin.query(forClient(composeEngineDevForward(ENGINE_DEV_FORWARD[0].version))), /foundation is not applied/);
    await db.admin.query("ROLLBACK");
    await db.admin.query(forClient(composeEngineDevApply()));
    await assert.rejects(db.admin.query(forClient(composeEngineDevForward(ENGINE_DEV_FORWARD[ENGINE_DEV_FORWARD.length - 1].version))), /Required predecessor Engine migration/);
    await db.admin.query("ROLLBACK");
    for (const m of ENGINE_DEV_FORWARD) await db.admin.query(forClient(composeEngineDevForward(m.version)));
    await assert.rejects(db.admin.query(forClient(composeEngineDevForward(ENGINE_DEV_FORWARD[0].version))), /already recorded/);
    await db.admin.query("ROLLBACK");
    assert.deepEqual((await db.admin.query("SELECT version FROM supabase_migrations.schema_migrations ORDER BY 1")).rows.map((r) => r.version),
      [...ENGINE_DEV_MIGRATIONS, ...ENGINE_DEV_FORWARD].map((m) => m.version));
    await assert.rejects(db.admin.query(forClient(composeEngineDevApply())), /already recorded/);
    await db.admin.query("ROLLBACK"); // psql exits here (ON_ERROR_STOP); the test connection must end the failed transaction
    const notices = [];
    db.admin.on("notice", (n) => notices.push(n.message));
    await db.admin.query(forClient(read("supabase/verification/engine_foundation_dev_smoke.sql")));
    assert.ok(notices.length >= 6 && notices.every((n) => n.startsWith("PASS")), notices.join(" | "));
  } finally { await db.stop(); }
  const bare = await startEngineDb({ applyEngine: false, prerequisites: false });
  try {
    await assert.rejects(bare.admin.query(forClient(composeEngineDevApply())), /prerequisites missing/);
    await bare.admin.query("ROLLBACK");
    assert.equal((await bare.admin.query("SELECT to_regnamespace('engine') AS s")).rows[0].s, null, "nothing applied");
  } finally { await bare.stop(); }
});

test("Cloudflare Pages serves Engine deep links from the Engine shell; Vercel rewrites stay unchanged", () => {
  const redirects = read("public/_redirects").trim().split(/\r?\n/);
  assert.deepEqual(redirects, ["/engine /engine-shell 200", "/engine/* /engine-shell 200"]);
  const vercel = JSON.parse(read("vercel.json"));
  assert.deepEqual(vercel.rewrites.slice(0, 3), [
    { source: "/engine", destination: "/engine-shell.html" },
    { source: "/engine/", destination: "/engine-shell.html" },
    { source: "/engine/(.*)", destination: "/engine-shell.html" }
  ]);
});
