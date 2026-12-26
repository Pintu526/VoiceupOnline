import { signatureGoal } from "../../metrics/campaignFigures";
import { useEffect, useMemo, useState } from "react";
import { getCurrentWorkspaceId, loadCampaignPlanWork, subscribeWorkspaceEditingContextInvalidation, type CampaignPlanWork } from "../../backend";
import { getFieldCollectionPortalContext, type FieldCollectionPortalContextResponse } from "../../fieldCollection/portalClient";
import type { CoordinatorNetworkSnapshot } from "../../coordinators/types";
import type { AuditLogEntry, Campaign, ConfirmationQueueItem, ScanReviewItem, Signer } from "../../types";
import { useTranslation } from "../../i18n/useTranslation";
import { aggregateExecutive, campaignTarget, INDIA, reportingVariance, type Range } from "./executiveIntelligence";
import { intelligenceCopy, type IntelligenceLabel } from "./executiveIntelligenceCopy";
import { commandWord } from "./command/copy";
import "./executiveIntelligence.css";

export interface ExecutiveSources {
  scans?: ScanReviewItem[];
  confirmations?: ConfirmationQueueItem[];
  audit?: AuditLogEntry[];
  openReports?: () => void;
  openField?: () => void;
  openEngagement?: () => void;
  openActivity?: () => void;
  campaigns?: Campaign[];
  selectCampaign?: (id: string) => boolean;
  canSeeRewards: boolean;
}

export const executivePhases = ["foundation", "organize", "plan", "act", "fund", "prove", "grow"] as const;
type Phase = typeof executivePhases[number];
type SourceStatus = "loading" | "unavailable" | "restricted";
type Result<T> = T | SourceStatus;
type Value = number | string | null;

export function useIntelligenceLabels() {
  const { language } = useTranslation();
  const index = language === "hi" ? 1 : language === "or" ? 2 : 0;
  return { language, label: (key: IntelligenceLabel) => intelligenceCopy[key][index] };
}

function resultStatus(error: unknown): SourceStatus {
  if (typeof error === "object" && error !== null && "status" in error && (error.status === 401 || error.status === 403)) return "restricted";
  if (error instanceof Error && /access_required|not_authorized|permission denied/i.test(error.message)) return "restricted";
  return "unavailable";
}

function useExecutiveOperations(campaignId: string, workspaceId: string, canReadField: boolean) {
  const [generation, setGeneration] = useState(0);
  const key = JSON.stringify([workspaceId, campaignId, generation, canReadField]);
  const [plan, setPlan] = useState<{ key: string; value: Result<CampaignPlanWork> } | null>(null);
  const [field, setField] = useState<{ key: string; value: Result<FieldCollectionPortalContextResponse> } | null>(null);
  useEffect(() => subscribeWorkspaceEditingContextInvalidation(() => setGeneration(value => value + 1)), []);
  useEffect(() => {
    if (!workspaceId || !campaignId) return;
    let active = true;
    void loadCampaignPlanWork(campaignId).then(value => {
      if (active && getCurrentWorkspaceId() === workspaceId) setPlan({ key, value: value.workspaceId === workspaceId ? value : "restricted" });
    }, error => { if (active) setPlan({ key, value: resultStatus(error) }); });
    if (canReadField) void getFieldCollectionPortalContext(workspaceId, campaignId).then(value => {
      if (!active || getCurrentWorkspaceId() !== workspaceId) return;
      const auth = value.authorization;
      setField({ key, value: auth?.authorized && auth.campaignId === campaignId && auth.workspaceId === workspaceId ? value : "restricted" });
    }, error => { if (active) setField({ key, value: resultStatus(error) }); });
    return () => { active = false; };
  }, [campaignId, workspaceId, canReadField, key]);
  return {
    plan: plan?.key === key ? plan.value : "loading" as const,
    field: !canReadField ? "restricted" as const : field?.key === key ? field.value : "loading" as const
  };
}

export function ExecutiveIntelligencePanel({
  campaign, signers, range, now, region, workspace, network, sources, mode, onNavigate, activeVolunteers
}: {
  campaign: Campaign;
  signers: Signer[];
  range: Range;
  now: number;
  region: string;
  workspace: string;
  network: CoordinatorNetworkSnapshot | null;
  sources: ExecutiveSources;
  mode: "overview" | "performance";
  onNavigate: Partial<Record<Phase, () => void>>;
  activeVolunteers: number | null;
}) {
  const { label, language } = useIntelligenceLabels();
  const [phase, setPhase] = useState<Phase | "all">("all");
  const [cumulative, setCumulative] = useState(false);
  const { plan, field } = useExecutiveOperations(campaign.id, workspace, !!sources.openField);
  const facts = useMemo(() => aggregateExecutive({
    campaignId: campaign.id, workspaceId: workspace, region, range, now, signers, offset: INDIA,
    scans: sources.scans, confirmations: sources.confirmations, audit: sources.audit,
    plan: typeof plan === "object" ? plan : undefined
  }), [campaign.id, workspace, region, range, now, signers, sources.scans, sources.confirmations, sources.audit, plan]);
  const target = campaignTarget({ ...campaign, goal: signatureGoal(campaign) }, facts.goalVerified, now, INDIA);
  const variance = reportingVariance(facts.count, facts.previous);
  const fmt = (value: number, signed = false) => value.toLocaleString(language, { maximumFractionDigits: 1, signDisplay: signed ? "exceptZero" : "auto" });
  const per = (part: number, total: number) => total > 0 ? fmt(part / total * 100) + "%" : label("insufficient");
  const n = (value: Value, missing: IntelligenceLabel = "unavailable") => typeof value === "number" ? fmt(value) : value ?? label(missing);
  const date = (value: number) => new Intl.DateTimeFormat(language, { timeZone: "Asia/Kolkata", month: "short", day: "numeric" }).format(value);
  const methodKnown = Object.values(facts.method).reduce((total, value) => total + value, 0);
  const authPlan = typeof plan === "string" ? label(plan) : label("unavailable");
  const authField = typeof field === "string" ? label(field) : label("unavailable");
  const operational = typeof field === "object" ? field.operationalSummary : null;
  const teamIds = new Set(network?.campaignLinks.filter(link => link.campaignId === campaign.id).map(link => link.coordinatorId));
  const team = network?.coordinators.filter(person => teamIds.has(person.id));
  const geo = new Set(network?.geographies.filter(area => area.locationReference?.verificationState === "canonical_verified" &&
    area.locationReference.sourceDataset === "india-lgd").map(area => area.id));
  const paper = facts.paper;
  const items = facts.plan;
  const snapshotNote = label("snapshot") + " · " + label("whole");
  const noPaper = label(sources.openField ? "unavailable" : "restricted");
  const goals = [
    ["goal", target.goal, "unconfigured"],
    ["eligible", facts.goalVerified],
    ["progress", target.progress !== null ? fmt(target.progress) + "%" : null],
    ["remaining", target.remaining],
    ["required", target.required, "insufficient"],
    ["projection", target.projection, "insufficient"]
  ] satisfies Array<[IntelligenceLabel, Value, IntelligenceLabel?]>;
  type Metric = [IntelligenceLabel, Value, IntelligenceLabel?];
  const groups: Array<{ phase: Phase; title?: IntelligenceLabel; metrics: Metric[]; note?: string; action?: () => void }> = [
    { phase: "foundation", metrics: [["records", facts.count], ["previous", facts.previous, "insufficient"],
      ["variance", variance.absolute === null ? null : fmt(variance.absolute, true) + (variance.percent === null ? "" : " (" + fmt(variance.percent, true) + "%)"), "insufficient"],
      ["linked", facts.people.linked], ["activated", facts.people.activated], ["consent", facts.people.consent],
      ["mapped", facts.mapped], ["unmatched", facts.unmatched], ["coverage", region ? null : per(facts.mapped, facts.count)],
      ["dates", facts.invalidDates]], note: label("dated") },
    { phase: "organize", metrics: [["linkedTeam", team?.length ?? null], ["coordinators", team?.filter(person => person.status === "active").length ?? null],
      ["jurisdictions", team ? new Set(team.filter(person => geo.has(person.geographyId)).map(person => person.geographyId)).size : null],
      ["volunteers", activeVolunteers]], note: snapshotNote },
    { phase: "plan", metrics: [["work", items?.total ?? authPlan], ["scheduled", items?.scheduled ?? authPlan], ["active", items?.active ?? authPlan],
      ["overdue", items?.overdue ?? authPlan], ["complete", items?.complete ?? authPlan],
      ["workRate", items ? per(items.complete, items.total) : authPlan]], note: snapshotNote },
    { phase: "plan", metrics: goals, note: label("targetNote") + " · " + snapshotNote },
    { phase: "act", metrics: [["online", facts.source.online], ["scan", facts.source.scan], ["field", facts.source.field]], note: label("dated") },
    { phase: "act", title: "paper", action: sources.openField, metrics: [["scanRecords", paper?.total ?? noPaper], ["localPending", paper?.backlog ?? noPaper],
      ["scanPending", paper?.stage["Needs review"] ?? noPaper], ["scanApproved", paper?.stage.Approved ?? noPaper], ["scanRejected", paper?.stage.Rejected ?? noPaper],
      ["reviewed", paper?.reviewed ?? noPaper], ["ocrText", paper?.ocrText ?? noPaper], ["scanBatches", paper?.batches ?? noPaper],
      ["linkedScan", paper?.linked ?? noPaper], ["uncertainScan", paper?.uncertain ?? noPaper], ["paperConsent", paper?.consent ?? noPaper]], note: label("dated") },
    { phase: "act", title: "paper", action: sources.openField, metrics: [["serverRows", operational?.totalRows ?? authField], ["serverPending", operational?.pendingReviewRows ?? authField],
      ["serverApproved", operational?.approvedRows ?? authField], ["serverRejected", operational?.rejectedRows ?? authField], ["serverDuplicates", operational?.duplicateBlockedRows ?? authField],
      ["serverFailed", operational?.failedRows ?? authField], ["serverToday", operational?.todayProcessedRows ?? authField],
      ["queue", typeof field === "object" ? field.activeQueueDepth ?? null : authField],
      ["jobFailed", typeof field === "object" ? field.failedJobsCount ?? null : authField]], note: snapshotNote },
    { phase: "fund", metrics: [["donations", label(campaign.donationEnabled ? "on" : "off")],
      ["donors", null], ["revenue", null], ["budget", null]], note: label("externalNote") },
    { phase: "prove", metrics: [["verified", facts.status.verified], ["pending", facts.status.pending], ["duplicate", facts.status.duplicate],
      ["rejected", facts.status.rejected], ["verifiedRate", per(facts.status.verified, facts.count)],
      ["phone", facts.people.phone], ["email", facts.people.email],
      ...Object.entries(facts.method).map(([key, value]): Metric => [key as keyof typeof facts.method, value]),
      ["unknownMethod", facts.count - methodKnown]], note: label("dated") },
    { phase: "prove", metrics: [["audit", facts.audit, sources.audit ? "unavailable" : "restricted"]], action: sources.openActivity, note: label("whole") },
    { phase: "grow", metrics: [["referrals", facts.people.referred], ["url", facts.people.url], ["manual", facts.people.manual],
      ["referralRate", per(facts.people.referred, facts.count)],
      ["catalog", sources.canSeeRewards ? campaign.growthConfiguration?.merchants?.length ?? label("unconfigured") : label("restricted")],
      ["reward", null, sources.canSeeRewards ? "unavailable" : "restricted"]], note: label("dated") },
    { phase: "grow", title: "communication", action: sources.openEngagement,
      metrics: (["queued", "ready", "sending", "sent", "delivered", "failed", "blocked", "suppressed", "cancelled"] as const)
        .map(key => [key, facts.communication?.[key] ?? null, sources.confirmations ? "unavailable" : "restricted"]), note: label("whole") }
  ];
  let total = 0;
  const chart = facts.trend.map(point => ({ ...point, value: cumulative ? total += point.value : point.value }));
  const highest = chart.reduce((max, point) => Math.max(max, point.value), 1);
  const line = chart.map((point, i) => (chart.length === 1 ? 300 : 10 + 580 * i / (chart.length - 1)) + "," + (92 - 79 * point.value / highest)).join(" ");
  const word = (key: Parameters<typeof commandWord>[1]) => commandWord(language, key);
  const headline: Record<Phase, IntelligenceLabel[]> = {
    foundation: ["records", "consent"], organize: ["coordinators", "jurisdictions"], plan: ["work", "overdue"],
    act: ["online", "field", "localPending"], fund: ["donations"], prove: ["verified", "pending"], grow: ["referrals", "referralRate"]
  };
  const parts = executivePhases.filter(key => phase === "all" || phase === key).map(key => {
    const own = groups.filter(group => group.phase === key);
    const known = own.flatMap(group => group.metrics).filter(([metric, value]) => headline[key].includes(metric) &&
      value !== null && !([label("unavailable"), label("restricted"), label("loading")] as string[]).includes(String(value)));
    return { key, own, known };
  });
  return <section className="exec-intelligence" aria-label={label("intelligence")}>
    <header><h3>{word(mode === "performance" ? "figures" : "parts")}</h3>{sources.openReports && <button type="button" className="cc-link" onClick={sources.openReports}>{label("reports")}</button>}</header>
    {mode === "performance" && <section className="exec-intelligence-chart">
      <header><h4>{label("trend")}</h4><label><input type="checkbox" checked={cumulative} onChange={event => setCumulative(event.target.checked)} /> {label("cumulative")}</label></header>
      <p>{label("previous")} <strong>{n(facts.previous, "insufficient")}</strong> · {label("variance")} <strong>{n(variance.absolute, "insufficient")}{variance.percent === null ? "" : " (" + fmt(variance.percent, true) + "%)"}</strong></p>
      {chart.some(point => point.value > 0) ? <><svg viewBox="0 0 600 100" role="img" aria-label={label("trend")}>
        <path d="M10 92H590 M10 54H590 M10 13H590" className="exec-chart-grid" />
        {chart.length === 1 ? <circle cx="300" cy={92 - 79 * chart[0].value / highest} r="5" className="exec-intelligence-dot" /> :
          <polyline points={line} className="exec-chart-line" />}
      </svg><details><summary>{label("detail")}</summary><ul>{chart.map(point => <li key={point.date}>{date(point.date)}{facts.bucketDays > 1 ? " – " + date(Math.min(range.end - 1, point.date + (facts.bucketDays - 1) * 86_400_000)) : ""} <strong>{fmt(point.value)}</strong></li>)}</ul></details></> :
        <p>{label("insufficient")}</p>}
    </section>}
    {mode === "performance" && <nav aria-label={label("intelligence")}>{(["all", ...executivePhases] as const).map(key =>
      <button type="button" aria-pressed={phase === key} key={key} onClick={() => setPhase(key)}>{label(key)}</button>)}</nav>}
    <div className="cc-parts">{parts.map(({ key, own, known }) => <details key={key} open={mode === "performance" && phase === key}>
      <summary><strong>{label(key)}</strong><span>{known.length ? known.map(([metric, value]) => <span key={metric}>{label(metric)} <b>{n(value)}</b></span>) : word("notHere")}</span></summary>
      {own.map(({ title, metrics, note, action }, i) => <div className="cc-part" key={(title ?? "") + i}>
        {title && <h4>{label(title)}</h4>}
        <dl>{metrics.map(([metric, value, missing]) => <div key={metric}><dt>{label(metric)}</dt><dd>{n(value, missing)}</dd></div>)}</dl>
        {metrics === goals && target.progress !== null && <progress max={100} value={Math.min(target.progress, 100)} aria-label={label("progress")} />}
        <footer>{note && <small>{note}</small>}{(action ?? onNavigate[key]) && <button type="button" className="secondary-button" onClick={action ?? onNavigate[key]}>{label("correct")}</button>}</footer>
      </div>)}
    </details>)}</div>
  </section>;
}
