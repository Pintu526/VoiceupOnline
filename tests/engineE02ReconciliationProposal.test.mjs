import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { nativeSkip, startNative } from "./support/nativePg.mjs";

const sql = readFileSync(new URL("../docs/engine/e02/sql/20270101_e02_tenant_reconciliation_proposal.sql", import.meta.url), "utf8");

test("tenant reconciliation server contract: 205 rows, authorization, isolation and fixed snapshot", { skip: nativeSkip, timeout: 120000 }, async () => {
  const native = await startNative({ prefix: "e02-reconciliation-" });
  const client = await native.connect();
  try {
    await client.query(sql);
    const actor = "00000000-0000-4000-8000-000000000101";
    const tenant = "00000000-0000-4000-8000-000000000102";
    const otherTenant = "00000000-0000-4000-8000-000000000103";
    await client.query("INSERT INTO e02_proposed.administrator(actor_id,tenant_id) VALUES($1,$2)", [actor,tenant]);
    const base = Date.parse("2027-01-01T00:00:00Z");
    for (let index = 0; index < 205; index += 1) {
      const entryId = `00000000-0000-4000-8000-${String(index + 1).padStart(12,"0")}`;
      await client.query("INSERT INTO e02_proposed.reconciliation_ledger(tenant_id,entry_id,created_at,payment_ref,amount_minor,currency,status,refunds) VALUES($1,$2,to_timestamp($3),$4,100,'INR','succeeded','[]')",
        [tenant,entryId,(base + index * 1000) / 1000,`p${index}`]);
    }
    await client.query("INSERT INTO e02_proposed.reconciliation_ledger(tenant_id,entry_id,created_at,payment_ref,amount_minor,currency,status,refunds) VALUES($1,'00000000-0000-4000-8000-000000000999',now(),'other',100,'INR','succeeded','[]')", [otherTenant]);

    let snapshotId = null, cursor = null, count = 0, pages = 0, snapshotAt = null;
    for (;;) {
      const result = await client.query("SELECT e02_proposed.reconciliation_page($1,$2,$3,$4,$5) r", [actor,tenant,snapshotId,cursor,100]);
      const page = result.rows[0].r;
      snapshotId ??= page.snapshotId;
      snapshotAt ??= page.snapshotAt;
      assert.equal(page.snapshotAt, snapshotAt);
      assert.equal(page.payments.every((payment) => payment.paymentRef?.startsWith("p")), true);
      count += page.payments.length;
      pages += 1;
      if (page.complete) break;
      cursor = page.nextCursor;
    }
    assert.equal(count, 205);
    assert.equal(pages, 3);
    assert.equal(snapshotId !== null, true);
    await assert.rejects(client.query("SELECT e02_proposed.reconciliation_page($1,$2,null,null,$3)", ["00000000-0000-4000-8000-000000000999",tenant,100]), /administrator_not_authorized/);
    await assert.rejects(client.query("SELECT e02_proposed.reconciliation_page($1,$2,null,null,$3)", [actor,otherTenant,100]), /administrator_not_authorized/);
    await assert.rejects(client.query("SELECT e02_proposed.reconciliation_page($1,$2,$3,null,$4)", [actor,tenant,"00000000-0000-4000-8000-000000000999",100]), /snapshot_not_authorized/);
  } finally {
    await client.end();
    await native.stop();
  }
});
