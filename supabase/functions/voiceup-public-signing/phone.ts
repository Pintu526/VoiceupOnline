/**
 * Signing-scoped equivalent of public.voiceup_normalize_public_phone(text).
 *
 * The result is a comparison key, not evidence of phone ownership. Non-Indian
 * explicit international numbers retain their +; an ambiguous local spelling
 * is not equated with that international spelling. An Indian trunk 0 is
 * removed only from a valid 11-digit Indian mobile spelling.
 *
 * Public-signing challenges use the same key. Previously issued challenges
 * for explicit non-Indian international numbers must be restarted because the
 * old hash discarded the +; the old ambiguous hash is never accepted as an
 * alternate key.
 */
export function normalizePublicSigningPhone(rawPhone: string | null | undefined): string | null {
  // PostgreSQL btrim(text) removes ASCII spaces by default, not all JS whitespace.
  const trimmed = (rawPhone ?? "").replace(/^ +| +$/g, "");
  const digits = trimmed.replace(/[^0-9]/g, "");

  if (/^0[6-9][0-9]{9}$/.test(digits)) return digits.slice(1);
  if (/^91[6-9][0-9]{9}$/.test(digits)) return digits.slice(2);
  if (/^[6-9][0-9]{9}$/.test(digits)) return digits;
  if (trimmed.startsWith("+") && /^[1-9][0-9]{7,14}$/.test(digits)) return `+${digits}`;
  if (/^[0-9]{8,15}$/.test(digits)) return digits;
  return null;
}
