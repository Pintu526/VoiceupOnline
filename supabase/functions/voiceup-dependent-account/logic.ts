export const INTERNAL_AUTH_DOMAIN = "cp1-auth.internal.invalid";

export function normalizeDependentChosenId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return /^[a-z][a-z0-9._-]{3,31}$/.test(normalized) ? normalized : null;
}

export function normalizePermanentAccountId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(normalized)
    ? normalized
    : null;
}

export function validDependentPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

// GoTrue remains the only password verifier and session issuer. The keyed
// transform prevents a disclosed implementation alias from becoming a direct
// password-grant bypass. No password or derived credential is stored by VoiceUp.
export async function deriveDependentProviderPassword(
  accountId: string,
  password: string,
  pepper: string
): Promise<string> {
  const normalizedAccountId = normalizePermanentAccountId(accountId);
  if (!normalizedAccountId || !validDependentPassword(password) || pepper.length < 32) {
    throw new Error("dependent_credential_unavailable");
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`voiceup-dependent-password-v1\0${normalizedAccountId}\0${password}`)
  );
  return `Vu1!${base64Url(new Uint8Array(signature))}`;
}

export function internalAliasForAccount(accountId: string): string {
  const normalized = normalizePermanentAccountId(accountId);
  if (!normalized) throw new Error("dependent_account_id_invalid");
  return `d-${normalized}@${INTERNAL_AUTH_DOMAIN}`;
}
