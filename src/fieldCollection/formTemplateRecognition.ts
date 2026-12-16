// Deterministic blank-form recognition. No model training, no external calls, no personal data: only the printed header
// words of the blank form are stored (as the template's header_signature) and compared with the header region of new sheets.
import type { SheetLayoutTemplate } from "./types.ts";

export type TemplateMatchStatus = "recognized" | "ambiguous" | "unknown" | "no_signatures";

export interface TemplateMatch {
  status: TemplateMatchStatus;
  template: SheetLayoutTemplate | null;
  score: number;
  runnerUpScore: number;
}

const HEADER_LINES = 14;
const MIN_SIGNATURE_TOKENS = 3;
export const RECOGNITION_THRESHOLD = 0.6;
export const RECOGNITION_MARGIN = 0.1;
const MAX_SIGNATURE_TOKENS = 60;

/** Letters and digits in any script (Latin, Devanagari, Odia). Digits-only and single-character tokens are noise. */
export function headerTokens(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (raw.length < 2 || /^\p{N}+$/u.test(raw)) continue;
    out.push(raw);
  }
  return out;
}

/** A signer row: a 10-digit mobile anywhere, or a serial number followed by words. Header lines never look like this. */
function looksLikeDataRow(line: string): boolean {
  return /(?<!\d)[6-9]\d{9}(?!\d)/.test(line.replace(/[\s-]/g, "")) || /^\d{1,4}[\s.)\-:]+\p{L}{2,}/u.test(line);
}

/**
 * The header region is the first lines of the sheet, cut at the first signer row. Row data below it must never influence
 * recognition and must never end up in a stored signature (a filled sheet may be scanned by mistake).
 */
export function headerRegion(rawText: string): string {
  const lines: string[] = [];
  for (const line of rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (looksLikeDataRow(line) || lines.length >= HEADER_LINES) break;
    lines.push(line);
  }
  return lines.join("\n");
}

/** Signature saved with a template: unique header tokens in reading order, capped. */
export function learnHeaderSignature(headerText: string): string[] {
  const seen = new Set<string>();
  const sig: string[] = [];
  for (const t of headerTokens(headerRegion(headerText))) {
    if (seen.has(t)) continue;
    seen.add(t);
    sig.push(t);
    if (sig.length >= MAX_SIGNATURE_TOKENS) break;
  }
  return sig;
}

function coverage(signature: readonly string[], sheetTokens: ReadonlySet<string>): number {
  if (signature.length === 0) return 0;
  let hit = 0;
  for (const t of signature) if (sheetTokens.has(t)) hit += 1;
  return hit / signature.length;
}

/**
 * Chooses the layout template for a sheet from the printed header text of one or more OCR passes.
 * Only the highest active version of each template name competes. A template is recognised when most of its signature is
 * found in the sheet header AND it clearly beats every other template; otherwise the caller must NOT guess.
 */
export function recognizeTemplate(passTexts: readonly string[], templates: readonly SheetLayoutTemplate[]): TemplateMatch {
  const signed = templates.filter((t) => (t.header_signature?.length ?? 0) >= MIN_SIGNATURE_TOKENS && t.active !== false);
  if (signed.length === 0) return { status: "no_signatures", template: null, score: 0, runnerUpScore: 0 };

  const latest = new Map<string, SheetLayoutTemplate>();
  for (const t of signed) {
    const cur = latest.get(t.template_name);
    if (!cur || t.version > cur.version) latest.set(t.template_name, t);
  }

  const tokens = new Set(passTexts.flatMap((p) => headerTokens(headerRegion(p))));
  const scored = [...latest.values()]
    .map((template) => ({ template, score: coverage(template.header_signature ?? [], tokens) }))
    .sort((a, b) => b.score - a.score || b.template.version - a.template.version);

  const best = scored[0];
  const second = scored[1];
  const runnerUpScore = second?.score ?? 0;
  if (!best || best.score < RECOGNITION_THRESHOLD) return { status: "unknown", template: null, score: best?.score ?? 0, runnerUpScore };
  if (best.score - runnerUpScore < RECOGNITION_MARGIN) return { status: "ambiguous", template: null, score: best.score, runnerUpScore };
  return { status: "recognized", template: best.template, score: best.score, runnerUpScore };
}

export type SignatureProblem = "too_few_tokens" | "contains_personal_data" | "collides_with_other_template";
export interface SignatureAssessment {
  signature: string[];
  problems: SignatureProblem[];
  /** Another template (different name) this header would be confused with. */
  collidesWith: { templateName: string; score: number } | null;
  /** True only when the signature may be saved without an override. */
  ok: boolean;
}

/**
 * Checks what the user is about to teach before it is saved: enough printed words, no signer data (a filled sheet or a
 * phone number must never become a template), and no near-duplicate of a different existing template. A new version of
 * the SAME template name is not a collision.
 */
export function assessHeaderSignature(
  headerText: string,
  templateName: string,
  templates: readonly SheetLayoutTemplate[]
): SignatureAssessment {
  const signature = learnHeaderSignature(headerText);
  const problems: SignatureProblem[] = [];
  if (signature.length < MIN_SIGNATURE_TOKENS) problems.push("too_few_tokens");
  // Phone-like numbers or e-mail addresses in the pasted/scanned text mean signer data is present in the sample.
  if (/(?:\+?91[\s-]?)?[6-9]\d{9}\b/.test(headerText.replace(/[\s-]/g, "")) || /\b[\w.+-]+@[\w-]+\.[\w.]+\b/.test(headerText)) {
    problems.push("contains_personal_data");
  }
  let collidesWith: SignatureAssessment["collidesWith"] = null;
  if (signature.length >= MIN_SIGNATURE_TOKENS) {
    const others = templates.filter((t) => t.template_name.trim().toLowerCase() !== templateName.trim().toLowerCase());
    const probe = recognizeTemplate([signature.join(" ")], others);
    if (probe.status === "recognized" || probe.status === "ambiguous") {
      const best = others
        .filter((t) => (t.header_signature?.length ?? 0) >= MIN_SIGNATURE_TOKENS && t.active !== false)
        .map((t) => ({ t, score: coverage(t.header_signature ?? [], new Set(signature)) }))
        .sort((a, b) => b.score - a.score)[0];
      if (best && best.score >= 0.8) {
        collidesWith = { templateName: best.t.template_name, score: Number(best.score.toFixed(2)) };
        problems.push("collides_with_other_template");
      }
    }
  }
  return { signature, problems, collidesWith, ok: problems.length === 0 };
}
