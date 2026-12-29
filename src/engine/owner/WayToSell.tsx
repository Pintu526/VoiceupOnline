import { ArrowRight } from "lucide-react";
import type { OwnerTranslate } from "./copy";
/** The designer only makes drafts, and only VoiceUp puts them online. Whoever wants to sell is shown the way that opens a marketplace now. */
export function WayToSell({ t }: { t: OwnerTranslate }) {
  return <aside className="eo-way" aria-labelledby="eo-way"><div><h2 id="eo-way">{t("sellTitle")}</h2><p>{t("sellHelp")}</p></div>
    <a className="vu-button" data-variant="primary" href="/engine/apps/business">{t("sellGo")}<ArrowRight size={18} aria-hidden="true" /></a></aside>;
}
