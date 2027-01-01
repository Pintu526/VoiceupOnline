import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createReleaseLock, STALE_AFTER_MS, withReleaseLock } from "../scripts/release-guard/release-lock.mjs";
import { assertBuildTarget } from "../scripts/release-guard/hosting-guard.mjs";
import { affectedFunctions, applySql, evidence as migrationEvidence, functionState, plan, verifySql } from "../scripts/release-guard/development-migrations.mjs";
import { BRANCH, hostingRecords, inspectHost, productionReference, pushTarget, readTap, release } from "../scripts/release-guard/release-development.mjs";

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

const table = "begin;\ncreate table public.voiceup_new(id int);\nalter table public.voiceup_new enable row level security;\nrevoke all on public.voiceup_new from anon, authenticated;\ncommit;\n";
test("database changes hold until evidence names this database, this file and what was found there; certifying stays possible", async t => {
  const x = repository(t), base = x.head(), path = "supabase/migrations/20270101010000_new.sql", candidate = x.commit("campaign", path, table), inputs = { ...x.options, include: ["campaign"] };
  const file = join(x.root, "evidence.json"), tryWith = value => { writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value)); return release({ ...inputs, migrationsVerified: file }, x.tools); };
  assert.equal((await release({ ...inputs, dryRun: true }, x.tools)).status, "CERTIFIED, NOT PUSHED");
  await assert.rejects(release(inputs, x.tools), /HOLD: there is no evidence[\s\S]*_new\.sql/);
  const items = plan({ repo: x.repo, base, candidate }), good = migrationEvidence(items, "VERIFY|20270101010000|ledger|true\r\nVERIFY|20270101010000|table voiceup_new|true");
  assert.equal(good.files[0].verified, true);
  await assert.rejects(tryWith("verified"), /cannot be read/);
  await assert.rejects(tryWith({ ...good, project: "seseeabxmnsrhghthemd" }), /not about VoiceUp Development/);
  await assert.rejects(tryWith({ ...good, files: [{ ...good.files[0], sha256: "0".repeat(64) }] }), /not verified in this form/);
  await assert.rejects(tryWith(migrationEvidence(items, "VERIFY|20270101010000|ledger|true")), /not verified/, "a table nobody saw is not verified");
  await assert.rejects(tryWith(migrationEvidence(items, "VERIFY|20270101010000|ledger|true\nVERIFY|20270101010000|table voiceup_new|false")), /not verified/);
  assert.equal(x.head(), base);
  await tryWith(good); assert.equal(x.head(), candidate);
});

test("an Edge Function counts as changed when something it imports changed, and the release waits until it is deployed or explained", async t => {
  const x = repository(t); for (const [file, text] of [["src/shared.ts", "export const a = 1;\n"], ["supabase/functions/_shared/b.ts", 'import { a } from "../../../src/shared.ts"; export { a };\n'], ["supabase/functions/files/index.ts", 'import { a } from "../_shared/b.ts"; a;\n'], ["supabase/functions/other/index.ts", "1;\n"]]) x.commit(BRANCH, file, text);
  x.git("push", "-q", "origin", BRANCH); x.git("branch", "-f", "campaign", BRANCH); const base = x.head(), candidate = x.commit("campaign", "src/shared.ts", "export const a = 2;\n");
  assert.deepEqual(affectedFunctions(x.repo, base, candidate), ["files"]);
  const file = join(x.root, "e.json"), go = functions => { writeFileSync(file, JSON.stringify({ project: "ravweavcfrpiykfgtmbf", files: [], functions })); return release({ ...x.options, include: ["campaign"], migrationsVerified: file }, x.tools); };
  await assert.rejects(go([]), /files is neither deployed/); await assert.rejects(go([{ name: "files", deployed: true, commit: base }]), /neither deployed/); await assert.rejects(go([{ name: "files", notNeeded: "no" }]), /neither deployed/);
  assert.equal(x.head(), base); await go([{ name: "files", deployed: true, commit: candidate }]); assert.equal(x.head(), candidate);
});
test("the state of a function is read from Development only and an unclear answer stops", async () => {
  const seen = [], get = body => async (url, options) => { seen.push([url, options.method ?? "GET"]); return { status: 200, json: async () => body }; };
  assert.deepEqual(await functionState("voiceup-campaign-assets", "t", get({ slug: "voiceup-campaign-assets", status: "ACTIVE", version: 3, verify_jwt: false })), { name: "voiceup-campaign-assets", status: "ACTIVE", version: 3, verifyJwt: false });
  assert.deepEqual(seen, [["https://api.supabase.com/v1/projects/ravweavcfrpiykfgtmbf/functions/voiceup-campaign-assets", "GET"]]);
  await assert.rejects(functionState("voiceup-campaign-assets", "t", get({ slug: "voiceup-campaign-assets", version: 3 })), /could not be read/); await assert.rejects(functionState("../x", "t"), /not a function name/);
  await assert.rejects(functionState("voiceup-campaign-assets", "t", async () => ({ status: 404 })), /not deployed/);
});
test("the migration step adds one file with its ledger row, once, after its predecessor, and refuses changed files and Production", t => {
  const x = repository(t), base = x.head(); let tip = x.commit("campaign", "supabase/migrations/20270101010000_new.sql", table);
  const [item] = plan({ repo: x.repo, base, candidate: tip }), sql = applySql(item, "20261230220000");
  assert.equal(sql.match(/^begin;$/gm).length, 1); assert.equal(sql.match(/^commit;$/gm).length, 1);
  assert.match(sql, /20261230220000[\s\S]*already recorded[\s\S]*create table public\.voiceup_new[\s\S]*insert into supabase_migrations\.schema_migrations/);
  assert.match(verifySql([item]), /begin read only;[\s\S]*relrowsecurity and not has_table_privilege\('anon'[\s\S]*rollback;/);
  const changed = x.commit("campaign", "supabase/migrations/20270101010000_new.sql", table + "--\n");
  assert.throws(() => plan({ repo: x.repo, base: tip, candidate: changed }), /was changed/);
  tip = x.commit("engine", "supabase/migrations/20270102010000_bad.sql", table.replace("id int", "x text default 'seseeabxmnsrhghthemd'"));
  assert.throws(() => plan({ repo: x.repo, base, candidate: tip }), /Production/);
});

test("a build for a wrong project, branch or database fails, so a host keeps what it has", () => {
  const sha = "a".repeat(40), dev = { VITE_SUPABASE_URL: "https://ravweavcfrpiykfgtmbf.supabase.co" }, live = { VITE_SUPABASE_URL: "https://seseeabxmnsrhghthemd.supabase.co" };
  const vercel = { VERCEL: "1", VERCEL_PROJECT_NAME: "voiceup-development", VERCEL_GIT_COMMIT_REF: "development/voiceup-master", VERCEL_GIT_COMMIT_SHA: sha }, online = { ...vercel, VERCEL_PROJECT_NAME: "voiceup-online" };
  const pages = { CF_PAGES: "1", CF_PAGES_BRANCH: "development/voiceup-master", CF_PAGES_COMMIT_SHA: sha, CF_PAGES_URL: "https://1a2b.voiceup-staging.pages.dev" };
  assert.equal(assertBuildTarget({ ...dev }), "local"); assert.equal(assertBuildTarget({}), "local");
  assert.equal(assertBuildTarget({ ...dev, ...vercel }), "development"); assert.equal(assertBuildTarget({ ...dev, ...pages }), "development");
  for (const wrong of [
    { ...live, ...online }, { ...dev, ...online }, { ...live, ...vercel }, { ...vercel }, { ...live, ...pages }, { ...pages }, { ...live }, { ...live, VOICEUP_RELEASE_COMMIT: sha },
    { ...live, ...online, VOICEUP_PRODUCTION_RELEASE: sha }, { ...live, ...online, VERCEL_GIT_COMMIT_REF: "main" }, { ...live, ...online, VERCEL_GIT_COMMIT_REF: "main", VOICEUP_PRODUCTION_RELEASE: "b".repeat(40) }, { ...live, ...online, VERCEL_GIT_COMMIT_REF: "main", VOICEUP_PRODUCTION_RELEASE: "true" },
    { ...dev, ...vercel, VERCEL_PROJECT_NAME: "another" }, { ...dev, ...pages, CF_PAGES_URL: "https://voiceup-live.pages.dev" }, { ...dev, ...pages, CF_PAGES_BRANCH: "main" }, { ...dev, ...vercel, VITE_OTHER: live.VITE_SUPABASE_URL }, { ...dev, ...vercel, SUPABASE_URL: live.VITE_SUPABASE_URL }
  ]) assert.throws(() => assertBuildTarget(wrong), /NOTHING IS DEPLOYED/, JSON.stringify(wrong));
  assert.equal(assertBuildTarget({ ...live, ...online, VERCEL_GIT_COMMIT_REF: "main", VOICEUP_PRODUCTION_RELEASE: sha }), "production", "its own, named release");
  assert.match(readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8"), /plugins: \[hostingGuard,/);
});

test("the push target is this repository and nothing else", t => {
  const x = repository(t); assert.equal(pushTarget(x.repo), "folder");
  for (const url of ["https://github.com/Pintu526/VoiceupOnline.git", "git@github.com:Pintu526/VoiceupOnline.git"]) { x.git("remote", "set-url", "origin", url); assert.equal(pushTarget(x.repo), "github"); }
  for (const url of ["https://github.com/Pintu526/VoiceupOnline-live.git", "https://github.com/other/VoiceupOnline.git", "https://evil.test/Pintu526/VoiceupOnline.git", "https://github.com.evil.test/Pintu526/VoiceupOnline"]) { x.git("remote", "set-url", "origin", url); assert.throws(() => pushTarget(x.repo), /Nothing was pushed/, url); }
  x.git("remote", "set-url", "origin", "https://github.com/Pintu526/VoiceupOnline.git"); x.git("remote", "set-url", "--add", "--push", "origin", "https://github.com/Pintu526/VoiceupOnline.git"); x.git("remote", "set-url", "--add", "--push", "origin", "https://other.test/x.git");
  assert.throws(() => pushTarget(x.repo), /more than one/);
});
test("nothing is pushed unless Production is known, skipped the last push, is unchanged, and the release carries the build guard", async t => {
  const x = repository(t), base = x.head(); x.commit("campaign", "scripts/release-guard/hosting-guard.mjs", "//\n"); x.commit("campaign", "vite.config.ts", "assertBuildTarget\n"); x.commit("engine", "e.txt", "e\n");
  const seen = { deployment: 1, commit: "c", deployedAt: "d", main: "m", liveSha256: "l" }, skipped = { vercel: true, cloudflare: true, productionSkipped: true };
  const go = (include, tools, home) => release({ ...x.options, home: join(x.root, home), include: [include] }, { ...x.tools, target: () => "github", production: async () => seen, records: async () => skipped, ...tools });
  await assert.rejects(go("campaign", { production: async () => { throw new Error("offline"); } }, "h1"), /could not be read[\s\S]*Nothing was pushed/);
  await assert.rejects(go("campaign", { records: async () => ({ ...skipped, productionSkipped: false }) }, "h2"), /no longer protects Production/);
  await assert.rejects(go("campaign", { records: async () => ({ ...skipped, productionSkipped: null }) }, "h3"), /could not be read whether Production skipped/);
  await assert.rejects(go("engine", {}, "h4"), /no build guard/);
  let calls = 0; await assert.rejects(go("campaign", { production: async () => ({ ...seen, deployment: ++calls }) }, "h5"), /changed while this release was prepared/);
  assert.equal(x.head(), base);
  const local = join(x.root, "local"); x.git("worktree", "add", "-q", "-b", "local", local, base);
  const report = await release({ ...x.options, home: join(x.root, "h6"), include: ["campaign"], local }, { ...x.tools, target: () => "github", production: async () => seen });
  assert.equal(report.status, "ALL FOUR MATCH"); assert.equal(report.production.state, "UNCHANGED"); assert.deepEqual(report.production.before, seen);
  await assert.rejects(release({ ...x.options, home: join(x.root, "h6"), resume: report.commit, local }, { ...x.tools, target: () => "github", production: async () => ({ ...seen, liveSha256: "other" }) }), /PRODUCTION IS NOT THE SAME/);
});
test("Production is read from Vercel's record at GitHub and from the live page, and an unreadable answer is not a pass", async t => {
  const x = repository(t), get = async url => String(url).includes("api.github.com") ? { ok: true, json: async () => [{ id: 7, sha: "s", created_at: "t" }] } : { ok: true, arrayBuffer: async () => new TextEncoder().encode("live").buffer };
  const found = await productionReference(x.repo, get); assert.equal(found.deployment, 7); assert.match(found.liveSha256, /^[a-f0-9]{64}$/);
  await assert.rejects(productionReference(x.repo, async () => ({ ok: false, status: 403 })), /403/);
  await assert.rejects(productionReference(x.repo, async url => String(url).includes("api.github.com") ? { ok: true, json: async () => [] } : get(url)), /no Production deployment/);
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
  await assert.rejects(release({ ...x.options, resume: first.commit }, { ...x.tools, records: async () => ({ vercel: true, cloudflare: true, productionSkipped: false }) }), /voiceup-online did not skip this commit/);
});
