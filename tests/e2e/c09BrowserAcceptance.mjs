import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";

const require = createRequire(import.meta.url);
const harnessModules = process.env.C09_PW_DIR ||
  "C:/Users/debas/.gemini/antigravity/brain/4887cd3d-289f-4831-8ec8-168c80e6fc70/scratch/pw-harness/node_modules";
const { chromium } = require(path.join(harnessModules, "playwright-core"));
const axeSource = fs.readFileSync(path.join(harnessModules, "axe-core/axe.min.js"), "utf8");

const WORKSPACE = process.env.C09_WORKSPACE || "D:/VoiceUp-Missions/C09-Antigravity";
const EVIDENCE_DIR = process.env.C09_EVIDENCE_DIR || "D:/VoiceUp-Evidence/CampaignOS-C09/Antigravity";
const SCREENSHOT_DIR = path.join(EVIDENCE_DIR, "screenshots");
const PHASE = process.env.C09_PHASE || "baseline";
const BROWSER_PATH = process.env.C09_BROWSER_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BROWSER_LABEL = process.env.C09_BROWSER_LABEL || "chrome";

fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 360, height: 740 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 480, height: 800 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 }
];

const GAUMATA_TITLE = "Declare Gau Mata as Rajya Mata of Odisha";
const GAUMATA_ORG = "Gomata Seva Forum";
const GAUMATA_GOAL =
  "A respectful statewide citizen petition by Gomata Seva Forum urging the Government of Odisha to enact legislation formally declaring Gau Mata as Rajya Mata of Odisha, strengthening gaushala support, protecting indigenous cattle breeds, and upholding cultural heritage across all 30 districts.";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      server.close(() => resolve(addr.port));
    });
    server.on("error", reject);
  });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8"
};

function startDistServer(distDir, port) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      const cleanPath = decodeURIComponent(reqUrl.pathname);
      // Block any accidental external API proxies locally
      if (cleanPath.startsWith("/api/")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "offline_fixture" }));
        return;
      }
      let filePath = path.join(distDir, cleanPath === "/" ? "index.html" : cleanPath);
      if (!filePath.startsWith(path.resolve(distDir))) {
        res.writeHead(403);
        res.end();
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, "index.html");
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function waitForPageReady(page) {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(350);
}

async function auditViewport(page, label, vp) {
  await page.setViewportSize(vp);
  await page.waitForTimeout(180);
  return await page.evaluate((v) => {
    const doc = document.documentElement;
    const hOverflow = doc.scrollWidth > window.innerWidth + 1;
    const overflowPx = Math.max(0, Math.round(doc.scrollWidth - window.innerWidth));

    // Check onboarding modal specifics if open
    const modal = document.querySelector(".onboarding-shell.civic-ink-onboarding");
    const modalRect = modal ? modal.getBoundingClientRect() : null;
    const modalOverflowX = modal ? modal.scrollWidth > modal.clientWidth + 1 : false;

    const actions = document.querySelector("form[data-campaign-brief] .onboarding-actions");
    const fields = document.querySelector("form[data-campaign-brief] .brief-fields");
    const footerOverlap = (() => {
      if (!actions || !fields) return false;
      if (getComputedStyle(actions).position !== "fixed" && getComputedStyle(actions).position !== "sticky") return false;
      const a = actions.getBoundingClientRect();
      const f = fields.getBoundingClientRect();
      return f.bottom > a.top + 2;
    })();

    const textarea = document.querySelector("form[data-campaign-brief] textarea");
    const titleInput = document.querySelector("#onboarding-campaign-name");
    const goalWidth = textarea ? Math.round(textarea.getBoundingClientRect().width) : null;
    const titleWidth = titleInput ? Math.round(titleInput.getBoundingClientRect().width) : null;
    const widthDelta = goalWidth !== null && titleWidth !== null ? Math.abs(goalWidth - titleWidth) : null;

    // Touch targets check (visible buttons/inputs/links inside modal or nav)
    const scope = modal || document;
    const interactives = [...scope.querySelectorAll("button, a, input:not([type='hidden']), select, summary")];
    const smallTargets = [];
    for (const el of interactives) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (getComputedStyle(el).visibility === "hidden") continue;
      if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) continue;
      if (r.height < 43.5 && v.width <= 768) {
        smallTargets.push({
          tag: el.tagName,
          text: (el.textContent || el.getAttribute("aria-label") || el.id || "").trim().slice(0, 40),
          w: Math.round(r.width),
          h: Math.round(r.height)
        });
      }
    }

    // Back button visibility check
    const backBtn = document.querySelector(".onboarding-topbar > button:first-child");
    const backVisible = backBtn ? getComputedStyle(backBtn).display !== "none" && backBtn.getBoundingClientRect().width > 0 : null;

    return {
      viewport: `${v.width}x${v.height}`,
      width: v.width,
      height: v.height,
      hOverflow,
      overflowPx,
      modalOverflowX,
      modalHeight: modalRect ? Math.round(modalRect.height) : null,
      modalWidth: modalRect ? Math.round(modalRect.width) : null,
      footerOverlap,
      titleWidth,
      goalWidth,
      widthDelta,
      backVisible,
      smallTargetCount: smallTargets.length,
      smallTargets: smallTargets.slice(0, 8)
    };
  }, vp);
}

async function runAxe(page, contextSelector) {
  await page.evaluate(axeSource);
  return await page.evaluate(async (sel) => {
    const opts = {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }
    };
    const res = sel && document.querySelector(sel)
      ? await window.axe.run(sel, opts)
      : await window.axe.run(document, opts);
    return {
      violations: res.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
        targets: v.nodes.slice(0, 4).map((n) => n.target.join(" "))
      })),
      passes: res.passes.length,
      incomplete: res.incomplete.length
    };
  }, contextSelector);
}

async function main() {
  const distDir = path.join(WORKSPACE, "dist");
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    throw new Error(`Missing build output at ${distDir}. Run npm run build first.`);
  }
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startDistServer(distDir, port);
  let browser;
  const results = {
    phase: PHASE,
    browser: BROWSER_LABEL,
    browserPath: BROWSER_PATH,
    timestamp: new Date().toISOString(),
    baseUrl,
    port,
    routes: {},
    responsive: [],
    accessibility: {},
    locales: {},
    campaignCreation60s: {},
    accordionPerf: {},
    draftRestore: {},
    keyboardFocus: {},
    zoom200: {},
    reducedMotion: {},
    consoleErrors: [],
    failedRequests: []
  };

  try {
    browser = await chromium.launch({
      executablePath: BROWSER_PATH,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: "en-IN",
      timezoneId: "Asia/Kolkata"
    });
    const page = await context.newPage();

    // Abort external network requests so test is strictly isolated & deterministic
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith("data:") || url.startsWith("blob:")) {
        return route.continue();
      }
      return route.abort();
    });

    page.on("pageerror", (err) => results.consoleErrors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const txt = msg.text();
        if (!txt.includes("ERR_FAILED") && !txt.includes("Failed to load resource")) {
          results.consoleErrors.push(txt.slice(0, 200));
        }
      }
    });

    // 1. Measure homepage / landing load
    const homeStart = Date.now();
    await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
    await waitForPageReady(page);
    results.routes.home = { loadMs: Date.now() - homeStart, title: await page.title() };
    results.accessibility.home = await runAxe(page, null);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${PHASE}-${BROWSER_LABEL}-home-1440.png`) });

    // 2. Measure /campaignOS landing load
    const cosStart = Date.now();
    await page.goto(`${baseUrl}/campaignOS`, { waitUntil: "domcontentloaded" });
    await waitForPageReady(page);
    results.routes.campaignOS = { loadMs: Date.now() - cosStart };
    results.accessibility.campaignOS = await runAxe(page, null);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${PHASE}-${BROWSER_LABEL}-campaignos-1440.png`) });

    // 3. Measure /start (OnboardingWizard Brief step) load & verify modal open
    const startT0 = Date.now();
    await page.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("form[data-campaign-brief]", { timeout: 15000 });
    await page.waitForTimeout(300);
    results.routes.start = { loadMs: Date.now() - startT0 };

    // Responsive sweep across all 11 widths on /start Brief step
    for (const vp of VIEWPORTS) {
      const check = await auditViewport(page, "start", vp);
      results.responsive.push(check);
      if ([320, 390, 768, 1280, 1440, 1920].includes(vp.width)) {
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${PHASE}-${BROWSER_LABEL}-start-${vp.width}x${vp.height}.png`)
        });
      }
    }

    // 4. Desktop axe-core on /start modal
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(200);
    results.accessibility.startDesktop = await runAxe(page, ".onboarding-shell");

    // 5. Validation error placement & announcements
    await page.click("form[data-campaign-brief] button[type='submit']");
    await page.waitForTimeout(250);
    results.accessibility.validationCheck = await page.evaluate(() => {
      const invalids = [...document.querySelectorAll("form[data-campaign-brief] [aria-invalid='true']")];
      const alerts = [...document.querySelectorAll("form[data-campaign-brief] [role='alert']")];
      return {
        invalidCount: invalids.length,
        alertCount: alerts.length,
        firstFocusedId: document.activeElement?.id || document.activeElement?.tagName,
        invalidWithDescribedBy: invalids.filter((el) => el.getAttribute("aria-describedby")).length,
        countryHasDescribedBy: Boolean(document.querySelector("select[autocomplete='country-name']")?.getAttribute("aria-describedby"))
      };
    });
    results.accessibility.startValidation = await runAxe(page, ".onboarding-shell");

    // 6. Accordion responsiveness & open/close layout balance
    await page.setViewportSize({ width: 1280, height: 720 });
    const accordions = await page.locator("form[data-campaign-brief] .brief-fields > details > summary").all();
    const accTimings = [];
    for (let i = 0; i < accordions.length; i++) {
      const t0 = performance.now ? Date.now() : 0;
      const before = await page.locator("form[data-campaign-brief] .brief-fields > details").nth(i).evaluate((el) => el.open);
      await accordions[i].click();
      await page.waitForTimeout(80);
      const after = await page.locator("form[data-campaign-brief] .brief-fields > details").nth(i).evaluate((el) => el.open);
      const openOverflow = await page.evaluate(() => {
        const form = document.querySelector(".onboarding-shell");
        return form ? form.scrollWidth > form.clientWidth + 1 : false;
      });
      await accordions[i].click();
      await page.waitForTimeout(50);
      accTimings.push({
        index: i,
        label: (await accordions[i].textContent() || "").trim(),
        toggled: before !== after,
        ms: Date.now() - t0,
        openOverflow
      });
    }
    results.accordionPerf = { count: accordions.length, checks: accTimings };

    // 7. Realistic 60-second campaign creation journey (Gaumata Seva Forum Odisha)
    const j0 = Date.now();
    await page.fill("#onboarding-campaign-name", GAUMATA_TITLE);
    await page.fill("form[data-campaign-brief] textarea", GAUMATA_GOAL);
    const orgInput = page.locator("form[data-campaign-brief] .onboarding-two input").first();
    await orgInput.fill(GAUMATA_ORG);
    await page.fill("form[data-campaign-brief] input[type='tel']", "+919000000001");
    await page.fill("form[data-campaign-brief] input[type='email']", "gaumata-fixture@example.invalid");
    await page.selectOption("form[data-campaign-brief] select[autocomplete='country-name']", "India");
    // Open targets & scope accordion
    const targetsSummary = page.locator("form[data-campaign-brief] .brief-fields > details").nth(1).locator("summary");
    await targetsSummary.click();
    await page.waitForTimeout(150);
    const numInputs = page.locator("form[data-campaign-brief] .brief-fields > details").nth(1).locator("input[type='number']");
    await numInputs.nth(0).fill("1000000");
    await numInputs.nth(1).fill("100000");
    const stateSel = page.locator("form[data-campaign-brief] .brief-fields > details").nth(1).locator("select").first();
    await stateSel.selectOption("Odisha");
    await page.waitForTimeout(150);
    const journeyElapsedMs = Date.now() - j0;

    const goalWordsRendered = await page.locator(".goal-number-words").allTextContents();
    const officeOptionsCount = await page.locator("form[data-campaign-brief] .brief-fields > details").nth(1).locator("select").nth(1).locator("option").count();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${PHASE}-${BROWSER_LABEL}-start-gaumata-targets-1280.png`) });

    results.campaignCreation60s = {
      briefFillMs: journeyElapsedMs,
      under60s: journeyElapsedMs < 60000,
      goalWordsRendered,
      officeOptionsExcludingBlank: Math.max(0, officeOptionsCount - 1),
      note: "Measures Brief step completion locally without hosted OTP/email round-trip."
    };

    // 8. Draft restore across reload
    await page.waitForTimeout(250);
    const savedRaw = await page.evaluate(() => window.sessionStorage.getItem("voiceup-onboarding-tab-draft-v2"));
    const restoreT0 = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#onboarding-campaign-name", { timeout: 15000 });
    await page.waitForTimeout(450);
    const restoredName = await page.inputValue("#onboarding-campaign-name");
    const restoredGoal = await page.inputValue("form[data-campaign-brief] textarea");
    results.draftRestore = {
      savedInSessionStorage: Boolean(savedRaw),
      restoreMs: Date.now() - restoreT0,
      nameRestored: restoredName === GAUMATA_TITLE,
      goalRestored: restoredGoal === GAUMATA_GOAL,
      restoredName
    };

    // 9. Multilingual (EN, HI, OR) rendering + overflow + screenshot at 390px and 1280px
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const lang of ["en", "hi", "or"]) {
      await page.locator(`.onboarding-language-bar button[lang="${lang}"]`).click();
      await page.waitForTimeout(250);
      const targetsDetails = page.locator("form[data-campaign-brief] .brief-fields > details").nth(1);
      if (!(await targetsDetails.evaluate((el) => el.open))) {
        await targetsDetails.locator("summary").click();
        await page.waitForTimeout(100);
      }
      const words = await page.locator(".goal-number-words").allTextContents();
      const heading = (await page.locator("#onboarding-title").textContent() || "").trim();
      const hOverflow1280 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(180);
      const hOverflow390 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${PHASE}-${BROWSER_LABEL}-start-${lang}-390.png`) });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.waitForTimeout(120);
      results.locales[lang] = { heading, words, hOverflow1280, hOverflow390 };
    }
    // Reset to English
    await page.locator('.onboarding-language-bar button[lang="en"]').click();
    await page.waitForTimeout(150);

    // 10. Keyboard-only navigation & focus trap inside modal
    const visited = [];
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        const modal = document.querySelector(".onboarding-shell");
        return {
          inModal: Boolean(modal && el && modal.contains(el)),
          tag: el?.tagName,
          label: (el?.getAttribute("aria-label") || el?.textContent || el?.id || "").trim().slice(0, 32),
          outlineStyle: el ? getComputedStyle(el).outlineStyle : ""
        };
      });
      visited.push(info);
    }
    results.keyboardFocus = {
      steps: visited.length,
      allContainedInModal: visited.every((x) => x.inModal),
      escapedCount: visited.filter((x) => !x.inModal).length,
      sample: visited.slice(0, 8)
    };

    // 11. 200% zoom equivalent (640x360 CSS px, DPR 2)
    const zoomCtx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 2 });
    const zoomPage = await zoomCtx.newPage();
    await zoomPage.route("**/*", (r) => r.request().url().startsWith(baseUrl) ? r.continue() : r.abort());
    await zoomPage.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await zoomPage.waitForSelector("form[data-campaign-brief]", { timeout: 15000 });
    await zoomPage.waitForTimeout(250);
    results.zoom200 = await auditViewport(zoomPage, "zoom200", { width: 640, height: 360 });
    await zoomPage.screenshot({ path: path.join(SCREENSHOT_DIR, `${PHASE}-${BROWSER_LABEL}-start-zoom200.png`) });
    await zoomCtx.close();

    // 12. Reduced motion preference
    const rmCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
    const rmPage = await rmCtx.newPage();
    await rmPage.route("**/*", (r) => r.request().url().startsWith(baseUrl) ? r.continue() : r.abort());
    await rmPage.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await rmPage.waitForSelector("form[data-campaign-brief]", { timeout: 15000 });
    await rmPage.waitForTimeout(200);
    results.reducedMotion = await rmPage.evaluate(() => ({
      prefersReducedMotionMatches: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      progressAfterTransition: getComputedStyle(document.querySelector(".onboarding-progress") || document.body, "::after").transitionDuration
    }));
    await rmCtx.close();

    // 13. Legal page honest state check
    await page.goto(`${baseUrl}/privacy`, { waitUntil: "domcontentloaded" });
    await waitForPageReady(page);
    results.routes.privacy = {
      bodySnippet: ((await page.locator("main").textContent().catch(() => "")) || "").trim().slice(0, 180)
    };

    // 14. Public campaign missing slug state check
    await page.goto(`${baseUrl}/campaignOS/odisha`, { waitUntil: "domcontentloaded" });
    await waitForPageReady(page);
    results.routes.publicOdishaOffline = {
      bodySnippet: ((await page.locator("body").textContent().catch(() => "")) || "").trim().slice(0, 180)
    };

    await context.close();
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  const outFile = path.join(EVIDENCE_DIR, `logs/e2e-${PHASE}-${BROWSER_LABEL}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({
    saved: outFile,
    browser: BROWSER_LABEL,
    phase: PHASE,
    overflowCount: results.responsive.filter((r) => r.hOverflow || r.modalOverflowX).length,
    smallTargetViewports: results.responsive.filter((r) => r.smallTargetCount > 0).map((r) => `${r.viewport}:${r.smallTargetCount}`),
    axeHome: results.accessibility.home?.violations?.length,
    axeStart: results.accessibility.startDesktop?.violations?.length,
    axeValidation: results.accessibility.startValidation?.violations?.length,
    draftRestored: results.draftRestore.nameRestored && results.draftRestore.goalRestored,
    focusContained: results.keyboardFocus.allContainedInModal,
    briefFillMs: results.campaignCreation60s.briefFillMs
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
