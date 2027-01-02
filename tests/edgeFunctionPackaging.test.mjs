// The packager of Edge functions uploads every file a function reaches, type-only imports included, and reads each name as it is
// written. A directory ends with EISDIR, a name without ".ts" is not found. Both stopped the trial functions once.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const functions = fs.readdirSync("supabase/functions").filter(name => fs.existsSync(`supabase/functions/${name}/index.ts`));
/** Every module name in a file as the compiler reads it: import, export … from, import("…") in code and in types. */
function namesIn(file) {
  const found = [], source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  (function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) found.push(node.moduleSpecifier.text);
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) found.push(node.argument.literal.text);
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) found.push(node.arguments[0].text);
    ts.forEachChild(node, visit);
  })(source);
  return found;
}
export function reach(entry) {
  const seen = new Set(), broken = [];
  (function walk(file) {
    if (seen.has(file)) return;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) return;
    for (const name of namesIn(file)) {
      if (!name.startsWith(".")) { if (!/^(?:https:|npm:|jsr:|node:)/.test(name)) broken.push(`${file} -> ${name} (bare name)`); continue; }
      const target = path.posix.join(path.posix.dirname(file), name);
      if (!fs.existsSync(target)) broken.push(`${file} -> ${name} (no such file)`);
      else if (!fs.statSync(target).isFile()) broken.push(`${file} -> ${name} (a directory)`);
      else walk(target);
    }
  })(entry);
  return { files: [...seen], broken };
}

test("every Edge function can be packaged: each import names one existing file", () => {
  assert.ok(functions.length >= 30);
  for (const name of functions) assert.deepEqual(reach(`supabase/functions/${name}/index.ts`).broken, [], name);
});

test("no Edge function reaches the browser's type barrel or a screen", () => {
  for (const name of functions) for (const file of reach(`supabase/functions/${name}/index.ts`).files) {
    assert.notEqual(file, "src/types.ts", `${name} must take shared contracts from src/contracts`);
    assert.doesNotMatch(file, /\.tsx$/, name);
  }
});

test("the shared contracts keep one definition, and the trial functions keep theirs", () => {
  const types = fs.readFileSync("src/types.ts", "utf8");
  assert.match(types, /export type \{ AuthorityRule, AuthorityTargetLevel, CampaignCategory \} from "\.\/contracts\/authority\.ts";/);
  assert.doesNotMatch(types, /interface AuthorityRule|type CampaignCategory =/);
  const { files } = reach("supabase/functions/voiceup-trial-review/index.ts");
  for (const needed of ["supabase/functions/voiceup-trial-onboarding/index.ts", "src/contracts/authority.ts", "src/campaignStudio/trialAuthorities.ts", "src/campaignStudio/media.ts"]) assert.ok(files.includes(needed), needed);
});
