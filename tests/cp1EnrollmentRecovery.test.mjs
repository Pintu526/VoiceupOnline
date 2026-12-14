import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as continuation from "../src/supporterEnrollmentContinuation.ts";

const person = { id: "permanent-owner", email: "owner@example.invalid", primaryIdentifier: "owner@example.invalid", primaryIdentifierKind: "email" };

// Execute the real component and its event handlers with deterministic React
// hook scheduling. Provider behavior is explicitly simulated, not certified.
function enrollment({ resume = { identity: person, fresh: true }, onAuthenticated = async () => {}, continuationState = null, ...overrides } = {}) {
  const hooks = [];
  let cursor = 0;
  const calls = [];
  const hints = [];
  const auth = {
    getCurrentSupporterIdentity: async () => person,
    finalizeUniversalSupporterPassword: async () => { calls.push("password"); },
    requestSupporterIdentifierOtp: async () => { calls.push("resend"); },
    verifySupporterIdentifierOtp: async () => person,
    getUniversalSupporterEnrollmentStatus: async () => "password_required",
    ...overrides
  };
  const useState = (initial) => {
    const index = cursor++;
    if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial;
    return [hooks[index], (next) => { hooks[index] = typeof next === "function" ? next(hooks[index]) : next; }];
  };
  const useRef = (initial) => {
    const index = cursor++;
    if (!(index in hooks)) hooks[index] = { current: initial };
    return hooks[index];
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const context = vm.createContext({ exports: {}, require(name) {
    if (name === "react") return { useState, useRef };
    if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "fragment" };
    if (name.includes("useTranslation")) return { useTranslation: () => ({ t: (key) => key }) };
    if (name.includes("supporterAuth")) return auth;
    if (name.includes("supporterEnrollmentContinuation")) return { ...continuation,
      readSupporterEnrollmentContinuation: () => continuationState,
      saveSupporterEnrollmentContinuation: hint => hints.push(hint),
      clearSupporterEnrollmentContinuation: () => hints.push("cleared") };
    if (name.includes("PasswordField")) return { PasswordField: "password-field" };
    throw new Error(`Unexpected dependency ${name}`);
  } });
  const source = readFileSync(new URL("../src/components/SupporterEnrollmentForm.tsx", import.meta.url), "utf8");
  vm.runInContext(ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX
  } }).outputText, context);
  const render = () => { cursor = 0; return context.exports.SupporterEnrollmentForm({ returnPath: "/login", resume, onAuthenticated }); };
  const nodes = () => {
    const result = [];
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== "object") return;
      result.push(node); visit(node.props?.children);
    }
    visit(render()); return result;
  };
  return {
    calls, hints, nodes,
    submit: () => render().props.onSubmit({ preventDefault() {} }),
    setPasswords() { nodes().filter((node) => node.type === "password-field").forEach((node) => node.props.onChange({ target: { value: "new-secure-password" } })); }
  };
}

test("failed ownership/routing handoff retries without repeating successful password activation", async () => {
  let handoffs = 0;
  const form = enrollment({ onAuthenticated: async () => { if (++handoffs === 1) throw new Error("routing unavailable"); } });
  form.setPasswords();
  await form.submit();
  assert.deepEqual(form.calls, ["password"]);
  assert.equal(form.nodes().some((node) => node.type === "password-field"), false);
  assert.equal(form.nodes().find((node) => node.props?.type === "submit").props.disabled, false);
  await form.submit();
  assert.equal(handoffs, 2);
  assert.deepEqual(form.calls, ["password"]);
  assert.equal(form.nodes().find((node) => node.props?.type === "submit").props.disabled, true);
});

test("account switching blocks ownership callback even after password activation", async () => {
  let handoffs = 0;
  const form = enrollment({ getCurrentSupporterIdentity: async () => ({ ...person, id: "other-account" }),
    onAuthenticated: async () => { handoffs++; } });
  form.setPasswords();
  await form.submit();
  assert.equal(handoffs, 0);
  assert.equal(form.nodes().find((node) => node.props?.type === "submit").props.disabled, false);
});

test("refresh of a pending enrollment requires fresh OTP and expired codes remain recoverable", async () => {
  const form = enrollment({ resume: { identity: person, fresh: false },
    verifySupporterIdentifierOtp: async () => { throw new Error("expired OTP"); } });
  assert.equal(form.nodes().some((node) => node.type === "password-field"), false);
  await form.submit();
  assert.deepEqual(form.calls, []);
  const resend = form.nodes().find((node) => node.type === "button" && node.props.children === "account.enrollment.resendCode");
  await resend.props.onClick();
  assert.deepEqual(form.calls, ["resend"]);
  assert.equal(form.nodes().some((node) => node.props?.autoComplete === "one-time-code"), true);
});

test("resumed enrollment cannot adopt another principal returned by OTP verification", async () => {
  const form = enrollment({ resume: { identity: person, fresh: false },
    verifySupporterIdentifierOtp: async () => ({ ...person, id: "other" }) });
  await form.submit();
  assert.equal(form.nodes().some((node) => node.type === "password-field"), false);
  assert.deepEqual(form.calls, []);
});

test("email and mobile availability default selected and disabled identifiers are not enrolled", async () => {
  const requests = [];
  const form = enrollment({ resume: null, beginUniversalSupporterEnrollment: async input => { requests.push(input); } });
  assert.deepEqual(form.nodes().filter(node => node.props.type === "checkbox").map(node => node.props.checked), [true, true]);
  form.nodes().find(node => node.props.autoComplete === "name").props.onChange({ target: { value: "Owner" } });
  form.nodes().find(node => node.props.type === "email").props.onChange({ target: { value: "owner@example.invalid" } });
  form.nodes().find(node => node.props.type === "tel").props.onChange({ target: { value: "+919876543210" } });
  form.nodes().filter(node => node.props.type === "checkbox")[0].props.onChange({ target: { checked: false } });
  assert.equal(form.nodes().find(node => node.props.type === "email").props.disabled, true);
  await form.submit();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].enableEmailLogin, false);
  assert.equal(requests[0].email, "");
  assert.equal(requests[0].enablePhoneLogin, true);
  assert.equal(requests[0].activationChannels[0], "sms");
});

test("refresh after password activation recovers the second identifier only after a fresh primary OTP", async () => {
  let handoffs = 0;
  const form = enrollment({ resume: { identity: person, fresh: false },
    continuationState: { primary: person.email, secondary: "+6581234567", authUserId: person.id },
    getUniversalSupporterEnrollmentStatus: async () => "existing_account_authenticated",
    requestSecondarySupporterIdentifier: async (identifier, id) => { assert.equal(identifier, "+6581234567"); assert.equal(id, person.id); return "verification_required"; },
    verifySecondarySupporterIdentifier: async (identifier, _, id) => { assert.equal(identifier, "+6581234567"); assert.equal(id, person.id); },
    onAuthenticated: async () => { handoffs++; } });
  assert.equal(form.nodes().some(node => node.type === "password-field"), false);
  assert.equal(form.hints.length, 0, "reading a continuation does not verify any identifier");
  await form.submit(); // fresh primary verification
  assert.equal(form.hints[0].authUserId, person.id);
  assert.equal(form.hints[0].secondary, "+6581234567");
  await form.submit(); // request second ID code
  assert.equal(handoffs, 0);
  await form.submit(); // verify second ID and handoff
  assert.equal(handoffs, 1);
  assert.equal(form.calls.includes("password"), false, "refresh must never reset an existing password");
  assert.equal(form.hints.at(-1), "cleared");
});
