// Who may be written to, and on which channel. The same answer everywhere a person's number could be used.
import type { Signer } from "../types.ts";

export type MessageChannel = "sms" | "whatsapp";
type Asked = Pick<Signer, "noOngoingCommunications" | "smsConsent" | "whatsappConsent" | "consents" | "communicationPreference">;

/** Asked for no messages at all. This always wins over an earlier yes. */
export const refusesMessages = (signer: Asked) => signer.noOngoingCommunications === true;

/** A yes for this channel is on record: ticked on the paper sheet for this very channel, or given on the public page for news of the campaign,
 *  unless the person switched this channel off. */
export function agreedTo(signer: Asked, channel: MessageChannel): boolean {
  if (refusesMessages(signer)) return false;
  if ((channel === "sms" ? signer.smsConsent : signer.whatsappConsent) === true) return true;
  return signer.consents?.campaignCommunication?.granted === true && signer.communicationPreference?.[channel] !== false;
}
export const agreedChannels = (signer: Asked): MessageChannel[] => (["whatsapp", "sms"] as const).filter((channel) => agreedTo(signer, channel));
