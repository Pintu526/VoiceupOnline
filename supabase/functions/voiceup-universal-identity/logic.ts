import { canonicalProviderPhone, canonicalPublicSigningPhone } from "../voiceup-public-signing/phone.ts";

export type ActivationChannel = "email" | "sms";

export function parseIdentifierLinkRequest(body: Record<string, unknown>): {
  kind: "email" | "phone";
  value: string;
  expectedAuthUserId: string;
} | null {
  if (typeof body.expectedAuthUserId !== "string" || !body.expectedAuthUserId || typeof body.identifier !== "string") return null;
  const kind = body.identifier.includes("@") ? "email" : "phone";
  const value = kind === "email" ? normalizeEnrollmentEmail(body.identifier) : canonicalPublicSigningPhone(body.identifier.trim());
  return value ? { kind, value, expectedAuthUserId: body.expectedAuthUserId } : null;
}

export interface EnrollmentRequest {
  fullName: string;
  email: string | null;
  phone: string | null;
  activationChannels: ActivationChannel[];
  campaignId: string | null;
  campaignSlug: string | null;
  supporterId: string | null;
}

export type EnrollmentValidation =
  | { valid: true; request: EnrollmentRequest }
  | { valid: false };

export function normalizeEnrollmentEmail(value: unknown): string | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) && normalized.length <= 254
    ? normalized
    : null;
}

export function normalizeEnrollmentPhone(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!/^\+?[0-9][0-9 ().-]*$/.test(raw)) return null;
  // Auth/provider values are already country-qualified. Keep the explicit plus
  // and never apply the public input's India-first default to these values.
  return canonicalProviderPhone(raw.replace(/[ ().-]/g, ""));
}

export function validateEnrollmentRequest(body: unknown): EnrollmentValidation {
  if (!body || typeof body !== "object") return { valid: false };
  const input = body as Record<string, unknown>;
  if (input.action !== "begin_enrollment") return { valid: false };
  const fullName = String(input.fullName ?? "").trim().replace(/\s+/g, " ");
  const email = input.email == null ? null : normalizeEnrollmentEmail(input.email);
  const phone = typeof input.phone === "string" ? canonicalPublicSigningPhone(input.phone.trim()) : null;
  if ((input.email != null && !email) ||
      (input.phone != null && !phone)) {
    return { valid: false };
  }
  const activationChannels = Array.from(new Set(
    Array.isArray(input.activationChannels)
      ? input.activationChannels.filter((value): value is ActivationChannel => value === "email" || value === "sms")
      : []
  ));
  if (!fullName || fullName.length > 160 || (!email && !phone) ||
      activationChannels.length === 0 || (activationChannels.includes("email") && !email) ||
      (activationChannels.includes("sms") && !phone)) {
    return { valid: false };
  }
  const optionalText = (value: unknown, max: number) => {
    const normalized = String(value ?? "").trim();
    return normalized && normalized.length <= max ? normalized : null;
  };
  return {
    valid: true,
    request: {
      fullName,
      email,
      phone,
      activationChannels,
      campaignId: optionalText(input.campaignId, 160),
      campaignSlug: optionalText(input.campaignSlug, 160)?.toLowerCase() ?? null,
      supporterId: optionalText(input.supporterId, 160)
    }
  };
}

export function genericEnrollmentResponse(channels: ActivationChannel[]) {
  return {
    accepted: true,
    status: "activation_pending",
    activationChannels: channels,
    message: "If the supplied identifiers are eligible, expiring activation codes have been sent."
  } as const;
}
