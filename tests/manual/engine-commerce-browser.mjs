// Browser acceptance of the proposed commerce screens (start scripts/engine/local-acceptance.mjs --empty first).
//   PLAYWRIGHT_DIR=<folder with playwright-core> CHROMIUM_PATH=<browser> node tests/manual/engine-commerce-browser.mjs [screenshot folder]
// SWEEP=0 leaves out the last part (languages, widths, accessibility); SWEEP="admin|seller" limits it to matching addresses.
// The business is set up through the database functions; everything after that is done on the screens by separate people.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_DIR, "node_modules", "playwright-core", "index.mjs")).href);
const origin = process.env.ENGINE_ORIGIN ?? "http://127.0.0.1:4348", shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: (process.env.CHROMIUM_ARGS ?? "").split(" ").filter(Boolean) });
const problems = [], stages = [];
let clicks = 0;
const people = new Map();
async function be(name, to, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage(); people.set(name, page);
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
async function stage(name, work) { const start = performance.now(); const value = await work().catch(async (e) => { for (const [who, page] of people) if (!page.isClosed()) await shot(page, `failed-${who}`); console.log("FAILED", name); throw e; }); stages.push([name, Math.round(performance.now() - start)]); return value; }
const fits = async (page, name) => { const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 1) assert.fail(`${name} scrolls sideways by ${over}px: ${await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(-3).map((e) => e.outerHTML.slice(0, 160)).join(" | "))}`); };


// No field or button may lie on top of another or stick out of its panel.
const apart = async (page, name) => { const bad = await page.evaluate(() => { const boxes = [...document.querySelectorAll("main input, main select, main textarea, main button")].filter((e) => e.checkVisibility() && !e.closest(".ec-rate, [role=tablist]")).map((e) => ({ e, r: e.getBoundingClientRect(), p: e.closest(".es-panel, .ec-buy, form")?.getBoundingClientRect() })).filter((x) => x.r.width > 2); const out = [];
  for (let i = 0; i < boxes.length; i += 1) { const a = boxes[i]; if (a.p && (a.r.right > a.p.right + 1 || a.r.left < a.p.left - 1)) out.push(`sticks out: ${a.e.outerHTML.slice(0, 90)}`); for (let j = i + 1; j < boxes.length; j += 1) { const b = boxes[j]; if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) out.push(`overlap: ${a.e.outerHTML.slice(0, 60)} / ${b.e.outerHTML.slice(0, 60)}`); } } return out.slice(0, 3); }); assert.deepEqual(bad, [], name); };
const api = async (person, fn, args) => person.evaluate(async ([name, body]) => {
  const { access_token } = JSON.parse(localStorage.getItem("voiceup-auth-session-v2"));
  const r = await fetch(`/rest/v1/rpc/voiceup_engine_${name}`, { method: "POST", headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const value = await r.json(); if (!r.ok) throw new Error(`${name}: ${JSON.stringify(value)}`); return value;
}, [fn, args]);
const tab = (page, name) => page.press2("tab", name);
const OD = ["in", "in-state-odisha"];

const voiceup = await be("voiceup", "/engine/admin");
await voiceup.press2("button", "Offer to customers"); // Home decor is the first blueprint
await voiceup.getByText("On offer").first().waitFor();
const features = ["listings", "reverse-marketplace", "participant-plans"];
const plan = await api(voiceup, "commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "growth", name: "Growth", priceMinor: 100, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: 9 }, features, selfServe: true } });
const decor = await be("decor", "/engine/apps/saas");
await stage("A description fills the form; its plan figures wait in the first plan", async () => {
  await decor.reload();
  const box = decor.getByRole("textbox", { name: "Describe your business" });
  await box.fill("A marketplace called Utkal Decor for furniture and curtains in Odisha, with fitting services. 5% commission, ₹999 a month, 14 days free. Buyers pay by UPI and want delivery with live tracking.");
  await decor.press2("button", "Fill in the form"); await decor.getByText("This is not AI").waitFor();
  if (await decor.getByLabel("Name", { exact: true }).count()) assert.equal(await decor.getByLabel("Name", { exact: true }).inputValue(), "Utkal Decor");
  await decor.getByText("Not available yet").waitFor(); await decor.getByText("Needs an account with another company").waitFor();
  for (const width of [390, 820, 1280]) { await decor.setViewportSize({ width, height: 900 }); await fits(decor, `describe ${width}`); await apart(decor, `describe ${width}`); }
  await shot(decor, "19-describe");
  await decor.getByLabel(/^Make the first marketplace too/).uncheck(); await decor.press2("button", /^Create/); await decor.waitForURL(/apps\/business\/[0-9a-f-]{36}/);
  await tab(decor, "Plans"); assert.deepEqual([await decor.getByLabel("Price", { exact: true }).inputValue(), await decor.getByLabel(/commission/i).first().inputValue()], ["999", "5"]);
});
const businessId = new URL(decor.url()).pathname.split("/").pop();
const sell = await api(decor, "commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: businessId, p_input: { key: "regional", name: "Regional", priceMinor: 499900, currency: "INR", interval: "month", commissionBps: 200, limits: { admins: 3, sellers: 20, providers: 20, listings: 200 }, features } });
const market = await api(decor, "saas_provision_marketplace", { p_business_id: businessId, p_input: { name: "Decor Odisha", slug: "decor-odisha", ownerEmail: "asha@example.test", planId: sell.planId, start: "active", rights: [{ territory: OD, category: [] }] }, p_idempotency_key: "browser-market-1" });
const asha = await be("asha", "/engine/apps/saas");
await asha.press2("button", "Accept"); await asha.waitForURL("**/engine/decor-odisha/admin");
const inst = { p_installation_id: market.installationId };
const ravi = await be("ravi", "/engine/decor-odisha/seller"), nila = await be("nila", "/engine/decor-odisha/provider");
for (const [who, name, kind] of [[ravi, "Ravi Woodworks", "product"], [nila, "Nila Fitting", "service"]]) {
  const { applicationId } = await api(who, "market_apply", { ...inst, p_kind: kind, p_display_name: name, p_about: "" });
  await api(asha, "market_review_application", { p_application_id: applicationId, p_approve: true, p_note: null });
  await who.reload();
}
const approve = async (title) => { await asha.reload(); await asha.press2("button", `Approve: ${title}`); await asha.getByText("Saved.").waitFor(); };

await stage("The owner sells a seller plan with commission", async () => {
  await asha.reload();
  await asha.getByLabel("Plan name").fill("Seller"); await asha.getByLabel("How long it runs").selectOption("forever"); assert.equal(await asha.getByLabel("Price", { exact: true }).count(), 0, "a free plan without an end has no price to fill in"); await asha.getByLabel("Your commission on orders (%)").fill("7.5");
  await asha.press2("button", "Publish plan"); await asha.getByText("Seller: Free, no end date, and 7.5% of the goods in each completed order.").waitFor(); await asha.press2("button", "Publish this plan"); await asha.getByText(/^Free, no end date · /).waitFor();
  for (const [name, seller] of [["Ravi Woodworks", ravi], ["Nila Fitting", nila]]) {
    await asha.press2("button", `Offer a plan: ${name}`); await asha.locator(".es-give").getByRole("button", { name: "Send the offer" }).click(); await asha.getByText(`Offer sent. It counts only after ${name} accepts it.`).waitFor();
    await seller.reload(); await seller.getByText("No end date. It does not have to be renewed.").waitFor(); await seller.getByLabel("I have read these terms and agree to them.").check(); await seller.press2("button", "Accept these terms"); await seller.getByText("You accepted. The new terms count from now on.").waitFor();
  }
});
await stage("Seller adds listings from a file, then options, a quantity price and returns", async () => {
  await ravi.reload();
  await ravi.locator("summary", { hasText: "Add many listings from a file" }).click();
  const file = (text) => ravi.getByLabel("Choose file").setInputFiles({ name: "l.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
  await file("title,description,category,price,stock\nTeak chair,Solid,Nonsense,x,1\n");
  await ravi.getByText("Row 2: Price").waitFor();
  await file('title,description,category,price,stock\nTeak chair,"Solid, hand made",Furniture,"1,250.00",10\nTeak stool,,furniture,400,5\n');
  await ravi.getByText("2 listings are ready.").waitFor();
  await ravi.locator(".ec-tool").first().getByLabel("Area within India").or(ravi.locator(".ec-tool").first().getByLabel("Within India")).selectOption({ label: "Odisha" });
  await ravi.press2("button", "Send 2 for approval");
  await ravi.getByText("2 sent for approval.").waitFor();
  const row = ravi.locator(".es-rows > li", { hasText: "Teak chair" }).first();
  await row.locator("summary", { hasText: "Options and terms" }).click();
  for (const [i, [code, name, price, stock]] of [["CH-S", "Natural", "1250", "6"], ["CH-L", "Polished", "1500", "4"]].entries()) {
    await row.getByRole("button", { name: "Add an option" }).click();
    const line = row.locator(".ec-list").first().locator(".ec-line").nth(i);
    await line.getByRole("textbox", { name: "Code" }).fill(code); await line.getByLabel("Option").fill(name); await line.getByLabel("Price (INR)").fill(price); await line.getByLabel("Stock").fill(stock);
  }
  await row.getByRole("button", { name: "Add a quantity price" }).click();
  await row.getByLabel("From quantity").fill("4"); await row.getByLabel("% off").fill("10");
  await row.getByRole("button", { name: "Add a detail" }).click(); await row.getByLabel("Detail", { exact: true }).fill("Wood"); await row.getByLabel("Value").fill("Teak");
  await row.getByLabel("Tax inside the price (%)").fill("18"); await row.getByLabel("Return period (days, 0 for none)").fill("7");
  await shot(ravi, "20-offer-editor");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await approve("Teak chair"); await approve("Teak stool");
});
await stage("Seller sets delivery, a coupon and business details", async () => {
  await ravi.reload(); await tab(ravi, "Delivery");
  await ravi.press2("button", "Add an area");
  await ravi.getByLabel("Fee (INR)").fill("80"); await ravi.getByLabel("Free from (blank for never)").fill("5000"); await ravi.locator("label", { hasText: /^Days(?! )/ }).locator("input").first().fill("4");
  await ravi.press2("button", "Save"); await ravi.waitForTimeout(400);
  await shot(ravi, "21-delivery");
  await tab(ravi, "Coupons");
  await ravi.getByRole("textbox", { name: "Code" }).fill("teak5"); await ravi.getByLabel("%", { exact: true }).fill("5"); await ravi.press2("button", "Create"); await ravi.getByText("TEAK5").waitFor();
  await tab(ravi, "Money");
  await ravi.getByLabel("Legal name").fill("Ravi Woodworks LLP"); await ravi.getByRole("textbox", { name: "Address" }).fill("Unit 4, Cuttack"); await ravi.getByLabel("Invoice prefix").fill("RW"); await ravi.press2("button", "Save"); await ravi.waitForTimeout(400);
});
const buyer = await be("buyer", "/engine/decor-odisha");
await stage("Buyer chooses an option, sees the quantity price, uses a coupon and orders", async () => {
  await buyer.press2("link", "View: Teak chair");
  await buyer.getByLabel("Natural").check(); await buyer.getByLabel("Quantity").fill("4");
  await buyer.getByText("₹1,125").waitFor();
  await shot(buyer, "22-product");
  await buyer.press2("button", "Add to basket"); await buyer.getByText("Added to your basket.").waitFor();
  await buyer.locator(".ec-buy").getByRole("button", { name: "Basket", exact: true }).click();
  await buyer.locator(".ec-basket select").first().selectOption("in");
  await buyer.locator(".ec-basket select").nth(1).selectOption({ label: "Odisha" });
  await buyer.getByText("₹80 · about 4 days").waitFor();
  await buyer.getByLabel("Coupon code").fill("NOPE"); await buyer.press2("button", "Apply"); await buyer.getByText("does not exist").waitFor();
  await buyer.getByLabel("Coupon code").fill("teak5"); await buyer.press2("button", "Apply"); await buyer.getByText("−₹225").waitFor();
  await buyer.getByRole("textbox", { name: "Name" }).fill("Meera Das"); await buyer.getByRole("textbox", { name: "Phone" }).fill("9876543210"); await buyer.getByRole("textbox", { name: "Address" }).fill("12 Temple Road"); await buyer.getByRole("textbox", { name: "Town or village" }).fill("Puri");
  await shot(buyer, "23-basket");
  await buyer.press2("button", "Place order for ₹4,355");
  await buyer.getByRole("heading", { name: "Order placed" }).waitFor();
});
await stage("Seller accepts, records payment, invoices and delivers; both write messages", async () => {
  await ravi.reload(); await ravi.press2("button", "Open: Teak chair");
  const d = ravi.getByRole("dialog");
  await d.getByText("12 Temple Road").waitFor();
  await ravi.press2("button", "Accept", d); await d.getByRole("button", { name: "Issue invoice" }).waitFor();
  await d.locator("summary", { hasText: "Record a payment" }).click(); await ravi.press2("button", "Record", d); await d.getByText("Received ₹4,355").waitFor();
  await ravi.press2("button", "Issue invoice", d); await d.getByText(/RW\/\d{4}-\d{2}\/0001/).first().click(); await d.getByText("Before tax").waitFor();
  await d.getByLabel("Write a message").fill("Leaving tomorrow"); await ravi.press2("button", "Send", d); await d.getByText("Leaving tomorrow").waitFor();
  await ravi.press2("button", "Mark delivered", d); await d.getByText("Delivered", { exact: true }).waitFor();
  await shot(ravi, "24-seller-order");
});
await stage("Buyer reads the news, completes, returns one, is refused, asks for a decision", async () => {
  await buyer.goto(`${origin}/engine/decor-odisha/account`);
  await buyer.getByText("New message").waitFor();
  await buyer.locator(".es-area > section").first().getByRole("button", { name: "Open: Teak chair" }).click();
  const d = buyer.getByRole("dialog");
  await d.getByText("Leaving tomorrow").waitFor();
  await d.locator("summary", { hasText: "Return something" }).click(); await d.getByLabel("Note for the seller").fill("Leg broken"); await d.locator("form").getByRole("button", { name: "Return something" }).click(); await d.getByText("Requested").waitFor();
  await ravi.reload(); await ravi.press2("button", "Open: Teak chair");
  const s = ravi.getByRole("dialog"); await ravi.press2("button", "Refuse", s); await s.getByText("Write a reason first.").waitFor(); await s.getByLabel("Reason or note").fill("It was fine when sent"); await ravi.press2("button", "Refuse", s); await s.getByText("Refused").waitFor();
  await buyer.reload(); await buyer.locator(".es-area > section").first().getByRole("button", { name: "Open: Teak chair" }).click();
  await d.locator("summary", { hasText: "Ask the marketplace to decide" }).click(); await d.getByLabel("What went wrong?").fill("The leg broke on the first day"); await d.locator("details[open]").getByRole("button", { name: "Send" }).click(); await d.getByText("Decision due by").waitFor();
  await shot(buyer, "25-buyer-order");
});
await stage("The owner decides with a refund; the buyer completes and reviews; the seller replies", async () => {
  await asha.reload(); await tab(asha, "Cases (1)"); await asha.press2("button", "Open: Teak chair");
  const d = asha.getByRole("dialog"); await d.getByText("Leaving tomorrow").waitFor();
  await d.getByLabel("Decision").fill("One chair refunded"); await d.getByLabel(/Refund \(0/).fill("1068.75"); await asha.press2("button", "Decide", d); await d.getByText("One chair refunded").waitFor();
  await shot(asha, "26-owner-decision");
  await buyer.reload(); await buyer.locator(".es-area > section").first().getByRole("button", { name: "Open: Teak chair" }).click();
  const b = buyer.getByRole("dialog"); await buyer.press2("button", "Confirm received", b);
  await b.getByLabel("4 out of 5").check({ force: true }); await b.getByLabel(/Your review/).fill("Lovely wood"); await buyer.press2("button", "Publish review", b); await b.getByText("Lovely wood").waitFor();
  await ravi.reload(); await tab(ravi, "Reviews"); await ravi.getByLabel("Reply or reason").fill("Thank you"); await ravi.press2("button", "Reply"); await ravi.getByText("Thank you").waitFor();
});
await stage("Provider opens a calendar; the buyer books two times; the provider moves one", async () => {
  await nila.reload();
  await nila.getByRole("textbox", { name: "Title" }).fill("Curtain fitting"); await nila.getByLabel("Category").selectOption({ label: "Furnishings" }); await nila.getByLabel("Price (INR)").fill("600");
  await nila.getByLabel("Area within India").or(nila.getByLabel("Within India")).first().selectOption({ label: "Odisha" });
  assert.equal(await nila.getByRole("textbox", { name: "Title" }).inputValue(), "Curtain fitting");
  assert.equal(await nila.getByLabel("Category").inputValue(), "furnishings");
  assert.equal(await nila.getByLabel("Price (INR)").inputValue(), "600");
  assert.ok(await nila.getByRole("button", { name: "Send for approval" }).isEnabled());
  await nila.press2("button", "Send for approval"); await nila.getByText("Waiting for approval").waitFor();
  await approve("Curtain fitting");
  await nila.reload(); await tab(nila, "Calendar"); await nila.getByLabel("Time zone").fill("Asia/Kolkata");
  for (const day of ["Sat", "Sun"]) await nila.getByLabel(day, { exact: true }).check();
  await nila.press2("button", "Save"); await nila.getByRole("button", { name: "Stop online booking" }).waitFor(); await shot(nila, "27-calendar");
  await buyer.goto(`${origin}/engine/decor-odisha`); await buyer.press2("link", "Book: Curtain fitting");
  await buyer.press2("button", "Later"); await buyer.waitForTimeout(500);
  const times = buyer.locator(".ec-time:enabled"); await times.nth(0).click(); await times.nth(9).click();
  await buyer.locator(".ec-buy select").first().waitFor(); await buyer.locator(".ec-buy").getByRole("textbox", { name: "Name" }).fill("Meera Das"); await buyer.locator(".ec-buy").getByRole("textbox", { name: "Phone" }).fill("9876543210");
  await shot(buyer, "28-booking");
  await buyer.press2("button", "Book 2 for ₹1,200"); await buyer.getByText("Booked. The provider will confirm.").waitFor();
  await nila.reload(); await tab(nila, "Calendar"); await nila.press2("button", "Open: Curtain fitting");
  const d = nila.getByRole("dialog"); await nila.press2("button", "Move to another time", d); await d.locator(".ec-time:enabled").last().click(); await d.locator("section > .vu-button", { hasText: "Move" }).click(); await d.getByText("Saved.").waitFor();
});
await stage("Counter-offer on a request", async () => {
  await buyer.goto(`${origin}/engine/decor-odisha`);
  const need = buyer.locator(".es-need"); await need.getByLabel("What do you need?").fill("Ten tables"); await need.getByLabel("Category").selectOption({ label: "Furniture" }); await need.getByLabel("Area within India").or(need.getByLabel("Within India")).selectOption({ label: "Odisha" });
  await buyer.press2("button", "Ask for quotations"); await buyer.getByText("Posted.").waitFor();
  await ravi.reload(); await ravi.getByLabel("Your total price (INR)").fill("90,000"); await ravi.getByLabel("Delivery in days").fill("20"); await ravi.press2("button", "Send quotation"); await ravi.getByRole("button", { name: "Update quotation" }).waitFor();
  await buyer.goto(`${origin}/engine/decor-odisha/account`); await buyer.locator("summary", { hasText: "Ask for a lower price" }).click(); await buyer.getByLabel("Your price (INR)").fill("80,000"); await buyer.locator(".es-needs").getByRole("button", { name: "Send" }).click(); await buyer.getByText("You asked for ₹80,000").waitFor();
  await ravi.reload(); await ravi.getByText("The buyer asks for ₹80,000").waitFor(); await ravi.press2("button", "Accept this price"); await ravi.getByText("Saved.").waitFor();
  await buyer.reload(); await buyer.locator(".es-needs").getByText("₹80,000").first().waitFor(); await buyer.press2("button", "Choose: Ravi Woodworks"); await buyer.getByText("Accepted").first().waitFor();
});
await stage("Accounts and figures agree at every level", async () => {
  await asha.reload(); await tab(asha, "Money");
  // 4,275 of goods less a 1,068.75 refund = 3,206.25; 7.5% and 2% of it.
  await asha.getByText("₹240.47").first().waitFor(); await asha.getByText("₹64.13").first().waitFor(); await shot(asha, "29-money");
  await asha.locator("summary", { hasText: "Record money received" }).first().click(); await asha.getByLabel("Reference").fill("NEFT 1"); await asha.press2("button", "Record"); await asha.getByText("Already paid ₹240.47").waitFor();
  await tab(asha, "Figures"); await asha.getByText("Best sellers").waitFor(); await shot(asha, "30-figures");
  await decor.goto(`${origin}/engine/apps/saas/${businessId}`); await tab(decor, "Performance"); await decor.getByText("Commission owed to you: ₹64.13").waitFor(); await shot(decor, "31-performance");
});
await stage("The owner turns on an automation; time passes; the seller is reminded and the owner gets a task", async () => {
  const tick = (minutes = 0) => fetch(`${origin}/local/tick?minutes=${minutes}`).then((r) => r.json());
  await asha.reload(); await tab(asha, "Automations"); await asha.getByLabel("Start from a ready one").selectOption({ label: "Chase an order nobody has accepted" }); await asha.press2("button", "Open", asha.getByRole("tabpanel"));
  await asha.locator("summary", { hasText: "Try it with an example" }).click(); await asha.getByRole("button", { name: "Try", exact: true }).click(); await asha.getByText("after 24 hours").waitFor(); await asha.getByText("after 48 hours").waitFor();
  const message = asha.getByLabel("Message"); await message.fill("Please answer {nobody}"); await asha.getByText("Put these right before saving").waitFor(); assert.equal(await asha.getByRole("button", { name: "Save as a new version" }).isDisabled(), true);
  while (await message.inputValue() !== "An order has waited a day. Please accept or cancel it.") await asha.press2("button", "Undo");
  for (const width of [390, 820, 1280]) { await asha.setViewportSize({ width, height: 900 }); await fits(asha, `automation editor ${width}`); await apart(asha, `automation editor ${width}`); if (width === 390) await shot(asha, "32-automation-editor-phone"); } await shot(asha, "33-automation-editor");
  await asha.press2("button", "Save as a new version"); await asha.getByText("It runs only after you turn it on").waitFor(); await asha.press2("button", "Turn on version 1"); await asha.getByText("On, version 1").waitFor();
  await buyer.goto(`${origin}/engine/decor-odisha`); await buyer.press2("link", "View: Teak stool"); await buyer.press2("button", "Add to basket"); await buyer.getByText("Added to your basket.").waitFor(); await buyer.locator(".ec-buy").getByRole("button", { name: "Basket", exact: true }).click();
  await buyer.locator(".ec-basket select").first().selectOption("in"); await buyer.locator(".ec-basket select").nth(1).selectOption({ label: "Odisha" }); await buyer.getByText("₹80 · about 4 days").waitFor();
  for (const [k, v] of [["Name", "Meera Das"], ["Phone", "9876543210"], ["Address", "12 Temple Road"], ["Town or village", "Puri"]]) await buyer.getByRole("textbox", { name: k }).fill(v);
  await buyer.press2("button", /Place order for/); await buyer.getByRole("heading", { name: "Order placed" }).waitFor();
  await tick(); await tick(1441); await ravi.reload(); await ravi.getByText("Automatic notice").first().waitFor(); await ravi.getByText("An order has waited a day").first().waitFor();
  await tick(1441); await asha.reload(); await asha.getByText(/has waited two days/).waitFor(); await shot(asha, "34-owner-task"); await asha.press2("button", /^Done:/); await asha.getByText(/has waited two days/).waitFor({ state: "detached" });
  await tab(asha, "Automations"); await asha.press2("button", "Activity: Chase an order nobody has accepted"); await asha.locator(".es-tag", { hasText: "Done" }).first().waitFor(); await asha.locator("summary", { hasText: "Activity" }).first().click(); await shot(asha, "35-automation-history");
});
await stage("The owner switches on pretend payments; the buyer fails once, then pays; everybody sees the same", async () => {
  await asha.reload(); await tab(asha, "Money"); await asha.getByLabel("Payment company").selectOption("simulated"); await asha.getByText("Only test mode exists today").waitFor(); await asha.locator("form", { hasText: "Payment company" }).getByRole("button", { name: "Save", exact: true }).click(); await asha.getByText("Saved.").waitFor();
  await buyer.goto(`${origin}/engine/decor-odisha/account`); await buyer.locator(".es-area > section").filter({ has: buyer.getByRole("heading", { name: "Orders" }) }).getByRole("button", { name: "Open: Teak stool" }).first().click(); const d = buyer.getByRole("dialog"); await d.getByText("Test mode. No real money moves.").waitFor();
  await d.getByRole("button", { name: /^Pay ₹480 online/ }).click(); await buyer.press2("button", "Fail (pretend)", d); await d.getByText("The last try did not go through").waitFor(); await shot(buyer, "36-pretend-payment"); await buyer.press2("button", "Pay (pretend)", d); await d.getByText("Nothing left to pay.").waitFor(); await d.getByText("Received ₹480").waitFor();
  await asha.reload(); await tab(asha, "Money"); await asha.locator(".es-rows li", { hasText: "₹480" }).getByText("Paid").waitFor(); await shot(asha, "37-payments"); await ravi.reload(); await ravi.press2("button", "Open: Teak stool"); await ravi.getByRole("dialog").getByText("Received ₹480").waitFor();
});
await stage("A seller takes everything away in one file and tries bringing it back", async () => {
  await ravi.reload(); await tab(ravi, "Your data"); const [file] = await Promise.all([ravi.waitForEvent("download"), ravi.press2("button", "Download my data")]); const path = await file.path(), data = JSON.parse(readFileSync(path, "utf8")); assert.equal(data.schema, "engine.export/v1"); assert.ok(data.counts.orders >= 3); await ravi.getByText(/records downloaded/).waitFor();
  await ravi.getByLabel("Export file").setInputFiles(path); await ravi.getByText(/0 new, 2 you already have, 0 cannot be used/).waitFor(); await ravi.getByLabel("Export file").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...data, counts: { ...data.counts, orders: 0 } })) }); await ravi.getByText("changed or is incomplete").waitFor(); await shot(ravi, "38-your-data");
});
await stage("The owner adds questions without code; the seller answers; the buyer reads them and is asked too", async () => {
  await asha.reload(); await tab(asha, "Forms"); await asha.getByText("No added fields here yet.").waitFor(); await asha.getByLabel("Category").selectOption({ label: "Furniture" });
  const add = async (n, label, kind) => { await asha.press2("button", "Add a field"); const box = asha.locator(".ea-steps > li").nth(n); await box.getByLabel("Question (English)").fill(label); await box.getByLabel("Kind of answer").selectOption({ label: kind }); return box; };
  const wood = await add(0, "Wood", "One choice"); await wood.getByLabel("Choices, one on each line").fill("Teak\nMango\nOther"); await wood.getByLabel("Must be answered").check(); await wood.getByLabel("Question (Hindi)").fill("लकड़ी");
  const which = await add(1, "Which wood?", "Text"); await which.getByLabel("Show only when").selectOption({ label: "Wood" }); await which.locator("select").last().selectOption({ label: "Other" }); await which.getByLabel("Must be answered").check(); const weight = await add(2, "Weight", "Number"); await weight.getByLabel("Unit").fill("kg");
  const preview = asha.locator(".ea-preview"); assert.equal(await preview.getByLabel(/Which wood/).count(), 0); await preview.getByLabel(/^Wood/).selectOption({ label: "Other" }); await preview.getByLabel(/Which wood/).waitFor();
  await asha.press2("button", "Remove: Weight"); assert.equal(await asha.locator(".ea-steps > li").count(), 2); await asha.press2("button", "Undo"); assert.equal(await asha.locator(".ea-steps > li").count(), 3);
  for (const width of [390, 820, 1280]) { await asha.setViewportSize({ width, height: 900 }); await fits(asha, `form builder ${width}`); await apart(asha, `form builder ${width}`); if (width === 390) await shot(asha, "39-form-builder-phone"); } await shot(asha, "40-form-builder");
  await asha.press2("button", "Save and use"); await asha.getByText(/Saved. New and changed listings/).waitFor();
  await asha.getByLabel("Form for").selectOption({ label: "Buyers' requests" }); await asha.getByLabel("Category").selectOption({ label: "Every category" }); const lift = await add(0, "Is there a lift?", "Yes or no"); await lift.getByLabel("Must be answered").check(); await asha.press2("button", "Save and use"); await asha.getByText(/Saved. New and changed listings/).waitFor();
  await ravi.reload(); const row = ravi.locator(".es-rows > li", { hasText: "Teak stool" }).filter({ hasText: "Marketplace details" }).first(); await row.getByLabel(/^Wood/).selectOption({ label: "Other" }); await row.getByRole("button", { name: "Save details" }).click(); await row.getByText("Please answer: Which wood?").waitFor(); await row.getByLabel(/Which wood/).fill("Sal"); await row.getByLabel(/^Weight/).fill("4.5"); await shot(ravi, "41-seller-answers"); await row.getByRole("button", { name: "Save details" }).click(); await row.getByText("Awaiting approval").or(row.locator('[data-state="pending"]')).first().waitFor();
  await asha.reload(); await asha.getByText("Sal", { exact: true }).waitFor(); await asha.press2("button", /^(Approve|Publish): Teak stool/); await asha.getByText("Sal", { exact: true }).waitFor({ state: "detached" });
  await buyer.goto(`${origin}/engine/decor-odisha`); await buyer.press2("link", "View: Teak stool"); await buyer.getByText("4.5 kg").waitFor(); await buyer.getByText("Which wood?").waitFor(); await shot(buyer, "42-buyer-reads-answers");
  await buyer.goto(`${origin}/engine/decor-odisha`); const need = buyer.locator(".es-need"); await need.getByLabel("What do you need?").fill("Five beds"); await need.getByLabel("Category").selectOption({ label: "Furniture" }); await need.getByLabel("Area within India").or(need.getByLabel("Within India")).selectOption({ label: "Odisha" }); await need.getByLabel(/Is there a lift/).waitFor(); await buyer.press2("button", "Ask for quotations"); await buyer.getByText("Please answer: Is there a lift?").waitFor(); await need.getByLabel(/Is there a lift/).selectOption({ label: "No" }); await buyer.press2("button", "Ask for quotations"); await buyer.getByText("Posted.").waitFor();
  await ravi.reload(); await ravi.locator(".es-needs li", { hasText: "Five beds" }).getByText("Is there a lift?").waitFor();
});
for (const page of people.values()) await page.context().close();
people.clear();
let looked = 0, audited = 0;
const violations = new Map(), axePath = join(process.env.PLAYWRIGHT_DIR, "node_modules", "axe-core", "axe.min.js"), axe = existsSync(axePath) ? readFileSync(axePath, "utf8") : undefined;
if (process.env.SWEEP !== "0") for (const [who, path] of [["buyer", "/engine/decor-odisha"], ["buyer", "/engine/decor-odisha/account"], ["ravi", "/engine/decor-odisha/seller"], ["nila", "/engine/decor-odisha/provider"], ["asha", "/engine/decor-odisha/admin"]].filter(([, path]) => new RegExp(process.env.SWEEP ?? "").test(path))) {
  const p = await be(who, path);
  for (const lang of ["en", "hi", "or"]) {
    await p.goto(`${origin}${path}?lang=${lang}`);
    await p.locator(path.endsWith("odisha") ? ".es-listings a" : path.endsWith("account") ? ".es-rows li" : '[role="tab"]').first().waitFor();
    const tabs = await p.getByRole("tab").count();
    for (let n = 0; n < Math.max(1, tabs); n += 1) {
      if (tabs) { await p.getByRole("tab").nth(n).click(); await p.waitForTimeout(150); }
      for (const width of [390, 820, 1440]) { await p.setViewportSize({ width, height: 900 }); await apart(p, `${path} ${lang} ${width} tab ${n}`); await fits(p, `${path} ${lang} ${width} tab ${n}`); looked += 1; if (width === 390 && lang === "hi") await shot(p, `phone-${path.split("/").pop()}-${n}`); }
      // Every control a person can use must have a name.
      const nameless = await p.evaluate(() => [...document.querySelectorAll("button, a[href], input, select, textarea")].filter((e) => e.checkVisibility() && !(e.labels?.length || e.getAttribute("aria-label") || e.textContent.trim() || e.title)).map((e) => e.outerHTML.slice(0, 120)));
      assert.deepEqual(nameless, [], `${path} ${lang}`);
      if (axe) { await p.setViewportSize({ width: 390, height: 900 }); await p.evaluate(axe); const r = await p.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })); audited += 1; for (const v of r.violations) violations.set(`${v.id} (${v.impact}): ${v.nodes[0].target} ${v.nodes[0].failureSummary?.split("\n")[1]?.trim() ?? ""}`, (violations.get(v.id) ?? 0) + v.nodes.length); }
    }
    if (path.endsWith("odisha")) { await p.locator(".es-listings a").first().press("Enter"); await p.locator(".ec-buy").waitFor(); for (const width of [390, 820, 1440]) { await p.setViewportSize({ width, height: 900 }); await fits(p, `item ${lang} ${width}`); looked += 1; if (width === 390 && lang === "hi") await shot(p, "phone-item"); } }
  }
  await p.context().close(); people.clear();
}
console.log(`${looked} screen, language and width combinations fit; ${clicks} presses.`);
await browser.close();
console.log(axe ? `${audited} accessibility audits (axe-core, WCAG 2.2 A and AA): ${violations.size} kinds of violation` : "axe-core not installed; no accessibility audit");
for (const v of violations.keys()) console.log("  ", v);
assert.equal(violations.size, 0, "accessibility violations");
for (const [name, ms] of stages) console.log(`${String(ms).padStart(6)} ms  ${name}`);
assert.deepEqual(problems, []);
console.log("PASS");
