import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { hasSubmittedSigner } from "../supabase/functions/voiceup-public-signing/logic.ts";

test("submit requires a successful signer response and rejects older neutral receipts", () => {
  for (const result of [null, {}, { ok: true }, { ok: false, signer: { id: "one" } },
    { ok: true, signer: { id: "" } }, { ok: true, signer: { id: " " } },
    { ok: true, outcome: "screen_submission_received", signer: { id: "one" } }]) {
    assert.equal(hasSubmittedSigner(result), false);
  }
  assert.equal(hasSubmittedSigner({ ok: true, signer: { id: "one" } }), true);
});

test("a neutral receipt without a committed signer is rejected before claim and receipt side effects", () => {
  const edge = readFileSync(new URL("../supabase/functions/voiceup-public-signing/index.ts", import.meta.url), "utf8");
  const receipt = edge.indexOf('if (action === "submit_support" && !hasSubmittedSigner(data))');
  const claim = edge.indexOf('"voiceup_issue_supporter_account_claim_grant"');
  const enqueue = edge.indexOf("const participationReceipt = await queueParticipationReceipt(");
  assert.ok(receipt > 0 && receipt < claim && receipt < enqueue);
  assert.match(edge.slice(receipt, claim), /code: "server_error"/);
});
