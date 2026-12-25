// Tools of sellers, providers and marketplace owners, and the SaaS owner's comparison of marketplaces.
import { useState, type FormEvent } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import type { Category, ManagedListing, Path } from "../client";
import { categoryName, formatDate, formatMoney, formatNumber, moneyInput, parseMoney } from "../model";
import { TerritoryPicker } from "../RightsEditor";
import { useRequestKey, type Saas } from "../shared";
import type { Accounts, Business, DeliveryRule, ListingDetail, OfferInput, Report, Schedule } from "./client";
import { explainCommerce, type CommerceKey } from "./copy";
import { GrowthTable } from "../customers/Customers";
import "../insight/insight.css";
import { download, importHeader, readListings, toCsv, type ImportedListing, type ImportIssue } from "./csv";
import { defaultSchedule, formatMoment, formatVisit, Loaded, Message, Stars, useCommerce, useLoad, useRun, weekday, wholeNumber, type Commerce } from "./parts";
import { toEngineError } from "../../platform/commands";
import type { Locale } from "../../ui/copy";

// ---------------------------------------------------------------- offers

const percent = (text: string) => /^\d{1,2}(\.\d{1,2})?$/.test(text.trim()) ? Math.round(Number(text) * 100) : undefined;
/** Options, quantity prices and terms. Starts from what buyers see now, or empty for a listing not yet published. */
export function OfferEditor({ listing, onSaved, c }: { listing: ManagedListing; onSaved: () => Promise<void>; c: Commerce }) {
  const now = useLoad(async () => listing.status === "published" ? await c.api.listing(listing.listingId).catch(() => null) : null, [c, listing.listingId, listing.revision]);
  return <details className="ec-tool"><summary>{c.t("offer")}</summary><Loaded value={now} c={c}>{(d) => <OfferForm key={listing.revision} listing={listing} now={d} onSaved={onSaved} c={c} />}</Loaded></details>;
}
function OfferForm({ listing, now, onSaved, c }: { listing: ManagedListing; now: ListingDetail | null; onSaved: () => Promise<void>; c: Commerce }) {
  const { t, api } = c, cur = listing.currency;
  const [options, setOptions] = useState((now?.variants ?? []).map((v) => ({ sku: v.sku, label: v.label, price: moneyInput(v.priceMinor, cur), stock: String(v.stock) })));
  const [tiers, setTiers] = useState((now?.tiers ?? []).map((x) => ({ quantity: String(x.quantity), off: String(x.offBps / 100) })));
  const [specs, setSpecs] = useState(now?.attributes ?? []);
  const [terms, setTerms] = useState({ min: String(now?.minQuantity ?? 1), tax: String((now?.taxBps ?? 0) / 100), returns: String(now?.returnDays ?? 0) });
  const action = useRun(t);
  function submit(event: FormEvent) {
    event.preventDefault();
    const variants = options.map((o) => ({ sku: o.sku.trim(), label: o.label.trim(), priceMinor: parseMoney(o.price, cur), stock: wholeNumber(o.stock, 999999999) }));
    const steps = tiers.map((x) => ({ quantity: wholeNumber(x.quantity, 100000), offBps: percent(x.off) })), taxBps = percent(terms.tax), minQuantity = wholeNumber(terms.min, 100000), returnDays = wholeNumber(terms.returns, 90);
    if (variants.some((v) => !v.sku || !v.label || v.priceMinor === undefined || v.stock === undefined) || steps.some((s) => s.quantity === undefined || s.offBps === undefined) || taxBps === undefined || !minQuantity || returnDays === undefined) { action.say({ kind: "error", text: t("xCheck") }); return; }
    const input = { variants, tiers: [...steps].sort((a, b) => a.quantity! - b.quantity!), taxBps, minQuantity, returnDays, attributes: specs.filter((s) => s.name.trim() && s.value.trim()) } as OfferInput;
    void action.run(async () => { await api.saveOffer(listing.listingId, listing.revision, input); await onSaved(); }, "saved", (code) => { if (code.endsWith("_conflict")) void onSaved(); });
  }
  const drop = <T,>(rows: T[], set: (rows: T[]) => void, i: number) => <Button aria-label={`${t("remove")} ${i + 1}`} onClick={() => set(rows.filter((_, k) => k !== i))}><Trash2 size={16} aria-hidden="true" /></Button>;
  const put = <T,>(rows: T[], i: number, next: Partial<T>) => rows.map((r, k) => k === i ? { ...r, ...next } : r);
  return <form className="es-form" onSubmit={submit}><p className="es-help">{t("offerHelp")}</p>
    {listing.kind === "product" && <fieldset className="ec-list"><legend>{t("option")}</legend><p className="es-help">{t("optionsHelp")}</p>{options.map((o, i) => <div key={i} className="ec-line"><label>{t("code")}<input value={o.sku} maxLength={64} onChange={(e) => setOptions(put(options, i, { sku: e.target.value }))} /></label><label>{t("option")}<input value={o.label} maxLength={80} onChange={(e) => setOptions(put(options, i, { label: e.target.value }))} /></label>
      <label>{t("price")} ({cur})<input inputMode="decimal" value={o.price} onChange={(e) => setOptions(put(options, i, { price: e.target.value }))} /></label><label>{t("stock")}<input inputMode="numeric" value={o.stock} onChange={(e) => setOptions(put(options, i, { stock: e.target.value }))} /></label>{drop(options, setOptions, i)}</div>)}<Button variant="outline" onClick={() => setOptions([...options, { sku: "", label: "", price: moneyInput(listing.priceMinor, cur), stock: "" }])}>{t("addOption")}</Button></fieldset>}
    {listing.kind === "product" && <fieldset className="ec-list"><legend>{t("quantityPrices")}</legend>{tiers.map((x, i) => <div key={i} className="ec-line"><label>{t("fromQuantity")}<input inputMode="numeric" value={x.quantity} onChange={(e) => setTiers(put(tiers, i, { quantity: e.target.value }))} /></label><label>{t("percentOff")}<input inputMode="decimal" value={x.off} onChange={(e) => setTiers(put(tiers, i, { off: e.target.value }))} /></label>{drop(tiers, setTiers, i)}</div>)}<Button variant="outline" onClick={() => setTiers([...tiers, { quantity: "", off: "" }])}>{t("addTier")}</Button></fieldset>}
    <fieldset className="ec-list"><legend>{t("specs")}</legend>{specs.map((s, i) => <div key={i} className="ec-line"><label>{t("specName")}<input value={s.name} maxLength={60} onChange={(e) => setSpecs(put(specs, i, { name: e.target.value }))} /></label><label>{t("specValue")}<input value={s.value} maxLength={200} onChange={(e) => setSpecs(put(specs, i, { value: e.target.value }))} /></label>{drop(specs, setSpecs, i)}</div>)}<Button variant="outline" onClick={() => setSpecs([...specs, { name: "", value: "" }])}>{t("addSpec")}</Button></fieldset>
    <div className="es-pair"><label>{t("minOrder")}<input inputMode="numeric" value={terms.min} onChange={(e) => setTerms({ ...terms, min: e.target.value })} /></label><label>{t("taxRate")}<input inputMode="decimal" value={terms.tax} onChange={(e) => setTerms({ ...terms, tax: e.target.value })} /></label>{listing.kind === "product" && <label>{t("returnDays")}<input inputMode="numeric" value={terms.returns} onChange={(e) => setTerms({ ...terms, returns: e.target.value })} /></label>}</div>
    <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("saveChanges")}</Button></form>;
}

export function ImportListings({ kind, categories, onSaved, c }: { kind: "product" | "service"; categories: Category[]; onSaved: () => Promise<void>; c: Commerce }) {
  const { t, ts, locale, inst, saas } = c;
  const [found, setFound] = useState<{ listings: ImportedListing[]; issues: ImportIssue[] }>();
  const [place, setPlace] = useState<Path>(["in"]);
  const [progress, setProgress] = useState<{ kind: "ok" | "error"; text: string }>();
  const [busy, setBusy] = useState(false);
  const field: Record<ImportIssue["field"], string> = { title: ts("title"), category: ts("category"), price: t("price"), stock: t("stock"), header: importHeader.join(", ") };
  async function send() {
    if (!found) return;
    setBusy(true); setProgress(undefined);
    let sent = 0;
    for (const l of found.listings) {
      try { await saas.client.saveListing(inst, null, { kind, title: l.title, description: l.description, category: l.category, territory: place, priceMinor: l.priceMinor, currency: "INR", ...(kind === "product" ? { stock: l.stock } : {}) }); sent += 1; }
      catch (e) { const { code, detail } = toEngineError(e); setProgress({ kind: "error", text: t("importStopped", { r: l.row, e: code === "outside_participant_rights" || code === "outside_marketplace_rights" ? ts("eRights") : code.endsWith("limit_reached") ? ts("eLimit") : explainCommerce({ code, detail }, t) }) }); break; }
    }
    // Rows already sent are dropped, so trying again after a refusal never adds them twice.
    if (sent === found.listings.length) { setFound(undefined); setProgress({ kind: "ok", text: t("imported", { n: formatNumber(sent, locale) }) }); } else setFound({ ...found, listings: found.listings.slice(sent) });
    await onSaved(); setBusy(false);
  }
  return <details className="ec-tool"><summary>{t("importTitle")}</summary><div className="es-form"><p>{t("importHelp")}</p><div className="es-actions"><Button variant="outline" onClick={() => download("listings.csv", toCsv([importHeader, [kind === "product" ? "Teak chair" : "Sofa cleaning", "", categories[0]?.path.join("/") ?? "", "1250.00", kind === "product" ? 10 : ""]]))}>{t("template")}</Button></div>
    <label>{t("chooseFile")}<input type="file" accept=".csv,text/csv" onChange={(e) => { const file = e.target.files?.[0]; setProgress(undefined); if (file && file.size < 2e6) void file.text().then((text) => setFound(readListings(text, categories, kind, (p) => parseMoney(p, "INR")))); else setFound(undefined); }} /></label>
    {found && found.issues.length > 0 && <div role="alert" className="es-message" data-kind="error"><p>{t("badRows")}</p><ul>{found.issues.slice(0, 20).map((i, n) => <li key={n}>{t("badRow", { r: formatNumber(i.row, locale), f: field[i.field] })}</li>)}</ul></div>}
    {found && !found.issues.length && found.listings.length > 0 && <><p role="status">{t("ready", { n: formatNumber(found.listings.length, locale) })}</p><TerritoryPicker value={place} onChange={setPlace} book={saas.book} locale={locale} t={ts} label={t("area")} /><Button variant="primary" busy={busy} onClick={() => void send()}>{t("importNow", { n: formatNumber(found.listings.length, locale) })}</Button></>}<Message value={progress} /></div></details>;
}

// ---------------------------------------------------------------- delivery and calendar

export function DeliveryTool({ c }: { c: Commerce }) {
  const rules = useLoad(async () => { const r = await c.api.delivery(c.inst); await c.saas.book.resolve(r.map((x) => x.territory)); return r; }, [c]);
  return <Loaded value={rules} c={c}>{(r) => <DeliveryForm key={JSON.stringify(r)} start={r} reload={rules.reload} c={c} />}</Loaded>;
}
function DeliveryForm({ start, reload, c }: { start: DeliveryRule[]; reload: () => Promise<void>; c: Commerce }) {
  const { t, ts, locale, api, inst, saas } = c;
  const [rows, setRows] = useState(start.map((r) => ({ method: r.method, territory: r.territory, fee: moneyInput(r.feeMinor, "INR"), free: r.freeFromMinor ? moneyInput(r.freeFromMinor, "INR") : "", days: String(r.etaDays), note: r.note ?? "" })));
  const action = useRun(t);
  const put = (i: number, next: Partial<(typeof rows)[number]>) => setRows(rows.map((r, k) => k === i ? { ...r, ...next } : r));
  function submit(event: FormEvent) {
    event.preventDefault();
    const rules = rows.map((r) => ({ method: r.method, territory: r.territory, feeMinor: r.method === "pickup" ? 0 : parseMoney(r.fee, "INR"), freeFromMinor: r.method === "delivery" && r.free.trim() ? parseMoney(r.free, "INR") : null, etaDays: wholeNumber(r.days, 180), note: r.note }));
    if (rules.some((r) => r.feeMinor === undefined || r.freeFromMinor === undefined || r.freeFromMinor === 0 || r.etaDays === undefined || !r.territory.length)) { action.say({ kind: "error", text: t("xCheck") }); return; }
    void action.run(async () => { await api.saveDelivery(inst, rules as DeliveryRule[]); await reload(); }, "saved");
  }
  return <form className="es-form" onSubmit={submit}><p>{t("deliveryHelp")}</p>{rows.map((r, i) => <fieldset key={i} className="ec-list"><legend>{t(r.method)} {formatNumber(i + 1, locale)}</legend><label>{t("method")}<select value={r.method} onChange={(e) => put(i, { method: e.target.value as DeliveryRule["method"] })}><option value="delivery">{t("delivery")}</option><option value="pickup">{t("pickup")}</option></select></label>
    <TerritoryPicker value={r.territory} onChange={(territory) => put(i, { territory })} book={saas.book} locale={locale} t={ts} label={t("area")} /><div className="es-pair">{r.method === "delivery" && <><label>{t("fee")} (INR)<input inputMode="decimal" value={r.fee} onChange={(e) => put(i, { fee: e.target.value })} /></label><label>{t("freeFrom")}<input inputMode="decimal" value={r.free} onChange={(e) => put(i, { free: e.target.value })} /></label></>}
      <label>{t("eta")}<input inputMode="numeric" value={r.days} onChange={(e) => put(i, { days: e.target.value })} /></label>{r.method === "pickup" && <label>{t("pickupPlace")}<input maxLength={300} value={r.note} onChange={(e) => put(i, { note: e.target.value })} /></label>}</div><Button onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 size={16} aria-hidden="true" />{t("remove")}</Button></fieldset>)}
    <div className="es-actions"><Button variant="outline" onClick={() => setRows([...rows, { method: "delivery", territory: ["in"], fee: "0", free: "", days: "5", note: "" }])}>{t("addRule")}</Button><Button type="submit" variant="primary" busy={action.busy}>{t("saveChanges")}</Button></div><Message value={action.message} /></form>;
}

export function CalendarTool({ onOrder, c }: { onOrder: (id: string) => void; c: Commerce }) {
  const { t, locale, api, inst, saas } = c;
  const [chosen, setChosen] = useState("");
  const [off, setOff] = useState({ from: "", to: "", reason: "" });
  const data = useLoad(async () => { const [calendar, listings] = await Promise.all([api.calendar(inst), saas.client.listings(inst)]); return { calendar, services: listings.filter((l) => l.kind === "service" && l.status === "published") }; }, [c]);
  const action = useRun(t);
  return <Loaded value={data} c={c}>{({ calendar, services }) => { const id = services.some((s) => s.listingId === chosen) ? chosen : services[0]?.listingId;
    return <><section><h3>{t("upcoming")}</h3>{calendar.bookings.length ? <ul className="es-rows">{calendar.bookings.map((b) => <li key={b.orderId}><div><strong>{formatVisit(b.startsAt, locale, b.timezone)}</strong><small>{b.title} · {t("people")}: {formatNumber(b.partySize, locale)}{b.contact && ` · ${b.contact.name}`}</small></div><Button variant="outline" aria-label={`${t("open")}: ${b.title}`} onClick={() => onOrder(b.orderId)}>{t("open")}</Button></li>)}</ul> : <p className="er-notice">{t("noBookings")}</p>}</section>
      <section className="es-panel"><h3>{t("workDays")}</h3><p>{t("calendarHelp")}</p>{!id ? <p className="er-notice">{t("noServices")}</p> : <><div className="es-form"><label>{t("service")}<select value={id} onChange={(e) => setChosen(e.target.value)}>{services.map((s) => <option key={s.listingId} value={s.listingId}>{s.title}</option>)}</select></label></div><ScheduleForm key={id + JSON.stringify(calendar.schedules[id] ?? null)} id={id} now={calendar.schedules[id]} reload={data.reload} c={c} /></>}</section>
      <section className="es-panel"><h3>{t("timeOff")}</h3>{calendar.timeOff.length > 0 && <ul className="es-rows">{calendar.timeOff.map((x) => <li key={x.closureId}><div><strong>{formatMoment(x.startsAt, locale)} – {formatMoment(x.endsAt, locale)}</strong><small>{x.reason}</small></div><Button aria-label={`${t("remove")}: ${x.reason || formatMoment(x.startsAt, locale)}`} busy={action.busy} onClick={() => void action.run(async () => { await api.removeTimeOff(inst, x.closureId); await data.reload(); })}>{t("remove")}</Button></li>)}</ul>}
        <form className="es-form" onSubmit={(e) => { e.preventDefault(); let inside = 0; void action.run(async () => { inside = (await api.timeOff(inst, new Date(off.from).toISOString(), new Date(off.to).toISOString(), off.reason)).bookingsInside; await data.reload(); }, "saved").then((ok) => { if (ok) { setOff({ from: "", to: "", reason: "" }); if (inside) action.say({ kind: "error", text: t("bookingsInside", { n: formatNumber(inside, locale) }) }); } }); }}>
          <div className="es-pair"><label>{t("starts")}<input type="datetime-local" required value={off.from} onChange={(e) => setOff({ ...off, from: e.target.value })} /></label><label>{t("ends")}<input type="datetime-local" required value={off.to} onChange={(e) => setOff({ ...off, to: e.target.value })} /></label><label>{t("reasonOrNote")}<input maxLength={200} value={off.reason} onChange={(e) => setOff({ ...off, reason: e.target.value })} /></label></div><Message value={action.message} /><Button type="submit" variant="outline" busy={action.busy}>{t("addTimeOff")}</Button></form></section></>; }}</Loaded>;
}
function ScheduleForm({ id, now, reload, c }: { id: string; now?: Schedule; reload: () => Promise<void>; c: Commerce }) {
  const { t, locale, api } = c, s = now ?? defaultSchedule;
  const [form, setForm] = useState({ timezone: s.timezone, durationMin: String(s.durationMin), bufferMin: String(s.bufferMin ?? 0), capacity: String(s.capacity ?? 1), noticeHours: String(s.noticeHours ?? 2), cancelHours: String(s.cancelHours ?? 24) });
  // One opening time a day covers most services; a day can have more windows through the same data.
  const [days, setDays] = useState([1, 2, 3, 4, 5, 6, 7].map((day) => { const w = s.weekly.find((x) => x.day === day); return { day, on: Boolean(w), from: (w?.from ?? "10:00").slice(0, 5), to: (w?.to ?? "17:00").slice(0, 5) }; }));
  const action = useRun(t);
  const number = (key: "durationMin" | "bufferMin" | "capacity" | "noticeHours" | "cancelHours", label: CommerceKey) => <label>{t(label)}<input inputMode="numeric" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>;
  function submit(event: FormEvent) {
    event.preventDefault();
    const n = Object.fromEntries((["durationMin", "bufferMin", "capacity", "noticeHours", "cancelHours"] as const).map((k) => [k, wholeNumber(form[k], 100000)])), weekly = days.filter((d) => d.on).map(({ day, from, to }) => ({ day, from, to }));
    if (Object.values(n).some((x) => x === undefined) || !weekly.length || weekly.some((w) => w.to <= w.from)) { action.say({ kind: "error", text: t("xCheck") }); return; }
    void action.run(async () => { await api.saveSchedule(id, { timezone: form.timezone, horizonDays: s.horizonDays ?? 60, weekly, ...n } as Schedule); await reload(); }, "saved");
  }
  return <form className="es-form" onSubmit={submit}><div className="ec-days">{days.map((d, i) => <div key={d.day} className="ec-line"><label className="es-check"><input type="checkbox" checked={d.on} onChange={(e) => setDays(days.map((x, k) => k === i ? { ...x, on: e.target.checked } : x))} />{weekday(d.day, locale)}</label>
    {d.on && (["from", "to"] as const).map((k) => <label key={k}><span className="ec-sr">{weekday(d.day, locale)}: {t(k === "from" ? "opens" : "closes")}</span><input type="time" required value={d[k]} onChange={(e) => setDays(days.map((x, n) => n === i ? { ...x, [k]: e.target.value } : x))} /></label>)}</div>)}</div>
    <div className="es-pair">{number("durationMin", "minutes")}{number("bufferMin", "gap")}{number("capacity", "capacity")}{number("noticeHours", "noticeHours")}{number("cancelHours", "cancelHours")}<label>{t("timezone")}<input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value.trim() })} /></label></div>
    <Message value={action.message} /><div className="es-actions"><Button type="submit" variant="primary" busy={action.busy}>{t("saveChanges")}</Button>{now && <Button variant="outline" busy={action.busy} onClick={() => void action.run(async () => { await api.saveSchedule(id, null); await reload(); }, "saved")}>{t("stopBookings")}</Button>}</div></form>;
}

// ---------------------------------------------------------------- coupons, reviews and cases

export function CouponTool({ operator, c }: { operator: boolean; c: Commerce }) {
  const { t, locale, api, inst } = c;
  const blank = { code: "", kind: "percent", value: "", min: "", uses: "", last: "", first: false };
  const [form, setForm] = useState(blank);
  const list = useLoad(async () => (await api.coupons(inst)).filter((x) => x.fundedByMarketplace === operator), [api, inst, operator]);
  const action = useRun(t);
  function submit(event: FormEvent) {
    event.preventDefault();
    const value = form.kind === "percent" ? percent(form.value === "100" ? "99.99" : form.value) : parseMoney(form.value, "INR"), min = form.min.trim() ? parseMoney(form.min, "INR") : 0, uses = form.uses.trim() ? wholeNumber(form.uses, 999999999) : null;
    if (!value || min === undefined || uses === undefined || uses === 0 || !/^[a-z0-9]{3,24}$/i.test(form.code.trim())) { action.say({ kind: "error", text: t("xCheck") }); return; }
    void action.run(async () => { await api.createCoupon(inst, { code: form.code, kind: form.kind, value: form.value === "100" && form.kind === "percent" ? 10000 : value, ...(form.kind === "amount" ? { currency: "INR" } : {}), minMinor: min, firstOrderOnly: form.first, ...(uses ? { maxUses: uses } : {}), ...(form.last ? { endsAt: new Date(`${form.last}T23:59:59`).toISOString() } : {}) }); setForm(blank); await list.reload(); }, "saved");
  }
  return <><p>{t(operator ? "couponsMarket" : "couponsMine")}</p><Loaded value={list} c={c}>{(rows) => rows.length ? <ul className="es-rows">{rows.map((x) => <li key={x.couponId}><div><strong>{x.code}</strong> {x.kind === "percent" ? `${formatNumber(x.value / 100, locale)}%` : formatMoney(x.value, x.currency ?? "INR", locale)}<small>{t("usedTimes", { n: formatNumber(x.uses, locale), m: formatMoney(x.givenMinor, "INR", locale) })}{x.endsAt && ` · ${t("lastDay")}: ${formatDate(x.endsAt, locale)}`}</small></div>
      {x.status === "active" ? <Button variant="outline" busy={action.busy} aria-label={`${t("endNow")}: ${x.code}`} onClick={() => void action.run(async () => { await api.endCoupon(x.couponId); await list.reload(); }, "saved")}>{t("endNow")}</Button> : <span className="es-tag">{t("ended")}</span>}</li>)}</ul> : null}</Loaded>
    <form className="es-form es-panel" onSubmit={submit}><h3>{t("newCoupon")}</h3><div className="es-pair"><label>{t("code")}<input required maxLength={24} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></label><label>{t("off")}<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="percent">{t("percent")}</option><option value="amount">{t("fixed")}</option></select></label><label>{form.kind === "percent" ? "%" : "INR"}<input required inputMode="decimal" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></label></div>
      <div className="es-pair"><label>{t("minSpend")} (INR)<input inputMode="decimal" value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value })} /></label><label>{t("mostUses")}<input inputMode="numeric" value={form.uses} onChange={(e) => setForm({ ...form, uses: e.target.value })} /></label><label>{t("lastDay")}<input type="date" value={form.last} onChange={(e) => setForm({ ...form, last: e.target.value })} /></label></div>
      <label className="es-check"><input type="checkbox" checked={form.first} onChange={(e) => setForm({ ...form, first: e.target.checked })} />{t("firstOnly")}</label><Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("create")}</Button></form></>;
}

export function ReviewTool({ operator, c }: { operator: boolean; c: Commerce }) {
  const { t, api, inst } = c;
  const [text, setText] = useState<Record<string, string>>({});
  const rows = useLoad(async () => (await api.reviews(inst)).filter((r) => operator || r.mine), [api, inst, operator]);
  const action = useRun(t);
  const act = (id: string, what: "reply" | "report" | "hide" | "show") => { const words = (text[id] ?? "").trim(); if (!words) { action.say({ kind: "error", text: t("textFirst") }); return; } void action.run(async () => { await api.moderate(id, what, words); setText({ ...text, [id]: "" }); await rows.reload(); }, "saved"); };
  return <><Message value={action.message} /><Loaded value={rows} c={c}>{(list) => list.length ? <ul className="ec-reviews">{list.map((r) => <li key={r.orderId}><p><Stars rating={r.rating} c={c} /> <strong>{r.title}</strong>{operator && ` · ${r.seller}`} {r.reported && <span className="es-tag" data-state="rejected">{t("reported")}: {r.reported}</span>} {r.status === "hidden" && <span className="es-tag">{t("hidden")}</span>}</p>{r.body && <p className="ec-text">{r.body}</p>}{r.reply && <p className="ec-reply">{r.reply}</p>}
    {(operator || !r.reply || !r.reported) && <div className="es-form"><label>{t("replyOrReason")}<input maxLength={1000} value={text[r.orderId] ?? ""} onChange={(e) => setText({ ...text, [r.orderId]: e.target.value })} /></label><div className="es-actions">{operator ? <Button variant="outline" busy={action.busy} onClick={() => act(r.orderId, r.status === "hidden" ? "show" : "hide")}>{t(r.status === "hidden" ? "show" : "hide")}</Button>
      : <>{!r.reply && <Button variant="outline" busy={action.busy} onClick={() => act(r.orderId, "reply")}>{t("reply")}</Button>}{!r.reported && <Button busy={action.busy} onClick={() => act(r.orderId, "report")}>{t("report")}</Button>}</>}</div></div>}</li>)}</ul> : <p className="er-notice">{t("noReviews")}</p>}</Loaded></>;
}
export function CasesTool({ onOrder, version, c }: { onOrder: (id: string) => void; version: number; c: Commerce }) {
  const { t, locale } = c;
  const rows = useLoad(() => c.api.disputes(c.inst), [c, version]);
  return <><h2>{t("disputes")}</h2><Loaded value={rows} c={c}>{(list) => list.length ? <ul className="es-rows">{list.map((d) => <li key={d.disputeId}><div><strong>{d.title}</strong><small>{d.reason} · {t("decideBy", { d: formatDate(d.dueAt, locale) })}</small></div>{d.late && <span className="es-tag" data-state="expired">{t("overdue")}</span>}<Button variant="primary" aria-label={`${t("open")}: ${d.title}`} onClick={() => onOrder(d.orderId)}>{t("open")}</Button></li>)}</ul> : <p className="er-notice">{t("noDisputes")}</p>}</Loaded></>;
}

// ---------------------------------------------------------------- money

const entryKind: Record<string, CommerceKey> = { commission: "kCommission", commission_returned: "kReturned", coupon_repaid: "kCoupon", coupon_repaid_returned: "kCouponBack", settlement: "kSettlement" };
export function MoneyTool({ operator, c }: { operator: boolean; c: Commerce }) {
  const { t, locale } = c;
  const data = useLoad(() => c.api.accounts(c.inst), [c]);
  return <Loaded value={data} c={c}>{(a: Accounts) => { const sellers = operator ? a.sellers : a.sellers.filter((s) => s.mine), entries = a.entries.filter((e) => operator || e.account === "seller"); return <>
    {operator && a.saas?.map((s) => <p key={s.currency}>{t("owedToSaas")}: <strong>{formatMoney(s.owedMinor, s.currency, locale)}</strong> · {t("settled")}: {formatMoney(s.settledMinor, s.currency, locale)}</p>)}
    <h3>{t(operator ? "owedToYou" : "owedToMarket")}</h3>{sellers.length ? <ul className="es-rows">{sellers.map((s) => <li key={`${s.membershipId}${s.currency}`}><div><strong>{operator && `${s.seller}: `}{formatMoney(Math.abs(s.owedMinor), s.currency, locale)}{s.owedMinor < 0 && ` ${t("inFavour")}`}</strong><small>{t("commission")} {formatMoney(s.commissionMinor, s.currency, locale)} · {t("couponsRepaid")} {formatMoney(s.couponsMinor, s.currency, locale)} · {t("settled")} {formatMoney(s.settledMinor, s.currency, locale)}</small></div>{operator && <SettleForm membershipId={s.membershipId} name={s.seller} owed={s.owedMinor} currency={s.currency} reload={data.reload} c={c} />}</li>)}</ul> : <p className="er-notice">{t("noEntries")}</p>}
    {entries.length > 0 && <details><summary>{t("entries")}</summary><Button variant="outline" onClick={() => download("entries.csv", toCsv([["date", "account", "seller", "kind", "order", "amount", "currency", "reference"], ...entries.map((e) => [e.at, e.account, e.seller, e.kind, e.title, Number(moneyInput(e.amountMinor, e.currency)), e.currency, e.reference])]))}>{t("exportCsv")}</Button>
      <ul className="es-rows">{entries.map((e, i) => <li key={i}><div><strong>{t(entryKind[e.kind])}</strong><small>{[e.title, operator && e.seller, e.reference, formatMoment(e.at, locale)].filter(Boolean).join(" · ")}</small></div><span>{formatMoney(e.amountMinor, e.currency, locale)}</span></li>)}</ul></details>}
    {!operator && <BusinessForm key={JSON.stringify(a.business)} now={a.business} reload={data.reload} c={c} />}</>; }}</Loaded>;
}
export function SettleForm({ membershipId, name, owed, currency, reload, c }: { membershipId: string | null; name: string; owed: number; currency: string; reload: () => Promise<void>; c: Commerce }) {
  const { t, api, inst } = c;
  const [form, setForm] = useState({ amount: owed > 0 ? moneyInput(owed, currency) : "", reference: "" });
  const action = useRun(t);
  const keyFor = useRequestKey();
  const amount = parseMoney(form.amount, currency);
  return <details><summary>{t("recordSettlement")}<span className="ec-sr">: {name}</span></summary><form className="es-form" onSubmit={(e) => { e.preventDefault(); if (amount) void action.run(async () => { await api.settle(inst, membershipId, amount, currency, form.reference, keyFor([membershipId, form, owed])); await reload(); }, "saved"); }}><p className="es-help">{t("recordHelp")}</p><div className="es-pair"><label>{t("amount")} ({currency})<input required inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label><label>{t("reference")}<input required maxLength={120} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label></div><Message value={action.message} /><Button type="submit" variant="outline" busy={action.busy} disabled={!amount}>{t("record")}</Button></form></details>;
}
function BusinessForm({ now, reload, c }: { now: Business | null; reload: () => Promise<void>; c: Commerce }) {
  const { t, api, inst } = c;
  const [form, setForm] = useState<Business>(now ?? { legalName: "", address: "", taxId: "", prefix: "INV", yearStarts: 4 });
  const action = useRun(t);
  return <form className="es-form es-panel" onSubmit={(e) => { e.preventDefault(); void action.run(async () => { await api.saveBusiness(inst, form); await reload(); }, "saved"); }}><h3>{t("businessDetails")}</h3><p className="es-help">{t("taxAdvice")}</p><label>{t("legalName")}<input required maxLength={160} value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} /></label><label>{t("line1")}<textarea required rows={2} maxLength={500} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
    <div className="es-pair"><label>{t("taxId")}<input maxLength={40} value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} /></label><label>{t("prefix")}<input required maxLength={8} value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value.toUpperCase() })} /></label></div><Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("saveChanges")}</Button></form>;
}

// ---------------------------------------------------------------- figures

const range = (days: number) => { const to = new Date(Date.now() + 6e4); return { from: new Date(to.getTime() - days * 864e5).toISOString(), to: to.toISOString() }; };
function Period({ days, onChange, c }: { days: number; onChange: (days: number) => void; c: Commerce }) {
  return <div className="es-form ec-period"><label>{c.t("period")}<select value={days} onChange={(e) => onChange(Number(e.target.value))}>{[7, 30, 90, 365].map((n) => <option key={n} value={n}>{c.t("last", { n: formatNumber(n, c.locale) })}</option>)}</select></label></div>;
}
export function ReportTool({ own, categories, c }: { own: boolean; categories: Category[]; c: Commerce }) {
  const { t, locale } = c;
  const [days, setDays] = useState(30);
  const report = useLoad(() => { const r = range(days); return c.api.report(c.inst, r.from, r.to, own); }, [c, days, own]);
  const rate = (x: number | null) => x === null ? <small>{t("notMeasured")}</small> : new Intl.NumberFormat(locale === "en" ? "en-IN" : `${locale}-IN`, { style: "percent", maximumFractionDigits: 1 }).format(x);
  return <><Period days={days} onChange={setDays} c={c} /><Loaded value={report} c={c}>{(r: Report) => { const most = Math.max(1, ...r.days.map((d) => d.orders)); return <>
    <dl className="es-figures ec-figures"><div><dt>{t("fOrders")}</dt><dd>{formatNumber(r.orders, locale)}</dd></div>{r.money.map((m) => <div key={m.currency}><dt>{t("fValue")}</dt><dd>{formatMoney(m.orderedMinor, m.currency, locale)}</dd><dd className="es-help">{t("fAverage")} {formatMoney(m.averageMinor, m.currency, locale)}{m.refundedMinor > 0 && ` · ${t("agreedRefund")} ${formatMoney(m.refundedMinor, m.currency, locale)}`}</dd></div>)}
      <div><dt>{t("fBuyers")}</dt><dd>{formatNumber(r.buyers, locale)}</dd></div><div><dt>{t("fRepeat")}</dt><dd>{rate(r.repeatBuyerRate)}</dd></div><div><dt>{t("fCancelled")}</dt><dd>{rate(r.cancelledRate)}</dd></div><div><dt>{t("fReturned")}</dt><dd>{rate(r.returnRate)}</dd></div><div><dt>{t("fRating")}</dt><dd>{r.averageRating === null ? <small>{t("notMeasured")}</small> : formatNumber(r.averageRating, locale)}</dd></div></dl>
    {r.requests && r.requests.posted > 0 && <p>{t("requests", { a: formatNumber(r.requests.posted, locale), b: formatNumber(r.requests.withQuotation, locale), c: formatNumber(r.requests.awarded, locale) })}</p>}
    {r.days.length > 1 && <figure className="ec-chart"><figcaption>{t("perDay")}</figcaption><ol>{r.days.map((d) => <li key={d.day} style={{ ["--h" as string]: `${(d.orders / most) * 100}%` }} title={`${formatDate(d.day, locale)}: ${formatNumber(d.orders, locale)}`}><span className="ec-sr">{formatDate(d.day, locale)}: {formatNumber(d.orders, locale)}</span></li>)}</ol></figure>}
    {r.top.length > 0 && <><h3>{t("best")}</h3><ul className="es-rows">{r.top.map((x) => <li key={`${x.title}${x.currency}`}><div><strong>{x.title}</strong><small>{t("fOrders")}: {formatNumber(x.orders, locale)}</small></div><span>{formatMoney(x.valueMinor, x.currency, locale)}</span></li>)}</ul></>}
    {r.categories.length > 0 && <><h3>{c.ts("category")}</h3><ul className="es-rows">{r.categories.map((x) => <li key={x.category.join("/") + x.currency}><div><strong>{categoryName(categories, x.category, locale, "")}</strong><small>{t("fOrders")}: {formatNumber(x.orders, locale)}</small></div><span>{formatMoney(x.valueMinor, x.currency, locale)}</span></li>)}</ul></>}
    {r.orders > 0 && <Button variant="outline" onClick={() => download("report.csv", toCsv([["title", "orders", "value", "currency"], ...r.top.map((x) => [x.title, x.orders, Number(moneyInput(x.valueMinor, x.currency)), x.currency])]))}>{t("exportCsv")}</Button>}</>; }}</Loaded></>;
}

/** The SaaS owner compares marketplaces by totals. */
export function Performance({ saas, businessId, canSettle, locale }: { saas: Saas; businessId: string; canSettle: boolean; locale: Locale }) {
  const c = useCommerce(saas, businessId, locale), { t } = c;
  const [days, setDays] = useState(30);
  const rows = useLoad(() => { const r = range(days); return c.api.totals(businessId, r.from, r.to); }, [c, days, businessId]);
  return <><GrowthTable businessId={businessId} c={c} /><p className="es-help">{t("totalsOnly")}</p><Period days={days} onChange={setDays} c={c} /><Loaded value={rows} c={c}>{(list) => <ul className="es-rows">{list.map((m) => <li key={m.installationId}><div><strong>{m.name}</strong><small>{t("fOrders")}: {formatNumber(m.orders, locale)}{m.money.map((x) => ` · ${t("fValue")}: ${formatMoney(x.orderedMinor, x.currency, locale)}`)}{m.averageRating !== null && ` · ${t("fRating")}: ${formatNumber(m.averageRating, locale)}`}{m.openDisputes > 0 && ` · ${t("openCases")}: ${formatNumber(m.openDisputes, locale)}`}</small>
    {m.commission.map((x) => <small key={x.currency}>{t("owesYou")}: {formatMoney(x.owedMinor, x.currency, locale)} · {t("settled")}: {formatMoney(x.settledMinor, x.currency, locale)}</small>)}</div>{canSettle && m.commission.filter((x) => x.owedMinor !== 0).map((x) => <SettleForm key={x.currency} membershipId={null} name={m.name} owed={x.owedMinor} currency={x.currency} reload={rows.reload} c={{ ...c, inst: m.installationId }} />)}</li>)}</ul>}</Loaded></>;
}
