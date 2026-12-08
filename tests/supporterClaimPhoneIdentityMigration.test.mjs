import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { normalizeLoginIdentifier, normalizePhoneIdentifier } from "../src/universalIdentity.ts";
import { createMsg91OtpProvider } from "../supabase/functions/_shared/otpProvider.ts";
import {
  canonicalProviderPhone,
  canonicalPublicSigningPhone
} from "../supabase/functions/voiceup-public-signing/phone.ts";

const migration = readFileSync(new URL(
  "../supabase/migrations/20261208010000_supporter_claim_phone_identity.sql", import.meta.url
), "utf8").replaceAll("\r\n", "\n");

test("the four Indian spellings resolve to one country-qualified signing identity", () => {
  for (const value of ["9876543210", "09876543210", "919876543210", "+91 98765 43210"]) {
    assert.equal(canonicalPublicSigningPhone(value), "+919876543210");
  }
  for (const value of ["+915876543210", "+91987654321", "0987654321", "+91+9876543210"]) {
    assert.equal(canonicalPublicSigningPhone(value), null);
  }
});

test("explicit international and provider identifiers never take the Indian local default", () => {
  assert.equal(canonicalPublicSigningPhone("+6581234567"), "+6581234567");
  assert.equal(canonicalPublicSigningPhone("+916581234567"), "+916581234567");
  assert.equal(canonicalPublicSigningPhone("6581234567"), "+916581234567");
  assert.equal(canonicalProviderPhone("6581234567"), "+6581234567");
  assert.equal(canonicalProviderPhone("+919876543210"), "+919876543210");
  assert.notEqual(canonicalProviderPhone("9876543210"), canonicalPublicSigningPhone("9876543210"));
  assert.equal(canonicalPublicSigningPhone("12025550192"), null);
  assert.equal(canonicalPublicSigningPhone("+12025550192"), "+12025550192");
});

test("returning Indian login accepts the signing spellings without changing Auth comparisons or email", () => {
  for (const value of ["9000157421", "09000157421", "919000157421", "+919000157421"]) {
    assert.deepEqual(normalizeLoginIdentifier(value), { kind: "phone", value: "+919000157421" });
  }
  assert.deepEqual(normalizeLoginIdentifier("+6581234567"), { kind: "phone", value: "+6581234567" });
  assert.deepEqual(normalizeLoginIdentifier(" Supporter@Example.invalid "),
    { kind: "email", value: "supporter@example.invalid" });
  assert.equal(normalizePhoneIdentifier("9000157421"), "+9000157421",
    "Provider-returned bare digits must not be reinterpreted under the campaign default");
});

test("legacy OTP failure stays separate from a verified supporter's lookup failure", () => {
  const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/pages/PublicCampaignPage.tsx", import.meta.url), "utf8");
  const verify = app.slice(app.indexOf("async function verifyOtp()"), app.indexOf("async function saveVerifiedPublicDraft()"));
  assert.match(verify, /setOtpMessage\(message\);\s*return "verification_failed";/);
  assert.doesNotMatch(verify, /return "lookup_unavailable";/);
  assert.match(page, /const sent = await onSendOtp\(selectedVerificationMethod\);\s*if \(sent === false\) return;\s*setVerificationOutcome\(null\);/);
  assert.match(page, /directParticipation\s*\? copy\.directPhoneHelp\s*:\s*selectedVerificationMethod === "phone_otp" \? copy\.smsPhoneHelp : copy\.phoneHelp/);
  assert.match(page, /"phone_otp"\s*\? copy\.smsOtpHelp : copy\.otpHelp/);
});

test("phone grants are bound to newly captured, exact signing proof", () => {
  assert.match(migration, /ALTER TABLE public\.voiceup_signing_creation_provenance\s+ADD COLUMN phone_identity_hash/);
  assert.doesNotMatch(migration, /CREATE TABLE|UPDATE public\.voiceup_signing_creation_provenance/i);
  assert.match(migration, /case when left\(v_phone, 1\) = '\+' then encode\(digest\(v_phone, 'sha256'\), 'hex'\) end/);
  assert.match(migration, /select proof\.phone_identity_hash into v_phone_hash/);
  assert.match(migration, /proof\.workspace_id = v_grant\.workspace_id and proof\.campaign_id = v_grant\.campaign_id\s+and proof\.supporter_id = v_grant\.supporter_id/);
  assert.match(migration, /proof\.completed_signing_hash = v_grant\.signing_proof_hash\s+and proof\.phone_identity_hash = v_grant\.phone_hash/);
  assert.match(migration, /when btrim\(raw_phone\) ~ '\^\[1-9\]\[0-9\]\{7,14\}\$'\s+AND btrim\(raw_phone\) !~ '\^\[6-9\]/i);
  assert.match(migration, /public\.voiceup_public_signer_access_phone\(v_signer\) is distinct from v_phone/);
});

test("OTP delivery drops only the leading plus and keeps the full country-qualified digits", async () => {
  const delivered = [];
  const provider = createMsg91OtpProvider({ authKey: "fixture", widgetId: "fixture" }, async (_url, request) => {
    delivered.push(JSON.parse(request.body).identifier);
    return Response.json({ type: "success", message: "test-request" });
  });
  for (const phone of ["+6581234567", "+916581234567", "919876543210", "a+b@example.invalid"]) {
    await provider.send(phone);
  }
  assert.deepEqual(delivered, ["6581234567", "916581234567", "919876543210", "a+b@example.invalid"]);
});

test("both signing and OTP Edge entry points compile offline", () => {
  const workspace = fileURLToPath(new URL("../", import.meta.url)).replaceAll("\\", "/");
  const shim = workspace + "tests/a187105r-deno.virtual.d.ts";
  const options = {
    noEmit: true, strict: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"]
  };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, onError, create) => name === shim
    ? ts.createSourceFile(name, "declare const Deno: { env: { get(key: string): string | undefined }; serve(handler: (request: Request) => Response | Promise<Response>): void };", version)
    : getSourceFile(name, version, onError, create);
  host.resolveModuleNames = (names, containingFile) => names.map(name =>
    ts.resolveModuleName(name === "https://esm.sh/@supabase/supabase-js@2" ? "@supabase/supabase-js" : name,
      containingFile, options, ts.sys).resolvedModule
  );
  const entries = ["voiceup-public-signing", "voiceup-otp"].map(name =>
    workspace + "supabase/functions/" + name + "/index.ts"
  );
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([...entries, shim], options, host));
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: name => name, getCurrentDirectory: () => workspace, getNewLine: () => "\n"
  }));
});
