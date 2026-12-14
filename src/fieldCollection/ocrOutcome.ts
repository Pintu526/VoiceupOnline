import type { ReconciledSheetConsensus } from "../documentIntelligence/index.ts";
import type { RowPersistenceSummary } from "./types.ts";

export interface OcrPersistenceResult {
  status: "ocr_ready" | "needs_manual_transcription";
  outcome: "consensus_persisted" | "zero_rows_manual_required";
  extractedRows: number;
  expectedUniqueRowCount: number;
  insertedRows: number;
  updatedRows: number;
  preservedImmutableRows: number;
  conflictRows: number;
  failedRows: number;
  missingRowIndexes: number[];
  zeroRowsRoutedToManual: boolean;
  persistenceAttemptId?: string;
  error?: string;
}

/**
 * FC-R01 / P0-2 / P0-3: Complete durable OCR row reconciliation helper.
 * - Rejects duplicate `sheetRowIndex` entries so duplicate indexes cannot inflate counts.
 * - Distinguishes newly inserted, updated, previously persisted immutable rows, conflicts, and failures.
 * - Requires 100% reconciliation of every expected unique row before returning `ocr_ready`.
 * - Verifies explicit `zeroRowsRoutedToManual` acknowledgement on 0-row OCR fallback.
 */
export async function persistOcrConsensusWithZeroRowProtection(
  consensus: ReconciledSheetConsensus,
  saveRows: (rows: readonly Record<string, unknown>[]) => Promise<RowPersistenceSummary>
): Promise<OcrPersistenceResult> {
  if (consensus.rows.length === 0) {
    const zeroRes = await saveRows([]);
    if (
      !zeroRes
      || zeroRes.zeroRowsRoutedToManual !== true
      || (zeroRes.conflictCount ?? 0) > 0
      || (zeroRes.failedCount ?? 0) > 0
    ) {
      throw new Error("Zero-row OCR manual fallback failed server acknowledgement; refusing completion.");
    }
    return {
      status: "needs_manual_transcription",
      outcome: "zero_rows_manual_required",
      extractedRows: 0,
      expectedUniqueRowCount: 0,
      insertedRows: zeroRes.insertedCount ?? 0,
      updatedRows: zeroRes.updatedCount ?? 0,
      preservedImmutableRows: zeroRes.preservedImmutableCount ?? 0,
      conflictRows: zeroRes.conflictCount ?? 0,
      failedRows: zeroRes.failedCount ?? 0,
      missingRowIndexes: zeroRes.missingRowIndexes ?? [],
      zeroRowsRoutedToManual: true,
      persistenceAttemptId: zeroRes.persistenceAttemptId,
      error: "OCR extracted 0 rows; original evidence preserved for manual transcription or retry."
    };
  }

  const seenIndexes = new Set<number>();
  const duplicateIndexes: number[] = [];
  for (const row of consensus.rows) {
    const idx = Math.trunc(row.sheetRowIndex);
    if (!Number.isFinite(idx) || idx < 1) {
      throw new Error(`Invalid sheetRowIndex (${row.sheetRowIndex}) in OCR consensus payload.`);
    }
    if (seenIndexes.has(idx)) {
      duplicateIndexes.push(idx);
    }
    seenIndexes.add(idx);
  }
  if (duplicateIndexes.length > 0) {
    throw new Error(
      `Duplicate sheetRowIndex values (${duplicateIndexes.join(", ")}) detected; refusing inflated persistence.`
    );
  }

  const payloadRows = consensus.rows.map((row) => ({
    sheetRowIndex: row.sheetRowIndex,
    reportedSerialNumber: row.reportedSerialNumber,
    missingBeforeRow: row.missingBeforeRow,
    extractedFields: row.fields,
    candidateValues: row.candidateValues,
    fieldConfidences: row.fieldConfidence,
    conflictingFields: row.conflictingFields,
    missingFields: row.missingFields,
    evidenceBbox: row.evidenceBbox,
    consensusConfidence: row.consensusConfidence
  }));

  const expectedUniqueRowCount = seenIndexes.size;
  const res = await saveRows(payloadRows);
  if (!res) {
    throw new Error("Extracted row persistence returned empty response; refusing premature completion.");
  }
  if (res.zeroRowsRoutedToManual === true) {
    throw new Error("Server unexpectedly flagged non-empty row payload as zero-row manual fallback.");
  }

  const conflicts = res.conflictCount ?? 0;
  const failed = res.failedCount ?? 0;
  const missing = Array.isArray(res.missingRowIndexes) ? res.missingRowIndexes : [];
  if (conflicts > 0 || failed > 0 || missing.length > 0) {
    throw new Error(
      `Row persistence incomplete: conflicts=${conflicts}, failed=${failed}, missing=[${missing.join(", ")}].`
    );
  }

  const hasDetailedCounts =
    typeof res.insertedCount === "number"
    || typeof res.updatedCount === "number"
    || typeof res.preservedImmutableCount === "number";

  const inserted = res.insertedCount ?? (hasDetailedCounts ? 0 : res.savedCount);
  const updated = res.updatedCount ?? 0;
  const preservedImmutable = res.preservedImmutableCount ?? 0;

  // Ensure server-side savedCount only counts actual inserts/updates (never untouched immutable rows)
  if (hasDetailedCounts && res.savedCount !== inserted + updated) {
    throw new Error(
      `Inconsistent persistence receipt: savedCount (${res.savedCount}) != inserted (${inserted}) + updated (${updated}).`
    );
  }

  const totalReconciled = inserted + updated + preservedImmutable;
  if (totalReconciled !== expectedUniqueRowCount) {
    throw new Error(
      `Incomplete row persistence: expected ${expectedUniqueRowCount} unique rows, reconciled ${totalReconciled} (inserted=${inserted}, updated=${updated}, preservedImmutable=${preservedImmutable}).`
    );
  }

  if (typeof res.expectedUniqueRowCount === "number" && res.expectedUniqueRowCount !== expectedUniqueRowCount) {
    throw new Error(
      `Expected unique row count mismatch: client=${expectedUniqueRowCount}, server=${res.expectedUniqueRowCount}.`
    );
  }

  if (Array.isArray(res.reconciledRowIndexes)) {
    const serverSet = new Set(res.reconciledRowIndexes);
    const missingClientIndexes = Array.from(seenIndexes).filter((idx) => !serverSet.has(idx));
    if (missingClientIndexes.length > 0) {
      throw new Error(`Missing row index reconciliation for rows: ${missingClientIndexes.join(", ")}.`);
    }
  }

  if (res.completeReconciliation === false) {
    throw new Error("Server reported incomplete row reconciliation; refusing job completion.");
  }

  return {
    status: "ocr_ready",
    outcome: "consensus_persisted",
    extractedRows: totalReconciled,
    expectedUniqueRowCount,
    insertedRows: inserted,
    updatedRows: updated,
    preservedImmutableRows: preservedImmutable,
    conflictRows: conflicts,
    failedRows: failed,
    missingRowIndexes: missing,
    zeroRowsRoutedToManual: false,
    persistenceAttemptId: res.persistenceAttemptId
  };
}
