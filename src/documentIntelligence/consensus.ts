import { agreePaperPlace, paperPlaceFields, readPlaceValue, type PaperPlace } from "./paperPlace.ts";
import type { DocumentFieldName, DocumentFields } from "./types.ts";
import { normalizeIndianMobileCandidate, isSafeLocationValue, isSafePersonName, normalizeExtractedTextValue } from "./validation.ts";
import { understandSignatureSheetLayout, type DetectedSheetLayout, type SheetColumnKind } from "./layoutUnderstanding.ts";

export interface EvidenceBoundingBox {
  /** Normalized 0..1 coordinates on the processed sheet image */
  x: number;
  y: number;
  width: number;
  height: number;
  lineStart: number;
  lineEnd: number;
}

export interface TabularExtractedRow {
  sheetRowIndex: number;
  reportedSerialNumber: number | null;
  missingBeforeRow: boolean;
  fields: DocumentFields;
  fieldConfidence: Record<DocumentFieldName, number>;
  missingFields: DocumentFieldName[];
  invalidFields: DocumentFieldName[];
  evidenceBbox: EvidenceBoundingBox;
  rawLineText: string;
}

export interface TabularExtractionSummary {
  rows: TabularExtractedRow[];
  missingSerialNumbers: number[];
  totalLinesAnalyzed: number;
  warnings: string[];
  layout?: DetectedSheetLayout;
}

export interface OcrPassResultInput {
  providerId: string;
  variantId?: string;
  rawText: string;
  engineConfidence: number;
}

export interface ReconciledSheetRow {
  sheetRowIndex: number;
  reportedSerialNumber: number | null;
  missingBeforeRow: boolean;
  fields: DocumentFields;
  candidateValues: Partial<Record<DocumentFieldName, string[]>>;
  fieldConfidence: Record<DocumentFieldName, number>;
  conflictingFields: DocumentFieldName[];
  missingFields: DocumentFieldName[];
  invalidFields: DocumentFieldName[];
  consensusConfidence: number;
  evidenceBbox: EvidenceBoundingBox;
  sourcePasses: string[];
  needsHumanReview: boolean;
  reviewReasons: string[];
}

export interface ReconciledSheetConsensus {
  rows: ReconciledSheetRow[];
  missingSerialNumbers: number[];
  conflictCount: number;
  needsReviewCount: number;
  averageConfidence: number;
  providerIdsUsed: string[];
  layout?: DetectedSheetLayout;
}

export interface ReconcileConsensusOptions {
  layoutOverride?: {
    templateId?: string;
    templateName?: string;
    version?: number;
    columnOrder?: SheetColumnKind[];
    headerDefaults?: Partial<DocumentFields>;
  };
  correctionRules?: ReadonlyArray<{
    field_name: string;
    source_pattern: string;
    replacement_value: string;
  }>;
}

const ALL_FIELDS: DocumentFieldName[] = ["name", "mobile", "village", "district", "state"];

export function normalizeIndicDigits(text: string): string {
  // Map Devanagari (U+0966-096F) & Odia (U+0B66-0B6F) numerals to ASCII digits
  return text
    .replace(/[\u0966-\u096F]/g, (ch) => String(ch.charCodeAt(0) - 0x0966))
    .replace(/[\u0B66-\u0B6F]/g, (ch) => String(ch.charCodeAt(0) - 0x0b66));
}

function isHeaderNoise(line: string): boolean {
  const lower = line.toLowerCase();
  if (/^(s\.?\s*no|sl\.?\s*no|serial|sr\.?\s*no|ક્ર|क्र\.?\s*स|କ୍ର\.?\s*ସଂ)/i.test(lower)) return true;
  if (/\bname\b.*\b(mobile|phone|village|district)\b/i.test(lower)) return true;
  return false;
}

function parseTabularLineSegments(
  rawSegment: string,
  layout?: DetectedSheetLayout
): {
  serial: number | null;
  fields: DocumentFields;
  fieldConfidence: Record<DocumentFieldName, number>;
  invalidFields: DocumentFieldName[];
} {
  const normalized = normalizeIndicDigits(rawSegment).replace(/\s+/g, " ").trim();
  let working = normalized;
  let serial: number | null = null;
  const invalidFields: DocumentFieldName[] = [];

  const serialMatch = working.match(/^\s*(\d{1,4})[).:\-|\t ]+\s*(.+)$/);
  if (serialMatch && Number(serialMatch[1]) > 0 && Number(serialMatch[1]) <= 200) {
    if (serialMatch[1].length <= 3) {
      serial = Number(serialMatch[1]);
      working = serialMatch[2].trim();
    }
  }

  let mobile = "";
  const phoneCandidateMatch = working.match(/(?:\+?91[\s-]?)?[6-9]\d[\d\s-]{8,12}/);
  if (phoneCandidateMatch) {
    const cleanPhone = normalizeIndianMobileCandidate(phoneCandidateMatch[0]);
    if (cleanPhone) {
      mobile = cleanPhone;
      working = `${working.slice(0, phoneCandidateMatch.index)} | ${working.slice((phoneCandidateMatch.index ?? 0) + phoneCandidateMatch[0].length)}`;
    }
  } else if (/\b\d{5,9}\b/.test(working) && !serialMatch) {
    invalidFields.push("mobile");
  }

  const tokens = working
    .split(/\s*[|,\t;]+\s*|\s{2,}/)
    .map((part) => normalizeExtractedTextValue(part))
    .filter((part) => Boolean(part) && !/^(\+?91)?[6-9]\d{9}$/.test(part.replace(/\D/g, "")));

  let name = "";
  let village = "";
  let district = "";
  let state = "";

  // Check explicit key:value tags first inside segmented line
  const remaining: string[] = [];
  for (const token of tokens) {
    const taggedName = token.match(/^(?:name|नाम|ନାମ)\s*[:\-]\s*(.+)$/i);
    if (taggedName?.[1] && isSafePersonName(taggedName[1])) {
      name = normalizeExtractedTextValue(taggedName[1]);
      continue;
    }
    const taggedVillage = token.match(/^(?:village|panchayat|gram|gp|गांव|गाँव|ग्राम|ଗାଁ|ଗ୍ରାମ|ପଞ୍ଚାୟତ)\s*[:\-]\s*(.+)$/i);
    if (taggedVillage?.[1] && isSafeLocationValue(taggedVillage[1])) {
      village = normalizeExtractedTextValue(taggedVillage[1]);
      continue;
    }
    const taggedDistrict = token.match(/^(?:district|dist|जिला|ଜିଲ୍ଲା)\s*[:\-]\s*(.+)$/i);
    if (taggedDistrict?.[1] && isSafeLocationValue(taggedDistrict[1])) {
      district = normalizeExtractedTextValue(taggedDistrict[1]);
      continue;
    }
    const taggedState = token.match(/^(?:state|राज्य|ରାଜ୍ୟ)\s*[:\-]\s*(.+)$/i);
    if (taggedState?.[1] && isSafeLocationValue(taggedState[1])) {
      state = normalizeExtractedTextValue(taggedState[1]);
      continue;
    }
    if (/^\d{5,9}$/.test(token.replace(/\D/g, "")) && token.replace(/\D/g, "").length >= 5) {
      if (!invalidFields.includes("mobile")) invalidFields.push("mobile");
      continue;
    }
    remaining.push(token);
  }

  // A sheet with its own columns for block, Panchayat or language is read column by column, and only when every column has a value.
  // With a gap nobody can tell which column is empty; then only the name is taken and the rest waits for the reviewer.
  const place: PaperPlace = {}, columns = (layout?.columnOrder ?? []).filter((col) => col !== "serial" && col !== "mobile");
  if (columns.some((col) => (paperPlaceFields as readonly string[]).includes(col))) {
    if (remaining.length === columns.length) columns.forEach((col, i) => {
      const value = remaining[i];
      if (col === "name") name ||= isSafePersonName(value) ? value : "";
      else if (col === "village") village ||= isSafeLocationValue(value) ? value : "";
      else if (col === "district") district ||= isSafeLocationValue(value) ? value : "";
      else if (col === "state") state ||= isSafeLocationValue(value) ? value : "";
      else if (col !== "unknown") { const read = readPlaceValue(col, value); if (read) Object.assign(place, { [col]: read }); }
    });
    else if (columns[0] === "name" && !name && remaining[0] && isSafePersonName(remaining[0])) name = remaining[0];
    remaining.length = 0;
  }

  // Respect detected/approved column order when mapping positional tokens
  const positionalCols = (layout?.columnOrder ?? ["name", "village", "district", "state"])
    .filter((col): col is Exclude<DocumentFieldName, "mobile"> =>
      col === "name" || col === "village" || col === "district" || col === "state"
    );
  const orderedCols = positionalCols.length ? positionalCols : (["name", "village", "district", "state"] as const);

  for (const col of orderedCols) {
    if (!remaining.length) break;
    if (col === "name" && !name && isSafePersonName(remaining[0])) {
      name = remaining.shift()!;
    } else if (col === "village" && !village && isSafeLocationValue(remaining[0])) {
      village = remaining.shift()!;
    } else if (col === "district" && !district && isSafeLocationValue(remaining[0])) {
      district = remaining.shift()!;
    } else if (col === "state" && !state && isSafeLocationValue(remaining[0])) {
      state = remaining.shift()!;
    }
  }

  if (!name && remaining[0] && isSafePersonName(remaining[0])) name = remaining.shift()!;
  if (!village && remaining[0] && isSafeLocationValue(remaining[0])) village = remaining.shift()!;
  if (!district && remaining[0] && isSafeLocationValue(remaining[0])) district = remaining.shift()!;
  if (!state && remaining[0] && isSafeLocationValue(remaining[0])) state = remaining.shift()!;

  const finalVillage = village || layout?.headerDefaults.village || "";
  const finalDistrict = district || layout?.headerDefaults.district || "";
  const finalState = state || layout?.headerDefaults.state || "";
  for (const field of paperPlaceFields) if (!place[field] && layout?.headerDefaults[field]) Object.assign(place, { [field]: layout.headerDefaults[field] });

  return {
    serial,
    fields: {
      name: name || "",
      mobile: mobile || "",
      village: finalVillage,
      district: finalDistrict,
      state: finalState,
      ...place
    },
    fieldConfidence: {
      name: name ? 0.78 : 0,
      mobile: mobile ? 0.92 : 0,
      village: village ? 0.72 : finalVillage ? 0.58 : 0,
      district: district ? 0.72 : finalDistrict ? 0.58 : 0,
      state: state ? 0.72 : finalState ? 0.58 : 0
    },
    invalidFields
  };
}

/**
 * Segment multi-row physical signature sheet text into structured candidate rows,
 * using layout understanding, computing normalized bounding boxes, and detecting missing row numbers.
 */
export function extractTabularSignatureRows(
  rawText: string,
  layoutOverride?: ReconcileConsensusOptions["layoutOverride"]
): TabularExtractionSummary {
  const normalizedText = normalizeIndicDigits(rawText);
  const lines = normalizedText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return { rows: [], missingSerialNumbers: [], totalLinesAnalyzed: 0, warnings: ["No OCR text detected on sheet."] };
  }

  const layout = understandSignatureSheetLayout(normalizedText, layoutOverride);
  const contentLines = lines.filter((line, idx) => idx !== layout.headerLineIndex && !isHeaderNoise(line));
  const rowBuffers: Array<{ text: string; lineStart: number; lineEnd: number }> = [];

  for (let idx = 0; idx < contentLines.length; idx += 1) {
    const line = contentLines[idx];
    const startsNewSerial = /^\d{1,3}[).:\-|\t ]+/.test(line);
    const hasDelimiter = /[|,\t;]/.test(line);
    if (rowBuffers.length === 0 || startsNewSerial || hasDelimiter) {
      rowBuffers.push({ text: line, lineStart: idx, lineEnd: idx });
    } else if (/(?:\+?91[\s-]?)?[6-9]\d{9}/.test(line.replace(/[\s-]/g, "")) && /[|]|\d/.test(rowBuffers[rowBuffers.length - 1].text)) {
      const prevHasMobile = /(?:\+?91[\s-]?)?[6-9]\d{9}/.test(rowBuffers[rowBuffers.length - 1].text.replace(/[\s-]/g, ""));
      if (prevHasMobile) {
        rowBuffers.push({ text: line, lineStart: idx, lineEnd: idx });
      } else {
        rowBuffers[rowBuffers.length - 1].text += ` | ${line}`;
        rowBuffers[rowBuffers.length - 1].lineEnd = idx;
      }
    } else {
      rowBuffers.push({ text: line, lineStart: idx, lineEnd: idx });
    }
  }

  const totalLines = Math.max(1, contentLines.length);
  const rows: TabularExtractedRow[] = [];
  const missingSerialNumbers: number[] = [];
  let expectedSerial = 1;

  rowBuffers.forEach((buf) => {
    const parsed = parseTabularLineSegments(buf.text, layout);
    const hasMeaningfulField = Boolean(parsed.fields.name || parsed.fields.mobile || parsed.fields.village);
    if (!hasMeaningfulField) return;

    let missingBeforeRow = false;
    if (parsed.serial !== null && parsed.serial > expectedSerial) {
      missingBeforeRow = true;
      for (let missing = expectedSerial; missing < parsed.serial && missingSerialNumbers.length < 100; missing += 1) {
        missingSerialNumbers.push(missing);
      }
      expectedSerial = parsed.serial + 1;
    } else if (parsed.serial !== null) {
      expectedSerial = parsed.serial + 1;
    } else {
      expectedSerial += 1;
    }

    const missingFields = ALL_FIELDS.filter((field) => !parsed.fields[field]);
    const rowTop = Number((buf.lineStart / totalLines).toFixed(4));
    const rowHeight = Number((Math.max(1, buf.lineEnd - buf.lineStart + 1) / totalLines).toFixed(4));

    rows.push({
      sheetRowIndex: rows.length + 1,
      reportedSerialNumber: parsed.serial,
      missingBeforeRow,
      fields: parsed.fields,
      fieldConfidence: parsed.fieldConfidence,
      missingFields,
      invalidFields: parsed.invalidFields,
      evidenceBbox: {
        x: 0.02,
        y: Math.min(0.95, rowTop),
        width: 0.96,
        height: Math.min(1 - rowTop, Math.max(0.06, rowHeight)),
        lineStart: buf.lineStart + 1,
        lineEnd: buf.lineEnd + 1
      },
      rawLineText: buf.text
    });
  });

  const warnings: string[] = [];
  if (missingSerialNumbers.length > 0) {
    warnings.push(`Detected gap(s) in physical serial sequence: ${missingSerialNumbers.join(", ")}. Verify missing rows against evidence.`);
  }

  return {
    rows,
    missingSerialNumbers,
    totalLinesAnalyzed: lines.length,
    warnings,
    layout
  };
}

function normalizeEquivalentForField(field: DocumentFieldName, value: string): string {
  if (field === "mobile") {
    return normalizeIndianMobileCandidate(value) ?? value.replace(/\D/g, "");
  }
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-IN");
}

function applyDeterministicRule(
  field: DocumentFieldName,
  value: string,
  rules: ReconcileConsensusOptions["correctionRules"]
): string {
  if (!value || !rules?.length) return value;
  const trimmed = value.trim();
  for (const rule of rules) {
    if (rule.field_name === field && rule.source_pattern.trim().toLowerCase() === trimmed.toLowerCase()) {
      return rule.replacement_value.trim();
    }
  }
  return value;
}

/**
 * Reconcile multiple OCR provider / preprocessing pass outputs for one sheet.
 * Flags field-level disagreements without silently overwriting competing evidence.
 */
export function reconcileOcrRowCandidates(
  passes: readonly OcrPassResultInput[],
  options: ReconcileConsensusOptions = {}
): ReconciledSheetConsensus {
  if (!passes.length) {
    return {
      rows: [],
      missingSerialNumbers: [],
      conflictCount: 0,
      needsReviewCount: 0,
      averageConfidence: 0,
      providerIdsUsed: []
    };
  }

  const parsedPasses = passes.map((pass) => ({
    pass,
    extracted: extractTabularSignatureRows(pass.rawText, options.layoutOverride)
  }));

  const maxRows = Math.max(0, ...parsedPasses.map((p) => p.extracted.rows.length));
  const missingSet = new Set<number>();
  for (const p of parsedPasses) {
    for (const num of p.extracted.missingSerialNumbers) missingSet.add(num);
  }

  const reconciledRows: ReconciledSheetRow[] = [];
  for (let rowIdx = 0; rowIdx < maxRows; rowIdx += 1) {
    const aligned = parsedPasses
      .map((p) => ({
        providerKey: p.pass.variantId ? `${p.pass.providerId}:${p.pass.variantId}` : p.pass.providerId,
        weight: Math.max(0.1, Math.min(1, p.pass.engineConfidence || 0.5)),
        row: p.extracted.rows[rowIdx]
      }))
      .filter((entry): entry is { providerKey: string; weight: number; row: TabularExtractedRow } => Boolean(entry.row));

    if (!aligned.length) continue;

    const mergedFields: DocumentFields = {
      name: "",
      mobile: "",
      village: "",
      district: "",
      state: ""
    };
    const candidateValues: Partial<Record<DocumentFieldName, string[]>> = {};
    const fieldConfidence: Record<DocumentFieldName, number> = {
      name: 0,
      mobile: 0,
      village: 0,
      district: 0,
      state: 0
    };
    const conflictingFields: DocumentFieldName[] = [];

    for (const field of ALL_FIELDS) {
      const bucketByCanonical = new Map<string, { display: string; weight: number; rawCandidates: Set<string> }>();
      let totalWeight = 0;
      for (const entry of aligned) {
        const rawVal = entry.row.fields[field];
        if (!rawVal) continue;
        const corrected = applyDeterministicRule(field, rawVal, options.correctionRules);
        const canonical = normalizeEquivalentForField(field, corrected);
        if (!canonical) continue;
        const w = entry.weight * (entry.row.fieldConfidence[field] || 0.5);
        const existing = bucketByCanonical.get(canonical);
        if (existing) {
          existing.weight += w;
          existing.rawCandidates.add(corrected);
        } else {
          bucketByCanonical.set(canonical, { display: corrected, weight: w, rawCandidates: new Set([corrected]) });
        }
        totalWeight += w;
      }

      if (bucketByCanonical.size === 0) continue;

      const sorted = Array.from(bucketByCanonical.values()).sort((a, b) => b.weight - a.weight);
      candidateValues[field] = sorted.map((entry) => entry.display);
      mergedFields[field] = sorted[0].display;
      if (sorted.length > 1) {
        conflictingFields.push(field);
      }
      const winnerShare = totalWeight > 0 ? sorted[0].weight / totalWeight : 0;
      fieldConfidence[field] = Number((winnerShare * (sorted.length === 1 ? 0.96 : 0.72)).toFixed(4));
    }

    const agreed = agreePaperPlace(aligned.map((entry) => entry.row.fields));
    Object.assign(mergedFields, agreed.place);

    const missingFields = ALL_FIELDS.filter((field) => !mergedFields[field]);
    const invalidFields = Array.from(
      new Set(aligned.flatMap((entry) => entry.row.invalidFields))
    ).filter((field) => !mergedFields[field]);

    const coreScores = [fieldConfidence.name, fieldConfidence.mobile].filter((v) => v > 0);
    const consensusConfidence = coreScores.length
      ? Number((coreScores.reduce((sum, v) => sum + v, 0) / coreScores.length).toFixed(4))
      : 0;

    const primary = aligned[0].row;
    const missingBeforeRow = aligned.some((e) => e.row.missingBeforeRow);

    const reviewReasons: string[] = [];
    if (missingBeforeRow) {
      reviewReasons.push("Serial gap detected before this row; inspect evidence for skipped signature.");
    }
    if (conflictingFields.length > 0) {
      reviewReasons.push(`Multi-pass OCR disagreed on: ${conflictingFields.join(", ")}.`);
    }
    if (agreed.open.length > 0) {
      reviewReasons.push(`Multi-pass OCR disagreed on: ${agreed.open.join(", ")}. The value is left empty.`);
    }
    if (invalidFields.length > 0) {
      reviewReasons.push(`Invalid format detected for: ${invalidFields.join(", ")}.`);
    }
    if (!mergedFields.name) {
      reviewReasons.push("Mandatory signer name is missing.");
    }
    if (!mergedFields.mobile) {
      reviewReasons.push("Mobile number missing; verify physical sheet before approval.");
    }
    if (consensusConfidence < 0.8) {
      reviewReasons.push(`Consensus confidence ${Math.round(consensusConfidence * 100)}% requires human verification.`);
    }

    const needsHumanReview =
      conflictingFields.length > 0
      || invalidFields.length > 0
      || !mergedFields.name
      || !mergedFields.mobile
      || missingBeforeRow
      || consensusConfidence < 0.8;

    reconciledRows.push({
      sheetRowIndex: rowIdx + 1,
      reportedSerialNumber: aligned.find((e) => e.row.reportedSerialNumber !== null)?.row.reportedSerialNumber ?? null,
      missingBeforeRow,
      fields: mergedFields,
      candidateValues,
      fieldConfidence,
      conflictingFields,
      missingFields,
      invalidFields,
      consensusConfidence,
      evidenceBbox: primary.evidenceBbox,
      sourcePasses: aligned.map((e) => e.providerKey),
      needsHumanReview,
      reviewReasons
    });
  }

  const avgConf = reconciledRows.length
    ? Number((reconciledRows.reduce((s, r) => s + r.consensusConfidence, 0) / reconciledRows.length).toFixed(4))
    : 0;

  return {
    rows: reconciledRows,
    missingSerialNumbers: Array.from(missingSet).sort((a, b) => a - b),
    conflictCount: reconciledRows.filter((r) => r.conflictingFields.length > 0).length,
    needsReviewCount: reconciledRows.filter((r) => r.needsHumanReview).length,
    averageConfidence: avgConf,
    providerIdsUsed: [...new Set(passes.map((p) => p.providerId))],
    layout: parsedPasses[0]?.extracted.layout
  };
}
