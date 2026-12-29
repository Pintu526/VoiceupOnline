// What a buyer sees between finding something and having ordered it: the offer, its options and free times, the basket.
import { today } from "../today";
import { signInHref } from "../../platform/signIn";
import { ContactFields } from "../shipping/ContactFields";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { checkoutBlock } from "./orderGuidance";
import { ArrowLeft, BadgeCheck, Bookmark, Trash2 } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import type { Path } from "../client";
import { formatMoney, formatNumber } from "../model";
import { TerritoryPicker } from "../RightsEditor";
import { useRequestKey } from "../shared";
import type { Basket, BasketChoice, ListingDetail, Notice } from "./client";
import type { CommerceKey } from "./copy";
import { WaitForTime } from "../team/Team";
import { newsText } from "./news";
import { AnswerList } from "../forms/Forms";
import { PolicyGate } from "../policy/Policies";
import { Related } from "../catalogue/Find";
import { Gallery, Papers, useGallery } from "../media/Media";
import { About, PriceWhy, TaxNote, useAlso, useHold, useLivePrices } from "../places/Places";
import { Packages, useSeen } from "../growth/Growth";
import { useCameFrom } from "../leads/from";
import { goodsData, setMeta } from "../look/meta";
import { SuppliedNote } from "../supply/Supply";
import { AboutSeller } from "../trust/Trust";
import { PackShelf, useWays, WayPicker, type Chosen } from "../services/Services";
import { useCounted, useDeviceNews } from "../insight/Insight";
import { translateService } from "../services/copy";
import { useRpc } from "../catalogue/use";
import { Questions } from "../help/Help";
import { RentPanel, RepeatThis, SellingNotes, useSelling } from "../ways/Ways";
import { blankContact, formatClock, formatDay, formatMoment, Loaded, Message, Stars, useLoad, useRun, wholeNumber, zoneName, type Commerce } from "./parts";

/** The price of one piece at a quantity, exactly as the database works it out. */
export const unitPrice = (base: number, tiers: readonly { quantity: number; offBps: number }[], quantity: number) => Math.round(base * (10000 - (tiers.filter((x) => x.quantity <= quantity).sort((a, b) => b.quantity - a.quantity)[0]?.offBps ?? 0)) / 10000);

export function ProductView({ id, signedIn, place, onPlace, onBack, onBasket, onOpen, onSeller, c }: { id: string; onSeller?: (id: string) => void; signedIn: boolean; place: Path; onPlace: (path: Path) => void; onBack: () => void; onBasket: () => void; onOpen: (id: string) => void; c: Commerce }) {
  const { t, ts, locale, api } = c;
  const detail = useLoad(() => api.listing(id), [api, id]), gallery = useGallery(id, c), words = gallery.data?.words[locale as "en"]; useSeen(id, signedIn, c); useCounted(c, id);
  const l = detail.data, name = words?.title ?? l?.title, about = words?.description ?? l?.description; useEffect(() => { if (!l || !name) return; const address = `${location.origin}${location.pathname}?item=${id}`; return setMeta({ title: name, description: about, address, data: goodsData({ ...l, title: name, description: about ?? "", reviews: l.reviews.length, seller: l.seller.name, address }) }); }, [l, name, about, id]);
  return <article className="ec-product"><Button onClick={onBack}><ArrowLeft size={17} aria-hidden="true" />{t("backToShop")}</Button>
    <Loaded value={detail} c={c}>{(l) => <><header><h2>{words?.title ?? l.title}</h2><Stars rating={l.rating} count={l.reviews.length} c={c} /></header>
      <div className="ec-two"><div><Gallery data={gallery.data} title={words?.title ?? l.title} c={c} />{(words?.description ?? l.description) && <p className="ec-text">{words?.description ?? l.description}</p>}
        {l.attributes.length > 0 && <><h3>{t("specs")}</h3><dl className="ec-specs">{l.attributes.map((a) => <div key={a.name}><dt>{a.name}</dt><dd>{a.value}</dd></div>)}</dl></>}<AnswerList saas={c.saas} id={id} locale={locale} />
        <Papers data={gallery.data} c={c} /><h3>{t("seller")}</h3><p><strong>{l.seller.name}</strong>{l.seller.verified && <span className="es-verified"><BadgeCheck size={15} aria-hidden="true" />{ts("verified")}</span>} <Stars rating={l.seller.rating} count={l.seller.reviews} c={c} /></p>
        <SuppliedNote listingId={l.listingId} seller={l.seller.name} c={c} />{l.seller.about && <p className="ec-text">{l.seller.about}</p>}<p className="es-help">{t("completedOrders", { n: formatNumber(l.seller.completed, locale) })}{l.kind === "product" && ` · ${l.returnDays ? t("returns", { n: formatNumber(l.returnDays, locale) }) : t("noReturns")}`}</p><AboutSeller listingId={l.listingId} signedIn={signedIn} onSeller={onSeller} c={c} /></div>
        <div className="es-panel ec-buy">{l.bookable && signedIn && <PolicyGate to="order" c={c} />}{l.bookable ? <BookingPanel l={l} signedIn={signedIn} place={place} onPlace={onPlace} c={c} /> : <GoodsPanel l={l} signedIn={signedIn} place={place} onPlace={onPlace} onBasket={onBasket} c={c} />}</div></div>
      {l.bookable && signedIn && <Shelf l={l} place={place} onPlace={onPlace} c={c} />}<Packages listingId={l.listingId} signedIn={signedIn} onBasket={onBasket} c={c} /><section><h3>{t("reviews")}</h3>{l.reviews.length ? <ul className="ec-reviews">{l.reviews.map((r, i) => <li key={i}><Stars rating={r.rating} c={c} />{r.body && <p className="ec-text">{r.body}</p>}{r.reply && <p className="ec-reply"><strong>{t("sellerReply")}:</strong> {r.reply}</p>}</li>)}</ul> : <p className="es-help">{t("noReviews")}</p>}</section>
      {l.together.length > 0 && <section><h3>{t("together")}</h3><ul className="es-rows">{l.together.map((x) => <li key={x.listingId}><div><strong>{x.title}</strong><small>{formatMoney(x.priceMinor, x.currency, locale)}</small></div><Button variant="outline" aria-label={`${t("view")}: ${x.title}`} onClick={() => onOpen(x.listingId)}>{t("view")}</Button></li>)}</ul></section>}
      <Questions listingId={l.listingId} c={c} /><Related id={id} onOpen={onOpen} c={c} />
    </>}</Loaded></article>;
}

function GoodsPanel({ l, signedIn, place, onPlace, onBasket, c }: { l: ListingDetail; signedIn: boolean; place: Path; onPlace: (path: Path) => void; onBasket: () => void; c: Commerce }) {
  const selling = useSelling(l.listingId, c); if (!selling.data) return selling.error ? <BuyPanel l={l} place={place} signedIn={signedIn} onBasket={onBasket} c={c} /> : null;
  if (selling.data.rental) return <><SellingNotes selling={selling.data} currency={l.currency} c={c} />{signedIn && <PolicyGate to="order" c={c} />}<RentPanel listing={l} selling={selling.data} signedIn={signedIn} place={place} onPlace={onPlace} c={c} /></>;
  return <><BuyPanel l={l} place={place} signedIn={signedIn} onBasket={onBasket} c={c} /><SellingNotes selling={selling.data} currency={l.currency} c={c} />{signedIn && !selling.data.digital && !l.variants.length && <RepeatThis listing={l} variantId={null} place={place} onPlace={onPlace} c={c} />}</>;
}
function BuyPanel({ l, place, signedIn, onBasket, c }: { l: ListingDetail; place: Path; signedIn: boolean; onBasket: () => void; c: Commerce }) {
  const { t, ts, locale, api } = c;
  const [variantId, setVariant] = useState(l.variants.length === 1 ? l.variants[0].variantId : "");
  const [quantity, setQuantity] = useState(String(l.minQuantity));
  const [saved, setSaved] = useState(false);
  const action = useRun(t);
  useEffect(() => { if (signedIn) void api.saved(c.inst).then((rows) => setSaved(rows.some((r) => r.listingId === l.listingId))).catch(() => undefined); }, [api, c.inst, l.listingId, signedIn]);
  const variant = l.variants.find((v) => v.variantId === variantId), count = wholeNumber(quantity, 100000) ?? 0;
  const base = variant?.priceMinor ?? l.priceMinor, live = useLivePrices([l.listingId], place, c, variantId || null, count).get(l.listingId), also = useAlso(c), unit = live?.unitMinor ?? unitPrice(base, l.tiers, count), left = variant ? variant.stock : l.variants.length ? null : l.stock;
  const money = (n: number) => formatMoney(n, l.currency, locale);
  return <form className="es-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void action.run(async () => { await api.setBasket(l.listingId, variantId || null, count); }, "added"); }}>
    <p className="es-price">{l.variants.length > 1 && !variant && <small>{t("from")} </small>}{money(unit)}{unit < Math.max(base, live?.wasMinor ?? 0) && <s>{money(Math.max(base, live?.wasMinor ?? 0))}</s>}</p><About minor={unit} currency={l.currency} also={also} c={c} /><PriceWhy price={live} c={c} /><TaxNote price={live} c={c} />
    {l.taxBps > 0 && !live?.taxName && <p className="es-help">{t("taxIncluded", { p: formatNumber(l.taxBps / 100, locale) })}</p>}
    {l.variants.length > 0 && <fieldset className="ec-options"><legend>{t("option")}</legend>{l.variants.map((v) => <label key={v.variantId}><input type="radio" name="option" value={v.variantId} checked={v.variantId === variantId} disabled={!v.stock} onChange={() => setVariant(v.variantId)} /><span>{v.label}<small>{v.stock ? money(v.priceMinor) : ts("outOfStock")}</small></span></label>)}</fieldset>}
    <label>{ts("quantity")}<input inputMode="numeric" required value={quantity} onChange={(e) => setQuantity(e.target.value)} /></label>
    <ul className="ec-notes">{l.minQuantity > 1 && <li>{t("minimum", { n: formatNumber(l.minQuantity, locale) })}</li>}{l.tiers.map((x) => <li key={x.quantity}>{t("tier", { n: formatNumber(x.quantity, locale), p: formatNumber(x.offBps / 100, locale) })}</li>)}{left !== null && left > 0 && <li>{t("inStock", { n: formatNumber(left, locale) })}</li>}</ul>
    {signedIn ? <><Button type="submit" variant="primary" busy={action.busy} disabled={left === 0 || (l.variants.length > 0 && !variant) || count < l.minQuantity || (left !== null && count > left)}>{left === 0 ? ts("outOfStock") : t("addToBasket")}</Button><Message value={action.message} />
      {action.message?.kind === "ok" && <Button variant="outline" onClick={onBasket}>{t("basket")}</Button>}
      <Button aria-pressed={saved} onClick={() => void action.run(async () => { await api.saveItem(l.listingId, !saved); setSaved(!saved); })}><Bookmark size={17} aria-hidden="true" fill={saved ? "currentColor" : "none"} />{t(saved ? "unsave" : "save")}</Button></>
      : <p>{ts("signInToOrder")} <a href={signInHref()}>{ts("signIn")}</a></p>}</form>;
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export function TimePicker({ listingId, party, chosen, onChange, single = false, c }: { listingId: string; party: number; chosen: string[]; onChange: (starts: string[]) => void; single?: boolean; c: Commerce }) {
  const { t, locale, api } = c;
  const now = today();
  const [from, setFrom] = useState(now);
  const free = useLoad(() => api.slots(listingId, from, 7), [api, listingId, from]);
  return <Loaded value={free} c={c}>{(f) => { const days = new Map<string, typeof f.slots>(); for (const s of f.slots) { const day = formatDay(s.startsAt, locale, f.timezone); days.set(day, [...(days.get(day) ?? []), s]); }
    return <div className="ec-times" role="group" aria-label={t("chooseTimes")}><div className="es-actions"><Button variant="outline" disabled={from <= now} onClick={() => setFrom(addDays(from, -7))}>{t("earlier")}</Button><Button variant="outline" onClick={() => setFrom(addDays(from, 7))}>{t("later")}</Button></div>
      <p className="es-help">{t("timesIn", { z: zoneName(f.timezone, locale) })}</p>
      {!days.size ? <p>{t("noTimes")}</p> : [...days].map(([day, slots]) => <div key={day}><h4>{day}</h4><div className="es-actions">{slots.map((s) => { const on = chosen.includes(s.startsAt); return <button key={s.startsAt} type="button" className="ec-time" aria-pressed={on} disabled={s.places < party}
        onClick={() => onChange(single ? [s.startsAt] : on ? chosen.filter((x) => x !== s.startsAt) : [...chosen, s.startsAt])}>{formatClock(s.startsAt, locale, f.timezone)}{f.capacity > 1 && <small>{t("places", { n: formatNumber(s.places, locale) })}</small>}</button>; })}</div></div>)}</div>; }}</Loaded>;
}

function Shelf({ l, place, onPlace, c }: { l: ListingDetail; place: Path; onPlace: (path: Path) => void; c: Commerce }) { const ways = useWays(l.listingId, c); return ways.data ? <PackShelf ways={ways.data} currency={l.currency} place={place} onPlace={onPlace} c={c} /> : null; }
function BookingPanel({ l, signedIn, place, onPlace, c }: { l: ListingDetail; signedIn: boolean; place: Path; onPlace: (path: Path) => void; c: Commerce }) {
  const { t, ts, locale, api, saas } = c;
  const [chosen, setChosen] = useState<string[]>([]);
  const [party, setParty] = useState("1");
  const [contact, setContact] = useState(blankContact);
  const [round, setRound] = useState(0);
  const [done, setDone] = useState(false);
  const info = useLoad(() => api.slots(l.listingId, today(), 1), [api, l.listingId]);
  const action = useRun(t);
  const keyFor = useRequestKey(), rpc = useRpc(c), ways = useWays(l.listingId, c), [how, setHow] = useState<Chosen>({}), W = translateService(locale);
  const people = wholeNumber(party, 1000) || 0, extra = (ways.data?.ways.find((x) => x.way === how.way)?.extraMinor ?? 0) * chosen.length, home = how.way === "home";
  if (done) return <Message value={{ kind: "ok", text: t("booked") }} />;
  return <form className="es-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void action.run(async () => { const key = keyFor([l.listingId, l.priceMinor, chosen, people, place, contact, how]); if (how.way || how.ownedId) await rpc("market_book_way", { p_listing_id: l.listingId, p_starts: chosen, p_party_size: people, p_territory: place, p_contact: contact, p_seen_price_minor: l.priceMinor, p_way: how.way ?? null, p_owned_id: how.ownedId ?? null, p_idempotency_key: key }); else await api.book(l, chosen, people, place, contact, key); setDone(true); }, undefined, (code) => { if (code === "slot_taken") { setChosen([]); setRound((n) => n + 1); } }); }}>
    <p className="es-price">{formatMoney(l.priceMinor, l.currency, locale)}</p>{info.data && <p className="es-help">{t("cancelRule", { n: formatNumber(info.data.cancelHours, locale) })}</p>}
    {(info.data?.capacity ?? 1) > 1 && <label>{t("people")}<input inputMode="numeric" value={party} onChange={(e) => { setParty(e.target.value); setChosen([]); }} /></label>}
    <TimePicker key={round} listingId={l.listingId} party={people || 1} chosen={chosen} onChange={setChosen} c={c} />
    {!signedIn ? <p>{ts("signInToOrder")} <a href={signInHref()}>{ts("signIn")}</a></p> : chosen.length > 0 && <><TerritoryPicker value={place} onChange={onPlace} book={saas.book} locale={locale} t={ts} label={t("whereNeeded")} />{ways.data && <WayPicker ways={ways.data} chosen={how} onChange={setHow} currency={l.currency} c={c} />}<ContactFields value={contact} onChange={setContact} address={home} c={c} />
      <p className="es-help">{t("payDirect")}</p><Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy} disabled={!people || !place.length || Boolean(ways.data?.ways.length && !how.way)}>{how.ownedId && !extra ? W("bookFree", { n: formatNumber(chosen.length, locale) }) : t("bookFor", { n: formatNumber(chosen.length, locale), m: formatMoney((how.ownedId ? 0 : l.priceMinor * people * chosen.length) + extra, l.currency, locale) })}</Button></>}
    {!chosen.length && <Message value={action.message} />}{signedIn && <WaitForTime listingId={l.listingId} c={c} />}</form>;
}

const problems: Record<string, CommerceKey> = { unavailable: "pUnavailable", not_delivered_here: "pPlace", min_quantity: "pMinimum", insufficient_stock: "pStock" };
const couponProblems: Record<string, CommerceKey> = { coupon_not_found: "xCouponNone", coupon_not_applicable: "xCouponItems", coupon_minimum: "xCouponMin", coupon_used_up: "xCouponUsed", coupon_first_order: "xCouponFirst" };
export function BasketView({ place, onPlace, onBack, base, onChanged, c }: { place: Path; onPlace: (path: Path) => void; onBack: () => void; base: string; onChanged: () => void; c: Commerce }) {
  const { t, ts, locale, api, inst, saas } = c;
  const [coupon, setCoupon] = useState("");
  const [applied, setApplied] = useState("");
  const [methods, setMethods] = useState<Record<string, string>>({});
  const [contact, setContact] = useState(blankContact);
  const [done, setDone] = useState(false), hold = useHold(c), cameWith = useCameFrom(c);
  const choice: BasketChoice = useMemo(() => ({ ...(place.length ? { territory: place } : {}), ...(applied ? { coupon: applied } : {}), ...(Object.keys(methods).length ? { methods } : {}) }), [place, applied, methods]);
  const basket = useLoad(() => api.basket(inst, choice), [api, inst, choice]);
  const action = useRun(t);
  const keyFor = useRequestKey();
  const change = (listingId: string, variantId: string | null, quantity: number) => void action.run(async () => { await api.setBasket(listingId, variantId, quantity); await basket.reload(); onChanged(); });
  if (done) return <section className="es-panel"><h2>{t("thanks")}</h2><p>{t("thanksText")}</p><p>{t("payDirect")}</p><div className="es-actions"><a className="vu-button" data-variant="primary" href={`${base}/account`}>{t("myOrders")}</a><Button variant="outline" onClick={onBack}>{t("backToShop")}</Button></div></section>;
  return <section className="ec-basket"><Button onClick={onBack}><ArrowLeft size={17} aria-hidden="true" />{t("backToShop")}</Button><h2>{t("basket")}</h2>
    <Loaded value={basket} c={c}>{(b: Basket) => { const block = checkoutBlock(b, place.length > 0); const money = (n: number) => formatMoney(n, b.currency ?? "INR", locale);
      if (!b.lines.length) return <p className="er-notice">{t("emptyBasket")}</p>;
      const needsAddress = b.shares.some((s) => s.method === "delivery" || s.method === "arrange");
      return <form className="ec-two" onSubmit={(e: FormEvent) => { e.preventDefault(); void action.run(async () => { cameWith((await api.checkout(inst, { ...choice, contact }, b.totalMinor, keyFor([choice, contact, b.totalMinor, b.lines.map((l) => [l.listingId, l.variantId, l.quantity])]))).orders); setDone(true); onChanged(); }, undefined, () => void basket.reload()); }}>
        <div><ul className="es-rows">{b.lines.map((l) => <li key={`${l.listingId}-${l.variantId}`}><div><strong>{l.title}{l.option && ` · ${l.option}`}</strong><small>{l.seller} · {money(l.unitMinor)}</small>{l.problem && <span role="alert" className="ec-problem">{t(problems[l.problem], { n: formatNumber(l.problem === "min_quantity" ? l.minQuantity : l.stock ?? 0, locale) })}</span>}</div>
          <label className="ec-quantity"><span className="ec-sr">{ts("quantity")}: {l.title}</span><input inputMode="numeric" defaultValue={l.quantity} key={l.quantity} onBlur={(e) => { const n = wholeNumber(e.target.value, 100000); if (n && n !== l.quantity) change(l.listingId, l.variantId, n); else e.target.value = String(l.quantity); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} /></label>
          <strong>{money(l.grossMinor)}</strong><Button aria-label={`${t("remove")}: ${l.title}`} busy={action.busy} onClick={() => change(l.listingId, l.variantId, 0)}><Trash2 size={17} aria-hidden="true" /></Button></li>)}</ul>
          <div className="es-form"><TerritoryPicker value={place} onChange={onPlace} book={saas.book} locale={locale} t={ts} label={t("whereTo")} />
            {place.length > 0 && b.shares.map((s) => <fieldset key={s.membershipId} className="ec-options"><legend>{t("delivery")}: {s.seller}</legend>{s.problem ? <p role="alert" className="ec-problem">{t("pDelivery")}</p> : !s.choices.length ? <p className="es-help">{t("arrange")}</p>
              : s.choices.map((x) => <label key={x.method}><input type="radio" name={`method-${s.membershipId}`} checked={s.method === x.method} onChange={() => setMethods({ ...methods, [s.membershipId]: x.method })} /><span>{t(x.method)}<small>{x.feeMinor ? money(x.feeMinor) : t("free")} · {t("days", { n: formatNumber(x.etaDays, locale) })}{x.note && ` · ${x.note}`}</small></span></label>)}</fieldset>)}
            {place.length > 0 && <div onFocus={hold.ask}><ContactFields value={contact} onChange={setContact} address={needsAddress} onPlace={onPlace} c={c} />{hold.note}</div>}</div></div>
        <aside className="es-panel ec-buy"><div className="es-form"><div className="ec-inline"><label>{t("coupon")}<input value={coupon} maxLength={24} autoCapitalize="characters" onChange={(e) => setCoupon(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setApplied(coupon.trim()); } }} /></label><Button variant="outline" onClick={() => setApplied(coupon.trim())}>{t("apply")}</Button></div>
          {b.couponProblem && <p role="alert" className="ec-problem">{t(couponProblems[b.couponProblem] ?? "xGeneric")}</p>}
          <dl className="ec-sum"><div><dt>{t("goods")}</dt><dd>{money(b.goodsMinor)}</dd></div>{b.discountMinor > 0 && <div><dt>{t("discount")}</dt><dd>−{money(b.discountMinor)}</dd></div>}{b.deliveryMinor > 0 && <div><dt>{t("delivery")}</dt><dd>{money(b.deliveryMinor)}</dd></div>}<div><dt>{t("total")}</dt><dd>{money(b.totalMinor)}</dd></div></dl>
          <p className="es-help">{t("payDirect")}</p><Message value={action.message} />{block && <p role="status" className="ec-problem">{t(block)}</p>}<Button type="submit" variant="primary" busy={action.busy} disabled={!b.ready}>{t("placeFor", { m: money(b.totalMinor) })}</Button></div></aside></form>; }}</Loaded></section>;
}

export function SavedItems({ base, c }: { base: string; c: Commerce }) {
  const rows = useLoad(() => c.api.saved(c.inst), [c]);
  return <Loaded value={rows} c={c}>{(list) => list.length ? <section><h2>{c.t("savedItems")}</h2><ul className="es-rows">{list.map((x) => <li key={x.listingId}><div><strong>{x.title}</strong><small>{formatMoney(x.priceMinor, x.currency, c.locale)}{!x.available && ` · ${c.ts("outOfStock")}`}</small></div><a className="vu-button" data-variant="outline" aria-label={`${c.t("view")}: ${x.title}`} href={`${base}?item=${x.listingId}`}>{c.t("view")}</a></li>)}</ul></section> : null}</Loaded>;
}

/** News of the newer areas keeps its words with its own area. */
export function Notices({ onOrder, c }: { onOrder: (orderId: string) => void; c: Commerce }) {
  const { t, locale, api, inst } = c;
  const news = useLoad(() => api.notices(inst), [api, inst]), device = useDeviceNews(news.data?.unread, t("notices"), news.reload, locale);
  const opens = (n: Notice) => !/^(lead_|idea_|review_appeal|slot_|helper_|desk_|maker_|figure_|pack_held|now_call|paper_|seller_|enquiry_|request_|resale_|points_|invite_|gift_|partner_|promotion_|offer|media_|group_|staff_|quotation|counter|agreement|privacy_|connection_|product_|member_|repeat_|bill_|help_|question_|record_|stock_|team_(waiting|approved|refused)|workflow_note|workflow_question|workflow_failed)/.test(n.kind);
  return <Loaded value={news} c={c}>{(x) => <details className="es-panel ec-news" open={x.unread > 0}><summary>{t("notices")}{x.unread > 0 && <span className="es-tag" data-state="pending">{t("unread", { n: formatNumber(x.unread, locale) })}</span>}</summary>
    {x.notices.length ? <><ul className="es-rows">{x.notices.slice(0, 12).map((n) => <li key={n.id} data-read={n.read || undefined}><div><strong>{newsText(n.kind, locale)}</strong><small>{n.title} · {formatMoment(n.at, locale)}</small></div>{opens(n) && <Button variant="outline" aria-label={`${t("open")}: ${newsText(n.kind, locale)}, ${n.title}`} onClick={() => onOrder(n.subjectId)}>{t("open")}</Button>}</li>)}</ul>
      {x.unread > 0 && <Button onClick={() => void api.notices(inst, x.notices[0].id).then(news.reload)}>{t("markRead")}</Button>}</> : <p>{t("noNotices")}</p>}{device}</details>}</Loaded>;
}
