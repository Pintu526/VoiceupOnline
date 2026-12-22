// Pinned Supabase CLI for the Engine Development deployment (ENG-IR-004). `supabase/cli:latest` failed in a real
// Development deployment and Alpine execution failed; the verified method is the official Linux AMD64 release binary run
// in the Debian-based postgres:17 image. The archive digest is pinned here; it equals both the GitHub release asset digest
// and the release's checksums.txt entry for v2.109.1 (checked 22 Dec 2026).
// Commands (exit 0 ok, 2 usage or missing file, 3 check failed):
//   info                 -> JSON {version, asset, url, sha256}
//   verify <archive>     -> SHA-256 of the file equals the pin
//   check-version        -> stdin (output of `supabase --version`) contains exactly the pinned version
//   verify-project <ref> -> the Management API confirms this exact project for SUPABASE_ACCESS_TOKEN (environment only);
//                           exit 4: not judged (network, service), the token can be kept
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

export const SUPABASE_CLI = Object.freeze({
  version: "2.109.1",
  asset: "supabase_2.109.1_linux_amd64.tar.gz",
  url: "https://github.com/supabase/cli/releases/download/v2.109.1/supabase_2.109.1_linux_amd64.tar.gz",
  sha256: "36d87b7fe6b4bcfe89ac47a4354e526cff22480224de426d7b370f6934556976"
});

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function verifyArchive(path, expected = SUPABASE_CLI.sha256) {
  if (!existsSync(path)) return { ok: false, reason: "missing" };
  const actual = sha256File(path);
  return actual === expected ? { ok: true } : { ok: false, reason: "digest_mismatch" };
}

/** True when the CLI reports exactly the pinned version (update notices and other lines are ignored). */
export function versionMatches(output, version = SUPABASE_CLI.version) {
  return String(output).split(/\r?\n/).some((line) => line.trim().replace(/^v/, "") === version);
}

/** The only project this tool may ever ask about. */
export const DEVELOPMENT_REF = "ravweavcfrpiykfgtmbf";

const problem = (reason, retry, message) => ({ ok: false, reason, retry, message });

/**
 * Read-only check that the access token can read exactly the Development project: GET /v1/projects/<ref>. A token scoped
 * to this project is enough; the account-wide project list is never requested. The token travels only in the request
 * header, to a fixed host, with redirects refused. Messages are fixed texts: neither the token nor an error or response
 * body from the network is ever included. `retry` true means the token was not judged and can be kept.
 */
export async function verifyProject(ref, token, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  if (ref !== DEVELOPMENT_REF) return problem("project_not_allowed", false, "Only the Development project can be checked. No request was made.");
  if (typeof token !== "string" || !/^[\x21-\x7e]+$/.test(token)) {
    return problem("token_invalid", false, "The access token is empty or contains spaces or line breaks. No request was made.");
  }
  let response;
  let project;
  try {
    response = await fetchImpl(`https://api.supabase.com/v1/projects/${DEVELOPMENT_REF}`, {
      method: "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }
    });
    if (response.status === 200) project = JSON.parse(await response.text());
  } catch {
    return response ? problem("unexpected_response", true, "The Supabase Management API sent an unreadable answer. Run the same command again.")
      : problem("network", true, "Could not reach the Supabase Management API (api.supabase.com). Check the network and run the same command again.");
  }
  if (response.status === 401) return problem("unauthorized", false, "The access token was rejected (HTTP 401): it is invalid, expired or revoked.");
  if (response.status === 403) return problem("forbidden", false, "The access token has no read access to the Development project (HTTP 403). Use a token scoped to this project.");
  if (response.status === 404) return problem("not_found", false, "The Development project was not found with this access token (HTTP 404).");
  if (response.status !== 200) return problem("unavailable", true, `The Supabase Management API answered HTTP ${response.status}. Run the same command again.`);
  const ids = [project?.id, project?.ref].filter((v) => v !== undefined);
  if (project?.id === undefined || ids.some((v) => v !== DEVELOPMENT_REF)) {
    return problem("wrong_project", false, "The Supabase Management API returned a different project identity.");
  }
  return { ok: true };
}

const readStdin = () => { try { return readFileSync(0, "utf8"); } catch { return ""; } };

if (process.argv[1]?.endsWith("supabase-cli.mjs")) {
  const [command, arg] = process.argv.slice(2);
  if (command === "info") process.stdout.write(JSON.stringify(SUPABASE_CLI));
  else if (command === "verify") {
    if (!arg) process.exit(2);
    const result = verifyArchive(arg);
    if (!result.ok) { process.stderr.write(`Supabase CLI archive ${result.reason === "missing" ? "not found" : "failed the SHA-256 check"}.\n`); process.exit(result.reason === "missing" ? 2 : 3); }
  } else if (command === "check-version") {
    if (!versionMatches(readStdin())) { process.stderr.write(`Supabase CLI is not version ${SUPABASE_CLI.version}.\n`); process.exit(3); }
  } else if (command === "verify-project") {
    const result = await verifyProject(arg, process.env.SUPABASE_ACCESS_TOKEN);
    // exitCode, not exit(): a forced exit right after a request can crash Node on Windows.
    if (!result.ok) { process.stderr.write(`${result.message}\n`); process.exitCode = result.retry ? 4 : 3; }
  } else process.exit(2);
}
