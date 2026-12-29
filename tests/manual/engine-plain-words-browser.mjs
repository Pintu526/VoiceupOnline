// Three places where the page said something wrong or was cut off: what a buyer reads after ordering, why a second business waits,
// and the menu of the administration on a low screen.
import assert from "node:assert/strict";
import { openBrowser, readyMarketplace } from "../support/engineBrowser.mjs";
const b = await openBrowser(), { be, stage, shot, origin } = b, { asha, seller, offer } = await readyMarketplace(b);
const meera = await seller("meera", "Meera Test"); await offer(meera, { title: "Cane lamp", priceMinor: 95000 });
await stage("After ordering, the buyer is not told that no online payment exists", async () => {
  const p = await be("buyer", "/engine/decor-odisha"); await p.getByRole("link", { name: "View: Cane lamp" }).first().click(); await p.getByRole("button", { name: "Add to basket" }).first().click(); await p.getByText("Added to your basket.").waitFor(); await p.getByRole("button", { name: /^Basket/ }).first().click();
  for (const [l, v] of [["Name", "Buyer Test"], ["Phone", "9000000000"], ["Address", "1 Test Road"], ["Town or village", "Khordha"]]) await p.getByLabel(l, { exact: true }).first().fill(v);
  await p.getByText("No money is taken in this step").waitFor(); await p.getByRole("button", { name: /^Place order for/ }).click(); await p.getByRole("heading", { name: "Order placed" }).waitFor(); await p.getByText("Your order shows how to pay the seller").waitFor(); assert.equal(await p.getByText("You pay the seller directly").count(), 0);
});
await stage("A second business of the workspace: the true reason, and nothing about paused marketplaces", async () => {
  const p = await be("decor", "/engine/apps/saas"); await p.getByRole("textbox", { name: /^Describe/ }).fill("Second Test is a marketplace for home decor in Odisha. 5% commission."); await p.getByRole("button", { name: "Fill in the form" }).click(); await p.getByText("What was understood").waitFor(); await p.getByRole("button", { name: "Make it all now" }).click();
  await p.getByText("VoiceUp has to activate this one first").waitFor({ timeout: 15000 }); assert.equal(await p.getByText("so your marketplaces are paused").count(), 0); await shot(p, "p02-second");
});
await stage("The menu of the administration is whole on a low screen: it scrolls and is not cut off", async () => {
  await asha.goto(`${origin}/engine/decor-odisha/admin`); await asha.getByRole("tab").first().waitFor();
  for (const [width, height] of [[1280, 620], [1366, 768]]) { await asha.setViewportSize({ width, height }); const cut = await asha.evaluate(() => { const l = document.querySelector("[role=tablist]"), r = l.getBoundingClientRect(); return [...l.children].filter((x) => x.getBoundingClientRect().right > r.right + 1).map((x) => x.textContent); }); assert.deepEqual(cut, []); }
  await asha.getByRole("tab", { name: "Your data" }).click(); await asha.getByRole("tab", { name: "Your data", selected: true }).waitFor(); await shot(asha, "p03-menu");
});
await b.finish();
