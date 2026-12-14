export const SUPABASE_EMAIL_OTP_LENGTH = 8;
export const MSG91_SMS_OTP_LENGTH = 6;

export type OnboardingOtpChannel = "email" | "sms" | "whatsapp";

export interface OnboardingOtpInputPolicy {
  channel: OnboardingOtpChannel;
  length: number;
  label: string;
  placeholder: string;
  incompleteMessage: string;
}

export interface OnboardingOtpPolicy {
  verificationRequired: boolean;
  enabledChannels: OnboardingOtpChannel[];
  operationalChannels: OnboardingOtpChannel[];
  defaultChannel: OnboardingOtpChannel;
  whatsappActivationBlocked: boolean;
}

export const DEFAULT_ONBOARDING_OTP_POLICY: OnboardingOtpPolicy = {
  verificationRequired: true,
  enabledChannels: ["email"],
  operationalChannels: ["email"],
  defaultChannel: "email",
  whatsappActivationBlocked: true
};

const INPUT_POLICIES: Record<OnboardingOtpChannel, OnboardingOtpInputPolicy> = {
  email: {
    channel: "email",
    length: SUPABASE_EMAIL_OTP_LENGTH,
    label: "Enter 8-digit email code",
    placeholder: "12345678",
    incompleteMessage: "Enter the complete 8-digit email code."
  },
  sms: {
    channel: "sms",
    length: MSG91_SMS_OTP_LENGTH,
    label: "Enter 6-digit SMS code",
    placeholder: "123456",
    incompleteMessage: "Enter the complete 6-digit SMS code."
  },
  whatsapp: {
    channel: "whatsapp",
    length: MSG91_SMS_OTP_LENGTH,
    label: "Enter WhatsApp verification code",
    placeholder: "123456",
    incompleteMessage: "Enter the complete WhatsApp verification code."
  }
};

export function getOnboardingOtpInputPolicy(channel: OnboardingOtpChannel): OnboardingOtpInputPolicy {
  return INPUT_POLICIES[channel];
}

export function sanitizeOnboardingOtpInput(value: string, policy: OnboardingOtpInputPolicy): string {
  return value.replace(/\D/g, "").slice(0, policy.length);
}

export function isOnboardingOtpInputComplete(value: string, policy: OnboardingOtpInputPolicy): boolean {
  return new RegExp(`^\\d{${policy.length}}$`).test(value);
}

export function selectOnboardingOtpChannel(
  policy: OnboardingOtpPolicy,
  current?: OnboardingOtpChannel,
  preserveCurrent = false
): OnboardingOtpChannel {
  const available = policy.enabledChannels.filter((channel) => policy.operationalChannels.includes(channel));
  if (preserveCurrent && current && available.includes(current)) return current;
  if (available.includes(policy.defaultChannel)) return policy.defaultChannel;
  return available.includes("email") ? "email" : available[0] ?? "email";
}

export function isOnboardingOtpChannelAvailable(
  policy: OnboardingOtpPolicy,
  channel: OnboardingOtpChannel
): boolean {
  return policy.enabledChannels.includes(channel) && policy.operationalChannels.includes(channel);
}
