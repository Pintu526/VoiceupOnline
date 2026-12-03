import { normalizeOtpIdentifier, type OtpChannel } from "./otpProvider.ts";

export type OtpChallengeRejection =
  | "otp_already_used"
  | "otp_expired"
  | "otp_attempts_exceeded";

export interface OtpChallengeState {
  verifiedAt?: string | null;
  expiresAt: string;
  attemptCount: number;
}

export function getOtpChallengeRejection(
  challenge: OtpChallengeState,
  maxAttempts: number,
  now = Date.now()
): OtpChallengeRejection | null {
  if (challenge.verifiedAt) return "otp_already_used";
  if (!Number.isFinite(new Date(challenge.expiresAt).getTime()) || new Date(challenge.expiresAt).getTime() <= now) {
    return "otp_expired";
  }
  if (challenge.attemptCount >= maxAttempts) return "otp_attempts_exceeded";
  return null;
}

export function otpIdentifiersMatch(
  channel: OtpChannel,
  expected: string,
  actual: string,
  country = ""
): boolean {
  return normalizeOtpIdentifier(channel, expected, country) ===
    normalizeOtpIdentifier(channel, actual, country);
}
