// Offers to sellers. The seller reads fee, percentage, length and conditions next to what applies now, and accepts or declines; the owner follows the answer.
import { useState } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import type { Locale } from "../../ui/copy";
import type { Category, Licence, Offer, Plan } from "../client";
import { formatDate, formatMoment as moment, formatMoney, formatNumber } from "../model";
import { Message, RightsList, useAction, type Saas } from "../shared";
import type { SaasTranslate } from "../copy";
import { lengthOf, renews } from "../length";
import { termsWords } from "../terms";
import { translateOffer, type OfferKey } from "./copy";

const priced = (plan: Plan, minor: number) => ({ ...plan, priceMinor: minor });

/** What the plan costs, how long it runs and what else belongs to it, as lines with a name. Used before the answer and in the record of it. */
export function OfferTerms({ offer, categories, saas, locale, t: ts }: { offer: Offer; categories: Category[]; saas: Saas; locale: Locale; t: SaasTranslate }) {
  const t = translateOffer(locale), n = (x: number) => formatNumber(x, locale), p = offer.terms, fee = (minor: number) => termsWords(priced(p, minor), locale).price, extra = Object.values(p.addOns)[0] ?? 0;
  const before = offer.before.licence, running = offer.kind === "change" && before && before.periodEnd && before.state !== "expired" && !(p.validDays && p.planId !== before.plan.planId) && renews(p) ? before.periodEnd : undefined, limit = p.limits.listings;
  const lines: [OfferKey, string[]][] = [
    ["plan", [t("version", { p: p.name, v: n(offer.revision) })]],
    ["fee", [p.priceMinor ? fee(p.priceMinor) : t("noFee"), ...(p.planPriceMinor !== p.priceMinor ? [t("instead", { f: p.planPriceMinor ? fee(p.planPriceMinor) : t("noFee") })] : []), ...(p.taxBps && p.priceMinor ? [t("tax", { n: n(p.taxBps / 100) })] : []), ...(p.start === "trial" ? [t("free", { n: n(p.trialDays) })] : [])]],
    ["share", p.commissionBps ? [t("shareOf", { s: n(p.commissionBps / 100) }), t("base", { g: formatMoney(100000, p.currency, locale), o: formatMoney(p.commissionBps * 10, p.currency, locale) })] : [t("noShare")]],
    ["length", [...(running ? [t("l_keep", { d: formatDate(running, locale) })] : [t(`l_${lengthOf(p)}`, { n: n(p.validDays ?? 0) })]), ...(p.periods > 1 ? [t("l_periods", { n: n(p.periods) })] : []), ...(offer.kind === "renew" && before?.periodEnd && before.state !== "expired" ? [t("l_after", { d: formatDate(before.periodEnd, locale) })] : []), ...(p.start === "pending" ? [t("l_wait")] : []), ...(p.graceDays && renews(p) ? [t("grace", { n: n(p.graceDays) })] : [])]],
    ["rules", [limit === null || limit === undefined ? t("anyGoods") : t("goods", { n: n(limit + extra) }), ...(offer.rights ? [] : [t("sameRights")]), ...(offer.note ? [t("note", { x: offer.note })] : [])]]
  ];
  return <dl className="es-terms">{lines.map(([key, says]) => <div key={key} data-term={key}><dt>{t(key)}</dt><dd>{says.map((x, i) => <p key={x} className={i && key !== "rules" ? "es-help" : undefined}>{x}</p>)}
    {key === "rules" && offer.rights && <><p>{t("where")}</p><RightsList rights={offer.rights} categories={categories} book={saas.book} locale={locale} t={ts} /></>}</dd></div>)}</dl>;
}
function Now({ now, locale }: { now: NonNullable<Offer["now"]>; locale: Locale }) {
  const t = translateOffer(locale), l: Licence | null = now.licence;
  return <p><strong>{t("now")}:</strong> {l ? l.state === "expired" ? t("nowEnded", { p: l.plan.name }) : t("nowPlan", (({ price, share }) => ({ p: l.plan.name, f: price, s: share }))(termsWords(priced(l.plan, l.agreedPriceMinor), locale))) : t(now.withoutPlan ? "nowFree" : "nowNone")}</p>;
}

/** The open offer of a seller. Nothing is chosen beforehand, and declining costs nothing. */
export function OfferToMe({ offer, categories, saas, locale, t: ts, onAnswered }: { offer: Offer; categories: Category[]; saas: Saas; locale: Locale; t: SaasTranslate; onAnswered: (accepted: boolean) => void }) {
  const t = translateOffer(locale), work = useAction(ts), [read, setRead] = useState(false), [no, setNo] = useState(false), [why, setWhy] = useState("");
  const answer = (accept: boolean) => void work.run(async () => { await saas.client.answerOffer(offer.offerId, accept, why.trim()); onAnswered(accept); }, undefined, (code) => { if (code === "offer_closed") work.say({ kind: "error", text: t("failed") }); });
  return <section className="es-panel es-offer" aria-labelledby={`offer-${offer.offerId}`}><h2 id={`offer-${offer.offerId}`}>{t(offer.kind === "start" ? "title" : `title_${offer.kind}`, { m: offer.marketplace ?? "", p: offer.terms.name })}</h2>
    <p>{t("nothing")}</p>{offer.now && <Now now={offer.now} locale={locale} />}<OfferTerms offer={offer} categories={categories} saas={saas} locale={locale} t={ts} />
    <p className="es-help">{t("until", { d: formatDate(offer.expiresAt, locale) })} {t("moves")}</p><Message value={work.message} />
    <label className="es-check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />{t("read")}</label>
    {no && <label className="es-note">{t("why")}<input maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} /></label>}
    <div className="es-actions"><Button variant="primary" busy={work.busy} disabled={!read} onClick={() => answer(true)}>{t("accept")}</Button><Button variant="outline" busy={work.busy} onClick={() => no ? answer(false) : setNo(true)}>{t("decline")}</Button></div></section>;
}

/** Every answer with its time and the version of the plan, for both sides. */
export function OfferRecord({ offers, owner = false, categories, saas, locale, t: ts }: { offers: Offer[]; owner?: boolean; categories: Category[]; saas: Saas; locale: Locale; t: SaasTranslate }) {
  const t = translateOffer(locale), rows = offers.filter((o) => owner || o.state !== "open");
  if (!rows.length) return null;
  return <details className="ec-tool es-offer-record"><summary>{t(owner ? "historyOwner" : "history")}</summary><ul className="es-rows">{rows.map((o) => <li key={o.offerId} data-state={o.state}><div><strong>{owner && `${o.name} · `}{t("version", { p: o.terms.name, v: formatNumber(o.revision, locale) })}</strong>
    <small>{t(`h_${o.state}`, { d: moment(o.answeredAt ?? o.expiresAt, locale) })}{o.bySeller && ` · ${t("chosen")}`}</small>{o.state === "declined" && o.reason && <small>{t("o_reason", { x: o.reason })}</small>}
    <details><summary>{ts("details")}</summary><OfferTerms offer={o} categories={categories} saas={saas} locale={locale} t={ts} /></details></div></li>)}</ul></details>;
}

/** Where the last offer to one seller stands, in the owner's list. */
export function OfferLine({ offer, locale }: { offer?: Offer | null; locale: Locale }) {
  const t = translateOffer(locale); if (!offer || offer.state === "withdrawn") return null;
  if (offer.state === "accepted") return offer.answeredAt ? <small>{t("o_agreed", { d: moment(offer.answeredAt, locale), v: formatNumber(offer.revision, locale) })}</small> : null;
  return <><small data-offer={offer.state}>{t(`o_${offer.state}`, { p: offer.terms.name, d: formatDate(offer.expiresAt, locale) })}</small>{offer.state === "declined" && offer.reason && <small>{t("o_reason", { x: offer.reason })}</small>}</>;
}
