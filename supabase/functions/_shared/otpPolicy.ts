import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import type { OtpChannel } from "./otpProvider.ts";

export const CAMPAIGNOS_APPLICATION_KEY = "campaignos";
export const ONBOARDING_POLICY_ID = "onboarding";

export interface ResolvedOtpPolicy {
  verificationRequired: boolean;
  enabledChannels: OtpChannel[];
  operationalChannels: OtpChannel[];
  defaultChannel: OtpChannel;
  whatsappActivationBlocked: boolean;
  limits: {
    expiryMinutes: number;
    resendSeconds: number;
    maxSends: number;
    maxAttempts: number;
  };
}

interface OtpPolicyRow {
  scope_type: "platform" | "application";
  scope_id: string;
  verification_required: boolean;
  email_enabled: boolean;
  sms_enabled: boolean;
  whatsapp_enabled: boolean;
  default_channel: OtpChannel | null;
  expiry_minutes: number | null;
  resend_seconds: number | null;
  max_sends: number | null;
  max_attempts: number | null;
}

const CHANNELS: OtpChannel[] = ["email", "sms", "whatsapp"];

function rowChannels(row: OtpPolicyRow | undefined): OtpChannel[] {
  if (!row) return ["email"];
  return CHANNELS.filter((channel) => row[`${channel}_enabled` as keyof OtpPolicyRow] === true);
}

export async function resolveOnboardingOtpPolicy(
  admin: SupabaseClient,
  providerReadiness: { email: boolean; sms: boolean; whatsapp: boolean }
): Promise<ResolvedOtpPolicy> {
  const { data, error } = await admin
    .from("voiceup_otp_policies")
    .select("scope_type,scope_id,verification_required,email_enabled,sms_enabled,whatsapp_enabled,default_channel,expiry_minutes,resend_seconds,max_sends,max_attempts")
    .in("scope_type", ["platform", "application"])
    .in("scope_id", ["global", ONBOARDING_POLICY_ID]);
  if (error) throw error;
  const rows = (data ?? []) as OtpPolicyRow[];
  const platform = rows.find((row) => row.scope_type === "platform" && row.scope_id === "global");
  const application = rows.find((row) => row.scope_type === "application" && row.scope_id === ONBOARDING_POLICY_ID);
  const platformChannels = rowChannels(platform);
  const applicationChannels = rowChannels(application);
  const enabledChannels = applicationChannels.filter((channel) => platformChannels.includes(channel));
  const operationalChannels = enabledChannels.filter((channel) => providerReadiness[channel]);
  const verificationRequired = application?.verification_required ?? true;
  const configuredDefault = application?.default_channel ?? platform?.default_channel ?? "email";
  return {
    verificationRequired,
    enabledChannels,
    operationalChannels,
    defaultChannel: resolveOnboardingDefaultChannel(configuredDefault, operationalChannels),
    whatsappActivationBlocked: !providerReadiness.whatsapp,
    limits: {
      expiryMinutes: platform?.expiry_minutes ?? 10,
      resendSeconds: platform?.resend_seconds ?? 30,
      maxSends: platform?.max_sends ?? 4,
      maxAttempts: platform?.max_attempts ?? 5
    }
  };
}

export function resolveOnboardingDefaultChannel(
  configuredDefault: OtpChannel | undefined,
  operationalChannels: OtpChannel[]
): OtpChannel {
  if (configuredDefault && operationalChannels.includes(configuredDefault)) return configuredDefault;
  return operationalChannels.includes("email") ? "email" : operationalChannels[0] ?? "email";
}

export function validateOtpPolicyForSave(
  verificationRequired: boolean,
  enabledChannels: OtpChannel[],
  defaultChannel: OtpChannel,
  providerReadiness: { email: boolean; sms: boolean; whatsapp: boolean }
): string | null {
  if (enabledChannels.length === 0 && verificationRequired) return "verification_requires_channel";
  if (enabledChannels.some((channel) => !providerReadiness[channel])) return "channel_not_operational";
  if (!enabledChannels.includes(defaultChannel) || !providerReadiness[defaultChannel]) {
    return "default_channel_not_operational";
  }
  return null;
}
