import { indiaDay } from "../../utils/indiaDay";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Plus } from "lucide-react";
import type { Campaign, Organization } from "../../types";
import { useTranslation } from "../../i18n";
import { phrase } from "../../i18n/phrases";
import { Facts, StatusText } from "../../design/kit";
import { RegisterFoot, useRegister } from "../../design/more";
import { Empty, Problem, problemOf, problemSentence, type ProblemKind } from "../../design/problem";
import { SectionTabs } from "../../ui/SectionTabs";
import {
  archiveFundBudget,
  createFundBudget,
  fetchFundServerState,
  formatInrFromPaise,
  inrInputToPaise,
  makeFundIdempotencyKey,
  paiseToInr,
  recordFundEntry,
  transitionFundEntry,
  type FundEntryKind,
  type FundEntryMode,
  type FundLedgerEntry,
  type FundServerState
} from "../../businessOs/fundLedgerClient";

interface FundModuleTabProps {
  organization: Organization;
  activeCampaign?: Campaign;
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

type Part = "budget" | "entries" | "check" | "history";
type Change = "approve" | "reconcile" | "unreconcile" | "void";
const kinds: Record<FundEntryKind, string> = { contribution: "Received", expenditure: "Spent" };
const modes: Record<FundEntryMode, string> = { bank: "Bank transfer", upi: "UPI", cash: "Cash", grant: "Grant", in_kind: "Goods or service" };
const states = { recorded: ["Written in", "wait"], approved: ["Approved", "brand"], reconciled: ["Matched to its record", "ok"], voided: ["Cancelled", "plain"] } as const;
const happened: Record<string, string> = {
  "budget.created": "Budget line added or changed", "budget.archived": "Budget line removed", "entry.recorded": "Entry written in",
  "entry.approve": "Entry approved", "entry.reconcile": "Entry matched to its record", "entry.unreconcile": "Match undone", "entry.void": "Entry cancelled"
};
const today = () => indiaDay();

/** The campaign's money book. Amounts are written in by the team; nothing here takes a payment. */
export function FundModuleTab({ organization, activeCampaign }: FundModuleTabProps) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const campaignId = activeCampaign?.id || "__workspace__";
  const [serverState, setServerState] = useState<FundServerState | null>(null);
  const [problem, setProblem] = useState<ProblemKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [part, setPart] = useState<Part>("budget");
  const [writing, setWriting] = useState(false);
  const [kind, setKind] = useState<FundEntryKind>("contribution");
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setServerState(await fetchFundServerState(campaignId));
      setProblem(null);
    } catch (failure) {
      setServerState(null);
      setProblem(problemOf(failure));
    }
  }, [campaignId]);
  const open = () => { setProblem(null); setServerState(null); return load(); };
  useEffect(() => { setServerState(null); setProblem(null); setError(""); setNotice(""); void load(); }, [load]);

  const budget = useMemo(() => {
    const spent = new Map<string, number>();
    for (const entry of serverState?.entries ?? []) {
      if (entry.status === "voided" || entry.kind !== "expenditure") continue;
      const key = entry.category.toLowerCase();
      spent.set(key, (spent.get(key) ?? 0) + entry.amountPaise);
    }
    return (serverState?.budgets ?? []).map((line) => {
      const actualPaise = spent.get(line.category.toLowerCase()) ?? 0;
      return { ...line, actualPaise, pct: line.plannedPaise > 0 ? Math.round((actualPaise / line.plannedPaise) * 100) : 0 };
    });
  }, [serverState]);
  const entries = useRegister(serverState?.entries ?? [], (entry) => entry.label);
  const events = useRegister(serverState?.auditEvents ?? [], (event) => event.action);

  /** Runs one change, says how it went, and shows the latest book. True when the change was kept. */
  async function change(run: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
      setNotice(say(done));
      await load();
      return true;
    } catch (failure) {
      const conflict = failure instanceof Error && failure.message.includes("fund_revision_conflict");
      setError(conflict ? say("Someone else changed this just now. The latest is shown below; check it and try again.") : `${say("Not saved.")} ${problemSentence(problemOf(failure), language)}`);
      if (conflict) await load();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addBudget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form), text = (name: string) => String(data.get(name) ?? "").trim();
    const plannedPaise = inrInputToPaise(text("amount")), category = text("category");
    if (!category || plannedPaise === null) { setError(say("Give the line a name and an amount in rupees, with at most two decimals.")); return; }
    if (await change(() => createFundBudget({ campaignId, category, plannedPaise, notes: text("notes"), idempotencyKey: makeFundIdempotencyKey("budget") }), "Budget line saved.")) form.reset();
  }
  async function addEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form), text = (name: string) => String(data.get(name) ?? "").trim();
    const amountPaise = inrInputToPaise(text("amount")), label = text("label");
    if (!label || amountPaise === null || amountPaise <= 0) { setError(say("Say what it was and give an amount above zero, with at most two decimals.")); return; }
    if (await change(() => recordFundEntry({
      campaignId, kind, category: text("category") || "General", label, partyName: text("party"), amountPaise, mode: text("mode") as FundEntryMode,
      reference: text("reference"), evidenceNote: text("evidence"), date: text("date") || today(), idempotencyKey: makeFundIdempotencyKey("entry")
    }), "Entry saved.")) form.reset();
  }
  const move = (entry: FundLedgerEntry, action: Change, reason?: string) =>
    change(() => transitionFundEntry({ campaignId, entryId: entry.id, action, expectedRevision: entry.revision, reason }), "Entry updated.").then((kept) => { if (kept) setCancelling(null); });

  function exportCsv() {
    if (!serverState) return;
    const header = ["Date", "Kind", "Category", "Description", "Party", "Mode", "Reference", "EvidenceNote", "AmountINR", "Status", "Settlement", "Revision", "VoidReason"];
    const rows = serverState.entries.map((e) =>
      [
        e.date,
        e.kind,
        e.category,
        e.label,
        e.partyName,
        e.mode,
        e.reference,
        e.evidenceNote,
        paiseToInr(e.amountPaise).toFixed(2),
        e.status,
        e.settlementState,
        e.revision,
        e.voidReason
      ].map(csvCell).join(",")
    );
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `voiceup-fund-ledger-${activeCampaign?.slug || organization.id || "workspace"}.csv`;
    document.body.append(a);
    try {
      a.click();
    } finally {
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  const summary = serverState?.summary, left = summary?.budgetVariancePaise ?? 0;
  const day = (value: string) => new Date(value).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "short", year: "numeric" });
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const status = (entry: FundLedgerEntry) => <StatusText tone={states[entry.status][1]}>{say(states[entry.status][0])}</StatusText>;
  const amount = (entry: FundLedgerEntry) => `${entry.kind === "expenditure" ? "−" : "+"} ${formatInrFromPaise(entry.amountPaise)}`;

  return (
    <section className="v-run" aria-labelledby="fund-title">
      <header className="v-run-head">
        <h1 id="fund-title">{say("Campaign money")}</h1>
        <p>{say("Every amount here is written in by your team. Online payments, identity checks and tax receipts are switched off.")}</p>
      </header>
      {error && <div className="error-message" role="alert">{error}</div>}
      {notice && <div className="success-message" role="status">{notice}</div>}
      {problem && <Problem kind={problem} title={say("The money book could not be opened")} onRetry={open} />}
      {!problem && !serverState && <p role="status">{say("Opening the money book…")}</p>}

      {summary && serverState && <>
        <Facts label={say("Campaign money")} items={[
          { label: say("In hand"), value: formatInrFromPaise(summary.netBalancePaise), note: `${number(summary.reconciledCount)} / ${number(summary.activeEntryCount)} ${say("entries matched to a bill or bank record")}` },
          { label: say("Received"), value: formatInrFromPaise(summary.contributionsPaise), note: say("written in by hand") },
          { label: say("Spent"), value: formatInrFromPaise(summary.expenditurePaise), note: `${formatInrFromPaise(Math.abs(left))} ${say(left < 0 ? "over the plan" : "left of the plan")}` },
          { label: say("Planned"), value: formatInrFromPaise(summary.plannedBudgetPaise), note: `${number(serverState.budgets.length)} ${say("budget lines")}` }
        ]} />
        <SectionTabs label={say("Parts of the money book")} activeTab={part} onChange={(next) => { setPart(next as Part); setWriting(false); setError(""); setNotice(""); }} tabs={[
          { id: "budget", label: say("Budget") }, { id: "entries", label: say("Money in and out") }, { id: "check", label: say("Approve and match") }, { id: "history", label: say("History") }
        ]} />

        {part === "budget" && <div className="v-run-part">
          <div className="v-run-bar"><button type="button" className="primary-button" aria-expanded={writing} onClick={() => setWriting(!writing)}><Plus size={16} aria-hidden="true" /> {say("Add a budget line")}</button></div>
          {writing && <form className="v-run-form" onSubmit={(event) => void addBudget(event)}>
            <label>{say("What it is for")}<input name="category" placeholder={say("Printing, travel, sound system")} required /></label>
            <label>{say("Amount (₹)")}<input name="amount" type="number" min="0" step="0.01" inputMode="decimal" required /></label>
            <label>{say("Note")}<input name="notes" placeholder={say("Optional")} /></label>
            <button type="submit" className="primary-button" disabled={busy}>{say("Add budget line")}</button>
          </form>}
          {budget.length === 0 ? <Empty title={say("No budget yet")}>{say("Add a line for each thing you expect to pay for. Spending with the same name is counted against it.")}</Empty> :
            <table className="v-run-table"><thead><tr><th>{say("What it is for")}</th><th>{say("Used")}</th><th className="num">{say("Spent")}</th><th className="num">{say("Planned")}</th><th className="num">{say("Left")}</th><th><span className="v-hide">{say("Remove")}</span></th></tr></thead>
              <tbody>{budget.map((line) => <tr key={line.id}>
                <th scope="row">{line.category}{line.notes && <small>{line.notes}</small>}</th>
                <td data-label={say("Used")}><span className="v-meter" data-over={line.pct > 100 || undefined}><i style={{ inlineSize: `${Math.min(100, line.pct)}%` }} /></span> {number(line.pct)}%</td>
                <td className="num" data-label={say("Spent")}>{formatInrFromPaise(line.actualPaise)}</td>
                <td className="num" data-label={say("Planned")}>{formatInrFromPaise(line.plannedPaise)}</td>
                <td className="num" data-label={say("Left")}>{formatInrFromPaise(line.plannedPaise - line.actualPaise)}</td>
                <td><button type="button" className="v-quiet" disabled={busy} aria-label={`${say("Remove")}: ${line.category}`} onClick={() => void change(() => archiveFundBudget(campaignId, line.id), "Budget line removed.")}>{say("Remove")}</button></td>
              </tr>)}</tbody></table>}
        </div>}

        {part === "entries" && <div className="v-run-part">
          <div className="v-run-bar"><button type="button" className="primary-button" aria-expanded={writing} onClick={() => setWriting(!writing)}><Plus size={16} aria-hidden="true" /> {say("Write in money received or spent")}</button></div>
          {writing && <form className="v-run-form" onSubmit={(event) => void addEntry(event)}>
            <label>{say("Kind")}<select value={kind} onChange={(event) => setKind(event.target.value as FundEntryKind)}><option value="contribution">{say("Received")}</option><option value="expenditure">{say("Spent")}</option></select></label>
            <label>{say("Amount (₹)")}<input name="amount" type="number" min="0.01" step="0.01" inputMode="decimal" required /></label>
            <label>{say("Date")}<input name="date" type="date" defaultValue={today()} /></label>
            <label>{say("What it was")}<input name="label" placeholder={say("Bill from the printer")} required /></label>
            <label>{say("Budget")}<input name="category" list="fund-budget-lines" placeholder={say("General")} /></label>
            <datalist id="fund-budget-lines">{serverState.budgets.map((line) => <option key={line.id} value={line.category} />)}</datalist>
            <label>{say("From or to")}<input name="party" placeholder={say("Person or shop")} /></label>
            <label>{say("How it was paid")}<select name="mode" defaultValue="bank">{(Object.keys(modes) as FundEntryMode[]).map((mode) => <option key={mode} value={mode}>{say(modes[mode])}</option>)}</select></label>
            <label>{say("Receipt or bank number")}<input name="reference" placeholder={say("Optional")} /></label>
            <label>{say("Bill or voucher")}<input name="evidence" placeholder={say("Where the bill is kept")} /></label>
            <button type="submit" className="primary-button" disabled={busy}>{say("Save entry")}</button>
          </form>}
          {serverState.entries.length === 0 ? <Empty title={say("Nothing written in yet")}>{say("Write in the first amount your campaign received or spent, with its bill or receipt number.")}</Empty> : <>
            <table className="v-run-table"><thead><tr><th>{say("Entry")}</th><th>{say("From or to")}</th><th>{say("How it was paid")}</th><th>{say("Status")}</th><th className="num">{say("Amount")}</th></tr></thead>
              <tbody>{entries.shown.map((entry) => <tr key={entry.id} data-off={entry.status === "voided" || undefined}>
                <th scope="row">{entry.label}<small>{[day(entry.date), entry.category, entry.evidenceNote].filter(Boolean).join(", ")}</small></th>
                <td data-label={say("From or to")}>{entry.partyName || "—"}</td>
                <td data-label={say("How it was paid")}>{say(modes[entry.mode])}{entry.reference && <small>{entry.reference}</small>}</td>
                <td data-label={say("Status")}>{status(entry)}{entry.voidReason && <small>{entry.voidReason}</small>}</td>
                <td className="num" data-label={say(kinds[entry.kind])}>{amount(entry)}</td>
              </tr>)}</tbody></table>
            <RegisterFoot register={entries} /></>}
        </div>}

        {part === "check" && <div className="v-run-part">
          {serverState.entries.length === 0 ? <Empty title={say("Nothing to check yet")} action={<button type="button" className="primary-button" onClick={() => { setPart("entries"); setWriting(true); }}>{say("Write in an entry")}</button>}>{say("Entries come here once they are written in under Money in and out.")}</Empty> : <>
            <div className="v-run-bar"><button type="button" className="secondary-button" onClick={exportCsv}><Download size={16} aria-hidden="true" /> {say("Download all entries (CSV)")}</button></div>
            <table className="v-run-table"><thead><tr><th>{say("Entry")}</th><th className="num">{say("Amount")}</th><th>{say("Status")}</th><th>{say("Next step")}</th></tr></thead>
              <tbody>{entries.shown.map((entry) => <tr key={entry.id} data-off={entry.status === "voided" || undefined}>
                <th scope="row">{entry.label}<small>{[day(entry.date), say(modes[entry.mode]), entry.reference].filter(Boolean).join(", ")}</small></th>
                <td className="num" data-label={say(kinds[entry.kind])}>{amount(entry)}</td>
                <td data-label={say("Status")}>{status(entry)}{entry.status !== "voided" && entry.settlementState !== "manually_reconciled" && <small>{say("Not matched to a bill or bank record yet")}</small>}</td>
                <td data-label={say("Next step")}>{entry.status === "voided" ? <span>{entry.voidReason || "—"}</span> : cancelling === entry.id ?
                  <form className="v-run-why" onSubmit={(event) => { event.preventDefault(); void move(entry, "void", String(new FormData(event.currentTarget).get("reason")).trim()); }}>
                    <label>{say("Why is it cancelled?")}<input name="reason" required pattern=".*\S.*" autoFocus /></label>
                    <button type="submit" className="secondary-button" disabled={busy}>{say("Cancel entry")}</button>
                    <button type="button" className="v-quiet" onClick={() => setCancelling(null)}>{say("Keep entry")}</button>
                  </form> :
                  <span className="v-run-ways">
                    {entry.status === "recorded" && <button type="button" className="secondary-button" disabled={busy} onClick={() => void move(entry, "approve")}>{say("Approve")}</button>}
                    {entry.status !== "reconciled" ? <button type="button" className="secondary-button" disabled={busy} onClick={() => void move(entry, "reconcile")}>{say("Mark as matched")}</button>
                      : <button type="button" className="v-quiet" disabled={busy} onClick={() => void move(entry, "unreconcile")}>{say("Undo the match")}</button>}
                    <button type="button" className="v-quiet" disabled={busy} aria-label={`${say("Cancel entry")}: ${entry.label}`} onClick={() => setCancelling(entry.id)}>{say("Cancel entry")}</button>
                  </span>}</td>
              </tr>)}</tbody></table>
            <RegisterFoot register={entries} /></>}
        </div>}

        {part === "history" && <div className="v-run-part">
          {serverState.auditEvents.length === 0 ? <Empty title={say("Nothing has happened yet")}>{say("Every change to the money book is kept here and cannot be edited.")}</Empty> : <>
            <p className="v-run-note">{say("Every change to the money book is kept here and cannot be edited.")}</p>
            <table className="v-run-table"><thead><tr><th>{say("What happened")}</th><th>{say("When")}</th><th>{say("Record number")}</th></tr></thead>
              <tbody>{events.shown.map((event) => <tr key={event.id}><th scope="row">{say(happened[event.action] ?? event.action)}</th><td data-label={say("When")}>{new Date(event.createdAt).toLocaleString(`${language}-IN`)}</td><td data-label={say("Record number")}>{event.entityId.slice(0, 8)}</td></tr>)}</tbody></table>
            <RegisterFoot register={events} /></>}
        </div>}
      </>}
    </section>
  );
}
