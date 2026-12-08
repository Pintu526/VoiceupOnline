/**
 * Signing-scoped equivalent of public.voiceup_normalize_public_phone(text).
 *
 * Explicit international input takes precedence over the Indian local default.
 * Unqualified historical comparison keys are never ownership evidence.
 */
export function normalizePublicSigningPhone(rawPhone: string | null | undefined): string | null {
  // PostgreSQL btrim(text) removes ASCII spaces by default, not all JS whitespace.
  const trimmed = (rawPhone ?? "").replace(/^ +| +$/g, "");
  const digits = trimmed.replace(/[^0-9]/g, "");

  if (!/^\+?[0-9][0-9 ().-]*$/.test(trimmed)) return null;
  if (trimmed.startsWith("+")) return canonicalProviderPhone(digits);
  if (/^0[6-9][0-9]{9}$/.test(digits)) return "+91" + digits.slice(1);
  if (/^91[6-9][0-9]{9}$/.test(digits)) return "+" + digits;
  if (/^[6-9][0-9]{9}$/.test(digits)) return "+91" + digits;
  if (/^[0-9]{8,15}$/.test(digits)) return digits;
  return null;
}

export function canonicalPublicSigningPhone(rawPhone: string | null | undefined): string | null {
  const key = normalizePublicSigningPhone(rawPhone);
  return key?.startsWith("+") ? key : null;
}

// The provider returns country-qualified digits, optionally with a plus.
// Never apply the signing UI's Indian default to a provider response.
export function canonicalProviderPhone(value: string): string | null {
  const digits = value.trim().replace(/^\+/, "");
  if (!/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  if (digits.startsWith("91") && !/^91[6-9][0-9]{9}$/.test(digits)) return null;
  return "+" + digits;
}
