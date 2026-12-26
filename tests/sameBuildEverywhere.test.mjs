import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const config = readFileSync("vite.config.ts", "utf8"), prefixes = [...config.match(/envPrefix: \[(.*?)\]/)[1].matchAll(/"(.*?)"/g)].map((m) => m[1]);

test("a host's own entries never reach the browser", () => {
  for (const name of ["VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME", "VITE_VERCEL_PROJECT_ID", "VERCEL_OIDC_TOKEN", "CF_PAGES_COMMIT_SHA"]) assert.ok(!prefixes.some((p) => name.startsWith(p)), name);
});

test("every setting that the program reads is let through", () => {
  const read = new Set(), look = (folder) => { for (const e of readdirSync(folder, { withFileTypes: true })) { const path = `${folder}/${e.name}`; if (e.isDirectory()) look(path); else if (/\.(ts|tsx)$/.test(e.name)) for (const m of readFileSync(path, "utf8").matchAll(/\bVITE_[A-Z0-9_]+/g)) read.add(m[0]); } };
  look("src"); assert.ok(read.has("VITE_SUPABASE_URL"));
  for (const name of read) assert.ok(prefixes.some((p) => name.startsWith(p)), name);
});
