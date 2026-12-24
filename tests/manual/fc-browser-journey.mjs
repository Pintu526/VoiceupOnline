import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const WORKSPACE = path.resolve(import.meta.dirname, "../..");

function findChrome() {
  if (fs.existsSync(CHROME_PATH)) return CHROME_PATH;
  const edge = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
  if (fs.existsSync(edge)) return edge;
  throw new Error("No Chromium/Chrome executable found for headless browser journey verification.");
}

async function startBrowser(userDataDir) {
  const exe = findChrome();
  const child = spawn(
    exe,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--disable-background-networking",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank"
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for Chrome DevTools WS URL.")), 15_000);
    let stderr = "";
    const onData = (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    child.stderr.on("data", onData);
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely (${code}): ${stderr}`));
    });
  });

  // Fetch page target WebSocket
  const u = new URL(wsUrl);
  const targets = await fetch(`http://${u.host}/json/list`).then((r) => r.json());
  const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    child.kill();
    throw new Error("No DevTools page target available.");
  }

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const res = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description
          || res.exceptionDetails.text
          || "Browser evaluation threw"
      );
    }
    return res.result?.value;
  };

  return { child, ws, send, evaluate };
}

async function main() {
  const { createServer } = await import("vite");
  const viteServer = await createServer({
    root: WORKSPACE,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    logLevel: "silent"
  });

  const scratchHarnessHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>FC Browser Acceptance Harness</title>
</head>
<body>
  <div id="root">Loading...</div>
  <script type="module">
    import React, { useState } from "react";
    import { createRoot } from "react-dom/client";
    import { LanguageProvider } from "/src/i18n/provider.tsx";
    import {
      executePaperActivationClaimFlow,
      PAPER_ACTIVATION_LOCALE_COPY
    } from "/src/paperActivationClaim.ts";
    import {
      buildOfflineReviewDraft,
      buildStagedUploadKey,
      clearAccountFieldCollectionRecovery,
      computeFileSha256,
      loadStagedBatchFileBinary,
      persistReviewEdit,
      readOfflineReviewDrafts,
      stageBatchFileBinary,
      verifyReselectedBatchFile,
      writeOfflineReviewDrafts
    } from "/src/fieldCollectionRecovery.ts";
    import { batchManifest, profileKey, queueLocation, pendingLocations, clearPending }
      from "/src/fieldCollection/profileRecovery.ts";
    import {
      buildFieldCollectionRoleDashboard
    } from "/src/fieldCollectionDashboards.ts";

    window.__fcTestResults = {};
    window.__fcClaimAttempt = 0;

    function ActivationHarness() {
      const [statusMsg, setStatusMsg] = useState("");
      const [errorMsg, setErrorMsg] = useState("");
      const [navigatedPath, setNavigatedPath] = useState("");
      const [lang, setLang] = useState("en");

      async function runClaim() {
        setErrorMsg("");
        setStatusMsg(PAPER_ACTIVATION_LOCALE_COPY[lang].claiming);
        const res = await executePaperActivationClaimFlow({
          activationToken: "vupac_" + "a".repeat(64),
          campaignPath: "/c/clean-water?confirm=tok",
          language: lang,
          claimFn: async () => {
            window.__fcClaimAttempt += 1;
            if (window.__fcClaimAttempt === 1) {
              throw new Error("Supporter ownership conflict with existing account");
            }
            return {
              claimed: true,
              alreadyLinked: false,
              requiresReSigning: false,
              supporterId: "sup-browser-1"
            };
          },
          onNavigate: (p) => setNavigatedPath(p)
        });
        if (!res.ok) {
          setErrorMsg(res.errorMessage || "error");
        } else {
          setStatusMsg("ACTIVATED:" + res.supporterId);
        }
      }

      return React.createElement("main", null,
        React.createElement("button", { id: "btn-claim", type: "button", onClick: runClaim }, "Run Claim"),
        React.createElement("button", { id: "btn-lang-hi", type: "button", onClick: () => setLang("hi") }, "Hindi"),
        errorMsg ? React.createElement("p", { id: "claim-error", role: "alert" }, errorMsg) : null,
        statusMsg ? React.createElement("p", { id: "claim-status", role: "status" }, statusMsg) : null,
        navigatedPath ? React.createElement("p", { id: "nav-target" }, navigatedPath) : null
      );
    }

    createRoot(document.getElementById("root")).render(
      React.createElement(LanguageProvider, null, React.createElement(ActivationHarness))
    );

    window.runBrowserRecoveryAndDashboardChecks = async () => {
      const scopeA = { accountKey: "acct-chrome-a", workspaceId: "ws-chrome", campaignId: "camp-chrome" };
      const scopeB = { accountKey: "acct-chrome-b", workspaceId: "ws-chrome", campaignId: "camp-chrome" };
      const scanItem = {
        id: "scan-chrome-1",
        campaignId: "camp-chrome",
        fileName: "form1.jpg",
        extractedText: "",
        status: "Needs review",
        createdAt: "2026-12-12T05:00:00.000Z",
        reviewVersion: 1,
        paperConsentRecorded: true,
        parsedSigner: {
          name: "Meera Nayak",
          phone: "9861098610",
          email: "meera@example.org",
          state: "Odisha",
          district: "Cuttack",
          constituency: "",
          booth: "",
          village: "",
          block: "",
          panchayat: "",
          postalCode: "",
          address: "College Square",
          comment: ""
        }
      };

      const draft = buildOfflineReviewDraft(scanItem, { accountKey: scopeA.accountKey, workspaceId: scopeA.workspaceId });
      const wr = await writeOfflineReviewDrafts(scopeA, [draft], new Set(["scan-chrome-1"]));
      const localDump = Object.keys(localStorage).map((k) => localStorage.getItem(k) || "").join("|");
      const hasPlaintextPii = /Meera Nayak|9861098610|meera@example\\.org/.test(localDump);

      const rdA = await readOfflineReviewDrafts(scopeA);
      const rdB = await readOfflineReviewDrafts(scopeB);
      const edits = await Promise.all(["second","third"].map(reviewItemId =>
        persistReviewEdit(scopeA,{...draft,reviewItemId})));
      const merged = await readOfflineReviewDrafts(scopeA);
      const profile = await profileKey(scopeA.accountKey,scopeA.workspaceId,false);
      const pending = {batchKey:"batch-test",geography:{block:"Balianta"}};
      await Promise.all([queueLocation(scopeA.accountKey,"w-c",pending),queueLocation(scopeA.accountKey,"w-c",pending)]);
      const queued = await pendingLocations(scopeA.accountKey,"w-c");
      const other = await pendingLocations(scopeB.accountKey,"w-c");
      const differentScope = await pendingLocations(scopeA.accountKey,"other");
      await clearPending(scopeA.accountKey,"w-c",pending.batchKey);
      const cancelled = await pendingLocations(scopeA.accountKey,"w-c");
      await queueLocation(scopeA.accountKey,"w-c",pending);
      await Promise.all(["first","second"].map(sha256=>batchManifest(scopeA,null,{
        ...scopeA,files:[{sha256,fileName:"same.png"}]
      })));
      const before = await batchManifest(scopeA,null);
      const remaining = await batchManifest(scopeA,null,undefined,"first");

      // IndexedDB genuine file staging + SHA-256 verification
      const file = new File(["real-browser-jpeg-payload"], "form1.jpg", { type: "image/jpeg" });
      const sha256 = await computeFileSha256(file);
      const stagedKey = buildStagedUploadKey(scopeA, "batch-chrome", 0, "form1.jpg");
      const stagedOk = await stageBatchFileBinary(stagedKey, file);
      const loadedFile = await loadStagedBatchFileBinary(stagedKey);
      const loadedText = loadedFile ? await loadedFile.text() : "";

      const wrongFile = new File(["fake-browser-jpeg-payload"], "form1.jpg", { type: "image/jpeg" });
      const mismatch = await verifyReselectedBatchFile({ fileName: "form1.jpg", size: file.size, sha256 }, wrongFile);
      const matched = await verifyReselectedBatchFile({ fileName: "form1.jpg", size: file.size, sha256 }, file);

      // Role dashboard isolation check
      let escalationBlocked = false;
      try {
        buildFieldCollectionRoleDashboard({
          roleView: "campaign_admin",
          viewerContext: { authorizedRole: "collector", actorUserId: "u-1" },
          campaignId: "camp-chrome",
          scanItems: [scanItem],
          supporters: []
        });
      } catch {
        escalationBlocked = true;
      }

      await clearAccountFieldCollectionRecovery({ accountKey: scopeA.accountKey });
      const rdAAfterLogout = await readOfflineReviewDrafts(scopeA);

      return {
        writeOk: wr.ok,
        concurrentEdits: edits.every(Boolean) && merged.drafts.length===3,
        protectedKey: profile?.extractable===false,
        scopedQueue: queued.length===1 && queued[0].geography.block==="Balianta" &&
          !other.length && !differentScope.length && !cancelled.length,
        stagedMerge: before.files.length===2 && remaining.files.length===1 && remaining.files[0].sha256==="second",
        purged: !(await profileKey(scopeA.accountKey,scopeA.workspaceId,false)) &&
          !(await pendingLocations(scopeA.accountKey,"w-c")).length && !(await batchManifest(scopeA,null)),
        hasPlaintextPii,
        accountARestoredCount: rdA.drafts.length,
        accountBIsolatedCount: rdB.drafts.length,
        stagedOk,
        loadedText,
        mismatchMatched: mismatch.matched,
        genuineMatched: matched.matched,
        escalationBlocked,
        afterLogoutCount: rdAAfterLogout.drafts.length
      };
    };
  </script>
</body>
</html>`;

  const server = http.createServer(async (req, res) => {
    const url = req.url || "/";
    if (url === "/__fc_acceptance") {
      const transformed = await viteServer.transformIndexHtml(url, scratchHarnessHtml);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(transformed);
      return;
    }
    viteServer.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end("Not found");
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}/__fc_acceptance`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "fc-chrome-"));

  let browser;
  try {
    browser = await startBrowser(userDataDir);
    const consoleErrors = [];
    browser.ws.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.method === "Runtime.exceptionThrown") {
          consoleErrors.push(JSON.stringify(msg.params?.exceptionDetails));
        }
      } catch {}
    });
    await browser.send("Page.enable");
    await browser.send("Runtime.enable");
    await browser.send("Page.navigate", { url: baseUrl });

    // Wait for button to mount in real Vite-served React DOM
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const mounted = await browser.evaluate("Boolean(document.getElementById('btn-claim'))");
      if (mounted) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const mounted = await browser.evaluate("Boolean(document.getElementById('btn-claim'))");
    if (!mounted) {
      throw new Error(`#btn-claim did not mount. consoleErrors=${consoleErrors.join("; ")}`);
    }

    // 1) Click Claim -> simulated failure -> verify NO navigation happened & localized alert visible
    await browser.evaluate("document.getElementById('btn-claim').click()");
    await new Promise((r) => setTimeout(r, 200));
    const claimErr = await browser.evaluate("document.getElementById('claim-error')?.textContent ?? ''");
    const navAfterFail = await browser.evaluate("document.getElementById('nav-target')?.textContent ?? ''");
    assert.match(claimErr, /different VoiceUp account/i);
    assert.equal(navAfterFail, "", "Failed activation MUST NOT navigate away");

    // 2) Retry Claim -> simulated success -> navigates to campaign path cleanly
    await browser.evaluate("document.getElementById('btn-claim').click()");
    await new Promise((r) => setTimeout(r, 200));
    const navAfterSuccess = await browser.evaluate("document.getElementById('nav-target')?.textContent ?? ''");
    // FC11 consumes the one-time token. The destination must not expose it again.
    assert.doesNotMatch(navAfterSuccess, /confirm=|vupac_/);
    assert.equal(navAfterSuccess, "/c/clean-water");

    // 3) Run real Chrome Web Crypto AES-GCM, IndexedDB binary staging, SHA-256 verification & logout wipe
    const results = await browser.evaluate("window.runBrowserRecoveryAndDashboardChecks()");
    assert.equal(results.writeOk, true);
    assert.equal(results.hasPlaintextPii, false, "Plaintext PII must never exist in Chrome localStorage");
    assert.equal(results.accountARestoredCount, 1);
    assert.equal(results.accountBIsolatedCount, 0);
    assert.equal(results.stagedOk, true, "IndexedDB staging works natively in Chromium");
    assert.equal(results.loadedText, "real-browser-jpeg-payload");
    assert.equal(results.mismatchMatched, false);
    assert.equal(results.genuineMatched, true);
    assert.equal(results.escalationBlocked, true);
    assert.equal(results.afterLogoutCount, 0);
    for (const check of ["concurrentEdits","protectedKey","scopedQueue","stagedMerge","purged"]) {
      assert.equal(results[check], true, check);
    }

    // 4) Mobile viewport usability sanity (no console crash)
    await browser.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true
    });
    const hasScrollOverflow = await browser.evaluate(
      "document.documentElement.scrollWidth > document.documentElement.clientWidth"
    );
    assert.equal(hasScrollOverflow, false);

    console.log("PASS HEADLESS CHROMIUM JOURNEY:", JSON.stringify(results));
  } finally {
    try { browser?.ws?.close(); } catch {}
    if (browser?.child && browser.child.exitCode === null) {
      browser.child.kill();
      await new Promise((r) => setTimeout(r, 400));
    }
    try { await viteServer.close(); } catch {}
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error("BROWSER JOURNEY FAILED:", err);
  process.exit(1);
});
