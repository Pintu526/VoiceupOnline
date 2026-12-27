import "../pages/site/site.css";
import "./movement.css";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { LanguageSwitcher, useTranslation } from "../i18n";
import { phrase } from "../i18n/phrases";
import { siteWord } from "../pages/site/copy";
import { campaignPathHere, getPublicCampaignUrl } from "../utils/links";
import { setPageMetadata } from "../utils/seo";
import { listPortalCampaigns, loadPublicCampaign } from "../backend";
import { getPublicCampaignPresentation } from "../config/publicCampaignPresentation";
import { loadPortal, stateOf, type Portal, type PortalCampaign, type PortalState } from "./directory.ts";
import { PLATFORM, formerCampaign, type PortalPlace } from "./portalHost.ts";

/** A customer's address has its homepage at "/"; VoiceUp's own list belongs to CampaignOS. */
const paths = (domain: string) => domain === PLATFORM ? { home: "/campaignOS", list: "/campaignOS/campaigns", name: "CampaignOS" } : { home: "/", list: "/campaigns", name: domain };
const numberTag = { en: "en-IN", hi: "hi-IN", or: "or-IN" } as const;
function usePortalWords() {
  const { language, t } = useTranslation();
  return { language, say: (english: string) => phrase(language, english), figure: (n: number) => n.toLocaleString(numberTag[language]),
    own: (c: PortalCampaign) => {
      // A campaign with a page design of its own is called and pictured here as it is there.
      const design = getPublicCampaignPresentation(c.slug), page = design?.words;
      return { title: c.words[language]?.title || (page ? t(page.title) : c.title), description: c.words[language]?.description || (page ? t(page.summary) : c.description), image: design?.cardAsset || c.image };
    } };
}

function PortalHeader({ portal, domain, place }: { portal?: Portal; domain: string; place: PortalPlace }) {
  const { language, say } = usePortalWords(), to = paths(domain), name = portal?.words[language]?.name || portal?.name || to.name;
  return <header className="st-header mv-header"><a className="st-skip" href="#main">{siteWord(language, "skip")}</a><div className="st-bar">
    <a className="st-brand" href={to.home}>{portal?.logo && <img src={portal.logo} alt="" width="38" height="38" />}<span>{name}</span></a>
    <nav className="mv-links" aria-label={name}><a href={to.list} aria-current={place === "campaigns" ? "page" : undefined}>{say("All campaigns")}</a><a href="/account">{say("My account")}</a></nav>
    <div className="st-tools"><LanguageSwitcher /></div></div></header>;
}

function Share({ campaign, title }: { campaign: PortalCampaign; title: string }) {
  const { say } = usePortalWords(), [copied, setCopied] = useState(false), url = getPublicCampaignUrl(campaign.slug);
  const share = async () => { try { if (navigator.share) await navigator.share({ title, url }); else { await navigator.clipboard.writeText(url); setCopied(true); } } catch { /* the person closed the share menu */ } };
  return <><button type="button" className="st-more" onClick={() => void share()} aria-label={`${say("Share campaign")}: ${title}`}>{say("Share campaign")}</button><span role="status" className="mv-copied">{copied ? say("Link copied") : ""}</span></>;
}

function Entry({ campaign, large }: { campaign: PortalCampaign; large?: boolean }) {
  const { say, own, figure } = usePortalWords(), { title, description, image } = own(campaign), state = stateOf(campaign), href = campaignPathHere(campaign.slug);
  const share = campaign.goal ? Math.min(100, Math.round(campaign.signatures / campaign.goal * 100)) : 0;
  return <article className={large ? "mv-entry mv-large" : "mv-entry"} data-state={state}>
    <a className="mv-picture" href={href} tabIndex={-1} aria-hidden="true">{image ? <img src={image} alt="" loading={large ? "eager" : "lazy"} style={campaign.imagePosition && image === campaign.image ? { objectPosition: campaign.imagePosition } : undefined} /> : <span>{title.slice(0, 1)}</span>}</a>
    <div className="mv-words">
      <h2><a href={href}>{title}</a></h2>
      <p className="mv-from">{[campaign.organization, campaign.place, state === "ended" ? say("Ended") : state === "later" ? say("Opens later") : ""].filter(Boolean).join(", ")}</p>
      {description && <p className="mv-text">{description}</p>}
      <p className="mv-count"><strong>{figure(campaign.signatures)}</strong> {say("signatures")}{campaign.goal > 0 && <span> {say("Goal")} {figure(campaign.goal)}</span>}</p>
      {campaign.goal > 0 && <div className="mv-bar" aria-hidden="true"><i style={{ inlineSize: `${share}%` }} /></div>}
      <p className="st-actions"><a className="st-button" href={href} aria-label={`${say(state === "open" ? "Read and sign" : "Read the campaign")}: ${title}`}>{say(state === "open" ? "Read and sign" : "Read the campaign")}</a><Share campaign={campaign} title={title} /></p>
    </div>
  </article>;
}

function Figures({ portal }: { portal: Portal }) {
  const { say, figure } = usePortalWords();
  if (portal.campaigns.length < 2) return null;
  return <div className="mv-figures"><dl>
    <div><dt>{say("campaigns")}</dt><dd>{figure(portal.campaigns.length)}</dd></div>
    {portal.supporters !== null && <div><dt>{say("people")}</dt><dd>{figure(portal.supporters)}</dd></div>}
    <div><dt>{say("signatures in all campaigns")}</dt><dd>{figure(portal.participations)}</dd></div></dl>
    {portal.supporters !== null && <p>{say("Somebody who signs two campaigns is counted once under people and twice under signatures.")}</p>}</div>;
}

function Home({ portal }: { portal: Portal }) {
  const { language, say } = usePortalWords(), [first, ...rest] = portal.campaigns, name = portal.words[language]?.name || portal.name;
  return <><section className="mv-hero"><h1>{name || say("Campaigns you can support")}</h1><p>{portal.words[language]?.intro || portal.intro || say("Read each one and sign the ones you agree with. Every campaign is signed separately.")}</p><Figures portal={portal} /></section>
    {first ? <section className="mv-list"><Entry campaign={first} large />{rest.slice(0, 11).map((c) => <Entry key={c.id} campaign={c} />)}
      {rest.length > 11 && <p><a className="st-more" href={paths(portal.domain).list}>{say("All campaigns")}</a></p>}</section> : <Nothing />}</>;
}
const Nothing = () => <p className="mv-none" role="status">{usePortalWords().say("No campaign is open here at the moment. Please come back later.")}</p>;

function All({ portal }: { portal: Portal }) {
  const { say, own } = usePortalWords(), [find, setFind] = useState(""), [state, setState] = useState<PortalState | "all">("all");
  const shown = useMemo(() => { const parts = find.toLocaleLowerCase().split(/\s+/).filter(Boolean); return portal.campaigns.filter((c) => (state === "all" || stateOf(c) === state) &&
    parts.every((part) => [c.title, own(c).title, c.place, c.organization].join(" ").toLocaleLowerCase().includes(part))); }, [portal, find, state, own]);
  const states = (["all", "open", "later", "ended"] as const).filter((s) => s === "all" || portal.campaigns.some((c) => stateOf(c) === s));
  return <><section className="mv-hero"><h1>{say("All campaigns")}</h1>{!portal.complete && portal.campaigns.length > 0 && <p role="status">{say("The full list cannot be read at the moment.")}</p>}</section>
    {portal.campaigns.length === 0 ? <Nothing /> : <section className="mv-list">
      {portal.campaigns.length > 3 && <div className="st-find mv-find"><label><span>{say("Find a campaign")}</span><input type="search" value={find} placeholder={say("Title, place or organisation")} onChange={(e) => setFind(e.target.value)} /></label>
        {states.length > 2 && <div role="group" aria-label={say("Campaigns")}>{states.map((s) => <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)}>{say({ all: "All", open: "Open now", later: "Opens later", ended: "Ended" }[s])}</button>)}</div>}</div>}
      {shown.map((c) => <Entry key={c.id} campaign={c} />)}
      {shown.length === 0 && <p className="mv-none" role="status">{say("No campaign matches this. Try fewer words or choose “All”.")}</p>}</section>}</>;
}

/** The homepage of a customer's own web address and its list of campaigns. `otherwise` is what the address showed before this existed. */
export function MovementPortal({ domain, place, otherwise }: { domain: string; place: "home" | "campaigns"; otherwise: ReactNode }) {
  const { language, say } = usePortalWords(), { t } = useTranslation(), [portal, setPortal] = useState<Portal | null | undefined>();
  useEffect(() => { let here = true; void loadPortal(domain, formerCampaign(domain), { list: listPortalCampaigns, one: loadPublicCampaign }).then((p) => { if (here) setPortal(p); }); return () => { here = false; }; }, [domain]);
  useEffect(() => {
    if (!portal) return;
    const name = portal.words[language]?.name || portal.name || paths(domain).name, first = portal.campaigns[0];
    setPageMetadata({ title: place === "campaigns" ? `${say("All campaigns")} | ${name}` : name, description: portal.words[language]?.intro || portal.intro || say("Read each one and sign the ones you agree with. Every campaign is signed separately."),
      image: portal.logo || first?.image, url: `${location.origin}${place === "campaigns" ? paths(domain).list : paths(domain).home}` });
  }, [portal, place, language, domain]); // eslint-disable-line react-hooks/exhaustive-deps
  if (portal === null) return <>{otherwise}</>;
  return <div className="st-page mv-page" data-product="campaign"><PortalHeader portal={portal} domain={domain} place={place} />
    <main id="main" tabIndex={-1} aria-busy={portal === undefined}>{portal === undefined ? <p className="mv-none" role="status">{say("The campaigns are loading")}</p> : place === "home" ? <Home portal={portal} /> : <All portal={portal} />}</main>
    <footer className="mv-footer"><nav aria-label={paths(domain).name}><a href={paths(domain).list}>{say("All campaigns")}</a><a href="/account">{say("My account")}</a><a href="/privacy">{t("landing.footer.privacy")}</a><a href="/terms">{t("landing.footer.terms")}</a></nav><p>{paths(domain).name}</p></footer></div>;
}
