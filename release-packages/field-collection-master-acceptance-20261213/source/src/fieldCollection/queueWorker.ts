import type { ClaimedProcessingJob } from "./types.ts";

export interface QueueWorkerTransport {
  claimJobs(limit: number): Promise<ClaimedProcessingJob[]>;
  heartbeatJob(jobId: string): Promise<boolean>;
  completeJob(jobId: string, result: Record<string, unknown>): Promise<boolean>;
  failJob(jobId: string, error: string, retryDelaySeconds: number): Promise<string>;
}

export interface QueueWorkerProgress {
  workerId: string;
  running: boolean;
  paused: boolean;
  interrupted: boolean;
  claimedCount: number;
  succeededCount: number;
  retriedCount: number;
  deadLetterCount: number;
  activeCount: number;
  lastError?: string;
}

export interface QueueWorkerOptions {
  workerId: string;
  concurrency?: number;
  heartbeatIntervalMs?: number;
  baseRetryDelaySeconds?: number;
  maxBatches?: number;
  backpressurePauseMs?: number;
  checkBackpressure?: () => Promise<{ pause: boolean; pauseMs?: number }>;
  signal?: AbortSignal;
  onProgress?: (progress: QueueWorkerProgress) => void;
}

/**
 * Reusable Business OS bounded-concurrency durable queue worker.
 * Executes job claiming, lease heartbeats, bounded parallel execution,
 * exponential backoff retries, and failure recovery without silent drops.
 */
export class DurableQueueWorker {
  private readonly transport: QueueWorkerTransport;
  private readonly processor: (job: ClaimedProcessingJob) => Promise<Record<string, unknown>>;
  private readonly workerId: string;
  private readonly concurrency: number;
  private readonly heartbeatIntervalMs: number;
  private readonly baseRetryDelaySeconds: number;
  private paused = false;
  private running = false;
  private interrupted = false;
  private claimedCount = 0;
  private succeededCount = 0;
  private retriedCount = 0;
  private deadLetterCount = 0;
  private activeCount = 0;
  private lastError?: string;

  constructor(
    transport: QueueWorkerTransport,
    processor: (job: ClaimedProcessingJob) => Promise<Record<string, unknown>>,
    options: QueueWorkerOptions
  ) {
    this.transport = transport;
    this.processor = processor;
    this.workerId = options.workerId;
    this.concurrency = Math.max(1, Math.min(8, Math.trunc(options.concurrency ?? 2)));
    this.heartbeatIntervalMs = Math.max(1000, options.heartbeatIntervalMs ?? 25_000);
    this.baseRetryDelaySeconds = Math.max(5, options.baseRetryDelaySeconds ?? 15);
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  getProgress(): QueueWorkerProgress {
    return {
      workerId: this.workerId,
      running: this.running,
      paused: this.paused,
      interrupted: this.interrupted,
      claimedCount: this.claimedCount,
      succeededCount: this.succeededCount,
      retriedCount: this.retriedCount,
      deadLetterCount: this.deadLetterCount,
      activeCount: this.activeCount,
      lastError: this.lastError
    };
  }

  private emit(onProgress?: (progress: QueueWorkerProgress) => void): void {
    onProgress?.(this.getProgress());
  }

  async drainAvailable(
    options: Pick<QueueWorkerOptions, "maxBatches" | "signal" | "onProgress" | "checkBackpressure" | "backpressurePauseMs"> = {}
  ): Promise<QueueWorkerProgress> {
    if (this.running) return this.getProgress();
    this.running = true;
    this.interrupted = false;
    this.emit(options.onProgress);

    const maxBatches = Math.max(1, options.maxBatches ?? 25);
    let batchCount = 0;

    try {
      while (!options.signal?.aborted && !this.paused && batchCount < maxBatches) {
        batchCount += 1;

        if (options.checkBackpressure) {
          const bp = await options.checkBackpressure();
          if (bp.pause) {
            const waitMs = Math.max(50, Math.min(30_000, bp.pauseMs ?? options.backpressurePauseMs ?? 500));
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
        }

        const jobs = await this.transport.claimJobs(this.concurrency);
        if (!jobs.length) break;

        this.claimedCount += jobs.length;
        this.emit(options.onProgress);

        // Execute claimed jobs with bounded worker pool concurrency
        const queue = [...jobs];
        const workers = Array.from({ length: Math.min(this.concurrency, queue.length) }, async () => {
          while (queue.length > 0 && !options.signal?.aborted && !this.paused) {
            const job = queue.shift();
            if (!job) break;
            await this.executeSingleJob(job, options.onProgress);
          }
        });
        await Promise.all(workers);

        // Re-schedule any claimed-but-unstarted jobs on interruption/pause so zero leases stall
        if ((options.signal?.aborted || this.paused) && queue.length > 0) {
          this.interrupted = true;
          for (const unstarted of queue) {
            await this.transport.failJob(unstarted.job_id, "worker_interrupted_requeue", 5).catch(() => undefined);
            this.retriedCount += 1;
          }
        } else if (options.signal?.aborted || this.paused) {
          this.interrupted = true;
        }
      }
    } finally {
      this.running = false;
      this.emit(options.onProgress);
    }

    return this.getProgress();
  }

  private async executeSingleJob(
    job: ClaimedProcessingJob,
    onProgress?: (progress: QueueWorkerProgress) => void
  ): Promise<void> {
    this.activeCount += 1;
    this.emit(onProgress);

    const heartbeatTimer = setInterval(() => {
      void this.transport.heartbeatJob(job.job_id).then((extended) => {
        if (!extended) {
          this.lastError = `Lease heartbeat failed or expired for job ${job.job_id}`;
        }
      }).catch(() => undefined);
    }, this.heartbeatIntervalMs);

    try {
      const result = await this.processor(job);
      const completed = await this.transport.completeJob(job.job_id, {
        ...result,
        leaseAttempt: job.attempts
      });
      if (!completed) {
        throw new Error(`Job completion rejected (lease expired or persistence incomplete) for job ${job.job_id}.`);
      }
      this.succeededCount += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Processing job failed";
      this.lastError = message;
      const backoffSeconds = Math.min(1800, this.baseRetryDelaySeconds * Math.pow(2, Math.max(0, job.attempts - 1)));
      const nextState = await this.transport.failJob(job.job_id, message, backoffSeconds);
      if (nextState === "dead_letter") {
        this.deadLetterCount += 1;
      } else {
        this.retriedCount += 1;
      }
    } finally {
      clearInterval(heartbeatTimer);
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.emit(onProgress);
    }
  }
}
