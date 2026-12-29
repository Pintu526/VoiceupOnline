// One order from the caller's side: what was agreed, what happens next, the conversation, money, returns, decisions, review.
import { CaseState, OrderTime, ReviewAppeal } from "../leads/Leads";
import { CaseFiles } from "../rules/Rules";
import { CalendarButton } from "../team/Team";
import { Receipt } from "../customers/Customers";
import { OrderExtras } from "../services/Services";
import { OrderWays } from "../ways/Ways";
import { Parcels } from "../shipping/Shipping";
import { PayPanel } from "../pay/Pay";
import { useState, type FormEvent } from "react";
import { manualRefundLimit, orderBalance } from "./orderGuidance";
import { Star } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import type { SaasKey } from "../copy";
import { formatDate, formatMoney, formatNumber, moneyInput, parseMoney } from "../model";
import { useRequestKey } from "../shared";
import type { OrderDetail, OrderStatus, ReturnRow } from "./client";
import type { CommerceKey } from "./copy";
import { formatMoment, formatVisit, Loaded, Message, useLoad, useRun, wholeNumber, type Commerce } from "./parts";
import { TimePicker } from "./Shop";

const states: Record<OrderStatus, SaasKey> = { placed: "stPlaced", accepted: "stAccepted", fulfilled: "stFulfilled", completed: "stCompleted", cancelled: "stateCancelled" };
const sides: Record<"buyer" | "seller" | "operator", CommerceKey> = { buyer: "sideBuyer", seller: "sideSeller", operator: "sideOperator" };
const reasons: [string, CommerceKey][] = [["damaged", "rDamaged"], ["wrong_item", "rWrong"], ["not_as_described", "rDifferent"], ["changed_mind", "rMind"], ["other", "rOther"]];
const methods: [string, CommerceKey][] = [["upi", "mUpi"], ["cash", "mCash"], ["bank_transfer", "mBank"], ["cheque", "mCheque"], ["online", "mOnline"], ["cash_on_delivery", "mCod"], ["other", "mOther"]];
const returnStates: Record<ReturnRow["status"], CommerceKey> = { requested: "sRequested", approved: "sApproved", rejected: "sRejected", closed: "sClosed", withdrawn: "sWithdrawn" };
const steps = (o: OrderDetail): [OrderStatus, SaasKey][] => [...(o.my === "seller" && o.status === "placed" ? [["accepted", "doAccept"]] as [OrderStatus, SaasKey][] : []), ...(o.my === "seller" && o.status === "accepted" ? [["fulfilled", "doFulfil"]] as [OrderStatus, SaasKey][] : []),
  ...(o.my === "buyer" && o.status === "fulfilled" ? [["completed", "doComplete"]] as [OrderStatus, SaasKey][] : []), ...(o.my !== "operator" && (o.status === "placed" || o.status === "accepted") ? [["cancelled", "doCancel"]] as [OrderStatus, SaasKey][] : [])];

export function OrderView({ orderId, onChanged, c }: { orderId: string; onChanged: () => void; c: Commerce }) {
  const order = useLoad(() => c.api.order(orderId), [c, orderId]);
  const reload = async () => { await order.reload(); onChanged(); };
  return <Loaded value={order} c={c}>{(o) => <Order o={o} reload={reload} c={c} />}</Loaded>;
}

function Order({ o, reload, c }: { o: OrderDetail; reload: () => Promise<void>; c: Commerce }) {
  const { t, ts, locale, api } = c;
  const action = useRun(t);
  const [body, setBody] = useState("");
  const [moving, setMoving] = useState(false);
  const [time, setTime] = useState<string[]>([]);
  const money = (n: number) => formatMoney(n, o.currency, locale);
  // A change made elsewhere is shown instead of being overwritten.
  const act = (work: () => Promise<unknown>, done: CommerceKey | undefined = "saved") => action.run(async () => { await work(); await reload(); }, done, (code) => { if (code.endsWith("_conflict")) void reload(); });
  const cancelled = o.status === "cancelled";
  const { due, refundOutstanding, reviewCancellation } = orderBalance(cancelled, o.amountMinor + o.deliveryMinor, o.refundAgreedMinor, o.receivedMinor);
  return <div className="ec-order es-form"><Message value={action.message} />
    <section><p><span className="es-tag" data-state={o.status}>{ts(states[o.status])}</span> {t("orderedOn", { d: formatDate(o.at, locale) })}</p>
      <dl className="ec-sum"><div><dt>{o.title}{o.option && ` · ${o.option}`} × {formatNumber(o.quantity, locale)}</dt><dd>{money(o.amountMinor + o.discountMinor)}</dd></div>{o.discountMinor > 0 && <div><dt>{t("discount")}</dt><dd>−{money(o.discountMinor)}</dd></div>}
        {o.deliveryMinor > 0 && <div><dt>{t("delivery")}</dt><dd>{money(o.deliveryMinor)}</dd></div>}<div><dt>{t("total")}</dt><dd>{money(o.amountMinor + o.deliveryMinor)}</dd></div></dl>
      <p className="es-help">{o.seller}{o.method !== "booking" && ` · ${t(o.method)}`}{o.etaDays !== null && ` · ${t("days", { n: formatNumber(o.etaDays, locale) })}`}{o.deliveryNote && ` · ${o.deliveryNote}`}</p>
      {o.booking && <p><strong>{formatVisit(o.booking.startsAt, locale, o.booking.timezone)}</strong>{o.booking.partySize > 1 && ` · ${t("people")}: ${formatNumber(o.booking.partySize, locale)}`}</p>}
      <div className="es-actions">{steps(o).map(([status, label]) => <Button key={status} variant={status === "cancelled" ? "outline" : "primary"} busy={action.busy} onClick={() => void act(() => api.step(o, status))}>{ts(label)}</Button>)}
        {o.booking && o.listingId && ["placed", "accepted"].includes(o.status) && o.my !== "operator" && <><Button variant="outline" onClick={() => setMoving(!moving)}>{t("move")}</Button><CalendarButton id={o.orderId} title={o.title} start={o.booking.startsAt} end={o.booking.endsAt} c={c} /></>}</div>
      {moving && o.listingId && o.booking && <><TimePicker listingId={o.listingId} party={o.booking.partySize} chosen={time} onChange={setTime} single c={c} /><Button variant="primary" disabled={!time.length} busy={action.busy} onClick={() => void act(() => api.reschedule(o.orderId, time[0], o.revision)).then((ok) => { if (ok) { setMoving(false); setTime([]); } })}>{t("move")}</Button></>}</section>
    {o.contact && <section><h3>{t("buyerDetails")}</h3><address>{[o.contact.name, o.contact.line1, o.contact.line2, [o.contact.city, o.contact.postcode].filter(Boolean).join(" "), o.contact.phone].filter(Boolean).map((x) => <span key={x}>{x}</span>)}</address>{o.contact.note && <p>{o.contact.note}</p>}</section>}
    <section><h3>{t("messages")}</h3>{o.messages.length ? <ol className="ec-chat">{o.messages.map((m, i) => <li key={i} data-mine={m.side === o.my || undefined}><small>{t(sides[m.side])} · {formatMoment(m.at, locale)}</small><p className="ec-text">{m.body}</p></li>)}</ol> : <p className="es-help">{t("noMessages")}</p>}
      <form className="ec-inline" onSubmit={(e: FormEvent) => { e.preventDefault(); void act(() => api.message(o.orderId, body), undefined).then((ok) => { if (ok) setBody(""); }); }}><label>{t("write")}<textarea rows={2} required maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></label><Button type="submit" variant="outline" busy={action.busy}>{t("send")}</Button></form></section>
    {(!cancelled || o.payments.length > 0 || o.receivedMinor > 0 || o.refundAgreedMinor > 0) && <section><h3>{t("money")}</h3>
      {reviewCancellation && <p role="status">{t("cancelReview")}</p>}<dl className="ec-sum"><div><dt>{t("received")}</dt><dd>{money(o.receivedMinor)}</dd></div>{o.refundAgreedMinor > 0 && <div><dt>{t("agreedRefund")}</dt><dd>{money(o.refundAgreedMinor)}</dd></div>}{refundOutstanding > 0 && <div><dt>{t("remainingRefund")}</dt><dd>{money(refundOutstanding)}</dd></div>}{due > 0 && <div><dt>{t("stillDue")}</dt><dd>{money(due)}</dd></div>}</dl>
      {o.payments.length > 0 && <ul className="es-rows">{o.payments.map((p, i) => <li key={i}><div><strong>{t(p.kind)} {money(p.amountMinor)}</strong><small>{t(methods.find(([k]) => k === p.method)?.[1] ?? "mOther")}{p.reference && ` · ${p.reference}`} · {formatMoment(p.at, locale)}</small></div>{p.kind === "received" && <Receipt seller={o.seller} title={`${o.title} × ${formatNumber(o.quantity, locale)}`} amount={money(p.amountMinor)} method={t(methods.find(([k]) => k === p.method)?.[1] ?? "mOther")} reference={p.reference} at={p.at} c={c} />}</li>)}</ul>}
      {o.my === "seller" && (!cancelled || manualRefundLimit(o.payments, o.receivedMinor) > 0) && <PaymentForm key={JSON.stringify([o.orderId, cancelled, o.payments.length])} o={o} due={due} act={act} busy={action.busy} c={c} />}
      {!cancelled && o.my === "seller" && !o.invoices.length && o.status !== "placed" && <Button variant="outline" busy={action.busy} onClick={() => void act(() => api.invoice(o.orderId))}>{t("makeInvoice")}</Button>}
      {o.invoices.map((i) => <Invoice key={i.invoiceId} i={i} c={c} />)}</section>}
    {o.method === "delivery" && o.status !== "cancelled" && <OrderTime key={`t${o.revision}`} orderId={o.orderId} c={c} />}
    <Parcels key={`p${o.revision}`} orderId={o.orderId} side={o.my} title={`${o.title}${o.option ? ` · ${o.option}` : ""}`} contact={o.contact} onChanged={reload} c={c} />
    {o.my !== "operator" && <OrderWays orderId={o.orderId} side={o.my} currency={o.currency} version={o.revision + o.payments.length} c={c} />}
    {o.my !== "operator" && <PayPanel cancelled={cancelled} orderId={o.orderId} side={o.my} version={o.revision + o.payments.length + o.refundAgreedMinor} onChanged={() => void reload()} c={c} />}
    <OrderExtras key={`x${o.returns.map((r) => r.status).join()}`} o={o} reload={reload} c={c} /><Returns o={o} act={act} busy={action.busy} c={c} /><Disputes o={o} act={act} busy={action.busy} c={c} />{(o.returns.length > 0 || o.disputes.length > 0) && <CaseFiles key={`f${o.returns.length}-${o.disputes.map((x) => x.status).join()}`} orderId={o.orderId} c={c} />}<ReviewPart o={o} act={act} busy={action.busy} c={c} /></div>;
}
type Part = { o: OrderDetail; act: (work: () => Promise<unknown>, done?: CommerceKey) => Promise<boolean>; busy: boolean; c: Commerce };

function PaymentForm({ o, due, act, busy, c }: Part & { due: number }) {
  const { t, api } = c;
  const cancelled = o.status === "cancelled";
  const [form, setForm] = useState({ kind: (cancelled ? "refunded" : "received") as "received" | "refunded", amount: due > 0 ? moneyInput(due, o.currency) : "", method: "upi", reference: "" });
  const keyFor = useRequestKey();
  const entered = parseMoney(form.amount, o.currency);
  const amount = cancelled && (form.kind !== "refunded" || (entered ?? 0) > manualRefundLimit(o.payments, o.receivedMinor)) ? undefined : entered;
  return <details><summary>{t("recordPayment")}</summary><form className="es-form" onSubmit={(e) => { e.preventDefault(); if (amount) void act(() => api.payment(o.orderId, form.kind, amount, form.method, form.reference, keyFor([o.orderId, form, o.payments.length]))); }}><p className="es-help">{t("recordHelp")}</p>{cancelled && <p className="es-help">{t("manualRefund", { m: formatMoney(manualRefundLimit(o.payments, o.receivedMinor), o.currency, c.locale) })}</p>}
    <div className="es-pair"><label>{t("money")}<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as typeof form.kind })}>{!cancelled && <option value="received">{t("received")}</option>}<option value="refunded">{t("refunded")}</option></select></label>
      <label>{t("amount")} ({o.currency})<input required inputMode="decimal" aria-invalid={form.amount !== "" && !amount} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
      <label>{t("how")}<select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>{methods.filter(([k]) => k !== "online").map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}</select></label><label>{t("reference")}<input maxLength={120} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></label></div>
    <Button type="submit" variant="outline" busy={busy} disabled={!amount}>{t("record")}</Button></form></details>;
}

function Invoice({ i, c }: { i: OrderDetail["invoices"][number]; c: Commerce }) {
  const { t, locale } = c, d = i.document, money = (n: number) => formatMoney(n, d.currency, locale), title = t(i.kind === "invoice" ? "invoice" : "creditNote");
  const [printing, setPrinting] = useState(false);
  const print = () => { setPrinting(true); requestAnimationFrame(() => { window.print(); setPrinting(false); }); };
  return <details className="ec-invoice" data-printing={printing || undefined}><summary>{title} {i.label}</summary><div className="ec-paper"><header><h3>{title}</h3><p>{i.label}<br />{formatDate(i.issuedAt, locale)}{d.invoiceLabel && <><br />{t("forInvoice", { n: d.invoiceLabel })}</>}</p></header>
    <div className="es-pair"><p><strong>{d.seller.name}</strong><br />{d.seller.address}{d.seller.taxId && <><br />{t("taxId")}: {d.seller.taxId}</>}</p><p><strong>{d.buyer.name ?? ""}</strong><br />{[d.buyer.line1, d.buyer.line2, d.buyer.city, d.buyer.postcode].filter(Boolean).join(", ")}</p></div>
    <dl className="ec-sum"><div><dt>{d.line.title}{d.line.option && ` · ${d.line.option}`} × {formatNumber(d.line.quantity, locale)}</dt><dd>{money(d.line.amountMinor)}</dd></div>{d.deliveryMinor > 0 && <div><dt>{t("delivery")}</dt><dd>{money(d.deliveryMinor)}</dd></div>}
      <div><dt>{t("beforeTax")}</dt><dd>{money(d.taxableMinor)}</dd></div><div><dt>{t("tax")} {formatNumber(d.taxBps / 100, locale)}%</dt><dd>{money(d.taxMinor)}</dd></div><div><dt>{t("total")}</dt><dd>{money(d.totalMinor)}</dd></div></dl><Button variant="outline" onClick={print}>{t("print")}</Button></div></details>;
}

function Returns({ o, act, busy, c }: Part) {
  const { t, locale, api } = c;
  const [form, setForm] = useState({ quantity: "1", reason: "damaged", note: "", wants: "refund" });
  const [answer, setAnswer] = useState({ note: "", refund: "", restock: false });
  const open = o.returns.some((r) => r.status === "requested" || r.status === "approved");
  const may = o.my === "buyer" && !open && o.returnUntil !== null && Date.parse(o.returnUntil) > Date.now() && ["fulfilled", "completed"].includes(o.status);
  if (!may && !o.returns.length) return null;
  const most = (r: ReturnRow) => Math.round(o.amountMinor * r.quantity / o.quantity);
  return <section>{o.returns.map((r) => <div key={r.returnId} className="ec-case"><p><strong>{t(r.wants)} × {formatNumber(r.quantity, locale)}</strong> · {t(reasons.find(([k]) => k === r.reason)?.[1] ?? "rOther")} <span className="es-tag">{t(returnStates[r.status])}</span></p>{r.note && <p>{r.note}</p>}{r.decisionNote && <p className="ec-reply">{r.decisionNote}</p>}{r.refundMinor > 0 && <p>{t("agreedRefund")}: {formatMoney(r.refundMinor, o.currency, locale)}</p>}
    {o.my === "seller" && (r.status === "requested" || r.status === "approved") && <><label>{t("reasonOrNote")}<input maxLength={500} value={answer.note} onChange={(e) => setAnswer({ ...answer, note: e.target.value })} /></label>
      {r.status === "requested" ? <div className="es-actions"><Button variant="primary" busy={busy} onClick={() => void act(() => api.updateReturn(r, "approve", answer.note, null, false))}>{t("approveReturn")}</Button><Button variant="outline" busy={busy} onClick={() => void act(() => api.updateReturn(r, "reject", answer.note, null, false))}>{t("refuse")}</Button></div>
        : <>{r.wants === "refund" && <label>{t("refundAmount")} ({o.currency})<input inputMode="decimal" placeholder={moneyInput(most(r), o.currency)} value={answer.refund} onChange={(e) => setAnswer({ ...answer, refund: e.target.value })} /></label>}<label className="es-check"><input type="checkbox" checked={answer.restock} onChange={(e) => setAnswer({ ...answer, restock: e.target.checked })} />{t("restock")}</label>
          <Button variant="primary" busy={busy} onClick={() => void act(() => api.updateReturn(r, "close", answer.note, r.wants === "refund" ? answer.refund.trim() ? parseMoney(answer.refund, o.currency) ?? 0 : most(r) : 0, answer.restock))}>{t("finishReturn")}</Button></>}</>}
    {o.my === "buyer" && (r.status === "requested" || r.status === "approved") && <Button variant="outline" busy={busy} onClick={() => void act(() => api.updateReturn(r, "withdraw", "", null, false))}>{t("withdraw")}</Button>}</div>)}
    {may && <details><summary>{t("askReturn")}</summary><form className="es-form" onSubmit={(e) => { e.preventDefault(); const n = wholeNumber(form.quantity, 1e6); if (n) void act(() => api.requestReturn(o.orderId, n, form.reason, form.note, form.wants)); }}><p className="es-help">{t("returnUntil", { d: formatDate(o.returnUntil!, locale) })}</p>
      <div className="es-pair"><label>{c.ts("quantity")}<input inputMode="numeric" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></label><label>{t("why")}<select value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })}>{reasons.map(([k, label]) => <option key={k} value={k}>{t(label)}</option>)}</select></label>
        <label>{t("want")}<select value={form.wants} onChange={(e) => setForm({ ...form, wants: e.target.value })}><option value="refund">{t("refund")}</option><option value="replacement">{t("replacement")}</option></select></label></div><label>{t("note")}<textarea rows={2} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label><Button type="submit" variant="outline" busy={busy}>{t("askReturn")}</Button></form></details>}</section>;
}

function Disputes({ o, act, busy, c }: Part) {
  const { t, locale, api } = c;
  const [text, setText] = useState("");
  const [refund, setRefund] = useState("0");
  const open = o.disputes.find((d) => d.status === "open"), may = o.my !== "operator" && !open && !["placed", "cancelled"].includes(o.status);
  if (!may && !o.disputes.length) return null;
  return <section>{o.disputes.map((d) => <div key={d.disputeId} className="ec-case"><p><strong>{t(sides[d.openedBy])}:</strong> {d.reason}</p>{d.status === "open" ? <p className="es-help">{t("decideBy", { d: formatDate(d.dueAt, locale) })}</p> : <p className="ec-reply"><strong>{t(d.status === "resolved" ? "decision" : "sWithdrawn")}</strong>{d.resolution && `: ${d.resolution}`}{d.refundMinor > 0 && ` · ${t("agreedRefund")}: ${formatMoney(d.refundMinor, o.currency, locale)}`}</p>}</div>)}
    {open && <CaseState key={o.messages.length} orderId={o.orderId} c={c} />}
    {open && o.my === "operator" && <form className="es-form" onSubmit={(e) => { e.preventDefault(); const amount = parseMoney(refund, o.currency); if (amount !== undefined) void act(() => api.closeDispute(open.disputeId, text, amount)); }}><label>{t("decision")}<textarea rows={2} required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label><label>{t("refundAmount")} ({o.currency})<input inputMode="decimal" required value={refund} onChange={(e) => setRefund(e.target.value)} /></label><Button type="submit" variant="primary" busy={busy}>{t("decide")}</Button></form>}
    {open && open.openedBy === o.my && <Button variant="outline" busy={busy} onClick={() => void act(() => api.closeDispute(open.disputeId, "", 0))}>{t("withdraw")}</Button>}
    {may && <details><summary>{t("dispute")}</summary><form className="es-form" onSubmit={(e) => { e.preventDefault(); void act(() => api.openDispute(o.orderId, text)).then((ok) => { if (ok) setText(""); }); }}><p className="es-help">{t("disputeHelp")}</p><label>{t("whatWrong")}<textarea rows={2} required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label><Button type="submit" variant="outline" busy={busy}>{t("send")}</Button></form></details>}</section>;
}

function ReviewPart({ o, act, busy, c }: Part) {
  const { t, locale, api } = c;
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  if (o.review) return <section><h3>{t("reviews")}</h3><p><span className="ec-stars"><Star size={15} fill="currentColor" aria-hidden="true" />{t("stars", { n: formatNumber(o.review.rating, locale) })}</span>{o.review.status === "hidden" && <span className="es-tag">{t("hidden")}</span>}</p>{o.review.body && <p className="ec-text">{o.review.body}</p>}{o.review.reply && <p className="ec-reply"><strong>{t("sellerReply")}:</strong> {o.review.reply}</p>}{o.my === "buyer" && o.review.status === "hidden" && <ReviewAppeal orderId={o.orderId} c={c} />}</section>;
  if (o.my !== "buyer" || o.status !== "completed") return null;
  return <section><form className="es-form" onSubmit={(e) => { e.preventDefault(); void act(() => api.review(o.orderId, rating, body)); }}><fieldset className="ec-rate"><legend>{t("rate")}</legend>{[1, 2, 3, 4, 5].map((n) => <label key={n} data-on={n <= rating || undefined}><input type="radio" name="rating" required checked={rating === n} onChange={() => setRating(n)} /><Star size={28} aria-hidden="true" fill={n <= rating ? "currentColor" : "none"} /><span className="ec-sr">{t("stars", { n: formatNumber(n, locale) })}</span></label>)}</fieldset>
    <label>{t("comment")}<textarea rows={3} maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></label><Button type="submit" variant="primary" busy={busy} disabled={!rating}>{t("publish")}</Button></form></section>;
}
