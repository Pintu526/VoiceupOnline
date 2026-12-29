// VoiceUp's side of the hierarchy, inside Engine administration: offer industry blueprints, publish Engine plans and
// confirm customers' licences. Uses the same release path as any application.
import { LengthField } from "./LengthField";
import { planPrice, type Length } from "./length";
import { Trouble } from "./ready/Ready";
import { toEngineError } from "../platform/commands";
import { BillingDesk } from "./billing/Billing";
import { translateBilling } from "./billing/copy";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../businessOs/design/Primitives";
import { createEnginePlatformClient } from "../platform/client";
import type { Locale } from "../ui/copy";
import type { Licence, Plan } from "./client";
import { blueprintConfiguration, industryBlueprints, type IndustryBlueprint } from "./blueprints";
import { translateSaas, type SaasKey } from "./copy";
import { translateMake } from "./make/copy";
import { formatNumber, parseMoney, planKey } from "./model";
import { Facts } from "../../design/kit";
import { adminWord, type AdminWord } from "../owner/adminWords";
import { ConfirmAction } from "../owner/ConfirmAction";
import { translateOwner } from "../owner/copy";
import { Message, StateTag, useAction, useSaas } from "./shared";
import { PartnerDesk, SwitchTool } from "./partners/Partners";
import { PlatformSupport } from "./team/Support";
import { PlatformHealth } from "./insight/Insight";
import "./saas.css";

interface Customer { businessId: string; name: string; status: "active" | "suspended"; marketplaces: number; licence: Licence | null }
// VoiceUp decides its own price; nothing is assumed here.
const features = ["listings", "reverse-marketplace", "participant-plans"];

export function PlatformPanel({ locale }: { locale: Locale }) {
  const t = useMemo(() => translateSaas(locale), [locale]);
  const saas = useSaas();
  const [offered, setOffered] = useState<string[]>();
  const [plans, setPlans] = useState<{ planId: string; name: string; priceMinor: number; currency: string; interval: Plan["interval"]; permanent?: boolean; validDays?: number | null; trialDays: number }[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [denied, setDenied] = useState(false), [failed, setFailed] = useState<string>();
  const [plan, setPlan] = useState({ name: "", price: "", marketplaces: "", trial: "14", interval: "month" as Length, days: "90" });
  const [doing, setDoing] = useState(""), [stopping, setStopping] = useState<{ kind: "trade" | "plan"; key: string; name: string; last: boolean; button: HTMLElement }>();
  const action = useAction(t), w = (key: AdminWord, x: Record<string, string> = {}) => Object.entries(x).reduce((text, [k, v]) => text.split(`{${k}}`).join(v), adminWord(locale, key) as string);
  const load = useCallback(async () => {
    if (!saas) return;
    const overview = await saas.supabase.rpc("voiceup_engine_saas_platform_overview");
    if (overview.error) { const e = toEngineError(overview.error); if (e.status === 403 || e.status === 401 || e.status === 404) setDenied(true); else setFailed(e.code); return; } // refused: an application administrator, not the platform owner
    const catalogue = await saas.client.catalogue();
    setCustomers(overview.data as Customer[]);
    setOffered(catalogue.blueprints.map((b) => b.blueprint));
    setPlans(catalogue.plans);
  }, [saas]);
  useEffect(() => { void load().catch((e) => setFailed(toEngineError(e).code)); }, [load]);
  if (failed && !offered) return <Trouble code={failed} locale={locale} again={load} />;
  if (!saas || denied || !offered) return null;
  const isOpen = offered.length > 0 && plans.length > 0;
  async function offer(b: IndustryBlueprint, last = true) {
    const engine = createEnginePlatformClient(saas!.supabase);
    // Resumes a half-finished attempt: an existing application, draft or release is used as it is.
    try { await engine.createApplication(b.key, b.draft.name); } catch (error) { if ((error as { code?: string }).code !== "application_exists") throw error; }
    const versions = await engine.listVersions(b.key);
    if (!versions.length) {
      const current = await engine.getDraft(b.key);
      const saved = await engine.saveDraft(b.key, current.revision, blueprintConfiguration(b));
      await engine.publishVersion(b.key, saved.revision, saved.sha256);
    }
    const { error } = await saas!.supabase.rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: b.key, p_industry: b.industry, p_categories: b.categories, p_enabled: true });
    if (error) throw error;
    if (last) await load();
  }
  const rpc = async (name: string, args: Record<string, unknown>) => { const { error } = await saas!.supabase.rpc(name, args); if (error) throw error; await load(); };
  const waiting = customers.filter((c) => c.licence && ["pending", "grace", "expired"].includes(c.licence.state)).length;
  const offerAll = () => action.run(async () => {
    const left = industryBlueprints.filter((b) => !offered.includes(b.key));
    try { for (const [n, b] of left.entries()) { setDoing(w("offering", { n: formatNumber(n + 1, locale), of: formatNumber(left.length, locale), x: b.industry })); await offer(b, n === left.length - 1); } } finally { setDoing(""); await load(); }
  }, "done");
  const trades = <>{industryBlueprints.some((b) => !offered.includes(b.key)) && <Button variant="primary" busy={action.busy} onClick={() => void offerAll()}>{translateMake(locale)("offerAll")}</Button>}{doing && <p role="status">{doing}</p>}
    <ul className="es-rows">{industryBlueprints.map((b) => <li key={b.key}><div><strong>{b.industry}</strong><small>{b.categories.filter((c) => c.path.length === 1).map((c) => c.labels[locale]).join(" · ")}</small></div>
      {offered.includes(b.key) ? <div className="es-actions"><span className="es-tag" data-state="active">{t("platformOffered")}</span><Button variant="outline" disabled={action.busy} aria-label={`${w("stopTrade")}: ${b.industry}`} onClick={(e) => setStopping({ kind: "trade", key: b.key, name: b.industry, last: offered.length === 1, button: e.currentTarget })}>{w("stopTrade")}</Button></div>
        : <Button variant="outline" busy={action.busy} aria-label={`${t("platformOffer")}: ${b.industry}`} onClick={() => void action.run(() => offer(b), "done")}>{t("platformOffer")}</Button>}</li>)}</ul></>;
  const price = plan.interval === "forever" ? 0 : parseMoney(plan.price, "INR"), shown = { priceMinor: price ?? 0, currency: "INR", ...(plan.interval === "month" || plan.interval === "year" ? { interval: plan.interval } : { interval: "once" as const, ...(plan.interval === "forever" ? { permanent: true } : { validDays: Number(plan.days) }) }) };
  const planForm = <form className="es-form" onSubmit={(e) => { e.preventDefault();
      if (price === undefined || !/^\d{1,3}$/.test(plan.trial) || !/^[1-9]\d{0,5}$/.test(plan.marketplaces) || (plan.interval === "days" && !(Number(plan.days) >= 1 && Number(plan.days) <= 1095))) { action.say({ kind: "error", text: t("eCheck") }); return; }
      void action.run(() => rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: planKey(plan.name), name: plan.name.trim(), ...shown,
        trialDays: plan.interval === "forever" ? 0 : Number(plan.trial), graceDays: 7, limits: { marketplaces: Number(plan.marketplaces) }, features, selfServe: true } }), "done");
    }}><LengthField value={plan.interval} days={plan.days} locale={locale} onChange={(next) => setPlan({ ...plan, ...next })} /><div className="es-pair">{([["name", "planName"], ["price", "price"], ["marketplaces", "platformMarketplaces"], ["trial", "trialDays"]] as const).filter(([field]) => plan.interval !== "forever" || (field !== "price" && field !== "trial")).map(([field, label]) => <label key={field}>{t(label)}{field === "price" ? " (INR)" : ""}
      <input required maxLength={80} value={plan[field]} inputMode={field === "name" ? undefined : "decimal"} onChange={(e) => setPlan({ ...plan, [field]: e.target.value })} /></label>)}</div>
      {plan.name.trim() && price !== undefined && /^[1-9]\d{0,5}$/.test(plan.marketplaces) && <p className="es-help">{w("reads")} <strong>{plan.name.trim()} · {planPrice(shown, locale)} · {plan.interval !== "forever" && Number(plan.trial) > 0 ? `${formatNumber(Number(plan.trial), locale)} ${t("trialOf")}` : w("noTrial")} · {w("upTo", { n: formatNumber(Number(plan.marketplaces), locale) })}</strong></p>}
      <Button type="submit" variant={plans.length ? "outline" : "primary"} busy={action.busy}>{t("publishPlan")}</Button></form>;
  async function stop() {
    if (!stopping) return; const { kind, key } = stopping, b = industryBlueprints.find((x) => x.key === key);
    await action.run(() => kind === "plan" ? rpc("voiceup_engine_commercial_retire_plan", { p_plan_id: key }) : rpc("voiceup_engine_saas_offer_blueprint", { p_application_key: key, p_industry: b!.industry, p_categories: b!.categories, p_enabled: false }), "done");
  }
  return <section className="es-area" aria-labelledby="es-platform"><h2 id="es-platform" className="ec-sr">{t("platformTitle")}</h2><Message value={action.message} />
    {(isOpen || customers.length > 0) && <Facts label={t("platformTitle")} items={[{ label: adminWord(locale, "customers"), value: formatNumber(customers.length, locale) }, { label: adminWord(locale, "marketplaces"), value: formatNumber(customers.reduce((n, c) => n + c.marketplaces, 0), locale) },
      { label: adminWord(locale, "waiting"), value: formatNumber(waiting, locale) }, { label: adminWord(locale, "blueprints"), value: <>{formatNumber(offered.length, locale)} <small>{t("of")} {formatNumber(industryBlueprints.length, locale)}</small></> }]} />}
    {isOpen ? <p className="ea-open"><span className="es-tag" data-state="active">{w("open")}</span> {w("openHelp")} <a href="/engine/apps/business">{w("seeAs")}</a></p>
      : <section className="ea-setup"><h3>{w("setupTitle")}</h3><p>{w("setupHelp")}</p><ol className="ea-steps">
        <li id={offered.length ? undefined : "blueprints"}><h4>{w("stepTrade")}{offered.length > 0 && <span className="es-tag" data-state="active">{w("setupDone")}</span>}</h4>{!offered.length && <><p>{w("stepTradeHelp")}</p>{trades}</>}</li>
        <li id={plans.length ? undefined : "plan"}><h4>{w("stepPlan")}{plans.length > 0 && <span className="es-tag" data-state="active">{w("setupDone")}</span>}</h4>{!plans.length && <><p>{w("stepPlanHelp")}</p>{planForm}</>}</li>
        <li><h4>{w("stepSee")}</h4><p>{w("stepSeeHelp")} <a href="/engine/apps/business">{w("seeAs")}</a></p></li></ol></section>}
    <section className="ea-section" id="customers"><h3>{t("platformCustomers")}</h3>{!customers.length ? <p className="eo-empty">{adminWord(locale, "noCustomers")}</p> : <ul className="es-rows">{customers.map((c) => <li key={c.businessId}><div><strong>{c.name}</strong><small>{t("tabMarketplaces")}: {c.marketplaces}{c.licence ? ` · ${c.licence.plan.name}` : ""}</small></div>
      {c.licence && <StateTag state={c.licence.state} t={t} />}
      {c.licence && <div className="es-actions">{([["pending", "activate"], ["trial", "activate"], ["active", "renew"], ["grace", "renew"], ["expired", "renew"]] as [string, "activate" | "renew"][]).filter(([s]) => s === c.licence!.state).map(([, a]) =>
        <Button key={a} variant="outline" busy={action.busy} onClick={() => void action.run(async () => {
          try { await saas.client.change(c.licence!, a); } catch (e) { if (a === "renew" && (e as { code?: string }).code === "licence_not_renewable") await saas.client.change(c.licence!, "activate"); else throw e; }
          await load();
        }, "done")}>{t(a as SaasKey)}</Button>)}</div>}</li>)}</ul>}</section>
    {offered.length > 0 && <section className="ea-section" id="blueprints"><h3>{t("platformBlueprints")}</h3>{trades}</section>}
    {plans.length > 0 && <section className="ea-section" id="plan"><h3>{t("enginePlan")}</h3><ul className="es-rows">{plans.map((p) => <li key={p.planId}><div><strong>{p.name}</strong><small>{planPrice(p, locale)}{p.trialDays > 0 && ` · ${formatNumber(p.trialDays, locale)} ${t("trialOf")}`}</small></div>
      <Button variant="outline" disabled={action.busy} aria-label={`${w("stopPlan")}: ${p.name}`} onClick={(e) => setStopping({ kind: "plan", key: p.planId, name: p.name, last: plans.length === 1, button: e.currentTarget })}>{w("stopPlan")}</Button></li>)}</ul>{planForm}</section>}
    <section className="ea-section" id="billing"><h3>{translateBilling(locale)("tab")}</h3>{saas && <BillingDesk saas={saas} issuer="platform" id={null} plans={[]} locale={locale} />}</section>
    <section className="ea-section" id="support">{saas && <><PlatformSupport saas={saas} locale={locale} /><SwitchTool saas={saas} businesses={customers} locale={locale} /><PartnerDesk saas={saas} businessId={null} locale={locale} /></>}{saas && <PlatformHealth saas={saas} locale={locale} />}</section>
    {stopping && <ConfirmAction title={`${w(stopping.kind === "plan" ? "stopPlan" : "stopTrade")}: ${stopping.name}`} message={`${w(stopping.kind === "plan" ? "stopPlanAsk" : "stopTradeAsk", { x: stopping.name })}${stopping.last ? ` ${w("lastOne")}` : ""}`} confirmLabel={w(stopping.kind === "plan" ? "stopPlan" : "stopTrade")}
      t={translateOwner(locale)} cancelTarget={stopping.button} fallback={document.getElementById("es-platform")} onDismiss={() => setStopping(undefined)} onConfirm={() => void stop()} />}
  </section>;
}
