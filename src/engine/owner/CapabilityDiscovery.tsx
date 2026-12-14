import { discoverCapabilities, ownerPins } from "../businessRegistry";
import { registry } from "../ui/previewFixtures";
import type { Readiness } from "../contracts";
import type { OwnerKey, OwnerTranslate } from "./copy";

const labels: Readonly<Partial<Record<string, OwnerKey>>> = {
  identity: "identity", geography: "geography", multilingual: "multilingual", crm: "crm",
  subscriptions: "subscriptions", payments: "payments", workflows: "workflows", analytics: "analytics",
  referrals: "referrals", rewards: "rewards", "ai-assistance": "aiCapability", notifications: "notifications",
  "catalog.preview": "showcase", "booking.requests": "bookings", "presentation.shell": "preview"
};

const readinessLabels: Record<Readiness, OwnerKey> = {
  READY: "ready", PARTIAL: "partial", MISSING: "missingCapability", DISABLED: "disabled",
  DEPRECATED: "deprecatedCapability", SUSPENDED: "suspendedCapability"
};

export function CapabilityDiscovery({ model, t }: { model: string; t: OwnerTranslate }) {
  const entries = discoverCapabilities(registry, model);
  function label(key: string) {
    const name = key.split("@")[0];
    return Object.prototype.hasOwnProperty.call(labels, name) ? t(labels[name]!) : name;
  }
  return <details className="eo-discovery">
    <summary>{t("discover")}</summary>
    <p>{t("discoveryHelp")}</p>
    <ul>
      {entries.map(({ contract, status, evidence, boundary }) => <li key={contract.key}>
        <details>
          <summary><strong>{label(contract.key)}</strong><span>
            {t(boundary === "inherited" ? "inherited" : boundary === "preview" ? "previewOnly" : "unavailableCapability")}
          </span></summary>
          <dl>
            <dt>{t("configuration")}</dt><dd>{t(boundary === "preview" ? "boundedConfiguration" : "noSettings")}</dd>
            {evidence && <><dt>{t(evidence.scope === "campaign" ? "scopeCampaign" : evidence.scope === "workspace" ? "scopeWorkspace" : "scopeInstallation")}</dt>
              <dd>{t(evidence.state === "existing" ? "existingReadiness" : evidence.state === "limited" ? "limitedReadiness" : "plannedReadiness")}</dd></>}
            {contract.dependencies.length > 0 && <><dt>{t("dependencies")}</dt><dd>{contract.dependencies.map(label).join(", ")}</dd></>}
            <dt>{t("readiness")}</dt><dd data-readiness={status?.effective}>
              {t(status ? readinessLabels[status.effective] : "unavailableCapability")}
              {contract.key === ownerPins.booking && <small>{t("liveBoundary")}</small>}
            </dd>
          </dl>
        </details>
      </li>)}
    </ul>
  </details>;
}
