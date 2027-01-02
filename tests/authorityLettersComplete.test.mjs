// A letter is never cut, a list is never short, and nothing of one campaign reaches another.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { letterFromCampaign, readTrialLetter } from "../src/authority/letter.ts";
import { letterFits, letterLength, letterLimit, roomIn, subjectLimit, withParagraph } from "../src/authority/letterLimits.ts";
import { prepareLetters } from "../src/authority/prepareLetters.ts";
import { communicationsCsv, createAuthorityCommunications, engagementRefusal } from "../src/businessOs/authorityCommunications.ts";
import { exportCommunications, ExportStopped } from "../src/communication/exportCommunications.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const odia = "ଓଡ଼ିଶାର ରାଜ୍ୟମାତା ", hindi = "ओडिशा की राज्यमाता क्षेत्र ";

test("the room in a letter is counted as the server counts, at the border exactly, in every script", () => {
  for (const [text, room] of [["", 12000], ["x".repeat(11999), 1], ["x".repeat(12000), 0], ["x".repeat(12001), -1], ["🐄".repeat(12000), 0], [` ${"ଓ".repeat(12000)}\n`, 0]]) assert.equal(roomIn(text), room);
  assert.equal(letterFits({ subject: "s".repeat(subjectLimit), body: "b" }), true); assert.equal(letterFits({ subject: "s".repeat(subjectLimit + 1), body: "b" }), false);
});
test("a paragraph is added whole or not at all, once, and the text stays as it was when there is no room", () => {
  for (const unit of [odia, hindi, "The cow "]) {
    const paragraph = (unit + "10,00,000").trim(), need = letterLength(paragraph) + 2, full = unit.repeat(2000), fitting = [...full].slice(0, letterLimit - need).join("").trimEnd();
    const at = withParagraph(fitting, paragraph); assert.equal(at.fits, true); assert.ok(at.text.endsWith(`\n\n${paragraph}`)); assert.ok(letterLength(at.text) <= letterLimit);
    const over = `${fitting}${"x".repeat(letterLimit - letterLength(fitting))}`, no = withParagraph(over, paragraph); assert.deepEqual(no, { text: over, fits: false });
    assert.equal(withParagraph(at.text, paragraph).text, at.text, "never twice"); assert.equal(withParagraph(at.text, "").text, at.text);
  }
});
test("a long campaign text reaches the letter whole, and a letter that is too long is kept on the device, not thrown away", () => {
  const goal = odia.repeat(900), letter = letterFromCampaign({ title: "ମା ".repeat(300), goal, organisation: "Gomata Seva Forum" }, "or");
  assert.ok(letter.body.includes(goal.trim())); assert.ok(letter.body.endsWith("Gomata Seva Forum")); assert.ok(roomIn(letter.body) < 0); assert.equal(letter.subject, "ମା ".repeat(300).trim());
  const kept = { id: "00000000-0000-4000-8000-000000000001", request: "00000000-0000-4000-8000-000000000002", locale: "or", ...letter }; assert.deepEqual(readTrialLetter(kept), kept); assert.equal(letterFits(kept), false);
  assert.match(read("src/pages/OnboardingWizard.tsx"), /draft\.letter && !letterFits\(draft\.letter\)\) errors\.letter/);
});
test("no screen cuts a letter: neither by the program nor by a field that drops pasted text", () => {
  for (const file of ["src/communication/CampaignCommunicationHub.tsx", "src/authority/letter.ts", "src/authority/TrialAuthorities.tsx"]) { const source = read(file); assert.doesNotMatch(source, /slice\(0, ?(?:12000|500)\)/, file); assert.doesNotMatch(source, /maxLength=\{12000\}/, file); assert.doesNotMatch(source, /value=\{(?:letter\.)?subject\} maxLength/, file); }
});

const history = (count) => Array.from({ length: count }, (_, i) => ({ id: `id-${String(count - i).padStart(6, "0")}`, subject: `S${i}` }));
/** A server that behaves like voiceup_export_authority_communications. `meanwhile(n)` runs before the n-th question. */
function server(items, meanwhile = () => {}) {
  const state = { items, marker: "1", asked: 0, ids: new Set(), most: 0 };
  return { state, exportPage: async (id, filters, page) => { state.asked += 1; state.ids.add(id); await meanwhile(state.asked, state); if (page.marker !== undefined && page.marker !== state.marker) throw new Error("authority_communication_export_changed");
    const from = page.after ? state.items.findIndex((i) => i.id === page.after) + 1 : 0, out = state.items.slice(from, from + page.size); state.most = Math.max(state.most, out.length); state.filters = filters; return { items: out, more: from + out.length < state.items.length, total: state.items.length, marker: state.marker }; } };
}
const take = async (source, options = {}) => { let got = [], starts = 0, progress = []; const total = await exportCommunications(source, { stage: "draft", limit: 5, after: "x" }, { text: false, signal: new AbortController().signal, onStart: () => { got = []; starts += 1; }, onPage: (items) => got.push(...items), onProgress: (p) => progress.push(p), ...options }); return { got, total, starts, progress }; };

for (const count of [0, 1, 9, 10, 1999, 2000, 2001, 5000]) test(`the client collects ${count} letters in order, in parts of bounded size, and knows how many remain`, async () => {
  const source = server(history(count)), out = await take(source); assert.deepEqual(out.got, source.state.items); assert.equal(out.total, count); assert.equal(source.state.asked, Math.max(1, Math.ceil(count / 500))); assert.ok(source.state.most <= 500); assert.equal(source.state.ids.size, 1);
  assert.deepEqual(out.progress.at(-1), { done: count, total: count }); assert.deepEqual(source.state.filters, { stage: "draft" }, "filters are kept, paging of the list is not");
});
test("a change in between begins again from nothing; changes without end stop with a reason", async () => {
  const once = server(history(1200), (n, s) => { if (n === 2) { s.items = [{ id: "new", subject: "N" }, ...s.items]; s.marker = "2"; } }), out = await take(once); assert.equal(out.starts, 2); assert.equal(out.got.length, 1201); assert.equal(new Set(out.got.map((i) => i.id)).size, 1201); assert.equal(once.state.ids.size, 2);
  await assert.rejects(take(server(history(1200), (n, s) => { s.marker = String(n); })), /export_changed/);
});
test("a server that repeats, loses or breaks off is not taken for complete", async () => {
  const bad = (pages) => { let n = 0; return { exportPage: async () => pages[n++] }; }, a = { id: "a" }, b = { id: "b" };
  await assert.rejects(take(bad([{ items: [a], more: true, total: 2, marker: "1" }, { items: [a], more: false, total: 2, marker: "1" }])), /incomplete/);
  await assert.rejects(take(bad([{ items: [a], more: false, total: 2, marker: "1" }])), /incomplete/); await assert.rejects(take(bad([{ items: [], more: true, total: 2, marker: "1" }])), /incomplete/);
  await assert.rejects(take({ exportPage: async () => { throw new Error("authority_communication_denied"); } }), /denied/); assert.equal((await take(bad([{ items: [a, b], more: false, total: 2, marker: "1" }]))).total, 2);
});
test("stopping ends before the next part, also when an answer is still on its way, and has its own words", async () => {
  const run = new AbortController(), source = server(history(5000), (n) => { if (n === 3) run.abort(); }); let pages = 0;
  await assert.rejects(take(source, { signal: run.signal, onPage: () => { pages += 1; } }), ExportStopped); assert.equal(source.state.asked, 3); assert.equal(pages, 2, "the late answer is dropped");
  for (const code of ["export_stopped", "export_changed", "export_incomplete", "export_too_large"]) assert.ok(engagementRefusal(new Error(`authority_communication_${code}`)), code);
});
test("the parts of a file have one mark at the beginning, and the request names its export", async () => {
  assert.equal([communicationsCsv([["a"]]), communicationsCsv([["=b"]], false)].join(""), '\ufeff"a"\r\n"\'=b"\r\n');
  const calls = [], service = createAuthorityCommunications(async (name, args) => { calls.push([name, args]); return { data: {}, error: null }; }, "w", "c"); await service.exportPage("e", { search: "x" }, { size: 5, text: true });
  assert.deepEqual(calls, [["voiceup_export_authority_communications", { p_workspace_id: "w", p_campaign_id: "c", p_export_id: "e", p_filters: { search: "x" }, p_page: { size: 5, text: true } }]]);
});
test("a draft whose answer was lost is asked for with the same number, and other words with a new one", async () => {
  const asked = [], stored = new Map(); let lose = true, n = 0; const known = new Map(), letter = (body) => [{ officeId: "a", input: { authorityId: "a", subject: "🐄".repeat(300), body } }];
  const service = { list: async ({ search }) => { assert.equal([...search].length, 200); assert.ok(search.isWellFormed()); return { items: [] }; }, act: async (_action, id, revision, input, request) => { asked.push(request); if (!stored.has(request)) stored.set(request, { ...input, id, revision: revision + 1 }); if (lose) { lose = false; throw new Error("Failed to fetch"); } return stored.get(request); } };
  const go = (body) => prepareLetters(service, letter(body), known, () => `n${n++}`); assert.equal((await go("one"))[0].result, "failed"); assert.equal((await go("one"))[0].result, "kept"); assert.equal(asked[0], asked[1]); assert.equal(stored.size, 1);
  await go("two"); assert.notEqual(asked[2], asked[1]); assert.equal(known.get("a").revision, 2);
});

test("each office gets only its own destination, its own line, and its own reason when something fails", () => {
  const hub = read("src/communication/CampaignCommunicationHub.tsx");
  assert.match(hub, /contact: id === authorityId \? base\.contact : heldContact\(found, channel\)/); assert.match(hub, /way === "official_email" \? found\.email : way === "physical_submission" \? found\.address : "";/); assert.doesNotMatch(hub, /government_portal" \? base\.contact/);
  assert.match(hub, /const input = \(text = letterText\)/, "the saved text is the shown text"); assert.match(hub, /vu-letter-words">\{letterText\}/); assert.match(hub, /subject, body: letterText, organisation/); assert.match(hub, /body: withSeat\(id, base\.body\)\.text/); assert.match(hub, /failed\.map\(\(item\) => `\$\{byId\(item\.officeId\)\?\.name\}:/);
});
test("another campaign, workspace or place starts afresh, and late answers and running exports end with the old one", () => {
  const tab = read("src/pages/app/EngagementTab.tsx"); assert.match(tab, /<Messages key=\{JSON\.stringify\(\[getCurrentWorkspaceId\(\), id, state, district, block\]\)\}/);
  assert.match(read("src/communication/useAuthorityCommunications.ts"), /\[workspaceId, campaignId\]/); assert.match(read("src/authority/EngagementOverview.tsx"), /mine === turn\.current/); assert.match(read("src/authority/LetterDrafts.tsx"), /if \(mine === turn\.current\) setOpen\(found\)/);
  const list = read("src/communication/AuthorityCommunicationHistory.tsx"); assert.match(list, /alive\.current = false; asked\.current \+= 1; openId\.current = ""; running\.current\?\.abort\(\)/); assert.match(list, /if \(!run\.signal\.aborted\) finish\(total\)/); assert.doesNotMatch(list, /service\.export\(/);
});
