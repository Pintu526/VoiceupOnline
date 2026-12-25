import assert from "node:assert/strict";
import test from "node:test";
import { nativeSkip } from "./support/nativePg.mjs";
import { startCommerce } from "./support/engineCommerce.mjs";

test("the Engine counts its day in India whatever time zone the database lives in, and CampaignOS functions are left alone", { skip: nativeSkip, timeout: 120000 }, async () => {
  const db = await startCommerce();
  try {
    const one = async (sql) => (await db.admin.query(sql)).rows[0];
    // Every Engine function that asks for today. A new one without the setting makes this fail.
    const open = await db.admin.query(`select p.oid::regprocedure::text f from pg_proc p join pg_namespace s on s.oid = p.pronamespace
      where (s.nspname = 'engine' or starts_with(p.proname, 'voiceup_engine_')) and p.prosrc ~* '\\mcurrent_date\\M' and not coalesce('TimeZone=Asia/Kolkata' = any(p.proconfig), false)`);
    assert.deepEqual(open.rows, []);
    const other = await one(`select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and not starts_with(p.proname, 'voiceup_engine_') and 'TimeZone=Asia/Kolkata' = any(p.proconfig)`);
    assert.equal(other.n, 0);
    // The setting really moves the day: the same moment, asked from a database two days' worth of zones away.
    await db.admin.query("create function engine.day_probe() returns date language sql stable set timezone to 'Asia/Kolkata' as 'select current_date'");
    for (const zone of ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
      await db.admin.query(`set timezone to '${zone}'`);
      const r = await one("select engine.day_probe()::text probe, (now() at time zone 'Asia/Kolkata')::date::text india");
      assert.equal(r.probe, r.india, zone);
    }
  } finally { await (db.stop ?? db.close)(); }
});
