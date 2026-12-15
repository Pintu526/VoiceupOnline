export interface CampaignVerificationConfiguration {
  screenOtpEnabled?: unknown;
  smsOtpEnabled?: unknown;
  studioVerificationUsesCampaignFlags?: unknown;
  studioPolicy?: unknown;
}

export function resolveCampaignVerificationPolicy(
  campaign: CampaignVerificationConfiguration
) {
  const studio = campaign.studioPolicy as {
    signing?: { verification?: string };
  } | undefined;

  if (studio && campaign.studioVerificationUsesCampaignFlags !== true) {
    return {
      screenEnabled: studio.signing?.verification === "screen_challenge",
      smsEnabled: studio.signing?.verification === "mobile_otp",
      direct: false
    };
  }

  const screenEnabled = campaign.screenOtpEnabled === true;
  const smsEnabled = campaign.smsOtpEnabled === true;

  return {
    screenEnabled,
    smsEnabled,
    direct: (campaign.screenOtpEnabled === undefined || campaign.screenOtpEnabled === false) && (campaign.smsOtpEnabled === undefined || campaign.smsOtpEnabled === false)
  };
}
