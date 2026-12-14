import { normalizeLoginIdentifier } from "./universalIdentity.ts";

const KEY = "voiceup.account-enrollment-continuation.v1";
const TTL = 30 * 60 * 1000;
type ContinuationStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export interface SupporterEnrollmentContinuation {
  version: 1;
  primary: string;
  secondary: string;
  authUserId?: string;
  expiresAt: number;
}
function browserStorage(): ContinuationStorage | undefined {
  try { return typeof window === "undefined" ? undefined : window.sessionStorage; } catch { return undefined; }
}
export function clearSupporterEnrollmentContinuation(storage = browserStorage()): void {
  try { storage?.removeItem(KEY); } catch { /* Storage is an optional UX hint, never authority. */ }
}
export function readSupporterEnrollmentContinuation(
  expectedAuthUserId?: string, storage = browserStorage(), now = Date.now()
): SupporterEnrollmentContinuation | null {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw || raw.length > 2048) { if (raw) clearSupporterEnrollmentContinuation(storage); return null; }
    const value = JSON.parse(raw);
    const primary = typeof value.primary === "string" ? normalizeLoginIdentifier(value.primary) : null;
    const secondary = typeof value.secondary === "string" && value.secondary ? normalizeLoginIdentifier(value.secondary) : null;
    if (value.version !== 1 || !primary || primary.kind === "chosen_user_id" ||
        (value.secondary !== "" && (!secondary || secondary.kind === "chosen_user_id" || secondary.kind === primary.kind)) ||
        typeof value.expiresAt !== "number" || !Number.isFinite(value.expiresAt) ||
        value.expiresAt <= now || value.expiresAt > now + TTL ||
        (value.authUserId !== undefined && (typeof value.authUserId !== "string" || !value.authUserId || value.authUserId.length > 128)) ||
        (expectedAuthUserId && value.authUserId && value.authUserId !== expectedAuthUserId)) {
      clearSupporterEnrollmentContinuation(storage); return null;
    }
    // Return only the allowlisted hint. Never restore a password, OTP, session,
    // ownership grant, completed stage or authorization from browser storage.
    return { version: 1, primary: primary.value, secondary: secondary?.value ?? "",
      ...(value.authUserId ? { authUserId: value.authUserId } : {}), expiresAt: value.expiresAt };
  } catch { clearSupporterEnrollmentContinuation(storage); return null; }
}
export function saveSupporterEnrollmentContinuation(
  input: { primary: string; secondary?: string; authUserId?: string }, storage = browserStorage(), now = Date.now()
): void {
  try {
    const value = { version: 1, primary: input.primary, secondary: input.secondary ?? "",
      ...(input.authUserId ? { authUserId: input.authUserId } : {}), expiresAt: now + TTL };
    storage?.setItem(KEY, JSON.stringify(value));
    readSupporterEnrollmentContinuation(input.authUserId, storage, now);
  } catch { /* Private mode/full storage must not block enrollment. */ }
}
