// The approved legal text goes here and nowhere else. A page without approved text says so; nothing is made up and no working note is shown.
// docs/LEGAL_CONTENT_NEEDED.md lists what each text has to answer.
export type LegalPageKey = "privacy" | "terms" | "refund" | "data-deletion";
export type LegalLanguage = "en" | "hi" | "or";
export interface LegalSection { heading: string; paragraphs: readonly string[] }
export interface LegalText { /** Who approved it and when, for the record; not shown. */ approvedBy: string; version: string; /** YYYY-MM-DD */ inForceFrom: string; company: string; sections: Readonly<Partial<Record<LegalLanguage, readonly LegalSection[]>>> }
export const legalOrder: readonly LegalPageKey[] = ["privacy", "terms", "refund", "data-deletion"];
export const legalText: Readonly<Partial<Record<LegalPageKey, LegalText>>> = {};

/** The text in the reader's language, or the language it exists in; the reader is told when it is another one. */
export function legalSections(text: LegalText | undefined, language: string): { sections: readonly LegalSection[]; language: LegalLanguage } | undefined {
  if (!text?.approvedBy.trim() || !text.version.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(text.inForceFrom)) return undefined;
  for (const key of [language, "en", "hi", "or"] as LegalLanguage[]) { const sections = text.sections[key]; if (sections?.length) return { sections, language: key }; }
  return undefined;
}
