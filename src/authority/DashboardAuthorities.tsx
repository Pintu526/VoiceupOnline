import { useTranslation } from "../i18n/useTranslation";
import type { AuthorityRule, Campaign } from "../types";
import { readSelection } from "./selection";
import { SelectionReview } from "./SelectedOffices";

/** The campaign's offices on the dashboard, with what still deserves a look. */
export default function DashboardAuthorities({ campaign, authorities, onOpen }: { campaign: Campaign; authorities: readonly AuthorityRule[]; onOpen: () => void }) {
  const { language } = useTranslation();
  return <SelectionReview language={language} selection={readSelection(campaign, authorities)} authorities={authorities} campaign={campaign} onOpen={onOpen} />;
}
