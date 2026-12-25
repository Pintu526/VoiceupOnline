// VoiceUp's side of the hierarchy, inside Engine administration: offer industry blueprints, publish Engine plans and
// confirm customers' licences. Uses the same release path as any application.
import { Trouble } from "./ready/Ready";
import { toEngineError } from "../platform/commands";
import { BillingDesk } from "./billing/Billing";
import { translateBilling } from "./billing/copy";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../businessOs/design/Primitives";
import { createEnginePlatformClient } from "../platform/client";
import type { Locale } from "../ui/copy";
import type { Licence } from "./client";
import { blueprintConfiguration, industryBlueprints, type IndustryBlueprint } from "./blueprints";
import { translateSaas, type SaasKey } from "./copy";
import { translateMake } from "./make/copy";
import { formatMoney, formatNumber, parseMoney, planKey } from "./model";
import { Facts } from "../../design/kit";
import { adminWord } from "../owner/adminWords";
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
  const [plans, setPlans] = useState<{ planId: string; name: string; priceMinor: number; currency: string; trialDays: number }[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [denied, setDenied] = useState(false), [failed, setFailed] = useState<string>();
  const [plan, setPlan] = useState({ name: "", price: "", marketplaces: "", trial: "14" });
  const action = useAction(t);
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
  const setup = [["setupTrade", offered.length > 0, "#blueprints"], ["setupPlan", plans.length > 0, "#plan"]] as const;
  async function offer(b: IndustryBlueprint) {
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
    await load();
  }
  const rpc = async (name: string, args: Record<string, unknown>) => { const { error } = await saas!.supabase.rpc(name, args); if (error) throw error; await load(); };
  const waiting = customers.filter((c) => c.licence && ["pending", "grace", "expired"].includes(c.licence.state)).length;
  return <section className="es-area" aria-labelledby="es-platform"><h2 id="es-platform" className="ec-sr">{t("platformTitle")}</h2><Message value={action.message} />
    <Facts label={t("platformTitle")} items={[{ label: adminWord(locale, "customers"), value: formatNumber(customers.length, locale) }, { label: adminWord(locale, "marketplaces"), value: formatNumber(customers.reduce((n, c) => n + c.marketplaces, 0), locale) },
      { label: adminWord(locale, "waiting"), value: formatNumber(waiting, locale) }, { label: adminWord(locale, "blueprints"), value: <>{formatNumber(offered.length, locale)} <small>{t("of")} {formatNumber(industryBlueprints.length, locale)}</small></> }]} />
    {setup.some(([, ok]) => !ok) && <section className="ea-setup"><h3>{adminWord(locale, "setupTitle")}</h3><p>{adminWord(locale, "setupHelp")}</p><ul className="es-rows">{setup.map(([key, ok, to]) => <li key={key}><div><strong>{adminWord(locale, key)}</strong></div>{ok ? <span className="es-tag" data-state="active">{adminWord(locale, "setupDone")}</span> : <a className="vu-button" data-variant="primary" href={to}>{adminWord(locale, "setupGo")}</a>}</li>)}</ul></section>}
    <section className="ea-section" id="customers"><h3>{t("platformCustomers")}</h3>{!customers.length ? <p className="eo-empty">{adminWord(locale, "noCustomers")}</p> : <ul className="es-rows">{customers.map((c) => <li key={c.businessId}><div><strong>{c.name}</strong><small>{t("tabMarketplaces")}: {c.marketplaces}{c.licence ? ` · ${c.licence.plan.name}` : ""}</small></div>
      {c.licence && <StateTag state={c.licence.state} t={t} />}
      {c.licence && <div className="es-actions">{([["pending", "activate"], ["trial", "activate"], ["active", "renew"], ["grace", "renew"], ["expired", "renew"]] as [string, "activate" | "renew"][]).filter(([s]) => s === c.licence!.state).map(([, a]) =>
        <Button key={a} variant="outline" busy={action.busy} onClick={() => void action.run(async () => {
          try { await saas.client.change(c.licence!, a); } catch (e) { if (a === "renew" && (e as { code?: string }).code === "licence_not_renewable") await saas.client.change(c.licence!, "activate"); else throw e; }
          await load();
        }, "done")}>{t(a as SaasKey)}</Button>)}</div>}</li>)}</ul>}</section>
    <section className="ea-section" id="blueprints"><h3>{t("platformBlueprints")}</h3>{industryBlueprints.some((b) => !offered.includes(b.key)) && <Button variant="primary" busy={action.busy} onClick={() => void action.run(async () => { for (const b of industryBlueprints) if (!offered.includes(b.key)) await offer(b); }, "done")}>{translateMake(locale)("offerAll")}</Button>}<ul className="es-rows">{industryBlueprints.map((b) => <li key={b.key}><div><strong>{b.industry}</strong><small>{b.categories.filter((c) => c.path.length === 1).map((c) => c.labels[locale]).join(" · ")}</small></div>
      {offered.includes(b.key) ? <span className="es-tag" data-state="active">{t("platformOffered")}</span> : <Button variant="outline" busy={action.busy} onClick={() => void action.run(() => offer(b), "done")}>{t("platformOffer")}</Button>}</li>)}</ul></section>
    <section className="ea-section" id="plan"><h3>{t("enginePlan")}</h3><ul className="es-rows">{plans.map((p) => <li key={p.planId}><div><strong>{p.name}</strong><small>{formatMoney(p.priceMinor, p.currency, locale)} {t("perMonth")} · {p.trialDays} {t("trialOf")}</small></div></li>)}</ul>
    <form className="es-form" onSubmit={(e) => { e.preventDefault();
      const priceMinor = parseMoney(plan.price, "INR");
      if (priceMinor === undefined || !/^\d{1,3}$/.test(plan.trial) || !/^[1-9]\d{0,5}$/.test(plan.marketplaces)) { action.say({ kind: "error", text: t("eCheck") }); return; }
      void action.run(() => rpc("voiceup_engine_commercial_create_plan", { p_issuer_type: "platform", p_issuer_id: null, p_input: { key: planKey(plan.name), name: plan.name.trim(), priceMinor, currency: "INR", interval: "month",
        trialDays: Number(plan.trial), graceDays: 7, limits: { marketplaces: Number(plan.marketplaces) }, features, selfServe: true } }), "done");
    }}><div className="es-pair">{([["name", "planName"], ["price", "price"], ["marketplaces", "platformMarketplaces"], ["trial", "trialDays"]] as const).map(([field, label]) => <label key={field}>{t(label)}{field === "price" ? " (INR)" : ""}
      <input required maxLength={80} value={plan[field]} inputMode={field === "name" ? undefined : "decimal"} onChange={(e) => setPlan({ ...plan, [field]: e.target.value })} /></label>)}</div>
      <Button type="submit" variant="outline" busy={action.busy}>{t("publishPlan")}</Button></form></section>
    <section className="ea-section" id="billing"><h3>{translateBilling(locale)("tab")}</h3>{saas && <BillingDesk saas={saas} issuer="platform" id={null} plans={[]} locale={locale} />}</section>
    <section className="ea-section" id="support">{saas && <><PlatformSupport saas={saas} locale={locale} /><SwitchTool saas={saas} businesses={customers} locale={locale} /><PartnerDesk saas={saas} businessId={null} locale={locale} /></>}{saas && <PlatformHealth saas={saas} locale={locale} />}</section>
  </section>;
}
