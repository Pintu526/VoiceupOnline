// Shared browser helpers for the manual acceptance scripts: people, a ready marketplace, layout checks and accessibility audits.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const playwright = createRequire(join(process.env.PLAYWRIGHT_DIR, "package.json"))(process.env.PLAYWRIGHT_PACKAGE ?? "playwright-core");
export const OD = ["in", "in-state-odisha"];
export async function openBrowser({ origin = process.env.ENGINE_ORIGIN ?? "http://127.0.0.1:4348", shots = process.argv[2], engine = process.env.BROWSER ?? "chromium" } = {}) {
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await playwright[engine].launch({ executablePath: engine === "chromium" ? process.env.CHROMIUM_PATH : process.env.FIREFOX_PATH, args: engine === "chromium" ? (process.env.CHROMIUM_ARGS ?? "").split(" ").filter(Boolean) : [] });
  const people = new Map(), problems = [], stages = [], audits = { count: 0, found: new Map() };
  const axePath = join(process.env.PLAYWRIGHT_DIR, "node_modules", "axe-core", "axe.min.js"), axe = existsSync(axePath) ? readFileSync(axePath, "utf8") : undefined;
  async function be(name, to, viewport = { width: 1280, height: 900 }) {
    const context = await browser.newContext({ viewport }), page = await context.newPage(); people.set(name, page); page.setDefaultTimeout(20000);
    page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`)); page.on("console", (m) => { if (m.type() === "error" && !/status of 40[0-9]|status of 422|status of 503|favicon/.test(m.text())) problems.push(`${name}: ${m.text()}`); });
    await page.goto(`${origin}/local/as/${name}?to=${encodeURIComponent(to)}`); await page.waitForURL(`${origin}${to}`);
    page.do = async (role, label, scope = page) => { await scope.getByRole(role, { name: label }).first().click(); };
    return page;
  }
  const api = (page, fn, args) => page.evaluate(async ([name, body]) => { const { access_token } = JSON.parse(localStorage.getItem("voiceup-auth-session-v2")); const r = await fetch(`/rest/v1/rpc/voiceup_engine_${name}`, { method: "POST", headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json" }, body: JSON.stringify(body) }); const value = await r.json(); if (!r.ok) throw new Error(`${name}: ${JSON.stringify(value)}`); return value; }, [fn, args]);
  // With an open panel, what is on the screen; else the whole page.
  const shot = async (page, name) => shots ? page.screenshot({ path: join(shots, `${name}.png`), fullPage: !await page.locator("dialog[open], [role=dialog]").count() }) : undefined;
  async function stage(name, work) { const start = performance.now(); try { return await work(); } catch (e) { for (const [who, page] of people) if (!page.isClosed()) await shot(page, `failed-${who}`); console.log("FAILED", name); throw e; } finally { stages.push([name, Math.round(performance.now() - start)]); } }
  async function layout(page, name, widths = [390, 820, 1280]) {
    await page.locator("main").first().waitFor();
    for (const width of widths) { await page.setViewportSize({ width, height: 900 });
      const bad = await page.evaluate(() => { const out = [], over = document.documentElement.scrollWidth - innerWidth; if (over > 1) out.push(`scrolls sideways by ${over}px`);
        // An open dialog lies over the page on purpose: then only its own fields are compared.
        const dialog = [...document.querySelectorAll("dialog[open], [role=dialog]")].at(-1), boxes = [...(dialog ?? document.querySelector("main")).querySelectorAll("input, select, textarea, button")].filter((e) => e.checkVisibility() && !e.closest(".ec-rate, [role=tablist]")).map((e) => ({ e, r: e.getBoundingClientRect(), p: e.closest(".es-panel, .ec-buy, form")?.getBoundingClientRect() })).filter((x) => x.r.width > 2);
        boxes.forEach((a, i) => { if (a.p && (a.r.right > a.p.right + 1 || a.r.left < a.p.left - 1)) out.push(`sticks out: ${a.e.outerHTML.slice(0, 90)}`); for (const b of boxes.slice(i + 1)) if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) out.push(`overlap: ${a.e.outerHTML.slice(0, 60)} / ${b.e.outerHTML.slice(0, 60)}`); }); return out.slice(0, 4); });
      assert.deepEqual(bad, [], `${name} at ${width}`); }
    if (axe) { await page.evaluate(axe); const r = await page.evaluate(() => globalThis.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })); audits.count += 1; for (const v of r.violations) audits.found.set(v.id, `${name}: ${v.nodes[0].html.slice(0, 160)}`); }
  }
  async function finish() { await browser.close(); for (const [n, ms] of stages) console.log(String(ms).padStart(6), "ms ", n); console.log(`${audits.count} accessibility audits, ${audits.found.size} kinds of violation`, ...[...audits.found]); assert.deepEqual(problems, []); assert.equal(audits.found.size, 0); console.log("PASS"); }
  return { origin, be, api, shot, stage, layout, finish, browser };
}
/** The Home decor blueprint, a business and one Odisha marketplace, made through the ordinary functions. */
export async function readyMarketplace({ be, api, origin }) {
  const voiceup = await be("voiceup", "/engine/admin"); await voiceup.getByRole("button", { name: "Offer to customers" }).first().click(); await voiceup.getByText("On offer").first().waitFor();
  const features = ["listings", "reverse-marketplace", "participant-plans"], plan = await api(voiceup, "commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: "growth", name: "Growth", priceMinor: 100, currency: "INR", interval: "month", trialDays: 14, limits: { marketplaces: 9 }, features, selfServe: true } });
  const decor = await be("decor", "/engine/apps/saas"), offers = await decor.evaluate(() => JSON.parse(localStorage.getItem("voiceup-auth-session-v2")).user.id); void offers;
  const workspace = process.env.ENGINE_WORKSPACE ?? "ws-decor", { businessId } = await api(decor, "saas_create_business", { p_input: { blueprint: "home-decor", name: "Home Decor SaaS", slug: "decor-saas", workspaceId: workspace, planId: plan.planId }, p_idempotency_key: "create-business-1" });
  const full = await api(decor, "commercial_create_plan", { p_issuer_type: "saas_business", p_issuer_id: businessId, p_input: { key: "full", name: "Full", priceMinor: 499900, currency: "INR", interval: "month", commissionBps: 200, limits: { admins: 2, sellers: 9, providers: 9, listings: 99 }, features } });
  const asha = await be("asha", "/engine"), email = await asha.evaluate(() => JSON.parse(localStorage.getItem("voiceup-auth-session-v2")).user.email), m = await api(decor, "saas_provision_marketplace", { p_business_id: businessId, p_input: { name: "Decor Odisha", slug: "decor-odisha", ownerEmail: email, planId: full.planId, rights: [{ territory: OD, category: [] }] }, p_idempotency_key: "market-odisha-1" });
  const [i] = await api(asha, "saas_my_invitations", {}); await api(asha, "saas_accept_invitation", { p_invitation_id: i.invitationId }); await voiceup.context().close(); await decor.context().close();
  const inst = { p_installation_id: m.installationId };
  async function seller(name, title, kind = "product") { const page = await be(name, "/engine/decor-odisha"); await api(page, "market_apply", { ...inst, p_kind: kind, p_display_name: title, p_about: "" }); const a = (await api(asha, "market_applications", inst)).find((x) => x.status === "pending" && x.name === title); await api(asha, "market_review_application", { p_application_id: a.applicationId, p_approve: true, p_note: null }); return page; }
  async function offer(page, input) { const l = await api(page, "market_save_listing", { ...inst, p_listing_id: null, p_input: { kind: "product", description: "", category: ["furniture"], territory: OD, currency: "INR", stock: 5, ...input }, p_expected_revision: null }); return api(asha, "market_review_listing", { p_listing_id: l.listingId, p_expected_revision: l.revision, p_publish: true, p_note: null }); }
  return { asha, inst, seller, offer, base: `${origin}/engine/decor-odisha` };
}
