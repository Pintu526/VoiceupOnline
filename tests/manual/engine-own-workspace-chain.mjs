// The workspace from Engine on the REAL chain: supabase-schema.sql and every migration of this repository, in order, in an in-memory
// PGlite database (PGLITE_DIR). No stand-in for the function that writes workspaces, its registry, history or triggers.
// Run: PGLITE_DIR=<folder with @electric-sql/pglite> node --experimental-strip-types tests/manual/engine-own-workspace-chain.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { startFullChain } from "../support/fullChainDb.mjs";
const root = fileURLToPath(new URL("../../supabase/", import.meta.url));
const raw = await startFullChain();
assert.ok(raw, "PGLITE_DIR is required for the full-chain workspace check");
const rawCount = (await raw.all("select count(*)::int n from supabase_migrations.schema_migrations"))[0].n;
console.log(`raw migrations applied: ${rawCount}; exceptions: ${raw.notApplied.length}`);
for (const failure of raw.notApplied) console.log(`  ${failure.name} :: ${failure.message}`);
const { db } = raw;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, one = async (sql, args = []) => (await db.query(sql, args)).rows;
const as = async (role, id, sql, args = []) => { await db.exec(`reset role; set request.jwt.claim.sub = '${id ?? ""}'; set request.jwt.claim.role = '${role}'; set role ${role};`); try { return (await db.query(sql, args)).rows; } finally { await db.exec("reset role; set request.jwt.claim.sub = ''; set request.jwt.claim.role = '';"); } };
const signUp = async (n, email, confirmed = true) => { await one("insert into auth.users(id, email, email_confirmed_at, aud, role) values ($1, $2, $3, 'authenticated', 'authenticated')", [uuid(n), email, confirmed ? new Date() : null]); return uuid(n); };
const say = (text) => console.log("ok  " + text);
assert.equal((await one("select 1 from supabase_migrations.schema_migrations where version = '20261228132500'")).length, 1, "the new migration applies on the real chain");
const asha = await signUp(1, "asha@example.test"), other = await signUp(2, "other@example.test"), late = await signUp(3, "late@example.test", false);
assert.equal((await one("select 1 from public.voiceup_accounts where auth_user_id = $1 and status = 'active'", [asha])).length, 1); say("signing up makes the VoiceUp account by itself (existing trigger)");
const first = (await as("authenticated", asha, "select public.voiceup_engine_start_workspace('Asha Crafts') r"))[0].r; assert.equal(first.created, true);
const again = (await as("authenticated", asha, "select public.voiceup_engine_start_workspace('Asha Crafts') r"))[0].r; assert.deepEqual(again, { workspaceId: first.workspaceId, created: false }); say("the real commit function makes the workspace once, without a campaign");
const [row] = await one("select data from public.voiceup_workspaces where id = $1", [first.workspaceId]); assert.deepEqual(row.data.campaigns, []); assert.equal(row.data.organization.subscriptionStatus, "Suspended");
for (const t of ["voiceup_public_campaign_index", "voiceup_campaign_identity_registry", "voiceup_campaign_configuration_history"]) assert.equal((await one(`select 1 from public.${t}`)).length, 0, t); say("no public campaign, no campaign identity and no campaign history exist");
await assert.rejects(as("authenticated", late, "select public.voiceup_engine_start_workspace('Late') r"), /contact_not_confirmed/); await assert.rejects(as("anon", null, "select public.voiceup_engine_start_workspace('No') r"), /permission denied/); say("an unconfirmed e-mail and a visitor are refused");
assert.deepEqual((await as("authenticated", asha, "select workspace_id, role from public.voiceup_workspace_members where user_id = $1 and active", [asha])).map((m) => m.role), ["workspace_admin"]); assert.equal((await as("authenticated", other, "select 1 from public.voiceup_workspace_members where workspace_id = $1", [first.workspaceId])).length, 0);
assert.equal((await as("authenticated", other, "select 1 from public.voiceup_workspaces where id = $1", [first.workspaceId])).length, 0); say("the administrator reads the membership under the real row rules; somebody else reads nothing");
const { createHash } = await import("node:crypto"), start = `workspace-onboarding-${createHash("sha256").update(`voiceup-onboarding:${asha}`).digest("hex").slice(0, 32)}`;
const state = { campaigns: [{ id: "campaign-1", slug: "clean-river", title: "Clean river", status: "Draft", workspaceId: start }], signers: [], organization: { id: "org-start", name: "Asha", plan: "Free Trial", subscriptionStatus: "Trial" } };
await as("service_role", null, "select public.voiceup_commit_workspace_state_v2($1, null, '{}', $2, '[]', true, $3, 'trial_onboarding')", [start, JSON.stringify(state), asha]);
assert.equal((await one("select data -> 'campaigns' -> 0 ->> 'slug' s from public.voiceup_workspaces where id = $1", [start]))[0].s, "clean-river"); assert.deepEqual((await one("select data from public.voiceup_workspaces where id = $1", [first.workspaceId]))[0].data.campaigns, []); say("a campaign started afterwards gets its own workspace, as today; the Engine workspace is untouched");
await db.exec("begin; " + fs.readFileSync(root + "rollbacks/20261228132500_engine_own_workspace.rollback.sql", "utf8").replace("begin;", "").replace(/commit;\s*$/, "") + " rollback;"); say("the rollback runs on the real chain");
console.log("PASS"); process.exit();
