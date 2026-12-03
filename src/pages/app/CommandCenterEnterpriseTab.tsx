import { useMemo } from "react";
import {
  Activity, AlertTriangle, ArrowRight, BadgeCheck, Building2,
  ClipboardList, Crosshair, Flag, MapPin, ScanLine, UsersRound
} from "lucide-react";
import type { getCampaignMetrics } from "../../lib";
import {
  campaignShowcaseModules,
  campaignShowcaseTracks,
  type CampaignShowcaseModule
} from "../../campaignShowcaseCatalog";
import type {
  AuthorityRule, Campaign, IntegrationSettings, Organization, ScanReviewItem, Signer
} from "../../types";
import { GeographicIntelligencePanel } from "../../components/GeographicIntelligencePanel";
import {
  isAppointedCoordinator,
  isVerifiedSupporter
} from "../../businessOs/geography/GeographicIntelligenceModel";
import { useTranslation } from "../../i18n/useTranslation";

interface CommandCenterEnterpriseTabProps {
  activeCampaign: Campaign | undefined;
  campaigns: Campaign[];
  campaignSigners: Signer[];
  signers: Signer[];
  authorities: AuthorityRule[];
  scanItems: ScanReviewItem[];
  organization: Organization;
  integrations: IntegrationSettings;
  metrics: ReturnType<typeof getCampaignMetrics>;
  authorityMatch: { authority: AuthorityRule; score: number } | undefined;
  stateTotals: Record<string, number>;
  districtTotals: Record<string, number>;
  blockTotals: Record<string, number>;
  panchayatTotals: Record<string, number>;
  onOpenCampaigns: () => void;
  onOpenFieldCollection: () => void;
  onOpenEngagement: () => void;
  onOpenAuthorities: () => void;
  onOpenSaas: () => void;
  onOpenMovement: () => void;
  onOpenActivity: () => void;
  onOpenFund: () => void;
  onOpenProve: () => void;
  canOpenModule: (module: CampaignShowcaseModule) => boolean;
  onNavigateModule: (module: CampaignShowcaseModule) => void;
  canAccessPlatformAdmin: boolean;
  showUnfinishedModules?: boolean;
}

interface PriorityAction {
  id: string;
  priority: "critical" | "attention" | "normal";
  title: string;
  detail: string;
  action: () => void;
}

export function CommandCenterEnterpriseTab({
  activeCampaign,
  campaignSigners,
  authorities,
  scanItems,
  organization,
  integrations,
  metrics,
  authorityMatch,
  onOpenCampaigns,
  onOpenFieldCollection,
  onOpenEngagement,
  onOpenAuthorities,
  onOpenSaas,
  onOpenMovement,
  onOpenActivity,
  canOpenModule,
  onNavigateModule
}: CommandCenterEnterpriseTabProps) {
  const { t, language } = useTranslation();
  const campaignScanItems = activeCampaign
    ? scanItems.filter((item) => item.campaignId === activeCampaign.id)
    : scanItems;
  const verifiedSupporters = campaignSigners.filter(isVerifiedSupporter).length;
  const appointedCoordinators = campaignSigners.filter(isAppointedCoordinator).length;
  const potentialVolunteers = campaignSigners.filter((signer) => signer.volunteerInterest === true).length;
  const pendingCoordinatorApplications = campaignSigners.filter(
    (signer) => signer.coordinatorApplication?.status === "Pending Approval"
  ).length;
  const pendingScans = campaignScanItems.filter((item) => item.status === "Needs review").length;
  const authorityReady = Boolean(activeCampaign?.selectedAuthorityId || authorityMatch || authorities.length > 0);
  const communicationReady = [integrations.whatsappProvider, integrations.smsProvider, integrations.emailProvider]
    .some((provider) => provider && provider !== "Not configured");
  const goalProgress = activeCampaign?.goal
    ? Math.min(100, Math.round((metrics.total / Math.max(activeCampaign.goal, 1)) * 100))
    : null;
  const verificationRate = metrics.total
    ? Math.round((verifiedSupporters / metrics.total) * 100)
    : null;

  const priorities = useMemo<PriorityAction[]>(() => {
    const items: PriorityAction[] = [];
    if (!activeCampaign || activeCampaign.status !== "Published") {
      items.push({ id: "publish", priority: "critical", title: t("enterpriseUx.command.priorities.publish"), detail: t("enterpriseUx.command.priorities.publishHelp"), action: onOpenCampaigns });
    }
    if (!authorityReady) {
      items.push({ id: "authority", priority: "critical", title: t("enterpriseUx.command.priorities.authority"), detail: t("enterpriseUx.command.priorities.authorityHelp"), action: onOpenAuthorities });
    }
    if (pendingScans > 0) {
      items.push({ id: "scans", priority: "attention", title: t("enterpriseUx.command.priorities.scans"), detail: `${pendingScans.toLocaleString(language)} ${t("enterpriseUx.command.priorities.pendingItems")}`, action: onOpenFieldCollection });
    }
    if (pendingCoordinatorApplications > 0) {
      items.push({ id: "coordinators", priority: "attention", title: t("enterpriseUx.command.priorities.coordinators"), detail: `${pendingCoordinatorApplications.toLocaleString(language)} ${t("enterpriseUx.command.priorities.pendingItems")}`, action: onOpenMovement });
    }
    if (!communicationReady) {
      items.push({ id: "communication", priority: "normal", title: t("enterpriseUx.command.priorities.communication"), detail: t("enterpriseUx.command.priorities.communicationHelp"), action: onOpenEngagement });
    }
    return items;
  }, [activeCampaign, authorityReady, communicationReady, language, onOpenAuthorities, onOpenCampaigns, onOpenEngagement, onOpenFieldCollection, onOpenMovement, pendingCoordinatorApplications, pendingScans, t]);

  const recentActivity = [
    ...campaignSigners.map((signer) => ({ id: `supporter-${signer.id}`, label: signer.name || t("enterpriseUx.common.unnamedSupporter"), detail: t("enterpriseUx.command.activity.supporter"), timestamp: signer.signedAt })),
    ...campaignScanItems.map((item) => ({ id: `scan-${item.id}`, label: item.fileName || t("enterpriseUx.command.activity.scan"), detail: item.status, timestamp: item.createdAt }))
  ].filter((item) => item.timestamp)
    .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())
    .slice(0, 5);

  return (
    <section className="enterprise-workspace command-center-compact">
      <header className="enterprise-page-header">
        <div>
          <span className="eyebrow"><Crosshair size={14} /> {t("enterpriseUx.command.eyebrow")}</span>
          <h2>{activeCampaign?.title || t("enterpriseUx.command.noCampaign")}</h2>
          <p>{t("enterpriseUx.command.description")}</p>
        </div>
        <div className="enterprise-header-actions">
          <span className={`enterprise-status status-${activeCampaign?.status?.toLowerCase() || "unavailable"}`}>{activeCampaign?.status || t("enterpriseUx.common.unavailable")}</span>
          <button className="primary-button" type="button" onClick={onOpenCampaigns}>{t("enterpriseUx.command.manageCampaign")} <ArrowRight size={16} /></button>
        </div>
      </header>

      <div className="enterprise-kpi-strip" aria-label={t("enterpriseUx.command.kpiLabel")}>
        <article><UsersRound /><span>{t("enterpriseUx.metrics.supporters")}</span><strong>{metrics.total.toLocaleString(language)}</strong><small>{t("enterpriseUx.common.actual")}</small></article>
        <article><BadgeCheck /><span>{t("enterpriseUx.metrics.verified")}</span><strong>{verifiedSupporters.toLocaleString(language)}</strong><small>{verificationRate === null ? t("enterpriseUx.common.notApplicable") : `${verificationRate}%`}</small></article>
        <article><MapPin /><span>{t("enterpriseUx.metrics.geographicReach")}</span><strong>{campaignSigners.filter((signer) => signer.locationReference?.verificationState === "canonical_verified").length.toLocaleString(language)}</strong><small>{t("enterpriseUx.metrics.canonicalLocations")}</small></article>
        <article><Building2 /><span>{t("enterpriseUx.metrics.coordinators")}</span><strong>{appointedCoordinators.toLocaleString(language)}</strong><small>{t("enterpriseUx.metrics.authoritativeAssignments")}</small></article>
        <article><UsersRound /><span>{t("enterpriseUx.metrics.assignedVolunteers")}</span><strong aria-label={t("enterpriseUx.common.unavailable")}>—</strong><small>{t("enterpriseUx.common.dataUnavailable")}</small></article>
        <article><ClipboardList /><span>{t("enterpriseUx.metrics.pendingActions")}</span><strong>{priorities.length.toLocaleString(language)}</strong><small>{t("enterpriseUx.common.currentQueue")}</small></article>
      </div>

      <div className="enterprise-command-grid">
        <GeographicIntelligencePanel campaign={activeCampaign} signers={campaignSigners} compact />
        <section className="enterprise-section priority-panel" aria-labelledby="command-priorities-title">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.command.now")}</span><h3 id="command-priorities-title">{t("enterpriseUx.command.operationalPriorities")}</h3></div><strong>{priorities.length}</strong></div>
          <div className="priority-list">
            {priorities.slice(0, 5).map((item) => (
              <button type="button" key={item.id} className={`priority-row priority-${item.priority}`} onClick={item.action}>
                <span><AlertTriangle size={16} /></span><span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowRight size={16} />
              </button>
            ))}
            {priorities.length === 0 && <div className="enterprise-empty-state"><BadgeCheck /><strong>{t("enterpriseUx.command.noImmediateActions")}</strong><p>{t("enterpriseUx.command.noImmediateActionsHelp")}</p></div>}
          </div>
        </section>
      </div>

      <div className="enterprise-three-column">
        <section className="enterprise-section">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.command.performance")}</span><h3>{t("enterpriseUx.command.campaignPerformance")}</h3></div></div>
          <dl className="enterprise-definition-list">
            <div><dt>{t("enterpriseUx.command.goalProgress")}</dt><dd>{goalProgress === null ? t("enterpriseUx.common.notApplicable") : `${goalProgress}%`}</dd></div>
            <div><dt>{t("enterpriseUx.metrics.verified")}</dt><dd>{verificationRate === null ? t("enterpriseUx.common.notApplicable") : `${verificationRate}%`}</dd></div>
            <div><dt>{t("enterpriseUx.metrics.fieldCollection")}</dt><dd>{campaignSigners.filter((signer) => signer.source === "field" || signer.source === "scan").length}</dd></div>
            <div><dt>{t("enterpriseUx.metrics.potentialVolunteers")}</dt><dd>{potentialVolunteers}</dd></div>
          </dl>
        </section>
        <section className="enterprise-section">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.command.readiness")}</span><h3>{t("enterpriseUx.command.organizationReadiness")}</h3></div></div>
          <div className="readiness-list">
            <button type="button" onClick={onOpenSaas}><span>{t("enterpriseUx.command.organization")}</span><strong>{organization.name || t("enterpriseUx.common.setupRequired")}</strong></button>
            <button type="button" onClick={onOpenAuthorities}><span>{t("enterpriseUx.command.authority")}</span><strong>{authorityReady ? t("enterpriseUx.common.ready") : t("enterpriseUx.common.setupRequired")}</strong></button>
            <button type="button" onClick={onOpenEngagement}><span>{t("enterpriseUx.command.communications")}</span><strong>{communicationReady ? t("enterpriseUx.common.ready") : t("enterpriseUx.common.setupRequired")}</strong></button>
          </div>
        </section>
        <section className="enterprise-section">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.command.activity.eyebrow")}</span><h3>{t("enterpriseUx.command.recentActivity")}</h3></div><button type="button" className="table-action" onClick={onOpenActivity}>{t("enterpriseUx.common.viewAll")}</button></div>
          <div className="compact-activity-list">
            {recentActivity.map((item) => <div key={item.id}><Activity size={15} /><span><strong>{item.label}</strong><small>{item.detail}</small></span><time>{new Date(item.timestamp).toLocaleDateString(language)}</time></div>)}
            {recentActivity.length === 0 && <div className="enterprise-empty-state"><strong>{t("enterpriseUx.command.activity.empty")}</strong></div>}
          </div>
        </section>
      </div>

      <nav className="enterprise-quick-actions" aria-label={t("enterpriseUx.command.quickActions")}>
        <button type="button" onClick={onOpenCampaigns}><Flag size={16} />{t("enterpriseUx.command.actions.campaign")}</button>
        <button type="button" onClick={onOpenMovement}><UsersRound size={16} />{t("enterpriseUx.command.actions.movement")}</button>
        <button type="button" onClick={onOpenFieldCollection}><ScanLine size={16} />{t("enterpriseUx.command.actions.field")}</button>
        <button type="button" onClick={onOpenEngagement}><Activity size={16} />{t("enterpriseUx.command.actions.engagement")}</button>
      </nav>

      <details className="enterprise-capability-directory">
        <summary>{t("enterpriseUx.command.capabilityDirectory")}</summary>
        <p>{t("enterpriseUx.command.capabilityDirectoryHelp")}</p>
        {campaignShowcaseTracks.map((track) => (
          <section key={track.id}><h3>{track.title[language]}</h3><div>
            {campaignShowcaseModules.filter((module) => module.track === track.id).map((module) => (
              <button key={module.id} type="button" disabled={!canOpenModule(module)} onClick={() => onNavigateModule(module)}><span>{module.title[language]}</span><ArrowRight size={14} /></button>
            ))}
          </div></section>
        ))}
      </details>
    </section>
  );
}
