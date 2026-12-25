// "Describe your business": fills the form from a description and shows which words each answer came from.
import { useMemo, useState } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import type { Locale } from "../../ui/copy";
import type { Blueprint, Territory } from "../client";
import { categoryName, countryName, formatMoney, formatNumber } from "../model";
import { questionText, translateDescribe, type DescribeKey } from "./copy";
import { descriptionLimit, interpretBusiness, needs, type Proposal } from "./interpret";
import { statePlaces } from "./places";

export function Describe({ blueprints, states, onProposal, locale }: { blueprints: Blueprint[]; states: () => Promise<Territory[]>; onProposal: (p: Proposal) => void; locale: Locale }) {
  const t = useMemo(() => translateDescribe(locale), [locale]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ p: Proposal; names: Map<string, string> }>();
  async function read() {
    setBusy(true);
    const rows = await states().catch(() => []);
    const p = interpretBusiness(text, { blueprints, places: statePlaces(rows) });
    setBusy(false); setFound({ p, names: new Map(rows.map((r) => [r.id, r.name])) }); onProposal(p);
  }
  const industry = (key: string) => blueprints.find((b) => b.blueprint === key);
  const p = found?.p, chosen = p?.blueprint && industry(p.blueprint.value);
  const rows: [DescribeKey, string, string][] = !p ? [] : [
    ...(chosen ? [["industry", chosen.industry, p.blueprint!.because]] as [DescribeKey, string, string][] : []),
    ...(p.name ? [["name", p.name.value, p.name.because]] as [DescribeKey, string, string][] : []),
    ...p.offers.map((o): [DescribeKey, string, string] => ["offers", t(o.value), o.because]),
    ...(chosen ? p.categories.map((c): [DescribeKey, string, string] => ["categories", categoryName(chosen.categories, c.value.split("/"), locale, ""), c.because]) : []),
    ...p.places.map((x): [DescribeKey, string, string] => ["area", found.names.get(x.value) ?? countryName(x.value, locale), x.because]),
    ...(p.commissionBps ? [["commission", `${formatNumber(p.commissionBps.value / 100, locale)}%`, p.commissionBps.because]] as [DescribeKey, string, string][] : []),
    ...(p.price ? [["price", `${formatMoney(p.price.value.minor, p.price.value.currency, locale)} ${t(p.price.value.interval)}`, p.price.because]] as [DescribeKey, string, string][] : []),
    ...(p.trialDays ? [["trial", formatNumber(p.trialDays.value, locale), p.trialDays.because]] as [DescribeKey, string, string][] : [])
  ];
  return <section className="es-panel es-form" aria-labelledby="describe-title"><h3 id="describe-title">{t("title")}</h3><p className="es-help">{t("help")}</p>
    <label><span className="ec-sr">{t("title")}</span><textarea rows={4} maxLength={descriptionLimit} placeholder={t("example")} value={text} onChange={(e) => setText(e.target.value)} /></label>
    <Button variant="outline" busy={busy} disabled={text.trim().length < 3} onClick={() => void read()}>{t("fill")}</Button>
    <div role="status">{p && <><p className="es-help">{t("rules")}</p>
      {rows.length + p.needs.length === 0 ? <p>{t("nothing")}</p> : <><h4>{t("understood")}</h4><dl className="ec-specs">{rows.map(([k, value, words]) => <div key={k + value}><dt>{t(k)}</dt><dd>{value} <small>{t("from", { words })}</small></dd></div>)}</dl></>}
      {(p.commissionBps || p.price || p.trialDays) && <p className="es-help">{t("planLater")}</p>}
      {p.alternatives.length > 0 && <p>{t("alternatives")}: {p.alternatives.map((k) => industry(k)?.industry).filter(Boolean).join(", ")}</p>}
      {p.needs.length > 0 && <><h4>{t("asked")}</h4><dl className="ec-specs">{p.needs.map((n) => <div key={n.value}><dt>{t(n.value)}</dt><dd><span className="es-tag" data-state={needs[n.value][0] === "ready" ? "active" : needs[n.value][0] === "external" ? "pending" : "suspended"}>{t(needs[n.value][0])}</span></dd></div>)}</dl></>}
      {p.unwanted.length > 0 && <p>{t("unwanted")}: {p.unwanted.map((n) => t(n.value)).join(", ")}</p>}
      {p.questions.length > 0 && <><h4>{t("questions")}</h4><ul>{p.questions.map((q) => <li key={q}>{t(questionText[q])}</li>)}</ul></>}</>}</div>
  </section>;
}
