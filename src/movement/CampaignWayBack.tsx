import "./movement.css";
import { here } from "../i18n/phrases";
import { useTranslation } from "../i18n/useTranslation";

/** On a campaign page of a customer's own address: the way back to the other campaigns. The campaign page itself is not touched. */
export function CampaignWayBack({ domain }: { domain: string }) {
  useTranslation(); // follows a change of language
  return <nav className="mv-back" aria-label={here("Campaigns")}><a href="/">{domain}</a><a href="/campaigns">{here("All campaigns")}</a></nav>;
}
