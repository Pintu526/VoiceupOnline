// Draws the owner's pages from their parts. Text is always text: nothing on a page can carry markup, styles or scripts.
import { signInHref } from "../../platform/signIn";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import { say, type Answers, type Words } from "../../forms/model";
import { allParts, type CollectionLink, type Definition, type Page, type PageLink, type Part, type SimplePart } from "../../pages/model";
import { useDo, useRpc, useRpcLoad } from "../catalogue/use";
import type { Browse } from "../client";
import { Message, useCommerce, type Commerce } from "../commerce/parts";
import { setApp, setMeta } from "../look/meta";
import { CardPicture, useCards } from "../media/Media";
import { FieldInputs, showAnswer } from "../forms/Forms";
import { formatMoney, formatNumber } from "../model";
import { useSaas, type Saas } from "../shared";
import type { Locale } from "../../ui/copy";
import { pageRefusal, translatePages, type PageKey } from "./copy";
import "./pages.css";

export interface Collection { key: string; version: number; canAdd: boolean; definition: Definition; waiting?: number; records?: number }
export interface Item { itemId: string; title: string; status: "waiting" | "shown" | "hidden"; revision: number; at: string; mine: boolean; answers: Answers; links: Record<string, { itemId: string; title: string }[]> }
export const useCollections = (c: Commerce) => useRpcLoad<Collection[]>(c, "market_collections", { p_installation_id: c.inst });
export const usePageWork = (c: Commerce, reload?: () => Promise<void>, name?: (key: string) => string) => { const t = translatePages(c.locale); return { t, ...useDo(c, { done: t("done"), refused: (code, detail) => t(pageRefusal[code] ?? "xGeneric", { n: detail && name ? name(detail) : detail ?? "" }), reload }) }; };

const kept = new Map<string, Promise<string>>();
/** A picture the owner added. Asked for once per visit. */
export function Picture({ id, alt, c }: { id: string; alt: string; c: Commerce }) {
  const rpc = useRpc(c), [src, setSrc] = useState<string>();
  useEffect(() => { if (!id) { setSrc(undefined); return; } let now = true; let p = kept.get(id); if (!p) { p = rpc<{ mime: string; content: string } | null>("market_image", { p_image_id: id }).then((r) => { if (!r || !/^image\/(png|jpeg|webp)$/.test(r.mime)) throw new Error("image"); return `data:${r.mime};base64,${r.content}`; }); kept.set(id, p); p.catch(() => kept.delete(id)); } void p.then((x) => { if (now) setSrc(x); }).catch(() => undefined); return () => { now = false; }; }, [id, rpc]);
  return src ? <img className="ep-image" src={src} alt={alt} /> : <div className="ep-image ep-empty" role="img" aria-label={alt} />;
}
export const linkAddress = (to: PageLink, base: string, locale: string) => "url" in to ? to.url : `${"page" in to ? to.page === "home" ? base || "/" : `${base}/${to.page}` : to.area === "home" ? base || "/" : `${base}/${to.area}`}${locale === "en" ? "" : `?lang=${locale}`}`;

export interface Looks { base: string; slug: string; signedIn: boolean; collections: Collection[]; shop: ReactNode; c: Commerce }
export function PartView({ part, look, inside }: { part: Part; look: Looks; inside?: (parts: SimplePart[], column: number) => ReactNode }) {
  const { c } = look, w = (x: Words) => say(x, c.locale);
  switch (part.type) {
    case "heading": return part.level === 2 ? <h2>{w(part.text)}</h2> : <h3>{w(part.text)}</h3>;
    case "text": return <div className="ep-text">{w(part.text).split(/\n\s*\n/).filter((x) => x.trim()).map((x, i) => <p key={i}>{x.trim()}</p>)}</div>;
    case "notice": return <p className="ep-notice" data-tone={part.tone}>{w(part.text)}</p>;
    case "button": return <p><a className="vu-button" data-variant={part.strong === false ? "outline" : "primary"} href={linkAddress(part.to, look.base, c.locale)} {...("url" in part.to ? { rel: "noopener noreferrer nofollow", target: "_blank" } : {})}>{w(part.label)}</a></p>;
    case "image": return <Picture id={part.image} alt={w(part.alt)} c={c} />;
    case "faq": return <div className="ep-faq">{part.items.map((i, n) => <details key={n}><summary>{w(i.q)}</summary><div className="ep-text">{w(i.a).split(/\n\s*\n/).map((x, k) => <p key={k}>{x}</p>)}</div></details>)}</div>;
    case "facts": return <dl className="ep-facts">{part.items.map((i, n) => <div key={n}><dt>{w(i.label)}</dt><dd>{w(i.value)}</dd></div>)}</dl>;
    case "line": return <hr />;
    case "columns": return <div className="ep-columns" data-n={part.columns.length}>{part.columns.map((parts, n) => <div key={n}>{inside ? inside(parts, n) : parts.filter((p) => seen(p, look.signedIn)).map((p) => <PartView key={p.id} part={p} look={look} />)}</div>)}</div>;
    case "goods": return <Goods part={part} look={look} />;
    case "records": return <Records part={part} look={look} />;
    case "entry": return <Entry collection={look.collections.find((x) => x.key === part.collection)} signedIn={look.signedIn} c={c} />;
    case "shop": return <>{look.shop}</>;
  }
}
export const seen = (p: Part, signedIn: boolean) => !("show" in p) || !p.show || (p.show === "signed_in") === signedIn;
function Goods({ part, look }: { part: Extract<Part, { type: "goods" }>; look: Looks }) {
  const { c } = look, t = translatePages(c.locale), filter = { ...(part.category?.length ? { category: part.category } : {}), ...(part.words ? { q: part.words } : {}) }, list = useRpcLoad<Browse>(c, "market_browse", { p_slug: look.slug, p_filter: filter });
  const shown = (list.data?.listings ?? []).slice(0, part.most), cards = useCards(shown.map((l) => l.listingId), c);
  return shown.length ? <ul className="es-listings">{shown.map((l) => <li key={l.listingId}><CardPicture card={cards.get(l.listingId)} title={l.title} /><h3>{cards.get(l.listingId)?.title ?? l.title}</h3><strong className="es-price">{formatMoney(l.priceMinor, l.currency, c.locale)}</strong><p className="es-help">{l.seller}</p><a className="vu-button" data-variant="outline" aria-label={`${t("view")}: ${l.title}`} href={`${look.base || "/"}?item=${l.listingId}${c.locale === "en" ? "" : `&lang=${c.locale}`}`}>{t("view")}</a></li>)}</ul> : null;
}
export function ItemFacts({ item, definition, c }: { item: Item; definition: Definition; c: Commerce }) {
  const rows = definition.fields.filter((f) => f.key !== definition.title && item.answers[f.key] !== undefined), links = (definition.links ?? []).filter((l) => item.links[l.key]?.length);
  return rows.length + links.length ? <dl className="ec-specs">{rows.map((f) => <div key={f.key}><dt>{say(f.label, c.locale)}</dt><dd>{showAnswer(f, item.answers[f.key], c.locale)}</dd></div>)}{links.map((l) => <div key={l.key}><dt>{say(l.label, c.locale)}</dt><dd>{item.links[l.key].map((x) => x.title).join(", ")}</dd></div>)}</dl> : null;
}
function Records({ part, look }: { part: Extract<Part, { type: "records" }>; look: Looks }) {
  const { c } = look, t = translatePages(c.locale), definition = look.collections.find((x) => x.key === part.collection)?.definition, rpc = useRpc(c), [words, setWords] = useState(""), [rows, setRows] = useState<Item[]>([]), [total, setTotal] = useState<number>(), latest = useRef(0);
  const load = (skip: number) => { const mine = latest.current += 1; return rpc<{ total: number; records: Item[] }>("market_records", { p_installation_id: c.inst, p_key: part.collection, p_input: { words, most: part.most, skip, ...(part.sort && definition?.fields.some((f) => f.key === part.sort) ? { sort: part.sort, ...(part.down ? { down: true } : {}) } : {}) } }).then((r) => { if (mine !== latest.current) return; setTotal(r.total); setRows((old) => skip ? [...old, ...r.records] : r.records); }).catch(() => { if (mine === latest.current) { setRows([]); setTotal(0); } }); };
  useEffect(() => { const timer = setTimeout(() => void load(0), words ? 250 : 0); return () => clearTimeout(timer); }, [words, part.collection, part.most, part.sort, part.down, Boolean(definition)]);
  if (!definition) return null;
  return <section aria-label={say(definition.name, c.locale)}>{part.search && <label className="es-note">{t("find")}<input type="search" maxLength={80} value={words} onChange={(e) => setWords(e.target.value)} /></label>}{part.search && total !== undefined && <p role="status" className="es-help">{t("count", { n: formatNumber(total, c.locale) })}</p>}
    {rows.length ? <ul className="ep-records">{rows.map((r) => <li key={r.itemId}><h3>{r.title}</h3><ItemFacts item={r} definition={definition} c={c} /></li>)}</ul> : total === 0 && <p className="er-notice">{t("noRecords")}</p>}{total !== undefined && rows.length < total && <Button variant="outline" onClick={() => void load(rows.length)}>{t("next")}</Button>}</section>;
}

/** Fills in or changes one record, including its links to others. */
export function RecordForm({ collection, item, onDone, onCancel, c }: { collection: Collection; item?: Item; onDone: (item: Item) => Promise<void> | void; onCancel?: () => void; c: Commerce }) {
  const d = collection.definition, [answers, setAnswers] = useState<Answers>(item?.answers ?? {}), [links, setLinks] = useState<Record<string, string[]>>(() => Object.fromEntries(Object.entries(item?.links ?? {}).map(([k, v]) => [k, v.map((x) => x.itemId)]))), [wrong, setWrong] = useState<string>();
  const label = (key: string) => { const x = d.fields.find((f) => f.key === key) ?? d.links?.find((l) => l.key === key); return x ? say(x.label, c.locale) : key; }, work = usePageWork(c, undefined, label), { t } = work, [round, setRound] = useState(0);
  const send = async () => {
    setWrong(undefined); const got = await work.run<Item>("market_save_record", { p_installation_id: c.inst, p_key: collection.key, p_item_id: item?.itemId ?? null, p_answers: answers, p_links: links, p_expected_revision: item?.revision ?? null });
    if (!got) return;
    if (!item) { setAnswers({}); setLinks({}); setRound(round + 1); } if (got.status === "waiting") work.say({ kind: "ok", text: t("sent") }); await onDone(got);
  };
  return <form className="es-form" noValidate onSubmit={(e) => { e.preventDefault(); const first = d.fields.find((f) => f.required && !f.showWhen && (answers[f.key] === undefined || (typeof answers[f.key] === "string" && !(answers[f.key] as string).trim()))); if (first) { setWrong(first.key); work.say({ kind: "error", text: t("xAnswer", { n: label(first.key) }) }); return; } void send(); }}>
    <FieldInputs fields={d.fields} answers={answers} onChange={setAnswers} locale={c.locale} wrong={wrong} />{(d.links ?? []).map((l) => <LinkPicker key={`${l.key}-${round}`} link={l} value={links[l.key] ?? []} known={item?.links[l.key] ?? []} onChange={(v) => setLinks({ ...links, [l.key]: v })} c={c} />)}<Message value={work.message} />
    <div className="es-actions"><Button type="submit" variant="primary" busy={work.busy}>{t(item ? "saveRecord" : "addRecord")}</Button>{onCancel && <Button onClick={onCancel}>{t("cancel")}</Button>}</div></form>;
}
function LinkPicker({ link, value, known, onChange, c }: { link: CollectionLink; value: string[]; known: { itemId: string; title: string }[]; onChange: (v: string[]) => void; c: Commerce }) {
  const t = translatePages(c.locale), [words, setWords] = useState(""), list = useRpcLoad<{ total: number; records: Item[] }>(c, "market_records", { p_installation_id: c.inst, p_key: link.to, p_input: { words, most: 50 } }), name = `${say(link.label, c.locale)}${link.required ? " *" : ""}`;
  const options = useMemo(() => { const seen = new Map(known.map((x) => [x.itemId, x.title])); for (const r of list.data?.records ?? []) seen.set(r.itemId, r.title); return [...seen]; }, [known, list.data]), search = (list.data?.total ?? 0) > 50 || words ? <label>{t("find")}<input type="search" maxLength={80} value={words} onChange={(e) => setWords(e.target.value)} /></label> : null;
  return link.many ? <fieldset className="ec-options"><legend>{name}</legend>{search}{options.map(([id, title]) => <label key={id}><input type="checkbox" checked={value.includes(id)} onChange={(e) => onChange(e.target.checked ? [...value, id] : value.filter((x) => x !== id))} />{title}</label>)}</fieldset>
    : <>{search}<label>{name}<select value={value[0] ?? ""} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}><option value="">–</option>{options.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label></>;
}
function Entry({ collection, signedIn, c }: { collection?: Collection; signedIn: boolean; c: Commerce }) {
  const t = translatePages(c.locale); if (!collection) return signedIn ? null : <p className="er-notice">{t("signIn")} <a href={signInHref()}>{c.ts("signIn")}</a></p>;
  return <section className="es-panel" aria-label={say(collection.definition.name, c.locale)}>{!signedIn ? <p>{t("signIn")} <a href={signInHref()}>{c.ts("signIn")}</a></p> : collection.canAdd ? <EntryForm collection={collection} c={c} /> : <p>{t("xMay")}</p>}</section>;
}
function EntryForm({ collection, c }: { collection: Collection; c: Commerce }) {
  const mine = useRpcLoad<{ records: Item[] }>(c, "market_records", { p_installation_id: c.inst, p_key: collection.key, p_input: { mine: true } }), [editing, setEditing] = useState<string>(), work = usePageWork(c, mine.reload), { t } = work;
  return <><RecordForm collection={collection} onDone={mine.reload} c={c} />{(mine.data?.records.length ?? 0) > 0 && <><h3>{t("mine")}</h3><Message value={work.message} /><ul className="es-rows">{mine.data!.records.map((r) => <li key={r.itemId}>{editing === r.itemId ? <RecordForm collection={collection} item={r} onCancel={() => setEditing(undefined)} onDone={async () => { setEditing(undefined); await mine.reload(); }} c={c} /> : <><div><strong>{r.title}</strong><small>{t(r.status as PageKey)}</small></div><div className="es-actions"><Button variant="outline" aria-label={`${t("edit")}: ${r.title}`} onClick={() => setEditing(r.itemId)}>{t("edit")}</Button><Button busy={work.busy} aria-label={`${t("remove")}: ${r.title}`} onClick={() => void work.run("market_record_step", { p_item_id: r.itemId, p_step: "remove", p_expected_revision: r.revision })}>{t("remove")}</Button></div></>}</li>)}</ul></>}</>;
}

interface SiteData { menu: { slug: string; title: Words }[]; signedIn: boolean; page: (Page & { slug: string }) | null }
/** What a visitor sees: the owner's menu, and a page, or the shop alone when there is no home page. */
export function Site(props: { installationId: string; slug: string; base: string; locale: Locale; name: string; tagline?: string | null; page?: string; shop: (onDetail: (open: boolean) => void, designed: boolean) => ReactNode }) {
  const saas = useSaas(); return saas ? <SiteView {...props} saas={saas} /> : null;
}
function SiteView({ installationId, slug, base, locale, name, tagline, page = "home", shop, saas }: Parameters<typeof Site>[0] & { saas: Saas }) {
  const c = useCommerce(saas, installationId, locale), t = translatePages(locale), site = useRpcLoad<SiteData>(c, "market_site", { p_installation_id: installationId, p_slug: page }), collections = useCollections(c), [detail, setDetail] = useState(() => page === "home" && /[?&](item|basket|product)\b/.test(location.search)), home = page === "home", p = site.data?.page;
  // The first words of a page are what a search engine and a shared link show beneath its name.
  useEffect(() => { if (!site.data || detail) return; const first = p?.about ?? (p ? allParts(p.parts).find((x) => x.type === "text") as { text?: Words } | undefined : undefined)?.text; setApp({ name }); void setMeta({ title: p && !home ? `${say(p.title, locale)} · ${name}` : name, description: (first && say(first, locale)) || (tagline ?? undefined), address: new URL(home ? base : `${base}/${page}`, location.origin).href }); }, [p, home, locale, name, detail, tagline, base, page, site.data]);
  const theShop = home ? shop(setDetail, Boolean(p)) : null, needs = p ? allParts(p.parts).some((x) => x.type === "records" || x.type === "entry") : false, look: Looks = { base, slug, signedIn: site.data?.signedIn ?? false, collections: collections.data ?? [], shop: theShop, c };
  // On a phone a buyer sees the goods first: the shop comes before the owner's opening and the menu of pages.
  const phone = useSyncExternalStore((on) => { const m = matchMedia("(max-width: 700px)"); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, () => matchMedia("(max-width: 700px)").matches), shopFirst = phone && home && Boolean(p?.parts.some((x) => x.type === "shop"));
  const inOrder = p ? shopFirst ? [...p.parts].sort((a, b) => Number(b.type === "shop") - Number(a.type === "shop")) : p.parts : [];
  if (!site.data && !site.error) return <p role="status">…</p>;
  const menu = (site.data?.menu.length ?? 0) > 0 && <nav className="ep-menu" aria-label={t("pagesMenu")}>{!home && <a href={linkAddress({ area: "home" }, base, locale)}>{t("l_home")}</a>}{site.data!.menu.map((m) => <a key={m.slug} href={linkAddress({ page: m.slug }, base, locale)} aria-current={m.slug === page ? "page" : undefined}>{say(m.title, locale)}</a>)}</nav>;
  return <>{!shopFirst && menu}
    <h1 className={shopFirst ? "ec-sr" : undefined}>{home || !p ? name : say(p.title, locale)}</h1>{home && !detail && tagline && (!p || shopFirst) && <p className="ep-tagline">{tagline}</p>}
    {!p ? home ? theShop : <p role="alert">{t("notFound")}</p> : <div className="ep-page">{inOrder.filter((x) => seen(x, look.signedIn)).map((x) => needs && !collections.data && (x.type === "records" || x.type === "entry") ? null : <div key={x.id} className="ep-block" hidden={detail && x.type !== "shop"}><PartView part={x} look={look} /></div>)}</div>}{shopFirst && !detail && menu}</>;
}
