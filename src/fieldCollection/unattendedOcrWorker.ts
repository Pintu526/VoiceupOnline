import { existsSync } from "node:fs";
import { normalizeIndicDigits } from "../documentIntelligence/consensus.ts";
import path from "node:path";
import {
  rasterizePdfToSheetImages,
  reconcileOcrRowCandidates,
  type ReconciledSheetConsensus,
  type OcrPassResultInput
} from "../documentIntelligence/index.ts";
import { verifyEvidenceBlobIntegrity } from "./evidenceIntegrity.ts";
import { runHeadlessDurableQueueWorker } from "./headlessQueueRunner.ts";
import type { QueueWorkerProgress, QueueWorkerTransport } from "./queueWorker.ts";
import type { ClaimedProcessingJob, RowPersistenceSummary } from "./types.ts";

// Tesseract returns confidence on a 0–100 scale. Retry only low-confidence
// recognition, after the first pass has initialized its page layout.
const deskewRetryBelow = 60;

export interface UnattendedEdgeWorkerConfig {
  supabaseUrl: string;
  anonKey: string;
  workerSecret: string;
  workspaceId: string;
  campaignId: string;
  workerId?: string;
  tessdataDir?: string;
  concurrency?: number;
  maxBatches?: number;
  heartbeatIntervalMs?: number;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  ocrRecognizerOverride?: (imageBytes: Buffer, languages: string[]) => Promise<{ text: string; confidence: number }>;
  /** Row/column segmentation with independent name, mobile and serial cell OCR (needs the optional `sharp` package; otherwise whole-page OCR is used). */
  cellOcr?: { enabled?: boolean; nameLanguage?: string; expectedRowCount?: number | null; headerBands?: number };
  onProgress?: (progress: QueueWorkerProgress) => void;
}

export interface UnattendedWorkerTelemetry {
  workerId: string;
  elapsedMs: number;
  rssMb: number;
  heapUsedMb: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  sheetsProcessed: number;
  sheetsPerMinute: number;
}

export interface UnattendedWorkerRunReport {
  progress: QueueWorkerProgress;
  telemetry: UnattendedWorkerTelemetry;
  backpressureObserved: boolean;
}

function isPdfBytes(bytes: Uint8Array, filename?: string): boolean {
  if (bytes.byteLength >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return true;
  }
  return Boolean(filename && /\.pdf$/i.test(filename));
}

function editDistanceAtMost2(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Pair the multilingual page text with the English numeric read line by line (same page, same order) and correct
 * a mobile only when the multilingual read is already within edit distance 2 of the numeric read. Returns null
 * (nothing repaired, nothing guessed) when the two reads do not contain the same number of mobile-bearing lines or
 * any pair disagrees by more than 2 characters - i.e. whenever pairing could attach a number to the wrong person.
 */
export function repairMobilesFromNumericPass(
  primaryRaw: string,
  numericText: string
): { text: string; repairedCount: number } | null {
  const numeric = numericText.split(/\r?\n/).map((l) => l.trim().match(/(\d{10})$/)?.[1]).filter((v): v is string => Boolean(v));
  const lines = String(primaryRaw ?? "").split(/\r?\n/);
  const runRe = /(\d[\d -]{3,}\d)\s*$/;
  const dataIdx = lines.map((l, i) => (runRe.test(normalizeIndicDigits(l)) ? i : -1)).filter((i) => i >= 0);
  if (!dataIdx.length || dataIdx.length !== numeric.length) return null;
  let repairedCount = 0;
  const out = [...lines];
  for (let k = 0; k < dataIdx.length; k += 1) {
    const normalized = normalizeIndicDigits(lines[dataIdx[k]]);
    const m = normalized.match(runRe)!;
    const digits = m[1].replace(/\D/g, "");
    if (digits === numeric[k]) continue;
    if (editDistanceAtMost2(digits, numeric[k]) > 2) return null;
    out[dataIdx[k]] = normalized.slice(0, m.index) + numeric[k];
    repairedCount += 1;
  }
  return { text: out.join("\n"), repairedCount };
}

/**
 * Measured on 20-row printed sheets: Odia names read by a single pass were wrong on ~23% of rows and NONE of those
 * rows were flagged, so they could be approved unreviewed. A name written in a non-Latin script that rests on one
 * OCR read is therefore always routed to human review (and so is any row missing name or mobile). Nothing is
 * rewritten; the extracted value, confidence and original evidence are preserved, only the review gate changes.
 */
export function flagSingleReadNonLatinNames<T extends { rows: Array<{ fields: { name?: string; mobile?: string }; sourcePasses: string[]; needsHumanReview: boolean; reviewReasons: string[] }>; needsReviewCount: number }>(consensus: T): T {
  let added = 0;
  for (const row of consensus.rows) {
    const reasons: string[] = [];
    const name = String(row.fields?.name ?? "");
    const independentReads = new Set((row.sourcePasses ?? []).map((p) => String(p).replace(/:numeric-repaired$/, ""))).size;
    if (/[\u0900-\u097F\u0B00-\u0B7F]/.test(name) && independentReads < 2) reasons.push("single_ocr_read_non_latin_name");
    if (!name.trim()) reasons.push("name_missing");
    if (!String(row.fields?.mobile ?? "").trim()) reasons.push("mobile_missing");
    if (!reasons.length) continue;
    if (!row.needsHumanReview) { row.needsHumanReview = true; added += 1; }
    for (const r of reasons) if (!row.reviewReasons.includes(r)) row.reviewReasons.push(r);
  }
  consensus.needsReviewCount += added;
  return consensus;
}

/**
 * Reduce an English-engine page read to "<serial> <mobile>" lines. Used for the supplemental numeric pass so that
 * Latin-script mis-reads of Hindi/Odia names can never reach the name field. Lines without a plausible
 * 10-digit Indian mobile are dropped; a disagreement with the multilingual pass becomes a consensus conflict
 * (manual review), never an automatic approval.
 */
export function extractNumericOnlyText(raw: string): string {
  const out: string[] = [];
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    const m = line.match(/(?:\+?91[\s-]?)?([6-9]\d[\d\s-]{8,12})/);
    if (!m) continue;
    const mobile = m[1].replace(/\D/g, "");
    if (mobile.length !== 10) continue;
    const before = line.slice(0, m.index ?? 0);
    const serial = before.match(/^\s*(\d{1,3})(?=[\s).:|-])/);
    out.push(`${serial ? `${serial[1]} ` : ""}${mobile}`);
  }
  return out.join("\n");
}

/**
 * Execute free/open-source Tesseract.js OCR in Node (non-browser) with EN/HI/OR support,
 * optional air-gapped local tessdata directory, and English fallback.
 * Never invokes paid OCR providers and never synthesizes extracted text.
 */
export async function runNodeTesseractOcr(
  imageBuffer: Buffer,
  options: {
    languages?: string[];
    tessdataDir?: string;
    workerTimeoutMs?: number;
    /** default true: extra English pass so numeric fields (mobile) are read reliably next to Hindi/Odia text */
    supplementalDigitPass?: boolean;
    recognizerOverride?: (imageBytes: Buffer, languages: string[]) => Promise<{ text: string; confidence: number }>;
  } = {}
): Promise<OcrPassResultInput[]> {
  const passes: OcrPassResultInput[] = [];
  const primaryLangs = options.languages?.length ? options.languages : ["eng", "hin", "ori"];
  const timeoutMs = Math.max(2000, options.workerTimeoutMs ?? 30_000);

  if (options.recognizerOverride) {
    const primary = await options.recognizerOverride(imageBuffer, primaryLangs);
    if (primary.text.trim()) {
      passes.push({
        providerId: "tesseract-node-multilingual",
        variantId: "original",
        rawText: primary.text,
        engineConfidence: Math.max(0, Math.min(1, primary.confidence > 1 ? primary.confidence / 100 : primary.confidence))
      });
    }
    return passes;
  }

  let localLangPath: string | undefined;
  if (options.tessdataDir) {
    if (!existsSync(options.tessdataDir)) {
      throw new Error(`Configured FC_TESSDATA_DIR does not exist: ${options.tessdataDir}`);
    }
    const missingPacks = primaryLangs.filter(
      (lang) =>
        !existsSync(path.join(options.tessdataDir!, `${lang}.traineddata.gz`))
        && !existsSync(path.join(options.tessdataDir!, `${lang}.traineddata`))
    );
    if (missingPacks.length === primaryLangs.length) {
      throw new Error(`No .traineddata(.gz) packs found in FC_TESSDATA_DIR (${options.tessdataDir}) for ${primaryLangs.join(", ")}.`);
    }
    localLangPath = options.tessdataDir;
  }

  const { createWorker } = await import("tesseract.js");

  const runLanguagePass = async (langs: string[], providerId: string): Promise<OcrPassResultInput | null> => {
    const langExpr = langs.join("+");
    let workerError: unknown = null;
    const workerOptions: Record<string, unknown> = {
      ...(localLangPath ? { langPath: localLangPath, gzip: true, cacheMethod: "none" } : {}),
      errorHandler: (err: unknown) => {
        workerError = err;
      }
    };
    const workPromise = (async () => {
      const worker = await createWorker(langExpr, 1, workerOptions);
      try {
        let result = await worker.recognize(imageBuffer);
        if (workerError) {
          throw workerError instanceof Error ? workerError : new Error(String(workerError));
        }
        if (!result.data.text.trim() || result.data.confidence < deskewRetryBelow) {
          const deskewed = await worker.recognize(imageBuffer, { rotateAuto: true }).catch(() => null);
          if (!workerError && deskewed?.data.rotateRadians && deskewed.data.text.trim()
            && deskewed.data.confidence > result.data.confidence) {
            result = deskewed;
          }
        }
        const rawText = String(result?.data?.text ?? "").trim();
        const rawConf = typeof result?.data?.confidence === "number" ? result.data.confidence / 100 : 0.6;
        return rawText
          ? {
              providerId,
              variantId: result.data.rotateRadians ? "deskewed" : "original",
              rawText,
              engineConfidence: Math.max(0, Math.min(1, rawConf))
            }
          : null;
      } finally {
        await worker.terminate().catch(() => undefined);
      }
    })();

    const timeoutPromise = new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error(`Tesseract OCR worker timed out after ${timeoutMs}ms`)), timeoutMs);
      t.unref?.();
    });
    return Promise.race([workPromise, timeoutPromise]);
  };

  let primaryError: Error | null = null;
  try {
    const primaryPass = await runLanguagePass(primaryLangs, "tesseract-node-multilingual");
    if (primaryPass) passes.push(primaryPass);
  } catch (err) {
    primaryError = err instanceof Error ? err : new Error(String(err));
  }

  // Measured on real Tesseract output (printed Hindi sheets): the multilingual pass read only 30% of mobile
  // numbers exactly, while an English-only pass read 100%. Numeric fields are therefore taken from an extra
  // English pass whenever a non-Latin pack is in the primary pass; consensus merges the two field by field.
  const needsDigitPass = primaryLangs.some((l) => l !== "eng") && passes.length > 0;
  if (needsDigitPass && options.supplementalDigitPass !== false) {
    try {
      const digitPass = await runLanguagePass(["eng"], "tesseract-node-eng-digits");
      const numericOnly = digitPass ? extractNumericOnlyText(digitPass.rawText) : "";
      const repaired = numericOnly ? repairMobilesFromNumericPass(passes[0].rawText, numericOnly) : null;
      // The multilingual page text is the only text pass: the numeric pass may only correct a mobile that the
      // multilingual pass already read approximately (edit distance <= 2). It can never add a name, a row or a
      // mobile for a line that had no digits. Repaired reads get a reduced confidence and a distinct variant id.
      if (repaired && repaired.repairedCount > 0) {
        passes[0] = {
          ...passes[0],
          variantId: "numeric-repaired",
          rawText: repaired.text,
          engineConfidence: Math.min(passes[0].engineConfidence, 0.75)
        };
      }
    } catch { /* the multilingual pass already succeeded; the supplement is best-effort */ }
  }

  if (passes.length === 0) {
    try {
      const fallbackPass = await runLanguagePass(["eng"], "tesseract-node-eng-fallback");
      if (fallbackPass) passes.push(fallbackPass);
    } catch (fallbackErr) {
      const reason = primaryError?.message ?? (fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr));
      throw new Error(`Unattended Tesseract OCR execution unavailable (${reason}). Ensure local tessdata packs exist or verify network access.`);
    }
  }

  return passes;
}

/**
 * Create fail-closed Edge Function HTTP transport for unattended workers using `x-fc-worker-secret`.
 */
export function createEdgeWorkerTransport(config: {
  supabaseUrl: string;
  anonKey: string;
  workerSecret: string;
  workspaceId: string;
  campaignId: string;
  workerId: string;
  fetcher?: typeof fetch;
}): QueueWorkerTransport & {
  saveJobRows: (jobId: string, rows: readonly Record<string, unknown>[]) => Promise<RowPersistenceSummary>;
  getBackpressureStatus: () => Promise<{
    queued: number;
    activeLeased: number;
    processingThrottled: boolean;
    admissionBackpressureActive: boolean;
    recommendedWorkerLimit: number;
  }>;
} {
  if (!config.workerSecret || config.workerSecret.trim().length < 16) {
    throw new Error("FC_DURABLE_WORKER_SECRET (>= 16 chars) is required for unattended worker authentication.");
  }
  const fetcher = config.fetcher ?? fetch;
  const endpoint = `${config.supabaseUrl.replace(/\/$/, "")}/functions/v1/voiceup-field-collection`;

  async function callEdge<T>(payload: Record<string, unknown>): Promise<T> {
    const res = await fetcher(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: config.anonKey,
        Authorization: `Bearer ${config.anonKey}`,
        "x-fc-worker-secret": config.workerSecret.trim()
      },
      body: JSON.stringify({
        workspaceId: config.workspaceId,
        campaignId: config.campaignId,
        ...payload
      })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = typeof body?.error === "string"
        ? body.error
        : typeof body?.code === "string"
          ? body.code
          : `Worker Edge call failed (${res.status})`;
      throw new Error(msg);
    }
    return body as T;
  }

  return {
    async claimJobs(limit: number): Promise<ClaimedProcessingJob[]> {
      const res = await callEdge<{ jobs?: ClaimedProcessingJob[] }>({
        action: "claim_processing_jobs",
        workerId: config.workerId,
        jobKind: "ocr_extract",
        limit
      });
      return Array.isArray(res.jobs) ? res.jobs : [];
    },
    async heartbeatJob(jobId: string): Promise<boolean> {
      const res = await callEdge<{ extended?: boolean }>({
        action: "heartbeat_processing_job",
        workerId: config.workerId,
        jobId
      });
      return res.extended === true;
    },
    async saveJobRows(jobId: string, rows: readonly Record<string, unknown>[]): Promise<RowPersistenceSummary> {
      return callEdge<RowPersistenceSummary>({
        action: "worker_persist_sheet_rows",
        workerId: config.workerId,
        jobId,
        rows
      });
    },
    async completeJob(jobId: string, result: Record<string, unknown>): Promise<boolean> {
      const res = await callEdge<{ completed?: boolean }>({
        action: "complete_processing_job",
        workerId: config.workerId,
        jobId,
        result
      });
      return res.completed === true;
    },
    async failJob(jobId: string, error: string, retryDelaySeconds: number): Promise<string> {
      const res = await callEdge<{ status?: string }>({
        action: "fail_processing_job",
        workerId: config.workerId,
        jobId,
        error,
        retryDelaySeconds
      });
      return res.status ?? "retry_scheduled";
    },
    async getBackpressureStatus() {
      const res = await callEdge<{
        backpressure: {
          queued: number;
          activeLeased: number;
          processingThrottled?: boolean;
          backpressureActive: boolean;
          admissionBackpressureActive?: boolean;
          recommendedWorkerLimit: number;
        };
      }>({
        action: "get_queue_backpressure_status"
      });
      const bp = res.backpressure;
      return {
        queued: bp?.queued ?? 0,
        activeLeased: bp?.activeLeased ?? 0,
        processingThrottled: Boolean(bp?.processingThrottled ?? bp?.backpressureActive),
        admissionBackpressureActive: Boolean(bp?.admissionBackpressureActive),
        recommendedWorkerLimit: bp?.recommendedWorkerLimit ?? 5
      };
    }
  };
}

/**
 * Execute one complete unattended OCR drain cycle outside the browser.
 * Retrieves private evidence bytes, verifies cryptographic SHA-256 + byte size,
 * runs free local Tesseract.js OCR (EN/HI/OR), persists complete row reconciliation,
 * completes durable leased jobs, and captures actual CPU/RAM resource telemetry.
 */
export async function runUnattendedOcrWorkerBatch(
  config: UnattendedEdgeWorkerConfig
): Promise<UnattendedWorkerRunReport> {
  const workerId = config.workerId ?? `fc-unattended-${process.pid}`;
  const fetcher = config.fetcher ?? fetch;
  const transport = createEdgeWorkerTransport({
    supabaseUrl: config.supabaseUrl,
    anonKey: config.anonKey,
    workerSecret: config.workerSecret,
    workspaceId: config.workspaceId,
    campaignId: config.campaignId,
    workerId,
    fetcher
  });

  let backpressureObserved = false;
  const startWall = performance.now();
  const startCpu = process.cpuUsage();

  const progress = await runHeadlessDurableQueueWorker({
    workerId,
    transport,
    concurrency: Math.max(1, Math.min(4, config.concurrency ?? 2)),
    maxBatches: config.maxBatches ?? 10,
    heartbeatIntervalMs: config.heartbeatIntervalMs ?? 20_000,
    signal: config.signal,
    onProgress: config.onProgress,
    getQueueDepth: async () => {
      const status = await transport.getBackpressureStatus();
      if (status.processingThrottled || status.recommendedWorkerLimit <= 0) {
        backpressureObserved = true;
        return 100_000; // Signal concurrent lease throttling only (never deadlocks on queued depth)
      }
      return status.activeLeased;
    },
    backpressurePolicy: { maxActiveQueueDepth: 50, pauseMs: 400 },
    extractConsensus: async (job) => {
      if (!job.sheet?.signedEvidenceUrl || !job.sheet_id) {
        throw new Error(`Missing signed private evidence URL for job ${job.job_id}.`);
      }

      const evRes = await fetcher(job.sheet.signedEvidenceUrl);
      if (!evRes.ok) {
        throw new Error(`Failed retrieving private evidence (${evRes.status}) for sheet ${job.sheet_id}.`);
      }
      const evidenceBlob = await evRes.blob();
      await verifyEvidenceBlobIntegrity(evidenceBlob, {
        expectedSha256: job.sheet.file_sha256,
        expectedByteSize: job.sheet.byte_size,
        sourceLabel: job.sheet.source_filename
      });

      const rawBytes = Buffer.from(await evidenceBlob.arrayBuffer());
      const ocrBuffers: Buffer[] = [];
      if (isPdfBytes(rawBytes, job.sheet.source_filename)) {
        const pdfFile = new File([rawBytes], job.sheet.source_filename || "sheet.pdf", { type: "application/pdf" });
        const pages = await rasterizePdfToSheetImages(pdfFile);
        for (const p of pages) {
          ocrBuffers.push(Buffer.from(await p.blob.arrayBuffer()));
        }
      } else {
        ocrBuffers.push(rawBytes);
      }

      const pageResults: ReconciledSheetConsensus[] = [];
      for (const buf of ocrBuffers) {
        if (config.cellOcr?.enabled !== false && !config.ocrRecognizerOverride) {
          // Dynamic import keeps sharp/tesseract out of any browser bundle; null = sharp unavailable or sheet not segmentable.
          const { ocrSheetByCells } = await import("./cellOcrPipeline.ts");
          const cells = await ocrSheetByCells(buf, {
            tessdataDir: config.tessdataDir,
            nameLanguage: config.cellOcr?.nameLanguage ?? "hin+ori+eng",
            expectedRowCount: config.cellOcr?.expectedRowCount ?? (job.sheet as { last_expected_row_count?: number | null } | undefined)?.last_expected_row_count ?? null,
            headerBands: config.cellOcr?.headerBands
          }).catch(() => null);
          if (cells && cells.rows.length > 0) { pageResults.push(cells); continue; }
        }
        const passes = await runNodeTesseractOcr(buf, {
          languages: ["eng", "hin", "ori"],
          tessdataDir: config.tessdataDir,
          recognizerOverride: config.ocrRecognizerOverride
        });
        pageResults.push(reconcileOcrRowCandidates(passes));
      }
      const merged: ReconciledSheetConsensus = pageResults.length === 1 ? pageResults[0] : {
        rows: pageResults.flatMap((r) => r.rows).map((r, i) => ({ ...r, sheetRowIndex: i })),
        missingSerialNumbers: pageResults.flatMap((r) => r.missingSerialNumbers),
        conflictCount: pageResults.reduce((a, r) => a + r.conflictCount, 0),
        needsReviewCount: pageResults.reduce((a, r) => a + r.needsReviewCount, 0),
        averageConfidence: pageResults.length ? pageResults.reduce((a, r) => a + r.averageConfidence, 0) / pageResults.length : 0,
        providerIdsUsed: [...new Set(pageResults.flatMap((r) => r.providerIdsUsed))]
      };
      return flagSingleReadNonLatinNames(merged);
    },
    saveRows: (job, rows) => transport.saveJobRows(job.job_id, rows)
  });

  const elapsedMs = Math.max(1, performance.now() - startWall);
  const cpuDelta = process.cpuUsage(startCpu);
  const mem = process.memoryUsage();
  const sheetsProcessed = progress.succeededCount;

  return {
    progress,
    backpressureObserved,
    telemetry: {
      workerId,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      rssMb: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      cpuUserMs: Number((cpuDelta.user / 1000).toFixed(2)),
      cpuSystemMs: Number((cpuDelta.system / 1000).toFixed(2)),
      sheetsProcessed,
      sheetsPerMinute: Number(((sheetsProcessed / elapsedMs) * 60_000).toFixed(2))
    }
  };
}
