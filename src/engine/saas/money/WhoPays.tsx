// One explanation of the three payments in Engine, told from where the reader stands. It shows only the payments that person is part of.
import type { Locale } from "../../ui/copy";
import type { Plan } from "../client";
import { formatMoney, formatNumber } from "../model";
import { planPrice } from "../length";
import { translateMoney, type MoneyKey } from "./copy";
import { shareOwed } from "./share";

export type Terms = Pick<Plan, "priceMinor" | "currency" | "interval" | "commissionBps"> & { trialDays?: number; permanent?: boolean; validDays?: number | null };
/** What is agreed or offered, as one phrase: a price with its period, after the free days, and the percentage, which has no free days. */
export function termsText(plan: Terms, locale: Locale): string {
  const t = translateMoney(locale), fixed = planPrice(plan, locale);
  const price = plan.trialDays ? t("free", { t: fixed, n: formatNumber(plan.trialDays, locale) }) : fixed;
  return plan.commissionBps ? t("both", { p: price, s: formatNumber(plan.commissionBps / 100, locale) }) : price;
}

interface Line { key: string; title: MoneyKey; what: MoneyKey; words?: Record<string, string>; terms?: string; more?: MoneyKey }
export function WhoPays({ me, engine, licence, seller, provider = "", own = false, locale }: { me: "business" | "market" | "seller"; engine?: Terms; licence?: Terms; seller?: Terms | null; provider?: string; own?: boolean; locale: Locale }) {
  const t = translateMoney(locale), said = (plan?: Terms) => plan && termsText(plan, locale);
  const lines: Line[] = [
    ...(me === "business" ? [{ key: "engine", title: "engine_business", what: "engine_what", terms: said(engine) } as Line] : []),
    ...(me !== "seller" ? [{ key: "licence", title: `licence_${me}`, what: "licence_what", words: { x: provider }, terms: said(licence), more: own ? "licence_own" : undefined } as Line] : []),
    { key: "seller", title: `seller_${me}`, what: "seller_what", terms: seller === null ? t("nothing") : said(seller), more: me === "business" ? "seller_where" : undefined }
  ];
  const bps = (me === "seller" ? seller : licence)?.commissionBps || 500, money = (minor: number) => formatMoney(minor, "INR", locale);
  return <details className="es-who-pays" open={me === "business" || undefined}><summary>{t("title")}</summary>
    <ol>{lines.map((l) => <li key={l.key}><strong>{t(l.title, l.words)}</strong><p>{t(l.what)}</p>{l.terms && <p><b>{t("now", { t: l.terms })}</b></p>}{l.more && <p>{t(l.more)}</p>}</li>)}</ol>
    <h4>{t("how")}</h4><p>{t("base")} {t("example", { s: formatNumber(bps / 100, locale), g: money(100000), d: money(10000), v: money(5000), b: money(90000), o: money(shareOwed(100000, 10000, bps)) })}</p>
    <p>{t("moves")} {t("practice")}</p></details>;
}
