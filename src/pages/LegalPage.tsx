import { Printer } from "lucide-react";
import { useTranslation } from "../i18n";
import { phrase } from "../i18n/phrases";
import { legalOrder, legalSections, legalText, type LegalPageKey, type LegalText } from "../legal/legalText";
import { SupportContactLine } from "../support/SupportContact";
import { SiteFooter, SiteHeader } from "./site/SiteFrame";
import { siteWord } from "./site/copy";
import "./site/legal.css";

const names: Record<LegalPageKey, readonly [title: string, about: string]> = {
  privacy: ["Privacy policy", "What VoiceUp knows about you, why, for how long, and who else sees it."],
  terms: ["Terms of use", "What you may expect from VoiceUp, and what VoiceUp expects from you."],
  refund: ["Refunds and cancellation", "How to end a plan, and when money comes back."],
  "data-deletion": ["Delete my data", "How to see, correct or delete what is stored about you."]
};

export function LegalPage({ page, texts = legalText }: { page: LegalPageKey; texts?: Partial<Record<LegalPageKey, LegalText>> }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const text = texts[page], shown = legalSections(text, language), [title, about] = names[page];
  const day = (value: string) => new Date(`${value}T00:00:00+05:30`).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return <div className="st-page" data-product="os">
    <SiteHeader links={null} account={<a className="st-button" href="/login">{siteWord(language, "signIn")}</a>} />
    <main id="main" className="lg-main" tabIndex={-1}>
      <nav className="lg-pages" aria-label={say("Terms and policies")}><ul>{legalOrder.map((key) => <li key={key}><a href={`/${key}`} aria-current={key === page ? "page" : undefined}>{say(names[key][0])}</a></li>)}</ul></nav>
      <article className="lg-text" lang={shown?.language}>
        <h1>{say(title)}</h1><p className="lg-about">{say(about)}</p>
        {shown && text ? <>
          <p className="lg-version">{text.company} · {say("In force from")} {day(text.inForceFrom)} · {say("Version")} {text.version} <button type="button" className="lg-print" onClick={() => window.print()}><Printer size={18} aria-hidden="true" />{say("Print")}</button></p>
          {shown.language !== language && <p className="lg-note">{say("This text is not available in your language yet.")}</p>}
          {shown.sections.length > 3 && <nav className="lg-contents" aria-label={say("On this page")}><h2>{say("On this page")}</h2><ol>{shown.sections.map((section, at) => <li key={section.heading}><a href={`#part-${at + 1}`}>{section.heading}</a></li>)}</ol></nav>}
          {shown.sections.map((section, at) => <section key={section.heading} id={`part-${at + 1}`}><h2>{section.heading}</h2>{section.paragraphs.map((words, n) => <p key={n}>{words}</p>)}</section>)}
        </> : <section className="lg-waiting"><h2>{say("This text is not published yet")}</h2><p>{say("It appears here once it has been approved, with the date from which it applies.")}</p></section>}
        <SupportContactLine topic={title} />
      </article>
    </main>
    <SiteFooter />
  </div>;
}
