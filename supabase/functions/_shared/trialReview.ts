import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../../../src/businessOs/geography/IndiaAdministrativeHierarchy.ts";

export function validTrialTargets(d: Record<string, unknown>) {
  const integer = (n: unknown, min: number) => typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= 1000000;
  return integer(d.supporterGoal, 25) && integer(d.activeParticipantGoal, 0)
    && (d.trialState === "" || (["India","IN"].includes(String(d.country)) &&
      INDIA_STATE_AND_UNION_TERRITORY_NAMES.some(s => s === d.trialState)));
}

const bytes = new TextEncoder();
export async function reviewSignature(secret: string, principal: string, draft: Record<string, unknown>, revision: unknown, expiry: number, signature?: string) {
  if (!secret) throw new Error("Review signing unavailable");
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign","verify"]);
  const message = bytes.encode(JSON.stringify(["voiceup/trial-review/v1",principal,expiry,
    draft.email,draft.mobileNumber,draft.otpChannel,draft.language,revision]));
  if (signature !== undefined) {
    if (!Number.isSafeInteger(expiry) || expiry <= Date.now() || typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature)) return false;
    return crypto.subtle.verify("HMAC", key, Uint8Array.from(signature.match(/../g)!, x => parseInt(x,16)), message);
  }
  const mac = await crypto.subtle.sign("HMAC", key, message);
  return Array.from(new Uint8Array(mac), x => x.toString(16).padStart(2,"0")).join("");
}
