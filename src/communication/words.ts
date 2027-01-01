import type { AuthorityCommunicationStatus, AuthorityContactState } from "../businessOs/authorityCommunications";
import type { CampaignCommunicationChannel } from "./campaignCommunication";

export const channelWords: Record<CampaignCommunicationChannel, string> = {
  official_email: "Official e-mail", physical_submission: "By hand or post", government_portal: "Government portal", whatsapp: "WhatsApp", sms: "SMS", facebook: "Facebook", instagram: "Instagram",
  x: "X", telegram: "Telegram", qr: "QR code", public_link: "Campaign link"
};
export const statusWords: Record<AuthorityCommunicationStatus, [string, "plain" | "ok" | "wait" | "bad" | "brand"]> = {
  draft: ["Draft", "plain"], approved: ["Approved, not sent", "wait"], queued: ["Waiting to be sent", "wait"], submitted_to_provider: ["Handed to the message service", "wait"], delivered: ["Delivered, confirmed", "ok"],
  failed: ["Did not go through", "bad"], recorded_manually: ["Sent, recorded by hand", "brand"], withdrawn: ["Withdrawn", "plain"]
};
export const contactWords: Record<AuthorityContactState, string> = {
  not_needed: "No address used", verified: "Compared with the official page", review_due: "Compared, needs a new check", in_use: "Not compared yet", typed: "Typed by hand, not verified"
};
export const eventWords: Record<string, string> = {
  draft_saved: "Draft saved", approved: "Approved", app_opened: "Own app opened", sent_recorded: "Recorded as sent", reply_recorded: "Reply recorded", failure_recorded: "Recorded as not gone through", retry_allowed: "Released for another attempt",
  follow_up_set: "Follow-up planned", follow_up_done: "Follow-up done", withdrawn: "Withdrawn", imported: "Taken over from a device", queued: "Waiting to be sent", submitted_to_provider: "Handed to the message service", delivered: "Delivery confirmed by the message service", failed: "The message service reported a failure"
};
export const letterLanguages = [["en", "English"], ["hi", "हिन्दी"], ["or", "ଓଡ଼ିଆ"]] as const;
