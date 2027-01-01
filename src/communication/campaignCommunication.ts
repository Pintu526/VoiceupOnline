export type CampaignCommunicationChannel =
  | "official_email"
  | "whatsapp"
  | "sms"
  | "facebook"
  | "instagram"
  | "x"
  | "telegram"
  | "government_portal"
  | "physical_submission"
  | "qr"
  | "public_link";

export type CampaignCommunicationStatus =
  | "draft"
  | "approved"
  | "queued"
  | "provider_accepted"
  | "delivered"
  | "failed"
  | "self_reported_submission"
  | "official_acknowledgment"
  | "disabled_unavailable";

export interface AuthorityCommunicationContract {
  name: string;
  department: string;
  designation: string;
  email?: string;
  address?: string;
  portalUrl?: string;
}

export interface CampaignCommunicationPreview {
  channel: CampaignCommunicationChannel;
  subject: string;
  body: string;
  recipient: string;
  authority?: AuthorityCommunicationContract;
  approved: boolean;
}

export interface CampaignCommunicationHistoryEntry {
  id: string;
  campaignId: string;
  channel: CampaignCommunicationChannel;
  status: CampaignCommunicationStatus;
  subject: string;
  body: string;
  recipient: string;
  fingerprint: string;
  createdAt: string;
  updatedAt: string;
  note?: string;
}

export interface CommunicationActionRecord {
  fingerprint: string;
  at: number;
}

const MANUAL_CHANNELS = new Set<CampaignCommunicationChannel>([
  "official_email", "whatsapp", "sms", "facebook", "instagram", "x", "telegram", "qr", "public_link"
  , "government_portal", "physical_submission"
]);

export function isManualChannel(channel: CampaignCommunicationChannel): boolean {
  return MANUAL_CHANNELS.has(channel);
}

export function createCommunicationFingerprint(
  channel: CampaignCommunicationChannel,
  recipient: string,
  subject: string,
  body: string
): string {
  return [channel, recipient.trim().toLowerCase(), subject.trim(), body.trim()]
    .join("\u0000")
    .slice(0, 4096);
}

export function duplicateCommunicationGuard(
  history: readonly CampaignCommunicationHistoryEntry[],
  fingerprint: string,
  now = Date.now(),
  windowMs = 24 * 60 * 60 * 1000
): boolean {
  return history.some((entry) =>
    entry.fingerprint === fingerprint
    && now - Date.parse(entry.updatedAt) >= 0
    && now - Date.parse(entry.updatedAt) < windowMs
  );
}

export function communicationRateLimitGuard(
  actions: readonly CommunicationActionRecord[],
  now = Date.now(),
  windowMs = 60 * 1000,
  limit = 10
): boolean {
  return actions.filter((action) => now - action.at >= 0 && now - action.at < windowMs).length >= limit;
}

export function buildAuthorityCommunicationPreview(input: {
  channel: CampaignCommunicationChannel;
  authority: AuthorityCommunicationContract;
  subject: string;
  body: string;
  approved: boolean;
}): CampaignCommunicationPreview {
  const recipient = input.channel === "official_email"
    ? (input.authority.email ?? "").trim()
    : [input.authority.name, input.authority.department, input.authority.designation]
      .map((value) => value.trim())
      .filter(Boolean)
      .join(" · ");
  return {
    channel: input.channel,
    subject: input.subject.trim(),
    body: input.body.trim(),
    recipient,
    authority: input.authority,
    approved: input.approved
  };
}

/** Only a plain web address can be opened from here. */
function portalLink(value = ""): string | undefined {
  try { const url = new URL(value.trim()); return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}

export function buildManualCommunicationLinks(preview: CampaignCommunicationPreview, publicUrl: string): {
  email?: string;
  whatsapp?: string;
  sms?: string;
  facebook?: string;
  x?: string;
  telegram?: string;
  governmentPortal?: string;
} {
  const text = [preview.subject, preview.body, publicUrl].filter(Boolean).join("\n\n");
  const enc = encodeURIComponent;
  return {
    email: `mailto:${enc(preview.recipient)}?subject=${enc(preview.subject)}&body=${enc(text)}`,
    whatsapp: `https://wa.me/?text=${enc(text)}`,
    sms: `sms:?body=${enc(text)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${enc(publicUrl)}`,
    x: `https://twitter.com/intent/tweet?url=${enc(publicUrl)}&text=${enc(preview.subject)}`,
    telegram: `https://t.me/share/url?url=${enc(publicUrl)}&text=${enc(preview.subject)}`,
    governmentPortal: portalLink(preview.authority?.portalUrl)
  };
}

export function communicationStatusLabel(status: CampaignCommunicationStatus, language: "en" | "hi" | "or"): string {
  const labels: Record<CampaignCommunicationStatus, Record<"en" | "hi" | "or", string>> = {
    draft: { en: "Draft", hi: "ड्राफ्ट", or: "ଡ୍ରାଫ୍ଟ" },
    approved: { en: "Approved", hi: "अनुमोदित", or: "ଅନୁମୋଦିତ" },
    queued: { en: "Queued", hi: "कतार में", or: "ଧାଡ଼ିରେ" },
    provider_accepted: { en: "Provider accepted", hi: "प्रदाता ने स्वीकार किया", or: "ପ୍ରଦାତା ଗ୍ରହଣ କଲେ" },
    delivered: { en: "Delivered (verified)", hi: "डिलीवर (सत्यापित)", or: "ବିତରଣ (ଯାଞ୍ଚିତ)" },
    failed: { en: "Failed", hi: "विफल", or: "ବିଫଳ" },
    self_reported_submission: { en: "Self-reported submission", hi: "स्वयं रिपोर्ट की गई प्रस्तुति", or: "ସ୍ୱୟଂ-ରିପୋର୍ଟ ଦାଖଲ" },
    official_acknowledgment: { en: "Official acknowledgment", hi: "आधिकारिक स्वीकृति", or: "ସରକାରୀ ସ୍ୱୀକୃତି" },
    disabled_unavailable: { en: "Disabled / unavailable", hi: "अक्षम / अनुपलब्ध", or: "ନିଷ୍କ୍ରିୟ / ଉପଲବ୍ଧ ନୁହେଁ" }
  };
  return labels[status][language];
}
