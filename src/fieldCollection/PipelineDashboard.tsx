import { useCallback, useEffect, useMemo, useState } from "react";
import "./participantNotificationCentre.css";
import { createFcOpsClient, FcOpsError, parseJurisdictionPath, teamLevel, type BatchReconciliation, type PipelineDashboard as Dashboard, type TeamMember } from "./fcOpsClient.ts";
import type { RpcCaller } from "./participantNotificationClient.ts";
import { pipelineCopy, pipelineErrorText, type PipelineLanguage } from "./pipelineCopy.ts";

export interface PipelineDashboardProps {
  workspaceId: string;
  campaignId: string;
  language: PipelineLanguage;
  rpc: RpcCaller;
  /** Show team management. The database still decides what the user may do. */
  canManageTeams: boolean;
  /** Campaign-wide administrators/coordinators may resolve unresolved geography. */
  canResolveGeography: boolean;
}

const ROLES: TeamMember["role"][] = ["collector", "volunteer", "reviewer", "coordinator"];

export function PipelineDashboard({ workspaceId, campaignId, language, rpc, canManageTeams, canResolveGeography }: PipelineDashboardProps) {
  const t = pipelineCopy[language] ?? pipelineCopy.en;
  const client = useMemo(() => createFcOpsClient(rpc, workspaceId, campaignId), [rpc, workspaceId, campaignId]);
  const [data, setData] = useState<Dashboard | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [batches, setBatches] = useState<BatchReconciliation[]>([]);
  const [assign, setAssign] = useState<{ batchId: string; reviewer: string; collector: string; clear: boolean } | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ userId: "", role: "reviewer" as TeamMember["role"], path: "", target: 100 });

  const fail = useCallback((e: unknown) => setNotice({ kind: "bad", text: pipelineErrorText(e instanceof FcOpsError ? e.code : "", t) }), [t]);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(await client.dashboard(14));
      if (canManageTeams) setTeam(await client.teamOverview().catch(() => []));
      setBatches((await client.reconciliation(50).catch(() => ({ items: [] as BatchReconciliation[] }))).items);
    } catch (e) { fail(e); } finally { setBusy(false); }
  }, [client, canManageTeams, fail]);

  useEffect(() => { void load(); }, [load]);

  const levelText = (path: string[]) => t[teamLevel(path)];
  const maxCaptured = Math.max(1, ...(data?.throughput ?? []).map((d) => Math.max(d.captured, d.approved)));

  return (
    <section className="pnc" aria-labelledby="pipeline-title">
      <header className="pnc-head">
        <h2 id="pipeline-title">{t.title}</h2>
        <button type="button" disabled={busy} onClick={() => void load()}>{t.refresh}</button>
      </header>
      {notice && <p className={`pnc-notice pnc-${notice.kind}`} role={notice.kind === "bad" ? "alert" : "status"}>{notice.text}</p>}

      {data && (
        <>
          <div className="pnc-card">
            <dl className="pnc-summary">
              <div><dt>{t.backlog}</dt><dd>{data.backlog.open}</dd></div>
              <div><dt>{t.parked}</dt><dd>{data.backlog.parkedIncomplete}</dd></div>
              <div><dt>{t.noGeo}</dt><dd>{data.backlog.withoutGeography}</dd></div>
              <div><dt>{t.over7}</dt><dd>{data.backlog.ageOver7Days}</dd></div>
            </dl>
            <h3>{t.age}</h3>
            <ul className="pnc-list">
              <li><span>{t.under1}</span><strong>{data.backlog.ageUnder1Day}</strong></li>
              <li><span>{t.d13}</span><strong>{data.backlog.age1To3Days}</strong></li>
              <li><span>{t.d37}</span><strong>{data.backlog.age3To7Days}</strong></li>
              <li><span>{t.over7}</span><strong>{data.backlog.ageOver7Days}</strong></li>
            </ul>
          </div>

          <div className="pnc-card">
            <h3>{t.throughput}</h3>
            <ul className="pnc-list">
              {data.throughput.map((d) => (
                <li key={d.day}>
                  <span>{String(d.day).slice(5)}</span>
                  <span aria-label={`${t.captured} ${d.captured}, ${t.approved} ${d.approved}, ${t.rejected} ${d.rejected}`}>
                    <progress max={maxCaptured} value={d.captured} /> {t.captured} {d.captured} · <progress max={maxCaptured} value={d.approved} /> {t.approved} {d.approved} · {t.rejected} {d.rejected}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pnc-card">
            <h3>{t.conversion}</h3>
            <dl className="pnc-summary">
              <div><dt>{t.approvedRows}</dt><dd>{data.conversion.approvedRows}</dd></div>
              <div><dt>{t.withSupporter}</dt><dd>{data.conversion.approvedWithSupporter}</dd></div>
              <div><dt>{t.grants}</dt><dd>{data.conversion.activationGrantsIssued}</dd></div>
              <div><dt>{t.claimed}</dt><dd>{data.conversion.activationsClaimed}</dd></div>
            </dl>
          </div>

          <div className="pnc-card">
            <h3>{t.geography}</h3>
            {data.byGeography.length === 0 ? <p>{t.none}</p> : (
              <ul className="pnc-list">
                {data.byGeography.map((g) => (
                  <li key={g.geography}>
                    <strong>{g.geography}</strong>
                    <span>{t.open} {g.open} · {t.approved} {g.approved} · {t.total} {g.total}</span>
                  </li>
                ))}
              </ul>
            )}
            {canResolveGeography && (
              <>
                <p>{t.resolveGeoHelp}</p>
                <button type="button" className="pnc-primary" disabled={busy} onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await client.resolveGeography(500);
                    setNotice({ kind: "ok", text: `${t.scanned} ${r.scanned} · ${t.resolved} ${r.resolved} · ${t.unresolved} ${r.unresolved} · ${t.ambiguous} ${r.ambiguous}` });
                    setData(await client.dashboard(14));
                  } catch (e) { fail(e); } finally { setBusy(false); }
                }}>{t.resolveGeo}</button>
              </>
            )}
          </div>
        </>
      )}

      <div className="pnc-card">
        <h3>{t.batches}</h3>
        {batches.length === 0 ? <p>{t.noBatches}</p> : (
          <ul className="pnc-list">
            {batches.map((b) => (
              <li key={b.batchId}>
                <strong>{b.jurisdictionPath.join(" / ") || "—"} · {b.status} · {String(b.updatedAt).slice(0, 10)}</strong>
                <span>
                  {t.sheets} {b.actual.sheets}/{b.reported.sheets} · {t.rows} {b.actual.rows}/{b.reported.rows} · {t.approved} {b.actual.approved}/{b.reported.approved} · {t.open} {b.actual.open} · {t.parked} {b.actual.parked}
                </span>
                {b.discrepancies.length > 0 && (
                  <ul role="alert">
                    {b.discrepancies.map((d) => <li key={d}>{(t as Record<string, string>)[`d_${d}`] ?? d}</li>)}
                  </ul>
                )}
                {canManageTeams && <button type="button" onClick={() => setAssign({ batchId: b.batchId, reviewer: "", collector: "", clear: false })}>{t.assign}</button>}
              </li>
            ))}
          </ul>
        )}
        {canManageTeams && assign && (
          <form className="pnc-row" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await client.reassign({
                batchId: assign.batchId,
                reviewerUserId: assign.clear ? null : assign.reviewer.trim() || null,
                clearReviewer: assign.clear,
                collectorUserId: assign.collector.trim() || null
              });
              setNotice({ kind: "ok", text: `${t.assigned} ${r.leasesReleased} ${t.released}` });
              setAssign(null);
              await load();
            } catch (err) { fail(err); } finally { setBusy(false); }
          }}>
            <label className="pnc-field">{t.reviewerId}<input disabled={assign.clear} autoComplete="off" value={assign.reviewer} onChange={(e) => setAssign({ ...assign, reviewer: e.target.value })} /></label>
            <label className="pnc-field">{t.collectorId}<input autoComplete="off" value={assign.collector} onChange={(e) => setAssign({ ...assign, collector: e.target.value })} /></label>
            <label className="pnc-field"><input type="checkbox" checked={assign.clear} onChange={(e) => setAssign({ ...assign, clear: e.target.checked })} /> {t.clearReviewer}</label>
            <button type="submit" className="pnc-primary" disabled={busy}>{t.apply}</button>
          </form>
        )}
      </div>

      {canManageTeams && (
        <div className="pnc-card">
          <h3>{t.teams}</h3>
          {team.length === 0 ? <p>{t.none}</p> : (
            <ul className="pnc-list">
              {team.map((m) => (
                <li key={`${m.memberUserId}:${m.role}`}>
                  <strong>{m.role} · {levelText(m.jurisdictionPath)} · {m.jurisdictionPath.join(" / ") || "—"}</strong>
                  <span>{m.status} · {t.workload} {m.openRowsInScope} · {t.leases} {m.activeLeases} · {t.reviewed7} {m.reviewedLast7Days}</span>
                </li>
              ))}
            </ul>
          )}
          <form className="pnc-row" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await client.upsertTeamMember({ userId: form.userId.trim(), role: form.role, path: parseJurisdictionPath(form.path), dailyTarget: form.target });
              setNotice({ kind: "ok", text: t.saved });
              setForm({ ...form, userId: "" });
              await load();
            } catch (err) { fail(err); } finally { setBusy(false); }
          }}>
            <label className="pnc-field">{t.userId}<input required inputMode="text" autoComplete="off" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })} /></label>
            <label className="pnc-field">{t.role}
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as TeamMember["role"] })}>{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select>
            </label>
            <label className="pnc-field">{t.path}<input value={form.path} onChange={(e) => setForm({ ...form, path: e.target.value })} /></label>
            <label className="pnc-field">{t.target}<input type="number" min={1} max={50000} value={form.target} onChange={(e) => setForm({ ...form, target: Number(e.target.value) || 100 })} /></label>
            <button type="submit" className="pnc-primary" disabled={busy}>{t.save}</button>
          </form>
        </div>
      )}
    </section>
  );
}
