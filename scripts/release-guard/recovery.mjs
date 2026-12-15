import { createHash } from "node:crypto";

const sha = /^[a-f0-9]{64}$/;
const validHash = v => typeof v === "string" && sha.test(v) && !/^0+$/.test(v);
const text = v => typeof v === "string" && !!v.trim();
const iso = v => text(v) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v) ? Date.parse(v) : NaN;
export const receiptHash = receipt => createHash("sha256").update(JSON.stringify(receipt)).digest("hex");

// An independent reviewer pins the receipt digest outside the supplied document.
// No provider plan, location or platform identity grants deployment authority.
export function recoveryCheck(receipt, expected, now = Date.now()) {
  const issues = [];
  const need = (ok, code) => { if (!ok) issues.push(code); };
  const r = receipt ?? {};
  const prod = expected.environment === "production";
  const window = expected.phase === "window";
  need(["development", "production"].includes(expected.environment) &&
    (window || expected.phase === "rehearsal"), "context");
  need(validHash(expected.expectedSha256) && receiptHash(r) === expected.expectedSha256, "digest");
  need(r.version === 1 && r.environment === expected.environment && text(expected.target) &&
    r.target === expected.target && text(expected.scope) && r.scope === expected.scope &&
    typeof expected.commit === "string" && /^[a-f0-9]{40}$/.test(expected.commit) &&
    r.commit === expected.commit, "binding");
  need(text(r.operator) && text(r.method) && Array.isArray(r.residualRisks) &&
    r.residualRisks.every(text) && r.unresolvedCriticalRisks === 0, "review");
  const point = iso(r.capturedAt), verified = iso(r.verifiedAt);
  need(point <= verified && verified <= now, "chronology");
  const proofs = ["encryptedManifest", "keyRecovery", "isolatedRestore", "dataAndLedger",
    "permissionsAndIsolation", "objectRecovery", "runtimeRollback", "postCaptureActivityGuard"];
  if (prod) proofs.push("independentCopy", "keyContinuity", "rpoRtoDrill",
    "effectiveAccessParity", "cutoverAndFailback", "independentReview");
  if (window) {
    proofs.push("writeFence", "liveContinuity", "operatorAuthority", "rollbackDecision");
    need(iso(r.frozenAt) <= point && verified <= iso(r.reviewedAt) &&
      iso(r.reviewedAt) <= now && now < iso(r.expiresAt), "change-window");
    need(r.writersPaused === true && r.deliveryPaused === true && r.driftDetected === false, "write-fence");
  }
  for (const key of proofs) need(validHash(r.evidence?.[key]), "proof:" + key);
  return { ok: issues.length === 0, phase: expected.phase, issues };
}
