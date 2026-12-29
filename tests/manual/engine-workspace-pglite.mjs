// Local cross-module check. PGLITE_DIR points to the existing database toolchain.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { startFullChain } from "../support/fullChainDb.mjs";

test("Engine workspace creation on the shared schema preserves tenant and subscription boundaries", async () => {
  const c = await startFullChain();
  assert.ok(c, "PGLITE_DIR is required for the full-chain workspace check");
  try {
    const missing = c.notApplied.filter(m => m.name.includes("_engine_") || m.name.includes("workspace_subscription_authority"));
    assert.deepEqual(missing.map(m => m.name), []);
    const [first, second, pending] = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of [first, second, pending]) {
      await c.all("insert into auth.users(id,email,email_confirmed_at,aud,role) values ($1,$2,case when $3 then now() end,'authenticated','authenticated')",
        [id, id + "@example.test", id !== pending]);
    }
    const start = async (id, name) => (await c.as("authenticated", id, "select public.voiceup_engine_start_workspace($1) as result", [name]))[0].result;
    await assert.rejects(start(pending, "Pending shop"), /contact_not_confirmed/);
    const a = await start(first, "First shop"), b = await start(second, "Second shop");
    assert.equal(a.created, true);
    assert.equal(b.created, true);
    assert.notEqual(a.workspaceId, b.workspaceId);
    assert.deepEqual(await start(first, "No rename"), { workspaceId: a.workspaceId, created: false });
    for (const [id, own, other] of [[first,a,b],[second,b,a]]) {
      const [row] = await c.all("select data from public.voiceup_workspaces where id=$1", [own.workspaceId]);
      assert.deepEqual(row.data.campaigns, []);
      assert.equal(row.data.organization.subscriptionStatus, "Suspended");
      assert.equal(row.data.organization.name, id === first ? "First shop" : "Second shop");
      assert.deepEqual(await c.all("select user_id,role,active from public.voiceup_workspace_members where workspace_id=$1", [own.workspaceId]),
        [{ user_id:id, role:"workspace_admin", active:true }]);
      assert.deepEqual(await c.as("authenticated", id, "select id from public.voiceup_workspaces where id=$1", [other.workspaceId]), []);
    }
  } finally { await c.db.close(); }
});
