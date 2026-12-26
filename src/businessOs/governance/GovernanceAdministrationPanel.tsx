import { here, tell } from "../../i18n/phrases";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { Panel } from "../../ui/Panel";
import { Field } from "../../ui/Field";
import {
  loadGovernanceAuditResult,
  loadGovernanceConfigurationResult,
  loadGovernanceProvidersResult,
  loadGovernanceRuntimePolicyResult,
  loadApplicationCapabilitiesResult,
  setApplicationAllocation,
  setGovernanceConfiguration,
  setGovernanceProvider,
  setPlatformPermission,
  type GovernanceAuditRow,
  type GovernanceConfigurationRow,
  type GovernanceLoadErrorKind,
  type GovernanceProviderRow,
  type GovernanceRuntimePolicy,
  type ApplicationCapabilityRow
} from "./governanceClient";

export interface GovernanceAdministrationPanelProps {
  applicationId: "campaignos" | "engine";
  scope: "platform" | "application";
  title?: string;
}

function rpcForCurrentProject() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return null;
  const client = getVoiceupSupabaseClient(url, key);
  return async (fn: string, args: Record<string, unknown>) => await client.rpc(fn, args);
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "Not configured";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function editableValue(row: GovernanceConfigurationRow): string {
  if (row.kind === "set") return JSON.stringify(row.effective ?? []);
  return String(row.effective ?? "");
}

function parseEditedValue(row: GovernanceConfigurationRow, input: string): boolean | number | string[] | null {
  if (row.kind === "flag") {
    if (input === "true") return true;
    if (input === "false") return false;
    return null;
  }
  if (row.kind === "limit") {
    if (!/^\d+$/.test(input)) return null;
    const value = Number(input);
    return Number.isSafeInteger(value) ? value : null;
  }
  try {
    const value = JSON.parse(input);
    return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0)
      ? [...new Set(value)]
      : null;
  } catch {
    return null;
  }
}

export function GovernanceAdministrationPanel({
  applicationId,
  scope,
  title = "Business OS governance"
}: GovernanceAdministrationPanelProps) {
  const rpc = useMemo(() => rpcForCurrentProject(), []);
  const [configuration, setConfiguration] = useState<GovernanceConfigurationRow[]>([]);
  const [capabilities, setCapabilities] = useState<ApplicationCapabilityRow[]>([]);
  const [providers, setProviders] = useState<GovernanceProviderRow[]>([]);
  const [audit, setAudit] = useState<GovernanceAuditRow[]>([]);
  const [runtimePolicy, setRuntimePolicy] = useState<GovernanceRuntimePolicy | null>(null);
  const [sectionErrors, setSectionErrors] = useState<Record<string, { kind: GovernanceLoadErrorKind; message: string } | null>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);

  const loadAllGovernance = useCallback(async () => {
    if (!rpc) {
      setLoading(false);
      setMessage("Governance is unavailable because Supabase is not configured.");
      return;
    }
    setLoading(true);
    const [cfgRes, capRes, provRes, auditRes, policyRes] = await Promise.all([
      loadGovernanceConfigurationResult(rpc, applicationId),
      loadApplicationCapabilitiesResult(rpc, applicationId),
      loadGovernanceProvidersResult(rpc, applicationId),
      loadGovernanceAuditResult(rpc, applicationId),
      loadGovernanceRuntimePolicyResult(rpc, applicationId)
    ]);
    setSectionErrors({
      configuration: cfgRes.ok ? null : { kind: cfgRes.kind, message: cfgRes.message },
      capabilities: capRes.ok ? null : { kind: capRes.kind, message: capRes.message },
      providers: provRes.ok ? null : { kind: provRes.kind, message: provRes.message },
      audit: auditRes.ok ? null : { kind: auditRes.kind, message: auditRes.message }
    });
    if (cfgRes.ok) {
      setConfiguration(cfgRes.data);
      setDrafts(Object.fromEntries(cfgRes.data.map((row) => [row.key, editableValue(row)])));
    }
    if (capRes.ok) setCapabilities(capRes.data);
    if (provRes.ok) setProviders(provRes.data);
    if (auditRes.ok) setAudit(auditRes.data);
    if (policyRes.ok) setRuntimePolicy(policyRes.data);
    setLoading(false);
  }, [applicationId, rpc]);

  useEffect(() => {
    void loadAllGovernance();
  }, [loadAllGovernance]);

  async function saveConfiguration(row: GovernanceConfigurationRow) {
    if (!rpc) return;
    const value = parseEditedValue(row, drafts[row.key] ?? "");
    if (value === null) {
      setMessage(`Invalid value for ${row.key}.`);
      return;
    }
    const saved = await setGovernanceConfiguration(
      rpc,
      scope,
      applicationId,
      row.key,
      value,
      row.version ?? null
    );
    setMessage(saved ? `${row.key} saved.` : `${row.key} was rejected by server policy.`);
    if (saved) {
      const refreshed = await loadGovernanceConfigurationResult(rpc, applicationId);
      if (refreshed.ok) {
        setConfiguration(refreshed.data);
        setDrafts(Object.fromEntries(refreshed.data.map((item) => [item.key, editableValue(item)])));
      } else {
        setSectionErrors((prev) => ({ ...prev, configuration: { kind: refreshed.kind, message: refreshed.message } }));
      }
    }
  }

  async function updateCapability(row: ApplicationCapabilityRow, field: "platform" | "application", enabled: boolean) {
    if (!rpc) return;
    const saved = field === "platform"
      ? await setPlatformPermission(rpc, applicationId, row.capabilityKey, enabled)
      : await setApplicationAllocation(rpc, applicationId, row.capabilityKey, enabled);
    setMessage(saved ? `${row.capabilityKey} updated.` : `${row.capabilityKey} was rejected by server policy.`);
    if (saved) {
      const res = await loadApplicationCapabilitiesResult(rpc, applicationId);
      if (res.ok) setCapabilities(res.data);
      else setSectionErrors((prev) => ({ ...prev, capabilities: { kind: res.kind, message: res.message } }));
    }
  }

  async function updateProvider(row: GovernanceProviderRow, field: "declared" | "operational", enabled: boolean) {
    if (!rpc) return;
    const saved = await setGovernanceProvider(
      rpc,
      applicationId,
      row.featureKey,
      row.providerKey,
      field === "declared" ? enabled : row.declared,
      field === "operational" ? enabled : row.operational
    );
    setMessage(saved ? `${row.providerKey} readiness updated.` : `${row.providerKey} was rejected by server policy.`);
    if (saved) {
      const res = await loadGovernanceProvidersResult(rpc, applicationId);
      if (res.ok) setProviders(res.data);
      else setSectionErrors((prev) => ({ ...prev, providers: { kind: res.kind, message: res.message } }));
    }
  }

  return (
    <Panel title={title} icon={<ShieldCheck />}>
      {loading ? <p role="status">{here("Loading governance state…")}</p> : (
        <div className="page-stack">
          <section>
            <h3>{here("Effective configuration")}</h3>
            <p>{here("Lower levels may only narrow inherited values. Locked or invalid overrides are rejected by the server.")}</p>
            {sectionErrors.configuration ? (
              <div role="alert" className="panel">
                <p>
                  {sectionErrors.configuration.kind === "unauthorized"
                    ? here("Access denied loading configuration: ")
                    : here("Failed to load configuration: ")}
                  {sectionErrors.configuration.message}
                </p>
                <button type="button" className="secondary-button" onClick={() => void loadAllGovernance()}>
                  {here("Retry")}
                </button>
              </div>
            ) : configuration.length === 0 ? <p>{here("No configuration keys are available for this application.")}</p> : (
              <div className="form-grid">
                {configuration.map((row) => {
                  const enforcementMode = runtimePolicy?.enforcement?.[row.key] ?? "";
                  return (
                    <div className="panel" key={row.key}>
                      <Field label={`${row.key} (${row.kind})`}>
                        {row.kind === "flag" ? (
                          <select value={drafts[row.key] ?? ""} onChange={(event) => setDrafts((current) => ({ ...current, [row.key]: event.target.value }))}>
                            <option value="">{here("Choose")}</option>
                            <option value="true">{here("Enabled")}</option>
                            <option value="false">{here("Disabled")}</option>
                          </select>
                        ) : (
                          <input value={drafts[row.key] ?? ""} onChange={(event) => setDrafts((current) => ({ ...current, [row.key]: event.target.value }))} />
                        )}
                      </Field>
                      <small>Platform:{" "}{displayValue(row.platform)}{" "}{here("· Application:")}{" "}{displayValue(row.application)}{" "}{here("· Effective:")}{" "}{displayValue(row.effective)}</small>
                      {enforcementMode.startsWith("enforced_edge_") && (
                        <small style={{ display: "block", marginTop: "0.25rem" }}>
                          {here("Enforced at workspace and notification API security boundaries.")}
                        </small>
                      )}
                      <button type="button" className="secondary-button" onClick={() => void saveConfiguration(row)}>
                        {here("Save")}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section>
            <h3>{here("Capabilities and provider readiness")}</h3>
            {(sectionErrors.capabilities || sectionErrors.providers) && (
              <div role="alert" className="panel">
                <p>{sectionErrors.capabilities?.message ?? sectionErrors.providers?.message}</p>
                <button type="button" className="secondary-button" onClick={() => void loadAllGovernance()}>
                  {here("Retry")}
                </button>
              </div>
            )}
            {capabilities.map((row) => (
              <div className="panel" key={row.capabilityKey}>
                <strong>{row.capabilityKey}</strong>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={row.platformPermitted}
                    disabled={scope !== "platform"}
                    onChange={(event) => void updateCapability(row, "platform", event.target.checked)}
                  />
                  {here("Platform permitted")}
                </label>
                <label className="checkbox-field">
                  <input
                    type="checkbox"
                    checked={row.applicationAllocated}
                    disabled={scope !== "application" || !row.platformPermitted}
                    onChange={(event) => void updateCapability(row, "application", event.target.checked)}
                  />
                  {here("Application allocated")}
                </label>
              </div>
            ))}
            {providers.map((row) => (
              <div className="panel" key={`${row.featureKey}:${row.providerKey}`}>
                <strong>{row.featureKey} / {row.providerKey}</strong>
                <label className="checkbox-field">
                  <input type="checkbox" checked={row.declared} onChange={(event) => void updateProvider(row, "declared", event.target.checked)} />
                  {here("Declared")}
                </label>
                <label className="checkbox-field">
                  <input type="checkbox" checked={row.operational} disabled={!row.declared} onChange={(event) => void updateProvider(row, "operational", event.target.checked)} />
                  {here("Operational")}
                </label>
              </div>
            ))}
          </section>

          <section>
            <h3>{here("Audit history")}</h3>
            {sectionErrors.audit ? (
              <div role="alert" className="panel">
                <p>{sectionErrors.audit.message}</p>
                <button type="button" className="secondary-button" onClick={() => void loadAllGovernance()}>
                  {here("Retry")}
                </button>
              </div>
            ) : audit.length === 0 ? <p>{here("No governance changes are recorded.")}</p> : (
              <ul>
                {audit.slice(0, 30).map((row) => (
                  <li key={row.id}><strong>{row.action}</strong> · {row.subjectKey} · {new Date(row.createdAt).toLocaleString()}</li>
                ))}
              </ul>
            )}
          </section>
          {message && <p role="status">{tell(message)}</p>}
        </div>
      )}
    </Panel>
  );
}
