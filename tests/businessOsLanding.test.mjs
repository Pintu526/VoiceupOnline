import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { civicInkText } from "../src/pages/civicInkCopy.ts";

const landing = fs.readFileSync("src/pages/MarketingHomePage.tsx", "utf8");
const sections = fs.readFileSync("src/pages/BusinessOsLandingSections.tsx", "utf8");
const applicationsSource = fs.readFileSync("src/pages/marketingApplications.ts", "utf8");
const styles = fs.readFileSync("src/styles.css", "utf8");
const english = JSON.parse(fs.readFileSync("src/i18n/locales/en.json", "utf8"));

test("landing hero is Business OS focused and contains no campaign proof copy", () => {
  assert.equal(english.landing.businessOs.hero.title, "VoiceUp Business OS");
  assert.equal(english.landing.businessOs.hero.tagline, "One Business Operating Suite.");
  assert.deepEqual(Object.values(english.landing.businessOs.hero.lines), [
    "Organise teams.",
    "Launch applications.",
    "Operate organizations.",
    "Create measurable impact."
  ]);
  assert.deepEqual(Object.keys(english.landing.businessOs.hero.cards), ["applications", "ai", "enterprise", "modular"]);
  assert.doesNotMatch(landing, /hero-proof-strip|speedValue|viralValue/);
});

test("Business OS lifecycle includes every expandable stage and capability", () => {
  const expectedStages = {
    organise: ["teams", "roles", "coordinatorNetwork", "organizationSetup"],
    plan: ["campaigns", "projects", "events", "missions", "aiPlanning"],
    act: ["execute", "volunteers", "tasks", "mobileWorkforce", "offlineOperations"],
    fund: ["donations", "membership", "marketplace", "commerce", "subscriptions"],
    prove: ["transparency", "evidence", "reports", "analytics", "auditTrail"],
    grow: ["crm", "referrals", "recognition", "rewards", "communication", "aiInsights"]
  };
  for (const [stage, items] of Object.entries(expectedStages)) {
    assert.match(sections, new RegExp(`key: \\"${stage}\\"`));
    for (const item of items) assert.match(sections, new RegExp(`\\"${item}\\"`));
  }
  assert.match(sections, /landing\.businessOs\.lifecycle\.stages\.\$\{key\}/);
  assert.match(sections, /aria-expanded=\{expanded\}/);
  assert.match(sections, /<AnimatePresence initial=\{false\}>/);
});

function mountCarousel(reducedMotion = false) {
  const cells = [];
  const frames = new Map();
  let now = 0;
  let frameId = 0;
  let cursor = 0;
  const effects = [];
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = initial;
      return [cells[index], (next) => { cells[index] = typeof next === "function" ? next(cells[index]) : next; }];
    },
    useRef(initial) {
      const index = cursor++;
      return cells[index] ??= { current: initial };
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const previous = cells[index];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        effects.push(() => { previous?.cleanup?.(); cells[index] = { deps, cleanup: effect() }; });
      }
    }
  };
  const jsx = (type, props) => ({ type, props });
  const context = {
    exports: {},
    performance: { now: () => now },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    require(name) {
      if (name === "react") return react;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
      if (name === "framer-motion") return { useReducedMotion: () => reducedMotion, motion: { article: "article" }, AnimatePresence: "animation" };
      if (name === "lucide-react") return {};
      if (name === "../i18n") return { useTranslation: () => ({ language: "en" }) };
      if (name === "./civicInkCopy") return { civicInkText };
      throw new Error("Unexpected import: " + name);
    }
  };
  vm.runInNewContext(ts.transpileModule(sections, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
  }).outputText, context);
  const calls = [];
  const actions = {
    onOrganise: (key) => calls.push(["organise", key]),
    onLearnMore: (key) => calls.push(["learnMore", key]),
    onStart: (key) => calls.push(["start", key])
  };
  const progress = { style: {} };
  const focusHistory = [];
  function render() {
    cursor = 0;
    const tree = context.exports.BusinessApplicationCarousel({
      t: (key) => key,
      applications: ["campaign", "goudhan", "third"].map((key) => ({ key, name: key, status: "LIVE", enabled: true })),
      ...actions
    });
    const nodes = [];
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node?.props) return;
      nodes.push(node);
      if (node.type === "span" && node.props.ref) node.props.ref.current = progress;
      if (node.type === "button" && node.props.role === "tab" && node.props.ref) {
        node.props.ref({ focus: () => focusHistory.push(node.props.id) });
      }
      walk(node.props.children);
    }
    walk(tree);
    for (const effect of effects.splice(0)) effect();
    return nodes;
  }
  function advance(ms) {
    now += ms;
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback(now);
    }
    render();
  }
  return {
    advance, calls, progress, render, focusHistory,
    slide: () => render().find((node) => node.type === "h3").props.children,
    region: () => render().find((node) => node.props["aria-roledescription"] === "carousel").props,
    toggle: () => render().find((node) => node.props.className?.includes("civic-carousel-toggle"))
  };
}

test("application carousel advances at five seconds and resumes from saved progress", () => {
  const carousel = mountCarousel();
  assert.equal(carousel.slide(), "campaign");
  carousel.advance(2000);
  assert.equal(carousel.progress.style.transform, "scaleX(0.4)");
  carousel.toggle().props.onClick();
  carousel.render();
  carousel.advance(9000);
  assert.equal(carousel.slide(), "campaign");
  assert.equal(carousel.progress.style.transform, "scaleX(0.4)");
  carousel.toggle().props.onClick();
  carousel.render();
  carousel.advance(2999);
  assert.equal(carousel.slide(), "campaign");
  carousel.advance(1);
  assert.equal(carousel.slide(), "goudhan");
});

test("carousel pause reasons are independent and keyboard, swipe and product actions still work", () => {
  const carousel = mountCarousel();
  carousel.region().onMouseEnter();
  carousel.region().onFocusCapture();
  carousel.region().onMouseLeave();
  carousel.render();
  carousel.advance(6000);
  assert.equal(carousel.slide(), "campaign");
  carousel.region().onKeyDown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(carousel.slide(), "goudhan");
  carousel.region().onBlurCapture({ currentTarget: { contains: () => false } });
  carousel.region().onTouchStart({ touches: [{ clientX: 130 }] });
  carousel.render();
  carousel.advance(6000);
  assert.equal(carousel.slide(), "goudhan");
  carousel.region().onTouchEnd({ changedTouches: [{ clientX: 54 }] });
  assert.equal(carousel.slide(), "third");
  for (const action of ["organise", "learnMore", "start"]) {
    const button = carousel.render().find((node) => node.type === "button" && node.props.children === "landing.businessOs.carousel.actions." + action);
    assert.ok(button);
    button.props.onClick();
  }
  assert.deepEqual(carousel.calls, [["organise", "third"], ["learnMore", "third"], ["start", "third"]]);
});

test("reduced-motion carousel keeps manual navigation and disables autoplay and progress control", () => {
  const carousel = mountCarousel(true);
  assert.equal(carousel.toggle(), undefined);
  carousel.advance(6000);
  assert.equal(carousel.slide(), "campaign");
  carousel.region().onKeyDown({ key: "ArrowRight", preventDefault() {} });
  assert.equal(carousel.slide(), "goudhan");
});

test("carousel tabs move keyboard focus and selection together without another tab stop", () => {
  const carousel = mountCarousel(true);
  const tabs = () => carousel.render().filter((node) => node.props.role === "tab");
  const press = (key) => carousel.render().find((node) => node.props.role === "tablist").props
    .onKeyDown({ key, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(tabs().map((tab) => tab.props.tabIndex), [0, -1, -1]);
  press("End");
  assert.equal(carousel.slide(), "third");
  assert.equal(carousel.focusHistory.at(-1), "business-application-tab-third");
  assert.deepEqual(tabs().map((tab) => tab.props.tabIndex), [-1, -1, 0]);
  press("ArrowRight");
  assert.equal(carousel.slide(), "campaign");
  assert.equal(carousel.focusHistory.at(-1), "business-application-tab-campaign");
});


test("landing lists the six approved applications with portfolio statuses", () => {
  const expected = {
    campaign: ["Campaign", "Collective Action & Crowd Movement Management"],
    goudhan: ["Goudhan", "Cow Economy Marketplace"],
    panditOnline: ["PanditOnline", "Professional Religious Services"],
    teachToday: ["TeachToday", "Education Platform"],
    homeNurseHub: ["Home Nurse Hub", "Healthcare Services"],
    cateringHub: ["Catering Hub", "Food & Event Services"]
  };
  for (const [key, [name, description]] of Object.entries(expected)) {
    assert.equal(english.landing.saas.apps[key].name, name);
    assert.equal(english.landing.saas.apps[key].description, description);
    assert.match(applicationsSource, new RegExp(`key: \\"${key}\\"`));
  }
  assert.match(landing, /application\.key === "voiceup"/);
  const directory = fs.readFileSync("src/pages/site/DirectoryPage.tsx", "utf8");
  assert.match(directory, /!\["voiceup",\s*"campaign"\]\.includes\(app\.key\)/);
  assert.match(applicationsSource, /status: "LIVE"/);
  assert.match(applicationsSource, /status: "IN PROGRESS"/);
  assert.match(applicationsSource, /status: "COMING SOON"/);
});

test("shared platform services and responsive landing styles are complete", () => {
  assert.equal(Object.keys(english.landing.businessOs.services.items).length, 12);
  assert.match(sections, /const platformServices:/);
  assert.match(styles, /\.business-platform-service-grid\s*\{[^}]*repeat\(4,/s);
  assert.match(styles, /@media \(max-width: 700px\)/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
});

test("existing landing application routes remain wired", () => {
  for (const route of ["/applications", "/applications/${applicationKey}/team", "/applications/${applicationKey}/act"]) {
    assert.match(landing, new RegExp(route.replace(/[${}]/g, "\\$&")));
  }
  assert.match(landing, /<MarketingApplicationGateways/);
  assert.match(landing, /<OnboardingWizard/);
});
