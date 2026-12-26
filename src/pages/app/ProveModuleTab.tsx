import { campaignFigures } from "../../metrics/campaignFigures";
import { HowCounted, WaysOfSigning } from "../../metrics/HowCounted";
import { indiaDay } from "../../utils/indiaDay";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Plus } from "lucide-react";
import type { AuditLogEntry, Campaign, ScanReviewItem, Signer } from "../../types";
import { useTranslation } from "../../i18n";
import { phrase } from "../../i18n/phrases";
import { Facts, StatusText } from "../../design/kit";
import { RegisterFoot, useRegister } from "../../design/more";
import { Empty, Problem, problemOf, problemSentence, type ProblemKind } from "../../design/problem";
import { SectionTabs } from "../../ui/SectionTabs";
import { formatInrFromPaise } from "../../businessOs/fundLedgerClient";
import {
  addProveEvidence,
  addProveMilestone,
  fetchProveServerState,
  verifyProveEvidence,
  type ProveEvidenceCategory,
  type ProveMilestoneStatus,
  type ProveServerState,
  type ProveVerificationState
} from "../../businessOs/proveEvidenceClient";

interface ProveModuleTabProps {
  activeCampaign?: Campaign;
  signers: Signer[];
  scanItems: ScanReviewItem[];
  auditLogs: AuditLogEntry[];
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

type Part = "figures" | "evidence" | "milestones" | "history";
const types: Record<ProveEvidenceCategory, string> = {
  field_scan: "Paper sheet", participation: "Signatures", consent: "Consent", financial: "Money", authority: "Letter to an authority", milestone: "Milestone", media: "Photo or news", other: "Something else"
};
const sure = { verified: ["Verified", "ok"], reported: ["Reported, not checked", "wait"], unverified: ["Not verified", "plain"], unavailable: ["Original not available", "bad"] } as const;
const steps = { planned: ["Not started", "plain"], in_progress: ["In progress", "brand"], evidence_submitted: ["Evidence handed in", "wait"], verified: ["Verified", "ok"], blocked: ["Stuck", "bad"] } as const;
const today = () => indiaDay();

/** What the campaign can show, and how sure each figure is. */
export function ProveModuleTab({ activeCampaign, signers, scanItems, auditLogs }: ProveModuleTabProps) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const campaignId = activeCampaign?.id || "__workspace__";
  const [part, setPart] = useState<Part>("figures");
  const [writing, setWriting] = useState(false);
  const [serverState, setServerState] = useState<ProveServerState | null>(null);
  const [problem, setProblem] = useState<ProblemKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      setServerState(await fetchProveServerState(campaignId));
      setProblem(null);
    } catch (failure) {
      setServerState(null);
      setProblem(problemOf(failure));
    }
  }, [campaignId]);
  const open = () => { setProblem(null); setServerState(null); return load(); };
  useEffect(() => { setServerState(null); setProblem(null); setError(""); setNotice(""); void load(); }, [load]);

  const campaignSigners = useMemo(
    () => (activeCampaign ? signers.filter((s) => s.campaignId === activeCampaign.id) : signers),
    [activeCampaign, signers]
  );
  const campaignScans = useMemo(
    () => (activeCampaign ? scanItems.filter((s) => s.campaignId === activeCampaign.id) : scanItems),
    [activeCampaign, scanItems]
  );
  const campaignAudits = useMemo(
    () => (activeCampaign ? auditLogs.filter((a) => !a.campaignId || a.campaignId === activeCampaign.id) : auditLogs),
    [activeCampaign, auditLogs]
  );

  const metrics = useMemo(() => {
    const { all, verified } = campaignFigures(campaignSigners, activeCampaign?.id);
    const screenOtp = campaignSigners.filter((s) => s.verificationMethod === "screen_otp").length;
    const paperApproved = campaignScans.filter((s) => s.status === "Approved").length;
    const paperPending = campaignScans.filter((s) => s.status === "Needs review").length;
    const phoneOwned = campaignSigners.filter((s) => s.phoneOwnershipVerified === true).length;
    return { total: all, verified, screenOtp, phoneOwned, paperApproved, paperPending };
  }, [campaignSigners, campaignScans, activeCampaign?.id]);

  const history = useMemo(() => {
    const rows: Array<{ id: string; at: string; title: string; detail: string }> = [];
    for (const log of campaignAudits) rows.push({ id: `audit-${log.id}`, at: log.createdAt || "", title: log.description || log.action, detail: log.actor || "" });
    for (const event of serverState?.fundAuditFeed ?? []) rows.push({ id: `fund-${event.id}`, at: event.createdAt, title: event.action, detail: phrase(language, "Money") });
    for (const item of serverState?.evidenceItems ?? []) rows.push({ id: `evidence-${item.id}`, at: item.createdAt, title: item.title, detail: `${phrase(language, "Evidence")}: ${phrase(language, sure[item.verificationState][0])}` });
    for (const signer of campaignSigners) rows.push({
      id: `signer-${signer.id}`, at: signer.signedAt || "", title: phrase(language, signer.status === "verified" ? "Verified signature" : "Signature"),
      detail: `${phrase(language, signer.source === "scan" ? "On paper" : "Online")}, ${phrase(language, signer.phoneOwnershipVerified ? "phone proved" : signer.emailOwnershipVerified ? "email proved" : "phone and email not proved")}`
    });
    return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }, [campaignAudits, campaignSigners, serverState, language]);
  const past = useRegister(history, (row) => `${row.title} ${row.detail}`);
  const evidence = useRegister(serverState?.evidenceItems ?? [], (item) => item.title);

  /** Runs one change, says how it went, and shows the latest register. True when the change was kept. */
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
      const conflict = failure instanceof Error && failure.message.includes("prove_revision_conflict");
      setError(conflict ? say("Someone else changed this just now. The latest is shown below; check it and try again.") : `${say("Not saved.")} ${problemSentence(problemOf(failure), language)}`);
      if (conflict) await load();
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function addEvidence(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form), text = (name: string) => String(data.get(name) ?? "").trim();
    if (!text("title")) { setError(say("Give it a name.")); return; }
    if (await change(() => addProveEvidence({
      campaignId, category: text("category") as ProveEvidenceCategory, title: text("title"), summary: text("summary"), sourceRef: text("source"),
      verificationState: text("state") as Exclude<ProveVerificationState, "verified">, evidenceDate: text("date") || today(), sha256Hash: text("hash")
    }), "Evidence saved.")) form.reset();
  }
  async function addMilestone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, data = new FormData(form), text = (name: string) => String(data.get(name) ?? "").trim();
    if (!text("title")) { setError(say("Give it a name.")); return; }
    if (await change(() => addProveMilestone({ campaignId, title: text("title"), targetLabel: text("target"), outcomeSummary: text("outcome"), status: text("status") as ProveMilestoneStatus, dueDate: text("due") || null }), "Milestone saved.")) form.reset();
  }

  function exportAuditCsv() {
    const header = ["Timestamp", "Source", "Action", "Summary", "CampaignId"];
    const rows = [
      ...campaignAudits.map((a) => [a.createdAt, "workspace_audit", a.action, a.description, a.campaignId || ""].map(csvCell).join(",")),
      ...(serverState?.fundAuditFeed ?? []).map((f) => [f.createdAt, "fund_ledger", f.action, f.entityType, campaignId].map(csvCell).join(","))
    ];
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `voiceup-audit-evidence-${activeCampaign?.slug || "workspace"}.csv`;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  const summary = serverState?.summary;
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const day = (value: string) => new Date(value).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "short", year: "numeric" });
  const figures: readonly (readonly [label: string, count: string, means: string])[] = [
    ["Everyone who signed, online or on paper", number(metrics.total), "Every record in this campaign, checked or not."],
    ["Verified signatures", number(metrics.verified), "Passed the check your campaign asks for."],
    ["Phone number proved", number(metrics.phoneOwned), "A code sent to the phone was typed back."],
    ["Code typed from the screen", number(metrics.screenOtp), "Shows a person was there. Does not show that the phone or email is theirs."],
    ["Paper sheets approved", number(metrics.paperApproved), "The photo of each sheet is kept privately and can be compared."],
    ["Paper sheets waiting", number(metrics.paperPending), "Not counted as verified until someone reviews them."],
    ...(summary ? [
      ["Money received", formatInrFromPaise(summary.fundContributionsPaise), "Written in by hand; sure only once matched to its record."],
      ["Money spent", formatInrFromPaise(summary.fundExpenditurePaise), "Written in by hand; sure only once matched to its record."]
    ] as const : [])
  ];
  const needsServer = part === "evidence" || part === "milestones";
  const closed = problem && <Problem kind={problem} title={say("The evidence register could not be opened")} onRetry={open} />;

  return (
    <section className="v-run" aria-labelledby="prove-title">
      <header className="v-run-head">
        <h1 id="prove-title">{say("Campaign evidence")}</h1>
        <p>{say("What you can show an authority or a journalist, and how sure each figure is.")}</p>
      </header>
      {error && <div className="error-message" role="alert">{error}</div>}
      {notice && <div className="success-message" role="status">{notice}</div>}

      <Facts label={say("Campaign evidence")} items={[
        { label: say("Verified signatures"), value: number(metrics.verified), note: `${number(metrics.total)} ${say("signatures in all")}` },
        { label: say("Paper sheets approved"), value: number(metrics.paperApproved), note: `${number(metrics.paperPending)} ${say("waiting for review")}` },
        ...(summary ? [
          { label: say("Verified evidence"), value: number(summary.verifiedEvidenceCount), note: `${number(summary.reportedEvidenceCount + summary.unverifiedEvidenceCount)} ${say("waiting to be verified")}` },
          { label: say("Money entries matched"), value: number(summary.fundReconciledCount) }
        ] : [])
      ]} />
      <SectionTabs label={say("Parts of the evidence")} activeTab={part} onChange={(next) => { setPart(next as Part); setWriting(false); setError(""); setNotice(""); }} tabs={[
        { id: "figures", label: say("Figures") }, { id: "evidence", label: say("Evidence") }, { id: "milestones", label: say("Milestones") }, { id: "history", label: say("History") }
      ]} />
      {needsServer && closed}
      {needsServer && !problem && !serverState && <p role="status">{say("Opening the evidence register…")}</p>}

      {part === "figures" && <div className="v-run-part">
        <table className="v-run-table"><thead><tr><th>{say("Figure")}</th><th className="num">{say("Count")}</th><th>{say("What it does and does not show")}</th></tr></thead>
          <tbody>{figures.map(([label, count, means]) => <tr key={label}><th scope="row">{say(label)}</th><td className="num" data-label={say("Count")}>{count}</td><td className="wide">{say(means)}</td></tr>)}</tbody></table>
        <WaysOfSigning signers={campaignSigners} campaignId={activeCampaign?.id} /><HowCounted />
        {closed}
      </div>}

      {part === "evidence" && serverState && <div className="v-run-part">
        <div className="v-run-bar"><button type="button" className="primary-button" aria-expanded={writing} onClick={() => setWriting(!writing)}><Plus size={16} aria-hidden="true" /> {say("Record evidence")}</button></div>
        {writing && <form className="v-run-form" onSubmit={(event) => void addEvidence(event)}>
          <label>{say("Name of the evidence")}<input name="title" placeholder={say("Letter received by the District Collector")} required /></label>
          <label>{say("Type of evidence")}<select name="category" defaultValue="authority">{(Object.keys(types) as ProveEvidenceCategory[]).map((type) => <option key={type} value={type}>{say(types[type])}</option>)}</select></label>
          <label>{say("How sure is it now?")}<select name="state" defaultValue="reported">{(["reported", "unverified", "unavailable"] as const).map((state) => <option key={state} value={state}>{say(sure[state][0])}</option>)}</select></label>
          <label>{say("Date")}<input name="date" type="date" defaultValue={today()} /></label>
          <label>{say("Where the original is")}<input name="source" placeholder={say("Link, receipt number or file place")} /></label>
          <label>{say("Short note")}<input name="summary" placeholder={say("Optional")} /></label>
          <label>{say("File fingerprint (SHA-256)")}<input name="hash" placeholder={say("Optional")} /></label>
          <button type="submit" className="primary-button" disabled={busy}>{say("Save evidence")}</button>
        </form>}
        {serverState.evidenceItems.length === 0 ? <Empty title={say("No evidence recorded yet")}>{say("Record a letter, a receipt, a photo or a news report, and say where the original is kept. Mark it as verified once someone has checked it.")}</Empty> : <>
          <table className="v-run-table"><thead><tr><th>{say("Evidence")}</th><th>{say("Original")}</th><th>{say("Status")}</th><th>{say("Next step")}</th></tr></thead>
            <tbody>{evidence.shown.map((item) => <tr key={item.id}>
              <th scope="row">{item.title}<small>{[day(item.evidenceDate), say(types[item.category]), item.summary].filter(Boolean).join(", ")}</small></th>
              <td data-label={say("Original")}>{item.sourceRef || "—"}{item.sha256Hash && <small>SHA-256{" "}{item.sha256Hash.slice(0, 12)}…</small>}</td>
              <td data-label={say("Status")}><StatusText tone={sure[item.verificationState][1]}>{say(sure[item.verificationState][0])}</StatusText></td>
              <td data-label={say("Next step")}>{item.verificationState !== "verified"
                ? <button type="button" className="secondary-button" disabled={busy} aria-label={`${say("Mark as verified")}: ${item.title}`} onClick={() => void change(() => verifyProveEvidence({ campaignId, evidenceId: item.id, expectedRevision: item.revision, targetState: "verified" }), "Evidence updated.")}>{say("Mark as verified")}</button>
                : <button type="button" className="v-quiet" disabled={busy} aria-label={`${say("Take back")}: ${item.title}`} onClick={() => void change(() => verifyProveEvidence({ campaignId, evidenceId: item.id, expectedRevision: item.revision, targetState: "reported" }), "Evidence updated.")}>{say("Take back")}</button>}</td>
            </tr>)}</tbody></table>
          <RegisterFoot register={evidence} /></>}
      </div>}

      {part === "milestones" && serverState && <div className="v-run-part">
        <div className="v-run-bar"><button type="button" className="primary-button" aria-expanded={writing} onClick={() => setWriting(!writing)}><Plus size={16} aria-hidden="true" /> {say("Add a milestone")}</button></div>
        {writing && <form className="v-run-form" onSubmit={(event) => void addMilestone(event)}>
          <label>{say("What should be reached")}<input name="title" placeholder={say("Hand the petition to the Collector")} required /></label>
          <label>{say("Target")}<input name="target" placeholder={say("1,000 verified signatures")} /></label>
          <label>{say("By when")}<input name="due" type="date" /></label>
          <label>{say("Status")}<select name="status" defaultValue="planned">{(Object.keys(steps) as ProveMilestoneStatus[]).map((step) => <option key={step} value={step}>{say(steps[step][0])}</option>)}</select></label>
          <label>{say("What came of it")}<input name="outcome" placeholder={say("Only what really happened")} /></label>
          <button type="submit" className="primary-button" disabled={busy}>{say("Save milestone")}</button>
        </form>}
        {serverState.milestones.length === 0 ? <Empty title={say("No milestones yet")}>{say("Set the points your campaign wants to reach, with a date. Say what came of each one here.")}</Empty> :
          <table className="v-run-table"><thead><tr><th>{say("Milestone")}</th><th>{say("By when")}</th><th>{say("Status")}</th><th>{say("What came of it")}</th></tr></thead>
            <tbody>{serverState.milestones.map((item) => <tr key={item.id}>
              <th scope="row">{item.title}{item.targetLabel && <small>{item.targetLabel}</small>}</th>
              <td data-label={say("By when")}>{item.dueDate ? day(item.dueDate) : "—"}</td>
              <td data-label={say("Status")}><StatusText tone={steps[item.status][1]}>{say(steps[item.status][0])}</StatusText></td>
              <td data-label={say("What came of it")}>{item.outcomeSummary || "—"}</td>
            </tr>)}</tbody></table>}
      </div>}

      {part === "history" && <div className="v-run-part">
        <div className="v-run-bar">
          <label className="v-find"><span>{say("Find in the history")}</span><input type="search" value={past.query} onChange={(event) => past.setQuery(event.target.value)} /></label>
          <button type="button" className="secondary-button" disabled={campaignAudits.length === 0 && (serverState?.fundAuditFeed.length ?? 0) === 0} onClick={exportAuditCsv}><Download size={16} aria-hidden="true" /> {say("Download the audit record (CSV)")}</button>
        </div>
        {history.length === 0 ? <Empty title={say("Nothing has happened yet")}>{say("Signatures, evidence, money and changes to the campaign appear here as they happen.")}</Empty>
          : past.total === 0 ? <Empty title={say("Nothing found")}>{say("Try a shorter word, or clear the search to see everything.")}</Empty> : <>
          <table className="v-run-table"><thead><tr><th>{say("What happened")}</th><th>{say("When")}</th></tr></thead>
            <tbody>{past.shown.map((row) => <tr key={row.id}><th scope="row">{row.title}<small>{row.detail}</small></th><td data-label={say("When")}>{row.at ? new Date(row.at).toLocaleString(`${language}-IN`) : say("Time not known")}</td></tr>)}</tbody></table>
          <RegisterFoot register={past} /></>}
      </div>}
    </section>
  );
}
