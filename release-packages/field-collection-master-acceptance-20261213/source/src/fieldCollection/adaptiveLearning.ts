import type { DocumentFields } from "../documentIntelligence/index.ts";
import type { AdaptiveCorrectionRule } from "./types.ts";

export interface CorrectionRuleCandidate {
  fieldName: "village" | "district" | "state";
  sourcePattern: string;
  replacementValue: string;
  mechanism: "deterministic_correction_rules";
  piiExcluded: true;
  externalModelTraining: false;
}

/**
 * C6: Adaptive Document Learning.
 * Derives reusable, non-PII deterministic correction rules ONLY from location/header
 * reviewer corrections (never supporter names or phone numbers, and never exports PII).
 */
export function extractSafeCorrectionRuleCandidates(
  originalFields: DocumentFields,
  correctedFields: DocumentFields
): CorrectionRuleCandidate[] {
  const candidates: CorrectionRuleCandidate[] = [];
  const allowedFields = ["village", "district", "state"] as const;

  for (const fieldName of allowedFields) {
    const before = (originalFields[fieldName] ?? "").trim();
    const after = (correctedFields[fieldName] ?? "").trim();
    if (!before || !after) continue;
    if (before.toLowerCase() === after.toLowerCase()) continue;
    if (before.length < 3 || after.length < 2 || /\d{5,}/.test(before) || /\d{5,}/.test(after)) {
      continue;
    }
    candidates.push({
      fieldName,
      sourcePattern: before,
      replacementValue: after,
      mechanism: "deterministic_correction_rules",
      piiExcluded: true,
      externalModelTraining: false
    });
  }

  return candidates;
}

export function applyAdaptiveCorrectionRulesToFields(
  fields: DocumentFields,
  rules: readonly AdaptiveCorrectionRule[]
): { updated: DocumentFields; appliedRuleIds: string[] } {
  const updated: DocumentFields = { ...fields };
  const appliedRuleIds: string[] = [];

  for (const rule of rules) {
    if (rule.field_name === "header_label") continue;
    const current = (updated[rule.field_name] ?? "").trim();
    if (current && current.toLowerCase() === rule.source_pattern.trim().toLowerCase()) {
      updated[rule.field_name] = rule.replacement_value.trim();
      appliedRuleIds.push(rule.rule_id);
    }
  }

  return { updated, appliedRuleIds };
}
