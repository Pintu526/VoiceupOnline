import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const workspace = resolve(import.meta.dirname, "..");
const snapshot = resolve(process.argv[2] ?? "");
const output = resolve(process.argv[3] ?? join(workspace, "release-packages/package-a-resume-20261207"));
const relativeOutput = output.slice(workspace.length + 1);
if (!process.argv[2] || !output.startsWith(`${workspace}\\`) || !relativeOutput.startsWith("release-packages\\")) {
  throw new Error("Provide a resume snapshot and an output under this workspace's release-packages directory.");
}
const normalize = value => value.replace(/\r\n/g, "\n");
const baselinePatch = normalize(readFileSync(join(snapshot, "tracked.patch"), "utf8"));
const baselineHead = readFileSync(join(snapshot, "HEAD.txt"), "utf8").replace(/^\uFEFF/, "").trim();

function git(args, cwd = workspace) {
  return spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

if (git(["rev-parse", "HEAD"]).stdout.trim() !== baselineHead) throw new Error("HEAD changed since the resume snapshot.");
const sections = new Map(baselinePatch.split(/(?=^diff --git )/m).filter(Boolean).map(section => {
  const match = section.match(/^diff --git a\/(.+) b\/\1\n/);
  if (!match) throw new Error("Unsupported snapshot patch path.");
  return [match[1], section];
}));

function baselineText(path) {
  const untracked = join(snapshot, "untracked", path);
  if (existsSync(untracked)) return normalize(readFileSync(untracked, "utf8"));
  const original = git(["show", `${baselineHead}:${path}`]);
  if (original.status !== 0) return null;
  const text = normalize(original.stdout);
  const section = sections.get(path);
  if (!section) return text;
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  const result = [];
  let cursor = 0;
  const patchLines = section.split("\n");
  for (let index = 0; index < patchLines.length; index++) {
    const header = patchLines[index].match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (!header) continue;
    const start = Number(header[1]) === 0 ? 0 : Number(header[1]) - 1;
    if (start < cursor) throw new Error(`Overlapping snapshot hunks: ${path}`);
    result.push(...lines.slice(cursor, start));
    cursor = start;
    let oldCount = 0;
    let newCount = 0;
    while (index + 1 < patchLines.length && !patchLines[index + 1].startsWith("@@")) {
      const line = patchLines[++index];
      if (line.startsWith("\\")) continue;
      if (line === "") break;
      const prefix = line[0];
      if (![" ", "-", "+"].includes(prefix)) throw new Error(`Unsupported snapshot hunk: ${path}`);
      if (prefix !== "+") {
        if (lines[cursor] !== line.slice(1)) throw new Error(`Snapshot hunk mismatch: ${path}:${cursor + 1}`);
        cursor++;
        oldCount++;
      }
      if (prefix !== "-") {
        result.push(line.slice(1));
        newCount++;
      }
    }
    if (oldCount !== Number(header[2] ?? 1) || newCount !== Number(header[4] ?? 1)) {
      throw new Error(`Snapshot hunk line count mismatch: ${path}`);
    }
    if (patchLines[index + 1]?.startsWith("@@")) continue;
  }
  result.push(...lines.slice(cursor));
  return `${result.join("\n")}\n`;
}

const protectedPaths = ["src/paperScanCapture.ts", "src/scanApproval.ts", "src/pages/app/ScansTab.tsx", "tests/paperSignatureWorkflow.test.mjs"];
const protectedHashes = {};
for (const path of protectedPaths) {
  const baseline = baselineText(path);
  const current = readFileSync(join(workspace, path));
  if (baseline === null || normalize(current.toString("utf8")) !== baseline) throw new Error(`Parked file changed since resume: ${path}`);
  protectedHashes[path] = createHash("sha256").update(current).digest("hex");
}

const paths = [
  "src/accountAccess.ts", "src/components/AccountLoginIdentifiers.tsx", "src/components/CampaignInlineAuthPanel.tsx",
  "src/pages/PublicCampaignPage.tsx", "src/pages/VoiceupAccountPage.tsx", "src/pages/VoiceupLoginPage.tsx", "src/supporterAuth.ts",
  "supabase/functions/voiceup-universal-identity/index.ts",
  "supabase/functions/voiceup-universal-identity/logic.ts",
  "supabase/migrations/20261207030000_package_a_mobile_account_access.sql",
  "tests/universalIdentityPackageA.test.mjs", "tests/packageAMobileAccessMigration.test.mjs",
  "docs/PACKAGE_A_CONTINUATION_CHECKPOINT.md", "scripts/package-a-handoff.mjs"
];
mkdirSync(output, { recursive: true });
let combinedPatch = "";
const files = [];
for (const path of paths) {
  if (/topicwise|paper/i.test(path)) throw new Error("Protected content cannot enter the resumed patch.");
  const before = baselineText(path);
  const after = normalize(readFileSync(join(workspace, path), "utf8"));
  if (before === after) continue;
  const afterPath = join(output, "after", path);
  mkdirSync(dirname(afterPath), { recursive: true });
  writeFileSync(afterPath, after);
  if (before === null) {
    const lines = after.split("\n");
    if (after.endsWith("\n")) lines.pop();
    combinedPatch += `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(line => `+${line}`).join("\n")}\n`;
  } else {
    const beforePath = join(output, "before", path);
    mkdirSync(dirname(beforePath), { recursive: true });
    writeFileSync(beforePath, before);
    const diff = git(["diff", "--no-index", "--binary", "--", `before/${path}`, `after/${path}`], output);
    if (diff.status !== 1) throw new Error(`Could not package ${path}: ${diff.stderr}`);
    combinedPatch += diff.stdout.replaceAll("a/before/", "a/").replaceAll("b/after/", "b/");
  }
  files.push({ path, existedBeforeResume: before !== null, beforeSha256: before === null ? null : createHash("sha256").update(before).digest("hex"), afterSha256: createHash("sha256").update(after).digest("hex") });
}
const patchPath = join(output, "package-a-resume.patch");
writeFileSync(patchPath, combinedPatch);
const reverseCheck = git(["apply", "--reverse", "--check", "--", patchPath]);
if (reverseCheck.status !== 0) throw new Error(`Incremental patch reverse check failed: ${reverseCheck.stderr}`);
writeFileSync(join(output, "manifest.json"), JSON.stringify({ baselineHead, snapshot, files, protectedHashes, reverseCheck: "passed", normalization: "Git text patches use LF", databaseExecuted: false, deployed: false }, null, 2) + "\n");
writeFileSync(join(output, "RESTORE.txt"), [
  "This patch includes only changes made during the resumed Package A execution.",
  "The before/ copies reconstruct the resume baseline, including prior uncommitted corrections.",
  "No environment files or credentials are included. SQL is prepared only.",
  "Before reversing, preserve any edits made after this handoff and review the patch.",
  `From ${workspace}:`,
  `git apply --reverse --check \"${patchPath}\"`,
  `git apply --reverse \"${patchPath}\"`,
  "The reverse check was executed; the reversal itself was not executed."
].join("\n") + "\n");
console.log(JSON.stringify({ patchPath, changedFiles: files.length, reverseCheck: "passed", protectedFilesUnchanged: protectedPaths }, null, 2));
