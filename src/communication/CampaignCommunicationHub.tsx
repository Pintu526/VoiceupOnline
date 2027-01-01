import { useMemo, useState } from "react";
import type { AuthorityRule, Campaign, Organization } from "../types";
import { contactState } from "../businessOs/officialOffices/officialOffices";
import { getConfiguredAppealAuthority } from "../utils/authority";
import { useTranslation } from "../i18n/useTranslation";
import { getCampaignPublicUrl } from "../utils/campaign";
import {
  buildAuthorityCommunicationPreview,
  buildManualCommunicationLinks,
  communicationRateLimitGuard,
  communicationStatusLabel,
  createCommunicationFingerprint,
  duplicateCommunicationGuard,
  isManualChannel,
  type AuthorityCommunicationContract,
  type CampaignCommunicationChannel,
  type CampaignCommunicationHistoryEntry,
  type CampaignCommunicationStatus
} from "./campaignCommunication";

const COPY = {
  en: {
    title: "Authority communication & sharing",
    help: "Prepare reviewed content, approve it, then use your own device to share. No provider sends anything automatically.",
    authority: "Authority details", name: "Name", department: "Department", designation: "Designation", email: "Verified email (optional)", address: "Address (optional)", portalUrl: "Verified government portal URL (optional)",
    channel: "Channel", subject: "Subject", body: "Content", preview: "Preview", approve: "I reviewed and approve this content", approveAction: "Approve",
    manual: "Open my own app", markSubmitted: "Mark self-reported submission", markAcknowledged: "Mark official acknowledgment",
    history: "Communication history", noHistory: "No communication history yet.", providerDisabled: "Provider-based automatic delivery is disabled/unavailable. No paid activation.",
    duplicate: "A similar communication was recorded in the last 24 hours. Review before repeating.",
    rate: "Too many manual actions in one minute. Wait and retry.", invalid: "Add authority name, subject and content before approving. Official email also needs a valid address.", choose: "Recipients of this campaign", chooseHint: "Fill in from the campaign",
    draft: "Draft", approved: "Approved", disabled: "Disabled / unavailable", government: "Government portal", physical: "Physical submission", qr: "QR", publicLink: "Public link"
  },
  hi: {
    title: "प्राधिकरण संवाद और साझाकरण",
    help: "समीक्षित सामग्री तैयार करें, अनुमोदित करें, फिर अपने उपकरण से साझा करें। कोई प्रदाता स्वतः नहीं भेजता।",
    authority: "प्राधिकरण विवरण", name: "नाम", department: "विभाग", designation: "पद", email: "सत्यापित ईमेल (वैकल्पिक)", address: "पता (वैकल्पिक)", portalUrl: "सत्यापित सरकारी पोर्टल URL (वैकल्पिक)",
    channel: "माध्यम", subject: "विषय", body: "सामग्री", preview: "पूर्वावलोकन", approve: "मैंने यह सामग्री देखकर अनुमोदित की", approveAction: "अनुमोदित करें",
    manual: "अपना ऐप खोलें", markSubmitted: "स्वयं रिपोर्ट की गई प्रस्तुति दर्ज करें", markAcknowledged: "आधिकारिक स्वीकृति दर्ज करें",
    history: "संवाद इतिहास", noHistory: "अभी कोई संवाद इतिहास नहीं।", providerDisabled: "प्रदाता-आधारित स्वतः डिलीवरी अक्षम/अनुपलब्ध है। कोई सशुल्क सक्रियण नहीं।",
    duplicate: "पिछले 24 घंटे में समान संवाद दर्ज हुआ है। दोहराने से पहले समीक्षा करें।",
    rate: "एक मिनट में बहुत अधिक मैनुअल कार्रवाई। प्रतीक्षा करें।", invalid: "अनुमोदन से पहले प्राधिकरण नाम, विषय और सामग्री जोड़ें। आधिकारिक ईमेल के लिए सही पता भी चाहिए।", choose: "इस अभियान के प्राप्तकर्ता", chooseHint: "अभियान से भरें",
    draft: "ड्राफ्ट", approved: "अनुमोदित", disabled: "अक्षम / अनुपलब्ध", government: "सरकारी पोर्टल", physical: "भौतिक प्रस्तुति", qr: "QR", publicLink: "सार्वजनिक लिंक"
  },
  or: {
    title: "କର୍ତ୍ତୃପକ୍ଷ ଯୋଗାଯୋଗ ଓ ସେୟାର",
    help: "ସମୀକ୍ଷିତ ବିଷୟବସ୍ତୁ ପ୍ରସ୍ତୁତ, ଅନୁମୋଦନ କରି ନିଜ ଡିଭାଇସରୁ ସେୟାର କରନ୍ତୁ। କୌଣସି ପ୍ରଦାତା ସ୍ୱୟଂଚାଳିତ ଭାବେ ପଠାଏ ନାହିଁ।",
    authority: "କର୍ତ୍ତୃପକ୍ଷ ବିବରଣୀ", name: "ନାମ", department: "ବିଭାଗ", designation: "ପଦ", email: "ଯାଞ୍ଚିତ ଇମେଲ (ଇଚ୍ଛାଧୀନ)", address: "ଠିକଣା (ଇଚ୍ଛାଧୀନ)", portalUrl: "ଯାଞ୍ଚିତ ସରକାରୀ ପୋର୍ଟାଲ URL (ଇଚ୍ଛାଧୀନ)",
    channel: "ମାଧ୍ୟମ", subject: "ବିଷୟ", body: "ବିଷୟବସ୍ତୁ", preview: "ପ୍ରିଭିଉ", approve: "ମୁଁ ବିଷୟବସ୍ତୁ ସମୀକ୍ଷା କରି ଅନୁମୋଦନ କରିଛି", approveAction: "ଅନୁମୋଦନ କରନ୍ତୁ",
    manual: "ମୋ ନିଜ ଆପ୍ ଖୋଲନ୍ତୁ", markSubmitted: "ସ୍ୱୟଂ-ରିପୋର୍ଟ ଦାଖଲ ଚିହ୍ନିତ କରନ୍ତୁ", markAcknowledged: "ସରକାରୀ ସ୍ୱୀକୃତି ଚିହ୍ନିତ କରନ୍ତୁ",
    history: "ଯୋଗାଯୋଗ ଇତିହାସ", noHistory: "ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି ଇତିହାସ ନାହିଁ।", providerDisabled: "ପ୍ରଦାତା-ଆଧାରିତ ସ୍ୱୟଂଚାଳିତ ଡେଲିଭରୀ ନିଷ୍କ୍ରିୟ/ଉପଲବ୍ଧ ନୁହେଁ। କୌଣସି ସଶୁଳ୍କ ସକ୍ରିୟକରଣ ନୁହେଁ।",
    duplicate: "ଗତ 24 ଘଣ୍ଟାରେ ସମାନ ଯୋଗାଯୋଗ ରେକର୍ଡ ହୋଇଛି। ପୁନରାବୃତ୍ତି ପୂର୍ବରୁ ସମୀକ୍ଷା କରନ୍ତୁ।",
    rate: "ଗୋଟିଏ ମିନିଟରେ ଅତ୍ୟଧିକ ମାନୁଆଲ କାର୍ଯ୍ୟ। ଅପେକ୍ଷା କରନ୍ତୁ।", invalid: "ଅନୁମୋଦନ ପୂର୍ବରୁ କର୍ତ୍ତୃପକ୍ଷ ନାମ, ବିଷୟ ଓ ବିଷୟବସ୍ତୁ ଯୋଡ଼ନ୍ତୁ। ସରକାରୀ ଇମେଲ ପାଇଁ ଠିକ୍ ଠିକଣା ମଧ୍ୟ ଦରକାର।", choose: "ଏହି ଅଭିଯାନର ପ୍ରାପକ", chooseHint: "ଅଭିଯାନରୁ ଭରନ୍ତୁ",
    draft: "ଡ୍ରାଫ୍ଟ", approved: "ଅନୁମୋଦିତ", disabled: "ନିଷ୍କ୍ରିୟ / ଉପଲବ୍ଧ ନୁହେଁ", government: "ସରକାରୀ ପୋର୍ଟାଲ", physical: "ଭୌତିକ ଦାଖଲ", qr: "QR", publicLink: "ସାର୍ବଜନୀନ ଲିଙ୍କ"
  }
} as const;

const CHANNELS: CampaignCommunicationChannel[] = [
  "official_email", "whatsapp", "sms", "facebook", "instagram", "x", "telegram",
  "government_portal", "physical_submission", "qr", "public_link"
];

function storageKey(campaignId: string): string {
  return `voiceup-campaign-communication:${campaignId}`;
}

function readHistory(campaignId: string): CampaignCommunicationHistoryEntry[] {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey(campaignId)) ?? "[]");
    return Array.isArray(value) ? value as CampaignCommunicationHistoryEntry[] : [];
  } catch {
    return [];
  }
}

function writeHistory(campaignId: string, history: CampaignCommunicationHistoryEntry[]): void {
  localStorage.setItem(storageKey(campaignId), JSON.stringify(history.slice(0, 100)));
}

export function CampaignCommunicationHub({ campaign, organization, authorities = [] }: {
  campaign: Campaign;
  authorities?: readonly AuthorityRule[];
  organization: Organization;
}) {
  const { language } = useTranslation();
  const lang = language === "hi" || language === "or" ? language : "en";
  const text = COPY[lang];
  const publicUrl = getCampaignPublicUrl(organization, campaign);
  const [channel, setChannel] = useState<CampaignCommunicationChannel>("official_email");
  const [authority, setAuthority] = useState<AuthorityCommunicationContract>({
    name: "", department: "", designation: "", email: "", address: "", portalUrl: ""
  });
  const [subject, setSubject] = useState(`Professional appeal: ${campaign.title}`);
  const [body, setBody] = useState(`${campaign.description || campaign.appealContent || campaign.title}\n\nSpecific appeal:`);
  const [approved, setApproved] = useState(false);
  const [reviewChecked, setReviewChecked] = useState(false);
  const [history, setHistory] = useState<CampaignCommunicationHistoryEntry[]>(() => readHistory(campaign.id));
  const [message, setMessage] = useState("");
  const [actions, setActions] = useState<{ fingerprint: string; at: number }[]>([]);
  // The recipients the campaign already has. Contacts come along only where somebody compared them with the official page.
  const recipients = useMemo(() => {
    const ids = [getConfiguredAppealAuthority(campaign, [...authorities])?.id, ...(campaign.secondaryAuthorityIds ?? []), ...(campaign.ccAuthorityIds ?? [])];
    return [...new Set(ids)].flatMap((id) => authorities.find((item) => item.id === id) ?? []);
  }, [authorities, campaign]);
  /** Every change to what is said or to whom needs a new review. */
  function changeAuthority(next: AuthorityCommunicationContract) { setAuthority(next); setApproved(false); setReviewChecked(false); }
  function choose(id: string) {
    const office = recipients.find((item) => item.id === id);
    if (!office) return;
    const compared = ["approved", "reviewDue"].includes(contactState(office, new Date()));
    changeAuthority({ name: office.name, department: office.department, designation: office.position, email: compared ? office.email : "", address: compared ? office.address : "", portalUrl: "" });
  }
  const preview = useMemo(() => buildAuthorityCommunicationPreview({
    channel, authority, subject, body, approved
  }), [channel, authority, subject, body, approved]);
  const links = buildManualCommunicationLinks(preview, publicUrl);
  const fingerprint = createCommunicationFingerprint(channel, preview.recipient, subject, body);
  const valid = (channel !== "official_email" || /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(preview.recipient)) && authority.name.trim().length > 0 && subject.trim().length > 0 && body.trim().length > 0;

  function record(status: CampaignCommunicationStatus, note?: string) {
    const now = new Date().toISOString();
    const entry: CampaignCommunicationHistoryEntry = {
      id: crypto.randomUUID(), campaignId: campaign.id, channel, status, subject: subject.trim(),
      body: body.trim(), recipient: preview.recipient, fingerprint, createdAt: now, updatedAt: now, note
    };
    const next = [entry, ...history];
    setHistory(next);
    writeHistory(campaign.id, next);
  }

  function approve() {
    if (!valid) { setMessage(text.invalid); return; }
    if (duplicateCommunicationGuard(history, fingerprint)) { setMessage(text.duplicate); return; }
    if (communicationRateLimitGuard(actions)) { setMessage(text.rate); return; }
    setApproved(true);
    setActions((current) => [...current, { fingerprint, at: Date.now() }]);
    record("approved");
    setMessage("");
  }

  function manualAction(href: string) {
    if (!approved) { setMessage(text.invalid); return; }
    if (communicationRateLimitGuard(actions)) { setMessage(text.rate); return; }
    setActions((current) => [...current, { fingerprint, at: Date.now() }]);
    record("approved", "Manual app/channel opened by user");
    window.open(href, "_blank", "noopener,noreferrer");
  }

  function mark(status: CampaignCommunicationStatus) {
    if (!approved) { setMessage(text.invalid); return; }
    record(status);
  }

  const channelLabel = (value: CampaignCommunicationChannel) => ({
    official_email: "Official email", whatsapp: "WhatsApp", sms: "SMS", facebook: "Facebook",
    instagram: "Instagram", x: "X / Twitter", telegram: "Telegram", government_portal: text.government,
    physical_submission: text.physical, qr: text.qr, public_link: text.publicLink
  })[value];

  return <section className="v-run-part v-write">
    <section>
      <h2>{text.title}</h2>
      <p className="v-run-note">{text.help}</p>
      <p className="v-run-note">{text.providerDisabled}</p>
      <label className="v-find"><span>{text.channel}</span>
        <select value={channel} onChange={(event) => { setChannel(event.target.value as CampaignCommunicationChannel); setApproved(false); setReviewChecked(false); }}>
          {CHANNELS.map((item) => <option key={item} value={item}>{channelLabel(item)}</option>)}
        </select>
      </label>
      <h3>{text.authority}</h3>
      {recipients.length > 0 && <label className="v-find"><span>{text.choose}</span>
        <select value="" onChange={(event) => choose(event.target.value)}><option value="">{text.chooseHint}</option>
          {recipients.map((office) => <option key={office.id} value={office.id}>{office.name}</option>)}</select></label>}
      {(["name", "department", "designation", "email", "address", "portalUrl"] as const).map((field) => (
        <label className="field" key={field}><span>{text[field]}</span>
          <input value={authority[field] ?? ""} onChange={(event) => changeAuthority({ ...authority, [field]: event.target.value })} />
        </label>
      ))}
      <label className="field"><span>{text.subject}</span><input value={subject} onChange={(event) => { setSubject(event.target.value); setApproved(false); setReviewChecked(false); }} /></label>
      <label className="field"><span>{text.body}</span><textarea rows={8} value={body} onChange={(event) => { setBody(event.target.value); setApproved(false); setReviewChecked(false); }} /></label>
      <h3>{text.preview}</h3>
      <pre className="v-link" style={{ whiteSpace: "pre-wrap" }}>{preview.recipient ? `${preview.recipient}\n\n` : ""}{`${preview.subject}\n\n${preview.body}`}</pre>
      <label className="check-row"><input type="checkbox" checked={reviewChecked} disabled={approved} onChange={(event) => setReviewChecked(event.target.checked)} />{text.approve}</label>
      {!approved && <button type="button" className="primary-button" disabled={!reviewChecked} onClick={approve}>{text.approveAction}</button>}
      {message && <p role="alert" className="error-message">{message}</p>}
      {approved && isManualChannel(channel) && <div className="v-run-ways">
        {channel === "official_email" && <button type="button" className="secondary-button" onClick={() => manualAction(links.email ?? "")}>{text.manual} · Email</button>}
        {channel === "whatsapp" && <button type="button" className="secondary-button" onClick={() => manualAction(links.whatsapp ?? "")}>{text.manual} · WhatsApp</button>}
        {channel === "sms" && <button type="button" className="secondary-button" onClick={() => manualAction(links.sms ?? "")}>{text.manual} · SMS</button>}
        {channel === "facebook" && <button type="button" className="secondary-button" onClick={() => manualAction(links.facebook ?? "")}>{text.manual} · Facebook</button>}
        {channel === "x" && <button type="button" className="secondary-button" onClick={() => manualAction(links.x ?? "")}>{text.manual} · X</button>}
        {channel === "telegram" && <button type="button" className="secondary-button" onClick={() => manualAction(links.telegram ?? "")}>{text.manual} · Telegram</button>}
        {channel === "instagram" && <button type="button" className="secondary-button" onClick={() => void navigator.clipboard.writeText(preview.body)}>{text.manual} · Instagram caption</button>}
        {channel === "qr" && <button type="button" className="secondary-button" onClick={() => manualAction(publicUrl)}>{text.manual} · QR/public link</button>}
        {channel === "public_link" && <button type="button" className="secondary-button" onClick={() => manualAction(publicUrl)}>{text.manual} · Public link</button>}
        {channel === "government_portal" && links.governmentPortal && <button type="button" className="secondary-button" onClick={() => manualAction(links.governmentPortal ?? "")}>{text.manual} · Government portal</button>}
      </div>}
      {approved && channel === "government_portal" && !links.governmentPortal && <p className="v-run-note">{text.disabled}</p>}
      {approved && !isManualChannel(channel) && <p className="v-run-note">{text.disabled}</p>}
      {approved && <div className="v-run-ways">
        <button type="button" className="secondary-button" onClick={() => mark("self_reported_submission")}>{text.markSubmitted}</button>
        <button type="button" className="secondary-button" onClick={() => mark("official_acknowledgment")}>{text.markAcknowledged}</button>
      </div>}
    </section>
    <section>
      <h2>{text.history}</h2>
      {history.length === 0 ? <p>{text.noHistory}</p> : <ul className="v-rows">{history.map((entry) => (
        <li key={entry.id}><div><strong>{channelLabel(entry.channel)}</strong><p>{communicationStatusLabel(entry.status, lang)} · {entry.updatedAt.slice(0, 10)}</p></div><span>{entry.note ?? entry.recipient}</span></li>
      ))}</ul>}
    </section>
  </section>;
}
