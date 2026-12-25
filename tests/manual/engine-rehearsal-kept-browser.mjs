// After the service was stopped and started again: the marketplace of engine-rehearsal-browser.mjs, its goods, pictures, order and figures are still there.
import assert from "node:assert/strict";
import { openBrowser } from "../support/engineBrowser.mjs";
const b = await openBrowser({ origin: process.env.ENGINE_ORIGIN ?? "http://127.0.0.1:4350" }), { stage, origin, browser } = b, name = process.env.NAME ?? "Utkal Loom Test", slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
await stage("After the restart everything is there", async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } }), as = async (who, to) => { const p = await context.newPage(); p.setDefaultTimeout(20000); await p.goto(`http://${who}.localhost:${new URL(origin).port}/local/as/${who}?to=${encodeURIComponent(to)}`); await p.locator("main").first().waitFor(); return p; };
  const shop = await as("buyer", `/engine/${slug}`); await shop.locator(".es-listings img").first().waitFor(); assert.ok(await shop.locator(".es-listings li").count() >= 2); const account = await as("buyer", `/engine/${slug}/account`); await account.locator(".es-tag[data-state=completed]").first().waitFor(); const admin = await as("saas-owner", `/engine/${slug}/admin`); await admin.getByRole("tab", { name: "Figures" }).click(); await admin.getByText(/₹1,850/).first().waitFor();
});
await b.finish();
