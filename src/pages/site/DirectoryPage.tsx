import { useState, type ReactNode } from "react";
import { ProductMark, StatusText } from "../../design/kit";
import { useTranslation } from "../../i18n";
import type { VoiceUpProduct } from "../voiceUpProducts";
import { siteWord, type SiteWord } from "./copy";
import "./site.css";

export interface DirectoryApplication { key: string; name: string; description: string; highlights: string[]; hasDetailPage?: false; enabled: boolean }
type Kind = "all" | "now" | "planned";

/** Everything VoiceUp offers, on one page that can be searched and compared. Status words say plainly what cannot be used yet. */
export function DirectoryPage({ products, applications, onOpen, onTeam, tour }: {
  products: readonly VoiceUpProduct[]; applications: readonly DirectoryApplication[]; onOpen: (key: string) => void; onTeam: () => void; tour: ReactNode;
}) {
  const { language } = useTranslation(); const w = (key: SiteWord, values?: Record<string, string>) => siteWord(language, key, values);
  const [query, setQuery] = useState(""); const [kind, setKind] = useState<Kind>("all"); const [playing, setPlaying] = useState(false);
  const wanted = query.trim().toLocaleLowerCase(language); const match = (...text: string[]) => !wanted || text.join(" ").toLocaleLowerCase(language).includes(wanted);
  const mains = [
    { key: "campaignos", mark: "campaign" as const, title: w("campaignTitle"), text: w("campaignText"), more: [w("w1"), w("w2"), w("w3")], start: { href: "/campaignOS/create", label: w("start") } },
    { key: "engine", mark: "engine" as const, title: w("engineTitle"), text: w("engineText"), more: [w("w4"), w("w5")], start: { href: "/engine/apps/business", label: w("business") } }
  ].flatMap(item => { const product = products.find(p => p.key === item.key); return product && kind !== "planned" && match(product.name, item.title, item.text, ...item.more) ? [{ ...item, product }] : []; });
  const others = applications.filter(app => !["voiceup", "campaign"].includes(app.key) && kind !== "now" && match(app.name, app.description, ...app.highlights));
  const rows: [SiteWord, SiteWord, SiteWord][] = [["cWho", "cWhoC", "cWhoE"], ["cGet", "cGetC", "cGetE"], ["cTeam", "cTeamC", "cTeamE"], ["cMoney", "cMoneyC", "cMoneyE"]];
  return <div className="st-wrap st-directory">
    <header><h1>{w("dTitle")}</h1><p>{w("dText")}</p></header>
    <div className="st-find" role="search">
      <label><span>{w("find")}</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div role="group" aria-label={w("dTitle")}>{([["all", "allKinds"], ["now", "openNow"], ["planned", "planned"]] as const).map(([key, label]) => <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}>{w(label)}</button>)}</div>
    </div>
    <div aria-live="polite">
      {mains.length > 0 && <ul className="st-mains">{mains.map(item => <li key={item.key} data-product={item.mark}>
        <ProductMark product={item.mark} size={52} />
        <div><h2>{item.product.name}</h2><StatusText tone={item.key === "engine" ? "wait" : "ok"}>{w(item.key === "engine" ? "preview" : "openNow")}</StatusText><h3>{item.title}</h3><p>{item.text}</p></div>
        <p className="st-actions"><a className="st-button" href={item.product.href(language)}>{w("open")} {item.product.name}</a><a className="st-more" href={item.start.href}>{item.start.label}</a></p>
      </li>)}</ul>}
      {others.length > 0 && <section className="st-planned"><h2>{w("tradesTitle")}</h2><p>{w("tradesText")}</p><ul>{others.map(app => <li key={app.key}>
        <strong>{app.name.replace(/ (Marketplace )?SaaS$/, "")}</strong><span>{app.description}</span><StatusText>{w("planned")}</StatusText>
        {app.hasDetailPage === false ? <span /> : <button type="button" className="st-more" aria-label={`${w("details")}: ${app.name}`} onClick={() => onOpen(app.key)}>{w("details")}</button>}
      </li>)}</ul></section>}
      {!mains.length && !others.length && <p className="st-none">{w("none", { q: query })} <button type="button" className="st-more" onClick={() => { setQuery(""); setKind("all"); }}>{w("clear")}</button></p>}
    </div>
    <section className="st-compare"><h2>{w("compare")}</h2><div className="st-scroll"><table>
      <thead><tr><td /><th scope="col">CampaignOS</th><th scope="col">VoiceUp Engine</th></tr></thead>
      <tbody>{rows.map(([label, a, b]) => <tr key={label}><th scope="row">{w(label)}</th><td data-label="CampaignOS">{w(a)}</td><td data-label="VoiceUp Engine">{w(b)}</td></tr>)}</tbody>
    </table></div></section>
    <section className="st-tour"><button type="button" className="st-more" aria-expanded={playing} onClick={() => setPlaying(value => !value)}>{w("tour")}</button> <button type="button" className="st-more" onClick={onTeam}>{w("team")}</button>{playing && tour}</section>
  </div>;
}
