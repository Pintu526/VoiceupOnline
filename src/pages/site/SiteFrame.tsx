import { useState, type ReactNode } from "react";
import { Menu, X } from "lucide-react";
import { ProductMark, type VoiceUpProductKey } from "../../design/kit";
import { LanguageSwitcher, useTranslation } from "../../i18n";
import { siteWord } from "./copy";
import "./site.css";

/** One header for every public VoiceUp page. A product page passes its own mark, name and links. */
export function SiteHeader({ product = "os", name = "VoiceUp", home = "/", links, account }: {
  product?: VoiceUpProductKey; name?: string; home?: string; links: ReactNode; account: ReactNode;
}) {
  const { language } = useTranslation(); const [open, setOpen] = useState(false);
  return <header className="st-header" data-open={open || undefined}>
    <a className="st-skip" href="#main">{siteWord(language, "skip")}</a>
    <div className="st-bar">
      <a className="st-brand" href={home} aria-label={home === "/" ? siteWord(language, "home") : name}><ProductMark product={product} size={34} /><span>{name}</span></a>
      {links && <button className="st-menu" type="button" aria-expanded={open} aria-controls="st-links" onClick={() => setOpen(value => !value)}>{open ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}<span>{siteWord(language, "menu")}</span></button>}
      {links && <nav id="st-links" className="st-links" aria-label={`${name} navigation`}>{links}</nav>}
      <div className="st-tools"><LanguageSwitcher />{account}</div>
    </div>
  </header>;
}

export function SiteFooter() {
  const { language, t } = useTranslation(); const w = (key: Parameters<typeof siteWord>[1]) => siteWord(language, key);
  return <footer className="st-footer"><div>
    <a className="st-brand" href="/"><ProductMark size={30} /><span>VoiceUp Business OS</span></a>
    <nav aria-label="VoiceUp"><a href="/campaignOS">CampaignOS</a><a href={`/engine?lang=${language}`}>VoiceUp Engine</a><a href="/applications">{w("applications")}</a><a href="/login">{w("signIn")}</a></nav>
    <nav aria-label={w("legal")}><a href="/privacy">{t("landing.footer.privacy")}</a><a href="/terms">{t("landing.footer.terms")}</a><a href="/refund">{t("landing.footer.refund")}</a><a href="/data-deletion">{t("landing.footer.dataDeletion")}</a></nav>
  </div></footer>;
}
