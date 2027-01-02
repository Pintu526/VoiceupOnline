import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const harnessModules = process.env.C09_PW_DIR ||
  "C:/Users/debas/.gemini/antigravity/brain/4887cd3d-289f-4831-8ec8-168c80e6fc70/scratch/pw-harness/node_modules";
const { chromium } = require(path.join(harnessModules, "playwright-core"));
const axeSource = fs.readFileSync(path.join(harnessModules, "axe-core/axe.min.js"), "utf8");

const WORKSPACE = process.env.C09_WORKSPACE || "D:/VoiceUp-Missions/C09-P2-Antigravity";
const EVIDENCE_DIR = process.env.C09_EVIDENCE_DIR || "D:/VoiceUp-Evidence/CampaignOS-C09/Phase2/Antigravity";
const SCREENSHOT_DIR = path.join(EVIDENCE_DIR, "screenshots");
const CANDIDATE_TAG = process.env.C09_CANDIDATE_TAG || "baseline-83a5f310";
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
  "A respectful statewide citizen petition by Gomata Seva Forum urging the Government of Odisha to enact legislation formally declaring Gau Mata as Rajya Mata of Odisha, strengthening gaushala support, protecting indigenous cattle breeds, and upholding cultural and ecological heritage across all 30 districts and 314 blocks.";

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
  ".ico": "image/x-icon"
};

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

function startDistServer(distDir, port) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
      const cleanPath = decodeURIComponent(reqUrl.pathname);
      if (cleanPath.startsWith("/api/")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "offline_fixture" }));
        return;
      }
      let filePath = path.join(distDir, cleanPath === "/" ? "index.html" : cleanPath);
      if (!filePath.startsWith(path.resolve(distDir))) {
        res.writeHead(403); res.end(); return;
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

async function auditViewport(page, vp) {
  await page.setViewportSize(vp);
  await page.waitForTimeout(180);
  return await page.evaluate((v) => {
    const doc = document.documentElement;
    const hOverflow = doc.scrollWidth > window.innerWidth + 1;
    const overflowPx = Math.max(0, Math.round(doc.scrollWidth - window.innerWidth));
    const modal = document.querySelector(".onboarding-shell.civic-ink-onboarding");
    const modalOverflowX = modal ? modal.scrollWidth > modal.clientWidth + 1 : false;
    const details = [...document.querySelectorAll("form[data-campaign-brief] .brief-fields > details")];
    const detailsRects = details.map((d) => {
      const r = d.getBoundingClientRect();
      return { y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), gridCol: getComputedStyle(d).gridColumn };
    });
    const allDetailsSingleRow = detailsRects.length === 3 &&
      Math.max(...detailsRects.map((x) => x.y)) - Math.min(...detailsRects.map((x) => x.y)) <= 6;

    const actions = document.querySelector("form[data-campaign-brief] .onboarding-actions");
    const backBtn = document.querySelector(".onboarding-topbar > button:first-child");
    const backVisible = backBtn ? getComputedStyle(backBtn).display !== "none" && backBtn.getBoundingClientRect().width > 0 : null;
    const titleInput = document.querySelector("#onboarding-campaign-name");
    const goalTextarea = document.querySelector("form[data-campaign-brief] textarea");
    const titleWidth = titleInput ? Math.round(titleInput.getBoundingClientRect().width) : null;
    const goalWidth = goalTextarea ? Math.round(goalTextarea.getBoundingClientRect().width) : null;
    const footerOverlap = Boolean(actions && modal && (() => {
      const pos = getComputedStyle(actions).position;
      if (pos !== "fixed" && pos !== "sticky") return false;
      const a = actions.getBoundingClientRect();
      const f = document.querySelector(".brief-fields")?.getBoundingClientRect();
      return Boolean(f && f.bottom > a.top + 2);
    })());

    const scope = modal || document;
    const smallTargets = [];
    for (const el of scope.querySelectorAll("button, a, input:not([type='hidden']), select, summary")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === "hidden") continue;
      if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) continue;
      if (r.height < 43.5 && v.width <= 768) {
        smallTargets.push({
          tag: el.tagName,
          text: (el.textContent || el.getAttribute("aria-label") || el.id || "").trim().slice(0, 36),
          h: Math.round(r.height)
        });
      }
    }
    return {
      viewport: `${v.width}x${v.height}`,
      width: v.width,
      height: v.height,
      hOverflow,
      overflowPx,
      modalOverflowX,
      footerOverlap,
      backVisible,
      titleWidth,
      goalWidth,
      widthDelta: titleWidth !== null && goalWidth !== null ? Math.abs(titleWidth - goalWidth) : null,
      allDetailsSingleRow,
      detailsRects,
      smallTargetCount: smallTargets.length,
      smallTargets: smallTargets.slice(0, 6)
    };
  }, vp);
}

async function runAxe(page, sel) {
  await page.evaluate(axeSource);
  return await page.evaluate(async (target) => {
    const opts = { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } };
    const res = target && document.querySelector(target)
      ? await window.axe.run(target, opts)
      : await window.axe.run(document, opts);
    return {
      violations: res.violations.map((v) => ({
        id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length,
        targets: v.nodes.slice(0, 3).map((n) => n.target.join(" "))
      })),
      passes: res.passes.length,
      incomplete: res.incomplete.length
    };
  }, sel);
}

async function main() {
  const distDir = path.join(WORKSPACE, "dist");
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startDistServer(distDir, port);
  let browser;

  const out = {
    candidateTag: CANDIDATE_TAG,
    browser: BROWSER_LABEL,
    timestamp: new Date().toISOString(),
    baseUrl,
    routes: {},
    chunkMetrics: {},
    responsive: [],
    accessibility: {},
    gaumataTrialJourney: {},
    draftRecovery: {},
    mediaStudio: {},
    locales: {},
    keyboardFocus: {},
    zoom200: {},
    reducedMotion: {},
    consoleErrors: []
  };

  // Measure geography chunk size actually loaded on /start
  const loadedScripts = new Set();
  let loadedBytes = 0;

  try {
    browser = await chromium.launch({
      executablePath: BROWSER_PATH,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: "en-IN", timezoneId: "Asia/Kolkata" });
    const page = await context.newPage();

    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
      return route.abort();
    });
    page.on("response", (res) => {
      const url = res.url();
      if (url.startsWith(baseUrl) && url.endsWith(".js")) {
        const name = path.basename(new URL(url).pathname);
        if (!loadedScripts.has(name)) {
          loadedScripts.add(name);
          const fp = path.join(distDir, "assets", name);
          if (fs.existsSync(fp)) loadedBytes += fs.statSync(fp).size;
        }
      }
    });
    page.on("pageerror", (e) => out.consoleErrors.push(`pageerror: ${e.message}`));

    // 1. Home & /campaignOS
    const tHome = Date.now();
    await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(350);
    out.routes.home = { loadMs: Date.now() - tHome };
    out.accessibility.home = await runAxe(page, null);

    const tCos = Date.now();
    await page.goto(`${baseUrl}/campaignOS`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(350);
    out.routes.campaignOS = { loadMs: Date.now() - tCos };
    out.accessibility.campaignOS = await runAxe(page, null);

    // 2. /start (Brief modal)
    loadedScripts.clear();
    loadedBytes = 0;
    const tStart = Date.now();
    await page.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("form[data-campaign-brief]", { timeout: 20000 });
    await page.waitForTimeout(350);
    out.routes.start = { loadMs: Date.now() - tStart };
    out.chunkMetrics.startLoadedJsCount = loadedScripts.size;
    out.chunkMetrics.startLoadedJsBytes = loadedBytes;
    out.chunkMetrics.loadedGeographyChunk = [...loadedScripts].some((s) => /geography/i.test(s));
    out.chunkMetrics.loadedScriptsSample = [...loadedScripts].filter((s) => /geography|electoral|TrialAuthorities|index-/i.test(s));

    // 3. Full 11-viewport responsive sweep
    for (const vp of VIEWPORTS) {
      const check = await auditViewport(page, vp);
      out.responsive.push(check);
      if ([320, 390, 768, 1280, 1440, 1920].includes(vp.width)) {
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${CANDIDATE_TAG}-${BROWSER_LABEL}-start-${vp.width}x${vp.height}.png`) });
      }
    }

    // 4. Accessibility checks on /start + empty submit validation
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(200);
    out.accessibility.startDesktop = await runAxe(page, ".onboarding-shell");

    await page.click("form[data-campaign-brief] button[type='submit']");
    await page.waitForTimeout(250);
    out.accessibility.validationCheck = await page.evaluate(() => {
      const invalids = [...document.querySelectorAll("form[data-campaign-brief] [aria-invalid='true']")];
      const countrySel = document.querySelector("select[autocomplete='country-name']");
      const countryDesc = countrySel?.getAttribute("aria-describedby") || "";
      return {
        invalidCount: invalids.length,
        invalidWithDescribedBy: invalids.filter((el) => Boolean(el.getAttribute("aria-describedby"))).length,
        countryHasDescribedBy: Boolean(countryDesc),
        countryDescribedByTargetExists: Boolean(countryDesc && document.getElementById(countryDesc)),
        firstFocusedId: document.activeElement?.id || document.activeElement?.tagName
      };
    });
    out.accessibility.startValidation = await runAxe(page, ".onboarding-shell");

    // 5. Real Gaumata Seva Forum Odisha trial journey (timing separated from network/OTP)
    const jStart = Date.now();
    await page.fill("#onboarding-campaign-name", GAUMATA_TITLE);
    await page.fill("form[data-campaign-brief] textarea", GAUMATA_GOAL);
    await page.locator("form[data-campaign-brief] .onboarding-two input").first().fill(GAUMATA_ORG);
    await page.fill("form[data-campaign-brief] input[type='tel']", "+919000000001");
    await page.fill("form[data-campaign-brief] input[type='email']", "gaumata-fixture@example.invalid");
    await page.selectOption("form[data-campaign-brief] select[autocomplete='country-name']", "India");

    // Open goals accordion & set 10,00,000 and 1,00,000
    const goalsDetails = page.locator("form[data-campaign-brief] details[data-goals]");
    await goalsDetails.locator("summary").click();
    await page.waitForTimeout(150);
    await goalsDetails.locator("input[type='number']").nth(0).fill("1000000");
    await goalsDetails.locator("input[type='number']").nth(1).fill("100000");
    const goalWords = await goalsDetails.locator(".goal-number-words").allTextContents();

    // Verify 0 active participants stays 0
    await goalsDetails.locator("input[type='number']").nth(1).fill("0");
    const zeroValue = await goalsDetails.locator("input[type='number']").nth(1).inputValue();
    await goalsDetails.locator("input[type='number']").nth(1).fill("100000");

    // Interact with TrialAuthorities section (India -> Odisha statewide)
    await page.waitForSelector(".vu-trial-auth", { timeout: 10000 });
    const trialStateSel = page.locator(".vu-trial-where select").first();
    await trialStateSel.selectOption("Odisha");
    await page.waitForTimeout(250);
    const openOfficesBtn = page.locator(".vu-trial-auth > button[aria-expanded]");
    await openOfficesBtn.click();
    await page.waitForTimeout(350);
    const authCardsCount = await page.locator(".vu-offices .vu-office").count();
    const recText = ((await page.locator(".vu-trial-auth").textContent()) || "");
    const mentionsNoSend = /sends nothing|no message/i.test(recText);
    const hasGeographyAfterOpen = [...loadedScripts].some((s) => /geography/i.test(s));

    // Screenshot of integrated TrialAuthorities + Odisha recommendations
    await page.locator(".vu-trial-auth").scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${CANDIDATE_TAG}-${BROWSER_LABEL}-odisha-authorities-1280.png`) });
    const interactionMs = Date.now() - jStart;

    out.gaumataTrialJourney = {
      userInteractionMs: interactionMs,
      under60sTarget: interactionMs < 60000,
      note: "Measures Brief + targets + Odisha authority discovery locally; excludes human typing, hosted OTP delivery & network latency.",
      goalWords,
      zeroActiveParticipantPreserved: zeroValue === "0",
      authorityCardsRendered: authCardsCount,
      mentionsNoAutoSend: mentionsNoSend,
      geographyLoadedOnlyAfterOpeningAuthorities: hasGeographyAfterOpen && !out.chunkMetrics.loadedGeographyChunk
    };
    out.accessibility.startWithOdishaAuthorities = await runAxe(page, ".onboarding-shell");

    // 6. Media accordion check (touch targets inside Copilot's campaignAIUpload.css)
    const mediaDetails = page.locator("form[data-campaign-brief] .brief-fields > details.wide");
    if (await mediaDetails.count() > 0) {
      await mediaDetails.locator("summary").click();
      await page.waitForTimeout(200);
      out.mediaStudio = await page.evaluate(() => {
        const aiBtn = document.querySelector(".vu-ai-generate");
        const fileBtn = document.querySelector(".vu-ai-drop input[type='file']");
        const docBtns = [...document.querySelectorAll(".vu-doc-actions button, .vu-banner-actions button")];
        return {
          expanded: true,
          aiBtnHeight: aiBtn ? Math.round(aiBtn.getBoundingClientRect().height) : null,
          fileInputVisible: Boolean(fileBtn),
          docActionBtnHeights: docBtns.map((b) => Math.round(b.getBoundingClientRect().height)),
          hasDeterministicTextLegend: Boolean(document.querySelector(".vu-text-layer"))
        };
      });
      await mediaDetails.locator("summary").click();
    }

    // 7. Offline guest draft persistence across reload (C09-DEF-004)
    await page.waitForTimeout(300);
    const savedBeforeReload = await page.evaluate(() => Boolean(window.sessionStorage.getItem("voiceup-onboarding-tab-draft-v2")));
    const r0 = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#onboarding-campaign-name", { timeout: 20000 });
    await page.waitForTimeout(500);
    const restoredTitle = await page.inputValue("#onboarding-campaign-name");
    const restoredGoal = await page.inputValue("form[data-campaign-brief] textarea");
    out.draftRecovery = {
      savedInSessionStorage: savedBeforeReload,
      restoreMs: Date.now() - r0,
      nameRestored: restoredTitle === GAUMATA_TITLE,
      goalRestored: restoredGoal === GAUMATA_GOAL,
      restoredTitle
    };

    // 8. Multilingual (EN, HI, OR) at 390x844
    for (const lang of ["en", "hi", "or"]) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(`.onboarding-language-bar button[lang="${lang}"]`).click();
      await page.waitForTimeout(250);
      const heading = ((await page.locator("#onboarding-title").textContent()) || "").trim();
      const overflow390 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${CANDIDATE_TAG}-${BROWSER_LABEL}-start-${lang}-390.png`) });
      out.locales[lang] = { heading, overflow390 };
    }
    await page.locator('.onboarding-language-bar button[lang="en"]').click();

    // 9. Keyboard focus trap (18 Tab steps)
    await page.setViewportSize({ width: 1280, height: 720 });
    const visited = [];
    for (let i = 0; i < 18; i++) {
      await page.keyboard.press("Tab");
      visited.push(await page.evaluate(() => {
        const el = document.activeElement;
        const modal = document.querySelector(".onboarding-shell");
        return Boolean(modal && el && modal.contains(el));
      }));
    }
    out.keyboardFocus = { steps: visited.length, allContainedInModal: visited.every(Boolean), escaped: visited.filter((x) => !x).length };

    // 10. 200% zoom (640x360 DPR 2)
    const zCtx = await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 2 });
    const zPage = await zCtx.newPage();
    await zPage.route("**/*", (r) => r.request().url().startsWith(baseUrl) ? r.continue() : r.abort());
    await zPage.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await zPage.waitForSelector("form[data-campaign-brief]", { timeout: 20000 });
    await zPage.waitForTimeout(250);
    out.zoom200 = await auditViewport(zPage, { width: 640, height: 360 });
    await zPage.screenshot({ path: path.join(SCREENSHOT_DIR, `${CANDIDATE_TAG}-${BROWSER_LABEL}-zoom200.png`) });
    await zCtx.close();

    // 11. Reduced motion
    const rmCtx = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
    const rmPage = await rmCtx.newPage();
    await rmPage.route("**/*", (r) => r.request().url().startsWith(baseUrl) ? r.continue() : r.abort());
    await rmPage.goto(`${baseUrl}/start`, { waitUntil: "domcontentloaded" });
    await rmPage.waitForSelector("form[data-campaign-brief]", { timeout: 20000 });
    await rmPage.waitForTimeout(200);
    out.reducedMotion = await rmPage.evaluate(() => ({
      prefersReducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches
    }));
    await rmCtx.close();

    await context.close();
  } finally {
    if (browser) await browser.close();
    server.close();
  }

  const outFile = path.join(EVIDENCE_DIR, `logs/e2e-${CANDIDATE_TAG}-${BROWSER_LABEL}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
  console.log(JSON.stringify({
    saved: outFile,
    candidateTag: CANDIDATE_TAG,
    browser: BROWSER_LABEL,
    overflowCount: out.responsive.filter((r) => r.hOverflow || r.modalOverflowX).length,
    desktopSingleRowAccordions: out.responsive.find((r) => r.width === 1280)?.allDetailsSingleRow,
    smallTargetViewports: out.responsive.filter((r) => r.smallTargetCount > 0).length,
    axeHome: out.accessibility.home?.violations?.length,
    axeStart: out.accessibility.startDesktop?.violations?.length,
    axeOdishaAuth: out.accessibility.startWithOdishaAuthorities?.violations?.length,
    countryHasDescribedBy: out.accessibility.validationCheck?.countryHasDescribedBy,
    draftRestored: out.draftRecovery.nameRestored && out.draftRecovery.goalRestored,
    zeroActivePreserved: out.gaumataTrialJourney.zeroActiveParticipantPreserved,
    authorityCardsRendered: out.gaumataTrialJourney.authorityCardsRendered,
    loadedGeographyOnInitialStart: out.chunkMetrics.loadedGeographyChunk,
    startLoadedJsKB: Math.round(out.chunkMetrics.startLoadedJsBytes / 1024),
    interactionMs: out.gaumataTrialJourney.userInteractionMs
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
