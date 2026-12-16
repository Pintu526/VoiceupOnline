// Regression: Supabase grants EXECUTE on every new public function to anon, authenticated and service_role.
// The bootstrap reproduces that default; the migrations must then remove service_role (and the others) from internal
// helpers while keeping the intended entry points callable.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createFixture } from "./support/pncDbFixture.mjs";

const fx = await createFixture();
const skip = fx ? false : "PGlite not installed (set PGLITE_DIR). Grants NOT verified.";
const INTERNAL = ["voiceup_pnc_resolve", "voiceup_pnc_scope", "voiceup_pnc_scoped_supporter_ids", "voiceup_pnc_process_chunk", "voiceup_pnc_validate_selection",
  "voiceup_pnc_channel_consent", "voiceup_pp_own_supporter", "voiceup_pnc_geo_match", "voiceup_pnc_outbox_category", "voiceup_render_participant_services_message"];
const SERVICE_ENTRY = ["voiceup_prepare_participant_delivery", "voiceup_record_participant_opt_out_by_destination", "voiceup_prepare_participant_test_delivery",
  "voiceup_record_participant_test_outcome", "voiceup_recover_abandoned_participant_deliveries", "voiceup_list_queued_participant_deliveries", "voiceup_record_participant_delivery_outcome"];
const AUTH_API = ["voiceup_participant_notification_preview", "voiceup_queue_participant_notifications", "voiceup_get_my_participation_profile", "voiceup_save_my_participation_profile"];

const can = async (role, fn) => (await fx.sql(
  "SELECT bool_or(has_function_privilege($1, p.oid, 'EXECUTE')) AS ok, count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=$2", [role, fn]))[0];

test("the test database really reproduces Supabase default grants (a fresh helper is executable by service_role)", { skip }, async () => {
  await fx.sql("CREATE FUNCTION public.zz_default_grant_probe() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$");
  assert.equal((await can("service_role", "zz_default_grant_probe")).ok, true);
  assert.equal((await can("anon", "zz_default_grant_probe")).ok, true);
  await fx.sql("DROP FUNCTION public.zz_default_grant_probe()");
});

test("internal helpers are not executable by anon, authenticated or service_role", { skip }, async () => {
  for (const fn of INTERNAL) for (const role of ["anon", "authenticated", "service_role"]) {
    const r = await can(role, fn);
    assert.ok(r.n >= 1, `${fn} exists`);
    assert.equal(r.ok, false, `${role} must not execute ${fn}`);
  }
});

test("service entry points stay service_role-only and authenticated APIs stay authenticated-only", { skip }, async () => {
  for (const fn of SERVICE_ENTRY) {
    assert.equal((await can("service_role", fn)).ok, true, `service_role executes ${fn}`);
    assert.equal((await can("anon", fn)).ok, false, `anon blocked from ${fn}`);
    assert.equal((await can("authenticated", fn)).ok, false, `authenticated blocked from ${fn}`);
  }
  for (const fn of AUTH_API) {
    assert.equal((await can("authenticated", fn)).ok, true, `authenticated executes ${fn}`);
    assert.equal((await can("anon", fn)).ok, false, `anon blocked from ${fn}`);
  }
});

test("SECURITY DEFINER callers keep working: an authenticated preview still resolves through the internal helpers", { skip }, async () => {
  // Calling the real API as `authenticated` must reach voiceup_pnc_* internally. A permission error here would mean a
  // helper's owner-level access had been lost; an authorization/validation error is fine (it proves the helper ran).
  const err = await fx.rpc("authenticated", "00000000-0000-0000-0000-0000000000a9", "voiceup_participant_notification_preview",
    { p_workspace_id: "w1", p_campaign_id: "c1", p_selection: { mode: "all" }, p_channel: "sms" }).then(() => null, (e) => e);
  if (err) assert.doesNotMatch(String(err.message), /permission denied for function voiceup_(pnc|pp|render)/);
});

test("every internal helper's revoke names service_role in its migration", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const sql = readdirSync(dir).filter((f) => /^20261216/.test(f)).map((f) => readFileSync(new URL(f, dir), "utf8")).join("\n");
  for (const fn of INTERNAL) assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM public, anon, authenticated, service_role;`, "i"), fn);
});
