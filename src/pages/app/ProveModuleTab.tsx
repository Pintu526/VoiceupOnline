import { useMemo, useState } from "react";
import { Clock, Download, FileCheck2, ShieldCheck } from "lucide-react";
import type { AuditLogEntry, Campaign, ScanReviewItem, Signer } from "../../types";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";

interface ProveModuleTabProps {
  activeCampaign?: Campaign;
  signers: Signer[];
  scanItems: ScanReviewItem[];
  auditLogs: AuditLogEntry[];
}

function csvCell(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

export function ProveModuleTab({ activeCampaign, signers, scanItems, auditLogs }: ProveModuleTabProps) {
  const [subTab, setSubTab] = useState<"evidence" | "timeline" | "audit">("evidence");
  const [query, setQuery] = useState("");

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
        return item.title.toLowerCase().includes(q) || item.detail.toLowerCase().includes(q) || item.kind.includes(q);
      })
      .slice(0, 100);
  }, [campaignAudits, campaignSigners, query]);

  function exportAuditCsv() {
    const header = ["Timestamp", "Action", "Summary", "CampaignId"];
    const rows = campaignAudits.map((a) => [a.createdAt, a.action, a.description, a.campaignId || ""].map(csvCell).join(","));
    const blob = new Blob([[header.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `voiceup-audit-evidence-${activeCampaign?.slug || "workspace"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="page-stack" aria-label="Prove evidence and audit">
      <div className="metrics-grid">
        <MetricCard icon={<ShieldCheck size={18} />} label="Verified Participation" value={metrics.verified} detail={`${metrics.total} total supporter records`} />
        <MetricCard icon={<FileCheck2 size={18} />} label="Verification Methods" value={metrics.screenOtp} detail={`Screen OTP: ${metrics.screenOtp} · Phone owned: ${metrics.phoneOwned}`} />
        <MetricCard icon={<FileCheck2 size={18} />} label="Paper Scan Evidence" value={metrics.paperApproved} detail={`${metrics.paperPending} pending review`} />
        <MetricCard icon={<Clock size={18} />} label="Audit Events" value={campaignAudits.length} detail={activeCampaign?.title || "Workspace scope"} />
      </div>

      <div className="button-row" role="tablist" aria-label="Prove sections">
        <button type="button" role="tab" aria-selected={subTab === "evidence"} className={subTab === "evidence" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("evidence")}>Evidence</button>
        <button type="button" role="tab" aria-selected={subTab === "timeline"} className={subTab === "timeline" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("timeline")}>Timeline</button>
        <button type="button" role="tab" aria-selected={subTab === "audit"} className={subTab === "audit" ? "primary-button" : "secondary-button"} onClick={() => setSubTab("audit")}>Audit</button>
      </div>

      {subTab === "evidence" && (
        <Panel title="Campaign Evidence Summary" icon={<FileCheck2 size={18} />}>
          <p className="field-hint">
            Evidence figures derive strictly from authoritative participation records and server-scoped scan reviews.
            Personal contact details are intentionally masked in evidence exports.
          </p>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Evidence Class</th><th>Count</th><th>Integrity Note</th></tr></thead>
              <tbody>
                <tr><td>Total recorded supporters</td><td>{metrics.total}</td><td>Active campaign scope</td></tr>
                <tr><td>Status = verified</td><td>{metrics.verified}</td><td>Server-committed status</td></tr>
                <tr><td>Screen OTP submissions</td><td>{metrics.screenOtp}</td><td>Does not assert phone/email ownership</td></tr>
                <tr><td>Verified phone ownership</td><td>{metrics.phoneOwned}</td><td>Cryptographic OTP ownership only</td></tr>
                <tr><td>Approved paper scan rows</td><td>{metrics.paperApproved}</td><td>Private storage SHA-256 retained</td></tr>
                <tr><td>Pending paper scan rows</td><td>{metrics.paperPending}</td><td>Excluded from verified counts</td></tr>
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {subTab === "timeline" && (
        <Panel title="Activity Timeline" icon={<Clock size={18} />}>
          <label>
            Filter timeline
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search audit, digital, paper, or method" />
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
        <Panel title="Authorized Audit Log &amp; Export" icon={<ShieldCheck size={18} />}>
          <div className="button-row" style={{ marginBottom: "12px" }}>
            <button type="button" className="secondary-button" disabled={campaignAudits.length === 0} onClick={exportAuditCsv}>
              <Download size={16} /> Export Audit CSV
            </button>
          </div>
          {campaignAudits.length === 0 ? (
            <p className="field-hint">No audit entries visible in this workspace scope yet.</p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead><tr><th>Time</th><th>Action</th><th>Summary</th></tr></thead>
                <tbody>
                  {campaignAudits.slice(0, 100).map((entry) => (
                    <tr key={entry.id}>
                      <td>{entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "—"}</td>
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
