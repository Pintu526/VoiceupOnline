import { getSupporterAuthClient } from "./supporterAuth.ts";

export type SupporterPhoneClaimChannel = "sms" | "whatsapp" | "voice";

export interface SupporterPhoneClaimChallenge {
  challengeId: string;
  channel: SupporterPhoneClaimChannel;
  maskedPhone: string;
  expiresAt: string;
  resendAfter: string;
}

export interface SupporterPhoneClaimResult {
  claimId: string;
  normalizedPhone: string;
  claimedAt: string;
  supersededClaimIds: string[];
  revokedBenefitIds: string[];
  auditId: string;
  disputeId: string;
}

export type SupporterPhoneClaimErrorCode =
  | "phone_claim_authentication_required"
  | "phone_claim_provider_unavailable"
  | "phone_claim_invalid"
  | "phone_claim_expired"
  | "phone_claim_rate_limited"
  | "phone_claim_failed";

export class SupporterPhoneClaimError extends Error {
  readonly code: SupporterPhoneClaimErrorCode;

  constructor(code: SupporterPhoneClaimErrorCode) {
    super(code);
    this.name = "SupporterPhoneClaimError";
    this.code = code;
  }
}

interface PhoneClaimClient {
  functions: {
    invoke(
      functionName: string,
      options: { body: Record<string, unknown> }
    ): Promise<{ data: unknown; error: unknown | null }>;
  };
}

function phoneClaimClient(): PhoneClaimClient {
  return getSupporterAuthClient() as unknown as PhoneClaimClient;
}

function message(error: unknown): string {
  return error && typeof error === "object" && "message" in error ? String(error.message) : "";
}

function mapError(error: unknown): SupporterPhoneClaimError {
  const value = message(error);
  if (value.includes("authentication_required")) return new SupporterPhoneClaimError("phone_claim_authentication_required");
  if (value.includes("provider_unavailable")) return new SupporterPhoneClaimError("phone_claim_provider_unavailable");
  if (value.includes("challenge_expired")) return new SupporterPhoneClaimError("phone_claim_expired");
  if (value.includes("rate_limited")) return new SupporterPhoneClaimError("phone_claim_rate_limited");
  if (value.includes("invalid")) return new SupporterPhoneClaimError("phone_claim_invalid");
  return new SupporterPhoneClaimError("phone_claim_failed");
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SupporterPhoneClaimError("phone_claim_failed");
  }
  return value as Record<string, unknown>;
}

function requiredString(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new SupporterPhoneClaimError("phone_claim_failed");
  return value;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new SupporterPhoneClaimError("phone_claim_failed");
  }
  return value;
}

export async function startSupporterPhoneClaim(options: {
  phone: string;
  channel: SupporterPhoneClaimChannel;
  campaignId?: string;
  client?: PhoneClaimClient;
}): Promise<SupporterPhoneClaimChallenge> {
  if (!/^\+[1-9]\d{7,14}$/.test(options.phone) || !(["sms", "whatsapp", "voice"] as string[]).includes(options.channel)) {
    throw new SupporterPhoneClaimError("phone_claim_invalid");
  }
  if (options.channel === "voice") {
    // The current provider adapter has no verified voice transport. Fail closed
    // until a provider-specific implementation passes readiness checks.
    throw new SupporterPhoneClaimError("phone_claim_provider_unavailable");
  }
  const { data, error } = await (options.client ?? phoneClaimClient()).functions.invoke("voiceup-otp", {
    body: {
      action: "send",
      purpose: "supporter-phone-claim",
      phone: options.phone,
      identifier: options.phone,
      channel: options.channel,
      metadata: { campaignId: options.campaignId ?? null }
    }
  });
  if (error) throw mapError(error);
  const value = record(data);
  return {
    challengeId: requiredString(value.challengeId ?? value.challenge_id),
    channel: options.channel,
    maskedPhone: requiredString(value.maskedPhone ?? value.masked_phone),
    expiresAt: requiredString(value.expiresAt ?? value.expires_at),
    resendAfter: requiredString(value.resendAfter ?? value.resend_after)
  };
}

export async function verifySupporterPhoneClaim(options: {
  challengeId: string;
  phone: string;
  channel: SupporterPhoneClaimChannel;
  code: string;
  client?: PhoneClaimClient;
}): Promise<SupporterPhoneClaimResult> {
  if (!options.challengeId.trim() || !/^\d{4,10}$/.test(options.code) || !/^\+[1-9]\d{7,14}$/.test(options.phone)) {
    throw new SupporterPhoneClaimError("phone_claim_invalid");
  }
  const { data, error } = await (options.client ?? phoneClaimClient()).functions.invoke("voiceup-otp", {
    body: {
      action: "verify",
      purpose: "supporter-phone-claim",
      challengeId: options.challengeId,
      phone: options.phone,
      identifier: options.phone,
      channel: options.channel,
      code: options.code
    }
  });
  if (error) throw mapError(error);
  const value = record(data);
  return {
    claimId: requiredString(value.claimId ?? value.claim_id),
    normalizedPhone: requiredString(value.normalizedPhone ?? value.normalized_phone),
    claimedAt: requiredString(value.claimedAt ?? value.claimed_at),
    supersededClaimIds: stringArray(value.supersededClaimIds ?? value.superseded_claim_ids ?? []),
    revokedBenefitIds: stringArray(value.revokedBenefitIds ?? value.revoked_benefit_ids ?? []),
    auditId: requiredString(value.auditId ?? value.audit_id),
    disputeId: requiredString(value.disputeId ?? value.dispute_id)
  };
}
