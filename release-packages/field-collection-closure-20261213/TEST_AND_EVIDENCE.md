# Test & E2E Verification Evidence (Post-Final-Edit)

1. `npm run typecheck` (`tsc --noEmit`): **PASS** (0 errors; `logs/typecheck.log`)
2. Targeted 25-file Node behavioral test suite: **152 PASS, 0 FAIL, 0 SKIPPED** (`30.06s`; `logs/tests-25files.log`)
   - Includes `tests/fc_phase_a_c_closure.test.mjs`:
     - `FC-R01`: Partial row persistence rejection, duplicate `sheetRowIndex` rejection, exact breakdown distinguishing inserted/updated/preserved immutable/conflict/missing rows, and explicit `zeroRowsRoutedToManual` acknowledgement
     - `FC-R02` & `FC-R03`: SQL contract enforcement for active unexpired leases, complete persistence receipts, cross-collector & cross-jurisdiction write rejection, and target collector attribution preservation
     - `FC-R04`: Non-DOM embedded scan PDF extraction disabled unless proven 1:1 `/Type /Page -> /MediaBox -> /Subtype /Image -> /Filter /DCTDecode` mapping + SOF dimensions; immutable original PDF bundle & page dimension staging
     - `FC-R05`: Native certification contracts (sequential 21-assertion pgTAP script + separate parallel multi-connection concurrency harness)
     - `FC-R06`: `runHeadlessDurableQueueWorker` backpressure throttling, stale-lease rejection, and non-browser durable completion
3. `npm run build` (`vite build`): **PASS** (`2953` modules transformed in `17.99s`; `logs/build.log`)
4. Live Headless Edge PDF.js Browser Rendering Check (`run_pdfjs_browser_check.mjs`): **PASS** (`24s`; `logs/pdfjs-browser.log`)
   - Verified 2-page PDF rasterization via locally bundled `pdfjs-dist` at `1310x1852` JPEG with original `sourcePdfSha256` preserved and exact multi-page text extracted.
5. Live Headless Edge Desktop (1440x900) & Mobile (390x844) E2E Verification (`run_fc_e2e.mjs`): **PASS** (`33s`; `logs/ui-e2e.log`)
   - Verified Capture hero, Split Evidence Review with zoom & highlighted row bbox, AI Exception Copilot, Smart Duplicate Intelligence, Command Center, EN/HI/OR switching, and Light/Dark contrast modes.
   - 7 PNG screenshots captured in `screenshots/`.
