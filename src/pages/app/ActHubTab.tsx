import { Camera, CheckCircle2, FileScan, Globe2, MessageCircle, Rocket, UsersRound } from "lucide-react";
import type { Campaign, ScanReviewItem, Signer } from "../../types";
import { MetricCard } from "../../ui/MetricCard";
import { Panel } from "../../ui/Panel";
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
    <section className="page-stack" aria-label={tr("aria")}>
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

      <Panel title={tr("title")} icon={<Rocket />}>
        <p>
          {tr("description")}
        </p>
        <div className="form-grid">
          <div className="panel">
            <strong><Camera size={16} /> {tr("fieldTitle")}</strong>
            <p>{tr("fieldDescription")}</p>
            <button
              type="button"
              className="primary-button"
              disabled={!canUseFieldCollection}
              onClick={onOpenFieldCollection}
            >
              <FileScan size={16} /> {tr("openField")}
            </button>
          </div>

          <div className="panel">
            <strong><Globe2 size={16} /> {tr("publicTitle")}</strong>
            <p>{tr("publicDescription")}</p>
            <button
              type="button"
              className="secondary-button"
              disabled={!canUsePublicSigning}
              onClick={onOpenPublicSigning}
            >
              {tr("openPublic")}
            </button>
          </div>

          <div className="panel">
            <strong><MessageCircle size={16} /> {tr("outreachTitle")}</strong>
            <p>{tr("outreachDescription")}</p>
            <button
              type="button"
              className="secondary-button"
              disabled={!canUseCommunicationHub}
              onClick={onOpenEngagement}
            >
              {tr("openOutreach")}
            </button>
          </div>

          <div className="panel">
            <strong><UsersRound size={16} /> {tr("growthTitle")}</strong>
            <p>{tr("growthDescription")}</p>
            <button
              type="button"
              className="secondary-button"
              disabled={!canUseGrowth}
              onClick={onOpenGrowthActionCenter}
            >
              {tr("openGrowth")}
            </button>
          </div>
        </div>
      </Panel>
    </section>
  );
}
