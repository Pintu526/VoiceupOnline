// The native PostgreSQL test harness itself: OS-assigned ports, bounded retry and cleanup of test-owned processes only.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allocatePort, nativeDir, nativeSkip, startCluster, startNative } from "./support/nativePg.mjs";
import { startEngineDb } from "./support/engineDb.mjs";

const occupy = () => new Promise((resolve) => { const s = createServer((c) => c.destroy()); s.listen(0, "127.0.0.1", () => resolve(s)); });
const leftovers = (prefix) => readdirSync(tmpdir()).filter((name) => name.startsWith(prefix));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** Stand-in for embedded-postgres: `script` lists what each start does. stop() after an exit hangs, like the real one. */
function fake(script) {
  const seen = { created: [], stopped: [], initialised: 0 };
  class FakePostgres {
    constructor(options) { this.options = options; seen.created.push(options); }
    async initialise() { seen.initialised += 1; }
    async start() {
      const step = script[seen.created.length - 1];
      if (step === "ready") { this.process = { exitCode: null, signalCode: null }; return; }
      if (step === "hang") { this.process = { exitCode: null, signalCode: null }; await new Promise(() => {}); }
      this.process = { exitCode: 1, signalCode: null };
      this.options.onLog(step);
      throw undefined; // embedded-postgres rejects without a reason
    }
    async stop() {
      if (this.process.exitCode !== null) await new Promise(() => {});
      seen.stopped.push(this.options.port);
    }
  }
  return { FakePostgres, seen };
}
const IN_USE = 'LOG:  could not bind IPv4 address "127.0.0.1": Address already in use\nFATAL:  could not create any TCP/IP sockets';
const RESERVED = 'LOG:  could not bind IPv4 address "127.0.0.1": Permission denied\nFATAL:  could not create any TCP/IP sockets';
const counter = () => { let port = 40000; return async () => (port += 1); };

test("no test chooses a port itself; the operating system does", async () => {
  const dir = new URL("./", import.meta.url);
  for (const name of readdirSync(dir, { recursive: true }).filter((n) => n.endsWith(".mjs") && !n.includes("nativePgHarness"))) {
    const source = readFileSync(new URL(name.replaceAll("\\", "/"), dir), "utf8");
    assert.doesNotMatch(source, /\bport\s*[=:]\s*\d+\s*\+\s*Math\.floor\(Math\.random/, name);
    if (!name.endsWith("nativePg.mjs")) assert.doesNotMatch(source, /new EmbeddedPostgres\(/, `${name} uses the shared helper`);
  }
  const ports = await Promise.all(Array.from({ length: 20 }, allocatePort));
  assert.ok(ports.every((p) => Number.isInteger(p) && p > 1023 && p < 65536));
  const taken = await occupy();
  try { for (let i = 0; i < 20; i += 1) assert.notEqual(await allocatePort(), taken.address().port); } finally { taken.close(); }
});

test("a port collision is retried on a new port; the cluster is initialised once", async () => {
  const { FakePostgres, seen } = fake([IN_USE, RESERVED, "ready"]);
  const cluster = await startCluster(FakePostgres, { prefix: "harness-retry-", allocate: counter() });
  assert.deepEqual([cluster.port, seen.created.map((o) => o.port), seen.initialised], [40003, [40001, 40002, 40003], 1]);
  assert.ok(seen.created.every((o) => o.postgresFlags.includes("listen_addresses=127.0.0.1") && o.initdbFlags.includes("--encoding=UTF8")));
  assert.equal(leftovers("harness-retry-").length, 1);
  await cluster.stop();
  assert.deepEqual([seen.stopped, leftovers("harness-retry-")], [[40003], []], "stops only the server it started");
});

test("retries are bounded, other failures are not retried, and a failed start leaves nothing behind", async () => {
  const always = fake(Array(10).fill(IN_USE));
  await assert.rejects(startCluster(always.FakePostgres, { prefix: "harness-bound-", allocate: counter(), maxAttempts: 3 }), /attempt 3 of 3[^]*could not bind/);
  assert.equal(always.seen.created.length, 3);
  const broken = fake(["FATAL:  could not map anonymous shared memory", "ready"]);
  await assert.rejects(startCluster(broken.FakePostgres, { prefix: "harness-bound-", allocate: counter() }), /attempt 1 of 5[^]*shared memory/);
  assert.equal(broken.seen.created.length, 1);
  const hanging = fake(["hang", "ready"]);
  await assert.rejects(startCluster(hanging.FakePostgres, { prefix: "harness-bound-", allocate: counter(), startTimeoutMs: 30 }), /not ready within 30 ms/);
  assert.deepEqual([hanging.seen.created.length, hanging.seen.stopped], [1, [40001]], "a start that hangs is stopped");
  await assert.rejects(startCluster(fake(["ready"]).FakePostgres, { prefix: "harness-bound-", allocate: async () => { throw new Error("no port"); } }), /no port/);
  assert.deepEqual(leftovers("harness-bound-"), []);
});

test("real PostgreSQL: collides, retries, and stopping one cluster leaves the other and the foreign listener alone", { skip: nativeSkip, timeout: 120000 }, async () => {
  const Real = (await import(pathToFileURL(join(nativeDir, "node_modules", "embedded-postgres", "dist", "index.js")).href)).default;
  const taken = await occupy();
  const processes = [];
  class Tracked extends Real { async start() { try { await super.start(); } finally { processes.push(this.process); } } }
  const other = await startNative({ prefix: "harness-other-" });
  try {
    const admin = await other.connect();
    let calls = 0;
    const cluster = await startCluster(Tracked, { prefix: "harness-real-", allocate: async () => ((calls += 1) === 1 ? taken.address().port : allocatePort()) });
    assert.equal(calls, 2, "the occupied port was refused by PostgreSQL and replaced");
    assert.notEqual(processes[0].exitCode, null);
    // Cleanup covers the whole process tree: the server and every process it started (on Windows each is separate).
    const { Client } = await import(pathToFileURL(join(nativeDir, "node_modules", "pg", "lib", "index.js")).href).then((m) => m.default ?? m);
    const client = new Client({ host: cluster.host, port: cluster.port, user: "postgres", password: "pw", database: "postgres" });
    client.on("error", () => {});
    await client.connect();
    const pids = [processes[1].pid, ...(await client.query("SELECT pid FROM pg_stat_activity")).rows.map((r) => r.pid)];
    assert.ok(pids.length > 3 && pids.every(alive));
    await client.end();
    await cluster.stop();
    for (let i = 0; i < 50 && pids.some(alive); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(pids.filter(alive), [], "no process of the stopped cluster is left");
    // Always colliding: a clear error, no process, no files.
    await assert.rejects(startCluster(Tracked, { prefix: "harness-real-", allocate: async () => taken.address().port, maxAttempts: 2 }), /attempt 2 of 2[^]*could not bind/);
    assert.ok(processes.slice(2).length === 2 && processes.slice(2).every((p) => !alive(p.pid)));
    assert.deepEqual(leftovers("harness-real-"), []);
    assert.equal((await admin.query("SELECT 1 AS one")).rows[0].one, 1, "the other cluster still runs");
    assert.ok(taken.listening);
    const directory = (await admin.query("SHOW data_directory")).rows[0].data_directory;
    assert.ok(existsSync(directory));
  } finally { await other.stop(); taken.close(); }
  assert.deepEqual(leftovers("harness-other-"), []);
});

test("a failed Engine fixture setup stops its own server and removes its files", { skip: nativeSkip, timeout: 60000 }, async () => {
  let directory;
  await assert.rejects(startEngineDb({ beforeEngine: async (admin) => {
    directory = (await admin.query("SHOW data_directory")).rows[0].data_directory;
    throw new Error("setup failed");
  } }), /setup failed/);
  assert.ok(directory && !existsSync(directory));
});

test("the database is UTF-8 on every platform and keeps Hindi and Odia exactly", { skip: nativeSkip, timeout: 60000 }, async () => {
  const native = await startNative({ prefix: "harness-utf8-" });
  try {
    const db = await native.connect();
    const settings = (await db.query("SELECT current_setting('server_encoding') s, current_setting('client_encoding') c, datcollate l FROM pg_database WHERE datname = current_database()")).rows[0];
    assert.deepEqual([settings.s, settings.c, settings.l], ["UTF8", "UTF8", "C"]);
    const samples = ["नमस्ते, स्वच्छ जल अभियान", "ନମସ୍କାର, ଓଡ଼ିଶା ଗୋ ସମ୍ମାନ", "क्षेत्रीय ज्ञान १२३ ₹५०", "ଖୋର୍ଦ୍ଧା ଜିଲ୍ଲା ୧୨୩", "Mixed हिन्दी ଓଡ଼ିଆ 🙏"];
    await db.query("CREATE TABLE sample (id int PRIMARY KEY, body text NOT NULL, doc jsonb NOT NULL)");
    for (const [i, text] of samples.entries()) await db.query("INSERT INTO sample VALUES ($1, $2, $3)", [i, text, JSON.stringify({ text })]);
    await db.query(`INSERT INTO sample VALUES (99, '${samples[1]}', '{}')`); // as a literal, the way migrations carry text
    const other = await native.connect();
    const rows = (await other.query("SELECT body, doc ->> 'text' AS doc, char_length(body) AS chars, octet_length(body) AS bytes FROM sample WHERE id < 99 ORDER BY id")).rows;
    assert.deepEqual(rows, samples.map((text) => ({ body: text, doc: text, chars: [...text].length, bytes: Buffer.byteLength(text) })));
    assert.equal((await other.query("SELECT count(*)::int n FROM sample WHERE body = $1", [samples[1]])).rows[0].n, 2);
    assert.equal((await other.query("SELECT count(*)::int n FROM sample WHERE body LIKE '%हिन्दी%'")).rows[0].n, 1);
  } finally { await native.stop(); }
  // The Windows defect: a cluster in a legacy code page is refused at once instead of failing later with 22P05.
  await assert.rejects(startNative({ prefix: "harness-utf8-", initdbFlags: ["--encoding=WIN1252", "--locale=C"] }), /encoding is WIN1252; UTF8 is required/);
  assert.deepEqual(leftovers("harness-utf8-"), []);
});
