import { recoveryCheck } from "./recovery.mjs";
const env = process.env;
let receipt;
try { receipt = JSON.parse(env.VOICEUP_RECOVERY_RECEIPT ?? "null"); }
catch { console.error("Malformed recovery receipt"); process.exit(2); }
const result = recoveryCheck(receipt, {
  phase: "window", environment: "production", target: env.VOICEUP_RECOVERY_TARGET,
  commit: env.VOICEUP_RECOVERY_COMMIT, scope: env.VOICEUP_CHANGE_SCOPE,
  expectedSha256: env.VOICEUP_RECOVERY_SHA256
});
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
