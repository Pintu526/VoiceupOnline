import type { ReactNode } from "react";
import { useTranslation } from "../../i18n";
import type { VoiceUpProduct } from "../voiceUpProducts";
import { marketingApplicationDefinitions } from "../marketingApplications";
import { SiteFooter, SiteHeader } from "./SiteFrame";
import { siteWord, type SiteWord } from "./copy";

const trades = ["goudhan", "panditOnline", "teachToday", "homeNurseHub", "cateringHub"];
/** The address people type to reach each task, so a visitor can go by need and not by product name. */
const needs: readonly [SiteWord, SiteWord, "campaignos" | "engine" | "account"][] = [["w1", "w1n", "campaignos"], ["w2", "w2n", "campaignos"], ["w3", "w3n", "campaignos"], ["w4", "w4n", "engine"], ["w5", "w5n", "engine"], ["w6", "w6n", "account"]];

export function HomePage({ account, menu, products }: { account: ReactNode; menu: ReactNode; products: readonly VoiceUpProduct[] }) {
  const { language, t } = useTranslation(); const w = (key: SiteWord, values?: Record<string, string>) => siteWord(language, key, values);
  const product = (key: string) => products.find(item => item.key === key);
  const campaign = product("campaignos"), engine = product("engine");
  return <div className="st-page" data-product="os">
    <SiteHeader links={<>{menu}<a href="/applications">{w("applications")}</a></>} account={account} />
    <main id="main" tabIndex={-1}>
      <section className="st-hero">
        <h1><span>{w("h1a")}</span> <span>{w("h1b")}</span></h1>
        <p>{w("intro")}</p>
      </section>
      <section className="st-doors" id="products">
        {campaign && <article id={campaign.sectionId} data-product="campaign">
          <div className="st-door-words"><h2>{campaign.name}</h2><h3>{w("campaignTitle")}</h3><p>{w("campaignText")}</p>
            <p className="st-actions"><a className="st-button" href={campaign.start?.href}>{w("start")}</a><a className="st-more" href={campaign.href(language)}>{w("see", { p: campaign.name })}</a></p></div>
          <div className="st-door-picture" aria-hidden="true"><img className="st-wide" src="/site/command.webp" alt="" width="1200" height="750" /><img className="st-phone" src="/site/petition-phone.webp" alt="" width="390" height="780" /></div>
        </article>}
        {engine && <article id={engine.sectionId} data-product="engine">
          <div className="st-door-words"><h2>{engine.name}</h2><h3>{w("engineTitle")}</h3><p>{w("engineText")}</p>
            <p className="st-actions"><a className="st-button" href="/engine/apps/business">{w("business")}</a><a className="st-more" href={engine.href(language)}>{w("see", { p: engine.name })}</a></p></div>
          <div className="st-door-picture" aria-hidden="true"><img className="st-wide" src="/site/builder.webp" alt="" width="1200" height="750" loading="lazy" /><img className="st-phone" src="/site/shop-phone.webp" alt="" width="390" height="780" loading="lazy" /></div>
        </article>}
        <p className="st-note">{w("picture")}</p>
      </section>
      <section className="st-wrap st-needs" id="lifecycle">
        <h2>{w("want")}</h2>
        <ul>{needs.map(([title, note, key]) => { const target = product(key); const href = key === "account" ? "/login" : target?.href(language) ?? "/applications";
          return <li key={title}><a href={href}><strong>{w(title)}</strong><span>{w(note)}</span><em data-product={key === "engine" ? "engine" : key === "account" ? "os" : "campaign"}>{key === "account" ? w("account") : target?.name}</em></a></li>; })}</ul>
      </section>
      <section className="st-three"><div className="st-wrap">
        <div><h2>{w("threeTitle")}</h2><p>{w("threeText")}</p></div>
        <div className="st-scripts"><p lang="en">Safer roads for every school</p><p lang="hi">हर स्कूल के लिए सुरक्षित सड़कें</p><p lang="or">ପ୍ରତ୍ୟେକ ବିଦ୍ୟାଳୟ ପାଇଁ ସୁରକ୍ଷିତ ରାସ୍ତା</p></div>
      </div></section>
      <section className="st-wrap st-trades" id="applications">
        <div><h2>{w("tradesTitle")}</h2><p>{w("tradesText")}</p><a className="st-more" href="/applications">{w("all")}</a></div>
        <ul>{marketingApplicationDefinitions.filter(app => trades.includes(app.key)).map(app => <li key={app.key}><a href={`/applications/${app.key}`}><strong>{t(`landing.saas.apps.${app.key}.name`).replace(/ (Marketplace )?SaaS$/, "")}</strong><span>{t(`landing.saas.apps.${app.key}.description`)}</span></a></li>)}</ul>
      </section>
    </main>
    <SiteFooter />
  </div>;
}
