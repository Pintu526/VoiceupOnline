#!/usr/bin/env node
/**
 * VoiceUp CampaignOS — Unattended Field Collection OCR Worker CLI (Free/Open-Source Tesseract.js)
 *
 * Runs completely independent of any browser session. Reclaims expired leases, enforces cryptographic
 * SHA-256 + byte-size verification on retrieved private evidence, runs EN/HI/OR Tesseract.js OCR +
 * consensus reconciliation, persists complete row batches, acknowledges durable job completion, and
 * shuts down cleanly on SIGINT/SIGTERM with automatic job release/retry recovery.
 *
 * Environment variables:
 *   FC_SUPABASE_URL           - Target Supabase project URL (https://<ref>.supabase.co)
 *   FC_SUPABASE_ANON_KEY      - Supabase anon key (used only as Edge gateway key alongside worker secret)
 *   FC_DURABLE_WORKER_SECRET  - Shared secret (>=16 chars) matching Edge Function secret FC_DURABLE_WORKER_SECRET
 *   FC_WORKSPACE_ID           - Authorized workspace identifier
 *   FC_CAMPAIGN_ID            - Authorized campaign identifier
 *   FC_TESSDATA_DIR           - (Optional) Local folder containing eng/hin/ori.traineddata.gz for offline use
 *   FC_WORKER_CONCURRENCY     - (Optional, 1..4, default 2)
 *   FC_WORKER_POLL_MS         - (Optional, default 5000 when running continuously)
 *
 * Flags:
 *   --once                    - Drain available queue batches once and exit with status + resource telemetry
 */
import { runUnattendedOcrWorkerBatch } from "../src/fieldCollection/unattendedOcrWorker.ts";

const once = process.argv.includes("--once");
const supabaseUrl = process.env.FC_SUPABASE_URL?.trim() ?? "";
const anonKey = process.env.FC_SUPABASE_ANON_KEY?.trim() ?? "";
const workerSecret = process.env.FC_DURABLE_WORKER_SECRET?.trim() ?? "";
const workspaceId = process.env.FC_WORKSPACE_ID?.trim() ?? "";
const campaignId = process.env.FC_CAMPAIGN_ID?.trim() ?? "";
const tessdataDir = process.env.FC_TESSDATA_DIR?.trim();
const concurrency = Math.max(1, Math.min(4, Number(process.env.FC_WORKER_CONCURRENCY ?? 2)));
const pollMs = Math.max(1000, Number(process.env.FC_WORKER_POLL_MS ?? 5000));

if (!supabaseUrl || !anonKey || workerSecret.length < 16 || !workspaceId || !campaignId) {
  console.error(
    "CONFIGURATION_REQUIRED: Provide FC_SUPABASE_URL, FC_SUPABASE_ANON_KEY, FC_DURABLE_WORKER_SECRET (>=16 chars), FC_WORKSPACE_ID, and FC_CAMPAIGN_ID."
  );
  process.exit(2);
}

const shutdownController = new AbortController();
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    console.log(`[FC-WORKER] Received ${sig}; draining active item and releasing unclaimed leases cleanly...`);
    shutdownController.abort();
  });
}

async function main() {
  do {
    const report = await runUnattendedOcrWorkerBatch({
      supabaseUrl,
      anonKey,
      workerSecret,
      workspaceId,
      campaignId,
      tessdataDir,
      concurrency,
      maxBatches: once ? 20 : 10,
      signal: shutdownController.signal
    });
    console.log(JSON.stringify({
      event: "worker_cycle_complete",
      timestamp: new Date().toISOString(),
      ...report
    }));

    if (once || shutdownController.signal.aborted) break;
    await new Promise((resolve) => {
      const t = setTimeout(resolve, pollMs);
      shutdownController.signal.addEventListener("abort", () => {
        clearTimeout(t);
        resolve();
      }, { once: true });
    });
  } while (!shutdownController.signal.aborted);
}

main().catch((err) => {
  console.error("[FC-WORKER] Fatal error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
