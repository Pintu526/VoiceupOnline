import {
  Bot,
  Building2,
  CreditCard,
  DatabaseBackup,
  Download,
  FlaskConical,
  HardDrive,
  Image as ImageIcon,
  LockKeyhole,
  Mail,
  MapPin,
  MessageSquare,
  PhoneCall,
  ShieldCheck,
  Settings,
  UsersRound,
  WalletCards
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type {
  BillingCadence,
  BillingPlan,
  CommercialPackage,
  IntegrationSettings,
  LocationGovernanceLevel,
  Organization,
  PrepaidWalletMode
} from "../../types";
import type { Campaign, ScanReviewItem, Signer } from "../../types";
import type { LocationDeletions, LocationOverrides } from "../../geography";
import type { PersistedLocationReference } from "../../businessOs/location/persistence/PersistedLocationReference.ts";
import {
  getOnboardingOtpPolicy,
  invokeWorkspaceLocationCatalog,
  updateOnboardingOtpPolicy
} from "../../backend";
import {
  DEFAULT_ONBOARDING_OTP_POLICY,
  type OnboardingOtpChannel,
  type OnboardingOtpPolicy
} from "../../onboardingOtpPolicy";
import {
  SaasLocationGovernancePicker,
  type LegacyLocationGovernanceLabels
} from "../../businessOs/location/ui";
import { subscriptionPlans } from "../../data";
import { Panel } from "../../ui/Panel";
import { Field } from "../../ui/Field";
import { UsageCard } from "../../ui/UsageCard";
import { PlanCard } from "../../ui/PlanCard";
import { SectionTabs } from "../../ui/SectionTabs";
import {
  calculateSubscriptionEstimate,
  createProviderReadySignaturePin,
  formatInr,
  formatPlanLimit,
  getActiveCampaignCount,
  getEffectiveMessageLimit,
  getEffectiveScanLimit,
  getEffectiveSignatureLimit,
  getMonthlyScanCount,
  getMonthlySignerCount,
  getSignatureWalletCapacity,
  getSubscriptionBlockReason,
  getSubscriptionPlan,
  getSubscriptionStatusDetail,
  getTrialCountdownLabel,
  isFeatureIncludedInPlan,
  pricingFeatureCatalog
} from "../../utils/subscription";
import { getLocationGovernance } from "../../utils/campaign";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase, tell } from "../../i18n/phrases";
import { problemOf, problemSentence } from "../../design/problem";
import { Facts, StatusText } from "../../design/kit";
import { SubscriptionEntitlementsPanel } from "./SubscriptionEntitlementsPanel";
import { GovernanceAdministrationPanel } from "../../businessOs/governance/GovernanceAdministrationPanel";
import type { AddOnPurchaseRequest } from "../../entitlements";

type SaasSection = "organization" | "usage" | "packages" | "integrations" | "otp" | "governance" | "plans" | "entitlements";

interface SaasTabProps {
  saasSection: SaasSection;
  setSaasSection: React.Dispatch<React.SetStateAction<SaasSection>>;
  organization: Organization;
  setOrganization: React.Dispatch<React.SetStateAction<Organization>>;
  campaigns: Campaign[];
  activeCampaign?: Campaign;
  signers: Signer[];
  scanItems: ScanReviewItem[];
  commercialPackages: CommercialPackage[];
  setCommercialPackages: React.Dispatch<React.SetStateAction<CommercialPackage[]>>;
  integrations: IntegrationSettings;
  setIntegrations: React.Dispatch<React.SetStateAction<IntegrationSettings>>;
  locationOverrides: LocationOverrides;
  locationDeletions: LocationDeletions;
  onSelectSubscriptionPlan: (planName: BillingPlan) => void;
  onStartOneDayTrial: () => void;
  onActivateSubscriptionManually: () => void;
  onMarkSubscriptionPastDue: () => void;
  onCancelSubscription: () => void;
  onApplyCommercialPackage: (pkg: CommercialPackage) => void;
  onUpgradeSubscriptionPlan: (planName: BillingPlan) => void;
  onDowngradeSubscriptionPlan: (planName: BillingPlan, effective?: "immediately" | "period_end") => void;
  onRenewSubscriptionPeriod: (periodDays: number) => void;
  onExtendSubscriptionPeriod: (extraDays: number) => void;
  onSuspendSubscriptionWithReason: (reason: string) => void;
  onReactivateSuspendedSubscription: () => void;
  onCancelSubscriptionLifecycle: (atPeriodEnd: boolean) => void;
  onChangeSubscriptionBillingCycle: (cadence: BillingCadence) => void;
  onPurchaseEntitlementAddOn: (request: AddOnPurchaseRequest) => void;
  onAuditIntegrationUpdate: () => void;
}

const channelNames: Record<OnboardingOtpChannel, string> = { email: "Email", sms: "SMS", whatsapp: "WhatsApp" };
const billingCadenceOptions: Array<{ value: BillingCadence; label: string }> = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
  { value: "campaign_duration", label: "Campaign duration based" },
  { value: "supporter_count", label: "Supporter count based" },
  { value: "feature_based", label: "Feature based" },
  { value: "enterprise_quote", label: "Custom enterprise quote" }
];

const prepaidWalletModes: Array<{ value: PrepaidWalletMode; label: string }> = [
  { value: "online_payment", label: "Online payment" },
  { value: "cash", label: "Cash collection" },
  { value: "donation", label: "Donation credit" },
  { value: "manual", label: "Manual admin credit" }
];

export function SaasTab({
  saasSection,
  setSaasSection,
  organization,
  setOrganization,
  campaigns,
  activeCampaign,
  signers,
  scanItems,
  commercialPackages,
  setCommercialPackages,
  integrations,
  setIntegrations,
  locationOverrides,
  locationDeletions,
  onSelectSubscriptionPlan,
  onStartOneDayTrial,
  onActivateSubscriptionManually,
  onMarkSubscriptionPastDue,
  onCancelSubscription,
  onApplyCommercialPackage,
  onUpgradeSubscriptionPlan,
  onDowngradeSubscriptionPlan,
  onRenewSubscriptionPeriod,
  onExtendSubscriptionPeriod,
  onSuspendSubscriptionWithReason,
  onReactivateSuspendedSubscription,
  onCancelSubscriptionLifecycle,
  onChangeSubscriptionBillingCycle,
  onPurchaseEntitlementAddOn,
  onAuditIntegrationUpdate
}: SaasTabProps) {
  const { t, language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const saasTabs = [
    { id: "organization", label: say("Workspace") },
    { id: "usage", label: say("Use this month") },
    { id: "entitlements", label: say("Plan") },
    { id: "plans", label: say("Prices") },
    { id: "packages", label: say("Extra credits") },
    { id: "integrations", label: say("Connected services") },
    { id: "otp", label: say("OTP Verification") },
    { id: "governance", label: say("VoiceUp rules") }
  ];
  const [otpPolicy, setOtpPolicy] = useState<OnboardingOtpPolicy>(DEFAULT_ONBOARDING_OTP_POLICY);
  const [otpPolicyScope, setOtpPolicyScope] = useState<"platform" | "application">("application");
  const [otpPolicyMessage, setOtpPolicyMessage] = useState("");
  const [otpPolicySaving, setOtpPolicySaving] = useState(false);
  const [governanceApplicationId, setGovernanceApplicationId] = useState<"campaignos" | "engine">("campaignos");
  const locationGovernance = getLocationGovernance(organization);
  const governanceValues: LegacyLocationGovernanceLabels = {
    state: locationGovernance.state,
    district: locationGovernance.district,
    block: locationGovernance.block,
    panchayat: locationGovernance.panchayat
  };
  const currentPlan = getSubscriptionPlan(organization.plan);
  const pricingEstimate = calculateSubscriptionEstimate(organization);
  const enabledFeatureKeys = new Set(organization.enabledFeatureKeys ?? []);
  const walletCapacity = getSignatureWalletCapacity(organization);
  const activeMonthlySigners = getMonthlySignerCount(signers);
  const organizationReference =
    typeof organization.id === "string" && organization.id.trim()
      ? organization.id.trim().toUpperCase()
      : "ORG";
  const invoiceReference =
    organization.paymentReference ||
    `${organizationReference}-${new Date().toISOString().slice(0, 7)}`;

  useEffect(() => {
    if (saasSection !== "otp") return;
    let active = true;
    void getOnboardingOtpPolicy()
      .then((policy) => {
        if (!active) return;
        setOtpPolicy(policy);
        setOtpPolicyMessage("");
      })
      .catch((error) => {
        if (active) setOtpPolicyMessage(`${phrase(language, "The present rule could not be read.")} ${problemSentence(problemOf(error), language)}`);
      });
    return () => { active = false; };
  }, [saasSection, language]);

  function toggleOtpChannel(channel: OnboardingOtpChannel, enabled: boolean) {
    setOtpPolicy((current) => {
      const enabledChannels = enabled
        ? Array.from(new Set([...current.enabledChannels, channel]))
        : current.enabledChannels.filter((candidate) => candidate !== channel);
      const defaultChannel = enabledChannels.includes(current.defaultChannel)
        ? current.defaultChannel
        : enabledChannels.find((candidate) => current.operationalChannels.includes(candidate)) ?? "email";
      return { ...current, enabledChannels, defaultChannel };
    });
  }

  async function saveOtpPolicy() {
    setOtpPolicySaving(true);
    setOtpPolicyMessage("");
    try {
      const resolved = await updateOnboardingOtpPolicy({
        scope: otpPolicyScope,
        verificationRequired: otpPolicy.verificationRequired,
        enabledChannels: otpPolicy.enabledChannels,
        defaultChannel: otpPolicy.defaultChannel
      });
      setOtpPolicy(resolved);
      setOtpPolicyMessage(say("Saved. The server now follows it."));
    } catch (error) {
      setOtpPolicyMessage(`${say("Not saved.")} ${problemSentence(problemOf(error), language)}`);
    } finally {
      setOtpPolicySaving(false);
    }
  }

  const updateLocationGovernance = useCallback((
    values: LegacyLocationGovernanceLabels,
    locationReference: PersistedLocationReference | null
  ) => {
    setOrganization((current) => ({
      ...current,
      locationGovernance: {
        ...getLocationGovernance(current),
        state: values.state,
        district: values.district,
        block: values.block,
        panchayat: values.panchayat,
        locationReference
      }
    }));
  }, [setOrganization]);

  function updateFeatureAddOn(featureKey: string, enabled: boolean) {
    const next = new Set(organization.enabledFeatureKeys ?? []);
    if (enabled) next.add(featureKey);
    else next.delete(featureKey);
    setOrganization({
      ...organization,
      enabledFeatureKeys: Array.from(next)
    });
  }

  function generateSignatureWalletPin() {
    setOrganization({
      ...organization,
      lastSignaturePin: createProviderReadySignaturePin(organization.signaturePinPrefix ?? "VUP")
    });
  }

  return (
    <section className="v-run v-settings">
      <SectionTabs
        label={say("Parts of settings")}
        tabs={saasTabs}
        activeTab={saasSection}
        onChange={(tab) => setSaasSection(tab as SaasSection)}
      />

      {saasSection === "organization" && (
        <Panel title={say("This workspace")} icon={<Building2 />}>
          <form className="form-grid">
            <h3 className="wide v-form-part">{say("Name and contact")}</h3>
            <Field label={t("organization.name")}>
              <input
                placeholder={t("organization.namePlaceholder")}
                value={organization.name}
                onChange={(e) => setOrganization({ ...organization, name: e.target.value })}
              />
            </Field>
            <Field label={t("organization.ownerEmail")}>
              <input
                type="email"
                placeholder="owner@example.org"
                value={organization.ownerEmail}
                onChange={(e) =>
                  setOrganization({ ...organization, ownerEmail: e.target.value })
                }
              />
            </Field>
            <Field label={t("organization.billingEmail")}>
              <input
                type="email"
                placeholder="billing@example.org"
                value={organization.billingEmail}
                onChange={(e) =>
                  setOrganization({ ...organization, billingEmail: e.target.value })
                }
              />
            </Field>
            <h3 className="wide v-form-part">{say("Plan and limits")}</h3>
            <Field label={t("organization.subscriptionPlan")}>
              <select
                value={currentPlan.name}
                onChange={(e) => onSelectSubscriptionPlan(e.target.value as BillingPlan)}
              >
                {subscriptionPlans.map((plan) => (
                  <option key={plan.name} value={plan.name}>{plan.name}</option>
                ))}
              </select>
            </Field>
            <Field label={t("organization.subscriptionStatus")}>
              <select
                value={organization.subscriptionStatus}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    subscriptionStatus: e.target.value as Organization["subscriptionStatus"]
                  })
                }
              >
                <option value="Trial">{t("organization.status.trial")}</option>
                <option value="Active">{t("organization.status.active")}</option>
                <option value="Past due">{t("organization.status.pastDue")}</option>
                <option value="Cancelled">{t("organization.status.cancelled")}</option>
              </select>
            </Field>
            <Field label={t("organization.trialEnds")}>
              <input
                type="date"
                value={organization.trialEndsAt}
                onChange={(e) =>
                  setOrganization({ ...organization, trialEndsAt: e.target.value })
                }
              />
            </Field>
            <Field label={t("organization.teamSeats")}>
              <input
                type="number"
                min="1"
                value={organization.seats}
                onChange={(e) =>
                  setOrganization({ ...organization, seats: Number(e.target.value) })
                }
              />
            </Field>
            <Field label={t("organization.monthlySignatureLimit")}>
              <input
                type="number"
                min="0"
                value={organization.monthlySignatureLimit}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    monthlySignatureLimit: Number(e.target.value)
                  })
                }
              />
            </Field>
            <Field label={t("organization.monthlyScanLimit")}>
              <input
                type="number"
                min="0"
                value={organization.monthlyScanLimit}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    monthlyScanLimit: Number(e.target.value)
                  })
                }
              />
            </Field>
            <Field label={t("organization.monthlyMessageLimit")}>
              <input
                type="number"
                min="0"
                value={organization.monthlyMessageLimit ?? 0}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    monthlyMessageLimit: Number(e.target.value)
                  })
                }
              />
            </Field>
            <Field label={t("organization.paymentReference")}>
              <input
                placeholder={t("organization.paymentReferencePlaceholder")}
                value={organization.paymentReference}
                onChange={(e) =>
                  setOrganization({ ...organization, paymentReference: e.target.value })
                }
              />
            </Field>
            <h3 className="wide v-form-part">{say("Web address and look")}</h3>
            <Field label={t("organization.customDomain")}>
              <input
                placeholder="campaigns.customer.in"
                value={organization.customDomain}
                onChange={(e) =>
                  setOrganization({ ...organization, customDomain: e.target.value })
                }
              />
            </Field>
            <label className="check-row wide">
              <input
                type="checkbox"
                checked={organization.customBranding}
                onChange={(e) =>
                  setOrganization({ ...organization, customBranding: e.target.checked })
                }
              />
              {t("organization.enableCustomBranding")}
            </label>
          </form>
        </Panel>
      )}

      {saasSection === "organization" && (
        <Panel title={say("Area of the campaigns")} icon={<MapPin />}>
          <div className="form-grid">
            <SaasLocationGovernancePicker
              workspaceId={organization.id}
              values={governanceValues}
              onChange={updateLocationGovernance}
              transport={invokeWorkspaceLocationCatalog}
            />
            <Field label={t("organization.lockLevel")}>
              <select
                value={locationGovernance.lockLevel}
                onChange={(event) =>
                  setOrganization({
                    ...organization,
                    locationGovernance: {
                      ...locationGovernance,
                      lockLevel: event.target.value as LocationGovernanceLevel
                    }
                  })
                }
              >
                <option value="none">{t("organization.location.none")}</option>
                <option value="state">{t("organization.location.state")}</option>
                <option value="district">{t("organization.location.district")}</option>
                <option value="block">{t("organization.location.block")}</option>
                <option value="panchayat">{t("organization.location.panchayat")}</option>
              </select>
            </Field>
            <div className="wide geography-governance-summary">
              <strong>{t("organization.locationLock")}: {t(`organization.location.${locationGovernance.lockLevel}`)}</strong>
              <span>
                {t("organization.locationLockHelp")}
              </span>
            </div>
          </div>
        </Panel>
      )}

      {saasSection === "organization" && (
        <Panel title={say("What is ready")} icon={<ShieldCheck />}>
          <table className="v-run-table"><thead><tr><th>{say("Part")}</th><th>{say("Status")}</th><th>{say("Next step")}</th></tr></thead><tbody>
            {([
              ["Name and owner", Boolean(organization.name && organization.ownerEmail), "Give the workspace a name and an owner email above."],
              ["Plan running", organization.subscriptionStatus === "Active", "Start or renew the plan under Plan."],
              ["Area set", locationGovernance.lockLevel !== "none", "Choose an area above if campaigns must stay inside it."],
              ["Own web address", Boolean(organization.customDomain), "Write the web address above. VoiceUp then connects it."],
              ["Own logo and colours", organization.customBranding, "Tick the box above. The logo is added in each campaign."],
              ["Consent text in every campaign", campaigns.length > 0 && campaigns.every((campaign) => campaign.consentText?.trim()), "Open each campaign and fill in the consent text."]
            ] as const).map(([name, ready, next]) => <tr key={name}><th scope="row">{say(name)}</th><td data-label={say("Status")}><StatusText tone={ready ? "ok" : "plain"}>{say(ready ? "Ready" : "Not yet")}</StatusText></td><td>{ready ? "—" : say(next)}</td></tr>)}
          </tbody></table>
          <p className="v-run-note">{say("Team roles are given under Organise. Every change is listed under Activity. Copying the whole workspace out and deleting old records automatically are not available yet.")}</p>
        </Panel>
      )}

      {saasSection === "usage" && (
        <Panel title={t("settings.usage.title")} icon={<WalletCards />}>
          <Facts label={say("Use this month")} items={[
            { label: t("settings.usage.currentPlan"), value: currentPlan.name, note: tell(organization.subscriptionStatus === "Trial" ? getTrialCountdownLabel(organization) : getSubscriptionStatusDetail(organization)) },
            { label: t("settings.usage.activeCampaigns"), value: `${number(getActiveCampaignCount(campaigns))} / ${say(String(formatPlanLimit(currentPlan.campaignLimit)))}`, note: say("live or paused") },
            { label: say("Signatures"), value: number(activeMonthlySigners), note: `${say("of")} ${number(getEffectiveSignatureLimit(organization))}` },
            { label: say("Paper sheets"), value: number(getMonthlyScanCount(scanItems)), note: `${say("of")} ${number(getEffectiveScanLimit(organization))}` },
            { label: say("Messages"), value: number(getEffectiveMessageLimit(organization)), note: say("allowed; none are sent yet") }
          ]} />
          <p className="v-run-note">{t("settings.packages.wallet")}: {organization.prepaidWalletEnabled ? `${formatInr(organization.signatureWalletBalanceInr ?? 0)}, ${number(walletCapacity)} ${t("settings.usage.signCapacity")}` : t("settings.usage.walletDisabled")} {say("Reference for a bill")}: {invoiceReference}, {tell(pricingEstimate.label)}.</p>
          <h3 className="v-run-next">{say("Give extra")}</h3>
          <div className="form-grid">
            <Field label={t("settings.usage.extraSignatureCredits")}>
              <input
                type="number"
                min="0"
                value={organization.bonusSignatureCredits ?? 0}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    bonusSignatureCredits: Number(e.target.value)
                  })
                }
              />
            </Field>
            <Field label={t("settings.usage.extraScanCredits")}>
              <input
                type="number"
                min="0"
                value={organization.bonusScanCredits ?? 0}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    bonusScanCredits: Number(e.target.value)
                  })
                }
              />
            </Field>
            <Field label={t("settings.usage.extraMessageCredits")}>
              <input
                type="number"
                min="0"
                value={organization.bonusMessageCredits ?? 0}
                onChange={(e) =>
                  setOrganization({
                    ...organization,
                    bonusMessageCredits: Number(e.target.value)
                  })
                }
              />
            </Field>
          </div>
          <div className="button-row">
            <button className="secondary-button" type="button" onClick={onStartOneDayTrial}>
              {t("settings.usage.startTrial")}
            </button>
            <button
              className="primary-button"
              type="button"
              onClick={onActivateSubscriptionManually}
            >
              {t("settings.usage.activateManually")}
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={onMarkSubscriptionPastDue}
            >
              {t("settings.usage.markPastDue")}
            </button>
            <button className="secondary-button" type="button" onClick={onCancelSubscription}>
              {t("common.cancel")}
            </button>
          </div>
          {getSubscriptionBlockReason(organization) && (
            <p className="error-message">{tell(getSubscriptionBlockReason(organization))}</p>
          )}
        </Panel>
      )}

      {saasSection === "packages" && (
        <Panel title={t("settings.packages.title")} icon={<WalletCards />}>
          <div className="package-grid">
            {commercialPackages.map((pkg) => (
              <div className="package-card" key={pkg.id}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={pkg.active}
                    onChange={(e) =>
                      setCommercialPackages((current) =>
                        current.map((item) =>
                          item.id === pkg.id ? { ...item, active: e.target.checked } : item
                        )
                      )
                    }
                  />
                  {t("settings.packages.active")}
                </label>
                <Field label={t("settings.packages.packageName")}>
                  <input
                    value={pkg.name}
                    onChange={(e) =>
                      setCommercialPackages((current) =>
                        current.map((item) =>
                          item.id === pkg.id ? { ...item, name: e.target.value } : item
                        )
                      )
                    }
                  />
                </Field>
                <Field label={t("settings.packages.priceInr")}>
                  <input
                    type="number"
                    min="0"
                    value={pkg.priceInr}
                    onChange={(e) =>
                      setCommercialPackages((current) =>
                        current.map((item) =>
                          item.id === pkg.id
                            ? { ...item, priceInr: Number(e.target.value) }
                            : item
                        )
                      )
                    }
                  />
                </Field>
                <div className="package-credit-row">
                  <span>{t("settings.packages.signatures")}: {pkg.signatureCredits.toLocaleString()}</span>
                  <span>{t("settings.packages.scans")}: {pkg.scanCredits.toLocaleString()}</span>
                  <span>{t("settings.packages.messages")}: {pkg.messageCredits.toLocaleString()}</span>
                </div>
                <p>{say(pkg.description)}</p>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => onApplyCommercialPackage(pkg)}
                >
                  {t("settings.packages.grantCredits")}
                </button>
              </div>
            ))}
          </div>
          <p className="info-message">
            {t("settings.packages.manualPaymentHelp")}
          </p>
          <div className="wallet-config-panel">
            <div>
              <span className="eyebrow">{t("settings.packages.wallet")}</span>
              <h3>{t("settings.packages.configurablePrice")}</h3>
              <p>{t("settings.packages.walletHelp")}</p>
            </div>
            <div className="form-grid">
              <label className="check-row wide">
                <input
                  type="checkbox"
                  checked={organization.prepaidWalletEnabled ?? false}
                  onChange={(e) =>
                    setOrganization({ ...organization, prepaidWalletEnabled: e.target.checked })
                  }
                />
                {t("settings.packages.enableWallet")}
              </label>
              <Field label={t("settings.packages.collectionMode")}>
                <select
                  value={organization.prepaidWalletMode ?? "online_payment"}
                  onChange={(e) =>
                    setOrganization({
                      ...organization,
                      prepaidWalletMode: e.target.value as PrepaidWalletMode
                    })
                  }
                >
                  {prepaidWalletModes.map((mode) => (
                    <option key={mode.value} value={mode.value}>{t(`settings.packages.modes.${mode.value}`)}</option>
                  ))}
                </select>
              </Field>
              <Field label={t("settings.packages.pricePerSign")}>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={organization.signaturePriceInr ?? currentPlan.pricePerSignatureInr ?? 1}
                  onChange={(e) =>
                    setOrganization({ ...organization, signaturePriceInr: Number(e.target.value) })
                  }
                />
              </Field>
              <Field label={t("settings.packages.walletBalance")}>
                <input
                  type="number"
                  min="0"
                  value={organization.signatureWalletBalanceInr ?? 0}
                  onChange={(e) =>
                    setOrganization({ ...organization, signatureWalletBalanceInr: Number(e.target.value) })
                  }
                />
              </Field>
              <Field label={t("settings.packages.pinPrefix")}>
                <input
                  value={organization.signaturePinPrefix ?? "VUP"}
                  onChange={(e) =>
                    setOrganization({ ...organization, signaturePinPrefix: e.target.value })
                  }
                />
              </Field>
            </div>
            <div className="wallet-summary-grid">
              <div>
                <span className="eyebrow">{t("settings.packages.estimatedSigns")}</span>
                <strong>{walletCapacity.toLocaleString()}</strong>
                <small>{t("settings.packages.balanceHelp")}</small>
              </div>
              <div>
                <span className="eyebrow">{t("settings.packages.lastPin")}</span>
                <strong>{organization.lastSignaturePin ?? t("settings.packages.notGenerated")}</strong>
                <small>{t("settings.packages.pinHelp")}</small>
              </div>
              <button className="secondary-button" type="button" onClick={generateSignatureWalletPin}>
                {t("settings.packages.generatePin")}
              </button>
            </div>
          </div>
        </Panel>
      )}

      {saasSection === "integrations" && (
        <Panel title={t("integrations.title")} icon={<Settings />}>
          <p className="v-run-note">{say("Nothing is sent and no money moves from here. A service starts only after VoiceUp has put its secret key on the server and tested it.")}</p>
          <table className="v-run-table"><thead><tr><th>{say("Service")}</th><th>{say("Chosen below")}</th><th>{say("Status")}</th></tr></thead><tbody>
            {([
              ["Payments", integrations.razorpayKeyId ? "Razorpay" : ""], ["WhatsApp", integrations.whatsappProvider], ["SMS", integrations.smsProvider], ["Email", integrations.emailProvider], ["Files", integrations.storageProvider], ["Visitor counts", integrations.analyticsProvider]
            ] as const).map(([name, provider]) => { const chosen = Boolean(provider) && provider !== "Not configured"; return <tr key={name}><th scope="row">{say(name)}</th><td data-label={say("Chosen below")}>{chosen ? provider : "—"}</td><td data-label={say("Status")}><StatusText tone={chosen ? "wait" : "plain"}>{say(chosen ? "Chosen, not confirmed here" : "Not connected")}</StatusText></td></tr>; })}
          </tbody></table>
          <h3 className="v-run-next">{say("Choose services")}</h3>
          <form className="form-grid">
            <Field label={t("integrations.fields.razorpayKey")}>
              <input
                placeholder="rzp_live_xxxxx"
                value={integrations.razorpayKeyId}
                onChange={(e) =>
                  setIntegrations({ ...integrations, razorpayKeyId: e.target.value })
                }
                onBlur={onAuditIntegrationUpdate}
              />
            </Field>
            <Field label={t("integrations.fields.razorpayReference")}>
              <input
                value={integrations.razorpayPlanReference}
                onChange={(e) =>
                  setIntegrations({ ...integrations, razorpayPlanReference: e.target.value })
                }
              />
            </Field>
            <Field label={t("integrations.fields.whatsappProvider")}>
              <select
                value={integrations.whatsappProvider}
                onChange={(e) =>
                  setIntegrations({
                    ...integrations,
                    whatsappProvider: e.target.value as IntegrationSettings["whatsappProvider"]
                  })
                }
              >
                {[
                  "Not configured",
                  "Gupshup",
                  "MSG91",
                  "Interakt",
                  "AiSensy",
                  "Twilio",
                  "Airtel IQ"
                ].map((provider) => (
                  <option key={provider} value={provider}>{provider === "Not configured" ? t("integrations.status.notconfigured") : provider}</option>
                ))}
              </select>
            </Field>
            <Field label={t("integrations.fields.whatsappSender")}>
              <input
                value={integrations.whatsappSenderId}
                onChange={(e) =>
                  setIntegrations({ ...integrations, whatsappSenderId: e.target.value })
                }
              />
            </Field>
            <Field label={t("integrations.fields.smsProvider")}>
              <select
                value={integrations.smsProvider}
                onChange={(e) =>
                  setIntegrations({
                    ...integrations,
                    smsProvider: e.target.value as IntegrationSettings["smsProvider"]
                  })
                }
              >
                {["Not configured", "MSG91", "Gupshup", "Twilio", "Airtel IQ"].map(
                  (provider) => (
                    <option key={provider} value={provider}>{provider === "Not configured" ? t("integrations.status.notconfigured") : provider}</option>
                  )
                )}
              </select>
            </Field>
            <Field label={t("integrations.fields.smsSender")}>
              <input
                value={integrations.smsSenderId}
                onChange={(e) =>
                  setIntegrations({ ...integrations, smsSenderId: e.target.value })
                }
              />
            </Field>
            <Field label={t("integrations.fields.emailProvider")}>
              <select
                value={integrations.emailProvider}
                onChange={(e) =>
                  setIntegrations({
                    ...integrations,
                    emailProvider: e.target.value as IntegrationSettings["emailProvider"]
                  })
                }
              >
                {["Not configured", "Resend", "SendGrid", "Amazon SES"].map((provider) => (
                  <option key={provider} value={provider}>{provider === "Not configured" ? t("integrations.status.notconfigured") : provider}</option>
                ))}
              </select>
            </Field>
            <Field label={t("integrations.fields.senderEmail")}>
              <input
                value={integrations.emailSender}
                onChange={(e) =>
                  setIntegrations({ ...integrations, emailSender: e.target.value })
                }
              />
            </Field>
            <Field label={t("integrations.fields.storageProvider")}>
              <select
                value={integrations.storageProvider}
                onChange={(e) =>
                  setIntegrations({
                    ...integrations,
                    storageProvider: e.target.value as IntegrationSettings["storageProvider"]
                  })
                }
              >
                {["Supabase Storage", "AWS S3", "Not configured"].map((provider) => (
                  <option key={provider} value={provider}>{provider === "Not configured" ? t("integrations.status.notconfigured") : provider}</option>
                ))}
              </select>
            </Field>
            <Field label={t("integrations.fields.storageBucket")}>
              <input
                value={integrations.storageBucket}
                onChange={(e) =>
                  setIntegrations({ ...integrations, storageBucket: e.target.value })
                }
              />
            </Field>
            <Field label={t("integrations.fields.analyticsProvider")}>
              <select
                value={integrations.analyticsProvider}
                onChange={(e) =>
                  setIntegrations({
                    ...integrations,
                    analyticsProvider: e.target
                      .value as IntegrationSettings["analyticsProvider"]
                  })
                }
              >
                {["Not configured", "Vercel Analytics", "PostHog", "Plausible"].map(
                  (provider) => (
                    <option key={provider} value={provider}>{provider === "Not configured" ? t("integrations.status.notconfigured") : provider}</option>
                  )
                )}
              </select>
            </Field>
            <Field label={t("integrations.fields.analyticsKey")}>
              <input
                value={integrations.analyticsKey}
                onChange={(e) =>
                  setIntegrations({ ...integrations, analyticsKey: e.target.value })
                }
              />
            </Field>
          </form>
          <p className="info-message">
            {t("integrations.secretsHelp")}
          </p>
        </Panel>
      )}

      {saasSection === "otp" && (
        <Panel title={say("Business OS OTP governance")} icon={<ShieldCheck />}>
          <p className="v-run-note">{say("A new user proves an email or phone number with one code. Email is the safe choice. SMS works only once its service is connected; WhatsApp stays off until VoiceUp has checked its service.")}</p>
          <p>{say("Working now")}: <strong>{otpPolicy.operationalChannels.map((channel) => say(channelNames[channel])).join(", ") || say("None")}</strong></p>
          <div className="form-grid">
            <Field label={say("Applies to")}>
              <select value={otpPolicyScope} onChange={(event) => setOtpPolicyScope(event.target.value as "platform" | "application")}>
                <option value="platform">{say("All of VoiceUp")}</option>
                <option value="application">{say("New CampaignOS users")}</option>
              </select>
            </Field>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={otpPolicy.verificationRequired}
                onChange={(event) => setOtpPolicy({ ...otpPolicy, verificationRequired: event.target.checked })}
              />
              {say("A code is needed")}
            </label>
            {(["email", "sms", "whatsapp"] as OnboardingOtpChannel[]).map((channel) => (
              <label className="checkbox-field" key={channel}>
                <input
                  type="checkbox"
                  checked={otpPolicy.enabledChannels.includes(channel)}
                  disabled={channel === "whatsapp" && otpPolicy.whatsappActivationBlocked}
                  onChange={(event) => toggleOtpChannel(channel, event.target.checked)}
                />
                {say(channel === "email" ? "Email, 8 digits" : channel === "sms" ? "SMS, 6 digits" : "WhatsApp, not available yet")}
              </label>
            ))}
            <Field label={say("Offered first")}>
              <select
                value={otpPolicy.defaultChannel}
                onChange={(event) => setOtpPolicy({
                  ...otpPolicy,
                  defaultChannel: event.target.value as OnboardingOtpChannel
                })}
              >
                {otpPolicy.operationalChannels.map((channel) => (
                  <option key={channel} value={channel}>
                    {say(channelNames[channel])}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="onboarding-actions">
            <span>{say("Only VoiceUp administrators can change this, and every change is recorded.")}</span>
            <button className="primary-button" type="button" onClick={saveOtpPolicy} disabled={otpPolicySaving}>
              {say(otpPolicySaving ? "Saving…" : "Save")}
            </button>
          </div>
          {otpPolicyMessage && <p className="info-message">{otpPolicyMessage}</p>}
        </Panel>
      )}

      {saasSection === "governance" && (
        <>
          <Field label={say("Product")}>
            <select value={governanceApplicationId} onChange={(event) => setGovernanceApplicationId(event.target.value as "campaignos" | "engine")}>
              <option value="campaignos">CampaignOS</option>
              <option value="engine">Engine</option>
            </select>
          </Field>
          <GovernanceAdministrationPanel
            applicationId={governanceApplicationId}
            scope="platform"
            title={say("VoiceUp rules")}
          />
        </>
      )}

      {saasSection === "plans" && (
        <>
          <Panel title={t("settings.plans.calculatorTitle")} icon={<CreditCard />}>
            <div className="pricing-calculator-grid">
              <div className="pricing-controls">
                <div className="form-grid">
                  <Field label={t("settings.plans.plan")}>
                    <select
                      value={currentPlan.name}
                      onChange={(e) => onSelectSubscriptionPlan(e.target.value as BillingPlan)}
                    >
                      {subscriptionPlans.map((plan) => (
                        <option key={plan.name} value={plan.name}>{plan.name}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("settings.plans.pricingModel")}>
                    <select
                      value={organization.billingCadence ?? "monthly"}
                      onChange={(e) =>
                        setOrganization({
                          ...organization,
                          billingCadence: e.target.value as BillingCadence
                        })
                      }
                    >
                      {billingCadenceOptions.map((option) => (
                        <option key={option.value} value={option.value}>{t(`settings.plans.cadence.${option.value}`)}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={t("settings.plans.durationDays")}>
                    <input
                      type="number"
                      min="1"
                      value={organization.campaignDurationDays ?? 30}
                      onChange={(e) =>
                        setOrganization({ ...organization, campaignDurationDays: Number(e.target.value) })
                      }
                    />
                  </Field>
                  <Field label={t("settings.plans.supporterEstimate")}>
                    <input
                      type="number"
                      min="0"
                      value={organization.supporterCountEstimate ?? currentPlan.monthlySignatureLimit}
                      onChange={(e) =>
                        setOrganization({ ...organization, supporterCountEstimate: Number(e.target.value) })
                      }
                    />
                  </Field>
                </div>
                <div className="pricing-feature-grid">
                  {pricingFeatureCatalog.map((feature) => {
                    const included = isFeatureIncludedInPlan(currentPlan.name, feature.key);
                    return (
                      <label className={included ? "pricing-feature-toggle included" : "pricing-feature-toggle"} key={feature.key}>
                        <input
                          type="checkbox"
                          checked={included || enabledFeatureKeys.has(feature.key)}
                          disabled={included}
                          onChange={(e) => updateFeatureAddOn(feature.key, e.target.checked)}
                        />
                        <span>
                          <strong>{say(feature.label)}</strong>
                          <small>
                            {included
                              ? `${t("settings.plans.includedIn")} ${currentPlan.name}`
                              : `${formatInr(feature.addOnPriceInr)} ${t("settings.plans.addOnOrUpgrade")} ${feature.includedFrom}`}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="pricing-estimate-card">
                <span className="eyebrow">{t("settings.plans.estimatedQuote")}</span>
                <strong>{tell(pricingEstimate.label)}</strong>
                <p>{pricingEstimate.cadenceLabel} {t("settings.plans.pricingFor")} {currentPlan.name}</p>
                <ul>
                  {pricingEstimate.lineItems.map((item) => (
                    <li key={item}>{tell(item)}</li>
                  ))}
                </ul>
                <div className="button-row">
                  <button className="primary-button" type="button" onClick={onActivateSubscriptionManually}>
                    {t("settings.plans.markReady")}
                  </button>
                </div>
                <small>{t("settings.plans.noCheckout")}</small>
              </div>
            </div>
          </Panel>

          <Panel title={say("All plans")} icon={<DatabaseBackup />}>
            <table className="v-run-table">
              <thead><tr><th>{t("settings.plans.plan")}</th><th className="num">{t("settings.plans.monthly")}</th><th className="num">{t("settings.plans.quarterly")}</th><th className="num">{t("settings.plans.yearly")}</th><th className="num">{t("settings.plans.campaigns")}</th><th className="num">{t("settings.plans.supporters")}</th><th><span className="v-hide">{t("settings.plans.select")}</span></th></tr></thead>
              <tbody>{subscriptionPlans.map((plan) => { const price = (value: number | null | undefined) => value === null ? t("settings.plans.quote") : formatInr(value ?? plan.monthlyPriceInr ?? 0), now = currentPlan.name === plan.name; return <tr key={plan.name}>
                <th scope="row">{plan.name}<small>{say(plan.description ?? "")}</small></th>
                <td className="num" data-label={t("settings.plans.monthly")}>{price(plan.monthlyPriceInr)}</td><td className="num" data-label={t("settings.plans.quarterly")}>{price(plan.quarterlyPriceInr)}</td><td className="num" data-label={t("settings.plans.yearly")}>{price(plan.yearlyPriceInr)}</td>
                <td className="num" data-label={t("settings.plans.campaigns")}>{say(String(formatPlanLimit(plan.campaignLimit)))}</td><td className="num" data-label={t("settings.plans.supporters")}>{say(String(formatPlanLimit(plan.supporterLimit)))}</td>
                <td>{now ? <StatusText tone="ok">{t("settings.plans.selected")}</StatusText> : <button type="button" className="v-quiet" aria-label={`${t("settings.plans.select")} ${plan.name}`} onClick={() => onSelectSubscriptionPlan(plan.name)}>{t("settings.plans.select")}</button>}</td>
              </tr>; })}</tbody>
            </table>
          </Panel>
        </>
      )}

      {saasSection === "entitlements" && (
        <SubscriptionEntitlementsPanel
          organization={organization}
          campaigns={campaigns}
          signers={signers}
          scanItems={scanItems}
          onUpgradePlan={onUpgradeSubscriptionPlan}
          onDowngradePlan={onDowngradeSubscriptionPlan}
          onRenewSubscription={onRenewSubscriptionPeriod}
          onExtendSubscription={onExtendSubscriptionPeriod}
          onSuspendSubscription={onSuspendSubscriptionWithReason}
          onReactivateSubscription={onReactivateSuspendedSubscription}
          onCancelSubscription={onCancelSubscriptionLifecycle}
          onChangeBillingCycle={onChangeSubscriptionBillingCycle}
          onPurchaseAddOn={onPurchaseEntitlementAddOn}
        />
      )}
    </section>
  );
}
