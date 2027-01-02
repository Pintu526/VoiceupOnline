import { useRef, useState } from "react";
import { engagementRefusal, type AuthorityCommunication, type AuthorityCommunications, type EngagementAction, type EngagementOverview } from "../businessOs/authorityCommunications";
import { problemOf, problemSentence } from "../design/problem";
import type { AuthorityRule, Campaign } from "../types";
import { engagementPhrase, outcomes } from "./engagementWords";
import { readSelection } from "./selection";

const steps: { action: EngagementAction; title: string; when: (letter: AuthorityCommunication) => boolean }[] = [
  { action: "request_approval", title: "Ask for approval", when: (l) => l.stage === "draft" },
  { action: "decline_approval", title: "Send back to the writer", when: (l) => l.stage === "awaiting_approval" },
  { action: "acknowledge", title: "Record the office's receipt", when: (l) => !l.closedOn && ["recorded_manually", "submitted_to_provider", "delivered"].includes(l.status) },
  { action: "set_reference", title: "Record a reference number", when: (l) => !l.closedOn && ["recorded_manually", "submitted_to_provider", "delivered"].includes(l.status) },
  { action: "add_evidence", title: "Add evidence", when: (l) => l.status !== "withdrawn" && l.status !== "draft" },
  { action: "escalate", title: "Take it to a higher office", when: (l) => !l.closedOn && !["draft", "withdrawn"].includes(l.status) },
  { action: "assign", title: "Choose who looks after it", when: (l) => l.status !== "withdrawn" },
  { action: "close", title: "Close this letter", when: (l) => !l.closedOn && !["draft", "withdrawn"].includes(l.status) },
  { action: "reopen", title: "Open it again", when: (l) => Boolean(l.closedOn) }
];

/** What can be done with one letter after it was written. Every step is a record of what a person knows; none of them sends anything. */
export function LetterSteps({ letter, campaign, authorities, team, service, language, today, onDone }: {
  letter: AuthorityCommunication; campaign: Campaign; authorities: readonly AuthorityRule[]; team: EngagementOverview["team"]; service: AuthorityCommunications; language: string; today: string; onDone: () => Promise<void>;
}) {
  const also = (english: string) => engagementPhrase(language, english);
  const [open, setOpen] = useState<EngagementAction>(), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const [form, setForm] = useState({ on: today, reference: "", documentId: "", link: "", note: "", authorityId: "", outcome: "accepted", person: "" }), request = useRef("");
  if (!letter.stage) return null; // the server does not know these steps yet
  const set = (values: Partial<typeof form>) => { request.current = ""; setForm({ ...form, ...values }); };
  // The office that the campaign planned as the next one is suggested, and can be changed.
  const planned = readSelection(campaign, authorities).later.find((id) => id !== letter.authorityId && authorities.some((item) => item.id === id)) ?? "";
  const begin = (action: EngagementAction) => { request.current = ""; setProblem(""); setOpen(open === action ? undefined : action); setForm({ on: today, reference: "", documentId: "", link: "", note: "", authorityId: action === "escalate" ? planned : "", outcome: "accepted", person: letter.assignedTo ?? "" }); };
  async function save() {
    if (!open) return;
    setBusy(true); setProblem(""); request.current ||= crypto.randomUUID();
    const { on, reference, documentId, link, note, authorityId, outcome, person } = form, evidence = { documentId, link: link.trim(), note };
    const input = { request_approval: { note }, decline_approval: { note }, acknowledge: { on, reference, ...evidence }, set_reference: { reference, note }, add_evidence: evidence, escalate: { on, authorityId, note }, assign: { person }, close: { on, outcome, note }, reopen: { note }, link_summary: {} }[open];
    try { await service.advance(open, letter.id, letter.revision, input, request.current); request.current = ""; setOpen(undefined); await onDone(); }
    catch (error) {
      if (engagementRefusal(error)) request.current = "";
      setProblem(also(engagementRefusal(error) ?? "") || problemSentence(problemOf(error), language));
      if (/communication_changed/.test(error instanceof Error ? error.message : "")) await onDone();
    } finally { setBusy(false); }
  }
  const documents = campaign.campaignMedia ?? [], has = (...actions: EngagementAction[]) => open !== undefined && actions.includes(open);
  const text = (field: "reference" | "link" | "note", label: string, needed = false) => <label className="field"><span>{also(label)}</span><input value={form[field]} required={needed} maxLength={field === "reference" ? 200 : 500} type={field === "link" ? "url" : "text"} onChange={(event) => set({ [field]: event.target.value })} /></label>;
  return <div className="vu-steps">
    <div className="v-run-ways">{steps.filter((step) => step.when(letter)).map((step) => <button key={step.action} type="button" className="secondary-button" aria-expanded={open === step.action} onClick={() => begin(step.action)}>{also(step.title)}</button>)}</div>
    {open && <form className="vu-history-step" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <h3>{also(steps.find((step) => step.action === open)!.title)}</h3>
      {has("acknowledge") && <p className="v-run-note">{also("A receipt needs a number or a piece of evidence. Without one, VoiceUp does not show that the office received it.")}</p>}
      {has("acknowledge", "escalate", "close") && <label className="field"><span>{also(open === "acknowledge" ? "Receipt given on" : "Day")}</span><input type="date" required max={today} min={open === "acknowledge" ? letter.sentOn ?? undefined : undefined} value={form.on} onChange={(event) => set({ on: event.target.value })} /></label>}
      {has("acknowledge", "set_reference") && text("reference", "Diary, docket or portal number", open === "set_reference")}
      {has("acknowledge", "add_evidence") && <>
        {documents.length > 0 && <label className="field"><span>{also("Document of this campaign")}</span><select value={form.documentId} onChange={(event) => set({ documentId: event.target.value })}><option value="">{also("None")}</option>{documents.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}</select></label>}
        {text("link", "Or the web address where the original is kept")}
        <p className="v-run-note">{also("Documents of a campaign can be public. Do not add a page with somebody's private details there.")}</p></>}
      {has("escalate") && <label className="field"><span>{also("Higher office")}</span><select required value={form.authorityId} onChange={(event) => set({ authorityId: event.target.value })}><option value="">{also("Choose an office")}</option>
        {authorities.filter((item) => item.name.trim() && item.name !== "New Authority" && item.id !== letter.authorityId).map((item) => <option key={item.id} value={item.id}>{item.name}{item.id === planned ? ` (${also("planned")})` : ""}</option>)}</select></label>}
      {has("close") && <label className="field"><span>{also("Result")}</span><select value={form.outcome} onChange={(event) => set({ outcome: event.target.value })}>{outcomes.map(([id, name]) => <option key={id} value={id}>{also(name)}</option>)}</select></label>}
      {has("assign") && <label className="field"><span>{also("Looked after by")}</span><select value={form.person} onChange={(event) => set({ person: event.target.value })}><option value="">{also("Nobody yet")}</option>{team.map((item) => <option key={item.id} value={item.id}>{item.you ? `${also("You")} (${item.name})` : item.name}</option>)}</select></label>}
      {!has("assign") && text("note", open === "decline_approval" ? "Reason or note" : "Note (optional)", open === "decline_approval")}
      {problem && <p role="alert" className="error-message">{problem}</p>}
      <div className="v-run-ways"><button className="primary-button" disabled={busy}>{also("Save")}</button><button type="button" className="v-quiet" onClick={() => setOpen(undefined)}>{also("Cancel")}</button></div>
    </form>}
  </div>;
}
