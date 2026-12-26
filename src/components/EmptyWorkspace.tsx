import { here } from "../i18n/phrases";
import { CheckCircle2, Plus, Sparkles, WalletCards } from "lucide-react";
import type { Organization } from "../types";

interface EmptyWorkspaceProps {
  organization: Organization;
  onCreateCampaign: () => void;
  onOpenSubscription: () => void;
  createCampaignBlockReason?: string;
  onUpgradePlan: () => void;
}

export function EmptyWorkspace({
  organization,
  onCreateCampaign,
  onOpenSubscription,
  createCampaignBlockReason = "",
  onUpgradePlan
}: EmptyWorkspaceProps) {
  return (
    <div className="empty-state">
      <div className="marketing-banner">
        <span>Voice Up</span>
        <strong>{here("Voice Up to make your campaign successful")}</strong>
        <small>
          {here("Launch, promote, collect support, report progress, and keep every participant engaged.")}
        </small>
      </div>
      <span className="eyebrow">{here("Clean workspace")}</span>
      <h1>{here("Your workspace is ready for its first campaign.")}</h1>
      <p>
        {here("Use Quick Start above to configure the organization, choose the right campaign shape, route authorities, and publish only when you are ready. Nothing is auto-published.")}
      </p>
      <div className="onboarding-grid">
        <div>
          <CheckCircle2 size={18} />
          <strong>{here("1. Configure organization")}</strong>
          <span>{organization.name || here("Add organization details and location governance.")}</span>
        </div>
        <div>
          <Sparkles size={18} />
          <strong>{here("2. Select subscription")}</strong>
          <span>
            {organization.plan}{" "}{here("plan,")}{" "}{organization.subscriptionStatus.toLowerCase()}{" "}{here("status")}
          </span>
        </div>
        <div>
          <Plus size={18} />
          <strong>{here("3. Create campaign")}</strong>
          <span>
            {here("Create and publish your campaign in 60 seconds, then edit details when needed.")}
          </span>
        </div>
      </div>
      <div className="button-row">
        {createCampaignBlockReason ? (
          <button className="primary-button" type="button" onClick={onUpgradePlan}>
            <WalletCards size={18} />{" "}{here("Upgrade Plan")}
          </button>
        ) : (
          <button className="primary-button" type="button" onClick={onCreateCampaign}>
            <Plus size={18} />{" "}{here("Create campaign")}
          </button>
        )}
        <button className="secondary-button" type="button" onClick={onOpenSubscription}>
          <WalletCards size={18} />{" "}{here("View upgrade options")}
        </button>
      </div>
    </div>
  );
}
