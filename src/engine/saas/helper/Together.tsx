// Who else is on the same page, remarks for one another, and the order of the sections in each area.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import { useDo, useRpc, useRpcLoad } from "../catalogue/use";
import { formatMoment, Message, type Commerce } from "../commerce/parts";
import { formatNumber } from "../model";
import { helperRefusal, translateHelper, type HelperKey } from "./copy";

const useWords = (c: Commerce, reload?: () => Promise<void>) => { const t = translateHelper(c.locale); return { t, ...useDo(c, { done: t("done"), refused: (code) => t(helperRefusal[code] ?? "xGeneric"), reload }) }; };
interface Remark { remarkId: string; body: string; by: string; mine: boolean; at: string }
/** Says "I am here" every 15 seconds while the page is in view. It never locks: two people saving is caught by the revision. */
export function Together({ what, c }: { what: string; c: Commerce }) {
  const rpc = useRpc(c), [others, setOthers] = useState<string[]>([]), data = useRpcLoad<Remark[]>(c, "market_remarks", { p_installation_id: c.inst, p_what: what }), w = useWords(c, data.reload), { t } = w, [body, setBody] = useState(""), at = { p_installation_id: c.inst, p_what: what };
  useEffect(() => { let on = true; const here = () => { if (document.visibilityState === "visible") void rpc<string[]>("market_here", at).then((x) => { if (on) setOthers(x); }).catch(() => undefined); }; here(); const timer = setInterval(here, 15000); return () => { on = false; clearInterval(timer); void rpc("market_here", { ...at, p_leave: true }).catch(() => undefined); }; }, [rpc, c.inst, what]);
  const rows = data.data ?? [];
  return <div className="eh-together"><div role="status">{others.length > 0 && <p className="er-notice">{t("here", { p: others.join(", ") })}</p>}</div><details className="es-panel"><summary>{t("remarks", { n: formatNumber(rows.length, c.locale) })}</summary>{rows.length > 0 && <ul className="es-rows">{rows.map((r) => <li key={r.remarkId}><div><strong>{r.body}</strong><small>{r.by} · {formatMoment(r.at, c.locale)}</small></div><Button variant="outline" busy={w.busy} aria-label={`${t("settled")}: ${r.body}`} onClick={() => void w.run("market_remarks", { ...at, p_input: { done: r.remarkId } })}>{t("settled")}</Button></li>)}</ul>}
    <form className="ec-inline" onSubmit={(e) => { e.preventDefault(); void w.run("market_remarks", { ...at, p_input: { body } }).then((r) => { if (r) setBody(""); }); }}><label>{t("remark")}<input required maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} /></label><Button type="submit" variant="outline" busy={w.busy}>{t("add")}</Button></form><Message value={w.message?.kind === "error" ? w.message : undefined} /></details></div>;
}

export interface Layout { sections: string[]; hidden: string[] }
export type Portal = "account" | "seller" | "provider" | "admin";
/** Undefined until it is known, so that nothing appears first and then moves or disappears. */
export function useLayout(portal: Portal, c: Commerce): Layout | undefined { const x = useRpcLoad<Layout>(c, "market_layout", { p_installation_id: c.inst, p_portal: portal }); return x.data ?? (x.error ? { sections: [], hidden: [] } : undefined); }
/** The owner's order first, everything the owner did not mention after it in the usual order. */
export function arranged<T extends { 0: string }>(items: readonly T[], layout?: Layout): T[] {
  if (!layout) return []; const place = (k: string) => { const i = layout.sections.indexOf(k); return i < 0 ? layout.sections.length + items.findIndex((x) => x[0] === k) : i; };
  return items.filter((x) => !layout.hidden.includes(x[0])).sort((a, b) => place(a[0]) - place(b[0]));
}
export const Arranged = ({ sections, layout }: { sections: readonly (readonly [string, ReactNode])[]; layout?: Layout }) => <>{arranged(sections, layout).map(([k, node]) => <Fragment key={k}>{node}</Fragment>)}</>;
export const accountSections = ["orders", "saved", "duties", "packs", "talks", "rewards", "group", "help", "addresses", "plans", "repeats", "buying", "needs", "messages", "privacy"] as const;
const needed = ["orders", "work", "data", "privacy", "help", "policies", "pages"];
export function LayoutTool({ areas, c }: { areas: Partial<Record<Portal, readonly (readonly [string, string])[]>>; c: Commerce }) {
  const [portal, setPortal] = useState<Portal>("account"), data = useRpcLoad<Layout>(c, "market_layout", { p_installation_id: c.inst, p_portal: portal }), w = useWords(c, data.reload), { t } = w, [soon, setSoon] = useState<Layout>(), now = soon ?? data.data, all = portal === "account" ? accountSections.map((k) => [k, t(`p_${k}` as HelperKey)] as const) : areas[portal] ?? [];
  const list = now ? arranged(all, { ...now, hidden: [] }) : [], save = (sections: string[], hidden: string[]) => { setSoon({ sections, hidden }); void w.run("market_layout", { p_installation_id: c.inst, p_portal: portal, p_input: { sections, hidden } }).then(() => setSoon(undefined)); }, keys = list.map((x) => x[0]), step = (i: number, by: number) => { const next = [...keys]; [next[i], next[i + by]] = [next[i + by], next[i]]; save(next, now!.hidden); };
  return <details className="es-panel"><summary>{t("order")}</summary><p className="es-help">{t("orderHelp")}</p><label>{t("area")}<select value={portal} onChange={(e) => { setPortal(e.target.value as Portal); w.say(undefined); }}>{(["account", ...Object.keys(areas)] as Portal[]).map((p) => <option key={p} value={p}>{t(`a_${p}`)}</option>)}</select></label><Message value={w.message} />
    {now && <ol className="es-rows eh-order">{list.map(([k, name], i) => <li key={k}><div><strong>{name}</strong></div><label className="es-check"><input type="checkbox" checked={!now.hidden.includes(k)} disabled={w.busy || needed.includes(k)} aria-label={`${t("show")}: ${name}`} onChange={(e) => save(now.sections, e.target.checked ? now.hidden.filter((x) => x !== k) : [...now.hidden, k])} />{t("show")}</label><div className="es-actions"><Button variant="outline" disabled={!i || w.busy} aria-label={`${t("up")}: ${name}`} onClick={() => step(i, -1)}>{t("up")}</Button><Button variant="outline" disabled={i === list.length - 1 || w.busy} aria-label={`${t("down")}: ${name}`} onClick={() => step(i, 1)}>{t("down")}</Button></div></li>)}</ol>}
    {now && (now.sections.length > 0 || now.hidden.length > 0) && <Button busy={w.busy} onClick={() => save([], [])}>{t("reset")}</Button>}</details>;
}
