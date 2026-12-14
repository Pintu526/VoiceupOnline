import type { ReconciledSheetConsensus } from "../documentIntelligence/index.ts";
import { persistOcrConsensusWithZeroRowProtection } from "./ocrOutcome.ts";
import {
  DurableQueueWorker,
  type QueueWorkerProgress,
  type QueueWorkerTransport
} from "./queueWorker.ts";
import type { ClaimedProcessingJob, RowPersistenceSummary } from "./types.ts";

export interface HeadlessRunnerBackpressurePolicy {
  maxActiveQueueDepth: number;
  pauseMs: number;
}

export interface HeadlessDurableWorkerDeps {
  workerId: string;
  transport: QueueWorkerTransport;
  extractConsensus: (job: ClaimedProcessingJob) => Promise<ReconciledSheetConsensus>;
  saveRows: (job: ClaimedProcessingJob, rows: readonly Record<string, unknown>[]) => Promise<RowPersistenceSummary>;
  getQueueDepth?: () => Promise<number>;
  backpressurePolicy?: HeadlessRunnerBackpressurePolicy;
  concurrency?: number;
  maxBatches?: number;
  heartbeatIntervalMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: QueueWorkerProgress) => void;
}

/**
 * FC-R06: Headless / server-compatible bounded durable scale queue runner.
 * Runs independently of an open browser session, enforces queue backpressure,
 * coordinates lease renewal + recovery, and requires full row persistence before completion.
 */
export async function runHeadlessDurableQueueWorker(
  deps: HeadlessDurableWorkerDeps
): Promise<QueueWorkerProgress> {
  const maxDepth = Math.max(1, deps.backpressurePolicy?.maxActiveQueueDepth ?? 50_000);
  const pauseMs = Math.max(50, deps.backpressurePolicy?.pauseMs ?? 500);
  const worker = new DurableQueueWorker(
    deps.transport,
    async (job) => {
      const consensus = await deps.extractConsensus(job);
      const persisted = await persistOcrConsensusWithZeroRowProtection(consensus, (rowsPayload) =>
        deps.saveRows(job, rowsPayload)
      );
      return {
        provider: consensus.providerIdsUsed.join(",") || "headless-worker",
        outcome: persisted.outcome,
        extractedRows: persisted.extractedRows,
        expectedRowCount: persisted.expectedUniqueRowCount,
        persistenceAttemptId: persisted.persistenceAttemptId,
        zeroRowsRoutedToManual: persisted.zeroRowsRoutedToManual,
        missingSerials: consensus.missingSerialNumbers
      };
    },
    {
      workerId: deps.workerId,
      concurrency: Math.max(1, Math.min(4, deps.concurrency ?? 2)),
      heartbeatIntervalMs: deps.heartbeatIntervalMs ?? 20_000
    }
  );

  return worker.drainAvailable({
    maxBatches: deps.maxBatches ?? 25,
    signal: deps.signal,
    onProgress: deps.onProgress,
    backpressurePauseMs: pauseMs,
    checkBackpressure: deps.getQueueDepth
      ? async () => {
          const depth = await deps.getQueueDepth!();
          return { pause: depth >= maxDepth, pauseMs };
        }
      : undefined
  });
}
