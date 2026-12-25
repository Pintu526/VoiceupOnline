import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";
import { VoiceUpMark } from "../components/VoiceUpMark";
import { LanguageSwitcher, useTranslation } from "../i18n";
import { civicInkText } from "./civicInkCopy";
import type { VoiceUpProduct } from "./voiceUpProducts";
import { marketingApplicationDefinitions, type MarketingApplicationKey } from "./marketingApplications";
import "./approved-home.css";

const stages = [
  ["organise", "#245bc3", ["teams", "roles", "geography", "coordinators"]],
  ["plan", "#6545a4", ["campaigns", "events", "objectives"]],
  ["act", "#087f78", ["field", "supporters", "tasks"]],
  ["fund", "#936018", ["subscriptions", "records"]],
  ["prove", "#385e86", ["documents", "reports", "audit"]],
  ["grow", "#a03e65", ["crm", "referrals", "recognition"]]
] as const;
const showcase: Partial<Record<MarketingApplicationKey, string>> = {
  goudhan: "#087f78", panditOnline: "#a05b24", teachToday: "#245bc3",
  homeNurseHub: "#a03e65", cateringHub: "#936018"
};
const services = ["identity", "geography", "workflows", "evidence", "analytics", "localization"];
const accent = (color: string) => ({ "--accent": color } as CSSProperties);

export function ApprovedHome({ account, products }: { account: ReactNode; products: readonly VoiceUpProduct[] }) {
  const { language, t } = useTranslation();
  const copy = (key: string) => t("approvedHome." + key);
  const [active, select] = useState(0);
  // A cross-document fragment can arrive before React mounts its target.
  useLayoutEffect(() => {
    const target = window.location.hash.slice(1);
    if (["products", "lifecycle", "applications"].includes(target)) {
      document.getElementById(target)?.scrollIntoView({ behavior: "instant" });
    }
  }, []);
  const [stage, , chips] = stages[active];
  const explore = <a className="btn white" href="#products">{copy("explore")} →</a>;
  return <div id="approved-home">
    <a className="skip" href="#top">{civicInkText(language, "skip")}</a>
    <header><nav>
      <a className="brand" href="#top"><VoiceUpMark /><span>VoiceUp<small>BUSINESS OS</small></span></a>
      <div className="navlinks">
        <a href="#products">{civicInkText(language, "products")}</a>
        <a href="#lifecycle">{copy("how")}</a>
        <a href="#applications">{copy("apps")}</a>
        {account}
      </div>
      <LanguageSwitcher />
    </nav></header>
    <main id="top" tabIndex={-1}>
      <section className="hero"><div className="wrap hero-grid">
        <div>
          <span className="eyebrow">{copy("eyebrow")}</span>
          <h1>{copy("first")}<br/><em>{copy("second")}</em></h1>
          <p>{copy("intro")}</p>
          <div className="actions">{explore}<a className="btn outline" href="#applications">{copy("discover")}</a></div>
        </div>
        <div className="architecture">
          <div className="industries">{["campaigns","education","commerce","services"].map(k => <span key={k}>{copy(k)}</span>)}</div>
          <div className="connector"/>
          <div className="platforms">{products.map(p => <div key={p.key}>{p.name}<small>{copy(p.key)}</small></div>)}</div>
          <div className="connector"/>
          <div className="foundation"><b>VoiceUp Business OS</b><small>{copy("base")}</small></div>
        </div>
      </div></section>
      <section className="wrap section" id="products">
        <span className="kicker">{copy("our")}</span><h2>{copy("connected")}</h2>
        <div className="products">{products.map(p => <article key={p.key} id={p.sectionId} className={"product " + (p.applicationKey ?? p.key)}>
          <div className="product-copy">
            <div><span className="tag">{copy(p.key).toUpperCase()}</span>
            <h3>{p.name}</h3><p>{copy(p.key + "Description")}</p></div>
            <div className="product-actions"><a href={p.href(language)} className={"btn " + (p.start ? "blue" : "teal")}>{copy(p.key + "Action")} →</a>
            {p.start && <a href={p.start.href} className="textlink">{copy("trial")} →</a>}</div>
          </div>
          <div className="preview">
            <div className="previewbar">● ● ● <span>{p.name}</span></div>
            {p.key === "campaignos" ? <div className="mock">
              <aside>{copy("overview")}{stages.map(([k]) => <div key={k}>{copy(k)}</div>)}</aside>
              <div><b>{copy("command")}</b>
                <div className="metrics"><span>{copy("supporters")}<br/>—</span><span>{copy("fieldTeams")}<br/>—</span></div>
                <div className="bars"><i/><i/><i/><i/><i/></div><small>{copy("illustration")}</small>
              </div>
            </div> : <div className="engine-mock">
              <b>{copy("myApps")}</b>
              <div className="mockcards">{["configure","publish","operate"].map((k,i) => <span key={k}>0{i+1}<br/><b>{copy(k)}</b></span>)}</div>
              <small>{copy("illustration")}</small>
            </div>}
          </div>
        </article>)}</div>
      </section>
      <section className="band" id="lifecycle"><div className="wrap section">
        <span className="kicker">{copy("cycle")}</span><h2>{copy("growth")}</h2>
        <div className="tabs" role="tablist" aria-label={copy("cycle")} id="tabs">
          {stages.map(([k,color],i) => <button key={k} id={"tab-"+k} role="tab" type="button" style={accent(color)}
            aria-selected={i===active} aria-controls="stage" tabIndex={i===active ? 0 : -1}
            onClick={() => select(i)} onKeyDown={event => {
              const n = stages.length;
              const next = ({ ArrowRight:(i+1)%n, ArrowLeft:(i+n-1)%n, Home:0, End:n-1 } as Record<string, number>)[event.key];
              if (typeof next !== "number") return;
              event.preventDefault();
              select(next);
              document.getElementById("tab-"+stages[next][0])?.focus();
            }}>{copy(k)}</button>)}
        </div>
        <div className="stage" id="stage" role="tabpanel" aria-labelledby={"tab-"+stage} tabIndex={0}>
          <h3>{copy(stage+"Title")}</h3><p>{copy(stage+"Text")}</p>
          <div className="chips">{chips.map(k => <span key={k}>{copy(k)}</span>)}</div>
        </div>
      </div></section>
      <section className="wrap section" id="applications">
        <span className="kicker">{copy("ecosystem")}</span><h2>{copy("vision")}</h2>
        <p className="muted"><a href="/applications">{copy("plannedApps")}</a></p>
        <div className="apps" id="apps">{marketingApplicationDefinitions.map(app => {
          const color = showcase[app.key];
          if (!color) return null;
          return <article key={app.key} className="app" style={accent(color)}>
            <strong><a href={"/applications/"+app.key}>{t("landing.saas.apps."+app.key+".name")}</a></strong>
            <p>{copy(app.key)}</p><span className="status">{app.enabled ? t("landing.saas.status."+app.status) : copy("planned")}</span>
          </article>;
        })}</div>
      </section>
      <section className="band"><div className="wrap section">
        <span className="kicker">{copy("shared")}</span><h2>{copy("reuse")}</h2>
        <div className="services" id="services">{services.map(k => <article className="service" key={k}>
          <strong>{copy(k)}</strong><p>{copy(k+"Text")}</p>
        </article>)}</div>
        <p className="muted fine">{copy("availability")}</p>
      </div></section>
      <section className="wrap section closing">
        <div><h2>{copy("initiative")}</h2><p>{copy("right")}</p></div>
        <a className="btn dark" href="#products">{copy("explore")} →</a>
      </section>
    </main>
    <footer><div className="wrap"><b>VoiceUp Business OS</b><span>
      <a href="/privacy">{t("landing.footer.privacy")}</a> · <a href="/terms">{t("landing.footer.terms")}</a> · <a href="/refund">{t("landing.footer.refund")}</a> · <a href="/data-deletion">{t("landing.footer.dataDeletion")}</a>
    </span></div></footer>
  </div>;
}
