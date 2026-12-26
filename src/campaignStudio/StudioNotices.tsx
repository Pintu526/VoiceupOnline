import { AlertTriangle, CheckCircle2, Circle } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";
import { phrase } from "../i18n/phrases";
import type { KeptDraft } from "./keptDraft";
import type { PublishCheck, StudioStep } from "./publishChecks";

/** What is still missing, first what stops publishing, then what would make it better, each with the way to its step. */
export function PublishList({ checks, onStep, blocked }: { checks: readonly PublishCheck[]; onStep?: (step: StudioStep) => void; blocked: boolean }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const must = checks.filter((check) => check.must), open = must.filter((check) => !check.ready), better = checks.filter((check) => !check.must && !check.ready), done = checks.filter((check) => check.ready);
  const row = (check: PublishCheck) => <li key={check.id} data-ready={check.ready || undefined}>{check.ready ? <CheckCircle2 size={20} aria-hidden="true" /> : check.must ? <AlertTriangle size={20} aria-hidden="true" /> : <Circle size={20} aria-hidden="true" />}
    <div><strong>{say(check.label)}</strong>{!check.ready && <p>{say(check.help)}</p>}</div>
    {!check.ready && onStep && <button type="button" className="secondary-button" aria-label={`${say("Go to it")}: ${say(check.label)}`} onClick={() => onStep(check.step)}>{say("Go to it")}</button>}</li>;
  return <div className="wide v-publish">
    {open.length ? <section role={blocked ? "alert" : undefined} data-kind="must"><h4>{say(blocked ? "It cannot be published yet" : "Needed before it can be published")}</h4><ul className="v-checks">{open.map(row)}</ul></section>
      : <p className="success-message" role="status">{say("Everything needed for publishing is there.")}</p>}
    {better.length > 0 && <section><h4>{say("Would make it better")}</h4><ul className="v-checks">{better.map(row)}</ul></section>}
    {done.length > 0 && <details className="v-how"><summary>{say("Already there")} ({done.length.toLocaleString(`${language}-IN`)})</summary><ul className="v-checks">{done.map(row)}</ul></details>}
  </div>;
}

/** A draft from an earlier visit: the person decides, nothing is put over the campaign by itself. */
export function KeptNotice({ kept, changedSince, onUse, onDrop }: { kept: KeptDraft; changedSince: boolean; onUse: () => void; onDrop: () => void }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  return <div className="v-kept" role="status"><div><strong>{say("You wrote something here that was not saved")}</strong>
    <p>{new Date(kept.at).toLocaleString(`${language}-IN`, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" })}. {say(changedSince ? "The campaign was saved after that, perhaps by somebody else. Look at both before you save." : "It is still on this device. Large pictures have to be chosen again.")}</p></div>
    <div className="v-run-ways"><button type="button" className="primary-button" onClick={onUse}>{say("Bring it back")}</button><button type="button" className="secondary-button" onClick={onDrop}>{say("Throw it away")}</button></div></div>;
}

/** The official list of places cannot be read: one message in place of three, what stays valid, and a way to try again. */
export function PlacesUnavailable({ chosen, typed, busy, onRetry }: { chosen: string; typed: boolean; busy: boolean; onRetry: () => void }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  return <section className="wide v-problem" role="alert" data-kind="places"><h2>{say("The official list of places cannot be read now")}</h2>
    <p>{chosen ? <>{say("The place chosen earlier stays:")} <strong>{chosen}</strong>. </> : null}{say(typed ? "You can type the place below, or go on with the other steps and choose it later." : "You can go on with the other steps and save. Choose the place once the list is back.")}</p>
    <div className="v-problem-ways"><button type="button" className="primary-button" disabled={busy} onClick={onRetry}>{say(busy ? "Reading the list…" : "Read the list again")}</button></div></section>;
}
