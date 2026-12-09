import assert from "node:assert/strict";
import test from "node:test";
import {
  contrastRatio, foundationAccent, resolveAccentTheme, resolveColorMode, surfaces, validateAccentTheme
} from "../src/businessOs/design/theme.ts";
import { isLocale, translate } from "../src/engine/ui/copy.ts";
import { createHistory, recordChange, redoChange, undoChange } from "../src/engine/ui/editor.ts";
import { validatePresentation } from "../src/engine/ui/presentation.ts";
import { buildFixture, editableFields, registry } from "../src/engine/ui/previewFixtures.ts";
import { applyPropertyEdit, editableSchema, parseScalar, validatePropertyEdit } from "../src/engine/ui/propertyModel.ts";

test("foundation accents meet text contrast in both modes and all action states", () => {
  assert.ok(validateAccentTheme(foundationAccent));
  for (const mode of ["light", "dark"]) {
    const palette = foundationAccent[mode];
    for (const state of ["fill", "hover", "pressed"]) {
      assert.ok(contrastRatio(palette[state], palette.onFill) >= 4.5);
    }
    for (const surface of surfaces[mode]) {
      assert.ok(contrastRatio(palette.fill, surface) >= 4.5);
      assert.ok(contrastRatio(palette.hover, surface) >= 3);
      assert.ok(contrastRatio(palette.pressed, surface) >= 3);
    }
  }
  assert.equal(resolveColorMode("system", true), "dark");
  assert.equal(resolveColorMode("system", false), "light");
  assert.equal(resolveColorMode("light", true), "light");
});

test("theme overrides reject unsafe, unknown and low-contrast values and fall back per layer", () => {
  const child = buildFixture("goudhan", "en").appearance.theme;
  assert.notDeepEqual(child, foundationAccent);
  const bad = { ...child, light: { ...child.light, fill: "url(https://example.invalid/)" } };
  const low = { ...child, dark: { ...child.dark, pressed: child.dark.onFill } };
  const extra = { ...child, fontUrl: "https://example.invalid/" };
  let getterInvoked = false;
  const getter = { ...child, get light() { getterInvoked = true; return child.light; } };
  const result = resolveAccentTheme(foundationAccent, child, bad, low, extra, getter);
  assert.deepEqual(result.theme, child);
  assert.deepEqual(result.invalidOverrides, [1, 2, 3, 4]);
  assert.equal(getterInvoked, false);
  assert.equal(buildFixture("goudhan", "en", {}, bad).appearance.invalidOverrides.length, 1);
});

test("presentation only accepts known assets, fields, layouts and navigation combinations", () => {
  const product = { layout: "editorial", artwork: "ritual", navigation: ["collection", "about"] };
  assert.equal(validatePresentation(product), true);
  assert.equal(validatePresentation({ ...product, artwork: "javascript:alert(1)" }), false);
  assert.equal(validatePresentation({ ...product, navigation: ["https://example.invalid/", "about"] }), false);
  assert.equal(validatePresentation({ ...product, navigation: ["lessons", "about"] }), false);
  assert.equal(validatePresentation({ ...product, css: "body{display:none}" }), false);
  assert.equal(validatePresentation({ ...product, get artwork() { throw new Error("executed"); } }), false);
});

test("two experiences use the same blueprint kernel with distinct composition and disabled services", () => {
  const product = buildFixture("goudhan", "en");
  const service = buildFixture("topicwise", "hi");
  assert.equal(product.preview.ok, true);
  assert.equal(service.preview.ok, true);
  assert.notDeepEqual(product.presentation, service.presentation);
  assert.notEqual(product.headline, service.headline);
  assert.equal(product.preview.pages[0].components.length, 1);
  assert.equal(service.preview.pages[0].components.length, 2);
  const booking = service.preview.pages[0].components[1];
  assert.equal(booking.ready, false);
  assert.equal(booking.events[0].enabled, false);
  assert.equal(buildFixture("goudhan", "or", { 0: { key: "catalog.cards@1.0.0", values: { columns: 5 } } }).preview.ok, false);
  assert.equal(buildFixture("__proto__", "en"), undefined);
});

test("local preferences support English, Hindi and Odia and previews localize declared fields", () => {
  for (const locale of ["en", "hi", "or"]) {
    assert.ok(isLocale(locale));
    for (const id of ["goudhan", "topicwise", "directory"]) {
      const fixture = buildFixture(id, locale);
      const page = fixture.preview.pages[0];
      assert.equal(page.title, translate(locale)(fixture.section));
      assert.deepEqual(page.components[0].props.sampleTitles, fixture.sampleTitles.map(translate(locale)));
    }
  }
  assert.equal(isLocale("od"), false);
});

test("property history is bounded, immutable and invalidates redo after a new edit", () => {
  const start = createHistory(2);
  const changed = recordChange(start, 4);
  const undone = undoChange(changed);
  assert.equal(start.present, 2);
  assert.equal(undone.present, 2);
  assert.equal(redoChange(undone).present, 4);
  assert.equal(recordChange(undone, 3).future.length, 0);
  assert.ok(Object.is(recordChange(start, 2), start));
  const many = Array.from({ length: 50 }, (_, index) => index).reduce(recordChange, start);
  assert.equal(many.past.length, 30);
});

test("hover and pressed surface contrast independently reject unsafe overrides at the boundary", () => {
  const raised = surfaces.dark.at(-1);
  const grayscale = (number) => '#' + number.toString(16).padStart(2, '0').repeat(3);
  const firstPassing = Array.from({ length: 256 }, (_, index) => index)
    .find((index) => contrastRatio(raised, grayscale(index)) >= 3);
  const good = grayscale(firstPassing);
  const bad = grayscale(firstPassing - 1);
  assert.ok(contrastRatio(bad, "#000000") >= 4.5);
  const dark = { ...foundationAccent.dark, onFill: "#000000", hover: good, pressed: good };
  assert.ok(validateAccentTheme({ ...foundationAccent, dark }));
  for (const state of ["hover", "pressed"]) {
    const override = { ...foundationAccent, dark: { ...dark, [state]: bad } };
    assert.equal(validateAccentTheme(override), undefined);
    assert.deepEqual(resolveAccentTheme(foundationAccent, override).invalidOverrides, [0]);
  }
});

test("synthetic configuration uses the same preview with a new version and local scalar edits", () => {
  const synthetic = buildFixture("directory", "en");
  assert.equal(synthetic.preview.ok, true);
  const [component] = synthetic.preview.pages[0].components;
  const schema = registry.components.get(component.key).props;
  const allowed = editableFields[component.key];
  assert.equal(synthetic.preview.pages[0].components.length, 1);
  assert.equal(component.key, "catalog.cards@1.1.0");
  assert.equal(component.events.length, 0);
  const target = { key: component.key, index: 0 };

  for (const [field, candidate] of [["itemLimit", 1], ["marker", "leaf"], ["showSubtitle", false], ["subtitle", "Updated"]]) {
    const edit = validatePropertyEdit(target, schema, allowed, component.props, field, candidate);
    assert.equal(edit.after, candidate);
    const overrides = applyPropertyEdit({}, edit);
    const rebuilt = buildFixture("directory", "hi", overrides);
    assert.equal(rebuilt.preview.pages[0].components[0].props[field], candidate);
    assert.deepEqual(rebuilt.preview.pages[0].components[0].props.sampleTitles, ["बीजगणित की बुनियाद", "पढ़ने का अभ्यास"]);
    assert.equal(buildFixture("topicwise", "en", overrides).preview.pages[0].components[0].props[field], undefined);
  }
  const cleared = validatePropertyEdit(target, schema, allowed, component.props, "subtitle", undefined);
  assert.equal(buildFixture("directory", "en", applyPropertyEdit({}, cleared)).preview.pages[0].components[0].props.subtitle, undefined);
  const second = validatePropertyEdit({ ...target, index: 1 }, schema, allowed, component.props, "itemLimit", 1);
  assert.equal(buildFixture("directory", "en", applyPropertyEdit({}, second)).preview.pages[0].components[0].props.itemLimit, 2);
});

test("generic edits enforce registered scalar type, bounds and explicit edit permissions", () => {
  const [component] = buildFixture("directory", "en").preview.pages[0].components;
  const target = { key: component.key, index: 0 };
  const schema = registry.components.get(component.key).props;
  const allowed = editableFields[component.key];
  for (const [field, candidate] of [
    ["itemLimit", 0], ["itemLimit", 9], ["itemLimit", 1.5], ["itemLimit", "2"], ["itemLimit", undefined],
    ["marker", "javascript:"], ["showSubtitle", "false"], ["subtitle", "a".repeat(81)],
    ["sampleTitles", []], ["__proto__", "x"], ["unknown", 1]
  ]) {
    assert.equal(validatePropertyEdit(target, schema, allowed, component.props, field, candidate), undefined, field);
  }
  assert.equal(editableSchema(schema.fields.sampleTitles.schema, true), undefined);
  assert.equal(editableSchema(schema.fields.itemLimit.schema, false), undefined);
  assert.equal(parseScalar(schema.fields.itemLimit.schema, ""), null);
  assert.equal(parseScalar(schema.fields.itemLimit.schema, "1e2"), null);
  assert.equal(parseScalar(schema.fields.itemLimit.schema, "8"), 8);
  const noChange = validatePropertyEdit(target, schema, allowed, component.props, "itemLimit", 2);
  const original = {};
  assert.equal(applyPropertyEdit(original, noChange), original);
  const booking = registry.components.get("booking.request-button@1.0.0");
  assert.equal(validatePropertyEdit({ key: booking.key, index: 1 }, booking.props, [],
    { offerId: "sample-lesson" }, "offerId", "changed"), undefined);
});
