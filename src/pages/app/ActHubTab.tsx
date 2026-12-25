import { Camera, CheckCircle2, FileScan, Globe2 } from "lucide-react";
import type { Campaign, ScanReviewItem, Signer } from "../../types";
import { MetricCard } from "../../ui/MetricCard";
import { useTranslation } from "../../i18n";

interface ActHubTabProps {
  activeCampaign?: Campaign;
  signers: Signer[];
  scanItems: ScanReviewItem[];
  canUseFieldCollection: boolean;
  canUsePublicSigning: boolean;
  canUseCommunicationHub: boolean;
  canUseGrowth: boolean;
  onOpenFieldCollection: () => void;
  onOpenPublicSigning: () => void;
  onOpenEngagement: () => void;
  onOpenGrowthActionCenter: () => void;
}

export function ActHubTab({
  activeCampaign,
  signers,
  scanItems,
  canUseFieldCollection,
  canUsePublicSigning,
  canUseCommunicationHub,
  canUseGrowth,
  onOpenFieldCollection,
  onOpenPublicSigning,
  onOpenEngagement,
  onOpenGrowthActionCenter
}: ActHubTabProps) {
  const { t } = useTranslation();
  const tr = (key: string) => t("operationalHub.act." + key);
  const campaignSigners = activeCampaign
    ? signers.filter((signer) => signer.campaignId === activeCampaign.id)
    : [];
  const verifiedSigners = campaignSigners.filter((signer) => signer.status === "verified");
  const digitalCount = verifiedSigners.filter((signer) => signer.source === "online").length;
  const fieldCount = verifiedSigners.filter((signer) => signer.source === "scan").length;
  const pendingReviewCount = scanItems.filter(
    (item) => activeCampaign && item.campaignId === activeCampaign.id && item.status === "Needs review"
  ).length;

  return (
    <section className="v-run" aria-label={tr("aria")}>
      <header className="v-run-head">
        <h1>{tr("title")}</h1>
        <p>{tr("description")}</p>
      </header>
      <div className="metrics-grid">
        <MetricCard
          icon={<Globe2 size={18} />}
          label={tr("digital")}
          value={digitalCount}
          detail={tr("digitalDetail")}
        />
        <MetricCard
          icon={<FileScan size={18} />}
          label={tr("field")}
          value={fieldCount}
          detail={tr("fieldDetail")}
        />
        <MetricCard
          icon={<Camera size={18} />}
          label={tr("pending")}
          value={pendingReviewCount}
          detail={tr("pendingDetail")}
        />
        <MetricCard
          icon={<CheckCircle2 size={18} />}
          label={tr("verified")}
          value={verifiedSigners.length}
          detail={activeCampaign ? activeCampaign.title : tr("selectCampaign")}
        />
      </div>
      <div className="v-work">
        <div className="panel">
          <strong>{tr("fieldTitle")}</strong>
          <p>{tr("fieldDescription")}</p>
          <button type="button" className="primary-button" disabled={!canUseFieldCollection} onClick={onOpenFieldCollection}>{tr("openField")}</button>
          {!canUseFieldCollection && <p className="v-why">{tr("notInPlan")}</p>}
        </div>
        <div className="panel">
          <strong>{tr("publicTitle")}</strong>
          <p>{tr("publicDescription")}</p>
          <button type="button" className="secondary-button" disabled={!canUsePublicSigning} onClick={onOpenPublicSigning}>{tr("openPublic")}</button>
          {!canUsePublicSigning && <p className="v-why">{tr("notInPlan")}</p>}
        </div>
        <div className="panel">
          <strong>{tr("outreachTitle")}</strong>
          <p>{tr("outreachDescription")}</p>
          <button type="button" className="secondary-button" disabled={!canUseCommunicationHub} onClick={onOpenEngagement}>{tr("openOutreach")}</button>
          {!canUseCommunicationHub && <p className="v-why">{tr("notInPlan")}</p>}
        </div>
        <div className="panel">
          <strong>{tr("growthTitle")}</strong>
          <p>{tr("growthDescription")}</p>
          <button type="button" className="secondary-button" disabled={!canUseGrowth} onClick={onOpenGrowthActionCenter}>{tr("openGrowth")}</button>
          {!canUseGrowth && <p className="v-why">{tr("notInPlan")}</p>}
        </div>
      </div>
    </section>
  );
}
