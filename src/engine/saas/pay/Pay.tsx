// Payment screens. They show what the database says was paid; nothing on a page can mark an order as paid.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import { formatMoment, Loaded, useLoad, useRun, type Commerce } from "../commerce/parts";
import { formatMoney, parseMoney } from "../model";
import { Message } from "../shared";
import { createPayClient } from "./client";
import { translatePay, type PayKey } from "./copy";

type PracticeResult = "captured" | "failed" | "returned";
function usePay(c: Commerce) { return useMemo(() => ({ api: createPayClient(c.saas.supabase), t: translatePay(c.locale) }), [c]); }
export function PayPanel({ cancelled, orderId, side, version, onChanged, c }: { cancelled: boolean; orderId: string; side: "buyer" | "seller"; version: number; onChanged: () => void; c: Commerce }) {
  const { api, t } = usePay(c), action = useRun(c.t), key = useRef(crypto.randomUUID());
  const options = useLoad(() => api.options(orderId), [api, orderId, version]);
  const o = options.data, owed = o?.refunds.filter((r) => r.status === "requested" || r.status === "pending").length ?? 0, practise = async (result: PracticeResult) => { const { error } = await c.saas.supabase.functions.invoke("voiceup-engine-payments", { body: { orderId, result } }); if (error) throw new Error("pretend"); };
  // At a pretend company money that is to go back arrives at once; at a real one the company says when, and this asks for nothing.
  useEffect(() => { if (owed) void practise("returned").then(() => options.reload(), () => undefined); }, [owed, orderId]);
  if (!o || (!o.online && !o.cashOnDelivery && !o.chosen && !o.latest && !o.refunds.length)) return null;
  const m = (x: number) => formatMoney(x, o.currency, c.locale), again = async () => { await options.reload(); onChanged(); };
  const pretend = (result: PracticeResult) => void action.run(async () => { await practise(result); key.current = crypto.randomUUID(); await again(); });
  const open = o.latest && (o.latest.status === "created" || o.latest.status === "pending");
  return <section><h3>{t("pay")}</h3>{!cancelled && (o.dueMinor > 0 ? <p>{t("due", { m: m(o.dueMinor) })}</p> : <p>{t("settled")}</p>)}{!cancelled && o.chosen && <p>{t(side === "buyer" ? "codChosen" : "codSeller")}</p>}
    {o.latest && (o.latest.status !== "succeeded" || o.dueMinor === 0) && <p role="status"><span className="es-tag" data-state={o.latest.status === "succeeded" ? "active" : "pending"}>{t(`s_${o.latest.status}`)}</span>{open && o.latest.problem && ` ${t("tryAgain")}`}</p>}
    {o.refunds.map((r, i) => <p key={i}>{t(r.status === "succeeded" ? "backDone" : r.status === "failed" ? "backFailed" : "back", { m: m(r.amountMinor) })}</p>)}
    {!cancelled && side === "buyer" && o.dueMinor > 0 && <>{o.online && <p className="es-help">{t("test")}</p>}<div className="es-actions">
      {o.online && !open && <Button variant="primary" busy={action.busy} onClick={() => void action.run(async () => { await api.start(orderId, key.current); await options.reload(); })}>{t("online", { m: m(o.dueMinor) })}</Button>}
      {o.cashOnDelivery && !o.chosen && !open && <Button variant="outline" busy={action.busy} onClick={() => void action.run(async () => { await api.cod(orderId); await options.reload(); })}>{t("cod")}</Button>}</div>
      {o.online && open && (o.online.provider === "simulated" ? <div className="es-panel"><h4>{t("pretend")}</h4><p>{m(o.latest!.amountMinor)}</p><div className="es-actions"><Button variant="primary" busy={action.busy} onClick={() => pretend("captured")}>{t("succeed")}</Button><Button variant="outline" busy={action.busy} onClick={() => pretend("failed")}>{t("fail")}</Button></div></div> : <p>{t("notConnected")} <Button variant="outline" onClick={() => void again()}>{t("check")}</Button></p>)}</>}
    {side === "seller" && (o.refundableMinor ?? 0) > 0 && <Button variant="outline" busy={action.busy} onClick={() => void action.run(async () => { await api.refund(orderId, o.refundableMinor!, key.current); key.current = crypto.randomUUID(); await again(); }, "saved")}>{t("refund", { m: m(o.refundableMinor!) })}</Button>}
    <Message value={action.message} /></section>;
}
export function PaymentSetup({ c }: { c: Commerce }) {
  const { api, t } = usePay(c), action = useRun(c.t), book = useLoad(() => api.book(c.inst), [api, c.inst]);
  const [form, setForm] = useState<{ provider: string; keyId: string; secretName: string }>();
  const now = form ?? { provider: book.data?.account?.provider ?? "", keyId: book.data?.account?.keyId ?? "", secretName: book.data?.account?.secretName ?? "" };
  const save = (e: FormEvent) => { e.preventDefault(); void action.run(async () => { await api.saveAccount(c.inst, now.provider ? { provider: now.provider, keyId: now.provider === "razorpay" ? now.keyId : "", secretName: now.provider === "razorpay" ? now.secretName : "ENGINE_PAY_SIMULATED" } : {}); setForm(undefined); await book.reload(); }, "saved"); };
  return <><form className="es-panel es-form" onSubmit={save}><h3>{t("setup")}</h3><p className="es-help">{t("setupHelp")}</p><label>{t("company")}<select value={now.provider} onChange={(e) => setForm({ ...now, provider: e.target.value })}><option value="">{t("off")}</option><option value="simulated">{t("simulated")}</option><option value="razorpay">Razorpay</option></select></label>
    {now.provider === "razorpay" && <><div className="es-pair"><label>{t("keyId")}<input required pattern="rzp_test_[A-Za-z0-9]{6,40}" placeholder="rzp_test_…" value={now.keyId} onChange={(e) => setForm({ ...now, keyId: e.target.value })} /></label><label>{t("secretName")}<input required pattern="ENGINE_PAY_[A-Z0-9_]{1,60}" placeholder="ENGINE_PAY_RAZORPAY" value={now.secretName} onChange={(e) => setForm({ ...now, secretName: e.target.value })} /></label></div><p className="es-help">{t("neverSecret")}</p></>}
    <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{c.ts("save")}</Button></form>
    <h3>{t("payments")}</h3><Loaded value={book} c={c}>{(b) => b.payments.length ? <ul className="es-rows">{b.payments.map((p) => <li key={p.intentId}><div><strong>{formatMoney(p.amountMinor, p.currency, c.locale)}</strong><small>{t(p.for)} · {formatMoment(p.at, c.locale)}{p.refunds.map((r) => ` · ${t(r.status === "succeeded" ? "backDone" : "back", { m: formatMoney(r.amountMinor, p.currency, c.locale) })}`)}</small></div><span className="es-tag" data-state={p.status === "succeeded" ? "active" : "pending"}>{t(`s_${p.status}` as PayKey)}</span></li>)}</ul> : <p className="er-notice">{t("none")}</p>}</Loaded></>;
}
export function CodSetup({ c }: { c: Commerce }) {
  const { api, t } = usePay(c), action = useRun(c.t), [most, setMost] = useState("");
  return <form className="es-panel es-form" onSubmit={(e) => { e.preventDefault(); const x = most.trim() ? parseMoney(most, "INR") : null; if (x === undefined || x === 0) return action.say({ kind: "error", text: c.t("xCheck") }); void action.run(() => api.saveCod(c.inst, x), "saved"); }}><label>{t("codUpTo")}<input inputMode="decimal" value={most} onChange={(e) => setMost(e.target.value)} /></label><Message value={action.message} /><Button type="submit" variant="outline" busy={action.busy}>{c.ts("save")}</Button></form>;
}
