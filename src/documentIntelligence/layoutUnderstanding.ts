import type { DocumentFieldName, DocumentFields } from "./types.ts";
import { placeColumn, readPaperPlace, type PaperPlaceField } from "./paperPlace.ts";
import { isSafeLocationValue, normalizeExtractedTextValue } from "./validation.ts";

export type SheetColumnKind = "serial" | DocumentFieldName | PaperPlaceField | "unknown";

export interface DetectedSheetLayout {
  layoutVersion: number;
  templateId?: string;
  templateName: string;
  layoutKind: "tabular_grid" | "labelled_blocks" | "mixed";
  columnOrder: SheetColumnKind[];
  headerLineIndex: number | null;
  headerDefaults: Partial<DocumentFields>;
  detectedScripts: Array<"en" | "hi" | "or">;
  confidence: number;
}

const COLUMN_PATTERNS: Array<{ kind: SheetColumnKind; pattern: RegExp }> = [
  { kind: "serial", pattern: /^(?:s\.?\s*no|sl\.?\s*no|sr\.?\s*no|serial|क्र\.?\s*सं?|କ୍ର\.?\s*ସଂ?)$/i },
  { kind: "name", pattern: /^(?:name|full\s*name|supporter\s*name|signer|नाम|पूरा\s*नाम|ନାମ|ସମର୍ଥକ)$/i },
  { kind: "mobile", pattern: /^(?:mobile|phone|mob|contact|tel|मोबाइल|फोन|ମୋବାଇଲ୍|ଫୋନ୍)$/i },
  { kind: "village", pattern: /^(?:village|gp|gram|panchayat|ward|address|गांव|गाँव|ग्राम|पंचायत|ଗାଁ|ଗ୍ରାମ|ପଞ୍ଚାୟତ|ୱାର୍ଡ)$/i },
  { kind: "district", pattern: /^(?:district|dist|जिला|ଜିଲ୍ଲା)$/i },
  { kind: "state", pattern: /^(?:state|राज्य|ରାଜ୍ୟ)$/i }
];

export function detectScriptsInText(text: string): Array<"en" | "hi" | "or"> {
  const scripts: Array<"en" | "hi" | "or"> = [];
  if (/[A-Za-z]/.test(text)) scripts.push("en");
  if (/[\u0900-\u097F]/.test(text)) scripts.push("hi");
  if (/[\u0B00-\u0B7F]/.test(text)) scripts.push("or");
  return scripts.length ? scripts : ["en"];
}

function classifyColumnHeader(token: string): SheetColumnKind {
  const cleaned = token.replace(/[:.\-_*]+$/g, "").trim();
  const place = placeColumn(cleaned);
  if (place === "block" || place === "languagePreference") return place;
  for (const entry of COLUMN_PATTERNS) {
    if (entry.pattern.test(cleaned)) return entry.kind;
  }
  if (/\b(name|नाम|ନାମ)\b/i.test(cleaned)) return "name";
  if (/\b(mobile|phone|मोबाइल|ମୋବାଇଲ୍)\b/i.test(cleaned)) return "mobile";
  if (/\b(village|panchayat|ward|गांव|गाँव|ଗାଁ)\b/i.test(cleaned)) return "village";
  if (/\b(district|dist|जिला|ଜିଲ୍ଲା)\b/i.test(cleaned)) return "district";
  if (/\b(state|राज्य|ରାଜ୍ୟ)\b/i.test(cleaned)) return "state";
  if (/\b(s\.?\s*no|sl|serial|क्र|କ୍ର)\b/i.test(cleaned)) return "serial";
  return "unknown";
}

function extractHeaderDefaults(lines: string[], headerLineIndex: number | null): Partial<DocumentFields> {
  const defaults: Partial<DocumentFields> = {};
  const scanLimit = headerLineIndex !== null ? headerLineIndex : Math.min(4, lines.length);
  for (let i = 0; i < scanLimit; i += 1) {
    const line = lines[i];
    const villageMatch = line.match(/(?:village|panchayat|gram|gp|गांव|गाँव|ଗାଁ|ଗ୍ରାମ)\s*[:\-]\s*([^|,\t;]+)/i);
    if (villageMatch?.[1] && isSafeLocationValue(villageMatch[1])) {
      defaults.village = normalizeExtractedTextValue(villageMatch[1]);
    }
    const districtMatch = line.match(/(?:district|dist|जिला|ଜିଲ୍ଲା)\s*[:\-]\s*([^|,\t;]+)/i);
    if (districtMatch?.[1] && isSafeLocationValue(districtMatch[1])) {
      defaults.district = normalizeExtractedTextValue(districtMatch[1]);
    }
    const stateMatch = line.match(/(?:state|राज्य|ରାଜ୍ୟ)\s*[:\-]\s*([^|,\t;]+)/i);
    if (stateMatch?.[1] && isSafeLocationValue(stateMatch[1])) {
      defaults.state = normalizeExtractedTextValue(stateMatch[1]);
    }
  }
  return { ...defaults, ...readPaperPlace(lines.slice(0, scanLimit).join("\n")) };
}

/**
 * C2: Intelligent Sheet Understanding.
 * Recognizes header region, column order across English/Hindi/Odia sheets,
 * repeated location defaults, and merges optional operator-approved layout templates.
 */
export function understandSignatureSheetLayout(
  rawText: string,
  templateOverride?: {
    templateId?: string;
    templateName?: string;
    version?: number;
    columnOrder?: SheetColumnKind[];
    headerDefaults?: Partial<DocumentFields>;
  }
): DetectedSheetLayout {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const detectedScripts = detectScriptsInText(rawText);

  if (templateOverride?.columnOrder?.length) {
    return {
      layoutVersion: templateOverride.version ?? 1,
      templateId: templateOverride.templateId,
      templateName: templateOverride.templateName ?? "Approved Campaign Template",
      layoutKind: "tabular_grid",
      columnOrder: templateOverride.columnOrder,
      headerLineIndex: null,
      headerDefaults: { ...(templateOverride.headerDefaults ?? {}) },
      detectedScripts,
      confidence: 0.95
    };
  }

  let headerLineIndex: number | null = null;
  let bestColumns: SheetColumnKind[] = [];
  let bestKnownCount = 0;

  for (let i = 0; i < Math.min(8, lines.length); i += 1) {
    const parts = lines[i].split(/\s*[|,\t;]+\s*|\s{2,}/).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    const classified = parts.map(classifyColumnHeader);
    // Beside a column for the village, a Panchayat column is a place of its own. Alone it stands for the village, as before.
    if (classified.filter((kind) => kind === "village").length > 1) parts.forEach((part, column) => { if (classified[column] === "village" && placeColumn(part) === "panchayat") classified[column] = "panchayat"; });
    const knownCount = classified.filter((c) => c !== "unknown").length;
    if (knownCount >= 2 && knownCount > bestKnownCount) {
      bestKnownCount = knownCount;
      headerLineIndex = i;
      bestColumns = classified;
    }
  }

  const headerDefaults = extractHeaderDefaults(lines, headerLineIndex);
  if (bestColumns.length >= 2) {
    return {
      layoutVersion: 1,
      templateName: "Detected Multilingual Tabular Sheet",
      layoutKind: "tabular_grid",
      columnOrder: bestColumns,
      headerLineIndex,
      headerDefaults,
      detectedScripts,
      confidence: Math.min(0.95, 0.55 + bestKnownCount * 0.08)
    };
  }

  const hasKeyValueLabels = /(?:name|नाम|ନାମ|mobile|phone|मोबाइल|ମୋବାଇଲ୍)\s*[:\-]/i.test(rawText);
  return {
    layoutVersion: 1,
    templateName: hasKeyValueLabels ? "Labelled Form Sheet" : "Standard VoiceUp Sheet",
    layoutKind: hasKeyValueLabels ? "labelled_blocks" : "tabular_grid",
    columnOrder: ["name", "village", "district", "state"],
    headerLineIndex: null,
    headerDefaults,
    detectedScripts,
    confidence: 0.65
  };
}
