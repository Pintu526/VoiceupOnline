# 100M Scale Readiness & OCR Benchmark Report

## 1. Strictly Measured Local Benchmark Results (`tests/fc_scale_and_accuracy_benchmark.mjs`)
- **Backlog Admission vs Processing Deadlock Proof**:
  - `queued = 49,989 (+10 leased = 49,999)`: `admissionBackpressureActive = false`, `processingThrottled = false`, `recommendedWorkerLimit = 10`
  - `queued = 49,999 (+10 leased = 50,009)`: `admissionBackpressureActive = true`, `processingThrottled = false`, workers continue draining.
  - `queued = 50,000 / 100,000 / 250,000 (+10 leased)`: `processingThrottled = false`, workers drain backlog cleanly; throttles ONLY when `activeLeased >= 50`.
- **Bounded 5,000-Row Consensus Throughput** (500 synthetic EN/HI/OR 10-row sheets):
  - Rows Extracted: `5,000` | Missing Serial Gaps Caught: `500` | Exception Rows Routed: `1,000`
  - Elapsed: `375.40 ms` (**`13,319.22 rows/sec`**) | CPU User: `312 ms` | RSS: `76.02 MB`
- **Adversarial Synthetic Text Accuracy** (Indic HI/OR numerals, Odia labels, empty sheet zero-row safety, 5-digit invalid mobile routing): **4/4 Scenarios PASS**.

## 2. Analytical 100M Production Infrastructure Projections (Calculated Model, Not Live Load Test)
From `src/fieldCollection/capacityModel.ts` (`DEFAULT_100M_CAPACITY_INPUT` = 100M signatures @ 20 signatures/sheet = 5M sheets):
- **Estimated Private Evidence Storage**: `1,335.14 GB` (~1.34 TB compressed JPEG/PDF originals)
- **Estimated Relational Row Index Storage**: `93.13 GB` (outside `voiceup_workspaces.data`, saving `~1,400 MB` per 1M rows from workspace JSON bloat)
- **Distributed OCR Compute Effort**: `4,861.1` single-worker hours -> `76` wall hours at 64 concurrent OCR workers
- **Mandatory Scale Actions Before 100M Sign-Off**:
  1. Partition `voiceup_field_collection_rows` (and `voiceup_scan_supporters` if needed) by `(workspace_id, campaign_id)` or hash/range before exceeding 50M rows.
  2. Provision dedicated PostgreSQL IOPS/connection pooling + object storage bandwidth + container auto-scaling for Node Tesseract workers (~100 MB RAM per concurrent worker slot).

## 3. BLOCKED Accuracy & Native Scale Gates (Do Not Extrapolate)
- **Live Handwritten EN/HI/OR Physical Accuracy**: **BLOCKED** — requires local `eng/hin/ori.traineddata.gz` packs plus authorized anonymized photographs across low-light, blur, skew, poor handwriting, and damaged sheet conditions.
- **100M Database Partition & Concurrency Benchmark**: **BLOCKED** — laptop benchmark did NOT allocate 100M rows in PostgreSQL; requires isolated high-memory staging DB.
