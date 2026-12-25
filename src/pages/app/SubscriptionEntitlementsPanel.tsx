import { useMemo, useState } from "react";
import type { BillingCadence, BillingPlan, Campaign, Organization, ScanReviewItem, Signer } from "../../types";
import { FEATURE_KEYS, getCampaignEntitlements, type AddOnPurchaseRequest } from "../../entitlements";
import {
  getActiveCampaignCount,
  getMonthlyScanCount,
  getMonthlySignerCount,
  getSubscriptionPlan
} from "../../utils/subscription";
import { subscriptionPlans } from "../../data";
import { Field } from "../../ui/Field";
import { Facts, StatusText } from "../../design/kit";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";

export interface SubscriptionEntitlementsPanelProps {
  organization: Organization;
  campaigns: Campaign[];
  signers: Signer[];
  scanItems: ScanReviewItem[];
  onUpgradePlan: (plan: BillingPlan) => void;
  onDowngradePlan: (plan: BillingPlan, effective: "immediately" | "period_end") => void;
  onRenewSubscription: (periodDays: number) => void;
  onExtendSubscription: (extraDays: number) => void;
  onSuspendSubscription: (reason: string) => void;
  onReactivateSubscription: () => void;
  onCancelSubscription: (atPeriodEnd: boolean) => void;
  onChangeBillingCycle: (cadence: BillingCadence) => void;
  onPurchaseAddOn: (request: AddOnPurchaseRequest) => void;
}

const ADD_ON_QUICK_BUYS: Array<{
  label: string;
  request: AddOnPurchaseRequest;
}> = [
  { label: "100 paper sheets read", request: { kind: "ocr_pages", quantity: 100, priceInr: 299 } },
  { label: "5 team members", request: { kind: "operator_seats", quantity: 5, priceInr: 999 } },
  { label: "1,000 MB for files", request: { kind: "storage_mb", quantity: 1000, priceInr: 199 } },
  { label: "500 AI credits", request: { kind: "ai_credits", quantity: 500, priceInr: 499 } },
  { label: "1,000 SMS", request: { kind: "sms_credits", quantity: 1000, priceInr: 799 } },
  { label: "1,000 WhatsApp messages", request: { kind: "whatsapp_credits", quantity: 1000, priceInr: 999 } },
  { label: "Collecting contributions", request: { kind: "feature", featureKey: "crowdfunding", quantity: 1, priceInr: 1999 } },
  { label: "Detailed reports", request: { kind: "feature", featureKey: "advanced_reports", quantity: 1, priceInr: 1499 } }
];

const FEATURE_LABELS: Partial<Record<string, string>> = {
  campaign_admin_access: "A person to run a campaign",
  field_collection: "Paper collection",
  secure_upload: "Private photo upload",
  bulk_import: "Adding many people at once",
  ocr_processing: "Reading sheets from photos",
  sms: "SMS",
  whatsapp: "WhatsApp",
  crowdfunding: "Collecting contributions",
  expense_tracking: "Writing down money spent",
  advanced_reports: "Detailed reports",
  volunteer_management: "Volunteers",
  crm: "People list",
  api_access: "Connecting other software",
  public_signing: "Public signing page",
  basic_reports: "Reports",
  advanced_templates: "More campaign templates",
  ai_copilot: "Writing help",
  authority_intelligence: "Finding the right authority",
  communication_hub: "Messages and sharing",
  movement_crm: "Movement CRM",
  growth_engine: "Grow",
  command_center: "Command Center",
  custom_branding: "Own branding",
  multi_organization: "Several organisations",
  roles: "Team roles",
  integrations: "Connected services",
  custom_limits: "Limits set for you",
  priority_support: "First in line for help"
};

const cadences: readonly (readonly [BillingCadence, string])[] = [["monthly", "Every month"], ["quarterly", "Every three months"], ["yearly", "Every year"], ["campaign_duration", "For the length of a campaign"], ["supporter_count", "By number of supporters"], ["feature_based", "By what is switched on"], ["enterprise_quote", "Agreed price"]];

/**
 * Generic Subscription & Entitlements dashboard. Deliberately depends only on
 * the `Organization`-shaped entitlement fields and the centralized
 * entitlement engine, so it can be reused unchanged by every Business OS
 * application (Goudhan, PanditOnline, CateringHub, Hope Nurse Hub,
 * HomeTutorial Hub, TeachToday, and future apps).
 */
export function SubscriptionEntitlementsPanel({
  organization,
  campaigns,
  signers,
  scanItems,
  onUpgradePlan,
  onDowngradePlan,
  onRenewSubscription,
  onExtendSubscription,
  onSuspendSubscription,
  onReactivateSubscription,
  onCancelSubscription,
  onChangeBillingCycle,
  onPurchaseAddOn
}: SubscriptionEntitlementsPanelProps) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const entitlements = useMemo(() => getCampaignEntitlements(organization), [organization]);
  const currentPlan = getSubscriptionPlan(organization.plan);
  const [suspendReason, setSuspendReason] = useState("");
  const [renewDays, setRenewDays] = useState(30);
  const [extendDays, setExtendDays] = useState(7);

  const enabledFeatures = FEATURE_KEYS.filter((key) => entitlements.features[key]);
  const disabledFeatures = FEATURE_KEYS.filter((key) => !entitlements.features[key]);

  const activeCampaigns = getActiveCampaignCount(campaigns);
  const monthlySigners = getMonthlySignerCount(signers);
  const monthlyScans = getMonthlyScanCount(scanItems);

  // The next plan up, in the order of the price list. The highest plan has none.
  const at = subscriptionPlans.findIndex((plan) => plan.name === organization.plan);
  const next = at < 0 ? undefined : subscriptionPlans.slice(at + 1).find((plan) => plan.name !== "Professional");
  const log = organization.entitlementAuditLog ?? [];
  const suspended = entitlements.subscriptionStatus === "Suspended";
  const limits = entitlements.limits;

  return (
    <div className="v-run">
      <Facts label={say("Plan")} items={[
        { label: say("Plan"), value: organization.plan, note: say(String(entitlements.subscriptionStatus)) },
        { label: say("Runs until"), value: entitlements.renewsAt || say("Not set"), note: entitlements.isExpired ? say("Run out. Renew to open it again.") : organization.scheduledPlanChange ? `${say("Changes to")} ${organization.scheduledPlanChange.toPlan}, ${organization.scheduledPlanChange.effectiveAt}` : undefined },
        { label: say("Campaigns"), value: number(activeCampaigns), note: `${say("of")} ${say(String(currentPlan.campaignLimit))}` },
        { label: say("Signatures"), value: number(monthlySigners), note: `${say("of")} ${number(limits.signatures)}` },
        { label: say("Paper sheets"), value: number(monthlyScans), note: `${say("of")} ${number(limits.scans)}` }
      ]} />

      <section className="v-run-block"><h2>{say("Change the plan")}</h2>
        <p className="v-run-note">{say("These change the record of the plan. No money is taken here.")}</p>
        <ul className="v-rows">
          {next && <li><div><strong>{say("Move up")}</strong><p>{next.name}. {next.description}</p></div><button className="primary-button" type="button" onClick={() => onUpgradePlan(next.name)}>{say("Move up to")} {next.name}</button></li>}
          <li><div><strong>{say("Renew")}</strong><p>{say("Starts a new paid period.")}</p><label className="v-find v-inline v-days"><span>{say("Days")}</span><input type="number" min="1" value={renewDays} onChange={(event) => setRenewDays(Math.max(1, Number(event.target.value) || 30))} /></label></div><button className="secondary-button" type="button" onClick={() => onRenewSubscription(renewDays)}>{say("Renew")}</button></li>
          <li><div><strong>{say("Give more days")}</strong><p>{say("Moves the end date of the present period.")}</p><label className="v-find v-inline v-days"><span>{say("Days")}</span><input type="number" min="1" value={extendDays} onChange={(event) => setExtendDays(Math.max(1, Number(event.target.value) || 7))} /></label></div><button className="secondary-button" type="button" onClick={() => onExtendSubscription(extendDays)}>{say("Give days")}</button></li>
          <li><div><strong>{say("How it is billed")}</strong><label className="v-find v-inline"><span className="v-hide">{say("How it is billed")}</span><select value={organization.billingCadence ?? "monthly"} onChange={(event) => onChangeBillingCycle(event.target.value as BillingCadence)}>{cadences.map(([id, name]) => <option key={id} value={id}>{say(name)}</option>)}</select></label></div><span /></li>
          {organization.plan !== "Starter" && <li><div><strong>{say("Move down to Starter")}</strong><p>{say("When the present period ends. Nothing is deleted.")}</p></div><button className="secondary-button" type="button" onClick={() => onDowngradePlan("Starter", "period_end")}>{say("Move down")}</button></li>}
          <li><div><strong>{say(suspended ? "Open again" : "Pause the workspace")}</strong><p>{say(suspended ? "The workspace works again as before." : "Nobody can publish or collect until it is opened again. Records are kept.")}</p>
            {!suspended && <label className="v-find v-inline"><span>{say("Reason")}</span><input value={suspendReason} onChange={(event) => setSuspendReason(event.target.value)} /></label>}</div>
            {suspended ? <button className="primary-button" type="button" onClick={onReactivateSubscription}>{say("Open again")}</button> : <button className="secondary-button" type="button" disabled={!suspendReason.trim()} onClick={() => onSuspendSubscription(suspendReason.trim())}>{say("Pause")}</button>}</li>
          <li><div><strong>{say("End the plan")}</strong><p>{say("When the present period ends. Records are kept.")}</p></div><button className="secondary-button" type="button" onClick={() => onCancelSubscription(true)}>{say("End at period end")}</button></li>
        </ul>
      </section>

      <section className="v-run-block"><h2>{say("Add to the plan")}</h2>
        <p className="v-run-note">{say("Added to what the plan already gives. Take the payment first; none is taken here.")}</p>
        <table className="v-run-table"><thead><tr><th>{say("Extra")}</th><th className="num">{say("Price")}</th><th className="num">{say("Has now")}</th><th><span className="v-hide">{say("Add")}</span></th></tr></thead><tbody>
          {ADD_ON_QUICK_BUYS.map((addOn) => { const has = { ocr_pages: limits.ocrPages, operator_seats: limits.seats, storage_mb: limits.storageMb, ai_credits: limits.aiCredits, sms_credits: limits.smsCredits, whatsapp_credits: limits.whatsappCredits }[addOn.request.kind as string]; return <tr key={addOn.label}>
            <th scope="row">{say(addOn.label)}</th><td className="num" data-label={say("Price")}>₹{number(addOn.request.priceInr ?? 0)}</td><td className="num" data-label={say("Has now")}>{has === undefined ? "—" : number(has)}</td>
            <td><button className="v-quiet" type="button" aria-label={`${say("Add")}: ${say(addOn.label)}`} onClick={() => onPurchaseAddOn(addOn.request)}>{say("Add")}</button></td></tr>; })}
        </tbody></table>
      </section>

      <section className="v-run-block"><h2>{say("What the plan opens")}</h2>
        <ul className="v-columns">{[...enabledFeatures, ...disabledFeatures].map((key) => <li key={key}><StatusText tone={entitlements.features[key] ? "ok" : "plain"}>{say(FEATURE_LABELS[key] ?? key)}</StatusText><span className={entitlements.features[key] ? "v-hide" : undefined}>{say(entitlements.features[key] ? "Open" : "Closed")}</span></li>)}</ul>
      </section>

      <section className="v-run-block"><h2>{say("History")}</h2>
        {log.length === 0 ? <p>{say("No change to the plan yet.")}</p> :
          <table className="v-run-table"><thead><tr><th>{say("What happened")}</th><th>{say("When")}</th><th>{say("Who")}</th></tr></thead><tbody>{log.slice(0, 25).map((entry) => <tr key={entry.id}><th scope="row">{entry.action}{entry.reason && <small>{entry.reason}</small>}{entry.fromPlan && entry.toPlan && entry.fromPlan !== entry.toPlan && <small>{entry.fromPlan} – {entry.toPlan}</small>}</th><td data-label={say("When")}>{entry.at}</td><td data-label={say("Who")}>{entry.actor}</td></tr>)}</tbody></table>}
      </section>
    </div>
  );
}
