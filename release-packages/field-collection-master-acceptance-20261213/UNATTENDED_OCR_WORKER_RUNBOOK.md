# Unattended Non-Browser Field Collection OCR Worker Runbook

Architecture: Free/open-source `tesseract.js` v7 running natively in Node (`scripts/fc-unattended-ocr-worker.mjs` + `src/fieldCollection/unattendedOcrWorker.ts`) talking over authenticated HTTPS to Supabase Edge Function `voiceup-field-collection`.

> **Important Operational Reality**: This worker process is self-hosted/external compute (e.g., VM, container, systemd service, or local operator machine). It runs with the application browser completely closed, **but continuous availability requires hosting the worker process on an always-on compute host/service — a laptop or manually started terminal only processes while powered on and running.** For serverless Edge-only fallback ticks, Supabase `pg_cron` may invoke `run_durable_worker_tick` with `x-fc-worker-secret` for lease reaping and pre-extracted/manual fallback recovery, while binary OCR image decoding runs in this Node worker.

## Required Environment Variables
```bash
export FC_SUPABASE_URL="https://<your-project-ref>.supabase.co"
export FC_SUPABASE_ANON_KEY="<your-supabase-anon-key>"
export FC_DURABLE_WORKER_SECRET="<at-least-16-char-secret-matching-edge-env>"
export FC_WORKSPACE_ID="<workspace-id>"
export FC_CAMPAIGN_ID="<campaign-id>"
# Recommended for offline / zero-CDN operation & EN/HI/OR support:
export FC_TESSDATA_DIR="/opt/voiceup/tessdata" # contains eng.traineddata.gz, hin.traineddata.gz, ori.traineddata.gz
export FC_WORKER_CONCURRENCY="2" # bounded 1..4
export FC_WORKER_POLL_MS="5000"
```

## Execution Commands
- **Single-batch drain & telemetry exit**:
  `node --experimental-strip-types scripts/fc-unattended-ocr-worker.mjs --once`
- **Continuous supervised daemon** (systemd / Docker / pm2):
  `node --experimental-strip-types scripts/fc-unattended-ocr-worker.mjs`
- **Graceful Stop**: Send `SIGINT` or `SIGTERM`. Active in-flight item finishes cleanly and any unclaimed leased jobs are returned via `fail_processing_job` for instant pickup without lease stalls.

## Measured Local Worker Execution & Resource Consumption
Executed in `tests/fc_scale_and_accuracy_benchmark.mjs` (`logs/benchmark-and-unattended-worker.log`) with **zero browsers open** against a live HTTP Edge endpoint serving signed JPEG evidence:
- SHA-256 & exact byte-size cryptographic verification: **PASS** (tampered bytes tested in `fc_phase_a_c_closure.test.mjs` rejected & routed to retry instead of `complete_processing_job`)
- Cycle elapsed time (1 sheet, 2 extracted rows, persist + complete receipt): `786.76 ms`
- Process RSS memory: `86.15 MB` | V8 Heap Used: `14.22 MB` | CPU User: `187 ms`
- **Note on Offline Tesseract Packs**: Because the local test sandbox has no outbound CDN access and no pre-installed `.traineddata.gz` files, live `tesseract.js` offline startup threw `TypeError: fetch failed` inside `runNodeTesseractOcr` until `.traineddata.gz` packs are mounted in `FC_TESSDATA_DIR`.
