import { existsSync } from "node:fs";
import path from "node:path";
import {
  rasterizePdfToSheetImages,
  reconcileOcrRowCandidates,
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

      const allPasses: OcrPassResultInput[] = [];
      for (const buf of ocrBuffers) {
        const passes = await runNodeTesseractOcr(buf, {
          languages: ["eng", "hin", "ori"],
          tessdataDir: config.tessdataDir,
          recognizerOverride: config.ocrRecognizerOverride
        });
        allPasses.push(...passes);
      }

      return reconcileOcrRowCandidates(allPasses);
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
