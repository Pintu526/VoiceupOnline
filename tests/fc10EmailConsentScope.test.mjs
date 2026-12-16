import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fc10 = readFileSync(new URL("../supabase/migrations/20261211160000_fc10_communications_and_supporter_activation.sql", import.meta.url), "utf8");
const pnc = readFileSync(new URL("../supabase/migrations/20261216020000_participant_notification_centre.sql", import.meta.url), "utf8");

test("FC10 paper email is a single participation confirmation, honouring paper opt-out", () => {
  const enqueue = fc10.slice(fc10.indexOf("v_has_consent := v_paper_consent AND NOT v_no_ongoing"));
  assert.match(enqueue.slice(0, 300), /WHEN 'email' THEN true/);
  // Only the transactional confirmation template is ever enqueued by FC10; no invite/reminder/promotional template exists there.
  const templates = new Set([...fc10.matchAll(/'(paper_[a-z_]+|participant_[a-z_]+)'\s*\]/g)].map((m) => m[1]));
  for (const t of templates) assert.equal(t, "paper_support_confirmation");
  assert.ok(!/participant_services_/.test(fc10));
});

test("notification centre never treats paper participation as email consent", () => {
  assert.match(pnc, /'emailConsent'/);
  assert.match(pnc, /voiceup_pnc_channel_consent/);
  assert.ok(!/ELSE true END\)/.test(pnc.slice(pnc.indexOf("voiceup_pnc_resolve"))), "no unconditional email consent in the resolver");
});
