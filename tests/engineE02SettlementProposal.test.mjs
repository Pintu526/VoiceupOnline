import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";

const sql = readFileSync(new URL("../docs/engine/e02/sql/20270101_e02_billing_payment_intent_proposal.sql", import.meta.url), "utf8");

test("isolated proposed billing settlement SQL", { skip: nativeSkip, timeout: 120000 }, async () => {
  const native = await startNative({ prefix: "e02-proposed-" });
  const client = await native.connect();
  try {
    await client.query(sql);
    const tenant = "00000000-0000-4000-8000-000000000001";
    const wrongTenant = "00000000-0000-4000-8000-000000000002";
    const bill = "00000000-0000-4000-8000-000000000011";
    const intent = "00000000-0000-4000-8000-000000000012";
    const subscription = "00000000-0000-4000-8000-000000000013";
    await client.query("INSERT INTO e02_proposed.bill(tenant_id,bill_id,subscription_id,amount_minor,currency,period_start,period_end) VALUES($1,$2,$3,1000,'INR',now(),now()+interval '1 month')", [tenant,bill,subscription]);
    await client.query("INSERT INTO e02_proposed.payment_intent(tenant_id,intent_id,amount_minor,currency,expires_at) VALUES($1,$2,1000,'INR',now()+interval '1 hour')", [tenant,intent]);
    await client.query("INSERT INTO e02_proposed.subscription(tenant_id,subscription_id,period_end) VALUES($1,$2,now()+interval '1 month')", [tenant,subscription]);
    await client.query("SELECT e02_proposed.associate_billing_intent($1,$2,$3)", [tenant,bill,intent]);
    const success = await client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',1000,'INR',$4) r", [tenant,"callback-1",intent,"provider-event-1"]);
    assert.equal(success.rows[0].r, "applied");
    const replay = await client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',1000,'INR',$4) r", [tenant,"callback-1",intent,"provider-event-1"]);
    assert.equal(replay.rows[0].r, "replayed");
    assert.equal((await client.query("SELECT status FROM e02_proposed.bill WHERE bill_id=$1", [bill])).rows[0].status, "paid");
    assert.equal((await client.query("SELECT count(*)::int c FROM e02_proposed.subscription_extension")).rows[0].c, 1);

    const badBill = "00000000-0000-4000-8000-000000000021";
    const badIntent = "00000000-0000-4000-8000-000000000022";
    await client.query("INSERT INTO e02_proposed.bill(tenant_id,bill_id,subscription_id,amount_minor,currency,period_start,period_end) VALUES($1,$2,$3,2000,'INR',now(),now()+interval '1 month')", [tenant,badBill,subscription]);
    await client.query("INSERT INTO e02_proposed.payment_intent(tenant_id,intent_id,amount_minor,currency,expires_at) VALUES($1,$2,2000,'INR',now()+interval '1 hour')", [tenant,badIntent]);
    await client.query("SELECT e02_proposed.associate_billing_intent($1,$2,$3)", [tenant,badBill,badIntent]);
    await assert.rejects(client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',1999,'INR',$4)", [tenant,"callback-2",badIntent,"provider-event-2"]), /amount_or_currency_mismatch/);
    await assert.rejects(client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',2000,'USD',$4)", [tenant,"callback-3",badIntent,"provider-event-3"]), /amount_or_currency_mismatch/);
    await assert.rejects(client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',2000,'INR',$4)", [wrongTenant,"callback-4",badIntent,"provider-event-4"]), /tenant_or_intent_not_found/);
    assert.equal((await client.query("SELECT status FROM e02_proposed.bill WHERE bill_id=$1", [badBill])).rows[0].status, "due");

    const expiredBill = "00000000-0000-4000-8000-000000000031";
    const expiredIntent = "00000000-0000-4000-8000-000000000032";
    await client.query("INSERT INTO e02_proposed.bill(tenant_id,bill_id,subscription_id,amount_minor,currency,period_start,period_end) VALUES($1,$2,$3,3000,'INR',now(),now()+interval '1 month')", [tenant,expiredBill,subscription]);
    await client.query("INSERT INTO e02_proposed.payment_intent(tenant_id,intent_id,amount_minor,currency,expires_at) VALUES($1,$2,3000,'INR',now()+interval '1 hour')", [tenant,expiredIntent]);
    await client.query("SELECT e02_proposed.associate_billing_intent($1,$2,$3)", [tenant,expiredBill,expiredIntent]);
    await client.query("UPDATE e02_proposed.payment_intent SET expires_at=now()-interval '1 minute' WHERE intent_id=$1", [expiredIntent]);
    await assert.rejects(client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',3000,'INR',$4)", [tenant,"callback-5",expiredIntent,"provider-event-5"]), /intent_expired/);

    const retryBill = "00000000-0000-4000-8000-000000000041";
    const retryIntent = "00000000-0000-4000-8000-000000000042";
    await client.query("INSERT INTO e02_proposed.bill(tenant_id,bill_id,subscription_id,amount_minor,currency,period_start,period_end) VALUES($1,$2,$3,4000,'INR',now(),now()+interval '1 month')", [tenant,retryBill,subscription]);
    await client.query("INSERT INTO e02_proposed.payment_intent(tenant_id,intent_id,amount_minor,currency,expires_at) VALUES($1,$2,4000,'INR',now()+interval '1 hour')", [tenant,retryIntent]);
    await client.query("SELECT e02_proposed.associate_billing_intent($1,$2,$3)", [tenant,retryBill,retryIntent]);
    await client.query("CREATE FUNCTION e02_proposed.test_interrupt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.bill_id = '00000000-0000-4000-8000-000000000041' THEN RAISE EXCEPTION 'interrupted_settlement'; END IF; RETURN NEW; END $$");
    await client.query("CREATE TRIGGER test_interrupt BEFORE UPDATE ON e02_proposed.bill FOR EACH ROW EXECUTE FUNCTION e02_proposed.test_interrupt()");
    await assert.rejects(client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',4000,'INR',$4)", [tenant,"callback-6",retryIntent,"provider-event-6"]), /interrupted_settlement/);
    assert.equal((await client.query("SELECT status FROM e02_proposed.bill WHERE bill_id=$1", [retryBill])).rows[0].status, "due");
    assert.equal((await client.query("SELECT status FROM e02_proposed.payment_intent WHERE intent_id=$1", [retryIntent])).rows[0].status, "created");
    assert.equal((await client.query("SELECT count(*)::int c FROM e02_proposed.settlement WHERE bill_id=$1", [retryBill])).rows[0].c, 0);
    await client.query("DROP TRIGGER test_interrupt ON e02_proposed.bill");
    await client.query("DROP FUNCTION e02_proposed.test_interrupt()");
    const retry = await client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',4000,'INR',$4) r", [tenant,"callback-6",retryIntent,"provider-event-6"]);
    assert.equal(retry.rows[0].r, "applied");
    assert.equal((await client.query("SELECT count(*)::int c FROM e02_proposed.subscription_extension")).rows[0].c, 2);
    const retryReplay = await client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',4000,'INR',$4) r", [tenant,"callback-6",retryIntent,"provider-event-6"]);
    assert.equal(retryReplay.rows[0].r, "replayed");
    assert.equal((await client.query("SELECT count(*)::int c FROM e02_proposed.subscription_extension")).rows[0].c, 2);

    const concurrentBill = "00000000-0000-4000-8000-000000000051";
    const concurrentIntent = "00000000-0000-4000-8000-000000000052";
    await client.query("INSERT INTO e02_proposed.bill(tenant_id,bill_id,subscription_id,amount_minor,currency,period_start,period_end) VALUES($1,$2,$3,5000,'INR',now(),now()+interval '1 month')", [tenant,concurrentBill,subscription]);
    await client.query("INSERT INTO e02_proposed.payment_intent(tenant_id,intent_id,amount_minor,currency,expires_at) VALUES($1,$2,5000,'INR',now()+interval '1 hour')", [tenant,concurrentIntent]);
    await client.query("SELECT e02_proposed.associate_billing_intent($1,$2,$3)", [tenant,concurrentBill,concurrentIntent]);
    const concurrentClient = await native.connect();
    const concurrent = await Promise.all([
      client.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',5000,'INR',$4) r", [tenant,"callback-7",concurrentIntent,"provider-event-7"]),
      concurrentClient.query("SELECT e02_proposed.settle_callback($1,$2,$3,'payment.captured',5000,'INR',$4) r", [tenant,"callback-8",concurrentIntent,"provider-event-8"])
    ]);
    assert.deepEqual(concurrent.map((row) => row.rows[0].r).sort(), ["applied","replayed"]);
    assert.equal((await client.query("SELECT count(*)::int c FROM e02_proposed.subscription_extension")).rows[0].c, 3);
    await concurrentClient.end();
  } finally {
    await client.end();
    await native.stop();
  }
});
