// The designer and "My applications": every customer gets from there to the place where a marketplace opens, earlier addresses keep working,
// and the form that puts a draft online is shown only to who may use it.
import assert from "node:assert/strict";
import { openBrowser } from "../support/engineBrowser.mjs";
const b = await openBrowser(), { be, stage, shot, layout, origin, browser } = b, way = (p) => p.getByRole("link", { name: "Open a marketplace" });
const design = async (p) => { await p.getByRole("textbox").first().fill("Baskets and lamps from makers in Odisha"); };
await stage("The designer still opens at its address, with and without a model, and names the way to sell", async () => {
  for (const path of ["/engine/create", "/engine/create?model=product", "/engine/create/"]) { const p = await be("buyer", path); await way(p).waitFor(); assert.equal(await way(p).getAttribute("href"), "/engine/apps/business"); await design(p); await p.context().close(); }
  const p = await be("buyer", "/engine/create"); await shot(p, "e01-designer"); await layout(p, "designer", [390, 1280]); await way(p).click(); await p.waitForURL(/\/engine\/apps\/business$/); await p.getByRole("heading", { level: 1 }).waitFor(); await p.getByRole("textbox", { name: /^Describe/ }).waitFor();
});
const draft = { id: "11111111-1111-4111-8111-111111111111", idea: "Baskets from makers", name: "Basket Test", model: "product", catalogue: true, bookings: false, offerings: ["Cane basket"], revision: 1 };
await stage("My applications: a customer reads what is there and gets on; no form that must fail", async () => {
  const p = await be("buyer", "/engine/apps"); await way(p).waitFor(); await p.getByText("Applications of your account with an address of their own.").waitFor(); assert.equal(await p.getByText("administrator account").count(), 0); assert.equal(await p.getByRole("button", { name: "Publish preview" }).count(), 0);
  // With a draft: the form of VoiceUp's own people is not in the way, and is still there for who looks after one application.
  await p.evaluate((d) => localStorage.setItem("voiceup.engine.owner.drafts.v2", JSON.stringify([d])), draft); await p.reload(); await p.getByRole("heading", { name: "Basket Test" }).waitFor(); await p.getByText("I look after an application of VoiceUp Engine").waitFor(); assert.equal(await p.getByRole("button", { name: "Publish preview" }).count(), 0);
  await p.getByText("I look after an application of VoiceUp Engine").click(); await p.getByText("Your account does not administer a workspace").waitFor(); await p.getByText("I look after an application of VoiceUp Engine").click();
  await shot(p, "e02-my-applications"); await layout(p, "my-applications", [390, 1280]); await way(p).click(); await p.waitForURL(/\/engine\/apps\/business$/);
});
await stage("VoiceUp's own administrator sees the form at once, as before", async () => {
  const p = await be("voiceup", "/engine/apps"); await p.evaluate((d) => localStorage.setItem("voiceup.engine.owner.drafts.v2", JSON.stringify([d])), draft); await p.reload(); await p.getByText("Publish a draft as a preview application").waitFor(); assert.equal(await p.getByText("I look after an application").count(), 0);
});
await stage("Not signed in: the way to sign in and come back", async () => {
  const p = await (await browser.newContext()).newPage(); await p.goto(`${origin}/engine/apps`); await p.getByRole("link", { name: "Sign in or make an account" }).waitFor(); assert.equal(await p.getByRole("link", { name: "Sign in or make an account" }).getAttribute("href"), "/login?return=%2Fengine%2Fapps");
});
await stage("Earlier addresses still work", async () => { for (const [from, text] of [["/engine/apps/saas", /business/i], ["/engine/apps/business", /business/i], ["/engine/admin", /Engine/]]) { const p = await be("buyer", from); await p.getByRole("heading", { level: 1 }).filter({ hasText: text }).waitFor(); await p.context().close(); } });
await b.finish();
