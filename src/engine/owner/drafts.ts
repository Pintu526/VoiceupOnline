import { purposes, type Purpose } from "../../businessOs/location/smart/model.ts";
import { draftId } from "./routes.ts";
import type { Blueprint, ContractKey, Json } from "../contracts.ts";
import { composeBlueprintPreview } from "../preview.ts";
import { hasOwn, validateJsonDocument } from "../validation.ts";
import { ownerPins } from "../businessRegistry.ts";
import { isPalette, isProfile, presentBusiness, type PaletteKey, type ProfileKey } from "../ui/businessPresentation.ts";
import { translateOwner } from "./copy.ts";
import type { Locale } from "../ui/copy.ts";
import { registry } from "../ui/previewFixtures.ts";
import type { PreviewExperience } from "../ui/presentation.ts";
import type { PropertyOverrides } from "../ui/propertyModel.ts";

export const availableModels = [...registry.applicationTypes.values()];
export type BusinessModel = typeof availableModels[number]["key"];
export const ideaLimit = 500;
export const nameLimit = 64;
export const offeringLimit = 80;


export interface BusinessDraft {
  id: string;
  idea: string;
  name: string;
  model: BusinessModel;
  catalogue: boolean;
  bookings: boolean;
  offerings: string[];
  profile?: ProfileKey;
  theme?: PaletteKey;
  locationPurpose?: Purpose;
}

export type BusinessForm = Omit<BusinessDraft, "id" | "offerings"> & { offerings: string };

const modelWords: Record<"product" | "service", readonly string[]> = {
  product: [
    "sell", "selling", "product", "products", "shop", "store", "inventory", "goods", "merchandise",
    "उत्पाद", "दुकान", "बेचना", "बेचता", "बेचती", "सामान",
    "ବିକ୍ରି", "ବିକ୍ରୟ", "ଦୋକାନ", "ଉତ୍ପାଦ"
  ],
  service: [
    "service", "services", "book", "booking", "appointments", "appointment", "consultation", "class",
    "repair", "repairs", "lessons", "training", "सेवा", "बुकिंग", "प्रशिक्षण", "मरम्मत", "परामर्श",
    "ସେବା", "ବୁକିଂ", "ପ୍ରଶିକ୍ଷଣ", "ମରାମତି", "ପରାମର୍ଶ"
  ]
};

export function suggestModel(idea: string): BusinessModel | undefined {
  const words = new Set(idea.slice(0, ideaLimit).normalize("NFC").toLowerCase().match(/[\p{L}\p{M}]+/gu));
  const products = modelWords.product.some((word) => words.has(word));
  const services = modelWords.service.some((word) => words.has(word));
  return products || services ? availableModels.find(({ offerings }) =>
    offerings.includes("product") === products && offerings.includes("service") === services)?.key : undefined;
}

export function isModel(value: unknown): value is BusinessModel {
  return typeof value === "string" && registry.applicationTypes.has(value);
}

export function selectModel(form: BusinessForm, model: BusinessModel): BusinessForm {
  return { ...form, model, catalogue: true, bookings: supportsBookings(model) };
}

export function supportsBookings(model: BusinessModel): boolean {
  return registry.capabilities.get(ownerPins.booking)?.applicationTypes.includes(model) === true;
}

export function toForm(draft: BusinessDraft): BusinessForm {
  const { idea, name, model, catalogue, bookings, offerings, profile, theme } = draft;
  return { idea, name, model, catalogue, bookings, offerings: offerings.join("\n"),
    ...(profile ? { profile } : {}), ...(theme ? { theme } : {}), ...(draft.locationPurpose ? {locationPurpose:draft.locationPurpose} : {}) };
}

export function normalizeDraft(value: unknown): BusinessDraft | undefined {
  if (validateJsonDocument(value, 8192).length || !value || typeof value !== "object" || Array.isArray(value)) return;
  const draft = value as Record<string, unknown>;
  if (Object.keys(draft).some((key) => !["id", "idea", "name", "model", "catalogue", "bookings", "offerings", "profile", "theme", "locationPurpose"].includes(key)) ||
    (hasOwn(draft,"locationPurpose") && !purposes.includes(draft.locationPurpose as Purpose)) ||
    (hasOwn(draft, "profile") && !isProfile(draft.profile)) || (hasOwn(draft, "theme") && !isPalette(draft.theme)) ||
    typeof draft.id !== "string" || !draftId.test(draft.id) ||
    typeof draft.idea !== "string" || !draft.idea.trim() || draft.idea.length > ideaLimit ||
    typeof draft.name !== "string" || !draft.name.trim() || draft.name.length > nameLimit ||
    !isModel(draft.model) || typeof draft.catalogue !== "boolean" || typeof draft.bookings !== "boolean" ||
    (!supportsBookings(draft.model) && draft.bookings) ||
    !Array.isArray(draft.offerings) || (draft.catalogue && draft.offerings.length < 1) || draft.offerings.length > 6 ||
    !draft.offerings.every((item) => typeof item === "string" && item.trim() && item.length <= offeringLimit)) return;
  const offerings = draft.offerings.map((item: string) => item.trim());
  if (new Set(offerings).size !== offerings.length) return;
  return { id: draft.id, idea: draft.idea.trim(), name: draft.name.trim(), model: draft.model,
    catalogue: draft.catalogue, bookings: draft.bookings, offerings,
    ...(draft.locationPurpose ? {locationPurpose:draft.locationPurpose as Purpose} : {}),
    ...(isProfile(draft.profile) ? { profile: draft.profile } : {}),
    ...(isPalette(draft.theme) ? { theme: draft.theme } : {}) };
}

export function fromForm(id: string, form: BusinessForm): BusinessDraft | undefined {
  const { profile, theme, locationPurpose, ...fields } = form;
  const offerings = form.offerings.split(/[\n\r]+/).map((item) => item.trim()).filter(Boolean);
  const input = { ...fields, id, ...(locationPurpose ? {locationPurpose} : {}), ...(profile ? { profile } : {}), ...(theme ? { theme } : {}), offerings };
  return normalizeDraft(input) ?? (!form.catalogue ? normalizeDraft({ ...input, offerings: [] }) : undefined);
}

export function prepareBlueprint(draft: BusinessDraft, locale: Locale, edits: PropertyOverrides = {}): Blueprint {
  const type = registry.applicationTypes.get(draft.model);
  if (!type) throw new TypeError("Unregistered application type");
  const view = presentBusiness(draft.idea, type, draft.profile, draft.theme);
  const order = view.priority === "booking" ? ["booking", "showcase"] as const : ["showcase", "booking"] as const;
  const components: Blueprint["pages"][number]["components"] = [{ key: ownerPins.shellComponent, props: {} }];
  const pins: ContractKey[] = [ownerPins.shell];
  if (draft.locationPurpose) pins.push(ownerPins.smartLocation);
  for (const part of order) {
    if (part === "booking" && draft.bookings && supportsBookings(draft.model)) {
      pins.push(ownerPins.booking);
      components.push({ key: ownerPins.bookingComponent, props: { offerId: "sample-offer" },
        labelKey: "booking.request", bindings: { request: ownerPins.bookingService } });
    }
    if (part === "showcase" && draft.catalogue) {
      const index = components.length;
      const edit = hasOwn(edits, index) ? edits[index] : undefined;
      pins.push(ownerPins.showcase);
      components.push({ key: ownerPins.showcaseComponent, labelKey: "catalog.title", props: {
        columns: edit?.key === ownerPins.showcaseComponent && hasOwn(edit.values, "columns")
          ? edit.values.columns : view.presentation.layout === "editorial" ? 2 : 1,
        sampleTitles: draft.offerings
      } });
    }
  }
  // Role definitions only: they grant nobody anything until an administrator assigns a membership (ENG-IR-009).
  const portals = ["customer", ...(type.offerings.includes("product") ? ["seller"] : []),
    ...(type.offerings.includes("service") ? ["provider"] : [])] as ("customer" | "seller" | "provider")[];
  const roleLabels = { customer: "roleCustomer", seller: "roleSeller", provider: "roleProvider" } as const;
  const services = [...new Set(pins.flatMap((key) => registry.capabilities.get(key)?.services ?? []))];
  return {
    schemaVersion: "engine.config/v1", key: `draft-${draft.id}`, applicationType: draft.model, defaultLocale: locale,
    locales: Object.fromEntries((draft.locationPurpose ? ["en","hi","or"] as const : [locale]).map(lang=>{
      const text=translateOwner(lang);
      return [lang, {"catalog.title":text(type.offerings.length ? "offerings" : "resources"),
        "booking.request":text("requestBooking"),
        ...Object.fromEntries(portals.map(portal=>[`role.${portal}`,text(roleLabels[portal])]))}];
    })),
    capabilities: pins.map((key) => {
      const configuration: Record<string, Json> = {};
      if (key === ownerPins.smartLocation && draft.locationPurpose) configuration.purpose = draft.locationPurpose;
      return {key, configuration};
    }),
    services: services.map((key) => ({ key, configuration: {} })),
    pages: [{ slug: "catalog", titleKey: "catalog.title", components }],
    access: { roles: portals.map((portal) => ({ key: portal, labelKey: `role.${portal}`, permissions: [`engine.portal.${portal}.access`] })) }
  };
}

export function makeExperience(draft: BusinessDraft, locale: Locale, edits?: PropertyOverrides): PreviewExperience {
  const type = registry.applicationTypes.get(draft.model);
  if (!type) throw new TypeError("Unregistered application type");
  const { presentation, symbols, appearance } = presentBusiness(draft.idea, type, draft.profile, draft.theme);
  return {
    name: draft.name,
    type: type.offerings.length > 1 ? "hybridPreview" : type.offerings.includes("product") ? "store"
      : type.offerings.includes("service") ? "servicePreview" : "teamPreview",
    presentation, headline: "ownerHeadline", description: "ownerHelp", browse: type.offerings.length ? "browseOfferings" : "browseResources",
    content: { headline: draft.name, description: draft.idea },
    catalogue: { symbols },
    preview: composeBlueprintPreview(prepareBlueprint(draft, locale, edits), locale, registry),
    appearance
  };
}
