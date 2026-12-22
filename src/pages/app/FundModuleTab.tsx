import { useEffect, useMemo, useState } from "react";
import { Download, Plus, Receipt, Scale, Trash2, Wallet } from "lucide-react";
import type { Campaign, Organization } from "../../types";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";

interface BudgetLine {
  id: string;
  category: string;
  plannedInr: number;
  notes: string;
}

interface LedgerEntry {
  id: string;
  kind: "contribution" | "expenditure";
  label: string;
  amountInr: number;
  mode: "bank" | "upi" | "cash" | "in_kind";
  reference: string;
  date: string;
  reconciled: boolean;
}

interface FundState {
  budgets: BudgetLine[];
  entries: LedgerEntry[];
}

interface FundModuleTabProps {
  organization: Organization;
  activeCampaign?: Campaign;
}

function emptyFundState(): FundState {
  return { budgets: [], entries: [] };
}

function storageKey(orgId: string, campaignId: string) {
  return `voiceup:fund-ledger:v1:${orgId}:${campaignId}`;
}

function loadFundState(key: string): FundState {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return emptyFundState();
    const parsed = JSON.parse(raw) as Partial<FundState>;
    return {
      budgets: Array.isArray(parsed.budgets) ? parsed.budgets : [],
      entries: Array.isArray(parsed.entries) ? parsed.entries : []
    };
  } catch {
    return emptyFundState();
  }
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(
    Number.isFinite(amount) ? amount : 0
  );
}

function csvCell(value: unknown): string {
  const s = String(value ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

export function FundModuleTab({ organization, activeCampaign }: FundModuleTabProps) {
  const key = storageKey(organization.id || "default", activeCampaign?.id || "workspace");
  const [state, setState] = useState<FundState>(() => loadFundState(key));
  const [subTab, setSubTab] = useState<"budget" | "contributions" | "reconciliation">("budget");

  const [bCat, setBCat] = useState("");
  const [bPlanned, setBPlanned] = useState("");
  const [bNotes, setBNotes] = useState("");

  const [eKind, setEKind] = useState<"contribution" | "expenditure">("contribution");
  const [eLabel, setELabel] = useState("");
  const [eAmount, setEAmount] = useState("");
  const [eMode, setEMode] = useState<LedgerEntry["mode"]>("bank");
  const [eRef, setERef] = useState("");
  const [eDate, setEDate] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    setState(loadFundState(key));
  }, [key]);

  function persist(next: FundState) {
    setState(next);
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage unavailable; keep session state
    }
  }

  const summary = useMemo(() => {
    const totalBudget = state.budgets.reduce((s, b) => s + (Number.isFinite(b.plannedInr) ? b.plannedInr : 0), 0);
    const totalContributions = state.entries.filter((e) => e.kind === "contribution").reduce((s, e) => s + e.amountInr, 0);
    const totalExpenditure = state.entries.filter((e) => e.kind === "expenditure").reduce((s, e) => s + e.amountInr, 0);
    const reconciledCount = state.entries.filter((e) => e.reconciled).length;
    return {
      totalBudget,
      totalContributions,
      totalExpenditure,
      netBalance: totalContributions - totalExpenditure,
      variance: totalBudget - totalExpenditure,
      reconciledCount
    };
  }, [state]);

  function addBudgetLine(event: React.FormEvent) {
    event.preventDefault();
    const planned = Number(bPlanned);
    if (!bCat.trim() || !Number.isFinite(planned) || planned < 0) return;
    persist({
      ...state,
      budgets: [
        { id: `b-${Date.now()}`, category: bCat.trim(), plannedInr: planned, notes: bNotes.trim() },
        ...state.budgets
      ]
    });
    setBCat("");
    setBPlanned("");
    setBNotes("");
  }

  function removeBudgetLine(id: string) {
    persist({ ...state, budgets: state.budgets.filter((b) => b.id !== id) });
  }

  function addEntry(event: React.FormEvent) {
    event.preventDefault();
    const amount = Number(eAmount);
    if (!eLabel.trim() || !Number.isFinite(amount) || amount <= 0) return;
    persist({
      ...state,
      entries: [
        {
          id: `f-${Date.now()}`,
          kind: eKind,
          label: eLabel.trim(),
          amountInr: amount,
          mode: eMode,
          reference: eRef.trim(),
          date: eDate || new Date().toISOString().slice(0, 10),
          reconciled: false
        },
        ...state.entries
      ]
    });
    setELabel("");
    setEAmount("");
    setERef("");
  }

  function toggleReconciled(id: string) {
    persist({
      ...state,
      entries: state.entries.map((e) => (e.id === id ? { ...e, reconciled: !e.reconciled } : e))
    });
  }

  function removeEntry(id: string) {
    persist({ ...state, entries: state.entries.filter((e) => e.id !== id) });
  }

  function exportCsv() {
    const header = ["Date", "Kind", "Label", "Mode", "Reference", "AmountINR", "Reconciled"];
    const rows = state.entries.map((e) =>
      [e.date, e.kind, e.label, e.mode, e.reference, e.amountInr, e.reconciled ? "yes" : "no"].map(csvCell).join(",")
    );
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `voiceup-fund-ledger-${activeCampaign?.slug || organization.id || "workspace"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="page-stack" aria-label="Fund operations">
      <div className="info-message" role="status">
        Manual offline ledger only — no online payment is processed here. Online payment gateways, KYC verification,
        and statutory tax receipts remain disabled unless separately configured and approved. Browser-local persistence
        is scoped to this workspace and campaign until a server ledger migration is approved.
      </div>

      <div className="metrics-grid">
        <MetricCard icon={<Wallet size={18} />} label="Planned Budget (INR)" value={summary.totalBudget} detail={`${formatInr(summary.totalBudget)} · ${state.budgets.length} budget lines`} />
        <MetricCard icon={<Receipt size={18} />} label="Recorded Contributions (INR)" value={summary.totalContributions} detail={`${formatInr(summary.totalContributions)} · Online: ${activeCampaign?.donationEnabled ? "Enabled" : "Disabled"}`} />
        <MetricCard icon={<Scale size={18} />} label="Recorded Expenditure (INR)" value={summary.totalExpenditure} detail={`${formatInr(summary.totalExpenditure)} · Remaining: ${formatInr(summary.variance)}`} />
        <MetricCard icon={<Scale size={18} />} label="Net Balance (INR)" value={summary.netBalance} detail={`${formatInr(summary.netBalance)} · ${summary.reconciledCount} / ${state.entries.length} reconciled`} />
      </div>

      <div className="button-row" role="tablist" aria-label="Fund sections">
        <button type="button" role="tab" aria-selected={subTab === "budget"} className={subTab === "budget" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("budget")}>Budget</button>
        <button type="button" role="tab" aria-selected={subTab === "contributions"} className={subTab === "contributions" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("contributions")}>Contributions &amp; Expenditure</button>
        <button type="button" role="tab" aria-selected={subTab === "reconciliation"} className={subTab === "reconciliation" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("reconciliation")}>Reconciliation</button>
      </div>

      {subTab === "budget" && (
        <Panel title="Campaign Budget Allocation" icon={<Wallet size={18} />}>
          <form className="form-grid" onSubmit={addBudgetLine}>
            <label>Category<input value={bCat} onChange={(e) => setBCat(e.target.value)} placeholder="e.g. Field printing, Outreach" required /></label>
            <label>Planned Amount (INR)<input type="number" min="0" step="1" value={bPlanned} onChange={(e) => setBPlanned(e.target.value)} placeholder="10000" required /></label>
            <label>Notes<input value={bNotes} onChange={(e) => setBNotes(e.target.value)} placeholder="Optional scope note" /></label>
            <div className="button-row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="primary-button"><Plus size={16} /> Add budget line</button>
            </div>
          </form>
          {state.budgets.length === 0 ? (
            <p className="field-hint">No budget lines recorded for this campaign yet.</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Category</th><th>Planned (INR)</th><th>Notes</th><th /></tr></thead>
                <tbody>
                  {state.budgets.map((line) => (
                    <tr key={line.id}>
                      <td>{line.category}</td>
                      <td>{formatInr(line.plannedInr)}</td>
                      <td>{line.notes || "—"}</td>
                      <td><button type="button" className="icon-button" aria-label={`Remove ${line.category}`} onClick={() => removeBudgetLine(line.id)}><Trash2 size={15} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {subTab === "contributions" && (
        <Panel title="Offline Contributions &amp; Expenditure Ledger" icon={<Receipt size={18} />}>
          <form className="form-grid" onSubmit={addEntry}>
            <label>Type
              <select value={eKind} onChange={(e) => setEKind(e.target.value as LedgerEntry["kind"])}>
                <option value="contribution">Contribution (manual record)</option>
                <option value="expenditure">Expenditure</option>
              </select>
            </label>
            <label>Description / Source<input value={eLabel} onChange={(e) => setELabel(e.target.value)} placeholder="e.g. Printing vendor invoice" required /></label>
            <label>Amount (INR)<input type="number" min="1" step="1" value={eAmount} onChange={(e) => setEAmount(e.target.value)} required /></label>
            <label>Mode
              <select value={eMode} onChange={(e) => setEMode(e.target.value as LedgerEntry["mode"])}>
                <option value="bank">Bank transfer</option>
                <option value="upi">UPI (manual ref)</option>
                <option value="cash">Cash</option>
                <option value="in_kind">In-kind</option>
              </select>
            </label>
            <label>Reference / Receipt #<input value={eRef} onChange={(e) => setERef(e.target.value)} placeholder="Optional reference" /></label>
            <label>Date<input type="date" value={eDate} onChange={(e) => setEDate(e.target.value)} /></label>
            <div className="button-row" style={{ alignItems: "flex-end" }}>
              <button type="submit" className="primary-button"><Plus size={16} /> Record entry</button>
            </div>
          </form>
          {state.entries.length === 0 ? (
            <p className="field-hint">No manual ledger entries recorded yet.</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Mode</th><th>Reference</th><th>Amount</th><th /></tr></thead>
                <tbody>
                  {state.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.date}</td>
                      <td>{entry.kind}</td>
                      <td>{entry.label}</td>
                      <td>{entry.mode}</td>
                      <td>{entry.reference || "—"}</td>
                      <td>{formatInr(entry.amountInr)}</td>
                      <td><button type="button" className="icon-button" aria-label={`Remove ${entry.label}`} onClick={() => removeEntry(entry.id)}><Trash2 size={15} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {subTab === "reconciliation" && (
        <Panel title="Reconciliation &amp; Export" icon={<Scale size={18} />}>
          <div className="button-row" style={{ marginBottom: "12px" }}>
            <button type="button" className="secondary-button" disabled={state.entries.length === 0} onClick={exportCsv}>
              <Download size={16} /> Export Ledger CSV
            </button>
          </div>
          {state.entries.length === 0 ? (
            <p className="field-hint">Add contribution or expenditure entries to reconcile.</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Reconciled</th><th>Date</th><th>Type</th><th>Description</th><th>Reference</th><th>Amount</th></tr></thead>
                <tbody>
                  {state.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td><input type="checkbox" aria-label={`Mark ${entry.label} reconciled`} checked={entry.reconciled} onChange={() => toggleReconciled(entry.id)} /></td>
                      <td>{entry.date}</td>
                      <td>{entry.kind}</td>
                      <td>{entry.label}</td>
                      <td>{entry.reference || "—"}</td>
                      <td>{formatInr(entry.amountInr)}</td>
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
