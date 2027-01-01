import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { runPaymentWorker } from "../src/engine/payments/paymentWorkerAdapter.ts";
import { verifyAndParseProviderWebhook } from "../src/engine/payments/providerWebhookAdapter.ts";
import { simulatedCompany } from "../src/engine/payments/simulated.ts";

test("payment worker adapter preserves existing gateway summary", async () => {
  const result = await runPaymentWorker({
    rpc: async (name) => { assert.equal(name, "voiceup_engine_payment_work"); return []; },
    secrets: () => undefined,
    fetch: async () => new Response()
  });
  assert.deepEqual(result, { sent: 0, later: 0, refused: 0 });
});

test("provider webhook adapter verifies raw HMAC before parsing and rejects invalid signatures", async () => {
  const raw = JSON.stringify({ notice: { kind: "payment.captured", providerRef: "order", paymentRef: "pay", amountMinor: 100, currency: "INR" } });
  const signature = createHmac("sha256", "secret").update(raw).digest("hex");
  const headers = new Headers({ "x-simulated-signature": signature, "x-simulated-event": "event-1" });
  assert.deepEqual(verifyAndParseProviderWebhook({ provider: "simulated", rawBody: raw, headers, webhookSecrets: ["secret"] }), {
    eventId: "event-1",
    notice: { kind: "payment.captured", providerRef: "order", paymentRef: "pay", amountMinor: 100, currency: "INR" }
  });
  assert.equal(verifyAndParseProviderWebhook({ provider: "simulated", rawBody: raw, headers: new Headers({ "x-simulated-signature": "bad", "x-simulated-event": "event-1" }), webhookSecrets: ["secret"] }), null);
  assert.equal(verifyAndParseProviderWebhook({ provider: "simulated", rawBody: "{", headers, webhookSecrets: ["secret"] }), null);
});

test("local simulated provider fixture produces signed webhook", async () => {
  const company = simulatedCompany();
  const sent = await company.notice({ kind: "payment.failed", providerRef: "order", reason: "declined" }, "secret");
  const parsed = verifyAndParseProviderWebhook({ provider: "simulated", rawBody: sent.raw, headers: sent.headers, webhookSecrets: ["secret"] });
  assert.equal(parsed?.notice.kind, "payment.failed");
  assert.equal(parsed?.eventId.startsWith("sim_event_"), true);
});
