import "../communication/authorityCommunication.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { engagementRefusal, type CommunicationPolicy, type EngagementOverview as Overview, type SignaturePlaces } from "../businessOs/authorityCommunications";
import { officesOfState } from "../businessOs/officialOffices/officialOffices";
import { useAuthorityCommunications } from "../communication/useAuthorityCommunications";
import { Problem, problemOf, problemSentence } from "../design/problem";
import { useTranslation } from "../i18n/useTranslation";
import type { AuthorityRule, Campaign } from "../types";
import { signaturesBySeat, type SeatSignatures } from "./constituencies";
import { authorityWords } from "./copy";
import { lettersAtOnce } from "./prepareLetters";
import { communicationStages, engagementPhrase, stageWords } from "./engagementWords";

export interface LetterStart { authorityId?: string; summaryKey?: string; withSummary?: boolean; /** Representatives with the signatures of their constituency: one letter each. */ seats?: SeatSignatures[]; seatsOn?: string }

/** One campaign's dealings with its offices: what stands where, what is due, and the rules the campaign has given itself. */
export function EngagementOverview({ campaign, authorities, onOpenAuthorities, onWrite, onOpenStage }: {
  campaign: Campaign; authorities: readonly AuthorityRule[]; onWrite: (start: LetterStart) => void; onOpenStage: (stage?: string, letter?: string) => void; onOpenAuthorities?: () => void;
}) {
  const { language } = useTranslation(), also = (english: string) => engagementPhrase(language, english), number = (value: number) => value.toLocaleString(`${language}-IN`);
  const date = (value: string | null | undefined) => value ? new Date(`${value}T00:00:00+05:30`).toLocaleDateString(`${language}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "–";
  const service = useAuthorityCommunications(campaign.id), [data, setData] = useState<Overview>(), [failure, setFailure] = useState<unknown>(), [places, setPlaces] = useState<SignaturePlaces>();
  const turn = useRef(0);
  // Only the newest answer counts, and none that arrives after the campaign or the workspace was changed.
  const load = useCallback(async () => { const mine = ++turn.current; try { const found = await service.overview(); if (mine === turn.current) { setData(found); setFailure(undefined); } } catch (error) { if (mine === turn.current) setFailure(error); } }, [service]);
  useEffect(() => { void load(); return () => { turn.current += 1; }; }, [load]);
  // A server without this function answers with an error. The rest of the overview does not depend on it.
  useEffect(() => { let current = true; service.places().then((found) => { if (current) setPlaces(found); }, () => undefined); return () => { current = false; }; }, [service]);
  if (failure && !data) return <section className="v-run-part"><Problem kind={/denied/.test(String(failure)) ? "denied" : problemOf(failure)} title={also("The overview could not be opened")} onRetry={() => void load()} /></section>;
  if (!data) return <p className="v-run-part" role="status">{also("Opening…")}</p>;
  const shown = communicationStages.filter((stage) => data.stages[stage]);
  return <section className="v-run-part vu-engagement" aria-labelledby="engagement-title">
    <header className="vu-history-head"><h2 id="engagement-title">{also("Contact with authorities")}</h2><span className="v-run-ways">{onOpenAuthorities && <button type="button" className="secondary-button" onClick={onOpenAuthorities}>{authorityWords(language)("chooseOffices")}</button>}<button type="button" className="primary-button" onClick={() => onWrite({})}>{also("Write a letter")}</button></span></header>
    <p className="v-run-note">{also("VoiceUp sends nothing to an authority by itself. Every number here comes from what people recorded.")}</p>
    {data.summariesDue.map((due) => <div key={due.key} className="vu-letter-ask" role="status"><p><strong>{also("A summary is due")}:</strong> {due.milestone ? `${number(due.milestone)} ${also("signatures reached")}` : `${also("Planned for")} ${date(due.on)}`}</p>
      <button type="button" className="secondary-button" onClick={() => onWrite({ summaryKey: due.key, withSummary: true })}>{also("Write the summary")}</button></div>)}
    {shown.length > 0 && <div className="vu-history-counts">{shown.map((stage) => <button type="button" key={stage} onClick={() => onOpenStage(stage)}>{also(stageWords[stage][0])} <b>{number(data.stages[stage]!)}</b></button>)}</div>}
    <div className="vu-history-two">
      <section aria-labelledby="engagement-offices"><h3 id="engagement-offices">{also("Offices")}</h3>
        {data.offices.length === 0 ? <p>{also("No letter to an authority yet")}</p> : <table className="v-run-table"><thead><tr>{["Office", "Letters", "Handed in", "Receipts", "Answers", "Last contact"].map((name) => <th key={name}>{also(name)}</th>)}</tr></thead>
          <tbody>{data.offices.map((office) => <tr key={office.id}><th scope="row">{office.name}</th>{([["Letters", office.letters], ["Handed in", office.sent], ["Receipts", office.acknowledged], ["Answers", office.answered]] as const).map(([name, value]) => <td key={name} className="num" data-label={also(name)}>{number(value)}</td>)}<td data-label={also("Last contact")}>{date(office.last)}</td></tr>)}</tbody></table>}
        <h3>{also("Signatures for a summary")}</h3>
        <p><strong>{number(data.signatures.verified)}</strong> {also("checked signatures")}, {number(data.signatures.waiting)} {also("waiting to be checked")}</p>
        <p className="v-run-note">{also("Names and contacts of supporters are never part of a summary. Districts with fewer than ten signatures are not named.")}</p>
        {data.policy.byLocation && data.signatures.districts.length > 0 && <ByDistrict campaign={campaign} authorities={authorities} districts={data.signatures.districts} also={also} number={number} onWrite={onWrite} />}
        {data.policy.byLocation && places && <BySeat campaign={campaign} authorities={authorities} places={places} on={data.signatures.on} also={also} number={number} onWrite={onWrite} />}
        {places && places.individual.agreed > 0 && <><h4>{also("Letters of single supporters")}</h4><p>{number(places.individual.agreed)} {also("prepared by supporters themselves")}, {number(places.individual.handedIn)} {also("handed in, as they reported")}</p><p className="v-run-note">{also("A supporter who prepares a letter of their own agreed to hand it in themselves. VoiceUp does not show their letters here.")}</p></>}
      </section>
      <section aria-labelledby="engagement-next"><h3 id="engagement-next">{also("What comes next")}</h3>
        {data.next.length === 0 ? <p>{also("No follow-up is planned.")}</p> : <ul className="v-rows">{data.next.map((item) => <li key={item.id}><div><button type="button" className="vu-history-open" onClick={() => onOpenStage(undefined, item.id)}>{item.subject}</button><p>{item.office}, {date(item.on)}{item.late && <strong> ({also("overdue")})</strong>}</p>{item.note && <p>{item.note}</p>}</div></li>)}</ul>}
        <PolicyForm key={data.policy.revision} policy={data.policy} also={also} save={async (policy) => { await service.savePolicy(data.policy.revision, policy); await load(); }} reload={load} language={language} />
      </section>
    </div>
  </section>;
}

/** Signatures of a district beside the office of that district. Nothing is chosen or written by itself, and the campaign's own offices stay as they are. */
function ByDistrict({ campaign, authorities, districts, also, number, onWrite }: { campaign: Campaign; authorities: readonly AuthorityRule[]; districts: { name: string; count: number }[]; also: (english: string) => string; number: (value: number) => string; onWrite: (start: LetterStart) => void }) {
  return <><h4>{also("By district")}</h4><table className="v-run-table"><thead><tr>{["District", "Signatures", "District office"].map((name) => <th key={name}>{also(name)}</th>)}</tr></thead><tbody>{districts.map(({ name, count }) => {
    const office = officesOfState(campaign.state).find((item) => item.district?.toLowerCase() === name.toLowerCase()), listed = office && authorities.find((item) => item.id === office.id);
    return <tr key={name}><th scope="row">{name}</th><td className="num" data-label={also("Signatures")}>{number(count)}</td><td data-label={also("District office")}>{!office ? also("Not held") : listed ? <>{listed.name} <button type="button" className="v-quiet" onClick={() => onWrite({ authorityId: listed.id })}>{also("Write")}</button></> : <>{office.designation}, {office.district}<small>{also("Add it under Campaigns, Authorities first")}</small></>}</td></tr>; })}</tbody></table></>;
}

/** Signatures of a constituency beside its representative. What the official extents leave open is listed as open and belongs to nobody yet. */
function BySeat({ campaign, authorities, places, on, also, number, onWrite }: { campaign: Campaign; authorities: readonly AuthorityRule[]; places: SignaturePlaces; on: string; also: (english: string) => string; number: (value: number) => string; onWrite: (start: LetterStart) => void }) {
  const { seats, open } = useMemo(() => signaturesBySeat(places, campaign.state), [places, campaign.state]), listed = seats.filter((item) => authorities.some((rule) => rule.id === item.authorityId));
  if (!seats.length && !open.length) return null;
  return <><h4>{also("By Assembly constituency")}</h4>
    {seats.length > 0 && <table className="v-run-table"><thead><tr>{["Constituency", "Signatures", "Representative"].map((name) => <th key={name}>{also(name)}</th>)}</tr></thead><tbody>{seats.map((item) => <tr key={item.authorityId}><th scope="row">{item.seat.constituencyName}</th><td className="num" data-label={also("Signatures")}>{number(item.count)}</td>
      <td data-label={also("Representative")}>{item.seat.mlaName}{listed.includes(item) ? <> <button type="button" className="v-quiet" onClick={() => onWrite({ seats: [item], seatsOn: on })}>{also("Write")}</button></> : <small>{also("Add it under Campaigns, Authorities first")}</small>}</td></tr>)}</tbody></table>}
    {listed.length > 1 && <button type="button" className="secondary-button" onClick={() => onWrite({ seats: listed.slice(0, lettersAtOnce), seatsOn: on })}>{also("Write to these representatives")} ({number(Math.min(listed.length, lettersAtOnce))})</button>}
    {places.blocks.length > 0 && <p className="v-run-note">{also("A block is counted only for supporters who named no representative of their own.")}</p>}
    {open.length > 0 && <><p>{also("The constituency of these signatures is not settled:")}</p><ul>{open.map((item) => <li key={item.place}>{item.place}: {number(item.count)}{item.possible.length > 0 && ` (${also("possible")}: ${item.possible.join(", ")})`}</li>)}</ul></>}
  </>;
}

function PolicyForm({ policy, also, save, reload, language }: { policy: CommunicationPolicy; also: (english: string) => string; save: (policy: Omit<CommunicationPolicy, "revision">) => Promise<void>; reload: () => Promise<void>; language: string }) {
  const [form, setForm] = useState({ ...policy, steps: policy.milestones.join(" ") }), [busy, setBusy] = useState(false), [message, setMessage] = useState<{ bad: boolean; text: string }>();
  const set = (values: Partial<typeof form>) => { setMessage(undefined); setForm({ ...form, ...values }); };
  async function submit() {
    setBusy(true); setMessage(undefined);
    const { revision: _revision, steps, ...rest } = form;
    try { await save({ ...rest, milestones: steps.split(/[\s;]+/).map((part) => Number(part.replace(/,/g, ""))).filter((value) => Number.isInteger(value) && value > 0), everyDays: form.mode === "scheduled" ? form.everyDays : null, startsOn: form.mode === "scheduled" ? form.startsOn : null }); setMessage({ bad: false, text: also("The rules are saved.") }); }
    catch (error) { if (/policy_changed/.test(String(error))) await reload(); setMessage({ bad: true, text: also(engagementRefusal(error) ?? "") || problemSentence(problemOf(error), language) }); }
    finally { setBusy(false); }
  }
  const tick = (field: "secondPerson" | "byLocation", label: string) => <label className="check-row"><input type="checkbox" checked={form[field]} onChange={(event) => set({ [field]: event.target.checked })} />{also(label)}</label>;
  return <details className="vu-history-more"><summary>{also("How this campaign writes to authorities")}</summary>
    <form className="vu-policy" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <p className="v-run-note">{also("These rules remind and limit. They never send anything.")}</p>
      <label className="field"><span>{also("When to write")}</span><select value={form.mode} onChange={(event) => set({ mode: event.target.value as CommunicationPolicy["mode"] })}>
        {([["manual", "When somebody decides to"], ["consolidated", "One combined, approved submission"], ["milestone", "A summary at certain numbers of signatures"], ["scheduled", "A summary at regular times"]] as const).map(([id, name]) => <option key={id} value={id}>{also(name)}</option>)}</select></label>
      {form.mode === "milestone" && <label className="field"><span>{also("Numbers of signatures, separated by spaces")}</span><input required inputMode="numeric" value={form.steps} placeholder="1000 10000 100000" onChange={(event) => set({ steps: event.target.value })} /></label>}
      {form.mode === "scheduled" && <><label className="field"><span>{also("Every how many days")}</span><input type="number" required min={1} max={365} value={form.everyDays ?? ""} onChange={(event) => set({ everyDays: Number(event.target.value) || null })} /></label>
        <label className="field"><span>{also("Starting on")}</span><input type="date" required value={form.startsOn ?? ""} onChange={(event) => set({ startsOn: event.target.value || null })} /></label></>}
      <label className="field"><span>{also("Days between two letters to the same office")}</span><input type="number" required min={0} max={365} value={form.minimumDays} onChange={(event) => set({ minimumDays: Math.max(0, Number(event.target.value) || 0) })} /></label>
      {tick("secondPerson", "A second person must approve each letter")}{tick("byLocation", "Show signatures by district with the district office")}
      <p className="v-run-note">{also("Supporters hand in their own letters themselves. Nobody can approve, open or record one for them.")}</p>
      {message && <p role={message.bad ? "alert" : "status"} className={message.bad ? "error-message" : "success-message"}>{message.text}</p>}
      <button className="secondary-button" disabled={busy}>{also("Save rules")}</button>
    </form></details>;
}
