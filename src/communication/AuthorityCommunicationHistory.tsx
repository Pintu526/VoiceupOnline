import "./authorityCommunication.css";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AuthorityRule, Campaign } from "../types";
import type { LetterStart } from "../authority/EngagementOverview";
import { communicationStages, engagementEvents, engagementPhrase, outcomes, stageWords } from "../authority/engagementWords";
import { LetterSteps } from "../authority/LetterSteps";
import { exportCommunications, ExportStopped, type ExportProgress } from "./exportCommunications";
import { listPage, printLetter, printPage } from "../authority/letter";
import {
  communicationsCsv, communicationStatuses, markDeviceRecordsTaken, readDeviceRecords, refusalWords, engagementRefusal,
  type AuthorityCommunication, type AuthorityCommunicationAction, type AuthorityCommunicationEvent, type AuthorityCommunicationFilters, type AuthorityCommunicationPage, type EngagementOverview
} from "../businessOs/authorityCommunications";
import { StatusText } from "../design/kit";
import { Empty, Problem, problemOf, problemSentence } from "../design/problem";
import { phrase } from "../i18n/phrases";
import { useTranslation } from "../i18n/useTranslation";
import { channelWords, contactWords, eventWords, letterLanguages, statusWords } from "./words";
import { useAuthorityCommunications } from "./useAuthorityCommunications";

type Full = AuthorityCommunication & { events: AuthorityCommunicationEvent[] };
type Step = Extract<AuthorityCommunicationAction, "record_sent" | "record_reply" | "record_failure" | "follow_up" | "withdraw">;
const steps: Record<Step, { title: string; button: string; date?: string; note: string; noteNeeded?: boolean }> = {
  record_sent: { title: "Record that it was sent", button: "Record as sent", date: "Sent on", note: "How, for example by post or handed over (optional)" },
  record_reply: { title: "Record a reply", button: "Record reply", date: "Reply received on", note: "What the office answered, or the diary number (optional)" },
  record_failure: { title: "Record that it did not go through", button: "Record failure", note: "What happened, for example the e-mail came back", noteNeeded: true },
  follow_up: { title: "Plan a follow-up", button: "Save follow-up", date: "Follow up on", note: "What to do then (optional)" },
  withdraw: { title: "Withdraw this letter", button: "Withdraw", note: "Reason (optional)" }
};
const indiaDay = (at: number) => new Date(at + 5.5 * 3600e3).toISOString().slice(0, 10);

export function AuthorityCommunicationHistory({ campaign, authorities = [], organisation = "", startStage, startLetter, onWrite }: {
  campaign: Campaign; authorities?: readonly AuthorityRule[]; organisation?: string; startStage?: string; startLetter?: string; onWrite: (draft?: AuthorityCommunication, start?: LetterStart) => void;
}) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english), number = (value: number) => value.toLocaleString(`${language}-IN`);
  const also = (english: string) => engagementPhrase(language, english), [team, setTeam] = useState<EngagementOverview["team"]>([]);
  const service = useAuthorityCommunications(campaign.id);
  const [filters, setFilters] = useState<AuthorityCommunicationFilters>(startStage ? { stage: startStage } : {}), [search, setSearch] = useState("");
  const [page, setPage] = useState<AuthorityCommunicationPage>(), [failure, setFailure] = useState<unknown>(), [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Full>(), [openFailure, setOpenFailure] = useState<unknown>(), [step, setStep] = useState<Step>();
  const [on, setOn] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState<{ bad: boolean; text: string }>();
  const [device, setDevice] = useState(() => readDeviceRecords(campaign.id, localStorage));
  const asked = useRef(0), openId = useRef(""), attempt = useRef(""), detail = useRef<HTMLElement>(null);
  const [taken, setTaken] = useState<ExportProgress>(), running = useRef<AbortController>(undefined), alive = useRef(true);
  // Leaving this campaign stops an export and a print that are still on their way.
  useEffect(() => { alive.current = true; return () => { alive.current = false; asked.current += 1; openId.current = ""; running.current?.abort(); }; }, [service]);
  const today = indiaDay(Date.now()), [wide] = useState(() => window.innerWidth > 760);
  const date = (value: string | null, time = false) => value ? new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value).toLocaleString(`${language}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } : {}) }) : "";
  const explain = (error: unknown) => also(engagementRefusal(error) ?? "") || problemSentence(problemOf(error), language);

  const load = useCallback(async (after?: string) => {
    const turn = ++asked.current; setLoading(true); setFailure(undefined);
    try {
      const next = await service.list({ ...filters, after });
      if (turn === asked.current) setPage((old) => after && old ? { ...next, items: [...old.items, ...next.items.filter((item) => !old.items.some((seen) => seen.id === item.id))] } : next);
    } catch (error) { if (turn === asked.current) setFailure(error); } finally { if (turn === asked.current) setLoading(false); }
  }, [service, filters]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { let current = true; void service.overview().then((found) => { if (current) setTeam(found.team); }, () => { if (current) setTeam([]); }); if (startLetter) void show(startLetter); return () => { current = false; }; }, [service]);
  useEffect(() => { const wait = setTimeout(() => setFilters((old) => (old.search ?? "") === search.trim() ? old : { ...old, search: search.trim() || undefined }), 350); return () => clearTimeout(wait); }, [search]);
  const show = async (id: string) => {
    openId.current = id; setOpen((old) => old?.id === id ? old : undefined); setOpenFailure(undefined); setStep(undefined);
    try { const full = await service.get(id); if (openId.current === id) { setOpen(full); requestAnimationFrame(() => detail.current?.focus()); } } catch (error) { if (openId.current === id) setOpenFailure(error); }
  };
  const close = () => { const id = openId.current; openId.current = ""; setOpen(undefined); setOpenFailure(undefined); setMessage(undefined); requestAnimationFrame(() => document.getElementById(`letter-${id}`)?.focus()); };
  function begin(next: Step) { setStep(next); setOn(next === "follow_up" ? "" : today); setNote(""); setMessage(undefined); attempt.current = crypto.randomUUID(); }
  async function act(action: AuthorityCommunicationAction, input: object = {}) {
    if (!open) return;
    setBusy(true); setMessage(undefined); attempt.current ||= crypto.randomUUID();
    try {
      await service.act(action, open.id, open.revision, input, attempt.current);
      attempt.current = ""; setStep(undefined); await show(open.id); await load(); setMessage({ bad: false, text: say("Kept in the history.") });
    } catch (error) {
      if (engagementRefusal(error)) attempt.current = "";
      if (/communication_changed/.test(error instanceof Error ? error.message : "")) await show(open.id);
      setMessage({ bad: true, text: explain(error) });
    } finally { setBusy(false); }
  }
  function printRecord(steps: boolean) {
    if (!open) return;
    printLetter({ locale: open.locale, date: new Date(open.approvedAt ?? open.createdAt).toLocaleDateString(`${open.locale}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" }), subject: open.subject, body: open.body ?? "", organisation,
          to: [open.authority.name, open.authority.position, open.authority.department, open.channel === "physical_submission" ? open.contact ?? "" : ""].filter((value, i, all) => value && all.indexOf(value) === i), copies: open.copies.map((copy) => copy.name), documents: open.attachments.map((file) => file.name), documentsTitle: say("Documents"),
      ...(steps ? { history: { title: say("What happened"), lines: open.events.map((event) => [`${also(eventWords[event.kind] ?? engagementEvents[event.kind] ?? event.kind)}${event.on ? ` (${date(event.on)})` : ""}`, date(event.at, true), event.role === "service" ? say("Message service") : event.you ? say("You") : event.by ?? say("A former member"), event.detail.reference, event.detail.to, event.detail.evidence, event.detail.note].filter(Boolean).join(" · ")) } } : {}) });
  }
  /** Every letter that the list finds with its filters. It ends complete, or with a reason and without a file. */
  async function takeAll(text: boolean, onStart: () => void, onPage: (items: AuthorityCommunication[]) => void, finish: (total: number) => void) {
    const run = new AbortController(); running.current?.abort(); running.current = run; setBusy(true); setMessage(undefined); setTaken({ done: 0, total: 0 });
    try {
      const total = await exportCommunications(service, filters, { text, signal: run.signal, onStart, onPage, onProgress: setTaken });
      if (!run.signal.aborted) finish(total);
    } catch (error) { if (running.current === run && alive.current) setMessage({ bad: !(error instanceof ExportStopped), text: explain(error) }); }
    finally { if (running.current === run && alive.current) { running.current = undefined; setTaken(undefined); setBusy(false); } }
  }
  const named = (item: AuthorityCommunication) => item.individual ? also("Letter of a single supporter, not shown") : item.subject;
  /** The same letters as the list shows with its filters, without their text. */
  function printAll() {
    let rows: string[][] = [];
    void takeAll(false, () => { rows = []; }, (items) => { for (const item of items) rows.push([named(item), [item.authority.name, item.authority.department].filter((v, i, list) => v && list.indexOf(v) === i).join(", "), item.stage ? also(stageWords[item.stage][0]) : say(statusWords[item.status][0]), date(item.sentOn), item.officeReference ?? "", date(item.acknowledgedOn ?? null), date(item.repliedOn), date(item.followUpOn), item.assignedName ?? ""]); },
      (total) => printPage(also("Communication with authorities"), listPage({ language, title: `${also("Communication with authorities")}: ${campaign.title}`, organisation, note: `${date(today)} · ${number(total)} ${also("letters")}. ${also("Recorded by the people who run this campaign. A day of sending is no proof of delivery.")}`,
        head: ["Subject", "Authority name", "Status", "Sent on", "Reference", "Receipt given on", "Reply received on", "Follow up on", "Looked after by"].map(also), rows })));
  }
  function exportAll() {
    const head = ["Date", "Authority name", "Department", "Copy to", "How it goes out", "Address", "Address check", "Language", "Status", "Subject", "Text of the letter", "Documents", "Approved on", "Sent on", "Reply received on", "Reason", "Follow up on"].map(say).concat(["Reference", "Receipt given on", "Higher office", "Result", "Looked after by"].map(also));
    let parts: Blob[] = []; // each page becomes a finished piece of the file, so that the browser need not hold all letters as objects
    void takeAll(true, () => { parts = [new Blob([communicationsCsv([head])])]; }, (items) => { if (items.length) parts.push(new Blob([communicationsCsv(items.map((item) => [date(item.createdAt, true), item.authority.name, item.authority.department ?? "", item.copies.map((copy) => copy.name).join("; "), say(channelWords[item.channel]), item.contact ?? "", say(contactWords[item.contactState]), letterLanguages.find(([id]) => id === item.locale)![1],
      also(item.stage ? stageWords[item.stage][0] : statusWords[item.status][0]), named(item), item.body ?? "", item.attachments.map((file) => file.name).join("; "), date(item.approvedAt, true), date(item.sentOn), date(item.repliedOn), item.failure ?? "", date(item.followUpOn),
      item.officeReference ?? "", date(item.acknowledgedOn ?? null), item.escalatedTo?.name ?? "", item.outcome ? also(outcomes.find(([id]) => id === item.outcome)![1]) : "", item.assignedName ?? ""]), false)])); }, (total) => {
      const url = URL.createObjectURL(new Blob(parts, { type: "text/csv;charset=utf-8" })), link = document.createElement("a");
      link.href = url; link.download = `authority-communication-${campaign.slug || "campaign"}-${today}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
      setMessage({ bad: false, text: `${say("The list was saved on this device. The export is noted in the history.")} ${number(total)} / ${number(total)} ${also("letters")}.` });
    });
  }
  async function bring() {
    setBusy(true); setMessage(undefined);
    try {
      const result = await service.bring(device);
      markDeviceRecordsTaken(campaign.id, device.map((item) => item.id).filter((id) => !result.refused.includes(id)), localStorage);
      setDevice(readDeviceRecords(campaign.id, localStorage)); await load();
      setMessage(result.refused.length ? { bad: true, text: say("Some records on this device could not be taken over. They stay on this device.") } : { bad: false, text: say("The records of this device are now in the history.") });
    } catch (error) { setMessage({ bad: true, text: explain(error) }); } finally { setBusy(false); }
  }
  const narrow = (key: keyof AuthorityCommunicationFilters, value: string) => setFilters((old) => ({ ...old, [key]: value || undefined, ...(key === "status" || key === "stage" ? { due: undefined } : {}) }));
  const filtered = Object.values(filters).some(Boolean), status = (item: AuthorityCommunication) => item.stage ? <StatusText tone={stageWords[item.stage][1]}>{also(stageWords[item.stage][0])}</StatusText> : <StatusText tone={statusWords[item.status][1]}>{say(statusWords[item.status][0])}</StatusText>;
  const notice = message && <p role={message.bad ? "alert" : "status"} className={message.bad ? "error-message" : "success-message"}>{message.text}</p>;

  if (failure && !page) return <section className="v-run-part"><Problem kind={/communication_denied/.test(String(failure)) ? "denied" : problemOf(failure)} title={say("The communication history could not be opened")} onRetry={() => load()}>
    <button type="button" className="secondary-button" onClick={() => onWrite()}>{say("Write a letter")}</button></Problem></section>;

  if (openId.current) return <section className="v-run-part vu-history" ref={detail} tabIndex={-1} aria-labelledby="record-title">
    <button type="button" className="v-quiet" onClick={close}>{say("Back to the list")}</button>
    {openFailure !== undefined ? <Problem kind={problemOf(openFailure)} title={say("This record could not be opened")} onRetry={() => show(openId.current)} /> : !open ? <p role="status">{say("Opening…")}</p> : <>
      <header className="vu-history-head"><h2 id="record-title">{named(open)}</h2>{status(open)}</header>
      {notice}
      {open.failure && <p className="v-run-note"><strong>{say("Reason")}:</strong> {open.failure}</p>}
      {open.participantConsent === "withdrawn" && <p role="alert" className="error-message">{say("The supporter has withdrawn their consent. This letter can no longer be used.")}</p>}
      {open.individual && <p className="v-run-note">{also("Supporters hand in their own letters themselves. Nobody can approve, open or record one for them.")}</p>}
      {!open.individual && <div className="v-run-ways">
        {open.status === "draft" && <button type="button" className="primary-button" onClick={() => onWrite(open)}>{say("Go on with this draft")}</button>}
        {(["record_sent", "record_reply", "record_failure", "follow_up", "withdraw"] as Step[]).filter((item) => ({
          record_sent: ["approved", "recorded_manually"], record_reply: ["approved", "recorded_manually", "submitted_to_provider", "delivered"], record_failure: ["approved", "recorded_manually"],
          follow_up: ["approved", "queued", "submitted_to_provider", "delivered", "failed", "recorded_manually"], withdraw: ["draft", "approved"]
        } as Record<Step, string[]>)[item].includes(open.status) && !open.closedOn).map((item) => <button key={item} type="button" className="secondary-button" aria-expanded={step === item} onClick={() => step === item ? setStep(undefined) : begin(item)}>{say(steps[item].title)}</button>)}
        {open.status === "failed" && open.attempts < 5 && <button type="button" className="primary-button" disabled={busy} onClick={() => void act("retry")}>{say("Allow another attempt")}</button>}
        {open.escalatedTo?.id && !open.closedOn && authorities.some((item) => item.id === open.escalatedTo!.id) && <button type="button" className="primary-button" onClick={() => onWrite(undefined, { authorityId: open.escalatedTo!.id })}>{also("Write to the higher office")}</button>}
        <button type="button" className="secondary-button" onClick={() => printRecord(false)}>{also("Print or save as PDF")}</button>
        <button type="button" className="secondary-button" onClick={() => printRecord(true)}>{also("Print with what happened")}</button>
      </div>}
      {step && <form className="vu-history-step" onSubmit={(event) => { event.preventDefault(); void act(step, { ...(steps[step].date ? { on } : {}), note }); }}>
        <h3>{say(steps[step].title)}</h3>
        {steps[step].date && <label className="field"><span>{say(steps[step].date!)}</span><input type="date" required value={on} min={step === "follow_up" ? today : undefined} max={step === "follow_up" ? undefined : today} onChange={(event) => { attempt.current = ""; setOn(event.target.value); }} /></label>}
        <label className="field"><span>{say(steps[step].note)}</span><input value={note} maxLength={500} required={steps[step].noteNeeded} onChange={(event) => { attempt.current = ""; setNote(event.target.value); }} /></label>
        <div className="v-run-ways"><button className="primary-button" disabled={busy}>{say(steps[step].button)}</button><button type="button" className="v-quiet" onClick={() => setStep(undefined)}>{say("Cancel")}</button></div>
      </form>}
      {!open.individual && <LetterSteps key={`${open.id} ${open.revision}`} letter={open} campaign={campaign} authorities={authorities} team={team} service={service} language={language} today={today} onDone={async () => { await show(open.id); await load(); setMessage({ bad: false, text: say("Kept in the history.") }); }} />}
      {open.followUpOn && <p className="vu-history-due" data-late={open.followUpOn <= today || undefined}><span><strong>{say("Follow up on")} {date(open.followUpOn)}</strong>{open.followUpNote && <> {open.followUpNote}</>}</span><button type="button" className="secondary-button" disabled={busy} onClick={() => void act("follow_up_done")}>{say("Mark as done")}</button></p>}
      <div className="vu-history-two">
        <section aria-labelledby="record-letter"><h3 id="record-letter">{say("The letter")}</h3>
          <dl className="vu-history-facts">{([
            ["Authority name", [open.authority.name, open.authority.position, open.authority.department].filter((v, i, all) => v && all.indexOf(v) === i).join(", ")], ["Copy to", open.copies.map((copy) => copy.name).join(", ")],
            ["How it goes out", say(channelWords[open.channel])], ["Address", open.contact ?? ""], ["Address check", `${say(contactWords[open.contactState])}${open.contactState === "verified" || open.contactState === "review_due" ? `, ${date(open.authority.reviewedOn ?? null)}` : ""}`],
            ["Language", letterLanguages.find(([id]) => id === open.locale)![1]], ["Documents", open.attachments.map((file) => file.name).join(", ")], ["Sent on", date(open.sentOn)], ["Reference", open.officeReference ?? ""], ["Receipt given on", date(open.acknowledgedOn ?? null)], ["Higher office", open.escalatedTo?.name ?? ""], ["Result", open.outcome ? also(outcomes.find(([id]) => id === open.outcome)![1]) : ""],
            ["Looked after by", open.assignedName ?? ""], ["Reply received on", date(open.repliedOn)], ["Message service", open.provider ? `${open.provider} ${open.providerReference ?? ""}` : ""]
          ] as [string, string][]).filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{also(name)}</dt><dd>{value}</dd></div>)}
          {open.authority.source && /^https:\/\//.test(open.authority.source) && <div><dt>{say("Official page")}</dt><dd><a href={open.authority.source} target="_blank" rel="noopener noreferrer">{new URL(open.authority.source).hostname}</a></dd></div>}
          {Boolean(open.evidence?.length) && <div><dt>{also("Evidence")}</dt><dd>{open.evidence!.map((item, i) => <span key={i} style={{ display: "block" }}>{item.link ? <a href={item.link} target="_blank" rel="noopener noreferrer">{item.name}</a> : item.name} ({date(item.addedOn)})</span>)}</dd></div>}</dl>
          <div className="vu-letter-page vu-letter-words" lang={open.locale}>{open.body}</div>
        </section>
        <section aria-labelledby="record-steps"><h3 id="record-steps">{say("What happened")}</h3>
          <ol className="vu-history-line">{open.events.map((event) => <li key={event.id} data-kind={event.kind}><strong>{also(eventWords[event.kind] ?? engagementEvents[event.kind] ?? event.kind)}{event.on && ` (${date(event.on)})`}</strong>
            <small>{date(event.at, true)}, {event.role === "service" ? say("Message service") : event.you ? say("You") : event.by ?? say("A former member")}</small>{[event.detail.reference, event.detail.to, event.detail.evidence].filter(Boolean).map((value) => <p key={value}>{value}</p>)}{event.detail.note && <p>{event.detail.note}</p>}</li>)}</ol>
          {open.origin === "device" && <p className="v-run-note">{say("This record comes from a device, where it was written down by hand on")} {date(open.deviceRecordedAt, true)}. {say("It is no proof that the letter was sent or arrived.")}</p>}
        </section>
      </div>
    </>}
  </section>;

  return <section className="v-run-part vu-history" aria-labelledby="history-title" aria-busy={loading}>
    <header className="vu-history-head"><h2 id="history-title">{say("Communication history")}</h2>
      <div className="v-run-ways"><button type="button" className="primary-button" onClick={() => onWrite()}>{say("Write a letter")}</button>{page && page.total > 0 && <button type="button" className="secondary-button" disabled={busy} onClick={exportAll}>{say("Save list as CSV")}</button>}{page && page.total > 0 && <button type="button" className="secondary-button" disabled={busy} onClick={printAll}>{also("Print the list")}</button>}</div></header>
    <p className="v-run-note">{say("Every letter to an authority, from the first draft to the reply. “Delivered” appears only when a message service has confirmed it.")}</p>
    {device.length > 0 && page && <div className="vu-letter-ask"><p>{say("This device holds older records that are not in the history yet:")} <strong>{number(device.length)}</strong>. {say("They are added as records written by hand, not as proof of delivery.")}</p><button type="button" className="secondary-button" disabled={busy} onClick={() => void bring()}>{say("Add them to the history")}</button></div>}
    {taken && <div className="vu-export" role="status"><p>{also("Collecting all letters:")} {number(taken.done)} / {taken.total ? number(taken.total) : "…"}{taken.total > 0 && `. ${also("Still to come:")} ${number(taken.total - taken.done)}`}</p><progress max={taken.total || 1} value={taken.done} aria-label={also("Collecting all letters:")} /><button type="button" className="secondary-button" onClick={() => running.current?.abort()}>{also("Stop")}</button></div>}
    {notice}
    {page && page.all > 0 && <>
      <div className="vu-history-counts" role="group" aria-label={say("Status")}>
        <button type="button" aria-pressed={!filters.status && !filters.stage && !filters.due} onClick={() => setFilters((old) => ({ ...old, status: undefined, stage: undefined, due: undefined }))}>{say("All")} <b>{number(Object.values(page.counts).reduce((sum, value) => sum + (value ?? 0), 0))}</b></button>
        {page.stages ? communicationStages.filter((item) => page.stages![item] || filters.stage === item).map((item) => <button type="button" key={item} aria-pressed={filters.stage === item} onClick={() => narrow("stage", filters.stage === item ? "" : item)}>{also(stageWords[item][0])} <b>{number(page.stages![item] ?? 0)}</b></button>) : communicationStatuses.filter((item) => page.counts[item] || filters.status === item).map((item) => <button type="button" key={item} aria-pressed={filters.status === item} onClick={() => narrow("status", filters.status === item ? "" : item)}>{say(statusWords[item][0])} <b>{number(page.counts[item] ?? 0)}</b></button>)}
        {!page.stages && (page.due > 0 || filters.due) && <button type="button" data-due="" aria-pressed={Boolean(filters.due)} onClick={() => setFilters((old) => ({ ...old, status: undefined, due: old.due ? undefined : true }))}>{say("Follow-up due")} <b>{number(page.due)}</b></button>}
      </div>
      <details className="vu-history-more" open={wide || undefined}><summary>{say("Search and filter")}</summary><div className="vu-history-filters">
        <label className="v-find"><span>{say("Search in letters")}</span><input type="search" value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)} /></label>
        <label className="v-find"><span>{say("Authority")}</span><select value={filters.authority ?? ""} onChange={(event) => narrow("authority", event.target.value)}><option value="">{say("All")}</option>{page.authorities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="v-find"><span>{say("How it goes out")}</span><select value={filters.channel ?? ""} onChange={(event) => narrow("channel", event.target.value)}><option value="">{say("All")}</option>{Object.entries(channelWords).map(([id, name]) => <option key={id} value={id}>{say(name)}</option>)}</select></label>
        <label className="v-find"><span>{say("Language")}</span><select value={filters.locale ?? ""} onChange={(event) => narrow("locale", event.target.value)}><option value="">{say("All")}</option>{letterLanguages.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label className="v-find"><span>{say("From")}</span><input type="date" max={today} value={filters.from ?? ""} onChange={(event) => narrow("from", event.target.value)} /></label>
        <label className="v-find"><span>{say("Until")}</span><input type="date" max={today} value={filters.to ?? ""} onChange={(event) => narrow("to", event.target.value)} /></label>
        {page.stages && <label className="check-row"><input type="checkbox" checked={Boolean(filters.mine)} onChange={(event) => setFilters((old) => ({ ...old, mine: event.target.checked || undefined }))} />{also("Only letters I look after")}</label>}
      </div></details>
    </>}
    {failure !== undefined && <p role="alert" className="error-message">{explain(failure)} <button type="button" className="v-quiet" onClick={() => void load()}>{say("Try again")}</button></p>}
    {!page ? <p role="status">{say("Opening…")}</p> : page.all === 0 ? <Empty title={say("No letter to an authority yet")} action={<button type="button" className="secondary-button" onClick={() => onWrite()}>{say("Write a letter")}</button>}>{say("Write the first letter. Its text, approval, sending and replies are then kept here for everybody who runs this campaign.")}</Empty>
      : page.items.length === 0 ? <Empty title={say("Nothing matches")} action={filtered ? <button type="button" className="secondary-button" onClick={() => { setSearch(""); setFilters({}); }}>{say("Show everything")}</button> : undefined} />
        : <><ul className="v-rows vu-history-list">{page.items.map((item) => <li key={item.id}>
          <div><button type="button" id={`letter-${item.id}`} className="vu-history-open" onClick={() => void show(item.id)}>{named(item)}</button>
            <p>{[item.authority.name, say(channelWords[item.channel]), letterLanguages.find(([id]) => id === item.locale)![1]].join(" · ")}</p>
            <p>{date(item.createdAt)}{item.sentOn && `, ${say("Sent on")} ${date(item.sentOn)}`}{item.repliedOn && `, ${say("Reply received on")} ${date(item.repliedOn)}`}{item.followUpOn && `, ${say("Follow up on")} ${date(item.followUpOn)}`}</p></div>
          {status(item)}</li>)}</ul>
          <div className="v-more"><span role="status">{number(page.items.length)} / {number(page.total)}</span>{page.more && <button type="button" className="secondary-button" disabled={loading} onClick={() => void load(page.items[page.items.length - 1].id)}>{say("Show more")}</button>}</div></>}
  </section>;
}
