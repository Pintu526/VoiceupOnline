import { agreedChannels, agreedTo, refusesMessages } from "../../communication/consent";
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { Copy, Download, Printer, Share2 } from "lucide-react";
import type { Campaign, IntegrationSettings, Organization, Signer } from "../../types";
import type { getCampaignMetrics } from "../../lib";
import { StatusText } from "../../design/kit";
import { RegisterFoot, useRegister } from "../../design/more";
import { Empty } from "../../design/problem";
import { SectionTabs } from "../../ui/SectionTabs";
import { NoCampaignPanel } from "../../ui/NoCampaignPanel";
import { ReferralQrPreview } from "../../components/ReferralQrPreview";
import { getConfiguredGrowthShareMessages } from "../../growth/configuration";
import { getCampaignPublicUrl, renderCampaignMessage } from "../../utils/campaign";
import { whatsAppLink, smsLink } from "../../utils/links";
import { downloadQrPosterSvg, getCampaignReferralUrl, getReferralLeaderboard } from "../../utils/referrals";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";
import { canonicalFirstLocationLabel } from "../../businessOs/location/persistence/LocationReferenceGovernance.ts";
import { CampaignCommunicationHub } from "../../communication/CampaignCommunicationHub";
import { getCurrentWorkspaceId } from "../../backend";
import { AuthorityCommunicationHistory } from "../../communication/AuthorityCommunicationHistory";
import { EngagementOverview, type LetterStart } from "../../authority/EngagementOverview";
import { engagementPhrase } from "../../authority/engagementWords";
import type { AuthorityCommunication } from "../../businessOs/authorityCommunications";

interface EngagementTabProps {
  onOpenAuthorities?: () => void;
  authorities?: readonly import("../../types").AuthorityRule[];
  activeCampaign: Campaign | undefined;
  organization: Organization;
  integrations: IntegrationSettings;
  campaignSigners: Signer[];
  metrics: ReturnType<typeof getCampaignMetrics>;
  broadcastMessage: string;
  setBroadcastMessage: Dispatch<SetStateAction<string>>;
  copiedMessage: string;
  onCopyText: (text: string) => void;
}
type Part = "write" | "share" | "overview" | "hub" | "history" | "services";
const agreed = (signer: Signer) => agreedChannels(signer).length > 0;

export function EngagementTab(props: EngagementTabProps) {
  const { t } = useTranslation(), [part, setPart] = useState<Part>("write");
  if (!props.activeCampaign) return <NoCampaignPanel title={t("crm.engagement.noCampaign")} description={t("crm.engagement.noCampaignHelp")} />;
  // Another campaign, another workspace or another place of the campaign starts afresh: no chosen office, draft, count, filter or answer on
  // its way is carried over. Only the open part of the page stays.
  const { id, state, district, block } = props.activeCampaign;
  return <Messages key={JSON.stringify([getCurrentWorkspaceId(), id, state, district, block])} {...props} activeCampaign={props.activeCampaign} part={part} setPart={setPart} />;
}

/** Write a message and send it from your own phone, or share the campaign page. VoiceUp sends nothing by itself until a message service is connected. */
function Messages({ part, setPart, authorities, onOpenAuthorities, activeCampaign, organization, integrations, campaignSigners, metrics, broadcastMessage, setBroadcastMessage, copiedMessage, onCopyText }: EngagementTabProps & { activeCampaign: Campaign; part: Part; setPart: (part: Part) => void }) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const [letter, setLetter] = useState<AuthorityCommunication>(); // a draft that is opened again from the history
  const [start, setStart] = useState<LetterStart>(), [look, setLook] = useState<{ stage?: string; letter?: string }>({});
  const [group, setGroup] = useState("agreed");
  const publicUrl = getCampaignPublicUrl(organization, activeCampaign);
  const fill = (text: string) => say(text).split("{title}").join(activeCampaign.title).split("{link}").join(publicUrl);
  const own = (text: string) => renderCampaignMessage(text, { ...activeCampaign, shareUrl: publicUrl }, metrics);
  const drafts = [
    ["Progress so far", own(activeCampaign.participantUpdateMessage)],
    ["Please sign", activeCampaign.socialShareText ? `${activeCampaign.socialShareText} ${publicUrl}` : fill("Please support “{title}”. Sign here: {link}")],
    ["Taking it to the authority", fill("“{title}”: we are getting ready to hand the petition to the authority. Follow it and share it: {link}")],
    ["Volunteers wanted", fill("“{title}” needs volunteers to share the page, collect signatures and follow up near you: {link}")],
    ["Thank you", own(activeCampaign.thankYouMessage)],
    ["Reminder to the field team", fill("“{title}”: write every detail clearly on the sheet and hand in the sheets for review.")]
  ] as const;
  const message = broadcastMessage || drafts[0][1];

  const groups = [
    ["agreed", "Agreed to receive messages", (signer: Signer) => Boolean(signer.phone) && agreed(signer)],
    ["not", "Has not agreed", (signer: Signer) => Boolean(signer.phone) && !agreed(signer)],
    ["all", "Everyone with a phone number", (signer: Signer) => Boolean(signer.phone)],
    ["verified", "Verified", (signer: Signer) => Boolean(signer.phone) && signer.status === "verified"],
    ["waiting", "Not verified yet", (signer: Signer) => Boolean(signer.phone) && signer.status === "pending"],
    ["paper", "Signed on paper", (signer: Signer) => Boolean(signer.phone) && (signer.source === "scan" || signer.source === "field")]
  ] as const;
  const people = useRegister(campaignSigners.filter(groups.find(([id]) => id === group)![2]), (signer) => [signer.name, signer.phone, signer.email, canonicalFirstLocationLabel(signer)].join(" "), 10);

  const code = `ADMIN-${(activeCampaign.slug || "CAMPAIGN").toUpperCase().slice(0, 8)}`;
  const link = getCampaignReferralUrl(organization, activeCampaign, code);
  const texts = getConfiguredGrowthShareMessages({ campaign: activeCampaign, organization, referralLink: link });
  const leaders = useMemo(() => getReferralLeaderboard(campaignSigners).filter((leader) => leader.referredSignatures > 0).slice(0, 5), [campaignSigners]);
  const enc = encodeURIComponent;
  const places = [
    ["WhatsApp", whatsAppLink("", texts.whatsapp)], ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${enc(link)}`], ["X", `https://twitter.com/intent/tweet?text=${enc(texts.social)}`],
    ["Telegram", `https://t.me/share/url?url=${enc(link)}&text=${enc(texts.social)}`], ["LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${enc(link)}`], [say("Email"), `mailto:?subject=${enc(texts.emailSubject)}&body=${enc(texts.emailBody)}`]
  ] as const;
  async function shareHere() {
    if (navigator.share) {
      try { await navigator.share({ title: activeCampaign.title, text: texts.social, url: link }); return; } catch { /* closed by the person, or not possible here: copy instead */ }
    }
    onCopyText(link);
  }
  const services = [
    ["SMS", integrations.smsProvider, integrations.smsSenderId], ["WhatsApp", integrations.whatsappProvider, integrations.whatsappSenderId], ["Email", integrations.emailProvider, integrations.emailSender], ["Voice calls", "Not configured", ""]
  ] as const;

  return (
    <section className="v-run" aria-labelledby="messages-title">
      <header className="v-run-head">
        <h1 id="messages-title">{say("Messages and sharing")}</h1>
        <p>{say("Write once, then send from your own phone or share the campaign page. VoiceUp does not send anything by itself yet.")}</p>
      </header>
      <SectionTabs label={say("Parts of messages")} activeTab={part} onChange={(next) => { setLetter(undefined); setStart(undefined); setLook({}); setPart(next as Part); }} tabs={[
        { id: "write", label: say("Write to supporters") }, { id: "share", label: say("Share the campaign page") }, { id: "overview", label: engagementPhrase(language, "Contact with authorities") }, { id: "hub", label: say("Authority communication") }, { id: "history", label: say("Communication history") }, { id: "services", label: say("Message services") }
      ]} />
      {copiedMessage && <p className="success-message" role="status">{copiedMessage}</p>}

      {part === "write" && <div className="v-run-part v-write">
        <section><h2>{say("Your message")}</h2>
          <label className="v-find"><span>{say("Start from")}</span><select value={drafts.find(([, text]) => text === message)?.[0] ?? ""} onChange={(event) => setBroadcastMessage(drafts.find(([name]) => name === event.target.value)?.[1] ?? "")}>
            {!drafts.some(([, text]) => text === message) && <option value="">{say("My own words")}</option>}
            {drafts.map(([name]) => <option key={name} value={name}>{say(name)}</option>)}</select></label>
          <label className="v-find v-words"><span>{say("Message")}</span><textarea rows={8} value={message} onChange={(event) => setBroadcastMessage(event.target.value)} /></label>
          <div className="v-run-ways"><button type="button" className="secondary-button" onClick={() => onCopyText(message)}><Copy size={16} aria-hidden="true" /> {say("Copy message")}</button><a className="secondary-link-button" href={whatsAppLink("", message)} target="_blank" rel="noreferrer">{say("Send to a WhatsApp group")}</a></div>
          <p className="v-run-note">{say("A person can be written to only on a channel they agreed to. The links open your own WhatsApp or SMS app; VoiceUp cannot see whether a message arrived.")}</p>
        </section>
        <section><h2>{say("Send to")}</h2>
          {campaignSigners.length === 0 ? <Empty title={say("Nobody has signed yet")}>{say("Share the campaign page or take paper sheets out. Each person appears here as soon as they sign.")}</Empty> : <>
            <div className="v-run-bar" data-start="">
              <label className="v-find"><span>{say("Show")}</span><select value={group} onChange={(event) => setGroup(event.target.value)}>{groups.map(([id, name, test]) => <option key={id} value={id}>{say(name)} ({number(campaignSigners.filter(test).length)})</option>)}</select></label>
              <label className="v-find"><span>{say("Find by name, phone or place")}</span><input type="search" value={people.query} onChange={(event) => people.setQuery(event.target.value)} /></label>
            </div>
            {people.total === 0 ? <Empty title={say(group === "agreed" && !people.query ? "Nobody has agreed to messages yet" : "Nobody matches")} action={<button type="button" className="secondary-button" onClick={() => { setGroup("all"); people.setQuery(""); }}>{say("Show everyone")}</button>} /> : <>
              <ul className="v-rows">{people.shown.map((signer) => <li key={signer.id}>
                <div><strong>{signer.name || say("No name given")}</strong><p>{agreed(signer) ? signer.phone : say(refusesMessages(signer) ? "Asked for no messages" : "Has not agreed to SMS or WhatsApp")}</p></div>
                {agreed(signer) ? <div className="v-run-ways">
                  {agreedTo(signer, "whatsapp") && <a className="v-quiet" href={whatsAppLink(signer.phone, message)} target="_blank" rel="noreferrer" aria-label={`WhatsApp: ${signer.name || signer.phone}`}>WhatsApp</a>}
                  {agreedTo(signer, "sms") && <a className="v-quiet" href={smsLink(signer.phone, message)} aria-label={`SMS: ${signer.name || signer.phone}`}>SMS</a>}</div> : <span />}
              </li>)}</ul>
              <RegisterFoot register={people} /></>}</>}
        </section>
      </div>}

      {part === "share" && <div className="v-run-part v-write">
        <section><h2>{say("Your sharing link")}</h2>
          <p className="v-link"><code>{link}</code></p>
          <div className="v-run-ways">
            <button type="button" className="primary-button" onClick={() => onCopyText(link)}><Copy size={16} aria-hidden="true" /> {say("Copy link")}</button>
            <button type="button" className="secondary-button" onClick={() => void shareHere()}><Share2 size={16} aria-hidden="true" /> {say("Share from this device")}</button>
          </div>
          <h3>{say("Post it on")}</h3>
          <div className="v-run-ways">{places.map(([name, href]) => <a key={name} className="v-quiet" href={href} target="_blank" rel="noreferrer">{name}</a>)}</div>
          <h3>{say("Who brought the most people")}</h3>
          {leaders.length === 0 ? <p className="v-run-note">{say("Nobody has invited anyone yet")}. {say("After signing, each supporter gets a link of their own to share. People who sign through it are counted here.")}</p> :
            <table className="v-run-table" data-pair=""><tbody>{leaders.map((leader) => <tr key={leader.code}><th scope="row">{leader.label}<small>{leader.location}</small></th><td className="num">{number(leader.referredSignatures)}</td></tr>)}</tbody></table>}
        </section>
        <section><h2>{say("QR code for posters")}</h2>
          <ReferralQrPreview value={link} label={say("Scan to sign")} caption={activeCampaign.title} />
          <div className="v-run-ways">
            <button type="button" className="secondary-button" onClick={() => downloadQrPosterSvg({ campaign: activeCampaign, organizationName: organization.name, url: link, referralCode: code })}><Download size={16} aria-hidden="true" /> {say("Download poster")}</button>
            <button type="button" className="secondary-button" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> {say("Print this page")}</button>
          </div>
        </section>
      </div>}

      {part === "overview" && <EngagementOverview key={activeCampaign.id} campaign={activeCampaign} authorities={authorities ?? []} onOpenAuthorities={onOpenAuthorities} onWrite={(next) => { setLetter(undefined); setStart(next); setPart("hub"); }} onOpenStage={(stage, id) => { setLook({ stage, letter: id }); setPart("history"); }} />}
      {part === "hub" && <CampaignCommunicationHub key={`${activeCampaign.id} ${letter?.id ?? ""} ${start?.authorityId ?? ""} ${start?.summaryKey ?? ""} ${start?.seats?.map((item) => item.authorityId).join() ?? ""}`} start={start} campaign={activeCampaign} organization={organization} authorities={authorities} draft={letter} onOpenHistory={() => { setLetter(undefined); setPart("history"); }} />}
      {part === "history" && <AuthorityCommunicationHistory key={activeCampaign.id} campaign={activeCampaign} authorities={authorities} organisation={organization.name} startStage={look.stage} startLetter={look.letter} onWrite={(draft, next) => { setLetter(draft); setStart(next); setPart("hub"); }} />}

      {part === "services" && <div className="v-run-part">
        <p className="v-run-note">{say("With a message service connected, VoiceUp could send to many people at once and show what arrived. Until then nothing is sent, scheduled or counted here.")}</p>
        <table className="v-run-table"><thead><tr><th>{say("Service")}</th><th>{say("Status")}</th><th>{say("Next step")}</th></tr></thead>
          <tbody>{services.map(([name, provider, sender]) => { const ready = provider !== "Not configured" && Boolean(provider); return <tr key={name}><th scope="row">{say(name)}{ready && <small>{provider}{sender ? `, ${sender}` : ""}</small>}</th>
            <td data-label={say("Status")}><StatusText tone={ready ? "wait" : "plain"}>{say(ready ? "Chosen, not sending yet" : "Not connected")}</StatusText></td>
            <td data-label={say("Next step")}>{say(ready ? "VoiceUp has to confirm the account before messages can go out." : "VoiceUp connects a message service for your workspace when you ask.")}</td></tr>; })}</tbody></table>
      </div>}
    </section>
  );
}
