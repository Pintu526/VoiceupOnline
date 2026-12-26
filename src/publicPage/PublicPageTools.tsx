import { useState } from "react";
import type { Campaign, Organization } from "../types";
import type { Language } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import { phrase } from "../i18n/phrases";
import { getLocalizedCampaignContent } from "../i18n/campaignContent";
import { QrCodeGraphic } from "../components/QrCodeGraphic";
import { downloadQrPng } from "../utils/qr";
import { getCampaignPublicUrl } from "../utils/campaign";
import { printPoster } from "./poster";

const states: Record<Campaign["status"], string> = {
  Published: "Open. Everybody with the address can read and sign.", Draft: "Not open yet. Publish the campaign first; the address works from then on.",
  Paused: "Paused. People can read the page and cannot sign now.", Closed: "Closed. People can read the page and cannot sign any more."
};

/** What the team does with the public page: open it, send it, print it. */
export function PublicPageTools({ campaign, organization }: { campaign: Campaign; organization: Organization }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const [copied, setCopied] = useState(""), [paper, setPaper] = useState<Language>(language);
  const url = getCampaignPublicUrl(organization, campaign), open = campaign.status !== "Draft", title = getLocalizedCampaignContent(campaign, language).title || campaign.title, message = `${title}\n${say("Please read this and sign if you agree:")}\n${url}`;
  const copy = (kind: string, text: string) => void navigator.clipboard.writeText(text).then(() => { setCopied(kind); setTimeout(() => setCopied(""), 2000); }, () => setCopied("failed"));
  const ways: [string, string][] = [["WhatsApp", `https://wa.me/?text=${encodeURIComponent(message)}`], ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`], ["X", `https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`], ["Telegram", `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`]];
  return <section className="v-share" aria-labelledby="public-page-tools">
    <h1 id="public-page-tools">{say("Public page")}</h1><p className="v-share-state" data-open={campaign.status === "Published" || undefined}>{say(states[campaign.status])}</p>
    <div className="v-share-address"><code>{url}</code><button type="button" className="primary-button" onClick={() => copy("link", url)}>{say(copied === "link" ? "Copied" : "Copy the address")}</button><a className="secondary-link-button" href={url} target="_blank" rel="noreferrer">{say("Open as a visitor")}</a></div>
    {copied === "failed" && <p role="alert" className="error-message">{say("The address could not be copied. Select it and copy it by hand.")}</p>}
    <div className="v-share-parts"><div>
      <h2>{say("Send it")}</h2>
      {open ? <><p>{say("Each button opens the app with a ready message. You choose who gets it.")}</p><div className="v-share-ways">{ways.map(([name, href]) => <a key={name} className="secondary-link-button" href={href} target="_blank" rel="noreferrer">{name}</a>)}<a className="secondary-link-button" href={`mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(message)}`}>{say("Email")}</a></div>
        <details className="v-how"><summary>{say("The ready message")}</summary><blockquote>{message}</blockquote><button type="button" className="secondary-button" onClick={() => copy("words", message)}>{say(copied === "words" ? "Copied" : "Copy the message")}</button></details></>
        : <p>{say("Sending starts when the campaign is published.")}</p>}
    </div><div>
      <h2>{say("Print it")}</h2>
      <div className="v-share-print"><QrCodeGraphic value={url} label={say("Code that opens the public page")} /><div><p>{say("An A4 page with the title and a large code, for walls, shops and meetings.")}</p>
        <label>{say("Language of the poster")}<select value={paper} onChange={(event) => setPaper(event.target.value as Language)}><option value="en">English</option><option value="hi">हिन्दी</option><option value="or">ଓଡ଼ିଆ</option></select></label>
        <div className="v-share-ways"><button type="button" className="primary-button" onClick={() => { const text = getLocalizedCampaignContent(campaign, paper); void printPoster({ title: text.title || campaign.title, line: text.description || "", by: organization.name, url, language: paper }); }}>{say("Print or save as PDF")}</button><button type="button" className="secondary-button" onClick={() => void downloadQrPng(url, `${campaign.slug || "campaign"}-code.png`)}>{say("Only the code")}</button></div></div></div>
    </div></div>
    <h2 className="v-share-seen">{say("The page as people see it")}</h2>
  </section>;
}
