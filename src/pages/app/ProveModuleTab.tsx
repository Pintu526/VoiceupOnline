import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, Download, FileCheck2, Flag, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import type { AuditLogEntry, Campaign, ScanReviewItem, Signer } from "../../types";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";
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

export function ProveModuleTab({ activeCampaign, signers, scanItems, auditLogs }: ProveModuleTabProps) {
  const campaignId = activeCampaign?.id || "__workspace__";
  const [subTab, setSubTab] = useState<"evidence" | "registry" | "milestones" | "timeline" | "audit">("evidence");
  const [query, setQuery] = useState("");
  const [serverState, setServerState] = useState<ProveServerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Evidence Registry form
  const [evCategory, setEvCategory] = useState<ProveEvidenceCategory>("field_scan");
  const [evTitle, setEvTitle] = useState("");
  const [evSummary, setEvSummary] = useState("");
  const [evSource, setEvSource] = useState("");
  const [evHash, setEvHash] = useState("");
  const [evState, setEvState] = useState<Exclude<ProveVerificationState, "verified">>("reported");
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Milestone form
  const [mTitle, setMTitle] = useState("");
  const [mTarget, setMTarget] = useState("");
  const [mOutcome, setMOutcome] = useState("");
  const [mStatus, setMStatus] = useState<ProveMilestoneStatus>("planned");
  const [mDue, setMDue] = useState("");

  const loadServer = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await fetchProveServerState(campaignId);
      setServerState(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "prove_load_failed";
      setError(
        msg.includes("prove_access_denied")
          ? "You do not have permission to manage this campaign's evidence registry."
          : "Server evidence registry is temporarily unavailable. Live participation counts remain shown below."
      );
      setServerState(null);
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void loadServer();
  }, [loadServer]);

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
    const verified = campaignSigners.filter((s) => s.status === "verified").length;
    const screenOtp = campaignSigners.filter((s) => s.verificationMethod === "screen_otp").length;
    const paperApproved = campaignScans.filter((s) => s.status === "Approved").length;
    const paperPending = campaignScans.filter((s) => s.status === "Needs review").length;
    const phoneOwned = campaignSigners.filter((s) => s.phoneOwnershipVerified === true).length;
    return { total: campaignSigners.length, verified, screenOtp, phoneOwned, paperApproved, paperPending };
  }, [campaignSigners, campaignScans]);

  const timeline = useMemo(() => {
    const items: Array<{ id: string; at: string; kind: string; title: string; detail: string }> = [];
    for (const log of campaignAudits) {
      items.push({
        id: `audit-${log.id}`,
        at: log.createdAt || "",
        kind: "audit",
        title: log.action,
        detail: log.description || ""
      });
    }
    for (const ev of serverState?.fundAuditFeed ?? []) {
      items.push({
        id: `fund-${ev.id}`,
        at: ev.createdAt,
        kind: "fund",
        title: ev.action,
        detail: `Fund ${ev.entityType} ledger event`
      });
    }
    for (const ev of serverState?.evidenceItems ?? []) {
      items.push({
        id: `ev-${ev.id}`,
        at: ev.createdAt,
        kind: `evidence:${ev.verificationState}`,
        title: ev.title,
        detail: `${ev.category} · ${ev.sourceRef || "No external reference"}`
      });
    }
    for (const s of campaignSigners) {
      items.push({
        id: `signer-${s.id}`,
        at: s.signedAt || "",
        kind: s.source === "scan" ? "paper" : "digital",
        title: s.status === "verified" ? "Verified participation recorded" : "Participation recorded",
        detail: `${s.source === "scan" ? "Paper scan" : "Online"} · Method: ${s.verificationMethod || "standard"} · Ownership verified: ${s.phoneOwnershipVerified ? "phone" : s.emailOwnershipVerified ? "email" : "none"}`
      });
    }
    return items
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .filter((item) => {
        if (!query.trim()) return true;
        const q = query.trim().toLowerCase();
        return item.title.toLowerCase().includes(q) || item.detail.toLowerCase().includes(q) || item.kind.toLowerCase().includes(q);
      })
      .slice(0, 120);
  }, [campaignAudits, campaignSigners, serverState, query]);

  async function handleAddEvidence(event: React.FormEvent) {
    event.preventDefault();
    if (!evTitle.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await addProveEvidence({
        campaignId,
        category: evCategory,
        title: evTitle.trim(),
        summary: evSummary.trim(),
        sourceRef: evSource.trim(),
        verificationState: evState,
        evidenceDate: evDate || new Date().toISOString().slice(0, 10),
        sha256Hash: evHash.trim()
      });
      setEvTitle("");
      setEvSummary("");
      setEvSource("");
      setEvHash("");
      setNotice("Evidence item recorded on server registry.");
      await loadServer();
    } catch (err) {
      setError(err instanceof Error ? `Could not save evidence (${err.message}).` : "Could not save evidence.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEvidence(id: string, revision: number, targetState: "verified" | "reported" | "unverified") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await verifyProveEvidence({ campaignId, evidenceId: id, expectedRevision: revision, targetState });
      setNotice(`Evidence marked ${targetState}.`);
      await loadServer();
    } catch (err) {
      setError(err instanceof Error ? `Could not update evidence (${err.message}).` : "Could not update evidence.");
      await loadServer();
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMilestone(event: React.FormEvent) {
    event.preventDefault();
    if (!mTitle.trim()) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await addProveMilestone({
        campaignId,
        title: mTitle.trim(),
        targetLabel: mTarget.trim(),
        outcomeSummary: mOutcome.trim(),
        status: mStatus,
        dueDate: mDue || null
      });
      setMTitle("");
      setMTarget("");
      setMOutcome("");
      setMDue("");
      setNotice("Milestone saved to server registry.");
      await loadServer();
    } catch (err) {
      setError(err instanceof Error ? `Could not save milestone (${err.message}).` : "Could not save milestone.");
    } finally {
      setBusy(false);
    }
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

  return (
    <section className="page-stack" aria-label="Prove evidence and audit" style={{ minWidth: 0, maxWidth: "100%", overflowX: "hidden" }}>
      {error && <div className="error-message" role="alert">{error}</div>}
      {notice && <div className="success-message" role="status">{notice}</div>}

      <div className="metric-grid">
        <MetricCard icon={<ShieldCheck size={18} />} label="Verified Participation" value={metrics.verified} detail={`${metrics.total} total supporter records`} />
        <MetricCard icon={<FileCheck2 size={18} />} label="Evidence Registry (Verified)" value={serverState?.summary.verifiedEvidenceCount ?? 0} detail={`${serverState?.summary.reportedEvidenceCount ?? 0} reported · ${serverState?.summary.unverifiedEvidenceCount ?? 0} unverified`} />
        <MetricCard icon={<Flag size={18} />} label="Milestones &amp; Outcomes" value={serverState?.summary.milestoneCount ?? 0} detail={`Paper approved: ${metrics.paperApproved} · Pending: ${metrics.paperPending}`} />
        <MetricCard icon={<Clock size={18} />} label="Reconciled Fund Entries" value={serverState?.summary.fundReconciledCount ?? 0} detail={`Contrib: ${formatInrFromPaise(serverState?.summary.fundContributionsPaise ?? 0)} · Spend: ${formatInrFromPaise(serverState?.summary.fundExpenditurePaise ?? 0)}`} />
      </div>

      <div className="button-row" role="tablist" aria-label="Prove sections" style={{ flexWrap: "wrap" }}>
        <button type="button" role="tab" aria-selected={subTab === "evidence"} className={subTab === "evidence" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("evidence")}>Overview</button>
        <button type="button" role="tab" aria-selected={subTab === "registry"} className={subTab === "registry" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("registry")}>Evidence Registry</button>
        <button type="button" role="tab" aria-selected={subTab === "milestones"} className={subTab === "milestones" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("milestones")}>Milestones</button>
        <button type="button" role="tab" aria-selected={subTab === "timeline"} className={subTab === "timeline" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("timeline")}>Timeline</button>
        <button type="button" role="tab" aria-selected={subTab === "audit"} className={subTab === "audit" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("audit")}>Audit</button>
        <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => void loadServer()}><RefreshCw size={15} /> Refresh</button>
      </div>

      {subTab === "evidence" && (
        <Panel title="Campaign Evidence &amp; Integrity Summary" icon={<FileCheck2 size={18} />}>
          <p className="field-hint">
            Verified, reported, and unverified evidence are strictly separated. Personal contact details are masked in exports.
          </p>
          <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <table className="data-table">
              <thead><tr><th>Evidence Class</th><th>Count</th><th>Integrity Standard</th></tr></thead>
              <tbody>
                <tr><td>Total recorded supporters</td><td>{metrics.total}</td><td>Active campaign scope</td></tr>
                <tr><td>Status = verified</td><td>{metrics.verified}</td><td>Server-committed status</td></tr>
                <tr><td>Screen OTP submissions</td><td>{metrics.screenOtp}</td><td>Does NOT assert phone/email ownership</td></tr>
                <tr><td>Verified phone ownership</td><td>{metrics.phoneOwned}</td><td>Cryptographic OTP ownership only</td></tr>
                <tr><td>Approved paper scan rows</td><td>{metrics.paperApproved}</td><td>Private storage SHA-256 retained</td></tr>
                <tr><td>Pending paper scan rows</td><td>{metrics.paperPending}</td><td>Excluded from verified counts</td></tr>
                <tr><td>Financial ledger (contributions)</td><td>{formatInrFromPaise(serverState?.summary.fundContributionsPaise ?? 0)}</td><td>Linked PostgreSQL paise ledger (manual/unverified unless reconciled)</td></tr>
                <tr><td>Financial ledger (expenditure)</td><td>{formatInrFromPaise(serverState?.summary.fundExpenditurePaise ?? 0)}</td><td>{serverState?.summary.fundReconciledCount ?? 0} entries manually reconciled</td></tr>
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {subTab === "registry" && (
        <Panel title="Authoritative Evidence Registry (PostgreSQL)" icon={<CheckCircle2 size={18} />}>
          <form className="form-grid" onSubmit={(e) => void handleAddEvidence(e)}>
            <label>Category
              <select value={evCategory} onChange={(e) => setEvCategory(e.target.value as ProveEvidenceCategory)}>
                <option value="field_scan">Field scan</option>
                <option value="participation">Participation</option>
                <option value="consent">Consent</option>
                <option value="financial">Financial</option>
                <option value="authority">Authority submission</option>
                <option value="milestone">Milestone</option>
                <option value="media">Media</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>Title<input value={evTitle} onChange={(e) => setEvTitle(e.target.value)} placeholder="e.g. Khordha batch archive verified" required /></label>
            <label>Initial state
              <select value={evState} onChange={(e) => setEvState(e.target.value as Exclude<ProveVerificationState, "verified">)}>
                <option value="reported">Reported</option>
                <option value="unverified">Unverified</option>
                <option value="unavailable">Unavailable</option>
              </select>
            </label>
            <label>Date<input type="date" value={evDate} onChange={(e) => setEvDate(e.target.value)} /></label>
            <label>Source reference / URL<input value={evSource} onChange={(e) => setEvSource(e.target.value)} placeholder="Storage path, receipt # or official URL" /></label>
            <label>SHA-256 hash (optional)<input value={evHash} onChange={(e) => setEvHash(e.target.value)} placeholder="Digest for tamper check" /></label>
            <label>Summary<input value={evSummary} onChange={(e) => setEvSummary(e.target.value)} placeholder="Short provenance note" /></label>
            <div className="button-row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="primary-button" disabled={busy}><Plus size={16} /> Record evidence</button>
            </div>
          </form>
          {(serverState?.evidenceItems.length ?? 0) === 0 ? (
            <p className="field-hint">No server evidence items recorded yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Date</th><th>Category</th><th>Title</th><th>State</th><th>Reference</th><th>Actions</th></tr></thead>
                <tbody>
                  {serverState?.evidenceItems.map((ev) => (
                    <tr key={ev.id}>
                      <td>{ev.evidenceDate}</td>
                      <td>{ev.category}</td>
                      <td><strong>{ev.title}</strong>{ev.summary ? <small style={{ display: "block" }}>{ev.summary}</small> : null}</td>
                      <td>{ev.verificationState} (r{ev.revision})</td>
                      <td>{ev.sourceRef || "—"}{ev.sha256Hash ? <small style={{ display: "block" }}><code>{ev.sha256Hash.slice(0, 12)}…</code></small> : null}</td>
                      <td>
                        <div className="button-row" style={{ gap: 6 }}>
                          {ev.verificationState !== "verified" && (
                            <button type="button" className="primary-button" disabled={busy} onClick={() => void handleVerifyEvidence(ev.id, ev.revision, "verified")}>Verify</button>
                          )}
                          {ev.verificationState === "verified" && (
                            <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleVerifyEvidence(ev.id, ev.revision, "reported")}>Revert</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {subTab === "milestones" && (
        <Panel title="Campaign Milestones &amp; Impact Outcomes" icon={<Flag size={18} />}>
          <form className="form-grid" onSubmit={(e) => void handleAddMilestone(e)}>
            <label>Milestone title<input value={mTitle} onChange={(e) => setMTitle(e.target.value)} placeholder="e.g. Submit district petition dossier" required /></label>
            <label>Target<input value={mTarget} onChange={(e) => setMTarget(e.target.value)} placeholder="e.g. 1,000 verified signatures" /></label>
            <label>Status
              <select value={mStatus} onChange={(e) => setMStatus(e.target.value as ProveMilestoneStatus)}>
                <option value="planned">Planned</option>
                <option value="in_progress">In progress</option>
                <option value="evidence_submitted">Evidence submitted</option>
                <option value="verified">Verified</option>
                <option value="blocked">Blocked</option>
              </select>
            </label>
            <label>Due date<input type="date" value={mDue} onChange={(e) => setMDue(e.target.value)} /></label>
            <label>Outcome summary<input value={mOutcome} onChange={(e) => setMOutcome(e.target.value)} placeholder="Measured outcome (never fabricated)" /></label>
            <div className="button-row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="primary-button" disabled={busy}><Plus size={16} /> Add milestone</button>
            </div>
          </form>
          {(serverState?.milestones.length ?? 0) === 0 ? (
            <p className="field-hint">No milestones recorded yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Title</th><th>Target</th><th>Status</th><th>Due</th><th>Outcome</th></tr></thead>
                <tbody>
                  {serverState?.milestones.map((m) => (
                    <tr key={m.id}>
                      <td><strong>{m.title}</strong></td>
                      <td>{m.targetLabel || "—"}</td>
                      <td>{m.status}</td>
                      <td>{m.dueDate || "—"}</td>
                      <td>{m.outcomeSummary || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {subTab === "timeline" && (
        <Panel title="Unified Cross-Module Activity Timeline" icon={<Clock size={18} />}>
          <label>
            Filter timeline
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search audit, fund, evidence, digital, paper" />
          </label>
          {timeline.length === 0 ? (
            <p className="field-hint">No matching timeline events recorded yet.</p>
          ) : (
            <ul className="page-stack" style={{ listStyle: "none", padding: 0, marginTop: "12px" }}>
              {timeline.map((item) => (
                <li key={item.id} className="panel">
                  <strong>{item.title}</strong> · <small>{item.kind}</small> · <small>{item.at ? new Date(item.at).toLocaleString() : "Timestamp unavailable"}</small>
                  {item.detail && <p style={{ margin: "4px 0 0" }}>{item.detail}</p>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {subTab === "audit" && (
        <Panel title="Authorized Audit Log &amp; Cross-Module Export" icon={<ShieldCheck size={18} />}>
          <div className="button-row" style={{ marginBottom: "12px" }}>
            <button
              type="button"
              className="secondary-button"
              disabled={campaignAudits.length === 0 && (serverState?.fundAuditFeed.length ?? 0) === 0}
              onClick={exportAuditCsv}
            >
              <Download size={16} /> Export Audit CSV
            </button>
          </div>
          {campaignAudits.length === 0 && (serverState?.fundAuditFeed.length ?? 0) === 0 ? (
            <p className="field-hint">No audit entries visible in this workspace scope yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Time</th><th>Source</th><th>Action</th><th>Summary</th></tr></thead>
                <tbody>
                  {(serverState?.fundAuditFeed ?? []).slice(0, 50).map((f) => (
                    <tr key={`fund-${f.id}`}>
                      <td>{new Date(f.createdAt).toLocaleString()}</td>
                      <td>Fund ledger</td>
                      <td>{f.action}</td>
                      <td>{f.entityType}</td>
                    </tr>
                  ))}
                  {campaignAudits.slice(0, 100).map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "—"}</td>
                      <td>Workspace audit</td>
                      <td>{entry.action}</td>
                      <td>{entry.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </section>
  );
}
