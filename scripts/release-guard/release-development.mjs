// The one Development release. It succeeds Captain v1: same checks, plus the shared lock, a certificate for the exact
// commit, and a release that can be resumed without picking up newer source.
//   node release-development.mjs --repo D:/VoiceUp-Integration --owner claude --include <branch> [--include <branch>]
//   node release-development.mjs --repo D:/VoiceUp-Integration --owner claude --resume <commit>
// --dry-run       integrate, certify and stop before the push
// --local <folder>   the CampaignOS workspace that follows the release, forward only
// --native-pg <folder> --pglite <folder>   the database test tools; with them the database suites must run, not skip
// --migrations-verified <file>   evidence, needed when the release contains migrations or Edge Functions (development-migrations.mjs writes it)
// Before the push it proves that the target is this GitHub repository (or a folder, for a rehearsal), that Production did not follow the last
// Development push and that the release carries the build guard; afterwards it proves that Production is the same as before.
// It pushes development/voiceup-master only, never with force, and calls no Production service.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { affectedFunctions } from "./development-migrations.mjs";
import { createReleaseLock, lockDirectory, withReleaseLock } from "./release-lock.mjs";

export const BRANCH = "development/voiceup-master";
const REF = `refs/heads/${BRANCH}`;
const DEV_REF = "ravweavcfrpiykfgtmbf", PROD_REF = "seseeabxmnsrhghthemd";
const HOSTS = { vercel: "https://voiceup-development.vercel.app", cloudflare: "https://voiceup-staging.pages.dev" };
const SHA = /^[a-f0-9]{40}$/;
const sha256 = value => createHash("sha256").update(value).digest("hex");

function git(root, args, { allowFail = false, env } = {}) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 64 << 20, timeout: 180000, windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env } });
  if (result.error) throw result.error;
  if (result.status !== 0 && !allowFail) throw new Error(`git ${args[0]} failed (${result.status}): ${(result.stderr || result.stdout).slice(0, 2000)}`);
  return allowFail ? result : result.stdout.trim();
}
const isAncestor = (root, older, newer) => git(root, ["merge-base", "--is-ancestor", older, newer], { allowFail: true }).status === 0;

/** Where a push really goes. A folder on this computer cannot deploy anything and is allowed for rehearsals. */
export function pushTarget(root) {
  const urls = git(root, ["remote", "get-url", "--push", "--all", "origin"]).split("\n");
  if (urls.length !== 1) throw new Error("origin has more than one push address. Nothing was pushed.");
  if (/^(https:\/\/([^/@]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)Pintu526\/VoiceupOnline(\.git)?\/?$/i.test(urls[0])) return "github";
  if (/^(file:\/\/|\/|[A-Za-z]:[\\/])/.test(urls[0])) return "folder";
  throw new Error("origin is not github.com/Pintu526/VoiceupOnline. Nothing was pushed.");
}

/** What Production is right now, read only: Vercel's own deployment record at GitHub, main, and the bytes that voiceup.live serves. */
export async function productionReference(root, get = fetch) {
  const answer = await get("https://api.github.com/repos/Pintu526/VoiceupOnline/deployments?per_page=1&environment=" + encodeURIComponent("Production – voiceup-online"),
    { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20000) });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  const [latest] = await answer.json();
  if (!latest?.id) throw new Error("GitHub names no Production deployment");
  const page = await get("https://www.voiceup.live/", { cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!page.ok) throw new Error(`voiceup.live answered ${page.status}`);
  return { deployment: latest.id, commit: latest.sha, deployedAt: latest.created_at, main: git(root, ["ls-remote", "--heads", "origin", "refs/heads/main"]).split("\t")[0], liveSha256: sha256(Buffer.from(await page.arrayBuffer())) };
}
const sameProduction = (a, b) => ["deployment", "commit", "main", "liveSha256"].every(key => a[key] === b[key]);

/** Evidence counts only when it names this database, exactly these files and what was found there. */
export function assertMigrationEvidence(root, base, candidate, guarded, file) {
  const migrations = guarded.filter(path => path.startsWith("supabase/migrations/")), functions = affectedFunctions(root, base, candidate), paths = [...migrations, ...functions.map(name => `Edge Function ${name}`)];
  if (!paths.length) return;
  const hold = why => { throw new Error(`HOLD: ${why}. These need a verified Development deployment first (--migrations-verified <evidence file>):\n${paths.join("\n")}`); };
  if (!file || !existsSync(file)) hold("there is no evidence");
  let evidence; try { evidence = JSON.parse(readFileSync(file, "utf8")); } catch { hold("the evidence cannot be read"); }
  if (evidence.project !== DEV_REF) hold("the evidence is not about VoiceUp Development");
  for (const name of functions) {
    const found = evidence.functions?.find(item => item.name === name);
    if (!(found?.deployed === true && found.commit === candidate) && !(typeof found?.notNeeded === "string" && found.notNeeded.trim().length > 20)) hold(`Edge Function ${name} is neither deployed from this commit nor explained`);
  }
  for (const path of migrations) {
    const found = evidence.files?.find(item => item.path === path);
    if (!found || found.verified !== true || found.sha256 !== sha256(git(root, ["show", `${candidate}:${path}`]))) hold(`${path} is not verified in this form`);
  }
}

export function remoteHead(root) {
  const head = git(root, ["ls-remote", "--heads", "origin", REF]).split("\t")[0];
  if (!SHA.test(head)) throw new Error("GitHub Development could not be read.");
  return head;
}

/** Merges every contribution onto the remote head inside Git's object store. No worktree, index or branch moves. */
export function integrate(root, base, contributions) {
  let candidate = base;
  for (const { name, commit } of contributions) {
    if (isAncestor(root, commit, candidate)) continue;
    if (isAncestor(root, candidate, commit)) { candidate = commit; continue; }
    const merged = git(root, ["merge-tree", "--write-tree", candidate, commit], { allowFail: true });
    if (merged.status !== 0) throw new Error(`CONFLICT between ${name} and the release. No branch moved. Merge ${BRANCH} into ${name}, keep both behaviours, test, then release again.\n${merged.stdout.slice(0, 3000)}`);
    candidate = git(root, ["commit-tree", merged.stdout.split(/\r?\n/)[0].trim(), "-p", candidate, "-p", commit, "-m", `Integrate ${name}`]);
  }
  for (const { name, commit } of contributions) if (!isAncestor(root, commit, candidate)) throw new Error(`The release lost ${name}.`);
  if (!isAncestor(root, base, candidate)) throw new Error("The release lost GitHub Development history.");
  return candidate;
}

export function guardedPaths(root, base, candidate) {
  return git(root, ["diff", "--name-only", base, candidate]).split("\n").filter(path =>
    /^(supabase\/(migrations|functions)\/|\.github\/|\.githooks\/|vercel\.json$|wrangler\.|cloudflare\/|public\/_(redirects|headers)$)/.test(path));
}

export function readTap(text) {
  const count = name => Number(text.match(new RegExp(`^# ${name} (\\d+)`, "m"))?.[1] ?? NaN);
  const result = { tests: count("tests"), pass: count("pass"), fail: count("fail"), cancelled: count("cancelled"), skipped: count("skipped") };
  if (!Number.isInteger(result.tests) || result.tests < 1) throw new Error("The regression left no result.");
  return result;
}

function artifactHashes(directory, at = directory) {
  return Object.fromEntries(readdirSync(at, { withFileTypes: true }).flatMap(entry => {
    const path = join(at, entry.name);
    return entry.isDirectory() ? Object.entries(artifactHashes(directory, path)) : [[relative(directory, path).replaceAll("\\", "/"), sha256(readFileSync(path))]];
  }).sort());
}

function inspectArtifact(directory, candidate) {
  const release = JSON.parse(readFileSync(join(directory, "release.json"), "utf8"));
  if (release.commit !== candidate || !release.entries?.length) throw new Error("The build does not identify the release commit.");
  const hashes = artifactHashes(directory);
  let development = false;
  for (const path of Object.keys(hashes)) if (/\.(js|css|html|json|map)$/.test(path)) {
    const text = readFileSync(join(directory, path), "utf8");
    if (text.includes(PROD_REF)) throw new Error(`The build names the Production project: ${path}`);
    development ||= text.includes(DEV_REF);
  }
  if (!development) throw new Error("The build is not connected to Development.");
  return { entries: release.entries, hashes };
}

function command(cwd, log, executable, args, env) {
  return new Promise((done, fail) => {
    const output = openSync(log, "w");
    const windowsNpm = executable === "npm" && process.platform === "win32";
    const child = spawn(windowsNpm ? process.env.ComSpec || "cmd.exe" : executable, windowsNpm ? ["/d", "/s", "/c", `npm.cmd ${args.join(" ")}`] : args,
      { cwd, env, stdio: ["ignore", output, output], windowsHide: true });
    child.on("error", error => { closeSync(output); fail(error); });
    child.on("exit", code => { closeSync(output); done(code ?? 1); });
  });
}

/** Installs, checks, tests and builds the exact commit in its own checkout. Running servers and worktrees are not touched. */
async function certify({ repo, candidate, base, evidence, alive, nativePg, pglite }) {
  // A short folder: with the packages inside, a deep one passes the path limit of Windows.
  const work = join(evidence, "..", "..", "w");
  mkdirSync(work, { recursive: true });
  const checkout = mkdtempSync(join(work, `${candidate.slice(0, 6)}-`));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(VITE_|SUPABASE_|VERCEL_|CF_PAGES|VOICEUP_|GIT_)/i.test(key)));
  Object.assign(env, { CI: "true", VOICEUP_DEPLOYMENT_AUTHORIZED: "false", VOICEUP_RELEASE_COMMIT: candidate });
  for (const [name, folder, module] of [["NATIVE_PG_DIR", nativePg, "embedded-postgres"], ["PGLITE_DIR", pglite, "@electric-sql/pglite"]]) {
    delete env[name];
    if (!folder) continue;
    if (!existsSync(join(folder, "node_modules", module))) throw new Error(`${folder} does not hold ${module}. The database suites would be skipped.`);
    env[name] = folder;
  }
  const exits = {};
  const step = async (name, executable, args) => {
    alive();
    console.log(`  ${name}`);
    exits[name] = await command(checkout, join(evidence, `${name}.log`), executable, args, env);
    if (exits[name] !== 0) throw new Error(`${name} failed (exit ${exits[name]}). See ${join(evidence, `${name}.log`)}`);
  };
  git(repo, ["-c", "core.longpaths=true", "worktree", "add", "--detach", checkout, candidate]);
  try {
    exits.whitespace = git(checkout, ["diff", "--check", base, candidate], { allowFail: true }).status;
    if (exits.whitespace !== 0) throw new Error("git diff --check found whitespace errors.");
    await step("install", "npm", ["ci", "--no-audit", "--no-fund"]);
    await step("typecheck", "npm", ["run", "typecheck"]);
    await step("regression", process.execPath, ["--experimental-strip-types", "--test", "--test-concurrency=1", "--test-reporter=tap", "tests/*.test.mjs"]);
    const regression = readTap(readFileSync(join(evidence, "regression.log"), "utf8"));
    const log = readFileSync(join(evidence, "regression.log"), "utf8");
    regression.databaseSkipped = (log.match(/# SKIP [^\n]*(?:set NATIVE_PG_DIR|PGLITE_DIR)/g) ?? []).length;
    if (nativePg && pglite && regression.databaseSkipped) throw new Error(`${regression.databaseSkipped} database tests were skipped although their tools were named.`);
    if (regression.fail || regression.cancelled) throw new Error(`The regression failed: ${JSON.stringify(regression)}`);
    const settings = join(repo, ".env.local");
    if (!existsSync(settings)) throw new Error(`${settings} is missing. It holds the public Development address and key for the build.`);
    if (readFileSync(settings, "utf8").includes(PROD_REF)) throw new Error(".env.local names the Production project.");
    copyFileSync(settings, join(checkout, ".env.local"));
    await step("build", "npm", ["run", "build"]);
    const artifact = inspectArtifact(join(checkout, "dist"), candidate);
    cpSync(join(checkout, "dist"), join(evidence, "artifact"), { recursive: true });
    // Pages Functions are deployed from the folder beside the artifact.
    if (existsSync(join(checkout, "functions"))) cpSync(join(checkout, "functions"), join(evidence, "functions"), { recursive: true });
    if (git(checkout, ["status", "--porcelain=v1", "--untracked-files=no"])) throw new Error(`The checks changed tracked source:\n${git(checkout, ["status", "--porcelain=v1", "--untracked-files=no"])}`);
    return { commit: candidate, tree: git(repo, ["rev-parse", `${candidate}^{tree}`]), base, exits, regression, artifact, certifiedAt: new Date().toISOString(),
      note: regression.skipped ? `${regression.skipped} skipped tests are not evidence of working behaviour.` : "" };
  } finally {
    // Only this checkout is taken out of the list. The list itself is never pruned: it belongs to the other agents too.
    rmSync(checkout, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
    git(repo, ["worktree", "remove", "--force", checkout], { allowFail: true });
  }
}

/** The marker says what a host claims. Entry files that hash like the certified build prove it. */
export async function inspectHost(host, certificate, get = fetch) {
  try {
    const answer = await get(`${host}/release.json?${Date.now()}`, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
    const release = await answer.json();
    const match = release.commit === certificate.commit;
    const files = [];
    if (match) for (const entry of release.entries) {
      const file = await get(`${host}/${entry}`, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30000) });
      files.push({ entry, same: file.ok && sha256(Buffer.from(await file.arrayBuffer())) === certificate.artifact.hashes[entry] });
    }
    const proven = match && files.length > 0 && files.every(file => file.same);
    return { host, commit: release.commit ?? "unknown", match, identity: proven ? "BYTES MATCH CERTIFIED BUILD" : match ? "MARKER ONLY: built with this host's own settings" : "OTHER COMMIT" };
  } catch (error) { return { host, commit: "unknown", match: false, identity: `NOT READ: ${error.message}` }; }
}

/** What the hosts reported to GitHub about one commit. It is written by Cloudflare and Vercel, not by the build. */
export async function hostingRecords(commit, get = fetch) {
  const read = async path => {
    const answer = await get(`https://api.github.com/repos/Pintu526/VoiceupOnline/commits/${commit}/${path}`, { headers: { Accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(20000) });
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
    return answer.json();
  };
  try {
    const [{ statuses = [] }, { check_runs: runs = [] }] = [await read("status"), await read("check-runs")];
    const vercel = name => statuses.find(item => item.context.endsWith(name));
    const pages = runs.find(run => run.name === "Cloudflare Pages" && run.head_sha === commit);
    const production = vercel("voiceup-online");
    return {
      vercel: vercel("voiceup-development")?.state === "success" && /completed/i.test(vercel("voiceup-development").description),
      cloudflare: pages?.conclusion === "success",
      productionSkipped: !production || /ignored build step|cancell?ed|skipped/i.test(production.description)
    };
  } catch (error) { return { vercel: false, cloudflare: false, productionSkipped: null, error: error.message }; }
}

export async function release(options, { lock = createReleaseLock(), certifyWith = certify, host = inspectHost, records = hostingRecords, production = productionReference, target: whereTo = pushTarget, wait = ms => new Promise(done => setTimeout(done, ms)), attempts = 40 } = {}) {
  const repo = resolve(options.repo), home = options.home ?? join(lockDirectory(), "..", "releases");
  return withReleaseLock(lock, options.owner, options.resume ? `resume ${options.resume}` : "release", async (token, alive) => {
    let base = remoteHead(repo), candidate = options.resume;
    git(repo, ["fetch", "--no-tags", "origin", REF]);
    if (!candidate) {
      if (!options.include?.length) throw new Error("Name at least one branch: --include <branch>.");
      const contributions = options.include.map(name => ({ name, commit: git(repo, ["rev-parse", "--verify", `${name}^{commit}`]) }));
      // The same inputs give the same commit again, so a second run finds its certificate instead of testing anew.
      mkdirSync(home, { recursive: true });
      const plan = join(home, `plan-${sha256(JSON.stringify([base, contributions.map(item => item.commit)])).slice(0, 16)}.txt`);
      const planned = existsSync(plan) ? readFileSync(plan, "utf8").trim() : "";
      candidate = SHA.test(planned) && git(repo, ["cat-file", "-e", `${planned}^{commit}`], { allowFail: true }).status === 0 ? planned : integrate(repo, base, contributions);
      writeFileSync(plan, candidate);
    }
    if (!SHA.test(candidate)) throw new Error("--resume needs the full commit of the interrupted release.");
    const evidence = join(home, candidate), stateFile = join(evidence, "state.json"), certificateFile = join(evidence, "certificate.json");
    const json = file => existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    const write = (file, value) => { writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2)); renameSync(`${file}.tmp`, file); };
    let state = json(stateFile);
    if (!options.resume && base === candidate && state?.stages?.pushed) console.log("This release is already on GitHub. Reading the hosts again.");
    if (options.resume && !state) throw new Error("There is no interrupted release of that commit.");
    mkdirSync(evidence, { recursive: true });
    state ??= { commit: candidate, base, include: options.include, stages: {} };
    const done = (stage, detail = true) => { state.stages[stage] = { at: new Date().toISOString(), detail }; write(stateFile, state); console.log(`${stage}: done`); };
    console.log(`Release ${candidate}\nEvidence ${evidence}`);
    done("integrated", { base });

    const guarded = guardedPaths(repo, state.base, candidate);
    // Certifying is separate from releasing: a dry run needs no database yet.
    if (!options.dryRun) assertMigrationEvidence(repo, state.base, candidate, guarded, options.migrationsVerified);
    let certificate = json(certificateFile);
    if (certificate?.commit !== candidate) {
      certificate = await certifyWith({ repo, candidate, base: state.base, evidence, alive, nativePg: options.nativePg, pglite: options.pglite });
      write(certificateFile, certificate);
    }
    done("certified", certificate.regression);
    if (options.dryRun) return { status: "CERTIFIED, NOT PUSHED", commit: candidate, evidence, certificate };

    alive();
    const target = whereTo(repo);
    base = remoteHead(repo);
    if (target === "github" && !state.production) {
      try { state.production = await production(repo); } catch (error) { throw new Error(`Production could not be read, so it could not be proven unchanged afterwards (${error.message}). Nothing was pushed.`); }
      write(stateFile, state);
    }
    if (base !== candidate) {
      if (base !== state.base) throw new Error(`GitHub Development advanced to ${base} during certification. Nothing was pushed. Release the same branches again: the newer work is merged and the result is tested.`);
      // An ordinary push: GitHub itself refuses it if anyone advanced the branch since that check.
      if (!isAncestor(repo, base, candidate)) throw new Error("The release does not contain GitHub Development.");
      if (target === "github") {
        const last = await records(base);
        if (last.productionSkipped !== true) throw new Error(last.productionSkipped === false
          ? "Vercel's project voiceup-online did not skip the last Development push. Its Ignored Build Step no longer protects Production. Nothing was pushed."
          : "It could not be read whether Production skipped the last Development push. Nothing was pushed.");
        if (git(repo, ["cat-file", "-e", `${candidate}:scripts/release-guard/hosting-guard.mjs`], { allowFail: true }).status !== 0 || !/assertBuildTarget/.test(git(repo, ["show", `${candidate}:vite.config.ts`]))) throw new Error("This release has no build guard for Production. Nothing was pushed.");
        if (!sameProduction(state.production, await production(repo))) throw new Error("Production changed while this release was prepared. Find out why first. Nothing was pushed.");
      }
      git(repo, ["push", "origin", `${candidate}:${REF}`], { env: { VOICEUP_RELEASE_LOCK_TOKEN: token, VOICEUP_RELEASE_HOME: home } });
      if (remoteHead(repo) !== candidate) throw new Error("GitHub did not confirm the pushed commit.");
    }
    done("pushed");

    let hosts = {}, recorded = {};
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      alive();
      hosts = Object.fromEntries(await Promise.all(Object.entries(HOSTS).map(async ([name, url]) => [name, await host(url, certificate)])));
      // GitHub answers 60 questions an hour without an account: ask once a minute, and when both hosts already serve the commit.
      if (attempt % 4 === 0 || Object.values(hosts).every(item => item.match)) recorded = await records(candidate);
      for (const name of Object.keys(hosts)) hosts[name].recordedByHost = recorded[name] === true;
      if (recorded.productionSkipped === false) throw new Error("Vercel's project voiceup-online did not skip this commit. Look at it now. The build guard refuses such a build, and a refused build does not replace the live site.");
      if (Object.values(hosts).every(item => item.match && item.recordedByHost)) break;
      if (attempt + 1 < attempts) await wait(15000);
    }
    const folder = options.local ? resolve(options.local) : repo;
    if (options.local && git(folder, ["rev-parse", "HEAD"]) !== candidate) {
      // Forward only, and never over somebody's unfinished files. The Engine folder is not touched.
      if (git(folder, ["status", "--porcelain=v1", "--untracked-files=no"])) console.log(`${folder} has unfinished changes and stays as it is.`);
      else if (!isAncestor(folder, "HEAD", candidate)) console.log(`${folder} has commits outside this release and stays as it is.`);
      else git(folder, ["merge", "--ff-only", candidate]);
    }
    const local = git(folder, ["rev-parse", "HEAD"]);
    let productionNow = null, productionState = target === "folder" ? "REHEARSAL" : "NOT READ";
    if (target === "github") {
      try { productionNow = await production(repo); productionState = sameProduction(state.production, productionNow) ? "UNCHANGED" : "CHANGED"; } catch { /* stays NOT READ, and the release stays incomplete */ }
      if (productionState === "CHANGED") throw new Error(`PRODUCTION IS NOT THE SAME AS BEFORE THIS RELEASE.\nBefore: ${JSON.stringify(state.production)}\nNow: ${JSON.stringify(productionNow)}`);
    }
    const all = productionState !== "NOT READ" && local === candidate && Object.values(hosts).every(item => item.match && item.recordedByHost);
    const report = { status: all ? "ALL FOUR MATCH" : "INCOMPLETE", commit: candidate, evidence, local, github: remoteHead(repo), hosts, productionBuild: recorded.productionSkipped === true ? "NOT BUILT" : "NOT READ",
      production: { state: productionState, before: state.production ?? null, after: productionNow },
      next: all ? "" : `Deploy the certified files in ${join(evidence, "artifact")} to a host that did not follow, bring ${folder} forward with git merge --ff-only ${candidate}, then run --resume ${candidate}` };
    write(join(evidence, "report.json"), report);
    if (Object.values(hosts).every(item => item.match && item.recordedByHost)) done("hosts", hosts);
    return report;
  });
}

function parse(values) {
  const options = { include: [] };
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] === "--dry-run") options.dryRun = true;
    else if (values[i] === "--include") options.include.push(values[i += 1]);
    else if (values[i] === "--native-pg") options.nativePg = values[i += 1];
    else if (values[i] === "--pglite") options.pglite = values[i += 1];
    else if (values[i] === "--migrations-verified") options.migrationsVerified = values[i += 1];
    else if (["--repo", "--owner", "--resume", "--local"].includes(values[i])) options[values[i].slice(2)] = values[i += 1];
    else throw new Error(`Unknown option ${values[i]}`);
  }
  if (!options.repo || !options.owner) throw new Error("Use: --repo <folder> --owner <name> --include <branch>");
  return options;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const report = await release(parse(process.argv.slice(2)));
    console.log(JSON.stringify({ ...report, certificate: undefined }, null, 2));
    if (report.status === "INCOMPLETE") process.exitCode = 2;
  } catch (error) { console.error(`STOPPED: ${error.message}`); process.exitCode = 1; }
}
