import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createReleaseLock, STALE_AFTER_MS, withReleaseLock } from "../scripts/release-guard/release-lock.mjs";
import { BRANCH, hostingRecords, inspectHost, readTap, release } from "../scripts/release-guard/release-development.mjs";

const guard = name => fileURLToPath(new URL(`../scripts/release-guard/${name}`, import.meta.url));
function folder(t) { const path = mkdtempSync(join(tmpdir(), "voiceup-release-")); t.after(() => rmSync(path, { recursive: true, force: true })); return path; }
const identity = { GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.org" };
Object.assign(process.env, identity);

/** A GitHub stand-in, the Engine workspace and one commit that both products start from. */
function repository(t) {
  const root = folder(t), remote = join(root, "remote.git"), repo = join(root, "work");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  execFileSync("git", ["init", "-q", "--bare", remote]);
  execFileSync("git", ["init", "-q", "-b", BRANCH, repo]);
  git("remote", "add", "origin", remote);
  git("config", "commit.gpgsign", "false"); git("config", "core.autocrlf", "false");
  const commit = (branch, file, text) => {
    git("checkout", "-q", branch); mkdirSync(join(repo, file, ".."), { recursive: true }); writeFileSync(join(repo, file), text);
    git("add", "--", file); git("commit", "-q", "-m", file); const sha = git("rev-parse", "HEAD"); git("checkout", "-q", BRANCH); return sha;
  };
  writeFileSync(join(repo, "shared.txt"), "one\n"); git("add", "."); git("commit", "-q", "-m", "base"); git("push", "-q", "origin", BRANCH);
  for (const branch of ["campaign", "engine"]) git("branch", branch);
  const lock = createReleaseLock({ directory: join(root, "lock") });
  const options = { repo, owner: "test", home: join(root, "releases") };
  const certifyWith = async ({ candidate }) => ({ commit: candidate, regression: { tests: 1, pass: 1, fail: 0, cancelled: 0, skipped: 0 }, artifact: { hashes: {}, entries: [] } });
  const host = async (url, certificate) => ({ host: url, commit: certificate.commit, match: true, identity: "test" });
  const head = () => git("ls-remote", "origin", `refs/heads/${BRANCH}`).split("\t")[0];
  return { root, repo, git, commit, lock, options, tools: { lock, certifyWith, host, records: async () => ({ vercel: true, cloudflare: true, productionSkipped: true }), attempts: 1 }, head };
}

test("only one process can hold the release lock, including under a real race", async t => {
  const directory = folder(t);
  const script = `import {createReleaseLock} from ${JSON.stringify(new URL("../scripts/release-guard/release-lock.mjs", import.meta.url).href)};
    try { createReleaseLock({directory:${JSON.stringify(directory)}}).acquire("racer"); console.log("won"); setTimeout(() => {}, 4000); } catch { console.log("lost"); }`;
  const { spawn } = await import("node:child_process");
  const results = await Promise.all(Array.from({ length: 8 }, () => new Promise(done => {
    let text = ""; const child = spawn(process.execPath, ["--input-type=module", "-e", script]); child.stdout.on("data", d => text += d); child.on("close", () => done(text.trim()));
  })));
  assert.equal(results.filter(item => item === "won").length, 1);
  assert.equal(results.filter(item => item === "lost").length, 7);
  assert.equal(readdirSync(directory).filter(name => name.endsWith(".tmp")).length, 0);
});

test("a lock is recovered only when its process is gone, it is silent, and it belongs to this machine", t => {
  let clock = 1_000_000, running = true;
  const directory = folder(t), make = machine => createReleaseLock({ directory, now: () => clock, alive: () => running, machine });
  const lock = make("pc"); const held = lock.acquire("engine");
  assert.throws(() => lock.acquire("campaign"), /locked by engine/);
  assert.equal(lock.recover("owner").recovered, false);
  running = false;
  assert.match(lock.recover("owner").reason, /less than 10 minutes/);
  clock += STALE_AFTER_MS + 1;
  assert.match(make("other-pc").recover("owner").reason, /Recover it there/);
  const result = lock.recover("owner");
  assert.equal(result.recovered, true);
  assert.equal(JSON.parse(readFileSync(result.archive, "utf8")).owner, "engine");
  const next = lock.acquire("campaign");
  assert.throws(() => lock.heartbeat(held.token), /lock was lost/);
  assert.equal(lock.release(held.token), false, "the earlier holder cannot release its successor's lock");
  assert.equal(lock.release(next.token), true);
});

test("an interrupted owner continues at once, and nobody else gets the lock that way", async t => {
  const directory = folder(t);
  const { spawn } = await import("node:child_process");
  const held = spawn(process.execPath, ["--input-type=module", "-e", `import {createReleaseLock} from ${JSON.stringify(new URL("../scripts/release-guard/release-lock.mjs", import.meta.url).href)};
    createReleaseLock({directory:${JSON.stringify(directory)}}).acquire("claude"); console.log("held"); setInterval(() => {}, 1000);`]);
  await new Promise(done => held.stdout.once("data", done));
  const lock = createReleaseLock({ directory });
  assert.throws(() => lock.acquire("claude"), /locked by claude/, "its process is still running");
  held.kill("SIGKILL");
  await new Promise(done => held.once("exit", done));
  assert.throws(() => lock.acquire("engine"), /locked by claude/);
  // Several windows of the same owner at once: one continues.
  const racers = await Promise.all(Array.from({ length: 6 }, () => new Promise(done => {
    let text = ""; const child = spawn(process.execPath, ["--input-type=module", "-e", `import {createReleaseLock} from ${JSON.stringify(new URL("../scripts/release-guard/release-lock.mjs", import.meta.url).href)};
      try { createReleaseLock({directory:${JSON.stringify(directory)}}).acquire("claude"); console.log("won"); setTimeout(() => {}, 4000); } catch { console.log("lost"); }`]);
    child.stdout.on("data", part => text += part); child.on("close", () => done(text.trim()));
  })));
  assert.deepEqual(racers.sort(), ["lost", "lost", "lost", "lost", "lost", "won"]);
  assert.ok(lock.holds(lock.acquire("claude").token));
  assert.equal(readdirSync(directory).filter(name => /^recovered-.*\.json$/.test(name)).length, 2);
});

test("the lock is given back when the work fails", async t => {
  const lock = createReleaseLock({ directory: folder(t) });
  await assert.rejects(withReleaseLock(lock, "engine", "", async () => { throw new Error("failed"); }), /failed/);
  assert.equal(lock.read(), null);
});

test("another product's deployment command waits outside the lock and runs inside it", t => {
  const env = { ...process.env, VOICEUP_RELEASE_LOCK_DIR: folder(t) };
  const run = (...args) => spawnSync(process.execPath, [guard("release-lock.mjs"), ...args], { env, encoding: "utf8" });
  assert.equal(run("check").status, 1);
  assert.equal(run("run", "--owner", "engine", "--", process.execPath, guard("release-lock.mjs"), "check").status, 0);
  assert.equal(run("run", "--owner", "engine", "--", process.execPath, "-e", "process.exit(7)").status, 7);
  assert.equal(run("status").stdout.trim(), "Free");
  createReleaseLock({ directory: env.VOICEUP_RELEASE_LOCK_DIR }).acquire("campaign");
  const blocked = run("run", "--owner", "engine", "--", process.execPath, "-e", "console.log('ran')");
  assert.equal(blocked.status, 1);
  assert.doesNotMatch(blocked.stdout, /ran/);
});

test("both products' work is released together and the working folder is not moved", async t => {
  const x = repository(t);
  const campaign = x.commit("campaign", "campaign.txt", "c\n"), engine = x.commit("engine", "engine.txt", "e\n");
  const before = x.git("rev-parse", "HEAD");
  const report = await release({ ...x.options, include: ["campaign", "engine"] }, x.tools);
  assert.equal(x.head(), report.commit);
  for (const sha of [campaign, engine]) assert.equal(spawnSync("git", ["-C", x.repo, "merge-base", "--is-ancestor", sha, report.commit]).status, 0);
  assert.equal(x.git("rev-parse", "HEAD"), before);
  assert.equal(report.status, "INCOMPLETE", "the local folder is still behind, so four matches are not claimed");
  const local = join(x.root, "primary");
  x.git("worktree", "add", "-q", "-b", "primary", local, before);
  writeFileSync(join(local, "shared.txt"), "unfinished\n");
  assert.equal((await release({ ...x.options, local, resume: report.commit }, x.tools)).status, "INCOMPLETE");
  assert.equal(readFileSync(join(local, "shared.txt"), "utf8"), "unfinished\n");
  writeFileSync(join(local, "shared.txt"), "one\n");
  assert.equal((await release({ ...x.options, local, resume: report.commit }, x.tools)).status, "ALL FOUR MATCH");
  assert.equal(x.git("rev-parse", "HEAD"), before, "the Engine folder is not moved");
});

test("a conflict stops the release before anything moves", async t => {
  const x = repository(t); const base = x.head();
  x.commit("campaign", "shared.txt", "campaign\n"); x.commit("engine", "shared.txt", "engine\n");
  await assert.rejects(release({ ...x.options, include: ["campaign", "engine"] }, x.tools), /CONFLICT between engine/);
  assert.equal(x.head(), base);
  assert.equal(x.lock.read(), null);
});

test("work that reaches GitHub during certification is never overwritten", async t => {
  const x = repository(t); x.commit("campaign", "campaign.txt", "c\n"); const engine = x.commit("engine", "engine.txt", "e\n");
  const certifyWith = async input => { x.git("push", "-q", "origin", `engine:${BRANCH}`); return x.tools.certifyWith(input); };
  await assert.rejects(release({ ...x.options, include: ["campaign"] }, { ...x.tools, certifyWith }), /advanced/);
  assert.equal(x.head(), engine);
  const retry = await release({ ...x.options, include: ["campaign"] }, x.tools);
  assert.deepEqual([retry.github, spawnSync("git", ["-C", x.repo, "merge-base", "--is-ancestor", engine, retry.commit]).status], [retry.commit, 0]);
});

test("an interrupted release resumes the certified commit without testing again or taking newer source", async t => {
  const x = repository(t); x.commit("campaign", "campaign.txt", "c\n");
  const certified = await release({ ...x.options, include: ["campaign"], dryRun: true }, x.tools);
  assert.equal(certified.status, "CERTIFIED, NOT PUSHED");
  x.commit("campaign", "later.txt", "newer\n");
  const report = await release({ ...x.options, resume: certified.commit }, { ...x.tools, certifyWith: () => assert.fail("already certified") });
  assert.equal(report.github, certified.commit);
  await assert.rejects(release({ ...x.options, resume: "a".repeat(40) }, x.tools), /no interrupted release/);

  // Two branches need a merge commit. Running the same command again must find that commit and its certificate.
  const y = repository(t); y.commit("campaign", "campaign.txt", "c\n"); y.commit("engine", "engine.txt", "e\n");
  const inputs = { ...y.options, include: ["campaign", "engine"] };
  const first = await release({ ...inputs, dryRun: true }, y.tools);
  const pushed = await release(inputs, { ...y.tools, certifyWith: () => assert.fail("already certified") });
  assert.equal(pushed.commit, first.commit);
  assert.equal((await release(inputs, { ...y.tools, certifyWith: () => assert.fail("already certified") })).github, first.commit, "a third run changes nothing");
});

test("database and Edge changes hold until their Development evidence exists; failed certification never pushes", async t => {
  const x = repository(t); const base = x.head(); x.commit("campaign", "supabase/migrations/1_new.sql", "select 1;\n");
  await assert.rejects(release({ ...x.options, include: ["campaign"] }, x.tools), /HOLD[\s\S]*1_new\.sql/);
  const evidence = join(x.root, "ledger.txt"); writeFileSync(evidence, "verified");
  await assert.rejects(release({ ...x.options, include: ["campaign"], migrationsVerified: evidence }, { ...x.tools, certifyWith: async () => { throw new Error("regression failed"); } }), /regression failed/);
  assert.equal(x.head(), base);
});

test("the shared push gate blocks an unlocked, uncertified or Production push and allows an agent branch", async t => {
  const x = repository(t), hooks = join(x.root, "hooks"); mkdirSync(hooks);
  for (const name of ["pre-push", "release-lock.mjs"]) copyFileSync(guard(name), join(hooks, name));
  chmodSync(join(hooks, "pre-push"), 0o755);
  x.git("config", "core.hooksPath", hooks);
  const campaign = x.commit("campaign", "campaign.txt", "c\n"); const base = x.head();
  const env = { ...process.env, VOICEUP_RELEASE_LOCK_DIR: join(x.root, "lock"), VOICEUP_RELEASE_HOME: x.options.home };
  const push = (target, extra = {}) => spawnSync("git", ["-C", x.repo, "push", "origin", `campaign:${target}`], { env: { ...env, ...extra }, encoding: "utf8" });
  assert.match(push(BRANCH).stderr, /needs the release lock/);
  const held = x.lock.acquire("test");
  assert.match(push(BRANCH, { VOICEUP_RELEASE_LOCK_TOKEN: held.token }).stdout + push(BRANCH, { VOICEUP_RELEASE_LOCK_TOKEN: held.token }).stderr, /no passing certificate/);
  assert.match(push("main").stdout + push("main").stderr, /Production authorization/);
  assert.equal(x.head(), base);
  assert.equal(push("campaign").status, 0);
  x.lock.release(held.token);
  const saved = process.env.VOICEUP_RELEASE_LOCK_DIR; process.env.VOICEUP_RELEASE_LOCK_DIR = env.VOICEUP_RELEASE_LOCK_DIR;
  try { assert.equal((await release({ ...x.options, include: ["campaign"] }, x.tools)).github, campaign); }
  finally { if (saved === undefined) delete process.env.VOICEUP_RELEASE_LOCK_DIR; else process.env.VOICEUP_RELEASE_LOCK_DIR = saved; }
});

test("a host is proven by its files, not by its marker, and a broken regression report is not a pass", async () => {
  const body = "console.log(1)", certificate = { commit: "b".repeat(40), artifact: { hashes: { "assets/index.js": "9e2f3e0" } } };
  const { createHash } = await import("node:crypto");
  const get = async url => url.includes("release.json") ? Response.json({ commit: certificate.commit, entries: ["assets/index.js"] }) : new Response(body);
  assert.match((await inspectHost("https://host.example", certificate, get)).identity, /MARKER ONLY/);
  certificate.artifact.hashes["assets/index.js"] = createHash("sha256").update(body).digest("hex");
  assert.match((await inspectHost("https://host.example", certificate, get)).identity, /BYTES MATCH/);
  assert.match((await inspectHost("https://host.example", { ...certificate, commit: "c".repeat(40) }, get)).identity, /OTHER COMMIT/);
  assert.match((await inspectHost("https://host.example", certificate, async () => { throw new Error("offline"); })).identity, /NOT READ/);
  assert.throws(() => readTap("crashed before any test"), /no result/);
});

test("a release is complete only when the hosts themselves recorded it, and a Production build raises the alarm", async t => {
  const commit = "d".repeat(40);
  const github = (online, pages = commit) => async url => Response.json(url.endsWith("status")
    ? { statuses: [{ context: "Vercel – voiceup-online", state: "success", description: online }, { context: "Vercel – voiceup-development", state: "success", description: "Deployment has completed" }] }
    : { check_runs: [{ name: "Cloudflare Pages", conclusion: "success", head_sha: pages }] });
  assert.deepEqual(await hostingRecords(commit, github("Canceled by Ignored Build Step")), { vercel: true, cloudflare: true, productionSkipped: true });
  assert.equal((await hostingRecords(commit, github("Canceled by Ignored Build Step", "e".repeat(40)))).cloudflare, false);
  assert.equal((await hostingRecords(commit, github("Deployment has completed"))).productionSkipped, false);
  assert.equal((await hostingRecords(commit, async () => new Response("", { status: 403 }))).vercel, false);

  const x = repository(t); x.commit("campaign", "campaign.txt", "c\n");
  const first = await release({ ...x.options, include: ["campaign"] }, { ...x.tools, records: async () => ({ vercel: false, cloudflare: false, productionSkipped: null }) });
  x.git("merge", "-q", "--ff-only", first.commit);
  assert.equal(first.status, "INCOMPLETE");
  assert.equal((await release({ ...x.options, resume: first.commit }, x.tools)).status, "ALL FOUR MATCH");
  await assert.rejects(release({ ...x.options, resume: first.commit }, { ...x.tools, records: async () => ({ vercel: true, cloudflare: true, productionSkipped: false }) }), /Production project/);
});
