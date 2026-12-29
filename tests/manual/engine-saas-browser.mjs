// Browser acceptance of the SaaS hierarchy against scripts/engine/local-acceptance.mjs --empty (start that first).
//   PLAYWRIGHT_DIR=<folder with playwright-core> CHROMIUM_PATH=<browser> node tests/manual/engine-saas-browser.mjs [screenshot folder]
// It works the screens as five different people and prints the measured time of each stage.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_DIR, "node_modules", "playwright-core", "index.mjs")).href);
const origin = process.env.ENGINE_ORIGIN ?? "http://127.0.0.1:4348", shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: (process.env.CHROMIUM_ARGS ?? "").split(" ").filter(Boolean) });
const problems = [], stages = [];
let clicks = 0;
async function be(name, to, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/status of 40[0-9]|status of 503|favicon/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
  await page.goto(`${origin}/local/as/${name}?to=${encodeURIComponent(to)}`);
  await page.waitForURL(`${origin}${to}`);
  const click = page.click.bind(page);
  page.press2 = async (role, label, scope = page) => { clicks += 1; await scope.getByRole(role, { name: label }).first().click(); };
  void click;
  return page;
}
const shot = (page, name) => shots ? page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }) : undefined;
async function stage(name, work) { const start = performance.now(); const value = await work(); stages.push([name, Math.round(performance.now() - start)]); return value; }
const fits = async (page, name) => { const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(over <= 1, `${name} scrolls sideways by ${over}px`); };

await stage("VoiceUp offers the Home decor blueprint and an Engine plan", async () => {
  const p = await be("voiceup", "/engine/admin");
  await p.getByText("SaaS customers and industry blueprints").waitFor();
  await p.press2("button", "Offer to customers");
  await p.getByText("On offer").first().waitFor();
  await p.getByLabel("Plan name").fill("Growth");
  await p.getByLabel("Price (INR)").fill("24,999");
  await p.getByLabel("Marketplaces allowed").fill("25");
  await p.press2("button", "Publish plan");
  await p.getByText("14 free days").first().waitFor();
  await shot(p, "01-voiceup-admin");
});
await stage("One browser keeps each customer's unfinished business private", async () => {
  const same = await be("decor", "/engine/apps/business");
  const name = same.getByLabel("Business name", { exact: true });
  await name.fill("First owner draft");
  await same.reload();
  assert.equal(await name.inputValue(), "First owner draft");
  const change = async who => {
    await same.goto(`${origin}/local/as/${who}?to=%2Fengine%2Fapps%2Fbusiness`);
    await same.waitForURL(`${origin}/engine/apps/business`);
  };
  await change("rival");
  assert.equal(await name.inputValue(), "", "a different owner must not inherit a draft");
  await name.fill("Second owner draft");
  await change("decor");
  assert.equal(await name.inputValue(), "First owner draft");
  await change("rival");
  assert.equal(await name.inputValue(), "Second owner draft");
  await same.context().close();
});
const decor = await be("decor", "/engine");
await stage("Customer reads the home page and starts from it", async () => {
  await decor.getByRole("heading", { level: 1, name: /Your SaaS\. Their marketplaces/ }).waitFor();
  await decor.locator("#desk .mk li").first().waitFor();
  await fits(decor, "home");
  await shot(decor, "00-home");
  await decor.locator("#lang").selectOption("hi");
  assert.equal(await decor.evaluate(() => localStorage.getItem("voiceup.engine.owner.locale.v1")), "hi");
  await decor.locator("#lang").selectOption("en");
  assert.equal(await decor.locator('[data-link="saas"]').getAttribute("href"), "/engine/apps/business");
  await decor.locator(".hero [data-create]").click();
  await decor.waitForURL(`${origin}/engine/apps/business`);
});
await stage("Customer creates Home Decor SaaS", async () => {
  await decor.getByLabel("Business name").fill("Home Decor SaaS");
  await decor.press2("button", "Remove: Interior services");
  await decor.getByLabel("New category").fill("Garden pots");
  await decor.press2("button", "Add");
  await decor.getByLabel(/^Make the first marketplace too/).uncheck();
  await decor.press2("button", "Create");
  await decor.getByRole("heading", { name: "Home Decor SaaS" }).waitFor();
});
await stage("Customer publishes a marketplace plan", async () => {
  await decor.press2("button", "Create a plan");
  await decor.getByLabel("Plan name").fill("Regional");
  await decor.getByLabel("Price", { exact: true }).fill("4,999");
  await decor.getByLabel("Free trial days").fill("7");
  await decor.getByLabel("Exclusive rights may be sold").check();
  await decor.press2("button", "Publish plan");
  await decor.getByRole("heading", { name: "Regional" }).waitFor();
  await shot(decor, "02-plans");
});
async function license(name, owner, places, categories = [], customer = decor) {
  const decor = customer;
  await decor.press2("tab", "Marketplaces");
  await decor.press2("button", "License a new marketplace");
  const d = decor.getByRole("dialog");
  await d.getByLabel("Marketplace name").fill(name);
  await d.getByLabel("Owner's email").fill(`${owner}@example.test`);
  if (places === "world") await d.getByLabel("Worldwide").check();
  else for (const region of places) {
    if (region) await d.getByLabel("Area within India").selectOption({ label: region });
    await decor.press2("button", "Add place", d);
  }
  if (categories.length) { await d.getByLabel("All categories").uncheck(); for (const c of categories) await d.getByLabel(c, { exact: true }).check(); }
  if (name === "Decor India Furniture") assert.equal(await d.getByLabel("Garden pots").count(), 1, "the customer's own category is on offer");
  if (name === "Decor Maharashtra") await shot(decor, "03-license-form");
  await decor.press2("button", "Create marketplace", d);
  await d.getByText("Marketplace created.").waitFor();
  await decor.press2("button", "Close", d);
}
await stage("Customer licenses marketplaces A (Odisha, all), B (Maharashtra, all) and C (India, furniture)", async () => {
  await license("Decor Odisha", "asha", ["Odisha"]);
  await license("Decor Maharashtra", "omkar", ["Maharashtra"]);
  await license("Decor India Furniture", "meera", [""], ["Furniture"]);
  await decor.getByText("Odisha, India").first().waitFor();
  assert.match(await decor.locator(".es-figures").innerText(), /₹14,997/);
  await shot(decor, "04-saas-console");
});
const asha = await be("asha", "/engine/apps/saas");
await stage("Marketplace owner accepts and sees an independent administration", async () => {
  await asha.press2("button", "Accept");
  await asha.waitForURL(/\/engine\/decor-odisha\/admin/);
  await asha.getByRole("heading", { name: /Your licence/ }).waitFor();
  await asha.getByText("Odisha, India").waitFor();
});
const ravi = await be("ravi", "/engine/decor-odisha/seller");
await stage("Seller applies, is approved, lists; the owner approves the listing", async () => {
  await ravi.getByLabel("Your public name").fill("Ravi Woodworks");
  await ravi.press2("button", "Apply");
  await ravi.getByText("waiting for the marketplace owner").waitFor();
  await asha.reload();
  await asha.press2("button", "Approve: Ravi Woodworks");
  await asha.getByText("Saved.").waitFor();
  await ravi.reload();
  await ravi.getByLabel("Title").fill("Teak sofa");
  await ravi.getByLabel("Category").selectOption({ label: "Furniture › Sofas" });
  await ravi.getByLabel("Price (INR)").fill("45,000");
  await ravi.getByLabel("Stock").fill("2");
  await ravi.getByLabel("Area within India").first().selectOption({ label: "All of India" }); // the form starts inside the licence
  await ravi.press2("button", "Send for approval");
  await ravi.getByText("outside the licensed rights").waitFor(); // all of India is beyond an Odisha licence
  await ravi.getByLabel("Area within India").first().selectOption({ label: "Odisha" });
  await ravi.press2("button", "Send for approval");
  await ravi.getByText("Waiting for approval").waitFor();
  await asha.reload();
  await asha.press2("button", "Approve: Teak sofa");
  await asha.getByText("Saved.").waitFor();
  await shot(asha, "05-marketplace-admin");
});
const buyer = await be("buyer", "/engine/decor-odisha");
await stage("Buyer finds and orders; then asks for quotations and chooses one", async () => {
  await buyer.getByLabel("Search").fill("teak");
  await buyer.press2("link", "View: Teak sofa");
  await buyer.press2("button", "Add to basket");
  await buyer.getByText("Added to your basket.").waitFor();
  await buyer.getByRole("button", { name: /^Basket/ }).first().click();
  await buyer.getByLabel("Where should it go?").first().waitFor();
  await buyer.locator(".ec-basket select").first().selectOption("in");
  await buyer.getByLabel("Within India").or(buyer.getByLabel("Area within India")).selectOption({ label: "Odisha" });
  await buyer.getByRole("textbox", { name: "Name" }).fill("Meera Das"); await buyer.getByRole("textbox", { name: "Phone" }).fill("9876543210");
  await buyer.getByRole("textbox", { name: "Address" }).fill("12 Temple Road"); await buyer.getByRole("textbox", { name: "Town or village" }).fill("Puri");
  await buyer.press2("button", /Place order for/);
  await buyer.getByRole("heading", { name: "Order placed" }).waitFor();
  await buyer.press2("button", "Back to the marketplace");
  await buyer.getByLabel("What do you need?").fill("Ten dining tables");
  await buyer.locator(".es-need").getByLabel("Category").selectOption({ label: "Furniture › Tables" });
  await buyer.locator(".es-need").getByLabel("Area within India").selectOption({ label: "Odisha" });
  await buyer.press2("button", "Ask for quotations");
  await buyer.getByText("Posted.").waitFor();
  await shot(buyer, "06-storefront");
  await ravi.reload();
  await ravi.getByLabel("Your total price (INR)").fill("90,000");
  await ravi.getByLabel("Delivery in days").fill("20");
  await ravi.press2("button", "Send quotation");
  await ravi.getByRole("button", { name: "Update quotation" }).waitFor();
  await shot(ravi, "07-seller");
  await buyer.goto(`${origin}/engine/decor-odisha/account`);
  await buyer.press2("button", "Choose: Ravi Woodworks");
  await buyer.getByText("Accepted").waitFor();
  await shot(buyer, "08-buyer-account");
});
await stage("Customer suspends and reactivates a marketplace", async () => {
  await decor.reload();
  await decor.press2("button", "Manage: Decor Odisha");
  const d = decor.getByRole("dialog");
  await decor.press2("button", "Suspend", d);
  await d.getByText("Enter a reason.").waitFor();
  await d.getByLabel("Reason (kept in the history)").fill("Unpaid");
  await decor.press2("button", "Suspend", d);
  await d.getByRole("button", { name: "Reactivate" }).waitFor();
  await buyer.goto(`${origin}/engine/decor-odisha`);
  await buyer.getByText("temporarily unavailable").waitFor();
  await d.getByLabel("Reason (kept in the history)").fill("Paid");
  await decor.press2("button", "Reactivate", d);
  await d.getByRole("button", { name: "Suspend" }).waitFor();
  await buyer.reload();
  await buyer.getByRole("heading", { name: "Teak sofa" }).waitFor();
});
await stage("Marketplace owner sells a plan to a seller; the seller sees it", async () => {
  await asha.reload();
  await asha.getByLabel("Plan name").fill("Starter seller");
  await asha.getByLabel("Price", { exact: true }).fill("499");
  await asha.getByLabel("Your commission on orders (%)").fill("6");
  await asha.press2("button", "Publish plan");
  // Before anything is published the owner reads the terms, who is affected, with which goods, and what changes.
  const check = asha.getByRole("dialog", { name: "Before you publish this plan" });
  for (const text of ["Starter seller: ₹499 a month, and 6% of the goods in each completed order.", "Example: for goods of ₹1,000, the seller owes you ₹60.", "Publishing charges nobody and hides nothing.", "Ravi Woodworks", "Sells without a plan and owes you no percentage.", "Teak sofa"]) await check.getByText(text).first().waitFor();
  await shot(asha, "09-before-publishing");
  await check.getByRole("button", { name: "Go back" }).click(); await check.waitFor({ state: "detached" });
  if (await asha.getByRole("button", { name: "Stop selling: Starter seller" }).count()) throw new Error("going back must publish nothing");
  await asha.press2("button", "Publish plan"); await check.getByRole("button", { name: "Publish this plan" }).click();
  await asha.getByRole("button", { name: "Stop selling: Starter seller" }).waitFor();
  await buyer.reload(); await buyer.getByRole("heading", { name: "Teak sofa" }).waitFor(); // the shop has not lost its goods
  await ravi.goto(`${origin}/engine/decor-odisha/seller`); await ravi.getByText("You sell without a plan and owe the marketplace no percentage.").waitFor(); await shot(ravi, "09-seller-before-agreement");
  await asha.press2("button", "Offer a plan: Ravi Woodworks");
  await asha.getByText("Once Ravi Woodworks accepts, Ravi Woodworks owes you ₹499 a month, and 6% of the goods in each completed order").waitFor(); await asha.getByLabel("Conditions of your own, if any").fill("Deliver within seven days.");
  await asha.getByText("Chosen below: where and what this seller sells today.").waitFor(); await shot(asha, "09-give-plan");
  await asha.locator(".es-give").getByRole("button", { name: "Send the offer" }).click(); await asha.getByText("Offer sent. It counts only after Ravi Woodworks accepts it.").waitFor(); await asha.getByText(/^Offered: Starter seller\. Waiting for an answer until/).waitFor(); await shot(asha, "09-offer-sent");
  // The seller reads fee, percentage, length and conditions next to what applies now. Declining keeps everything.
  const offer = ravi.locator(".es-offer"); await ravi.goto(`${origin}/engine/decor-odisha/seller`); for (const text of ["offers you the plan Starter seller", "Nothing changes until you accept.", "You sell without a plan: no fee and no percentage.", "₹499 a month", "6% of the goods in each completed order", "One month from your acceptance", "At most 50 goods on sale", "Deliver within seven days."]) await offer.getByText(text).first().waitFor();
  if (await offer.getByRole("button", { name: "Accept these terms" }).isEnabled()) throw new Error("the terms have to be read first"); await shot(ravi, "09-seller-offer"); await ravi.setViewportSize({ width: 390, height: 844 }); await shot(ravi, "09-seller-offer-phone"); if (await ravi.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error("the offer is wider than a phone"); await ravi.setViewportSize({ width: 1280, height: 900 });
  await offer.getByRole("button", { name: "Decline" }).click(); await offer.getByLabel("Reason, if you want to give one").fill("Please talk to me first"); await offer.getByRole("button", { name: "Decline" }).click(); await ravi.getByText("You declined. Everything stays as it was.").waitFor(); await ravi.getByText("You sell without a plan and owe the marketplace no percentage.").waitFor();
  await asha.reload(); await asha.getByText("Declined your offer Starter seller. Everything stays as it was.").waitFor(); await asha.getByText("Reason: Please talk to me first").first().waitFor(); await asha.press2("button", "Offer again: Ravi Woodworks"); await asha.locator(".es-give").getByRole("button", { name: "Send the offer" }).click(); await asha.getByText("Offer sent. It counts only after Ravi Woodworks accepts it.").waitFor();
  const accept = async () => { await ravi.reload(); await offer.getByLabel("I have read these terms and agree to them.").check(); await offer.getByRole("button", { name: "Accept these terms" }).click(); await ravi.getByText("You accepted. The new terms count from now on.").waitFor(); }; await accept();
  await asha.reload(); await asha.getByRole("button", { name: "Renew for one period: Ravi Woodworks" }).waitFor(); await asha.getByText(/^Accepted by the seller on .*, version 1$/).waitFor();
  await shot(asha, "09-seller-plans");
  await ravi.goto(`${origin}/engine/decor-odisha/seller`);
  await ravi.getByRole("heading", { name: /Your plan/ }).waitFor();
  await ravi.getByText("Starter seller", { exact: true }).first().waitFor();
  await ravi.getByText("You owe the marketplace ₹499 a month, and 6% of the goods in each completed order.").waitFor(); await shot(ravi, "09-seller-agreement");
  // The agreement ends: the goods are hidden, and the seller reads why.
  await asha.press2("button", "End licence: Ravi Woodworks"); await asha.getByText("Cannot sell: no plan. Offer a plan to open.").waitFor();
  await ravi.reload(); await ravi.getByText("This marketplace sells plans to its sellers, and you do not have one.").waitFor(); await shot(ravi, "09-seller-hidden");
  await buyer.reload(); await buyer.getByText("Teak sofa").waitFor({ state: "detached" });
  await asha.press2("button", "Offer a plan: Ravi Woodworks"); await asha.locator(".es-give").getByRole("button", { name: "Send the offer" }).click(); await asha.getByText("Offer sent. It counts only after Ravi Woodworks accepts it.").waitFor(); await buyer.reload(); if (await buyer.getByText("Teak sofa").count()) throw new Error("an offer alone must open nothing"); await accept();
  await buyer.reload(); await buyer.getByRole("heading", { name: "Teak sofa" }).waitFor();
});
await stage("Customer invites a colleague and withdraws the invitation", async () => {
  await decor.reload();
  await decor.press2("tab", "Team");
  await decor.getByLabel("Email").fill("helper@example.test");
  await decor.press2("button", "Invite");
  await decor.getByText("helper@example.test").waitFor();
  await shot(decor, "10-team");
  await decor.press2("button", "Withdraw invitation: helper@example.test");
  await decor.getByText("helper@example.test").waitFor({ state: "detached" });
});
await stage("A second customer creates a natural products business and licenses a separate Odisha shop", async () => {
  const platform = await be("voiceup", "/engine/admin");
  const industry = "Panchagavya and natural products";
  const row = platform.locator("li").filter({ has: platform.getByText(industry, { exact: true }) });
  await row.getByRole("button", { name: "Offer to customers" }).click();
  await row.getByText("On offer").waitFor();
  await platform.context().close();
  const owner = await be("rival", "/engine/apps/business");
  await owner.getByLabel("Business name").fill("QA Pasture Collective");
  await owner.locator("select").filter({ has: owner.locator('option[value="natural-products"]') }).selectOption("natural-products");
  await owner.getByRole("button", { name: "Remove: Ghee and dairy" }).waitFor();
  await owner.getByText("Optional translations for the new category").click();
  await owner.getByLabel("New category", { exact: true }).fill("Dairy");
  await owner.getByLabel("Category name in Hindi").fill("गोबर की खाद");
  await owner.getByLabel("Category name in Odia").fill("ଗୋବର ଖତ");
  await owner.getByRole("button", { name: "Add", exact: true }).click();
  await owner.getByText(/This category address is in use/).waitFor();
  await owner.getByLabel("New category", { exact: true }).fill("Cow manure");
  await owner.getByRole("button", { name: "Add", exact: true }).click();
  await owner.getByRole("button", { name: "Remove: Cow manure" }).waitFor();
  await owner.getByLabel(/^Make the first marketplace too/).uncheck();
  await owner.press2("button", "Create");
  await owner.getByRole("heading", { name: "QA Pasture Collective" }).waitFor();
  await owner.press2("button", "Create a plan");
  await owner.getByLabel("Plan name").fill("Shelter network");
  await owner.getByLabel("Price", { exact: true }).fill("0");
  await owner.press2("button", "Publish plan");
  await owner.getByRole("heading", { name: "Shelter network" }).waitFor();
  await license("QA Pasture Odisha", "nila", ["Odisha"], ["Cow manure", "Ghee and dairy"], owner);
  await owner.reload();
  await owner.getByRole("heading", { name: "QA Pasture Collective" }).waitFor();
  await owner.press2("tab", "Marketplaces");
  await owner.getByText("QA Pasture Odisha", { exact: true }).first().waitFor();
  assert.equal(await owner.getByText("Decor Maharashtra", { exact: true }).count(), 0);
  const operator = await be("nila", "/engine/apps/saas");
  await operator.press2("button", "Accept");
  await operator.waitForURL(/\/engine\/qa-pasture-odisha\/admin/);
  await operator.getByRole("heading", { name: /Your licence/ }).waitFor();
  const scopes = operator.getByText("Odisha, India", { exact: true });
  await scopes.nth(1).waitFor();
  assert.equal(await scopes.count(), 2, "both category rights are scoped to Odisha");
  await decor.reload();
  await decor.press2("tab", "Marketplaces");
  await decor.getByText("Decor Maharashtra", { exact: true }).first().waitFor();
  assert.equal(await decor.getByText("QA Pasture Odisha", { exact: true }).count(), 0);
  const shelter = await be("meera", "/engine/qa-pasture-odisha/seller");
  await shelter.getByLabel("Your public name").fill("QA Meadow Shelter");
  await shelter.press2("button", "Apply");
  await shelter.getByText("waiting for the marketplace owner").waitFor();
  await operator.reload();
  await operator.press2("button", "Approve: QA Meadow Shelter");
  await operator.getByText("Saved.").waitFor();
  await shelter.reload();
  await shelter.getByLabel("Title").fill("QA Cultured Ghee");
  await shelter.getByLabel("Category").selectOption({ label: "Ghee and dairy" });
  await shelter.getByLabel("Price (INR)").fill("590");
  await shelter.getByLabel("Stock").fill("8");
  await shelter.getByLabel("Area within India").first().selectOption({ label: "Odisha" });
  await shelter.press2("button", "Send for approval");
  await shelter.getByText("Waiting for approval").waitFor();
  await operator.reload();
  await operator.press2("button", "Approve: QA Cultured Ghee");
  await operator.getByText("Saved.").waitFor();
  await shelter.context().close();
  for (const [lang, label, width] of [["en", "Cow manure", 1440], ["hi", "गोबर की खाद", 820], ["or", "ଗୋବର ଖତ", 390]]) {
    await operator.setViewportSize({ width, height: 900 });
    await operator.goto(`${origin}/engine/qa-pasture-odisha?lang=${lang}`);
    await operator.locator(".ek-kinds").getByRole("button", { name: label, exact: true }).waitFor();
    await operator.getByText("QA Cultured Ghee", { exact: true }).first().waitFor();
    assert.equal(await operator.getByText("Teak sofa", { exact: true }).count(), 0);
    await fits(operator, `natural products ${lang} ${width}`);
  }
  await operator.context().close();
  await owner.context().close();
});
await stage("A new workspace keeps its owner's preparation and clears it after creation", async () => {
  const page=await be("buyer","/engine/apps/business");
  await page.getByText("You need no campaign for it.").waitFor();
  const make=page.getByRole("button",{name:"Make a workspace"});
  await make.click();
  await page.getByText("Use 2 to 80 letters for the name.").waitFor();
  const title=page.getByLabel("Business name",{exact:true});
  await title.fill("QA Grazing Network");
  await page.getByLabel("Name of your workspace").fill("QA Meadow");
  await make.click();
  await make.waitFor({state:"detached"});
  assert.equal(await title.inputValue(),"QA Grazing Network");
  await page.reload();
  assert.equal(await title.inputValue(),"QA Grazing Network");
  await page.getByLabel(/^Make the first marketplace too/).uncheck();
  await page.press2("button","Create");
  await page.getByRole("heading",{name:"QA Grazing Network"}).waitFor();
  assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("voiceup-engine-business-draft:")).length),0);
  await page.context().close();
});
const business = decor.url();
for (const lang of ["en", "hi", "or"]) for (const width of [390, 820, 1440]) {
  const p = await be("decor", new URL(business).pathname, { width, height: 900 });
  await p.goto(`${business}?lang=${lang}`);
  await p.locator(".es-market").first().waitFor();
  await fits(p, `console ${lang} ${width}`);
  if (lang !== "en" || width !== 1440) await shot(p, `console-${lang}-${width}`);
  await p.goto(`${origin}/engine/decor-odisha?lang=${lang}`);
  await p.locator(".es-listings li").first().waitFor();
  await fits(p, `store ${lang} ${width}`);
  if (width === 390) await shot(p, `store-${lang}-390`);
  await p.context().close();
}
await browser.close();
for (const [name, ms] of stages) console.log(`${String(ms).padStart(6)} ms  ${name}`);
console.log(`${stages.slice(2, 6).reduce((a, [, ms]) => a + ms, 0)} ms from starting the business to an independently administered marketplace; ${clicks} button presses in all`);
assert.deepEqual(problems, []);
console.log("PASS");
