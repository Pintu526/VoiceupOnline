// A one-time code may reach the screen only where a campaign itself uses the "code on the screen" check, or on a developer's own machine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (file) => readFileSync(file, "utf8");

test("a published build drops a phone or e-mail code even if a server were to send one", () => {
  const backend = read("src/backend.ts");
  assert.match(backend, /developmentOtp: import\.meta\.env\.DEV \? data\.otp : undefined/);
  assert.match(backend, /developmentOtp: data\.verificationMethod === "screen_otp" \|\| !import\.meta\.env\.DEV \? undefined : returnedOtp/);
  assert.match(backend, /\.\.\.\(data\.verificationMethod === "screen_otp" \|\| import\.meta\.env\.DEV \? \{\} : \{ otp: undefined \}\)/);
  assert.match(read("src/pages/app/CoordinatorNetworkTab.tsx"), /import\.meta\.env\.DEV && result\.developmentOtp/);
});

test("the code service answers with a code only for the check on the screen, which never proves a phone number", () => {
  const service = read("supabase/functions/voiceup-otp/index.ts");
  assert.equal([...service.matchAll(/\{ otp: code \}/g)].length, 1);
  assert.match(service, /\.\.\.\(isScreenOtp\s*\? \{ otp: code \}\s*: \{\}\)/);
  assert.match(service, /phoneOwnershipVerified: !isScreenOtp && !DEV_MODE/);
});
