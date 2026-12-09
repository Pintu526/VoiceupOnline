import { foundationAccent, resolveAccentTheme, type AccentTheme } from "../../businessOs/design/theme.ts";
import { composeBlueprintPreview } from "../preview.ts";
import type { Blueprint, ComponentContract, ContractKey, EngineContracts } from "../contracts.ts";
import { createEngineRegistry } from "../registry.ts";
import { fixtureContracts, goudhanProductFixture, topicwiseServiceFixture } from "../fixtures.ts";
import { hasOwn } from "../validation.ts";
import { translate, type CopyKey, type Locale } from "./copy.ts";
import type { PropertyOverrides } from "./propertyModel.ts";
import { validatePresentation, type PreviewExperience } from "./presentation.ts";

const indigo: AccentTheme = {
  light: { fill: "#47388C", hover: "#372973", pressed: "#30245C", onFill: "#FFFFFF" },
  dark: { fill: "#C8BBFF", hover: "#DDD3FF", pressed: "#B4A2F2", onFill: "#21143F" }
};
const ochre: AccentTheme = {
  light: { fill: "#6C4722", hover: "#57381C", pressed: "#412914", onFill: "#FFFFFF" },
  dark: { fill: "#F0C689", hover: "#F8D8A6", pressed: "#E0AD66", onFill: "#2E1D0E" }
};

const baseContracts: EngineContracts = fixtureContracts as EngineContracts;
const syntheticCatalogue: ComponentContract = {
  ...baseContracts.components[0],
  key: "catalog.cards@1.1.0",
  description: "Synthetic catalogue controls for the isolated studio fixture.",
  props: { type: "object", fields: {
    ...baseContracts.components[0].props.fields,
    itemLimit: { schema: { type: "integer", min: 1, max: 8 } },
    marker: { schema: { type: "enum", values: ["leaf", "lamp", "book"] } },
    showSubtitle: { schema: { type: "boolean" } },
    subtitle: { schema: { type: "text", maxLength: 80 }, optional: true }
  } }
};
const directoryBlueprint: Blueprint = {
  schemaVersion: "engine.config/v1", key: "studio-directory-preview", applicationType: "directory",
  defaultLocale: "en", locales: { en: { "catalog.title": "Sample resources" } },
  capabilities: [{ key: "catalog.preview@1.0.0", configuration: {} }], services: [],
  pages: [{ slug: "catalog", titleKey: "catalog.title", components: [{
    key: syntheticCatalogue.key, labelKey: "catalog.title",
    props: { columns: 1, sampleTitles: [], itemLimit: 2, marker: "book", showSubtitle: true }
  }] }]
};

type FixtureMetadata = Omit<PreviewExperience, "preview" | "appearance"> & {
  blueprint: Blueprint;
  accent?: AccentTheme;
  section: CopyKey;
  sampleTitles: readonly CopyKey[];
  subtitle?: CopyKey;
};
export const fixtureViews = {
  goudhan: {
    name: "Goudhan", type: "store", blueprint: goudhanProductFixture, accent: ochre,
    presentation: { layout: "editorial", artwork: "ritual", navigation: ["collection", "about"] },
    headline: "goudTitle", description: "goudHelp", browse: "browseProducts", section: "featured",
    sampleTitles: ["incense", "lamp"], catalogue: { symbols: ["leaf", "lamp"] }
  },
  topicwise: {
    name: "TopicWise", type: "school", blueprint: topicwiseServiceFixture, accent: indigo,
    presentation: { layout: "directory", artwork: "study", navigation: ["lessons", "about"] },
    headline: "topicTitle", description: "topicHelp", browse: "browseLessons", section: "availableLessons",
    sampleTitles: ["algebra", "reading"], catalogue: { symbols: ["book"], minutes: [45, 30] }
  },
  directory: {
    name: "Sample Directory", type: "directory", blueprint: directoryBlueprint,
    presentation: { layout: "directory", artwork: "study", navigation: ["lessons", "about"] },
    headline: "directoryTitle", description: "directoryHelp", browse: "browseResources", section: "resources",
    sampleTitles: ["algebra", "reading"], catalogue: { symbols: ["book"] }, subtitle: "directoryHelp"
  }
} satisfies Record<string, FixtureMetadata>;

export type FixtureId = keyof typeof fixtureViews;
export const registry = createEngineRegistry({
  ...baseContracts, components: [...baseContracts.components, syntheticCatalogue]
});

export const editableFields: Readonly<Partial<Record<ContractKey, readonly string[]>>> = {
  "catalog.cards@1.0.0": ["columns"],
  "catalog.cards@1.1.0": ["columns", "itemLimit", "marker", "showSubtitle", "subtitle"]
};

export function buildFixture(id: FixtureId, locale: Locale, edits: PropertyOverrides = {}, workspaceAccent?: unknown) {
  if (!hasOwn(fixtureViews, id)) return undefined;
  const fixture: FixtureMetadata = fixtureViews[id];
  const { presentation } = fixture;
  if (!validatePresentation(presentation)) return undefined;
  const t = translate(locale);
  const blueprint = structuredClone(fixture.blueprint);
  blueprint.locales[locale] = { "catalog.title": t(fixture.section), "booking.request": t("request") };
  const catalogue = blueprint.pages[0].components[0];
  if (presentation.layout === "directory") catalogue.props.columns = 1;
  catalogue.props.sampleTitles = fixture.sampleTitles.map(t);
  if (fixture.subtitle) catalogue.props.subtitle = t(fixture.subtitle);
  blueprint.pages[0].components.forEach((component, index) => {
    const entry = hasOwn(edits, index) ? edits[index] : undefined;
    if (entry?.key !== component.key) return;
    const override = entry.values;
    for (const field of editableFields[component.key] ?? []) {
      if (!hasOwn(override, field)) continue;
      const definition = registry.components.get(component.key)?.props.fields[field];
      if (override[field] === null && definition?.optional) delete component.props[field];
      else component.props[field] = override[field];
    }
  });
  const preview = composeBlueprintPreview(blueprint, locale, registry);
  return { ...fixture, presentation, preview,
    appearance: resolveAccentTheme(foundationAccent, fixture.accent, workspaceAccent) };
}

const componentLabels: Readonly<Partial<Record<ContractKey, CopyKey>>> = {
  "catalog.cards@1.0.0": "catalogComponent", "catalog.cards@1.1.0": "catalogComponent",
  "booking.request-button@1.0.0": "booking"
};
export function componentLabel(key: ContractKey, t: ReturnType<typeof translate>): string {
  const label = componentLabels[key];
  return label ? t(label) : key;
}
