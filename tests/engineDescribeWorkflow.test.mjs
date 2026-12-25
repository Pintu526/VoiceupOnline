// Reading a business description, the provider-independent assistant around it, and the workflow kernel. No database, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { compareProposals, interpretBusiness, needKeys } from "../src/engine/saas/describe/interpret.ts";
import { createAssistant, defaultBudget } from "../src/engine/saas/describe/assistant.ts";
import { describeCopy } from "../src/engine/saas/describe/copy.ts";
import { statePlaces } from "../src/engine/saas/describe/places.ts";
import { industryBlueprints } from "../src/engine/saas/blueprints.ts";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../src/businessOs/geography/IndiaAdministrativeHierarchy.ts";
import { actions, advance, answer, cancel, findChainReactions, pause, Refused, resume, simulate, startRun, tryAgain, validateWorkflow } from "../src/engine/workflow/kernel.ts";
import { workflowTemplates } from "../src/engine/workflow/templates.ts";

const context = { blueprints: industryBlueprints.map((b) => ({ blueprint: b.key, industry: b.industry, categories: b.categories })),
  places: statePlaces(INDIA_STATE_AND_UNION_TERRITORY_NAMES.map((name) => ({ id: `in-state-${name.toLowerCase().replace(/[^a-z]+/g, "-")}`, name }))) };
const read = (text) => interpretBusiness(text, context);
const values = (list) => list.map((x) => x.value);

test("an English description fills the form, and every fact quotes the person's words", () => {
  const text = "I want a marketplace called Utkal Decor for furniture and curtains in Odisha, with fitting services. 5% commission, ₹1,999 a month and 14 days free. Buyers pay by UPI and want delivery with live tracking. No reviews.";
  const p = read(text);
  assert.equal(p.source, "rules"); assert.equal(p.blueprint.value, "home-decor"); assert.equal(p.name.value, "Utkal Decor");
  assert.deepEqual(values(p.offers), ["service"]); assert.deepEqual(values(p.categories), ["furniture"]); assert.deepEqual(values(p.places), ["in-state-odisha"]);
  assert.equal(p.commissionBps.value, 500); assert.deepEqual(p.price.value, { minor: 199900, currency: "INR", interval: "month" }); assert.equal(p.trialDays.value, 14);
  assert.deepEqual(values(p.needs), ["delivery", "onlinePayment", "tracking"]); assert.deepEqual(values(p.unwanted), ["reviews"]); assert.deepEqual(p.questions, []);
  for (const fact of [p.blueprint, p.name, ...p.offers, ...p.categories, ...p.places, p.commissionBps, p.price, p.trialDays, ...p.needs, ...p.unwanted]) assert.ok(text.includes(fact.because), fact.because);
  assert.deepEqual(read(text), p, "the same words give the same proposal");
});
test("Hindi and Odia descriptions are understood, with their own digits and endings", () => {
  const hi = read("बिहार में घी और गोबर के उत्पाद बेचने का मार्केटप्लेस, नाम गौधन बाज़ार है। १२% कमीशन, ₹५०० हर महीने, ३० दिन मुफ़्त। ऑनलाइन भुगतान नहीं चाहिए।");
  assert.equal(hi.blueprint.value, "natural-products"); assert.equal(hi.name.value, "गौधन बाज़ार"); assert.deepEqual(values(hi.offers), ["product"]); assert.deepEqual(values(hi.places), ["in-state-bihar"]);
  assert.equal(hi.commissionBps.value, 1200); assert.equal(hi.price.value.minor, 50000); assert.equal(hi.trialDays.value, 30); assert.deepEqual(values(hi.unwanted), ["onlinePayment"]); assert.deepEqual(hi.needs, []);
  const or = read("ଓଡ଼ିଶାରେ ପୂଜା ପାଇଁ ପଣ୍ଡିତ ସେବା, ବୁକିଂ ସହ। ୮% କମିସନ।");
  assert.equal(or.blueprint.value, "panditonline"); assert.deepEqual(values(or.offers), ["service"]); assert.deepEqual(values(or.places), ["in-state-odisha"]); assert.equal(or.commissionBps.value, 800); assert.deepEqual(values(or.needs), ["booking"]);
});
test("every industry is recognised from an ordinary sentence, and doubt is a question rather than a guess", () => {
  for (const [text, key] of [["Curtains and lamps from local carpenters", "home-decor"], ["Panchagavya from gaushalas", "natural-products"], ["Find tutors for CBSE students", "teachtoday"], ["Book a pandit for a puja", "panditonline"], ["Nurses for elderly care at home", "nursing-hub"], ["Caterers and sweets for functions", "catering-hub"]]) assert.equal(read(text).blueprint?.value, key, text);
  const none = read("Something for my town"); assert.equal(none.blueprint, undefined); assert.deepEqual(none.questions, ["industry", "offering", "area", "income"]);
  const both = read("teachers and nurses"); assert.equal(both.blueprint, undefined); assert.deepEqual([...both.alternatives].sort(), ["nursing-hub", "teachtoday"]);
  assert.deepEqual(values(read("Tutors in Japan and Kenya").places), ["jp", "ke"]);
  for (const text of ["commission of 250%", "", "🙂".repeat(3000), "a 5% discount"]) assert.equal(read(text).commissionBps, undefined, text.slice(0, 20));
  assert.equal(read("We are not a school").blueprint, undefined);
});
test("two versions of a description are compared field by field", () => {
  assert.deepEqual(compareProposals(read("Curtains, 5% commission"), read("Curtains and lamps, 7% commission, with coupons")), [{ field: "commissionBps", before: "500", after: "700" }, { field: "needs.coupons", before: null, after: "coupons" }]);
  assert.deepEqual(compareProposals(read("Curtains"), read("Curtains")), []);
});
test("the helper's text exists in three languages, and each thing it can recognise has a name", () => {
  for (const [key, row] of Object.entries(describeCopy)) { assert.equal(row.length, 3, key); row.forEach((x) => assert.ok(x.trim(), key)); assert.equal(new Set(row.map((x) => (x.match(/\{\w+\}/g) ?? []).join())).size, 1, key); if (!/whatsapp/.test(key)) assert.ok(/[\u0900-\u097f]/.test(row[1]) && /[\u0b00-\u0b7f]/.test(row[2]), key); }
  for (const key of needKeys) assert.ok(describeCopy[key], key);
  assert.match(describeCopy.rules[0], /not AI/);
});

const provider = (answer, cost = 0, extra = {}) => ({ id: "imitation", simulated: true, calls: 0, estimate: () => ({ inputTokens: 100, outputTokens: 100, costMinor: cost, currency: "INR" }), async complete() { this.calls += 1; if (answer instanceof Error) throw answer; return { answer, usage: this.estimate() }; }, ...extra });
test("without a provider the rules answer alone, and say so", async () => {
  const r = await createAssistant(undefined).propose("Curtains in Odisha", context);
  assert.equal(r.outcome, "not-connected"); assert.equal(r.proposal.source, "rules");
});
test("a trade without ready categories gets the general blueprint and the owner's own words as categories", () => {
  const own = (text) => { const p = read(text); return [p.blueprint?.value, p.name?.value, p.own.map((x) => x.value)]; };
  assert.deepEqual(own("Utkal Loom is a marketplace for sarees, shawls, stoles and bedspreads from weavers in Odisha."), ["any-goods", "Utkal Loom", ["Sarees", "Shawls", "Stoles", "Bedspreads"]]); assert.deepEqual(own("A platform where farmers can hire tractors, harvesters and drones"), ["any-services", undefined, ["Tractors", "Harvesters", "Drones"]]); assert.deepEqual(own("Plumbing and electrical repair services in Cuttack")[2], ["Plumbing", "Electrical repair"]);
  assert.deepEqual(own("A marketplace called Vahan for second-hand cars & bikes"), ["any-goods", "Vahan", ["Second-hand cars", "Bikes"]]); assert.deepEqual(own("ओडिशा में साड़ी, शॉल और चादर का मार्केटप्लेस।")[2], ["साड़ी", "शॉल", "चादर"]); assert.deepEqual(own("ଓଡ଼ିଶାରେ ଶାଢ଼ୀ, ଶାଲ୍ ଓ ଚାଦର ର ମାର୍କେଟପ୍ଲେସ")[2], ["ଶାଢ଼ୀ", "ଶାଲ୍", "ଚାଦର"]);
  assert.deepEqual(own("Kosala Craft is a marketplace for clay lamps, brass bowls, baskets and wall art from craft families"), ["any-goods", "Kosala Craft", ["Clay lamps", "Brass bowls", "Baskets", "Wall art"]], "one word of a list does not make an industry"); assert.equal(own("A home decor marketplace for clay lamps, brass bowls, baskets and wall art")[0], "home-decor", "said outside the list it does");
  for (const [text, blueprint, name, list] of [["MediShop sells bandages, wheelchairs and masks from pharmacies", "any-goods", "MediShop", 3], ["RentKaro is a platform to rent cameras, tents and bicycles", "any-goods", "RentKaro", 3], ["FixIt connects people with plumbers, electricians, carpenters and painters", "any-services", "FixIt", 4],
    ["Books Adda is a marketplace for school books, stationery and bags", "any-goods", "Books Adda", 3], ["PetPal is a marketplace for dog food, toys, grooming and vet visits", "any-business", "PetPal", 4], ["Millet Mart: a marketplace for ragi, jowar, millet cookies and ghee", "any-goods", "Millet Mart", 4]]) { const got = own(text); assert.deepEqual([got[0], got[1], got[2].length], [blueprint, name, list], text); }
  assert.equal(own("Goudhan is a marketplace for ghee, panchagavya, pooja goods and compost from gaushalas in Odisha")[0], "natural-products"); assert.equal(own("A tuition platform for maths, physics and chemistry in Cuttack")[0], "teachtoday");
  assert.deepEqual(own("Goudhan is a marketplace for ghee and compost from gaushalas")[0], "natural-products", "a known trade keeps its own"); assert.deepEqual(own("Something for my town"), [undefined, undefined, []]); assert.ok(own(`A shop for ${Array.from({ length: 30 }, (_, i) => `thing ${i}`).join(", ")}`)[2].length <= 12);
});
test("a provider may add only allowlisted facts that quote the description; the rules' own reading wins", async () => {
  const text = "Handmade seats for homes, 5% commission. No coupons. Shoppers talk to makers.";
  const good = provider({ blueprint: { value: "home-decor", because: "Handmade seats" }, categories: [{ value: "home-decor:handicrafts", because: "Handmade" }, { value: "home-decor:invented", because: "Handmade" }, { value: "natural-products:dairy", because: "homes" }], needs: [{ value: "messages", because: "talk to makers" }, { value: "coupons", because: "coupons" }, { value: "video", because: "not in the text" }] });
  const r = await createAssistant(good).propose(text, context);
  assert.equal(r.outcome, "used"); assert.equal(r.simulated, true); assert.equal(r.proposal.source, "assistant"); assert.equal(r.proposal.blueprint.value, "home-decor");
  assert.deepEqual(values(r.proposal.categories), ["handicrafts"]); assert.deepEqual(values(r.proposal.needs), ["messages"]); assert.equal(r.proposal.commissionBps.value, 500); assert.equal(r.dropped, 3);
  const wins = await createAssistant(provider({ blueprint: { value: "natural-products", because: "Curtains" } })).propose("Curtains and lamps", context); assert.equal(wins.proposal.blueprint.value, "home-decor");
  for (const bad of ["<script>", null, [], { sql: "drop table" }, { blueprint: { value: "home-decor", because: "x" }, code: "1" }]) { const x = await createAssistant(provider(bad)).propose(text, context); assert.equal(x.outcome, "rejected"); assert.equal(x.proposal.source, "rules"); }
});
test("cost needs a yes, limits hold, and failure falls back to the rules", async () => {
  const paid = provider({}, 50), budget = { ...defaultBudget, maxCostMinor: 120 };
  assert.equal((await createAssistant(paid).propose("Curtains", context)).outcome, "over-budget", "nothing may cost money by default");
  assert.equal((await createAssistant(paid, budget).propose("Curtains", context)).outcome, "declined"); assert.equal(paid.calls, 0);
  const seen = [], a = createAssistant(paid, budget, async (c) => { seen.push(c.costMinor); return true; });
  assert.deepEqual([(await a.propose("Curtains", context)).outcome, (await a.propose("Curtains", context)).outcome, (await a.propose("Curtains", context)).outcome], ["used", "used", "over-budget"]);
  assert.deepEqual(seen, [50, 50]); assert.deepEqual(a.spent(), { calls: 2, tokens: 400, costMinor: 100 });
  const failing = createAssistant(provider(new Error("down"))); assert.equal((await failing.propose("Curtains", context)).outcome, "failed"); assert.equal(failing.spent().calls, 1, "a failed call still counts");
  let stopped = false; const slow = provider({}, 0, { complete: (_, signal) => new Promise(() => signal.addEventListener("abort", () => { stopped = true; })) });
  assert.equal((await createAssistant(slow, { ...defaultBudget, timeoutMs: 20 }).propose("Curtains", context)).outcome, "failed"); assert.ok(stopped);
  assert.equal((await createAssistant(provider({}), { ...defaultBudget, maxTokens: 150 }).propose("Curtains", context)).outcome, "over-budget");
});

const base = structuredClone(workflowTemplates[0]), minute = 60000, day = 1440;
const change = (fn, from = base) => { const w = structuredClone(from); fn(w); return w; };
const codes = (w, rights) => [...new Set(validateWorkflow(w, rights).map((i) => i.code))];
test("every template is valid, survives export and import, and cannot set another off for ever", () => {
  for (const w of workflowTemplates) { assert.deepEqual(validateWorkflow(w), [], w.key); assert.deepEqual(validateWorkflow(JSON.parse(JSON.stringify(w))), []); }
  assert.deepEqual(findChainReactions(workflowTemplates), []);
});
test("a workflow that loops, dangles, holds code or reaches past its author's rights is refused", () => {
  assert.deepEqual(codes(change((w) => { w.steps[5].next = "first-day"; })), ["loop"]);
  assert.deepEqual(codes(change((w) => { w.steps[0].next = "nowhere"; })), ["unknown", "unreachable"]);
  assert.deepEqual(codes(change((w) => { w.steps.push({ id: "alone", type: "end", result: "done" }); })), ["unreachable"]);
  assert.deepEqual(codes(change((w) => { w.steps[1].id = "first-day"; })).includes("duplicate"), true);
  assert.deepEqual(codes(change((w) => { w.steps[2].action = "run_sql"; })).includes("unknown"), true);
  assert.deepEqual(codes(change((w) => { w.steps[2].action = "constructor"; })).includes("unknown"), true);
  assert.deepEqual(codes(change((w) => { w.steps[2].script = "alert(1)"; })), ["unknown"]);
  assert.deepEqual(codes(change((w) => { w.steps[2].with.message = "{password}"; })), ["unknown"]);
  assert.deepEqual(codes(change((w) => { w.steps[1].when = { field: "status", is: ">", value: 3 }; })), ["invalid"]);
  assert.deepEqual(codes(change((w) => { w.steps[0].minutes = 0.5; })), ["invalid"]);
  assert.deepEqual(codes(base, new Set([actions.notify.needs])), ["forbidden"]); assert.deepEqual(codes(base, new Set([actions.notify.needs, actions.create_task.needs])), []);
  for (const junk of [null, 5, "x", [], {}, { steps: null }]) assert.ok(validateWorkflow(junk).length);
  const task = (key, event) => ({ schema: "engine.workflow/v1", key, version: 1, name: key, trigger: { type: "event", event }, start: "a", steps: [{ id: "a", type: "do", action: "create_task", with: { for: "seller", title: "t" }, next: "b" }, { id: "b", type: "end", result: "done" }] });
  assert.deepEqual(findChainReactions([task("one", "order.placed"), task("two", "task.created")]), [["two"]]);
});
const world = (facts, fail = []) => { const done = new Map(); return { facts: async () => facts, done, calls: [], async act(action, input, once) { this.calls.push(once); const e = fail.shift(); if (e) throw e; done.set(once, { action, input }); } }; };
test("a run waits, looks at the record again and acts once, however often it is called", async () => {
  const facts = { orderId: "o1", status: "placed" }, x = world(facts);
  let run = await advance(base, startRun(base, "r1", 0), 0, x); assert.equal(run.status, "waiting"); assert.deepEqual(await advance(base, run, 5 * minute, x), run);
  run = await advance(base, run, day * minute, x); assert.deepEqual([...x.done.keys()], ["r1:remind"]); assert.equal(run.status, "waiting");
  assert.deepEqual(await advance(base, run, day * minute, x), run); assert.equal(x.calls.length, 1);
  facts.status = "accepted"; run = await advance(base, run, 2 * day * minute, x); assert.equal(run.status, "done"); assert.equal(x.done.size, 1, "an accepted order is not escalated");
  await assert.rejects(advance({ ...base, version: 2 }, run, 0, x), /version_changed/);
  assert.throws(() => startRun(change((w) => { w.start = "?"; }), "r", 0), /workflow_invalid/);
});
test("failure is tried again on time, then waits for a person; a refusal is not repeated", async () => {
  const facts = { orderId: "o1", status: "placed" }, x = world(facts, [new Error("busy"), new Error("busy"), new Error("busy"), new Error("busy")]);
  let run = await advance(base, startRun(base, "r2", 0), 0, x), now = day * minute;
  for (let i = 0; i < 3; i += 1) { run = await advance(base, run, now, x); assert.equal(run.status, "waiting"); now += 10 * 2 ** i * minute; } // each pause is twice the last
  run = await advance(base, run, now, x); assert.equal(run.status, "failed"); assert.equal(run.history.at(-1).detail, "busy"); assert.equal(new Set(x.calls).size, 1);
  run = await advance(base, tryAgain(run, now), now, x); assert.equal(run.status, "waiting"); assert.equal(x.done.size, 1);
  const y = world(facts, [new Refused("not allowed")]); run = await advance(base, await advance(base, startRun(base, "r3", 0), 0, y), day * minute, y); assert.equal(run.status, "failed"); assert.equal(y.calls.length, 1);
});
test("a person answers in their own role and in time; pausing stops the clock; cancelling is final", async () => {
  const w = workflowTemplates[1], facts = { orderId: "o9", status: "placed", amountMinor: 6000000, buyerOrders: 0 }, x = world(facts);
  const asked = await advance(w, startRun(w, "r4", 0), 0, x); assert.equal(asked.status, "asking");
  assert.throws(() => answer(w, asked, "seller", true, 1), /wrong_role/); assert.throws(() => answer(w, asked, "marketplace-owner", true, 13 * 60 * minute), /too_late/);
  assert.equal((await advance(w, answer(w, asked, "marketplace-owner", false, 1), 1, x)).status, "stopped"); assert.equal(x.done.get("r4:cancel").action, "cancel_order");
  const paused = pause(asked, 60 * minute); assert.equal((await advance(w, paused, 99 * day * minute, x)).status, "paused");
  const back = resume(paused, 11 * 60 * minute); assert.equal(back.wakeAt, 22 * 60 * minute); assert.throws(() => resume(back, 0), /not_paused/);
  const over = cancel(back, 1); assert.equal((await advance(w, over, 1e12, x)).status, "cancelled"); assert.throws(() => cancel(over, 2), /already_over/);
});
test("a simulation shows what would happen and touches nothing", async () => {
  const s = await simulate(base, { orderId: "o1", status: "placed" }); assert.equal(s.status, "done"); assert.equal(s.minutes, 2 * day);
  assert.deepEqual(s.would.map((x) => [x.after, x.action]), [[day, "notify"], [2 * day, "create_task"]]); assert.equal(s.would[1].input.title, "Order o1 has waited two days");
  const large = workflowTemplates[1], facts = { orderId: "o", status: "placed", amountMinor: 9e6, buyerOrders: 0 };
  assert.equal((await simulate(large, facts, { "ask-owner": false })).status, "stopped"); assert.deepEqual((await simulate(large, facts)).would.map((x) => x.input), [{ as: "large" }]);
  assert.deepEqual((await simulate(large, { ...facts, amountMinor: null })).would, [], "an unknown amount is not a large one");
});
