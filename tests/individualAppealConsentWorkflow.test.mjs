import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { buildIndividualAppealLetter } from "../src/businessOs/individualAppeal.ts";

const review = {
  recipientId: "office", recipient: { name: "District office", department: "Public Works", position: "Officer" },
  campaignTitle: "Safer roads", appeal: "Repair the footpath", locale: "en", consentVersion: "individual-letter-v1"
};
const scope = { campaignId: "campaign", supporterId: "supporter" };
const flush = () => new Promise(setImmediate);
const transpile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
}).outputText;
const componentSource = transpile("../src/components/IndividualAppealConsent.tsx");
const serviceSource = transpile("../src/businessOs/individualAppealConsent.ts");

function view(manage) {
  let cursor = 0;
  let invalidate;
  let input = review;
  let sequence = 0;
  const cells = [];
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = initial;
      return [cells[index], value => { cells[index] = typeof value === "function" ? value(cells[index]) : value; }];
    },
    useRef(initial) { const index = cursor++; return cells[index] ??= { current: initial }; },
    useEffect(effect) { const index = cursor++; if (!(index in cells)) cells[index] = effect(); }
  };
  const context = vm.createContext({
    exports: {}, crypto: { randomUUID: () => "request-" + ++sequence },
    require(name) {
      if (name === "react") return react;
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name.includes("useTranslation")) return { useTranslation: () => ({ t: key => key }) };
      if (name.includes("individualAppealConsent")) return { manageIndividualAppeal: manage };
      if (name.includes("individualAppeal")) return { buildIndividualAppealLetter };
      if (name.includes("backend")) return { subscribeWorkspaceEditingContextInvalidation: fn => { invalidate = fn; return () => {}; } };
      throw new Error(name);
    }
  });
  vm.runInContext(componentSource, context);
  function nodes() {
    cursor = 0;
    const all = [];
    const visit = node => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== "object") return;
      all.push(node);
      visit(node.props.children);
    };
    visit(context.exports.IndividualAppealConsent({ scope, review: input }));
    return all;
  }
  return {
    nodes,
    button: key => nodes().find(node => node.type === "button" && node.props.children === "individualAppeal." + key),
    accept: () => nodes().find(node => node.props.type === "checkbox").props.onChange({ target: { checked: true } }),
    setReview: value => { input = value; },
    invalidate: reason => invalidate(reason)
  };
}

test("owner must load history and explicitly consent to the exact reviewed wording before saving", async () => {
  const calls = [];
  const ui = view(async (_scope, action) => {
    calls.push(action);
    if (action.action === "list") return [];
    return { ...action.review, id: "saved", consentedAt: "2026-12-13", withdrawnAt: null };
  });
  assert.equal(ui.button("saveConsent"), undefined);
  ui.button("loadHistory").props.onClick();
  await flush();
  assert.equal(ui.button("saveConsent").props.disabled, true);
  ui.accept();
  ui.setReview({ ...review, appeal: "Changed wording" });
  assert.equal(ui.button("saveConsent").props.disabled, true);
  ui.accept();
  ui.button("saveConsent").props.onClick();
  await flush();
  assert.equal(calls[1].review.appeal, "Changed wording");
  assert.equal(calls[1].action, "consent");
  assert.equal(ui.button("saveConsent"), undefined);
  assert.ok(ui.button("withdraw"));
});

test("submission is explicitly self-reported and withdrawal retains the stored submission date", async () => {
  const initial = { ...review, id: "stored", consentedAt: "2026-12-13", withdrawnAt: null };
  const calls = [];
  const ui = view(async (_scope, action) => {
    calls.push(action.action);
    if (action.action === "list") return [initial];
    return { ...initial, selfReportedSubmittedAt: "2026-12-14", withdrawnAt: action.action === "withdraw" ? "2026-12-15" : null };
  });
  ui.button("loadHistory").props.onClick();
  await flush();
  assert.ok(ui.button("reportSubmission"));
  ui.button("reportSubmission").props.onClick();
  await flush();
  assert.ok(ui.nodes().some(node => Array.isArray(node.props.children) && node.props.children.includes("individualAppeal.submittedBySupporter")));
  ui.button("withdraw").props.onClick();
  await flush();
  assert.equal(ui.button("withdraw"), undefined);
  assert.deepEqual(calls, ["list", "report_submission", "withdraw"]);
  assert.ok(ui.nodes().some(node => node.type === "time" && node.props.dateTime === "2026-12-14"));
});

test("auth changes clear history and ignore an in-flight previous-account response", async () => {
  let complete;
  const ui = view(() => new Promise(resolve => { complete = resolve; }));
  ui.button("loadHistory").props.onClick();
  ui.invalidate("authentication_changed");
  complete([{ ...review, id: "private-record", consentedAt: "2026-12-13", withdrawnAt: null }]);
  await flush();
  assert.equal(ui.button("withdraw"), undefined);
  assert.equal(ui.button("saveConsent"), undefined);
});

test("the actual consent service binds every RPC to the principal and withholds switched-account results", async () => {
  let actor = "A";
  let rpcArgs;
  const context = vm.createContext({
    exports: {},
    require() {
      return {
        getCurrentSupporterIdentity: async () => ({ id: actor }),
        getSupporterAuthClient: () => ({
          rpc: async (name, args) => {
            assert.equal(name, "voiceup_manage_individual_appeal");
            rpcArgs = args;
            actor = "B";
            return { data: [] };
          }
        })
      };
    }
  });
  vm.runInContext(serviceSource, context);
  await assert.rejects(context.exports.manageIndividualAppeal(scope, { action: "list" }), /individual_appeal_denied/);
  assert.equal(rpcArgs.p_expected_user_id, "A");
  assert.equal(rpcArgs.p_campaign_id, scope.campaignId);
  assert.equal(rpcArgs.p_supporter_id, scope.supporterId);
  assert.ok(!("p_workspace_id" in rpcArgs));
});
