// Builds the folder that a separate Cloudflare Pages project serves: the site against VoiceUp DEVELOPMENT, and nothing else. It uploads nothing.
//   PowerShell:  $env:VITE_SUPABASE_URL = "https://ravweavcfrpiykfgtmbf.supabase.co"; $env:VITE_SUPABASE_ANON_KEY = "<the public anon or publishable key>"
//                node scripts/engine/pages-package.mjs <empty output folder>
// It refuses Production, a service or secret key, and any setting that must not be in a browser. No .env file is read.
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEV_PROJECT_REF, PRODUCTION_PROJECT_REF } from "./dev-connection.mjs";

/** The two public values, or an error that never repeats them. */
export function checkPublicSettings(env) {
  const url = env.VITE_SUPABASE_URL ?? "", key = env.VITE_SUPABASE_ANON_KEY ?? "";
  if (url.includes(PRODUCTION_PROJECT_REF)) throw new Error("VITE_SUPABASE_URL is Production. Refusing: Development only.");
  if (url.replace(/\/$/, "") !== `https://${DEV_PROJECT_REF}.supabase.co`) throw new Error(`VITE_SUPABASE_URL must be https://${DEV_PROJECT_REF}.supabase.co`);
  if (/^sb_secret_/.test(key)) throw new Error("VITE_SUPABASE_ANON_KEY is a secret key. Refusing: only the public key belongs in a browser.");
  if (!/^sb_publishable_[\w-]{10,}$/.test(key)) {
    let claims; try { claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString("utf8")); } catch { throw new Error("VITE_SUPABASE_ANON_KEY is neither a publishable key nor an anon key."); }
    if (claims.role !== "anon") throw new Error("VITE_SUPABASE_ANON_KEY is not the public anon key. Refusing.");
    if (claims.ref !== DEV_PROJECT_REF) throw new Error("VITE_SUPABASE_ANON_KEY belongs to another project. Refusing.");
  }
  const more = Object.keys(env).filter((k) => k.startsWith("VITE_") && k !== "VITE_SUPABASE_URL" && k !== "VITE_SUPABASE_ANON_KEY" && env[k]);
  if (more.length) throw new Error(`Clear these first, they would go into the pages: ${more.join(", ")}`);
  return { url: url.replace(/\/$/, ""), key };
}

const files = (dir, at = "") => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(dir, join(at, e.name)) : [join(at, e.name)]);
/** Looks through what was built. Returns the problems found. */
export function inspectBuild(dir, url) {
  const list = files(dir), problems = []; let dev = false;
  if (list.length > 20000) problems.push(`${list.length} files; the free plan takes 20000`);
  for (const f of list) {
    if (statSync(join(dir, f)).size > 25 * 1024 * 1024) problems.push(`${f} is over 25 MB`);
    if (!/\.(js|mjs|html|css|json|map|txt)$/.test(f)) continue; const text = readFileSync(join(dir, f), "latin1");
    if (text.includes(url)) dev = true; if (text.includes(PRODUCTION_PROJECT_REF)) problems.push(`${f} names Production`); if (/sb_secret_[\w-]{10}/.test(text)) problems.push(`${f} holds a secret key`);
    for (const [, body] of text.matchAll(/eyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g)) { try { if (JSON.parse(Buffer.from(body, "base64url").toString("utf8")).role === "service_role") problems.push(`${f} holds a service key`); } catch { /* not a token */ } }
  }
  for (const need of ["index.html", "engine-shell.html", "_redirects", "_headers"]) if (!existsSync(join(dir, need))) problems.push(`${need} is missing`);
  if (!dev) problems.push("the Development address is not in the pages");
  return { files: list.length, bytes: list.reduce((s, f) => s + statSync(join(dir, f)).size, 0), problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const out = process.argv[2] && resolve(process.argv[2]); if (!out) throw new Error("Say which empty folder to build into.");
    if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty. Choose a new folder; nothing is deleted here.`);
    const { url } = checkPublicSettings(process.env), { build } = await import("vite");
    await build({ envDir: mkdtempSync(join(tmpdir(), "voiceup-no-env-")), logLevel: "warn", build: { outDir: out, emptyOutDir: false } });
    // A rehearsal address: search engines stay out.
    appendFileSync(join(out, "_headers"), "\n/*\n  X-Robots-Tag: noindex, nofollow\n"); writeFileSync(join(out, "robots.txt"), "User-agent: *\nDisallow: /\n");
    const found = inspectBuild(out, url); if (found.problems.length) throw new Error(`Do not upload this folder:\n  ${found.problems.join("\n  ")}`);
    console.log(`Ready: ${found.files} files, ${(found.bytes / 1048576).toFixed(0)} MB, Development only, no secret found.\nUpload to a SEPARATE Pages project, never voiceup-staging:\n  npx wrangler pages project create voiceup-engine-staging --production-branch main\n  npx wrangler pages deploy "${out}" --project-name voiceup-engine-staging --branch main`);
  } catch (error) { console.error(error.message); process.exit(1); }
}
