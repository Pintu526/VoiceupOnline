import { CalendarClock, CheckCircle2, Compass, Layers, MapPinned, Settings, Target } from "lucide-react";
import type { AuthorityRule, Campaign, Organization, Signer } from "../../types";
import { useTranslation } from "../../i18n";
import { getAuthorityOptionsForCampaign } from "../../utils/authority";
import { campaignAvailability } from "../../campaignStudio/lifecycle";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";
import { PlanWorkAllocation } from "./PlanWorkAllocation";

interface PlanHubTabProps {
  campaigns: Campaign[];
  activeCampaign?: Campaign;
  organization?: Organization;
  publicSigningAvailable?: boolean;
  signers: Signer[];
  authorities: AuthorityRule[];
  onOpenConfigurationWizard: () => void;
  onOpenOrganise: () => void;
  onOpenAct?: () => void;
}

export function PlanHubTab({
  campaigns,
  activeCampaign,
  organization,
  publicSigningAvailable = false,
  signers,
  authorities,
  onOpenConfigurationWizard,
  onOpenOrganise,
  onOpenAct
}: PlanHubTabProps) {
  const { t, language } = useTranslation();
  const tr = (key: string) => t("operationalHub.plan." + key);
  const campaignSigners = activeCampaign
    ? signers.filter((signer) => signer.campaignId === activeCampaign.id)
    : [];
  const verifiedCount = campaignSigners.filter((signer) => signer.status === "verified").length;
  const targetGoal = activeCampaign?.maxSignersAllowed && activeCampaign.maxSignersAllowed > 0
    ? activeCampaign.maxSignersAllowed
    : activeCampaign?.goal ?? 0;
  const completionPct = targetGoal > 0 ? Math.min(100, Math.round((verifiedCount / targetGoal) * 100)) : 0;

  const matchingAuthorities = activeCampaign
    ? getAuthorityOptionsForCampaign(activeCampaign, authorities)
    : [];
  const availability = activeCampaign ? campaignAvailability(activeCampaign, organization) : "draft";
  const signingAvailable = publicSigningAvailable && availability === "active";
  const scopeLabel = activeCampaign?.campaignScope && ["local", "city", "state_province", "national", "global"].includes(activeCampaign.campaignScope)
    ? tr("scope_" + activeCampaign.campaignScope) : tr("regional");

  return (
    <section className="page-stack" aria-label={tr("aria")}>
      <div className="metrics-grid">
        <MetricCard
          icon={<Target size={18} />}
          label={tr("target")}
          value={targetGoal}
          detail={activeCampaign ? activeCampaign.title : tr("selectCampaign")}
        />
        <MetricCard
          icon={<CheckCircle2 size={18} />}
          label={tr("progress")}
          value={completionPct}
          detail={`${verifiedCount.toLocaleString(language)} ${tr("verifiedSupporters")}`}
        />
        <MetricCard
          icon={<Layers size={18} />}
          label={tr("campaigns")}
          value={campaigns.length}
          detail={tr("allStatuses")}
        />
        <MetricCard
          icon={<MapPinned size={18} />}
          label={tr("authorities")}
          value={matchingAuthorities.length}
          detail={activeCampaign?.district || activeCampaign?.state || tr("jurisdiction")}
        />
      </div>

      <Panel title={tr("title")} icon={<Target />}>
        <div className="page-stack">
          <p>
            {tr("description")}
          </p>
          {activeCampaign ? (
            <div className="form-grid">
              <div className="panel">
                <strong><Compass size={16} /> {tr("schedule")}</strong>
                <p>{tr("status")}: {t("cp2Functional." + availability)}</p>
                <p>{tr("start")}: {activeCampaign.startDate || tr("notScheduled")}</p>
                <p>{tr("end")}: {activeCampaign.endDate || tr("ongoing")}</p>
              </div>
              <div className="panel">
                <strong><MapPinned size={16} /> {tr("geography")}</strong>
                <p>{tr("scope")}: {scopeLabel}</p>
                <p>{tr("stateDistrict")}: {[activeCampaign.state, activeCampaign.district].filter(Boolean).join(" / ") || tr("allJurisdictions")}</p>
              </div>
              <div className="panel">
                <strong><CalendarClock size={16} /> {tr("readiness")}</strong>
                <p>{tr("digitalSigning")}: {tr(signingAvailable ? "enabled" : "unavailable")}</p>
                <p>{tr("consent")}: {tr(!activeCampaign.fieldCollectionConsentConfig ? "notConfigured" : activeCampaign.fieldCollectionConsentConfig.requireExplicitPaperConsent ? "consentRequired" : "consentConfigured")}</p>
              </div>
            </div>
          ) : (
            <p>{tr("empty")}</p>
          )}
          <div className="action-row">
            <button type="button" className="primary-button" onClick={onOpenConfigurationWizard}>
              <Settings size={16} /> {tr("setup")}
            </button>
            <button type="button" className="secondary-button" onClick={onOpenOrganise}>
              {tr("organise")}
            </button>
            {onOpenAct && <button type="button" className="secondary-button" onClick={onOpenAct}>
              {tr("act")}
            </button>}
          </div>
        </div>
      </Panel>
      {activeCampaign && <PlanWorkAllocation key={activeCampaign.id} campaignId={activeCampaign.id} />}
    </section>
  );
}
