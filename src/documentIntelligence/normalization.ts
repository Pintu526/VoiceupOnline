import type { DocumentLanguagePack } from "./types.ts";

export interface NormalizedDocumentText {
  normalizedText: string;
  changes: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const INDIC_DIGIT_MAP: Record<string, string> = {
  // Devanagari digits (Hindi / Marathi)
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
  // Odia digits
  "୦": "0", "୧": "1", "୨": "2", "୩": "3", "୪": "4",
  "୫": "5", "୬": "6", "୭": "7", "୮": "8", "୯": "9"
};

export function normalizeIndicNumerals(text: string): string {
  return text.replace(/[०-९୦-୯]/g, (digit) => INDIC_DIGIT_MAP[digit] ?? digit);
}

export function normalizeDocumentText(
  rawText: string,
  languagePacks: DocumentLanguagePack[]
): NormalizedDocumentText {
  const changes: string[] = [];
  let normalizedText = rawText.replace(/\r\n?/g, "\n");
  if (normalizedText !== rawText) changes.push("normalized_line_endings");

  const withAsciiDigits = normalizeIndicNumerals(normalizedText);
  if (withAsciiDigits !== normalizedText) {
    normalizedText = withAsciiDigits;
    changes.push("normalized_indic_numerals");
  }

  normalizedText = normalizedText
    .split("\n")
    .map((line) => line.replace(/[\t\f\v ]+/g, " ").trim())
    .filter((line, index, lines) => line || (index > 0 && lines[index - 1]))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (normalizedText !== rawText.trim()) changes.push("normalized_whitespace");

  const corrections: Record<string, string> = Object.assign(
    {},
    ...languagePacks.map((pack) => pack.labelCorrections)
  );
  for (const [incorrect, corrected] of Object.entries(corrections)) {
    const expression = new RegExp(`^(${escapeRegExp(incorrect)})(?=\\s*[:\\-])`, "gim");
    if (expression.test(normalizedText)) {
      normalizedText = normalizedText.replace(expression, corrected);
      changes.push(`corrected_label:${incorrect}->${corrected}`);
    }
  }

  normalizedText = normalizedText.replace(/[–—]/g, "-");
  return { normalizedText, changes: [...new Set(changes)] };
}
