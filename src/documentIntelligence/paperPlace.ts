// Block, Gram Panchayat and language on a paper sheet. They stand beside the five fields that every sheet has: a sheet without them is
// complete, so they are never "missing", and a value is taken only where the sheet itself labels it once. Nothing is guessed.
import type { DocumentFields } from "./types.ts";
import { isSafeLocationValue, normalizeExtractedTextValue } from "./validation.ts";

export type PaperPlaceField = "block" | "panchayat" | "languagePreference";
export const paperPlaceFields: readonly PaperPlaceField[] = ["block", "panchayat", "languagePreference"];
export type PaperPlace = Pick<DocumentFields, PaperPlaceField>;

const labels: Record<PaperPlaceField, string> = {
  block: "block|block\\s*name|tehsil|taluk|ब्लॉक|ब्लाक|प्रखंड|विकास\\s*खंड|ବ୍ଲକ୍?|ବ୍ଲକ",
  panchayat: "gram\\s*panchayat|g\\.?\\s*p\\.?|panchayat|ग्राम\\s*पंचायत|पंचायत|ଗ୍ରାମ\\s*ପଞ୍ଚାୟତ|ପଞ୍ଚାୟତ",
  languagePreference: "language|preferred\\s*language|भाषा|ଭାଷା"
};
/** "language" stands alone: a column of this name holds what the person chose, not the language of the sheet. */
export const placeColumn = (heading: string): PaperPlaceField | undefined => paperPlaceFields.find(field => new RegExp(`^(?:${labels[field]})$`, "iu").test(heading.replace(/[:.\-_*]+$/g, "").trim()));
const languages: [NonNullable<DocumentFields["languagePreference"]>, RegExp][] = [["en", /^(?:en|english|अंग्रेज़?ी|ଇଂରାଜୀ)$/iu], ["hi", /^(?:hi|hindi|हिन्दी|हिंदी|ହିନ୍ଦୀ)$/iu], ["or", /^(?:or|od|odia|oriya|ओड़िया|उड़िया|ଓଡ଼ିଆ|ଓଡ଼ିଆ)$/iu]];

export function readPlaceValue(field: PaperPlaceField, raw: string | undefined): string {
  const value = normalizeExtractedTextValue(raw ?? "");
  if (!value) return "";
  if (field === "languagePreference") return languages.find(([, pattern]) => pattern.test(value))?.[0] ?? "";
  return value.length <= 160 && isSafeLocationValue(value) ? value : "";
}
/** Labelled values of a text, for example the head of a sheet. Two different values for one label settle nothing. */
export function readPaperPlace(text: string): PaperPlace {
  const out: PaperPlace = {};
  for (const field of paperPlaceFields) {
    const values = new Set<string>();
    for (const match of text.matchAll(new RegExp(`(?:^|[|,;\\t\\n]|\\s{2,})[ ]*(?:${labels[field]})[ ]*[:\\-][ ]*([^|,;\\t\\n]+?)(?=\\s{2,}|[|,;\\t\\n]|$)`, "giu"))) { const value = readPlaceValue(field, match[1]); if (value) values.add(value); }
    if (values.size === 1) Object.assign(out, { [field]: [...values][0] });
  }
  return out;
}
/** What several readings of one row agree on. `open` names the fields they read differently. */
export function agreePaperPlace(readings: readonly PaperPlace[]): { place: PaperPlace; open: PaperPlaceField[] } {
  const place: PaperPlace = {}, open: PaperPlaceField[] = [];
  for (const field of paperPlaceFields) {
    const values = new Map(readings.flatMap(reading => reading[field] ? [[reading[field]!.toLocaleLowerCase("en-IN"), reading[field]!] as const] : []));
    if (values.size === 1) Object.assign(place, { [field]: [...values.values()][0] }); else if (values.size > 1) open.push(field);
  }
  return { place, open };
}
