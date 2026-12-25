import { useMemo } from "react";
import { BarChart3, Layers } from "lucide-react";
import type { Signer } from "../../types";
import { Panel } from "../../ui/Panel";

interface GrowthFunnelCohortsPanelProps {
  campaignSigners: Signer[];
}

function isoWeekKey(raw?: string): string {
  if (!raw) return "Unknown";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "Unknown";
  const copy = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((copy.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${copy.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function GrowthFunnelCohortsPanel({ campaignSigners }: GrowthFunnelCohortsPanelProps) {
  const funnel = useMemo(() => {
    const total = campaignSigners.length;
    const verified = campaignSigners.filter((s) => s.status === "verified").length;
    const phoneOwned = campaignSigners.filter((s) => s.phoneOwnershipVerified === true).length;
    const referred = campaignSigners.filter((s) => Boolean(s.referredBy)).length;
    const paper = campaignSigners.filter((s) => s.source === "scan" || s.source === "field").length;
    const online = total - paper;
    const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
    return [
      { label: "Total recorded supporters", count: total, pct: total > 0 ? 100 : 0, color: "#123a8c" },
      { label: "Verified participation status", count: verified, pct: pct(verified), color: "#0f766e" },
      { label: "Online channel", count: online, pct: pct(online), color: "#2563eb" },
      { label: "Field collection (paper scan)", count: paper, pct: pct(paper), color: "#7c3aed" },
      { label: "Referral-attributed", count: referred, pct: pct(referred), color: "#d97706" },
      { label: "Cryptographic phone ownership", count: phoneOwned, pct: pct(phoneOwned), color: "#059669" }
    ];
  }, [campaignSigners]);

  const cohorts = useMemo(() => {
    const map = new Map<string, { week: string; total: number; verified: number; paper: number; referred: number }>();
    for (const s of campaignSigners) {
      const week = isoWeekKey(s.signedAt);
      const entry = map.get(week) ?? { week, total: 0, verified: 0, paper: 0, referred: 0 };
      entry.total += 1;
      if (s.status === "verified") entry.verified += 1;
      if (s.source === "scan" || s.source === "field") entry.paper += 1;
      if (s.referredBy) entry.referred += 1;
      map.set(week, entry);
    }
    return [...map.values()].sort((a, b) => b.week.localeCompare(a.week)).slice(0, 8);
  }, [campaignSigners]);

  return (
    <div className="page-stack" style={{ minWidth: 0, maxWidth: "100%", overflowX: "hidden" }}>
      <Panel title="Deterministic Acquisition &amp; Verification Funnel" icon={<BarChart3 size={18} />}>
        <p className="field-hint">
          Computed strictly from authoritative campaign participation records (zero synthetic projections or paid analytics SaaS).
        </p>
        <div className="page-stack" style={{ gap: 10 }}>
          {funnel.map((stage) => (
            <div key={stage.label}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
                <strong>{stage.label}</strong>
                <span>{stage.count.toLocaleString()} ({stage.pct}%)</span>
              </div>
              <div style={{ background: "rgba(148,163,184,0.2)", borderRadius: 999, height: 10, overflow: "hidden" }}>
                <div style={{ width: `${stage.pct}%`, height: "100%", background: stage.color, borderRadius: 999 }} />
              </div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Weekly Signup Cohorts" icon={<Layers size={18} />}>
        {cohorts.length === 0 ? (
          <p className="field-hint">No participation records available for cohort breakdown yet.</p>
        ) : (
          <div className="table-scroll" tabIndex={0} style={{ width: "100%", maxWidth: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <table className="data-table">
              <thead><tr><th>Cohort (ISO Week)</th><th>Total</th><th>Verified</th><th>Paper Scans</th><th>Referral-Attributed</th><th>Verification %</th></tr></thead>
              <tbody>
                {cohorts.map((c) => (
                  <tr key={c.week}>
                    <td><strong>{c.week}</strong></td>
                    <td>{c.total}</td>
                    <td>{c.verified}</td>
                    <td>{c.paper}</td>
                    <td>{c.referred}</td>
                    <td>{c.total > 0 ? Math.round((c.verified / c.total) * 100) : 0}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
