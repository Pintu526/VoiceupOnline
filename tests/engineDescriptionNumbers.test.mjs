import test from "node:test";
import assert from "node:assert/strict";
import { interpretBusiness } from "../src/engine/saas/describe/interpret.ts";
const read = text => interpretBusiness(text, { blueprints: [], places: [] });
for (const text of ["1005% commission", "१००५% कमीशन", "୧୦୦୫% କମିଶନ", "1.234% commission", "-5% commission", "commission of -5%", "5% discount, 8% commission", "1095 days free", "१०९५ दिन मुफ्त", "୧୦୯୫ ଦିନ ମାଗଣା", "1.5 days free", "-7 days trial"]) {
  test("Do not infer a truncated term from " + text, () => {
    const result = read(text);
    assert.equal(result.commissionBps?.value, text.startsWith("5% discount") ? 800 : undefined);
    assert.equal(result.trialDays, undefined);
  });
}
for (const text of ["Goudhan, 5.25% commission, 365 days free", "५.२५% कमीशन, ३६५ दिन मुफ्त", "୫.୨୫% କମିଶନ, ୩୬୫ ଦିନ ମାଗଣା"]) {
  test("Preserve exact amounts and original digits in " + text, () => {
    const p = read(text);
    assert.equal(p.commissionBps?.value, 525);
    assert.equal(p.trialDays?.value, 365);
    for (const fact of [p.commissionBps,p.trialDays]) assert.ok(text.includes(fact.because));
  });
}
