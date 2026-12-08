import type { Blueprint, EngineContracts, ObjectSchema } from "./contracts.ts";

const empty: ObjectSchema = { type: "object", fields: {} };
const item: ObjectSchema = {
  type: "object",
  fields: { offerId: { schema: { type: "text", maxLength: 96 } } }
};

export const fixtureContracts = {
  applicationTypes: [
    { key: "product", offerings: ["product"] },
    { key: "service", offerings: ["service"] },
    { key: "hybrid", offerings: ["product", "service"] },
    { key: "directory", offerings: [] },
    { key: "booking", offerings: ["service"] },
    { key: "membership", offerings: [] },
    { key: "education", offerings: ["service"] },
    { key: "workflow", offerings: [] },
    { key: "custom", offerings: [] }
  ],
  services: [
    {
      key: "catalog.offer-read@1.0.0",
      description: "Future workspace offer read contract.",
      readiness: "MISSING",
      configuration: empty, input: item, output: item,
      requiredActions: ["catalog.offer.read"], requiredEntitlements: ["engine.catalog"],
      effects: ["read"], dataScope: "installation"
    },
    {
      key: "booking.request@1.0.0",
      description: "Future booking request contract.",
      readiness: "DISABLED",
      configuration: empty, input: item, output: empty,
      requiredActions: ["booking.request.create"], requiredEntitlements: ["engine.booking"],
      effects: ["write"], dataScope: "installation"
    }
  ],
  capabilities: [
    {
      key: "catalog.preview@1.0.0",
      description: "Display-only preview from authored configuration.",
      readiness: "READY",
      applicationTypes: ["product", "service", "hybrid", "directory", "booking", "education"],
      dependencies: [], services: [], configuration: empty
    },
    {
      key: "catalog.product-offers@1.0.0",
      description: "Future product offer catalog.",
      readiness: "PARTIAL", applicationTypes: ["product", "hybrid"], requiredOfferings: ["product"],
      dependencies: ["catalog.preview@1.0.0"], services: ["catalog.offer-read@1.0.0"], configuration: empty
    },
    {
      key: "booking.requests@1.0.0",
      description: "Future service booking.",
      readiness: "DISABLED", applicationTypes: ["service", "hybrid", "booking", "education"],
      requiredOfferings: ["service"], dependencies: ["catalog.preview@1.0.0"],
      services: ["booking.request@1.0.0"], configuration: empty
    }
  ],
  components: [
    {
      key: "catalog.cards@1.0.0",
      description: "Fixture card-grid contract.",
      category: "display", capabilities: ["catalog.preview@1.0.0"], events: {},
      props: {
        type: "object",
        fields: {
          columns: { schema: { type: "integer", min: 1, max: 4 } },
          sampleTitles: { schema: { type: "list", items: { type: "text", maxLength: 100 }, maxItems: 8 } }
        }
      },
      accessibility: { landmark: "region", labelRequired: true }
    },
    {
      key: "booking.request-button@1.0.0",
      description: "Fixture booking entry contract.",
      category: "entry", capabilities: ["booking.requests@1.0.0"],
      events: { request: "booking.request@1.0.0" }, props: item,
      accessibility: { labelRequired: true }
    }
  ]
} satisfies EngineContracts;

// Synthetic configurations demonstrate one kernel. They do not back existing applications.
export const goudhanProductFixture: Blueprint = {
  schemaVersion: "engine.config/v1", key: "goudhan-product-preview", applicationType: "product",
  defaultLocale: "en", locales: {
    en: { "catalog.title": "Sample products" },
    hi: { "catalog.title": "नमूना उत्पाद" }
  },
  capabilities: [
    { key: "catalog.preview@1.0.0", configuration: {} },
    { key: "catalog.product-offers@1.0.0", configuration: {} }
  ],
  services: [{ key: "catalog.offer-read@1.0.0", configuration: {} }],
  pages: [{
    slug: "catalog", titleKey: "catalog.title",
    components: [{
      key: "catalog.cards@1.0.0", labelKey: "catalog.title",
      props: { columns: 2, sampleTitles: ["Herbal incense", "Handmade lamp"] }
    }]
  }]
};

export const topicwiseServiceFixture: Blueprint = {
  schemaVersion: "engine.config/v1", key: "topicwise-service-preview", applicationType: "service",
  defaultLocale: "en", locales: {
    en: { "catalog.title": "Sample tutoring", "booking.request": "Request a sample lesson" },
    or: { "catalog.title": "ନମୁନା ଶିକ୍ଷାଦାନ" }
  },
  capabilities: [
    { key: "booking.requests@1.0.0", configuration: {} },
    { key: "catalog.preview@1.0.0", configuration: {} }
  ],
  services: [{ key: "booking.request@1.0.0", configuration: {} }],
  pages: [{
    slug: "catalog", titleKey: "catalog.title",
    components: [
      {
        key: "catalog.cards@1.0.0", labelKey: "catalog.title",
        props: { columns: 2, sampleTitles: ["Algebra fundamentals", "Reading practice"] }
      },
      {
        key: "booking.request-button@1.0.0", labelKey: "booking.request",
        props: { offerId: "sample-lesson" }, bindings: { request: "booking.request@1.0.0" }
      }
    ]
  }]
};
