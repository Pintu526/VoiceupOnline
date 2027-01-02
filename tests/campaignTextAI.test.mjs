import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequest, planTask, readModelJson, removeInventedContacts } from "../functions/api/voiceup-campaign-text-ai.js";
import { onRequest as onBannerRequest } from "../functions/api/voiceup-campaign-banner-ai.js";
import {
  campaignAiFailure, extractAuthorityDetails, generateCampaignText, improveCampaignBrief, rewriteCampaignText, unsuppliedFigures
} from "../src/ai/campaignTextProvider.ts";

const host = "voiceup-staging.pages.dev";
const offices = [{ id: "office-cm", label: "Chief Minister, Chief Minister Office" }];
const draft = {
  title: "Title", subtitle: "Subtitle", summary: "Summary", fullDescription: "Description", objectives: ["One"], problemStatement: "Problem",
  expectedOutcome: "Outcome", hashtags: ["#One"], whatsappMessage: "Message", facebookPost: "Post", xPost: "X", linkedInPost: "Post",
  emailSubject: "Subject", emailBody: "Body", pressRelease: "Release", volunteerPlan: ["Step"], qrPosterHeadline: "Scan",
  category: "Civic", offices: [{ id: "office-cm", reason: "Receives state requests" }, { id: "invented", reason: "No" }]
};
const chat = value => ({ choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) } }] });

function setup(answer) {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../cloudflare/campaign-banner-ai/quota.sql", import.meta.url), "utf8"));
  const calls = [];
  return {
    db, calls,
    env: {
      BANNER_AI_FREE_PLAN_CONFIRMED: "true",
      BANNER_AI_ALLOWED_HOSTS: host,
      BANNER_AI_AUTH_URL: "https://auth.example/auth/v1/user",
      CAMPAIGN_BANNER_AI: { run: async (model, options) => { calls.push({ model, options }); return typeof answer === "function" ? answer(model) : answer; } },
      CAMPAIGN_BANNER_QUOTA: { prepare: sql => ({ bind: (...args) => ({ run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }) }) }) }
    }
  };
}
function request(body, { at = host, origin, headers = {}, method = "POST" } = {}) {
  return new Request(`https://${at}/api/voiceup-campaign-text-ai`, {
    method, headers: { Origin: origin ?? `https://${at}`, "Content-Type": "application/json", ...headers },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {})
  });
}
const brief = { task: "brief", language: "English", title: "Clean water", goal: "Safe water", location: "Odisha" };
const signedIn = { Authorization: "Bearer session", apikey: "public-key" };
/** Stands in for Development sign-in checks only. */
async function withAuth(status, work, user = { id: "user-1" }) {
  const original = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => { seen.push({ url: String(url), options }); return Response.json(user, { status }); };
  try { await work(seen); } finally { globalThis.fetch = original; }
}

test("text AI refuses other hosts, missing bindings, other origins, wrong methods and bad bodies before any provider call", async () => {
  const { env, calls, db } = setup(chat({ title: "T", goal: "G" }));
  const status = async (...args) => (await onRequest({ request: request(...args), env })).status;
  assert.equal(await status(brief, { at: "voiceup.live" }), 404);
  assert.equal(await status(brief, { at: "localhost" }), 404);
  assert.equal(await status(brief, { at: "evilvoiceup-staging.pages.dev" }), 404);
  assert.equal((await onRequest({ request: request(brief), env: {} })).status, 503);
  assert.equal(await status(brief, { origin: "https://other.example" }), 403);
  assert.equal(await status(brief, { method: "GET" }), 405);
  assert.equal(await status("{"), 400);
  assert.equal(await status({ ...brief, language: "French" }), 400);
  assert.equal(await status({ ...brief, phone: "9999999999" }), 400);
  assert.equal(await status({ ...brief, goal: "x".repeat(40000) }), 413);
  assert.equal(calls.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM banner_ai_reservations").get().n, 0);
});

test("a visitor can only improve a brief, and the guest allowance is a hard daily cap under concurrency", async () => {
  const { env, calls } = setup(chat({ title: "Better", goal: "Clearer" }));
  const denied = await onRequest({ request: request({ task: "draft", language: "English", idea: "Clean water" }), env });
  assert.equal(denied.status, 401);
  assert.equal(calls.length, 0);
  const answers = await Promise.all(Array.from({ length: 8 }, () => onRequest({ request: request(brief), env })));
  assert.equal(answers.filter(item => item.status === 200).length, 5);
  assert.equal(answers.filter(item => item.status === 429).length, 3);
  assert.equal(calls.length, 5);
});

test("a rejected or anonymous session is refused; a valid one is checked against Development only", async () => {
  const { env, calls } = setup(chat(draft));
  const body = { task: "draft", language: "Odia", idea: "Clean water", offices };
  await withAuth(401, async () => assert.equal((await onRequest({ request: request(body, { headers: signedIn }), env })).status, 401));
  await withAuth(200, async () => assert.equal((await onRequest({ request: request(body, { headers: signedIn }), env })).status, 401), { id: "a", is_anonymous: true });
  assert.equal(calls.length, 0);
  await withAuth(200, async seen => {
    const response = await onRequest({ request: request(body, { headers: signedIn }), env });
    assert.equal(response.status, 200);
    const { provider, model, result } = await response.json();
    assert.equal(provider, "cloudflare-workers-ai");
    assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
    assert.deepEqual(result.offices, [{ id: "office-cm", reason: "Receives state requests" }]);
    assert.equal(seen[0].url, "https://ravweavcfrpiykfgtmbf.supabase.co/auth/v1/user");
  });
  const prompt = JSON.stringify(calls[0].options.messages);
  assert.ok(prompt.includes("Odia") && !prompt.includes("session") && !prompt.includes("user-1"));
});

test("text and banner allowances do not consume each other", async () => {
  const { env, db } = setup(model => model.includes("flux") ? { image: "/9j/TEST" } : chat({ title: "T", goal: "G" }));
  for (let i = 0; i < 6; i += 1) await onRequest({ request: request(brief), env });
  const banner = () => onBannerRequest({ request: new Request(`https://${host}/api/voiceup-campaign-banner-ai`, {
    method: "POST", headers: { Origin: `https://${host}`, "Content-Type": "application/json", Authorization: "Bearer session", apikey: "public-key" }, body: JSON.stringify({ title: "T", goal: "G" })
  }), env });
  const statuses = [];
  await withAuth(200, async () => {
    for (let i = 0; i < 6; i += 1) statuses.push((await banner()).status);
  });
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM banner_ai_reservations").get().n, 10);
});

test("unusable answers and provider failures are reported, never dressed up as text", async () => {
  for (const answer of [chat("Sorry, no."), chat({ title: "Only a title" }), chat({ title: "T", goal: "x".repeat(2000) }), {}, null]) {
    assert.equal((await onRequest({ request: request(brief), env: setup(answer).env })).status, 502);
  }
  const broken = setup(() => { throw new Error("out of neurons"); });
  assert.equal((await onRequest({ request: request(brief), env: broken.env })).status, 503);
});

test("model answers are read from either shape, with or without fences", () => {
  assert.deepEqual(readModelJson(chat("```json\n{\"a\":1}\n```")), { a: 1 });
  assert.deepEqual(readModelJson({ response: { a: 1 } }), { a: 1 });
  assert.deepEqual(readModelJson({ response: "{\"a\":1}" }), { a: 1 });
  assert.equal(readModelJson(chat("[1]")), null);
});

test("contact details the organiser did not supply are removed from generated writing", () => {
  const source = "Write to seva@example.org about 10,00,000 supporters in 2024";
  const cleaned = removeInventedContacts({ id: "9876543210123", text: "Write to seva@example.org or cm@odisha.example, call +91 98765 43210, see https://made.example/x. 10,00,000 in 2024" }, source);
  assert.equal(cleaned.id, "9876543210123");
  assert.ok(cleaned.text.includes("seva@example.org") && cleaned.text.includes("10,00,000 in 2024"));
  assert.doesNotMatch(cleaned.text, /cm@odisha|98765|made\.example/);
});

test("authority details must be literally on the supplied page", () => {
  const plan = planTask({ task: "extract", office: "Collector, Khordha", pageText: "Office of the Collector\nEmail: dm-khordha@example.gov.in\nPhone 0674 255 5001" });
  assert.deepEqual(plan.read({ email: "dm-khordha@example.gov.in", phone: "0674 255 5001", officeholder: "Shri Invented", party: "None" }),
    { fields: { email: "dm-khordha@example.gov.in", phone: "0674 255 5001" } });
});

test("a generated draft is labelled AI, uses directory offices only and lists figures to check", async () => {
  const bodies = [];
  const send = async body => { bodies.push(body); return Response.json({ provider: "cloudflare-workers-ai", result: {
    ...draft, summary: "10,00,000 people and 47 villages", offices: [{ id: "office-cm", reason: "State request" }, { id: "gone", reason: "" }]
  } }); };
  const result = await generateCampaignText({ idea: "Reach 10,00,000 people", language: "English" }, offices, send, AbortSignal.timeout(1000));
  assert.equal(result.source, "ai");
  assert.deepEqual(result.authoritySuggestions, [{ ...offices[0], reason: "State request" }]);
  assert.equal(result.draft.suggestedAuthority, offices[0].label);
  assert.deepEqual(result.figuresToCheck, ["47"]);
  assert.deepEqual(unsuppliedFigures("୧୦ ଓ 5", "5"), ["୧୦"]);
  assert.deepEqual(Object.keys(bodies[0]).sort(), ["idea", "language", "offices", "task"]);
  assert.ok(planTask(bodies[0]), "the server accepts exactly what the browser sends");
});

test("every browser request is one the server accepts, and failures keep their reason", async () => {
  const signal = AbortSignal.timeout(1000);
  const bodies = [];
  const send = async body => { bodies.push(body); return Response.json({ provider: "cloudflare-workers-ai", result: { text: "T", title: "T", goal: "G", fields: {} } }); };
  await rewriteCampaignText("x".repeat(9000), "Shorter", "Hindi", send, signal);
  await improveCampaignBrief({ title: "T", goal: "", location: "" }, "Odia", send, signal);
  await extractAuthorityDetails("Collector", "y".repeat(20000), send, signal);
  for (const body of bodies) assert.ok(planTask(body), body.task);
  for (const [status, reason] of [[429, "QUOTA"], [401, "SIGN_IN"], [503, "UNAVAILABLE"], [404, "UNAVAILABLE"]]) {
    await assert.rejects(rewriteCampaignText("a", "b", "English", async () => new Response("", { status }), signal),
      error => campaignAiFailure(error) === reason);
  }
  // A static host answers with its page instead of the service: that is not AI output.
  await assert.rejects(rewriteCampaignText("a", "b", "English", async () => Response.json({ text: "template" }), signal));
});

test("the assistant says who wrote the text in all three languages and keeps working notes out of an AI appeal", () => {
  const leaves = (value, path = "") => Object.entries(value).flatMap(([key, item]) =>
    typeof item === "string" ? [`${path}${key}`] : leaves(item, `${path}${key}.`));
  const [en, hi, or] = ["en", "hi", "or"].map(name => JSON.parse(readFileSync(new URL(`../src/i18n/locales/${name}.json`, import.meta.url), "utf8")));
  assert.deepEqual(leaves(hi.copilot.live), leaves(en.copilot.live));
  assert.deepEqual(leaves(or.copilot.live), leaves(en.copilot.live));
  assert.match(hi.copilot.live.writtenByTemplate, /\p{Script=Devanagari}/u);
  assert.match(or.copilot.live.writtenByTemplate, /\p{Script=Oriya}/u);
  const shell = readFileSync(new URL("../src/layouts/AppShell.tsx", import.meta.url), "utf8");
  const notes = shell.slice(shell.indexOf("...(written ? [] : ["), shell.indexOf("])", shell.indexOf("...(written ? [] : [")));
  for (const heading of ["Suggested banner style", "Suggested hero image prompt", "Volunteer plan", "Press release"]) assert.ok(notes.includes(heading));
  assert.match(shell, /goal: written \|\| /);
  assert.match(shell, /endDate: written \|\| /);
});
