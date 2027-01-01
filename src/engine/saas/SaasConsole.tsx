// The SaaS owner's console: start a SaaS business from an industry blueprint, publish plans, license marketplaces to
// independent owners with territory and category rights, and upgrade them together. The database decides every action.
import { ShopPreview } from "./make/ShopPreview";
import { industryBlueprints } from "./blueprints";
import { Readiness, Trouble } from "./ready/Ready";
import { readiness } from "./ready/readiness";
import { translateReady } from "./ready/copy";
import { signInHref } from "../platform/signIn";
import { useReturned } from "./returned";
import { translateMake, type MakeKey } from "./make/copy";
import { makeAll, makeSteps, type Made, type MakeStep } from "./make/make";
import type { ReadyDesign } from "./look/designs";
import { say } from "../forms/model";
import { CostPanel } from "./leads/Leads";
import { CloneTool, OutlookPanel, PartnerDesk, PartnerHome, PlanUse, ReleasePlaces, UsageTool } from "./partners/Partners";
import { translatePartners } from "./partners/copy";
import { BusinessSupport } from "./team/Support";
import { translateTeam } from "./team/copy";
import { BillingDesk, MyAgreements } from "./billing/Billing";
import { translateBilling } from "./billing/copy";
import { WhoPays } from "./money/WhoPays";
import { LengthField } from "./LengthField";
import { planPrice, renews } from "./length";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Building2, Plus, Store, X } from "lucide-react";
import { Button, Modal } from "../../businessOs/design/Primitives";
import type { Locale } from "../ui/copy";
import { isValidSlug } from "../owner/ownerJourney";
import { toEngineError } from "../platform/commands";
import { plainFault } from "../platform/fault";
import type { Blueprint, Category, Console, MarketplaceRow, Plan, Path, TeamMember, Territory } from "./client";
import { translateSaas, type SaasKey, type SaasTranslate } from "./copy";
import { blankPlan, categoryName, combineRights, formatDate, formatMoney, formatNumber, parseMoney, moneyInput, pathKey, planInput, planKey, splitRights, toSlug, type PlanForm } from "./model";
import { RightsEditor, type RightsValue } from "./RightsEditor";
import { Message, RightsList, StateTag, useAction, useRequestKey, useSaas, type Saas } from "./shared";
import { Performance } from "./commerce/Tools";
import { DataTool } from "./data/DataTool";
import { Describe } from "./describe/Describe";
import type { Proposal } from "./describe/interpret";
import "./saas.css";
import "./commerce/commerce.css";

const color = (value?: string) => value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#14382c";

export default function SaasConsole({ businessId, locale }: { businessId?: string; locale: Locale }) {
  const t = useMemo(() => translateSaas(locale), [locale]);
  const saas = useSaas();
  const [user, setUser] = useState<string | null>();
  useEffect(() => { void saas?.userId().then((id) => setUser(id ?? null)).catch(() => setUser(null)); }, [saas]);
  let body;
  if (!saas) body = <Trouble code="engine_not_set_up" locale={locale} />;
  else if (user === undefined) body = <p role="status">{t("loading")}</p>;
  else if (user === null) body = businessId ? <p>{t("signInFirst")} <a href={signInHref()}>{t("signIn")}</a></p>
    : <Readiness steps={readiness({ signedIn: false, workspaces: 0, administers: 0, blueprints: 0, plans: 0, platformOwner: false }).steps} locale={locale} check={async () => setUser((await saas.userId()) ?? null)} />;
  else return businessId ? <Business saas={saas} id={businessId} locale={locale} t={t} /> : <Businesses key={user} saas={saas} user={user} locale={locale} t={t} />;
  return <main className="eo-guide eo-wide" id="engine-content"><h1>{t("saasTitle")}</h1><p className="eo-lede">{t("saasIntro")}</p>{body}</main>;
}

// ---------------------------------------------------------------- list and creation

function Businesses({ saas, user, locale, t }: { saas: Saas; user: string; locale: Locale; t: SaasTranslate }) {
  const [data, setData] = useState<{ businesses: Awaited<ReturnType<Saas["client"]["businesses"]>>; invitations: Awaited<ReturnType<Saas["client"]["invitations"]>>;
    blueprints: Blueprint[]; plans: Plan[]; workspaces: string[]; member: number; platformOwner: boolean }>();
  const [failed, setFailed] = useState<string>();
  const load = useCallback(async () => {
    try {
      const [businesses, invitations, catalogue, members] = await Promise.all([saas.client.businesses(), saas.client.invitations(), saas.client.catalogue(),
        saas.supabase.from("voiceup_workspace_members").select("workspace_id,role").eq("user_id", user).eq("active", true)]);
      // An unread membership is a failure, not "no workspace".
      if (members.error) throw members.error;
      const rows = (members.data ?? []) as { workspace_id: string; role: string }[];
      // Whether this person looks after Engine is asked of the database, and only where something is missing for everybody.
      const platformOwner = !catalogue.blueprints.length || !catalogue.plans.length ? !(await saas.supabase.rpc("voiceup_engine_saas_platform_overview")).error : false;
      setData({ businesses, invitations, ...catalogue, workspaces: rows.filter((m) => m.role === "platform_owner" || m.role === "workspace_admin").map((m) => m.workspace_id), member: rows.length, platformOwner }); setFailed(undefined);
    } catch (error) { setFailed(toEngineError(plainFault(error, navigator.onLine)).code); }
  }, [saas, user]);
  useEffect(() => { void load(); }, [load]); useReturned(load);
  const action = useAction(t), r = useMemo(() => translateReady(locale), [locale]);
  const start = data && readiness({ signedIn: true, workspaces: data.member, administers: data.workspaces.length, blueprints: data.blueprints.length, plans: data.plans.length, platformOwner: data.platformOwner });
  return <main className="eo-guide eo-wide" id="engine-content">
    <h1>{t("saasTitle")}</h1><p className="eo-lede">{t("saasIntro")}</p>
    {!data ? failed ? <Trouble code={failed} locale={locale} again={load} /> : <p role="status">{t("loading")}</p> : <>
      {data.invitations.length > 0 && <section className="es-panel"><h2>{t("invitations")}</h2><ul className="es-rows">{data.invitations.map((i) => <li key={i.invitationId}>
        <div><strong>{i.marketplace ? `${t("ownerOf")} ${i.marketplace}` : `${t("staffOf")} ${i.business}`}</strong><small>{i.business}</small></div>
        <Button variant="primary" disabled={action.busy} onClick={() => void action.run(async () => {
          const accepted = await saas.client.acceptInvitation(i.invitationId);
          if (accepted.slug) location.assign(`/engine/${accepted.slug}/admin`); else await load();
        })}>{t("accept")}</Button></li>)}</ul></section>}
      <Message value={action.message} /><PartnerHome saas={saas} locale={locale} />
      {data.businesses.length ? <ul className="es-rows">{data.businesses.map((b) => <li key={b.businessId}><Building2 aria-hidden="true" size={22} />
        <div><strong>{b.name}</strong><small>{b.live ? t("live") : t("paused")}</small></div><a className="vu-button" data-variant="outline" href={`/engine/apps/business/${b.businessId}`}>{t("open")}<ArrowRight size={16} aria-hidden="true" /></a></li>)}</ul>
        : start?.ready ? <p className="eo-empty">{t("noBusinesses")}</p> : null}
      {!start?.ready && <div className="er-lead"><a className="vu-button" data-variant="primary" href="#begin" onClick={(e) => { e.preventDefault(); const to = document.getElementById("begin"); to?.scrollIntoView({ block: "start" }); to?.querySelector<HTMLElement>("textarea, input, select")?.focus({ preventScroll: true }); }}>{r("prepareNow")}</a><p>{r("prepareLead")}</p></div>}
      {!start?.ready && <Readiness steps={start?.steps ?? []} locale={locale} check={load} makeWorkspace={async (name) => { await saas.client.startWorkspace(name); await load(); }} />}
      <section className="es-panel es-begin" id="begin"><h2>{start?.ready ? t("startBusiness") : r("prepare")}</h2>{!start?.ready && <p>{r("prepareHelp")}</p>}
        {<CreateBusiness user={user} key={String(start?.ready)} waiting={!start?.ready} saas={saas} blueprints={data.blueprints.length ? data.blueprints : prepared} plans={data.plans} workspaces={data.workspaces} onMade={load} locale={locale} t={t} />}</section>
    </>}
  </main>;
}

/** The address to share. A rehearsal, where everybody has an address of their own, names the common one in the page. */
const publicOrigin = () => document.querySelector<HTMLMetaElement>('meta[name="voiceup-public"]')?.content || location.origin;
/** The plan figures read from a description, kept on this device until the first plan is published. */
const planDraftKey = (businessId: string) => `voiceup-engine-plan-${businessId}`;
function planDraft(businessId: string): Partial<PlanForm> {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(planDraftKey(businessId)) ?? "{}");
    return Object.fromEntries((["price", "currency", "interval", "trialDays", "commission"] as const).flatMap((k) => { const v = (saved as Record<string, unknown>)?.[k]; return typeof v === "string" ? [[k, v]] : []; }));
  } catch { return {}; }
}
/** What VoiceUp prepares for each trade, to design with before it is on offer. The business itself is only ever made from the offered ones. */
const prepared: Blueprint[] = industryBlueprints.map((b) => ({ blueprint: b.key, name: b.draft.name, industry: b.industry, categories: b.categories, version: 0 }));
/** What was written for a business that is not made yet, on this device only. */
// A legacy unscoped draft has no verifiable owner. Never load or erase it on sign-in.
const businessDraftKey = (user: string, workspace: string) =>
  "voiceup-engine-business-draft:" + JSON.stringify([user, workspace]);
interface BusinessWords { form: { blueprint: string; name: string; color: string }; market: Record<string, string | undefined>; edited?: Category[]; also: boolean }
const keptWords = (draftKey: string): Partial<BusinessWords> => { try { const v = JSON.parse(localStorage.getItem(draftKey) ?? "{}") as Partial<BusinessWords>; return v && typeof v === "object" && typeof v.form?.name === "string" && typeof v.form.blueprint === "string" && /^#[0-9a-f]{6}$/i.test(v.form.color) ? { ...v, edited: Array.isArray(v.edited) && v.edited.length ? v.edited : undefined, market: v.market && typeof v.market === "object" ? v.market : {} } : {}; } catch { return {}; } };
const forgetWords = (draftKey: string) => { try { localStorage.removeItem(draftKey); } catch { /* nothing kept */ } };
type CreatorProps = { user: string; waiting?: boolean; saas: Saas; blueprints: Blueprint[]; plans: Plan[]; workspaces: string[]; onMade: () => Promise<void>; locale: Locale; t: SaasTranslate };
function CreateBusiness(props: CreatorProps) {
  const [selected, select] = useState("");
  const workspace = props.workspaces.includes(selected) ? selected : props.workspaces[0] ?? "";
  const draftKey = businessDraftKey(props.user, workspace);
  return <BusinessForm {...props} key={draftKey} draftKey={draftKey} workspace={workspace} select={select} />;
}
function BusinessForm({ user, saas, blueprints, plans, workspaces, onMade, locale, t, waiting, draftKey, workspace, select }: CreatorProps & {
  draftKey: string; workspace: string; select: (workspace: string) => void
}) {
  const [kept] = useState(() => {
    const own = keptWords(draftKey);
    // Preserve preparation by this user before their first workspace was provisioned.
    if (!own.form && workspace && workspaces.length === 1) {
      const pending = businessDraftKey(user, "");
      return { ...keptWords(pending), pending };
    }
    return { ...own, pending: undefined };
  }), r = useMemo(() => translateReady(locale), [locale]);
  const [form, setForm] = useState({ name: kept.form?.name ?? "", color: kept.form?.color ?? "#14382c", blueprint: blueprints.find((b) => b.blueprint === kept.form?.blueprint)?.blueprint ?? blueprints[0].blueprint, planId: plans[0]?.planId ?? "", workspaceId: workspace }), m = useMemo(() => translateMake(locale), [locale]);
  const action = useAction(t);
  const keyFor = useRequestKey();
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [field]: e.target.value });
  const chosen = blueprints.find((b) => b.blueprint === form.blueprint) ?? blueprints[0];
  const [edited, setEdited] = useState<Category[] | undefined>(kept.edited);
  const [extra, setExtra] = useState("");
  const [categoryLabels, setCategoryLabels] = useState({ hi: "", or: "" });
  const [duplicate, setDuplicate] = useState(false);
  const [read, setRead] = useState<Proposal>();
  // The first marketplace, made in the same go: what is not typed follows from the description.
  const [also, setAlso] = useState(kept.also ?? true), [market, setMarket] = useState<{ name?: string; slug?: string; area?: string; price?: string; commission?: string; trial?: string; design?: string }>(kept.market ?? {}), [states, setStates] = useState<Territory[]>([]), [designs, setDesigns] = useState<readonly ReadyDesign[]>([]);
  const made0 = form.name || edited || Object.keys(market).length;
  useEffect(() => { if (made0) try { localStorage.setItem(draftKey, JSON.stringify({ form: { blueprint: form.blueprint, name: form.name, color: form.color }, market, edited, also })); if (kept.pending) forgetWords(kept.pending); } catch { /* not kept */ } }, [made0, form, market, edited, also, draftKey, kept.pending]);
  const [step, setStep] = useState<MakeStep>(), [done, setDone] = useState<Made & { seconds: number }>(), made = useRef<Made>({}), run = useRef(""), started = useRef(0);
  useEffect(() => { if (!also) return; void saas.book.children("in").then(setStates).catch(() => undefined); void import("./look/designs").then((x) => setDesigns(x.readyDesigns)).catch(() => undefined); }, [also, saas]);
  const fitting = designs.filter((d) => d.industries.includes(form.blueprint)), place = states.find((x) => read?.places.some((p) => p.value === x.id))?.id ?? "";
  const v = { name: market.name ?? form.name, slug: market.slug ?? toSlug(market.name ?? form.name, ""), area: market.area ?? place, price: market.price ?? (read?.price ? moneyInput(read.price.value.minor, read.price.value.currency) : "999"), commission: market.commission ?? String((read?.commissionBps?.value ?? 0) / 100), trial: market.trial ?? String(read?.trialDays?.value ?? 14), design: market.design ?? fitting[0]?.key ?? "" };
  function apply(p: Proposal) {
    setRead(p); setMarket({});
    const look = p.blueprint && designs.find((d) => d.industries.includes(p.blueprint!.value))?.look.color;
    setForm((now) => ({ ...now, ...(p.blueprint ? { blueprint: p.blueprint.value } : {}), ...(p.name ? { name: p.name.value } : {}), ...(typeof look === "string" ? { color: look } : {}) }));
    if (p.own.length) setEdited(p.own.map((x) => ({ path: [toSlug(x.value, `c-${planKey(x.value).slice(5)}`)], labels: { en: x.value } }))); else if (p.blueprint && p.blueprint.value !== form.blueprint) setEdited(undefined);
  }
  const categories = edited ?? chosen.categories;
  function addCategory() {
    const name = extra.trim();
    if (!name) return;
    const id = toSlug(name, `c-${planKey(name).slice(5)}`);
    if (categories.some((c) => pathKey(c.path) === id)) { setDuplicate(true); return; }
    const labels: Category["labels"] = { en: name };
    if (categoryLabels.hi.trim()) labels.hi = categoryLabels.hi.trim();
    if (categoryLabels.or.trim()) labels.or = categoryLabels.or.trim();
    setEdited([...categories, { path: [id], labels }]);
    setCategoryLabels({ hi: "", or: "" });
    setDuplicate(false);
    setExtra("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    if (also) { await everything(); return; }
    const request = { ...form, name: form.name.trim(), categories: edited };
    const key = keyFor(request);
    await action.run(async () => {
      const made = await saas.client.createBusiness({ blueprint: form.blueprint, name: request.name, slug: `${toSlug(form.name, "saas")}-${key.slice(0, 6)}`, workspaceId: form.workspaceId, planId: form.planId, branding: { color: form.color }, ...(edited ? { categories: edited } : {}) }, key);
      if (read) try {
        sessionStorage.setItem(planDraftKey(made.businessId), JSON.stringify({ ...(read.price ? { price: moneyInput(read.price.value.minor, read.price.value.currency), currency: read.price.value.currency, interval: read.price.value.interval } : {}),
          ...(read.trialDays ? { trialDays: String(read.trialDays.value) } : {}), ...(read.commissionBps ? { commission: String(read.commissionBps.value / 100) } : {}) }));
      } catch { /* storage may be off; the plan form then starts empty */ }
      forgetWords(draftKey); location.assign(`/engine/apps/business/${made.businessId}`);
    });
  }
  async function everything() {
    const name = form.name.trim(), plan = planInput({ ...blankPlan, name: t("plan"), price: v.price, commission: v.commission.trim(), trialDays: v.trial, interval: read?.price?.value.interval ?? "month", currency: read?.price?.value.currency ?? "INR" });
    if (!plan.ok) { action.say({ kind: "error", text: m("xCheck") }); return; } if (!isValidSlug(v.slug)) { action.say({ kind: "error", text: m("xAddress") }); return; }
    if (!run.current) { run.current = crypto.randomUUID(); started.current = performance.now(); }
    const ok = await action.run(async () => { await makeAll(saas, { blueprint: form.blueprint, name, businessSlug: `${toSlug(name, "saas")}-${run.current.slice(0, 6)}`, workspaceId: form.workspaceId, enginePlanId: form.planId, color: form.color, ...(edited ? { categories: edited } : {}), plan: plan.input, market: { name: v.name.trim(), slug: v.slug, rights: [{ territory: v.area ? ["in", v.area] : ["in"], category: [] }] }, ...(v.design ? { design: v.design } : {}) }, made.current, run.current, setStep); },
      undefined, (code) => { if (/slug|address/.test(code)) action.say({ kind: "error", text: m("xAddress") }); else if (code === "engine_licence_inactive") action.say({ kind: "error", text: m("xWaits") }); });
    if (ok) { forgetWords(draftKey); setDone({ ...made.current, seconds: Math.max(1, Math.round((performance.now() - started.current) / 1000)) }); void onMade(); }
  }
  const at = step ? makeSteps.indexOf(step) : -1, names: Record<MakeStep, MakeKey> = { business: "s_business", plan: "s_plan", market: "s_market", owner: "s_owner", look: "s_look" };
  if (done) return <div className="es-form" role="status"><h3>{m("ready", { x: v.name })}</h3><p>{m("took", { n: formatNumber(done.seconds, locale) })}</p>{done.look === "failed" && <p className="es-message" data-kind="error">{m("pictures")}</p>}
    <p><code>{publicOrigin()}/engine/{done.slug}</code></p><p className="es-help">{m("share")}</p><div className="es-actions"><a className="vu-button" data-variant="primary" href={`${publicOrigin()}/engine/${done.slug}`} target="_blank" rel="noopener">{m("open")}</a><a className="vu-button" data-variant="outline" href={`/engine/${done.slug}/admin`}>{m("run")}</a><a className="vu-button" data-variant="outline" href={`/engine/apps/business/${done.businessId}`}>{m("business")}</a></div></div>;
  const locked = at >= 0; // Once something exists, only what can still change stays open.
  return <div className="es-make"><div><Describe blueprints={blueprints} states={() => saas.book.children("in")} onProposal={apply} locale={locale} /><form className="es-form" onSubmit={submit}><fieldset className="es-plain" disabled={locked}>
    <label>{t("industry")}<select value={form.blueprint} onChange={(e) => { set("blueprint")(e); setEdited(undefined); }}>{blueprints.map((b) => <option key={b.blueprint} value={b.blueprint}>{b.industry}</option>)}</select></label>
    <label>{t("businessName")}<input required maxLength={120} value={form.name} onChange={set("name")} /></label>
    <label>{t("brandColor")}<input type="color" value={form.color} onChange={set("color")} /></label>
    <label>{t("enginePlan")}<select value={form.planId} disabled={!plans.length} onChange={set("planId")}>{!plans.length && <option value="">{r("planOpen")}</option>}{plans.map((p) => <option key={p.planId} value={p.planId}>
      {p.name} · {planPrice(p, locale)}{p.trialDays > 0 ? ` · ${formatNumber(p.trialDays, locale)} ${t("trialOf")}` : ""}</option>)}</select></label>
    <fieldset className="es-categories"><legend>{t("categories")}</legend>{edited && read?.own.length ? <p className="es-help">{m("own")}</p> : null}<ul className="es-chips">{categories.map((c) => { const name = categoryName(categories, c.path, locale, "");
      return <li key={pathKey(c.path)}>{name}{categories.length > 1 && <button type="button" aria-label={`${t("removePlace")}: ${name}`} onClick={() => { const rest = categories.filter((x) => !pathKey(x.path).startsWith(`${pathKey(c.path)}/`) && x !== c); if (rest.length) setEdited(rest); }}><X size={14} aria-hidden="true" /></button>}</li>; })}</ul>
      <div className="es-pair"><label>{t("newCategory")}<input maxLength={80} value={extra} onChange={(e) => { setExtra(e.target.value); setDuplicate(false); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCategory(); } }} /></label><Button variant="outline" disabled={!extra.trim()} onClick={addCategory}>{t("add")}</Button></div>
      {duplicate && <p role="alert">{t("duplicateCategory")}</p>}
      <details><summary>{t("categoryTranslations")}</summary>
        <div className="es-pair">{(["hi", "or"] as const).map(lang =>
          <label key={lang}>{t(lang === "hi" ? "categoryHindi" : "categoryOdia")}
            <input lang={lang} maxLength={80} value={categoryLabels[lang]} onChange={e => setCategoryLabels({ ...categoryLabels, [lang]: e.target.value })}
              onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); addCategory(); } }} />
          </label>)}</div>
      </details></fieldset>
    {workspaces.length > 1 && <label>{t("workspace")}<select value={form.workspaceId} onChange={e => select(e.target.value)}>{workspaces.map((w) => <option key={w}>{w}</option>)}</select></label>}
    <label className="es-check"><input type="checkbox" checked={also} onChange={(e) => setAlso(e.target.checked)} />{m("also")}</label><p className="es-help">{m("alsoHelp")}</p></fieldset>
    {also && <fieldset className="es-categories" disabled={action.busy}><legend>{m("s_market")}</legend><div className="es-pair"><label>{m("name")}<input required maxLength={120} value={v.name} onChange={(e) => setMarket({ ...market, name: e.target.value })} /></label><label>{m("address")}<span className="eo-address">/engine/<input required maxLength={64} value={v.slug} aria-invalid={v.slug !== "" && !isValidSlug(v.slug)} onChange={(e) => setMarket({ ...market, slug: e.target.value.trim().toLowerCase() })} /></span></label>
      <label>{m("area")}<select value={v.area} onChange={(e) => setMarket({ ...market, area: e.target.value })}><option value="">{m("india")}</option>{states.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>{m("look")}<select value={v.design} onChange={(e) => setMarket({ ...market, design: e.target.value })}>{fitting.map((d) => <option key={d.key} value={d.key}>{say(d.name, locale)}</option>)}<option value="">{m("later")}</option></select></label>
      <label>{m("price")}<input inputMode="decimal" value={v.price} onChange={(e) => setMarket({ ...market, price: e.target.value })} /></label><label>{m("commission")}<input inputMode="decimal" value={v.commission} onChange={(e) => setMarket({ ...market, commission: e.target.value })} /></label><label>{m("trial")}<input inputMode="numeric" value={v.trial} onChange={(e) => setMarket({ ...market, trial: e.target.value })} /></label></div></fieldset>}
    <WhoPays me="business" own={also} engine={plans.find((p) => p.planId === form.planId) ?? plans[0]} seller={also ? null : undefined} locale={locale}
      licence={also && parseMoney(v.price, "INR") !== undefined && Number(v.commission) >= 0 ? { priceMinor: parseMoney(v.price, "INR")!, currency: "INR", interval: read?.price?.value.interval ?? "month", commissionBps: Math.round(Number(v.commission) * 100), trialDays: Number(v.trial) || 0 } : undefined} />
    {at >= 0 && <ol className="es-steps" role="status">{makeSteps.map((x, n) => <li key={x} data-now={n === at || undefined}>{m(names[x])} · {m(n < at ? "s_done" : n === at ? "s_now" : "s_wait")}</li>)}</ol>}
    <Message value={action.message} />{waiting && <p className="es-help" id="es-not-yet">{r("notYet")}</p>}<Button type="submit" variant="primary" disabled={waiting} aria-describedby={waiting ? "es-not-yet" : undefined} busy={action.busy}>{also ? m(at >= 0 && !action.busy ? "goOn" : "make") : t(action.busy ? "creating" : "create")}</Button>
  </form></div>
    <ShopPreview name={also ? v.name : form.name} slug={also ? v.slug : toSlug(form.name, "")} color={form.color} locale={locale} picture={fitting.find((d) => d.key === v.design)?.preview}
      categories={categories.filter((c) => c.path.length === 1).map((c) => categoryName(categories, c.path, locale, ""))} priceMinor={also ? parseMoney(v.price, "INR") : undefined} /></div>;
}

// ---------------------------------------------------------------- one business

type Tab = "marketplaces" | "performance" | "billing" | "plans" | "release" | "team" | "partners" | "support" | "history";
function Business({ saas, id, locale, t }: { saas: Saas; id: string; locale: Locale; t: SaasTranslate }) {
  const [data, setData] = useState<Console>();
  const [failed, setFailed] = useState<string>();
  const [tab, setTab] = useState<Tab>("marketplaces");
  const [open, setOpen] = useState<"new" | string>();
  const [, named] = useState(0);
  const load = useCallback(async () => {
    try {
      const next = await saas.client.console(id);
      setData(next);
      await saas.book.resolve(next.marketplaces.flatMap((m) => m.rights.map((r) => r.territory)));
      named((n) => n + 1); setFailed(undefined);
    } catch (error) { setFailed(toEngineError(plainFault(error, navigator.onLine)).code); }
  }, [saas, id]);
  useEffect(() => { void load(); }, [load]);
  if (!data) return <main className="eo-guide eo-wide" id="engine-content">{failed ? <Trouble code={failed} locale={locale} again={load}><a className="vu-button" data-variant="outline" href="/engine/apps/business">{translateReady(locale)("mine")}</a></Trouble> : <p role="status">{t("loading")}</p>}</main>;
  const { business, licence } = data;
  const canManage = business.role === "owner" || business.role === "admin", canSell = canManage || business.role === "finance";
  const plans = data.plans.filter((p) => p.status === "active");
  const licensed = data.marketplaces.filter((m) => m.licence.state !== "cancelled").length;
  const tabs: [Tab, string][] = [["marketplaces", t("tabMarketplaces")], ["plans", t("tabPlans")], ...(canSell ? [["billing", translateBilling(locale)("tab")], ["performance", t("tabPerformance")], ["partners", translatePartners(locale)("tab")]] as [Tab, string][] : []), ["release", t("tabRelease")], ...(data.team ? [["team", t("tabTeam")]] as [Tab, string][] : []), ["support", translateTeam(locale)("support")], ["history", t("tabHistory")]];
  const selected = data.marketplaces.find((m) => m.installationId === open);
  return <main className="eo-guide eo-wide es-console" id="engine-content" style={{ ["--es-brand" as string]: color(business.branding.color) }}>
    <a className="eo-back" href="/engine/apps/business"><ArrowLeft size={17} aria-hidden="true" />{t("back")}</a>
    <div className="eo-page-title"><h1>{business.name}</h1>
      {canManage && <Button variant="primary" disabled={!business.live || !plans.length} onClick={() => setOpen("new")}><Plus size={18} aria-hidden="true" />{t("newMarketplace")}</Button>}</div>
    {!business.live && <p role="alert" className="es-message" data-kind="error">{t("engineInactive")}</p>}
    <dl className="es-figures">
      <div><dt>{t("marketplacesUsed")}</dt><dd>{formatNumber(licensed, locale)}{licence && <small> {t("of")} {licence.marketplaceLimit === null ? t("unlimited") : formatNumber(licence.marketplaceLimit, locale)}</small>}</dd></div>
      <div><dt>{t("contracted")}</dt><dd>{data.contracted.length ? data.contracted.map((c) => formatMoney(c.monthlyMinor, c.currency, locale)).join(" + ") : "–"}</dd><dd className="es-help">{t("contractedHelp")}</dd></div>
      <div><dt>{t("yourLicence")}</dt><dd>{licence ? <>{licence.plan.name} <StateTag state={licence.state} t={t} /></> : t("none")}</dd>{licence?.periodEnd && <dd className="es-help">{t("until").replace("{date}", formatDate(licence.periodEnd, locale))}</dd>}</div>
    </dl>
    <div className="es-tabs" role="tablist">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" id={`es-tab-${key}`} aria-controls="es-panel" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
      onClick={() => setTab(key)} onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        const next = tabs[(tabs.findIndex(([k]) => k === key) + step + tabs.length) % tabs.length][0];
        setTab(next);
        document.getElementById(`es-tab-${next}`)?.focus();
      }}>{label}</button>)}</div>
    <div role="tabpanel" id="es-panel" aria-labelledby={`es-tab-${tab}`}>
      {tab === "marketplaces" && <>
        {!plans.length && <p className="eo-empty">{t("needPlan")} {canSell && <Button variant="outline" onClick={() => setTab("plans")}>{t("newPlan")}</Button>}</p>}
        {plans.length > 0 && !data.marketplaces.length && <p className="eo-empty">{t("noMarketplaces")}</p>}
        <ul className="es-markets">{data.marketplaces.map((m) => <MarketplaceCard key={m.installationId} m={m} data={data} saas={saas} locale={locale} t={t} onOpen={canSell ? () => setOpen(m.installationId) : undefined} />)}</ul>
      </>}
      {tab === "plans" && <WhoPays me="business" engine={licence ? { ...licence.plan, priceMinor: licence.agreedPriceMinor, trialDays: 0 } : undefined} locale={locale} />}
      {tab === "plans" && <Plans saas={saas} data={data} canSell={canSell && business.live} reload={load} locale={locale} t={t} />}
      {tab === "billing" && canSell && <><MyAgreements saas={saas} businessId={id} only="saas_business" onChanged={() => void load()} locale={locale} /><BillingDesk saas={saas} issuer="saas_business" id={id} plans={data.plans} locale={locale} /></>}
      {tab === "performance" && canSell && <><OutlookPanel saas={saas} businessId={id} locale={locale} /><CostPanel saas={saas} businessId={id} locale={locale} /><Performance saas={saas} businessId={id} canSettle={canSell} locale={locale} />{business.role === "owner" && <CloneTool saas={saas} businessId={id} locale={locale} />}</>}
      {tab === "partners" && canSell && <PartnerDesk saas={saas} businessId={id} locale={locale} />}
      {tab === "release" && <><Release saas={saas} data={data} canManage={canManage} reload={load} t={t} /><ReleasePlaces key={data.business.release} saas={saas} businessId={id} releases={data.business.releases} canManage={canManage} locale={locale} /></>}
      {tab === "support" && <BusinessSupport saas={saas} businessId={id} manage={canManage} locale={locale} />}
      {tab === "team" && data.team && <Team saas={saas} data={data} team={data.team} reload={load} t={t} />}
      {tab === "history" && canManage && <DataTool saas={saas} id={id} scope="business" locale={locale} />}
      {tab === "history" && <ul className="es-rows es-history">{data.events.map((e, i) => <li key={i}><div><strong>{e.action.replace(/[._]/g, " ")}</strong>
        <small>{data.marketplaces.find((m) => m.installationId === e.installationId)?.name}{typeof e.detail.reason === "string" ? ` · ${e.detail.reason}` : ""}</small></div><time dateTime={e.at}>{formatDate(e.at, locale)}</time></li>)}</ul>}
    </div>
    {open === "new" && <Modal title={t("newMarketplace")} closeLabel={t("close")} view="new" variant="drawer" onClose={() => setOpen(undefined)}>
      <NewMarketplace saas={saas} data={data} plans={plans} reload={load} locale={locale} t={t} /></Modal>}
    {selected && <Modal title={selected.name} closeLabel={t("close")} view={selected.installationId} variant="drawer" onClose={() => setOpen(undefined)}>
      <ManageMarketplace key={`${selected.installationId}-${selected.licence.version}-${selected.licence.subscriptionId}`} saas={saas} data={data} m={selected} plans={plans} canManage={canManage} reload={load} locale={locale} t={t} /></Modal>}
  </main>;
}

function MarketplaceCard({ m, data, saas, locale, t, onOpen }: { m: MarketplaceRow; data: Console; saas: Saas; locale: Locale; t: SaasTranslate; onOpen?: () => void }) {
  const cap = (key: string) => { const limit = m.licence.plan.limits[key]; return limit === null ? t("unlimited") : formatNumber((limit ?? 0) + (m.licence.addOns[key] ?? 0), locale); };
  return <li className="es-market" style={{ ["--es-brand" as string]: color(m.branding.color) }}>
    <header><Store aria-hidden="true" size={20} /><div><h3>{m.name}</h3><small>/engine/{m.slug}</small></div><StateTag state={m.licence.state} t={t} /></header>
    <RightsList rights={m.rights} categories={data.categories} book={saas.book} locale={locale} t={t} />
    <p className="es-help">{m.licence.plan.name} · {planPrice({ ...m.licence.plan, priceMinor: m.licence.agreedPriceMinor }, locale)}
      {m.licence.periodEnd && ` · ${t("until").replace("{date}", formatDate(m.licence.periodEnd, locale))}`}</p>
    <dl className="es-usage">{([["sellers", "sellers"], ["providers", "providers"], ["listings", "listings"]] as const).map(([key, label]) => <div key={key}><dt>{t(label)}</dt><dd>{formatNumber(m.usage[key], locale)} <small>{t("of")} {cap(key)}</small></dd></div>)}</dl>
    <footer><span>{m.ownerInvitation ? `${m.ownerInvitation.email} · ${t(m.ownerInvitation.status === "accepted" ? "ownerJoined" : "ownerWaiting")}` : ""}</span>
      <a className="vu-button" href={`/engine/${m.slug}`}>{t("visit")}</a>{onOpen && <Button variant="outline" onClick={onOpen} aria-label={`${t("manage")}: ${m.name}`}>{t("manage")}</Button>}</footer>
  </li>;
}

function NewMarketplace({ saas, data, plans, reload, locale, t }: { saas: Saas; data: Console; plans: Plan[]; reload: () => Promise<void>; locale: Locale; t: SaasTranslate }) {
  const [form, setForm] = useState({ name: "", slug: "", ownerEmail: "", planId: plans[0].planId, start: "active" as "active" | "trial" | "pending", color: "#224466" });
  const [touched, setTouched] = useState(false);
  const [rights, setRights] = useState<RightsValue>({ territories: [], categories: [[]], exclusive: false });
  const [created, setCreated] = useState<string>();
  const action = useAction(t);
  const keyFor = useRequestKey();
  const plan = plans.find((p) => p.planId === form.planId) ?? plans[0];
  const slug = touched ? form.slug : toSlug(form.name, "");
  if (created) return <div className="es-form"><Message value={{ kind: "ok", text: t("provisioned") }} /><p>{t("ownerHelp")}</p><p><code>{form.ownerEmail}</code></p>
    <a className="vu-button" data-variant="primary" href={`/engine/${created}`}>{t("visit")} /engine/{created}</a></div>;
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isValidSlug(slug)) { action.say({ kind: "error", text: t("eAddress") }); return; }
    const chosen = combineRights(rights.territories, rights.categories, rights.exclusive && plan.exclusiveAllowed);
    if (!chosen.length) { action.say({ kind: "error", text: t("eChoose") }); return; }
    const input = { name: form.name.trim(), slug, ownerEmail: form.ownerEmail.trim(), planId: plan.planId, start: form.start, rights: chosen, branding: { color: form.color } };
    await action.run(async () => { const made = await saas.client.provision(data.business.businessId, input, keyFor(input)); setCreated(made.slug); await reload(); });
  }
  return <form className="es-form" onSubmit={submit}>
    <label>{t("marketplaceName")}<input data-dialog-initial required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
    <label>{t("address")}<span className="eo-address">/engine/<input required maxLength={64} value={slug} aria-invalid={slug !== "" && !isValidSlug(slug)} onChange={(e) => { setTouched(true); setForm({ ...form, slug: e.target.value.trim().toLowerCase() }); }} /></span></label>
    <label>{t("ownerEmail")}<input type="email" required maxLength={254} value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} /></label><Button variant="outline" onClick={() => void saas.supabase.auth.getSession().then(({ data }) => { const mail = data.session?.user.email; if (mail) setForm((x) => ({ ...x, ownerEmail: mail })); })}>{translateMake(locale)("mine")}</Button><p className="es-help">{t("ownerHelp")}</p>
    <div className="es-pair"><label>{t("plan")}<select value={form.planId} onChange={(e) => setForm({ ...form, planId: e.target.value, start: "active" })}>{plans.map((p) => <option key={p.planId} value={p.planId}>{p.name} · {formatMoney(p.priceMinor, p.currency, locale)}</option>)}</select></label>
      <label>{t("startAs")}<select value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value as typeof form.start })}><option value="active">{t("startActive")}</option>{plan.trialDays > 0 && <option value="trial">{t("startTrial")}</option>}<option value="pending">{t("startPending")}</option></select></label>
      <label>{t("brandColor")}<input type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} /></label></div>
    <RightsEditor value={rights} onChange={setRights} book={saas.book} categories={data.categories} exclusiveAllowed={plan.exclusiveAllowed} locale={locale} t={t} />
    <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("provision")}</Button>
  </form>;
}

function ManageMarketplace({ saas, data, m, plans, canManage, reload, locale, t }: { saas: Saas; data: Console; m: MarketplaceRow; plans: Plan[]; canManage: boolean; reload: () => Promise<void>; locale: Locale; t: SaasTranslate }) {
  const initial = splitRights(m.rights);
  const [rights, setRights] = useState<RightsValue>(initial ?? { territories: [] as Path[], categories: [] as Path[], exclusive: false });
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const others = plans.filter((p) => p.planId !== m.licence.plan.planId);
  const [planId, setPlanId] = useState(others[0]?.planId ?? "");
  const [againPlan, setAgainPlan] = useState(plans[0]?.planId ?? "");
  const [email, setEmail] = useState("");
  const [ending, setEnding] = useState(false);
  const action = useAction(t);
  const { licence } = m;
  const state = licence.state;
  const act = (work: () => Promise<unknown>) => void action.run(async () => { await work(); await reload(); }, "done", (code) => { if (code === "licence_version_conflict") void reload(); });
  const needReason = (work: () => Promise<unknown>) => reason.trim() ? act(work) : action.say({ kind: "error", text: t("eReason") });
  const chosen = combineRights(rights.territories, rights.categories, rights.exclusive);
  const allowed = (plans.find((p) => p.planId === againPlan) ?? licence.plan).exclusiveAllowed;
  if (state === "cancelled") return <div className="es-form"><p><StateTag state={state} t={t} /></p>
    {canManage && plans.length > 0 && <><label>{t("plan")}<select value={againPlan} onChange={(e) => setAgainPlan(e.target.value)}>{plans.map((p) => <option key={p.planId} value={p.planId}>{p.name}</option>)}</select></label>
      <RightsEditor value={rights} onChange={setRights} book={saas.book} categories={data.categories} exclusiveAllowed={allowed} locale={locale} t={t} />
      <Button variant="primary" busy={action.busy} disabled={!chosen.length} onClick={() => act(() => saas.client.relicense(m.installationId, againPlan, chosen))}>{t("licenseAgain")}</Button></>}
    <Message value={action.message} /></div>;
  return <div className="es-form">
    <Message value={action.message} />
    <section><h3>{t("licenceActions")} <StateTag state={state} t={t} /></h3>
      <p>{licence.plan.name} · {planPrice({ ...licence.plan, priceMinor: licence.agreedPriceMinor }, locale)}{licence.periodEnd && ` · ${t("until").replace("{date}", formatDate(licence.periodEnd, locale))}`}</p>
      {(state === "pending" || state === "trial" || ["active", "grace", "expired"].includes(state)) && <label>{t("paymentRef")}<input maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
      <div className="es-actions">
        {(state === "pending" || state === "trial" || (state === "expired" && licence.plan.trialDays > 0 && licence.periodEnd)) && state !== "expired" && <Button variant="primary" busy={action.busy} onClick={() => act(() => saas.client.change(licence, "activate", reference ? { reference } : {}))}>{t("activate")}</Button>}
        {["active", "grace", "expired"].includes(state) && renews(licence.plan) && <Button variant="primary" busy={action.busy} onClick={() => act(async () => {
          // An expired trial is activated; an expired paid period is renewed. The server knows which it was.
          try { await saas.client.change(licence, "renew", reference ? { reference } : {}); }
          catch (error) { if (state === "expired" && toEngineError(error).code === "licence_not_renewable") await saas.client.change(licence, "activate", reference ? { reference } : {}); else throw error; }
        })}>{t("renew")}</Button>}
      </div>
      {others.length > 0 && state !== "suspended" && <div className="es-pair"><label>{t("changePlan")}<select value={planId} onChange={(e) => setPlanId(e.target.value)}>{others.map((p) => <option key={p.planId} value={p.planId}>{p.name} · {formatMoney(p.priceMinor, p.currency, locale)}</option>)}</select></label>
        <Button variant="outline" busy={action.busy} onClick={() => act(() => saas.client.change(licence, "change_plan", { planId }))}>{t("move")}</Button></div>}
    </section>
    {canManage && <section><h3>{t("changeRights")}</h3>{!initial && <p className="es-help">{t("mixedRights")}</p>}
      <RightsEditor value={rights} onChange={setRights} book={saas.book} categories={data.categories} exclusiveAllowed={licence.plan.exclusiveAllowed} locale={locale} t={t} /></section>}
    <label>{t("reason")}<input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    <div className="es-actions">
      {canManage && <Button variant="primary" busy={action.busy} disabled={!chosen.length} onClick={() => needReason(() => saas.client.setRights(m.installationId, chosen, licence.version, reason.trim()))}>{t("saveRights")}</Button>}
      {state === "suspended" ? <Button variant="outline" busy={action.busy} onClick={() => needReason(() => saas.client.change(licence, "reactivate", { reason: reason.trim() }))}>{t("reactivate")}</Button>
        : <Button variant="outline" busy={action.busy} onClick={() => needReason(() => saas.client.change(licence, "suspend", { reason: reason.trim() }))}>{t("suspend")}</Button>}
      <Button busy={action.busy} onClick={() => reason.trim() ? setEnding(true) : action.say({ kind: "error", text: t("eReason") })}>{t("endLicence")}</Button>
    </div>
    {ending && <div role="alert" className="es-message" data-kind="error"><p>{t("endWarning")}</p><div className="es-actions"><Button variant="outline" onClick={() => setEnding(false)}>{t("close")}</Button>
      <Button variant="primary" busy={action.busy} onClick={() => act(() => saas.client.change(licence, "cancel", { reason: reason.trim() }))}>{t("endLicence")}</Button></div></div>}
    {canManage && m.ownerInvitation?.status === "pending" && <section><h3>{t("ownerWaiting")}</h3><p>{m.ownerInvitation.email}</p><Button variant="outline" busy={action.busy} onClick={() => act(() => saas.client.withdrawInvitation(m.ownerInvitation!.invitationId))}>{t("withdrawInvite")}</Button></section>}
    {canManage && m.usage.admins === 0 && m.ownerInvitation?.status !== "pending" && <section><h3>{t("inviteAgain")}</h3><div className="es-pair"><label>{t("ownerEmail")}<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <Button variant="outline" busy={action.busy} disabled={!email.trim()} onClick={() => act(() => saas.client.inviteOwner(m.installationId, email.trim()))}>{t("invite")}</Button></div></section>}
  </div>;
}

function Plans({ saas, data, canSell, reload, locale, t }: { saas: Saas; data: Console; canSell: boolean; reload: () => Promise<void>; locale: Locale; t: SaasTranslate }) {
  const [form, setForm] = useState<PlanForm>(() => ({ ...blankPlan, ...planDraft(data.business.businessId) }));
  const [wrong, setWrong] = useState<keyof PlanForm>(), [round, setRound] = useState(0);
  const action = useAction(t);
  const text = (field: "name" | "price" | "trialDays" | "graceDays" | "commission" | "sellers" | "providers" | "listings", label: SaasKey) =>
    <label>{t(label)}<input value={form[field]} inputMode={field === "name" ? undefined : "decimal"} aria-invalid={wrong === field || undefined} onChange={(e) => setForm({ ...form, [field]: e.target.value })} /></label>;
  const check = (field: "reverse" | "participantPlans" | "exclusive", label: SaasKey) => <label className="es-check"><input type="checkbox" checked={form[field]} onChange={(e) => setForm({ ...form, [field]: e.target.checked })} />{t(label)}</label>;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const plan = planInput(form);
    setWrong(plan.ok ? undefined : plan.field);
    if (!plan.ok) { action.say({ kind: "error", text: t("eCheck") }); return; }
    if (await action.run(async () => { await saas.client.createPlan({ type: "saas_business", id: data.business.businessId }, plan.input); await reload(); }, "done")) { setForm(blankPlan); try { sessionStorage.removeItem(planDraftKey(data.business.businessId)); } catch { /* nothing was stored */ } }
  }
  return <div className="es-plans"><ul className="es-markets">{data.plans.map((p) => <li key={p.planId} className="es-market" data-retired={p.status === "retired" || undefined}>
    <header><div><h3>{p.name}</h3><small>{planPrice(p, locale)}</small></div>{p.status === "retired" && <span className="es-tag">{t("retired")}</span>}</header>
    <dl className="es-usage">{(["sellers", "providers", "listings"] as const).map((k) => <div key={k}><dt>{t(k)}</dt><dd>{p.limits[k] === null ? t("unlimited") : formatNumber(p.limits[k] ?? 0, locale)}</dd></div>)}</dl>
    <ul className="es-right-list">{p.features.includes("reverse-marketplace") && <li>{t("featureReverse")}</li>}{p.features.includes("participant-plans") && <li>{t("featureParticipants")}</li>}{p.exclusiveAllowed && <li>{t("featureExclusive")}</li>}</ul>{canSell && <PlanUse key={round} saas={saas} plan={p} locale={locale} />}
    {canSell && p.status === "active" && <Button variant="outline" busy={action.busy} aria-label={`${t("stopSelling")}: ${p.name}`} onClick={() => void action.run(async () => { await saas.client.retirePlan(p.planId); await reload(); }, "done")}>{t("stopSelling")}</Button>}</li>)}</ul>
    {canSell && <UsageTool saas={saas} plans={data.plans} locale={locale} onSaved={async () => setRound((n) => n + 1)} />}{canSell && <form className="es-form es-panel" onSubmit={submit}><h2>{t("newPlan")}</h2>
      {text("name", "planName")}
      <LengthField value={form.interval} days={form.days} wrong={wrong === "days"} locale={locale} onChange={(next) => setForm({ ...form, ...next })} />
      <div className="es-pair">{form.interval !== "forever" && text("price", "price")}<label>{t("currency")}<select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>{["INR", "USD", "EUR", "GBP", "AED", "SGD"].map((c) => <option key={c}>{c}</option>)}</select></label></div>
      <div className="es-pair">{text("sellers", "sellers")}{text("providers", "providers")}{text("listings", "listings")}</div><p className="es-help">{t("blankUnlimited")}</p>
      <div className="es-pair">{form.interval !== "forever" && <>{text("trialDays", "trialDays")}{text("graceDays", "graceDays")}</>}{text("commission", "commission")}</div>
      {check("reverse", "featureReverse")}{check("participantPlans", "featureParticipants")}{check("exclusive", "featureExclusive")}
      <p className="es-help">{t("samePlanName")}</p><Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("publishPlan")}</Button></form>}
  </div>;
}

const roles: Record<string, SaasKey> = { owner: "roleOwner", admin: "roleAdmin", finance: "roleFinance", support: "roleSupport" };
function Team({ saas, data, team, reload, t }: { saas: Saas; data: Console; team: TeamMember[]; reload: () => Promise<void>; t: SaasTranslate }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const action = useAction(t);
  const { businessId } = data.business;
  const act = (work: () => Promise<unknown>) => action.run(async () => { await work(); await reload(); }, "done");
  return <div className="es-plans"><div><p>{t("teamHelp")}</p><ul className="es-rows">{team.map((m) => <li key={m.accountId ?? m.invitationId}><div><strong>{m.email ?? "–"}</strong><small>{t(roles[m.role])}{m.status === "invited" && ` · ${t("invited")}`}</small></div>
      {m.role !== "owner" && <Button variant="outline" busy={action.busy} aria-label={`${t(m.accountId ? "removeMember" : "withdrawInvite")}: ${m.email}`}
        onClick={() => void act(() => m.accountId ? saas.client.removeStaff(businessId, m.accountId) : saas.client.withdrawInvitation(m.invitationId!))}>{t(m.accountId ? "removeMember" : "withdrawInvite")}</Button>}</li>)}</ul></div>
    <form className="es-form es-panel" onSubmit={(e) => { e.preventDefault(); void act(() => saas.client.inviteStaff(businessId, email.trim(), role)).then((ok) => { if (ok) setEmail(""); }); }}>
      <label>{t("memberEmail")}<input type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>{t("role")}<select value={role} onChange={(e) => setRole(e.target.value)}>{["admin", "finance", "support"].map((r) => <option key={r} value={r}>{t(roles[r])}</option>)}</select></label>
      <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("invite")}</Button></form></div>;
}

function Release({ saas, data, canManage, reload, t }: { saas: Saas; data: Console; canManage: boolean; reload: () => Promise<void>; t: SaasTranslate }) {
  const { release, releases, businessId } = data.business;
  const others = releases.filter((r) => r !== release);
  const [target, setTarget] = useState(others[0]);
  const [reason, setReason] = useState("");
  const [breaking, setBreaking] = useState<{ version: number; acknowledgement: string }>();
  const [moved, setMoved] = useState<number>();
  const action = useAction(t);
  async function move(acknowledgement?: string) {
    if (!reason.trim()) { action.say({ kind: "error", text: t("eReason") }); return; }
    setMoved(undefined);
    await action.run(async () => {
      try { setMoved((await saas.client.setRelease(businessId, target, release, reason.trim(), acknowledgement)).moved); setBreaking(undefined); await reload(); }
      catch (error) {
        const e = toEngineError(error);
        if (e.code !== "breaking_change_unacknowledged") throw error;
        setBreaking({ version: target, acknowledgement: (JSON.parse(e.detail ?? "{}") as { acknowledgement: string }).acknowledgement });
      }
    });
  }
  return <section className="es-form"><p>{t("releaseIntro")}</p><p><strong>{t("release")} {release}</strong> · {t("current")}</p>
    {!others.length ? <p className="eo-empty">{t("onlyRelease")}</p> : canManage && <><label>{t("moveAll")}<select value={target} onChange={(e) => { setTarget(Number(e.target.value)); setBreaking(undefined); }}>{others.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
      <label>{t("reason")}<input maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {breaking?.version === target ? <div role="alert" className="es-message" data-kind="error"><p>{t("breaking")}</p><Button variant="primary" busy={action.busy} onClick={() => void move(breaking.acknowledgement)}>{t("moveAnyway")}</Button></div>
        : <Button variant="primary" busy={action.busy} onClick={() => void move()}>{t("moveAll")} {target}</Button>}</>}
    {moved !== undefined && <p role="status" className="es-message" data-kind="ok">{t("movedCount")}: {moved}</p>}<Message value={action.message} /></section>;
}
