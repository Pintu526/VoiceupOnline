import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, Download, History, Plus, Receipt, RefreshCw, Scale, Trash2, Wallet } from "lucide-react";
import type { Campaign, Organization } from "../../types";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";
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

export function FundModuleTab({ organization, activeCampaign }: FundModuleTabProps) {
  const campaignId = activeCampaign?.id || "__workspace__";
  const [serverState, setServerState] = useState<FundServerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [subTab, setSubTab] = useState<"budget" | "entries" | "reconciliation" | "audit">("budget");

  const [bCat, setBCat] = useState("");
  const [bPlanned, setBPlanned] = useState("");
  const [bNotes, setBNotes] = useState("");

  const [eKind, setEKind] = useState<FundEntryKind>("contribution");
  const [eCategory, setECategory] = useState("General");
  const [eLabel, setELabel] = useState("");
  const [eParty, setEParty] = useState("");
  const [eAmount, setEAmount] = useState("");
  const [eMode, setEMode] = useState<FundEntryMode>("bank");
  const [eRef, setERef] = useState("");
  const [eEvidence, setEEvidence] = useState("");
  const [eDate, setEDate] = useState(() => new Date().toISOString().slice(0, 10));

  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await fetchFundServerState(campaignId);
      setServerState(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "fund_load_failed";
      setError(
        msg.includes("fund_access_denied")
          ? "You do not have permission to view or manage this campaign's financial ledger."
          : "Server financial ledger could not be loaded. Retry when the service is available."
      );
      setServerState(null);
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  const budgetVsActual = useMemo(() => {
    if (!serverState) return [];
    const spendByCat = new Map<string, number>();
    for (const entry of serverState.entries) {
      if (entry.status === "voided" || entry.kind !== "expenditure") continue;
      const key = entry.category.toLowerCase();
      spendByCat.set(key, (spendByCat.get(key) ?? 0) + entry.amountPaise);
    }
    return serverState.budgets.map((b) => {
      const actualPaise = spendByCat.get(b.category.toLowerCase()) ?? 0;
      const pct = b.plannedPaise > 0 ? Math.min(100, Math.round((actualPaise / b.plannedPaise) * 100)) : 0;
      return { ...b, actualPaise, remainingPaise: b.plannedPaise - actualPaise, pct };
    });
  }, [serverState]);

  async function handleAddBudget(event: React.FormEvent) {
    event.preventDefault();
    const plannedPaise = inrInputToPaise(bPlanned);
    if (!bCat.trim() || plannedPaise === null) {
      setError("Enter a valid category and non-negative INR amount (up to 2 decimal places).");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createFundBudget({
        campaignId,
        category: bCat.trim(),
        plannedPaise,
        notes: bNotes.trim(),
        idempotencyKey: makeFundIdempotencyKey("budget")
      });
      setBCat("");
      setBPlanned("");
      setBNotes("");
      setNotice("Budget line saved to authoritative server ledger.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? `Could not save budget line (${err.message}).` : "Could not save budget line.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveBudget(id: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await archiveFundBudget(campaignId, id);
      setNotice("Budget line archived (audit history preserved).");
      await load();
    } catch (err) {
      setError(err instanceof Error ? `Could not archive budget line (${err.message}).` : "Could not archive budget line.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddEntry(event: React.FormEvent) {
    event.preventDefault();
    const amountPaise = inrInputToPaise(eAmount);
    if (!eLabel.trim() || amountPaise === null || amountPaise <= 0) {
      setError("Enter a description and positive INR amount (up to 2 decimal places).");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await recordFundEntry({
        campaignId,
        kind: eKind,
        category: eCategory.trim() || "General",
        label: eLabel.trim(),
        partyName: eParty.trim(),
        amountPaise,
        mode: eMode,
        reference: eRef.trim(),
        evidenceNote: eEvidence.trim(),
        date: eDate || new Date().toISOString().slice(0, 10),
        idempotencyKey: makeFundIdempotencyKey("entry")
      });
      setELabel("");
      setEParty("");
      setEAmount("");
      setERef("");
      setEEvidence("");
      setNotice("Manual entry recorded on server ledger (status: recorded / unverified).");
      await load();
    } catch (err) {
      setError(err instanceof Error ? `Could not record entry (${err.message}).` : "Could not record entry.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTransition(entry: FundLedgerEntry, action: "approve" | "reconcile" | "unreconcile" | "void", reason?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await transitionFundEntry({
        campaignId,
        entryId: entry.id,
        action,
        expectedRevision: entry.revision,
        reason
      });
      setVoidingId(null);
      setVoidReason("");
      setNotice(`Entry updated (${action}) with immutable audit record.`);
      await load();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "transition_failed";
      setError(
        msg.includes("fund_revision_conflict")
          ? "This entry was modified elsewhere. Refreshing latest ledger state."
          : `Could not update entry (${msg}).`
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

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

  const s = serverState?.summary;

  return (
    <section className="page-stack" aria-label="Fund operations" style={{ minWidth: 0, maxWidth: "100%", overflowX: "hidden" }}>
      <div className="info-message" role="status">
        <strong>Authoritative server ledger (PostgreSQL · INR integer paise precision · immutable audit).</strong>{" "}
        Online payment gateways, KYC verification, and statutory tax receipts remain disabled unless separately configured and approved.
        Manual entries are never represented as gateway-settled or tax-deductible.
      </div>

      {error && <div className="error-message" role="alert">{error}</div>}
      {notice && <div className="success-message" role="status">{notice}</div>}

      <div className="metric-grid">
        <MetricCard
          icon={<Wallet size={18} />}
          label="Planned Budget (INR)"
          value={paiseToInr(s?.plannedBudgetPaise ?? 0)}
          displayValue={formatInrFromPaise(s?.plannedBudgetPaise ?? 0)}
          detail={`${serverState?.budgets.length ?? 0} active lines`}
        />
        <MetricCard
          icon={<Receipt size={18} />}
          label="Recorded Contributions (INR)"
          value={paiseToInr(s?.contributionsPaise ?? 0)}
          displayValue={formatInrFromPaise(s?.contributionsPaise ?? 0)}
          detail={`Online: ${activeCampaign?.donationEnabled ? "Enabled" : "Disabled"}`}
        />
        <MetricCard
          icon={<Scale size={18} />}
          label="Recorded Expenditure (INR)"
          value={paiseToInr(s?.expenditurePaise ?? 0)}
          displayValue={formatInrFromPaise(s?.expenditurePaise ?? 0)}
          detail={`Remaining: ${formatInrFromPaise(s?.budgetVariancePaise ?? 0)}`}
        />
        <MetricCard
          icon={<CheckCircle2 size={18} />}
          label="Net Balance (INR)"
          value={paiseToInr(s?.netBalancePaise ?? 0)}
          displayValue={formatInrFromPaise(s?.netBalancePaise ?? 0)}
          detail={`${s?.reconciledCount ?? 0} / ${s?.activeEntryCount ?? 0} reconciled`}
        />
      </div>

      <div className="button-row" role="tablist" aria-label="Fund sections" style={{ flexWrap: "wrap" }}>
        <button type="button" role="tab" aria-selected={subTab === "budget"} className={subTab === "budget" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("budget")}>Budget vs Actual</button>
        <button type="button" role="tab" aria-selected={subTab === "entries"} className={subTab === "entries" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("entries")}>Contributions &amp; Expenditure</button>
        <button type="button" role="tab" aria-selected={subTab === "reconciliation"} className={subTab === "reconciliation" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("reconciliation")}>Approval &amp; Reconciliation</button>
        <button type="button" role="tab" aria-selected={subTab === "audit"} className={subTab === "audit" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("audit")}>Audit Trail</button>
        <button type="button" className="secondary-button" disabled={loading || busy} onClick={() => void load()}><RefreshCw size={15} /> Refresh</button>
      </div>

      {loading && !serverState && <p className="field-hint">Loading authoritative financial ledger...</p>}

      {serverState && subTab === "budget" && (
        <Panel title="Campaign Budget Allocation &amp; Actual Spend" icon={<Wallet size={18} />}>
          <form className="form-grid" onSubmit={(e) => void handleAddBudget(e)}>
            <label>Category<input value={bCat} onChange={(e) => setBCat(e.target.value)} placeholder="e.g. Field printing, Outreach" required /></label>
            <label>Planned Amount (INR)<input type="number" min="0" step="0.01" value={bPlanned} onChange={(e) => setBPlanned(e.target.value)} placeholder="10000" required /></label>
            <label>Notes<input value={bNotes} onChange={(e) => setBNotes(e.target.value)} placeholder="Optional scope note" /></label>
            <div className="button-row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="primary-button" disabled={busy}><Plus size={16} /> Add budget line</button>
            </div>
          </form>
          {budgetVsActual.length === 0 ? (
            <p className="field-hint">No budget lines recorded for this campaign yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Category</th><th>Planned</th><th>Actual Spend</th><th>Remaining</th><th>Utilization</th><th>Notes</th><th /></tr></thead>
                <tbody>
                  {budgetVsActual.map((line) => (
                    <tr key={line.id}>
                      <td><strong>{line.category}</strong></td>
                      <td>{formatInrFromPaise(line.plannedPaise)}</td>
                      <td>{formatInrFromPaise(line.actualPaise)}</td>
                      <td>{formatInrFromPaise(line.remainingPaise)}</td>
                      <td>
                        <div style={{ minWidth: 90, background: "rgba(148,163,184,0.22)", borderRadius: 999, height: 8, overflow: "hidden" }}>
                          <div style={{ width: `${line.pct}%`, height: "100%", background: line.actualPaise > line.plannedPaise ? "#dc2626" : "#123a8c" }} />
                        </div>
                        <small>{line.pct}%</small>
                      </td>
                      <td>{line.notes || "—"}</td>
                      <td><button type="button" className="icon-button" disabled={busy} aria-label={`Archive ${line.category}`} onClick={() => void handleArchiveBudget(line.id)}><Trash2 size={15} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {serverState && subTab === "entries" && (
        <Panel title="Manual Contributions &amp; Expenditure Ledger" icon={<Receipt size={18} />}>
          <form className="form-grid" onSubmit={(e) => void handleAddEntry(e)}>
            <label>Type
              <select value={eKind} onChange={(e) => setEKind(e.target.value as FundEntryKind)}>
                <option value="contribution">Contribution (manual record)</option>
                <option value="expenditure">Expenditure</option>
              </select>
            </label>
            <label>Category<input value={eCategory} onChange={(e) => setECategory(e.target.value)} placeholder="e.g. Field printing" list="fund-budget-cats" /></label>
            <datalist id="fund-budget-cats">
              {serverState.budgets.map((b) => <option key={b.id} value={b.category} />)}
            </datalist>
            <label>Description<input value={eLabel} onChange={(e) => setELabel(e.target.value)} placeholder="e.g. Printing vendor invoice" required /></label>
            <label>Donor / Vendor<input value={eParty} onChange={(e) => setEParty(e.target.value)} placeholder="Optional party name" /></label>
            <label>Amount (INR)<input type="number" min="0.01" step="0.01" value={eAmount} onChange={(e) => setEAmount(e.target.value)} required /></label>
            <label>Mode
              <select value={eMode} onChange={(e) => setEMode(e.target.value as FundEntryMode)}>
                <option value="bank">Bank transfer</option>
                <option value="upi">UPI (manual ref)</option>
                <option value="cash">Cash</option>
                <option value="grant">Grant</option>
                <option value="in_kind">In-kind</option>
              </select>
            </label>
            <label>Reference / Receipt #<input value={eRef} onChange={(e) => setERef(e.target.value)} placeholder="Optional reference" /></label>
            <label>Evidence note<input value={eEvidence} onChange={(e) => setEEvidence(e.target.value)} placeholder="Voucher / bill note" /></label>
            <label>Date<input type="date" value={eDate} onChange={(e) => setEDate(e.target.value)} /></label>
            <div className="button-row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="primary-button" disabled={busy}><Plus size={16} /> Record entry</button>
            </div>
          </form>
          {serverState.entries.length === 0 ? (
            <p className="field-hint">No ledger entries recorded yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Description</th><th>Party</th><th>Mode</th><th>Reference</th><th>Amount</th><th>Status</th></tr></thead>
                <tbody>
                  {serverState.entries.map((entry) => (
                    <tr key={entry.id} style={entry.status === "voided" ? { opacity: 0.55, textDecoration: "line-through" } : undefined}>
                      <td>{entry.date}</td>
                      <td>{entry.kind}</td>
                      <td>{entry.category}</td>
                      <td>{entry.label}{entry.evidenceNote ? <small style={{ display: "block" }}>{entry.evidenceNote}</small> : null}</td>
                      <td>{entry.partyName || "—"}</td>
                      <td>{entry.mode}</td>
                      <td>{entry.reference || "—"}</td>
                      <td>{formatInrFromPaise(entry.amountPaise)}</td>
                      <td>{entry.status}{entry.voidReason ? ` (${entry.voidReason})` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {serverState && subTab === "reconciliation" && (
        <Panel title="Approval, Reconciliation &amp; Export" icon={<Scale size={18} />}>
          <div className="button-row" style={{ marginBottom: 12 }}>
            <button type="button" className="secondary-button" disabled={serverState.entries.length === 0} onClick={exportCsv}>
              <Download size={16} /> Export Ledger CSV
            </button>
          </div>
          {serverState.entries.length === 0 ? (
            <p className="field-hint">Record contribution or expenditure entries to approve and reconcile.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Status</th><th>Settlement</th><th>Actions</th></tr></thead>
                <tbody>
                  {serverState.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.date}</td>
                      <td><strong>{entry.label}</strong><small style={{ display: "block" }}>{entry.kind} · {entry.mode}{entry.reference ? ` · Ref ${entry.reference}` : ""}</small></td>
                      <td>{formatInrFromPaise(entry.amountPaise)}</td>
                      <td>{entry.status} (r{entry.revision})</td>
                      <td>{entry.settlementState === "manually_reconciled" ? "Manually reconciled" : "Manual / unverified"}</td>
                      <td>
                        {entry.status !== "voided" ? (
                          <div className="button-row" style={{ flexWrap: "wrap", gap: 6 }}>
                            {entry.status === "recorded" && (
                              <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleTransition(entry, "approve")}>Approve</button>
                            )}
                            {entry.status !== "reconciled" ? (
                              <button type="button" className="primary-button" disabled={busy} onClick={() => void handleTransition(entry, "reconcile")}>Reconcile</button>
                            ) : (
                              <button type="button" className="secondary-button" disabled={busy} onClick={() => void handleTransition(entry, "unreconcile")}>Unreconcile</button>
                            )}
                            {voidingId === entry.id ? (
                              <>
                                <input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Void reason (required)" aria-label="Void reason" />
                                <button type="button" className="secondary-button" disabled={busy || !voidReason.trim()} onClick={() => void handleTransition(entry, "void", voidReason)}>Confirm void</button>
                                <button type="button" className="secondary-button" onClick={() => { setVoidingId(null); setVoidReason(""); }}>Cancel</button>
                              </>
                            ) : (
                              <button type="button" className="icon-button" disabled={busy} aria-label={`Void ${entry.label}`} onClick={() => setVoidingId(entry.id)}><Ban size={15} /></button>
                            )}
                          </div>
                        ) : (
                          <small>Voided: {entry.voidReason}</small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {serverState && subTab === "audit" && (
        <Panel title="Immutable Financial Audit Trail" icon={<History size={18} />}>
          {serverState.auditEvents.length === 0 ? (
            <p className="field-hint">No audit events recorded yet.</p>
          ) : (
            <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
              <table className="data-table">
                <thead><tr><th>Timestamp</th><th>Entity</th><th>Action</th><th>Entity ID</th></tr></thead>
                <tbody>
                  {serverState.auditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td>{new Date(ev.createdAt).toLocaleString()}</td>
                      <td>{ev.entityType}</td>
                      <td>{ev.action}</td>
                      <td><code>{ev.entityId.slice(0, 8)}</code></td>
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
