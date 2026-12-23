import { purposes, type Purpose } from "../../businessOs/location/smart/model.ts";
import { isPalette, isProfile } from "../ui/businessPresentation.ts";
import { fromForm, ideaLimit, isModel, nameLimit, supportsBookings, type BusinessForm, type BusinessModel } from "./drafts.ts";
import { draftId } from "./routes.ts";

export type GuideStage = 0 | 1 | 2 | 3;
export type ModelChoice = "suggested" | "manual";
export interface GuideSession {
  form: BusinessForm;
  stage: GuideStage;
  choice?: ModelChoice;
  id?: string;
  baseRevision?: number;
}

const prefix = "voiceup.engine.owner.guide.v1.";
export const offeringsInputLimit = 520;

export function guideKey(id?: string, preferred?: BusinessModel): string {
  return prefix + (id ? `edit.${id}` : `create.${preferred ?? "idea"}`);
}

export function restoreGuide(
  storage: Pick<Storage, "getItem" | "removeItem">, key: string, expectedId?: string
): GuideSession | undefined {
  const raw = storage.getItem(key);
  if (!raw) return undefined;
  let saved: GuideSession | undefined;
  try {
    if (raw.length <= 8192) saved = validateGuide(JSON.parse(raw), expectedId);
  } catch { /* Discard only the invalid guide record. */ }
  if (!saved) storage.removeItem(key);
  return saved;
}

function validateGuide(input: unknown, expectedId?: string): GuideSession | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const { form, stage, choice, id, baseRevision } = input as GuideSession;
  if (!(stage === 0 || stage === 1 || stage === 2 || stage === 3) ||
      (choice !== undefined && choice !== "manual" && choice !== "suggested") ||
      (id !== undefined && (typeof id !== "string" || !draftId.test(id))) ||
      (expectedId !== undefined && id !== expectedId) ||
      (baseRevision !== undefined && (!Number.isSafeInteger(baseRevision) || baseRevision < 0)) ||
      (expectedId === undefined && baseRevision !== undefined) ||
      !form || typeof form !== "object" || Array.isArray(form) ||
      typeof form.name !== "string" || form.name.length > nameLimit ||
      typeof form.idea !== "string" || form.idea.length > ideaLimit ||
      typeof form.offerings !== "string" || form.offerings.length > offeringsInputLimit ||
      !isModel(form.model) || typeof form.catalogue !== "boolean" || typeof form.bookings !== "boolean" ||
      (form.profile !== undefined && !isProfile(form.profile)) || (form.theme !== undefined && !isPalette(form.theme)) ||
      (!supportsBookings(form.model) && form.bookings)) return;
  if (stage > 0 && !form.idea.trim()) return;
  if (stage >= 2 && !choice) return;
  if (stage === 3 && (!id || !fromForm(id, form))) return;
  return { form: { idea: form.idea, name: form.name, model: form.model, catalogue: form.catalogue,
    bookings: form.bookings, offerings: form.offerings,
    ...(purposes.includes(form.locationPurpose as Purpose) ? {locationPurpose:form.locationPurpose as Purpose} : {}),
    ...(isProfile(form.profile) ? { profile: form.profile } : {}), ...(isPalette(form.theme) ? { theme: form.theme } : {})
  }, stage, choice, id, ...(expectedId !== undefined ? { baseRevision: baseRevision ?? 0 } : {}) };
}
