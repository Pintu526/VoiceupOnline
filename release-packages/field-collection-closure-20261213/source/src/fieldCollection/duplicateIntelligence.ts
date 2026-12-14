import {
  normalizeEmail,
  normalizeIndianPhone,
  normalizePersonNameForComparison
} from "../shared/deduplication/supporterIdentity.ts";
import type { ServerReviewRowItem } from "./types.ts";

export interface ExistingCampaignSupporterRecord {
  supporterId: string;
  name: string;
  phone?: string;
  email?: string;
  village?: string;
  district?: string;
  source: "paper" | "online";
}

export interface DuplicateSuggestion {
  rowId: string;
  matchedSupporterId: string;
  matchedName: string;
  matchedSource: "paper" | "online";
  matchKind: "exact_phone" | "exact_email" | "similar_name_location";
  severity: "blocking_exact_contact" | "advisory_similar_identity";
  score: number;
  reason: string;
  /** Governance invariant: uncertain identities are never auto-merged */
  autoMergeAllowed: false;
}

function tokenSimilarity(a: string, b: string): number {
  const left = new Set(a.split(/\s+/).filter((t) => t.length >= 2));
  const right = new Set(b.split(/\s+/).filter((t) => t.length >= 2));
  if (!left.size || !right.size) return 0;
  let overlap = 0;
  for (const token of left) {
    if (right.has(token)) overlap += 1;
  }
  return (2 * overlap) / (left.size + right.size);
}

/**
 * C5: Smart Duplicate Intelligence.
 * Evaluates review rows against both paper and online campaign supporters using
 * canonical contact normalization and location-scoped name similarity without ever auto-merging.
 */
export function detectDuplicateSuggestions(
  rows: readonly ServerReviewRowItem[],
  existingSupporters: readonly ExistingCampaignSupporterRecord[]
): Map<string, DuplicateSuggestion[]> {
  const byPhone = new Map<string, ExistingCampaignSupporterRecord[]>();
  const byEmail = new Map<string, ExistingCampaignSupporterRecord[]>();

  for (const supporter of existingSupporters) {
    if (supporter.phone) {
      const p = normalizeIndianPhone(supporter.phone);
      if (p.verified) {
        const list = byPhone.get(p.normalized) ?? [];
        list.push(supporter);
        byPhone.set(p.normalized, list);
      }
    }
    if (supporter.email) {
      const e = normalizeEmail(supporter.email);
      if (e.verified) {
        const list = byEmail.get(e.normalized) ?? [];
        list.push(supporter);
        byEmail.set(e.normalized, list);
      }
    }
  }

  const results = new Map<string, DuplicateSuggestion[]>();
  // Also track intra-batch canonical phone collisions
  const seenBatchPhones = new Map<string, ServerReviewRowItem>();

  for (const row of rows) {
    const suggestions: DuplicateSuggestion[] = [];
    const phone = normalizeIndianPhone(row.extractedFields.mobile ?? "");
    const rowName = normalizePersonNameForComparison(row.extractedFields.name ?? "");
    const rowVillage = (row.extractedFields.village ?? "").trim().toLowerCase();

    if (phone.verified) {
      const matched = byPhone.get(phone.normalized) ?? [];
      for (const m of matched) {
        suggestions.push({
          rowId: row.rowId,
          matchedSupporterId: m.supporterId,
          matchedName: m.name,
          matchedSource: m.source,
          matchKind: "exact_phone",
          severity: "blocking_exact_contact",
          score: 1,
          reason: `Canonical mobile +91-${phone.normalized} matches existing ${m.source} supporter "${m.name}" (${m.supporterId}).`,
          autoMergeAllowed: false
        });
      }

      const batchPeer = seenBatchPhones.get(phone.normalized);
      if (batchPeer && batchPeer.rowId !== row.rowId) {
        suggestions.push({
          rowId: row.rowId,
          matchedSupporterId: batchPeer.rowId,
          matchedName: batchPeer.extractedFields.name || `Row #${batchPeer.sheetRowIndex}`,
          matchedSource: "paper",
          matchKind: "exact_phone",
          severity: "blocking_exact_contact",
          score: 0.99,
          reason: `Mobile +91-${phone.normalized} also appears in queued row #${batchPeer.sheetRowIndex} (${batchPeer.sourceFilename}).`,
          autoMergeAllowed: false
        });
      } else {
        seenBatchPhones.set(phone.normalized, row);
      }
    }

    if (suggestions.length === 0 && rowName.comparison.length >= 4) {
      for (const supporter of existingSupporters) {
        const candName = normalizePersonNameForComparison(supporter.name);
        const sim = tokenSimilarity(rowName.comparison, candName.comparison);
        const sameVillage = rowVillage && (supporter.village ?? "").trim().toLowerCase() === rowVillage;
        if (sim >= 0.75 && (sameVillage || !rowVillage)) {
          suggestions.push({
            rowId: row.rowId,
            matchedSupporterId: supporter.supporterId,
            matchedName: supporter.name,
            matchedSource: supporter.source,
            matchKind: "similar_name_location",
            severity: "advisory_similar_identity",
            score: Number(sim.toFixed(2)),
            reason: `Advisory match (${Math.round(sim * 100)}% name similarity${sameVillage ? `, same village "${row.extractedFields.village}"` : ""}) with ${supporter.source} supporter "${supporter.name}". Verify manually before approving.`,
            autoMergeAllowed: false
          });
          break;
        }
      }
    }

    if (suggestions.length > 0) {
      results.set(row.rowId, suggestions);
    }
  }

  return results;
}
