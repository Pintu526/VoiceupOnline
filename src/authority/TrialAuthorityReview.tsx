import type { TrialAuthorityChoice } from "../campaignStudio/trialAuthorities";
import { authorityWords } from "./copy";
import { trialChoiceSummary } from "./TrialAuthorities";

export function TrialAuthorityReview({ language, state, district, choice }: { language: string; state: string; district: string; choice: TrialAuthorityChoice }) {
  const w = authorityWords(language), { main, also, cc, later } = trialChoiceSummary(state, district, choice);
  return <dl className="vu-trial-review">{([["main", main], ["also", also], ["copies", cc], ["roleEscalation", later]] as const).filter(([, names]) => names.length).map(([key, names]) =>
    <div key={key}><dt>{w(key)}</dt><dd>{names.map(name => <span key={name} lang="en" style={{ display: "block" }}>{name}</span>)}</dd></div>)}</dl>;
}
