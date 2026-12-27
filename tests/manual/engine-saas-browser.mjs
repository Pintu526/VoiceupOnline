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
  await p.getByText("14 free days").waitFor();
  await shot(p, "01-voiceup-admin");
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
async function license(name, owner, places, categories = []) {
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
  await asha.press2("button", "Publish plan");
  await asha.press2("button", "Give a plan: Ravi Woodworks");
  await asha.locator(".es-give").getByRole("button", { name: "Give a plan" }).click();
  await asha.getByRole("button", { name: "Renew for one period: Ravi Woodworks" }).waitFor();
  await shot(asha, "09-seller-plans");
  await ravi.goto(`${origin}/engine/decor-odisha/seller`);
  await ravi.getByRole("heading", { name: /Your plan/ }).waitFor();
  await ravi.getByText("Starter seller").waitFor();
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
