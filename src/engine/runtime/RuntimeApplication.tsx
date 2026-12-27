// R1 application runtime: renders an installed application at /engine/<slug> (or on a verified host) from its active
// release. Public pages need no account; account, seller, provider and admin areas need a session and are admitted by
// the database (voiceup_engine_portal); their data is read only through authorization-scoped functions.
import { faultOf, faultSentence } from "../platform/fault";
import { signInHref } from "../platform/signIn";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { createEnginePlatformClient } from "../platform/client";
import { toEngineError } from "../platform/commands";
import { createEngineRegistry } from "../registry";
import { EngineLocation } from "../ui/EngineLocation";
import { installedContracts, ownerPins } from "../businessRegistry";
import { areaPath, type RuntimeArea, type ShellRoute } from "./route";
import { composeRuntime, offeredAreas, parseRuntimeProjection, pickLocale, registryFor, type RuntimeProjection } from "./projection";
import { translateRuntime, type RuntimeKey } from "./copy";
import { catalogCardProps, rendererFor } from "./renderers";
import type { ServerImpact } from "./upgradeImpact";
import { localeOptions, type Locale } from "../ui/copy";
import "../../businessOs/design/tokens.css";
import "./runtime.css";
import { brandStyle } from "../saas/look/brand";
import "../saas/look/look.css";

type RuntimeRoute = Extract<ShellRoute, { kind: "runtime" }>;
type Client = ReturnType<typeof createEnginePlatformClient>;
type Load = { state: "loading" } | { state: "ready"; projection: RuntimeProjection } |
  { state: "error"; message: RuntimeKey; fault?: string };

// Loaded only by installations a SaaS business has licensed as marketplaces.
const area = <K extends "PublicSite" | "BuyerArea" | "SellerArea" | "JoinArea" | "MarketplaceAdmin">(name: K) =>
  lazy(() => import("../saas/MarketplaceAreas").then((module) => ({ default: module[name] })));
const PublicSite = area("PublicSite"), BuyerArea = area("BuyerArea"), SellerArea = area("SellerArea"), JoinArea = area("JoinArea"), MarketplaceAdmin = area("MarketplaceAdmin"), Logo = lazy(() => import("../saas/look/Look"));
const Trouble = lazy(() => import("../saas/ready/Ready").then((m) => ({ default: m.Trouble })));

const bundledRegistry = createEngineRegistry(installedContracts);

function platform(): { client: Client; session: () => Promise<boolean> } | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return null;
  const supabase = getVoiceupSupabaseClient(url, key);
  return {
    client: createEnginePlatformClient(supabase),
    session: async () => Boolean((await supabase.auth.getSession()).data.session)
  };
}

function Components({ page, t }: { page: NonNullable<ReturnType<typeof composeRuntime> & { ok: true }>["pages"][number];
  t: (key: RuntimeKey) => string }) {
  return <>{page.components.map((component, index) => {
    // Each contract version is drawn by the renderer built for its major version (AR-03); unknown ones by the generic renderer.
    const renderer = rendererFor(component.key);
    const cards = renderer.kind === "catalog-cards" ? catalogCardProps(component.props) : undefined;
    if (renderer.kind === "header") return null;
    return <section key={`${component.key}-${index}`} className="er-component" aria-label={component.label ?? undefined}
      data-renderer={renderer.kind}>
      {component.label && <h2>{component.label}</h2>}
      {cards && cards.titles.length > 0 && <ul className="er-cards" data-columns={cards.columns}>{cards.titles.map((title) => <li key={title}>{title}</li>)}</ul>}
      {component.events.map((event) => <button key={event.event} type="button" disabled title={t("unavailableAction")}>
        {component.label ?? event.event} · {t("unavailableAction")}
      </button>)}
    </section>;
  })}</>;
}

function RollbackPanel({ api, projection, active, versions, t }: { api: NonNullable<ReturnType<typeof platform>>;
  projection: RuntimeProjection; active: number; versions: number[]; t: (key: RuntimeKey) => string }) {
  const [target, setTarget] = useState<number>();
  const [impact, setImpact] = useState<ServerImpact | null>();
  const [reason, setReason] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "refused" | "conflict" | "failed">("idle");
  async function choose(version: number) {
    setTarget(version);
    setState("idle");
    setImpact(undefined);
    try { setImpact(await api.client.upgradeImpact(projection.installationId, version)); }
    catch { setImpact(null); }
  }
  async function confirm() {
    if (target === undefined || !reason.trim()) return;
    setState("busy");
    try {
      // A breaking rollback carries the database's acknowledgement for exactly this move (ENG-IR-005).
      const ack = impact?.breaking && impact.acknowledgement ? impact.acknowledgement : undefined;
      const moved = await api.client.setActiveVersion(projection.installationId, target, active, `rollback: ${reason.trim()}`, ack) as { changed?: boolean };
      if (moved?.changed !== true) { setState("refused"); return; }
      setState("done");
      location.reload();
    } catch (error) {
      const code = toEngineError(error).code;
      setState(code === "active_version_conflict" || code === "acknowledgement_mismatch" ? "conflict" : "failed");
    }
  }
  if (!versions.length) return null;
  return <section className="er-rollback"><h2>{t("rollback")}</h2>
    <p>{t("rollbackSafety")}</p>
    <ul>{versions.map((v) => <li key={v}><button type="button" onClick={() => void choose(v)} aria-pressed={target === v}>{t("rollbackTo")} v{v}</button></li>)}</ul>
    {target !== undefined && <div role="group" aria-label={`${t("rollbackTo")} v${target}`}>
      {impact === undefined ? <p role="status">{t("loading")}</p>
        : impact === null ? <p>{t("impactUnavailable")}</p>
        : <p>{impact.breaking ? t("impactBreaking") : t("impactCompatible")}
          {impact.removed.length > 0 && ` ${t("removed")}: ${impact.removed.join(", ")}.`}
          {impact.majorChanged.length > 0 && ` ${t("changed")}: ${impact.majorChanged.join(", ")}.`}</p>}
      <label>{t("rollbackReason")} <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" disabled={!reason.trim() || state === "busy" || impact === undefined || impact === null} onClick={() => void confirm()}>{t("rollbackConfirm")} v{target}</button>
      {state === "refused" && <p role="alert">{t("rollbackRefused")}</p>}
      {state === "conflict" && <p role="alert">{t("rollbackConflict")}</p>}
      {state === "failed" && <p role="alert">{t("failed")}</p>}
    </div>}
  </section>;
}

/** A role in the words of the reader; a role made by the owner keeps its own name. */
const roleWord = (role: string, t: (key: RuntimeKey) => string) => role === "installation-admin" ? t("roleAdmin") : role === "buyer" ? t("roleBuyer") : role === "seller" || role === "provider" ? t(role) : role;
function AreaPanel({ area, projection, api, t, base, locale }: { area: Exclude<RuntimeArea, "public">; projection: RuntimeProjection;
  api: NonNullable<ReturnType<typeof platform>>; t: (key: RuntimeKey) => string; base: string; locale: Locale }) {
  const [turn, setTurn] = useState(0);
  const [view, setView] = useState<{ state: "loading" } | { state: "signin" } | { state: "denied" } | { state: "error"; code: string } |
    { state: "ready"; roles: { role: string; scope: string[] }[]; admin?: { status: string; activeVersion: number;
      deployments: { toVersion: number; reason: string; at: string }[]; members: { membershipId: string; role: string; status: string }[] } }>({ state: "loading" });
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        if (!(await api.session())) { if (live) setView({ state: "signin" }); return; }
        // The account area shows only the caller's own memberships; every other area is admitted by the database, which
        // answers 403 (shown as no access) unless a membership carries that portal's own permission (ENG-IR-009).
        const roles = area === "account"
          ? (await api.client.myInstallations()).find((row) => row.installationId === projection.installationId)?.roles ?? []
          : (await api.client.portal(projection.installationId, area)).access;
        if (area !== "admin") { if (live) setView({ state: "ready", roles }); return; }
        const [detail, members] = await Promise.all([api.client.installation(projection.installationId), api.client.listMembers(projection.installationId)]);
        if (live) setView({ state: "ready", roles, admin: { ...(detail as { status: string; activeVersion: number;
          deployments: { toVersion: number; reason: string; at: string }[] }), members: members as { membershipId: string; role: string; status: string }[] } });
      } catch (error) {
        if (!live) return;
        const e = toEngineError(error);
        setView(e.status === 401 ? { state: "signin" } : e.status === 404 || e.status === 403 ? { state: "denied" } : { state: "error", code: faultOf(error, navigator.onLine) ?? e.code });
      }
    })();
    return () => { live = false; };
  }, [area, projection.installationId, turn]);
  if (view.state === "loading") return <p role="status">{t("loading")}</p>;
  if (view.state === "signin") return <p>{t("signIn")} <a href={signInHref()}>{t("signInLink")}</a></p>;
  if (view.state === "denied" && projection.marketplace && (area === "seller" || area === "provider")) return <Suspense fallback={<p role="status">{t("loading")}</p>}>
    <JoinArea installationId={projection.installationId} slug={projection.slug} base={base} locale={locale} kind={area === "seller" ? "product" : "service"} /></Suspense>;
  if (view.state === "denied") return <div className="er-stop" role="alert"><h2>{t("noAccess")}</h2><p>{t("noAccessHelp")}</p><div className="es-actions"><a href={base || "/"}>{t("toShop")}</a><a href={`${base}/account`}>{t("toAccount")}</a></div></div>;
  if (view.state === "error") return <Suspense fallback={null}><Trouble code={view.code} locale={locale} again={() => setTurn((n) => n + 1)}><a className="vu-button" data-variant="outline" href={base || "/"}>{t("toShop")}</a></Trouble></Suspense>;
  const trade = { installationId: projection.installationId, slug: projection.slug, base, locale };
  return <div className="er-area">
    {projection.marketplace && <Suspense fallback={<p role="status">{t("loading")}</p>}>
      {area === "account" ? <BuyerArea {...trade} /> : area === "admin" ? <MarketplaceAdmin {...trade} industry={projection.application.key} />
        : <SellerArea {...trade} kind={area === "seller" ? "product" : "service"} />}</Suspense>}
    <div className="er-about">{(view.roles.length > 0 || !projection.marketplace) && <section><h2>{t("roles")}</h2>
      {view.roles.length ? <ul>{view.roles.map((r) => <li key={`${r.role}-${r.scope.join("/")}`}>
        {roleWord(r.role, t)}{r.scope.length > 0 && ` · ${r.scope.join(" / ")}`}</li>)}</ul> : <p>{t("noRoles")}</p>}
    </section>}
    {!projection.marketplace && (area === "seller" || area === "provider") && <p className="er-notice">{t("operationsPending")}</p>}
    {view.admin && <>
      <section><h2>{t("status")}</h2><p>{view.admin.status === "active" ? t("inUse") : view.admin.status} · {t("version")} {view.admin.activeVersion}</p></section>
      <section><h2>{t("members")}</h2><ul>{view.admin.members.map((m) => <li key={m.membershipId}>{roleWord(m.role, t)} · {m.status === "active" ? t("inUse") : m.status}</li>)}</ul></section>
      <RollbackPanel api={api} projection={projection} active={view.admin.activeVersion} t={t}
        versions={[...new Set(view.admin.deployments.map((d) => d.toVersion))].filter((v) => v !== view.admin!.activeVersion).sort((a, b) => b - a)} />
      <section><h2>{t("history")}</h2><ul>{view.admin.deployments.map((d, i) => <li key={i}>
        v{d.toVersion} · {d.reason === "provisioned" ? t("firstMade") : d.reason} · <time dateTime={d.at}>{new Date(d.at).toLocaleDateString(`${locale}-IN`, { day: "numeric", month: "short", year: "numeric" })}</time></li>)}</ul></section>
    </>}</div>
  </div>;
}

export default function RuntimeApplication({ route }: { route: RuntimeRoute }) {
  const api = useMemo(platform, []);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const requested = new URLSearchParams(location.search).get("lang");
  useEffect(() => {
    if (!api) { setLoad({ state: "error", message: "notConfigured", fault: faultSentence("engine_not_set_up") }); return; }
    let live = true;
    setLoad({ state: "loading" });
    api.client.runtime(route.target).then((value) => {
      if (!live) return;
      const projection = parseRuntimeProjection(value);
      document.title = projection.marketplace?.name ?? projection.application.name;
      setLoad({ state: "ready", projection });
    }).catch((error) => {
      if (!live) return;
      const e = toEngineError(error), fault = faultOf(error, navigator.onLine);
      setLoad({ state: "error", message: fault ? "failed" : e.status === 404 ? "notFound" : e.status === 503 ? "unavailable" : "failed", fault: fault && faultSentence(fault) });
    });
    return () => { live = false; };
  }, [attempt]);
  const locale = load.state === "ready" ? pickLocale(load.projection, requested) : requested ?? "en";
  const t = translateRuntime(locale);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);
  if (load.state !== "ready") {
    return <main className="vu-design er-shell er-message" id="engine-content">
      {load.state === "loading" ? <p role="status">{t("loading")}</p> : <div className="er-stop" role="alert">
        <h1>{t(load.message === "notFound" ? "stopNotFound" : load.message)}</h1>
        <p>{load.message === "notFound" ? t("notFoundHelp") : load.message === "unavailable" ? t("unavailableHelp") : load.fault}</p>
        <div className="es-actions">{(load.message === "failed" || load.message === "unavailable") && <button type="button" onClick={() => setAttempt((n) => n + 1)}>{t("tryAgain")}</button>}
          {load.message === "unavailable" && <a href="/engine/apps/business">{t("runIt")}</a>}{load.message !== "unavailable" && <a href="/engine">{t("engineHome")}</a>}</div></div>}
    </main>;
  }
  const { projection } = load;
  // Render with the contracts this release pinned (AR-03); never with whatever the frontend bundles today.
  let composed: ReturnType<typeof composeRuntime>;
  let registry = bundledRegistry;
  try {
    registry = registryFor(projection, bundledRegistry).registry;
    composed = composeRuntime(projection, locale, registry);
  } catch { composed = { ok: false, issues: [] } as unknown as ReturnType<typeof composeRuntime>; }
  const type = registry.applicationTypes.get(projection.configuration.applicationType);
  const areas = offeredAreas(type?.offerings ?? []);
  const name = projection.marketplace?.name ?? projection.application.name;
  const appLocale: Locale = locale === "hi" || locale === "or" ? locale : "en";
  let body;
  if (!composed.ok) body = <p role="alert">{t("failed")}</p>;
  else if (!areas.includes(route.area)) body = <p role="alert">{t("pageMissing")}</p>;
  else if (route.area === "public") {
    const page = route.page ? composed.pages.find((p) => p.slug === route.page) : composed.pages[0];
    const purpose = composed.configuration.capabilities.get(ownerPins.smartLocation)?.purpose;
    // In a marketplace the owner's own pages come first; an address the release does not know may be one of them.
    body = projection.marketplace && (!page || page === composed.pages[0]) ? <Suspense fallback={<p role="status">{t("loading")}</p>}><PublicSite installationId={projection.installationId} slug={projection.slug} base={route.base} locale={appLocale} name={name} tagline={projection.marketplace.branding.tagline} page={page ? undefined : route.page} /></Suspense>
      : page ? <><h1>{page.title ?? name}</h1>
      {typeof purpose==="string" && page===composed.pages[0] && <EngineLocation
        key={JSON.stringify([projection.installationId, projection.version, purpose])}
        purpose={purpose} locale={locale}/>}
      <Components page={page} t={t} /></> : <p role="alert">{t("pageMissing")}</p>;
  } else body = <><h1>{t(route.area)}</h1><AreaPanel area={route.area} projection={projection} api={api!} t={t} base={route.base} locale={appLocale} /></>;
  return <div className="vu-design er-shell" data-mode="light" lang={locale} data-marketplace={projection.marketplace ? "" : undefined} data-type={projection.marketplace?.branding.type} data-corners={projection.marketplace?.branding.corners}
    style={projection.marketplace ? brandStyle(projection.marketplace.branding) : undefined}>
    <header className="er-header">
      <a className="er-brand" href={areaPath(route.base, "public")}>{projection.marketplace?.branding.logo && <Suspense fallback={null}><Logo id={projection.marketplace.branding.logo} /></Suspense>}{name}</a>
      <span className="er-label">{t(projection.readinessLabel === "production_certified" ? "productionLabel" : "previewLabel")}</span>
      <nav aria-label={t("areas")}>
        {composed.ok && composed.pages.length > 1 && composed.pages.map((p) =>
          <a key={p.slug} href={areaPath(route.base, "public", p.slug)}
            aria-current={route.area === "public" && (route.page ?? composed.pages[0].slug) === p.slug ? "page" : undefined}>{p.title}</a>)}
        {areas.filter((area) => !(projection.marketplace && area === "admin" && route.area !== "admin")).map((area) => <a key={area} data-area={area} href={areaPath(route.base, area) + (requested ? `?lang=${locale}` : "")} aria-current={route.area === area && !route.page ? "page" : undefined}>{t(area)}</a>)}
      </nav>
      {projection.marketplace && Object.keys(projection.configuration.locales).length > 1 && <nav className="er-langs" aria-label={t("language")}>{localeOptions.filter(([key]) => key in projection.configuration.locales).map(([key, label]) => {
          const here = new URL(location.href);
          here.searchParams.set("lang", key);
          return <a key={key} lang={key} href={here.pathname + here.search} aria-current={locale === key ? "true" : undefined}>{label}</a>;
        })}<select aria-label={t("language")} value={locale} onChange={(e) => { const here = new URL(location.href); here.searchParams.set("lang", e.target.value); location.assign(here.pathname + here.search); }}>{localeOptions.filter(([key]) => key in projection.configuration.locales).map(([key, label]) => <option key={key} value={key} lang={key}>{label}</option>)}</select></nav>}
    </header>
    <main id="engine-content" className="er-main">{body}</main>
    <footer className="er-footer">{t("poweredBy")} · v{projection.version}{projection.marketplace && areas.includes("admin") && route.area !== "admin" && <> · <a href={areaPath(route.base, "admin") + (requested ? `?lang=${locale}` : "")}>{t("admin")}</a></>}</footer>
  </div>;
}
