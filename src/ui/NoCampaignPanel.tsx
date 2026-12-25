import { Plus } from "lucide-react";
import { useTranslation } from "../i18n/useTranslation";
import { phrase } from "../i18n/phrases";

interface NoCampaignPanelProps {
  title: string;
  description: string;
  onCreateCampaign?: () => void;
}

export function NoCampaignPanel({ title, description, onCreateCampaign }: NoCampaignPanelProps) {
  const { language } = useTranslation();
  return (
    <div className="v-empty">
      <h2>{title}</h2>
      <p>{description}</p>
      {onCreateCampaign && (
        <button className="primary-button" type="button" onClick={onCreateCampaign}>
          <Plus size={18} aria-hidden="true" /> {phrase(language, "Create campaign")}
        </button>
      )}
    </div>
  );
}
