import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("application administration assignments remain isolated to server admission paths", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (/\.(ts|sql)$/.test(entry.name) && read(rel).includes("voiceup_application_admin_assignments")) {
        offenders.push(rel);
      }
    }
  };
  walk("supabase");
  assert.deepEqual(offenders.sort(), [
    "supabase/functions/_shared/administrativeSessionAccess.ts",
    "supabase/functions/_shared/applicationAdministrationAccess.ts",
    "supabase/migrations/20261210101500_business_os_application_admin_assignments.sql", "supabase/migrations/20261212010000_adm04_configuration_governance.sql"
  ]);
});

test("legacy campaign administration routes and platform routing remain unchanged", () => {
  const routing = read("src/utils/routing.ts");
  assert.match(routing, /\/\^\\\/admin\\\/\(\[\^\/\]\+\)\\\/\?\$\//);
  assert.match(routing, /export function getIsSaasAdminRoute\(\)/);
  assert.match(read("vercel.json"), /"source": "\/engine\/"/);
  assert.match(read("vercel.json"), /"source": "\/engine\/\(\.\*\)"/);
});
