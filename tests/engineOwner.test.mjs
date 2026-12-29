import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  availableModels, fromForm, isModel, makeExperience, normalizeDraft, prepareBlueprint, selectModel,
  suggestModel, supportsBookings, toForm
} from "../src/engine/owner/drafts.ts";
import { createDraftGate, deleteDraft, DraftConflict, draftLimit, draftStorageKey, readDrafts, saveDraft } from "../src/engine/owner/draftStore.ts";
import { guideKey, restoreGuide } from "../src/engine/owner/guideSession.ts";
import { engineRoute, isEnginePath } from "../src/engine/owner/routes.ts";
import { capabilitySources, discoverCapabilities, ownerPins } from "../src/engine/businessRegistry.ts";
import { registry } from "../src/engine/ui/previewFixtures.ts";
import { validatePresentation } from "../src/engine/ui/presentation.ts";
import { validateAccentTheme } from "../src/businessOs/design/theme.ts";

const base = {
  id: "de857542-7579-41b4-9c16-15ec701458d5",
  idea: "I sell ceramic bowls and offer pottery lessons.",
  name: "Clay Studio", model: "hybrid", catalogue: true, bookings: true,
  offerings: ["Handmade bowls", "Pottery lessons"]
};

function storageFixture() {
  const data = new Map([["other.app", "keep"]]);
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key) };
  let tail = Promise.resolve();
  const gate = createDraftGate({ request(name, options, op) {
    assert.equal(name, "voiceup.engine.owner.drafts.write.v2");
    assert.equal(options.mode, "exclusive");
    const current = tail.then(op);
    tail = current.catch(() => {});
    return current;
  } });
  return { data, storage, gate };
}

test("only Engine route paths reach the business application shell", () => {
  for (const path of ["/", "/CampaignOS", "/applications", "/engineered", "/admin", "/app", "/topicwise/index.html"]) {
    assert.equal(isEnginePath(path), false);
  }
  assert.deepEqual(engineRoute("/engine/"), { view: "home" });
  assert.deepEqual(engineRoute("/engine/create"), { view: "create" });
  assert.deepEqual(engineRoute("/engine/apps"), { view: "apps" });
  for (const view of ["edit", "preview", "studio"]) {
    assert.deepEqual(engineRoute(`/engine/apps/${base.id}/${view}`), { view, id: base.id });
  }
  assert.deepEqual(engineRoute("/engine/apps/%2f/preview"), { view: "missing" });
  assert.deepEqual(engineRoute("/engine/future"), { view: "missing" });
});

test("P13-01 selects every registered type and supports a non-marketplace type", () => {
  assert.deepEqual(availableModels.map(({ key }) => key), [...registry.applicationTypes.keys()]);
  for (const model of availableModels) assert.equal(isModel(model.key), true);
  assert.equal(isModel("unregistered"), false);
  const team = fromForm(base.id, selectModel(toForm(base), "team-directory"));
  assert.equal(team.bookings, false);
  assert.equal(makeExperience(team, "or").preview.ok, true);
  assert.equal(makeExperience(team, "or").presentation.artwork, "team");
});

test("business description suggests supported models deterministically in three scripts", () => {
  for (const [idea, expected] of [[base.idea, "hybrid"], ["I SELL products.", "product"], ["Repair and booking", "service"],
    ["दुकान और सेवा", "hybrid"], ["ଉତ୍ପାଦ ଏବଂ ସେବା", "hybrid"], ["ମରାମତି", "service"],
    ["A new local business", undefined], ["bookkeeping", undefined]]) assert.equal(suggestModel(idea), expected);
});

test("model changes revoke incompatible capability choices and preserve owner inputs", () => {
  const product = selectModel(toForm(base), "product");
  assert.equal(product.bookings, false);
  assert.equal(product.catalogue, true);
  const services = selectModel(product, "service");
  assert.equal(services.bookings, true);
  assert.equal(services.offerings, toForm(base).offerings);
  assert.equal(normalizeDraft({ ...base, model: "product" }), undefined);
});

test("guided input enforces bounded, distinct and normalized owner fields", () => {
  assert.deepEqual(fromForm(base.id, { ...toForm(base), name: " Clay Studio " }), base);
  for (const draft of [
    { ...base, idea: " " }, { ...base, name: "a".repeat(65) }, { ...base, offerings: ["A", " A"] },
    { ...base, offerings: Array.from({ length: 7 }, (_, i) => String(i)) },
    { ...base, offerings: ["a".repeat(81)] }, { ...base, malicious: true },
    { ...base, profile: "../repair" }, { ...base, theme: "url(example)" }, { ...base, id: "/admin" }
  ]) assert.equal(normalizeDraft(draft), undefined);
});

test("P13-02 all supported feature combinations compile independently of presentation", () => {
  for (const { key: model } of availableModels) {
    for (const catalogue of [false, true]) {
      for (const bookings of supportsBookings(model) ? [false, true] : [false]) {
        const draft = normalizeDraft({ ...base, model, catalogue, bookings, offerings: catalogue ? base.offerings : [] });
        for (const locale of ["en", "hi", "or"]) {
          const blueprint = prepareBlueprint(draft, locale);
          assert.deepEqual(blueprint, prepareBlueprint(draft, locale));
          assert.equal(blueprint.capabilities.some(({ key }) => key === ownerPins.showcase), catalogue);
          assert.equal(blueprint.capabilities.some(({ key }) => key === ownerPins.booking), bookings);
          const { preview } = makeExperience(draft, locale);
          assert.equal(preview.ok, true, `${model}/${catalogue}/${bookings}`);
          const components = preview.pages[0].components;
          assert.equal(components[0].key, ownerPins.shellComponent);
          assert.equal(components.some(({ key }) => key === ownerPins.showcaseComponent), catalogue);
          assert.equal(components.some(({ key }) => key === ownerPins.bookingComponent), bookings);
          const events = components.flatMap(({ events }) => events);
          assert.equal(events.length, bookings ? 1 : 0);
          assert.ok(events.every(({ enabled }) => enabled === false));
        }
      }
    }
  }
});

test("contextual Studio overrides affect only the allowlisted version and validated column field", () => {
  const index = 1;
  const edits = { [index]: { key: ownerPins.showcaseComponent, values: { columns: 4, sampleTitles: ["unexpected"] } } };
  const experience = makeExperience(base, "en", edits);
  assert.equal(experience.preview.pages[0].components[index].props.columns, 4);
  assert.deepEqual(experience.preview.pages[0].components[index].props.sampleTitles, base.offerings);
  assert.equal(makeExperience(base, "en", { [index]: { ...edits[index], values: { columns: 99 } } }).preview.ok, false);
  assert.equal(makeExperience(base, "en", { [index]: { ...edits[index], key: "catalog.cards@1.1.0" } })
    .preview.pages[0].components[index].props.columns, 2);
});

test("P13-03 discovery reports real source references, readiness and configuration boundaries", () => {
  const entries = discoverCapabilities(registry, "hybrid");
  for (const { key, source } of capabilitySources) {
    assert.ok(existsSync(new URL(`../${source}`, import.meta.url)), source);
    const entry = entries.find(({ contract }) => contract.key === key);
    assert.ok(entry);
    assert.equal(entry.contract.services.length, 0);
    assert.equal(entry.boundary, key === "multilingual@1.0.0" ? "inherited" : "unwired");
    assert.ok(entry.status);
  }
  assert.equal(entries.find(({ contract }) => contract.key === "payments@1.0.0").status.effective, "MISSING");
  assert.deepEqual(entries.find(({ contract }) => contract.key === "crm@1.0.0").status.blockedBy, ["identity@1.0.0"]);
  assert.ok(entries.find(({ contract }) => contract.key === ownerPins.booking).status.blockedBy.includes(ownerPins.bookingService));
  assert.equal(discoverCapabilities(registry, "team-directory").some(({ contract }) => contract.key === ownerPins.booking), false);
});

test("P13-04 serializes updates and deletions, rejects stale revisions and retains unrelated storage", async () => {
  const { data, storage, gate } = storageFixture();
  assert.deepEqual(readDrafts(storage), []);
  const initial = await saveDraft(storage, gate, base, null);
  assert.equal(initial.revision, 1);
  assert.deepEqual(fromForm(initial.id, toForm(initial)), base);
  const [a, b] = await Promise.allSettled([
    saveDraft(storage, gate, { ...base, name: "Updated" }, initial.revision),
    saveDraft(storage, gate, { ...base, name: "Stale" }, initial.revision)
  ]);
  assert.equal(a.status, "fulfilled");
  assert.ok(b.reason instanceof DraftConflict);
  await assert.rejects(deleteDraft(storage, gate, base.id, initial.revision), DraftConflict);
  const [removed, late] = await Promise.allSettled([
    deleteDraft(storage, gate, base.id, 2), saveDraft(storage, gate, base, 2)
  ]);
  assert.deepEqual(removed.value, []);
  assert.ok(late.reason instanceof DraftConflict);
  assert.equal(data.get("other.app"), "keep");
});

test("P13-04 fails closed if safe locking or storage writes are unavailable", async () => {
  const { data, storage, gate } = storageFixture();
  await assert.rejects(saveDraft(storage, createDraftGate(), base, null), /serialization/);
  const writeFailure = { ...storage, setItem() { throw new Error("quota"); } };
  await assert.rejects(saveDraft(writeFailure, gate, base, null), /quota/);
  assert.equal(data.has(draftStorageKey), false);
  data.set("voiceup.engine.owner.drafts.v1", JSON.stringify([base]));
  assert.equal(readDrafts(storage)[0].revision, 1);
  data.set(draftStorageKey, "invalid JSON");
  await assert.rejects(saveDraft(storage, gate, base, 1));
  assert.equal(data.get(draftStorageKey), "invalid JSON");
  const drafts = Array.from({ length: draftLimit }, (_, index) => ({
    ...base, revision: 1, id: `de857542-7579-41b4-9c16-${String(index).padStart(12, "0")}`
  }));
  data.set(draftStorageKey, JSON.stringify(drafts));
  await assert.rejects(saveDraft(storage, gate, base, null), /limit/);
  assert.equal(readDrafts(storage).length, draftLimit);
});

test("P13-04 same-tab recovery carries the original concurrency revision", () => {
  const { data, storage } = storageFixture();
  const form = toForm(base);
  const key = guideKey(base.id);
  data.set(key, JSON.stringify({ form, stage: 3, choice: "manual", id: base.id, baseRevision: 2 }));
  assert.deepEqual(restoreGuide(storage, key, base.id), { form, stage: 3, choice: "manual", id: base.id, baseRevision: 2 });
  assert.equal(restoreGuide(storage, guideKey()), undefined);
  data.set(key, JSON.stringify({ form, stage: 3, choice: "manual", id: base.id }));
  assert.equal(restoreGuide(storage, key, base.id).baseRevision, 0);
  data.set(key, JSON.stringify({ form, stage: -1 }));
  assert.equal(restoreGuide(storage, key, base.id), undefined);
});

test("P13-06 five industry presentation profiles and validated overrides share one renderer contract", () => {
  const examples = [
    ["product", "Sell handmade products", "ritual"], ["education", "Tutoring and lessons", "study"],
    ["service", "ମରାମତି ସେବା", "workshop"], ["hybrid", base.idea, "exchange"], ["team-directory", "Team", "team"]
  ];
  for (const [model, idea, artwork] of examples) {
    const draft = { ...base, model, idea, bookings: supportsBookings(model) };
    const experience = makeExperience(draft, "en");
    assert.equal(experience.presentation.artwork, artwork);
    assert.equal(validatePresentation(experience.presentation), true);
    assert.equal(experience.preview.ok, true);
    assert.ok(validateAccentTheme(experience.appearance.theme));
    assert.deepEqual(experience.appearance.invalidOverrides, []);
  }
  const repair = { ...base, model: "service", idea: "Repair and maintenance", theme: "indigo" };
  const experience = makeExperience(repair, "en");
  assert.deepEqual(experience.catalogue.symbols, ["tool"]);
  assert.equal(experience.preview.pages[0].components[1].key, ownerPins.bookingComponent);
  assert.equal(makeExperience({ ...repair, profile: "education" }, "en").presentation.artwork, "study");
  assert.equal(validatePresentation({ ...experience.presentation, navigation: ["https://invalid", "about"] }), false);
});

test("Engine hosting rules precede the unchanged VoiceUp catch-all", () => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(config.rewrites, [
    { source: "/engine", destination: "/engine-shell.html" },
    { source: "/engine/", destination: "/engine-shell.html" },
    { source: "/engine/(.*)", destination: "/engine-shell.html" },
    { source: "/(.*)", destination: "/index.html" }
  ]);
  const shell = readFileSync(new URL("../engine-shell.html", import.meta.url), "utf8");
  assert.match(shell, /\/src\/engine\/owner\/main\.tsx/);
  assert.doesNotMatch(shell, /\/src\/main\.tsx|supabase|https:\/\//);
});
