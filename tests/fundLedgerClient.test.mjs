import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadFundClient(overrides = {}) {
  const source = readFileSync(new URL("../src/businessOs/fundLedgerClient.ts", import.meta.url), "utf8");
  const transpiled = ts.transpileModule(source.replace("import.meta", "({ env: {} })"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText;
  const ctx = vm.createContext({
    exports: {},
    crypto: globalThis.crypto,
    Intl: globalThis.Intl,
    require(specifier) {
      if (specifier.includes("backend")) return { getCurrentWorkspaceId: () => overrides.workspaceId ?? "ws-test" };
      if (specifier.includes("voiceupSupabaseClient")) return { getVoiceupSupabaseClient: () => overrides.client ?? {} };
      throw new Error(`unexpected_import:${specifier}`);
    }
  });
  vm.runInContext(transpiled, ctx);
  return ctx.exports;
}

test("inrInputToPaise converts exact INR strings without floating-point drift", () => {
  const { inrInputToPaise, paiseToInr } = loadFundClient();
  assert.equal(inrInputToPaise("0"), 0);
  assert.equal(inrInputToPaise("100"), 10000);
  assert.equal(inrInputToPaise("1234.56"), 123456);
  assert.equal(inrInputToPaise("450.25"), 45025);
  assert.equal(inrInputToPaise("19.9"), 1990);
  assert.equal(inrInputToPaise(1234.56) - inrInputToPaise(450.25), 78431);
  assert.equal(paiseToInr(78431), 784.31);
});

test("inrInputToPaise rejects negative, malformed, and sub-paise inputs", () => {
  const { inrInputToPaise } = loadFundClient();
  assert.equal(inrInputToPaise(""), null);
  assert.equal(inrInputToPaise("-10"), null);
  assert.equal(inrInputToPaise("10.123"), null);
  assert.equal(inrInputToPaise("abc"), null);
  assert.equal(inrInputToPaise("1000000000000"), null);
});

test("makeFundIdempotencyKey returns unique prefixed keys of valid server length", () => {
  const { makeFundIdempotencyKey } = loadFundClient();
  const a = makeFundIdempotencyKey("entry");
  const b = makeFundIdempotencyKey("entry");
  assert.ok(a.startsWith("entry-"));
  assert.ok(a.length >= 8 && a.length <= 160);
  assert.notEqual(a, b);
});
