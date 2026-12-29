import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import type { Locale } from "../../ui/copy";
import { toEngineError } from "../../platform/commands";
import { faultSentence, plainFault, type Fault } from "../../platform/fault";
import { signInHref } from "../../platform/signIn";
import { translateReady, type ReadyKey } from "./copy";
import { canRetry, type Step } from "./readiness";
import "./ready.css";

/** A failed page: what happened, whether trying again helps, and where to go instead. Never the same words for different causes. */
export function Trouble({ code, locale, again, children }: { code: string; locale: Locale; again?: () => unknown; children?: ReactNode }) {
  const r = useMemo(() => translateReady(locale), [locale]), sentence = faultSentence(code, locale), [busy, setBusy] = useState(false);
  return <section className="er-trouble" role="alert"><h2>{r("troubleTitle")}</h2><p>{sentence ?? r("unknown")}</p><div className="es-actions">
    {code === "signed_out" && <a className="vu-button" data-variant="primary" href={signInHref()}>{r("signIn")}</a>}
    {again && canRetry(sentence ? code as Fault : undefined) && <Button variant="primary" busy={busy} onClick={() => { setBusy(true); void Promise.resolve(again()).finally(() => setBusy(false)); }}>{r("again")}</Button>}
    {children ?? <a className="vu-button" data-variant="outline" href="/engine">{r("home")}</a>}</div></section>;
}

const who: Record<Step["who"], ReadyKey> = { you: "byYou", administrator: "byAdministrator", voiceup: "byVoiceup" };
const refused: Record<string, ReadyKey> = { invalid_workspace_name: "wrongName", contact_not_confirmed: "notConfirmed", actor_account_required: "noAccount", workspace_access_removed: "removed" };
/** A workspace of one's own, made here and now. */
function OwnWorkspace({ make, locale, label }: { make: (name: string) => Promise<unknown>; locale: Locale; label: ReadyKey }) {
  const r = useMemo(() => translateReady(locale), [locale]), [name, setName] = useState(""), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string>();
  async function submit(event: FormEvent) {
    event.preventDefault(); if (name.trim().length < 2) { setWrong(r("wrongName")); return; }
    setBusy(true); setWrong(undefined);
    try { await make(name.trim()); } catch (error) { const { code } = toEngineError(plainFault(error, navigator.onLine)); setWrong(refused[code] ? r(refused[code]) : faultSentence(code, locale) ?? r("unknown")); } finally { setBusy(false); }
  }
  return <form className="er-own es-form" onSubmit={submit} noValidate><label>{r("workspaceName")}<input value={name} maxLength={80} autoComplete="organization" placeholder={r("workspaceExample")} aria-invalid={wrong ? true : undefined} onChange={(e) => setName(e.target.value)} /></label>
    <Button type="submit" variant="primary" busy={busy}>{r(label)}</Button>{wrong && <p role="alert">{wrong}</p>}</form>;
}
/** The steps before a business can start, each with who does it and the way to it. */
export function Readiness({ steps, locale, check, makeWorkspace }: { steps: Step[]; locale: Locale; check: () => Promise<unknown>; makeWorkspace?: (name: string) => Promise<unknown> }) {
  const r = useMemo(() => translateReady(locale), [locale]), [copied, setCopied] = useState(false), [busy, setBusy] = useState(false);
  const way = (s: Step): ReactNode => s.why === "signedOut" ? <a className="vu-button" data-variant="primary" href={signInHref()}>{r("signIn")}</a>
    : s.why === "noWorkspace" ? makeWorkspace && <OwnWorkspace make={makeWorkspace} locale={locale} label="makeWorkspace" />
    : s.why === "notAdministrator" ? <><Button variant="primary" onClick={() => void navigator.clipboard?.writeText(r("ask")).then(() => setCopied(true), () => undefined)}>{r("copyAsk")}</Button>{makeWorkspace && <OwnWorkspace make={makeWorkspace} locale={locale} label="ownWorkspace" />}</>
    : s.why === "ownerNoTrade" ? <a className="vu-button" data-variant="primary" href="/engine/admin#blueprints">{r("offer")}</a>
    : s.why === "ownerNoPlan" ? <a className="vu-button" data-variant="primary" href="/engine/admin#plan">{r("publish")}</a> : null;
  return <section className="er-ready" aria-labelledby="er-ready"><div className="er-ready-head"><h2 id="er-ready">{r("title")}</h2>
    <Button variant="outline" busy={busy} onClick={() => { setBusy(true); void check().finally(() => setBusy(false)); }}>{r(busy ? "checking" : "checkAgain")}</Button></div>
    <ol>{steps.map((s) => <li key={s.key} data-state={s.state}><span className="er-ready-mark" aria-hidden="true">{s.state === "done" && <Check size={18} strokeWidth={3} />}</span>
      <div><strong>{r(s.key)}</strong><small>{s.state === "done" ? r("done") : s.state === "later" ? r("later") : r(who[s.who])}</small>{s.state === "now" && s.why !== "ok" && s.why !== "wait" && <p>{r(s.why)}</p>}
        {s.why === "notAdministrator" && copied && <p role="status">{r("copied")}</p>}</div>{s.state === "now" && <div className="es-actions">{way(s)}</div>}</li>)}</ol></section>;
}
