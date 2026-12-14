import type { DocumentFieldName, DocumentFields } from "./types.ts";

const keys = ["name", "mobile", "village", "district", "state"] as const;
const MAX_BATCH_AI_ROWS = 30;

function sanitizeExtractedRow(value: unknown): Partial<DocumentFields> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid extraction");
  }
  const result: Partial<DocumentFields> = {};
  for (const [key, field] of Object.entries(value)) {
    if (
      !keys.includes(key as typeof keys[number])
      || typeof field !== "string"
      || field.length > 256
      || /[\u0000-\u001f\u007f]/.test(field)
    ) {
      throw new Error("Invalid extraction");
    }
    if (field.trim()) result[key as typeof keys[number]] = field.trim();
  }
  if (!Object.keys(result).length) throw new Error("Empty extraction");
  return result;
}

export function parseManualAiImport(text: string): Partial<DocumentFields> {
  if (text.length > 8192) throw new Error("Invalid extraction");
  const value: unknown = JSON.parse(text);
  return sanitizeExtractedRow(value);
}

export function parseManualAiBatchImport(text: string): Array<Partial<DocumentFields>> {
  if (text.length > 65536) throw new Error("Invalid extraction");
  const trimmed = text.trim();
  if (!trimmed) throw new Error("Empty extraction");
  const value: unknown = JSON.parse(trimmed);
  if (Array.isArray(value)) {
    if (value.length === 0 || value.length > MAX_BATCH_AI_ROWS) {
      throw new Error(`Batch extraction must contain 1 to ${MAX_BATCH_AI_ROWS} records.`);
    }
    return value.map((entry) => sanitizeExtractedRow(entry));
  }
  return [sanitizeExtractedRow(value)];
}

export const manualAiExtractionPrompt =
  'Extract exactly one supporter record from the authorized document. Return only a JSON object with these string keys: "name", "mobile", "village", "district", "state". Preserve the original language and phone digits. Use an empty string for missing, ambiguous or unreadable values. Never guess, translate, infer consent or include extra fields. If multiple records appear, ask which record to extract before returning JSON.';

export const manualAiBatchExtractionPrompt =
  'Extract all visible supporter rows (up to 30) from these authorized documents in exact document order. Return only a JSON array where each element has string keys: "name", "mobile", "village", "district", "state". Preserve the original script/language and phone digits. Use "" for unreadable values. Never infer consent, accounts, or extra keys.';

export function shouldApplyAiField(
  current: string | undefined,
  incoming: string | undefined,
  confirmReplacement: (current: string, incoming: string) => boolean
): boolean {
  if (!incoming?.trim() || current?.trim() === incoming.trim()) return false;
  if (!current?.trim()) return true;
  return confirmReplacement(current, incoming);
}

export interface ManualAiFieldConflict {
  field: DocumentFieldName;
  current: string;
  incoming: string;
  action: "fill" | "conflict" | "unchanged";
}

export function computeManualAiConflictPreview(
  current: Partial<Record<DocumentFieldName, string>>,
  incoming: Partial<DocumentFields>
): ManualAiFieldConflict[] {
  const preview: ManualAiFieldConflict[] = [];
  for (const field of keys) {
    const curVal = current[field]?.trim() ?? "";
    const incVal = incoming[field]?.trim() ?? "";
    if (!incVal || curVal === incVal) {
      if (incVal) {
        preview.push({ field, current: curVal, incoming: incVal, action: "unchanged" });
      }
      continue;
    }
    preview.push({
      field,
      current: curVal,
      incoming: incVal,
      action: curVal ? "conflict" : "fill"
    });
  }
  return preview;
}
