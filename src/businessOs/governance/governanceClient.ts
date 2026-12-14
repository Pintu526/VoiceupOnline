export type GovernanceRpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
export interface ApplicationCapabilityRow { capabilityKey: string; platformPermitted: boolean; applicationAllocated: boolean }
export interface GovernanceConfigurationRow {
  key: string;
  kind: "flag" | "limit" | "set";
  platform: unknown;
  application: unknown;
  effective: unknown;
  version?: number;
}
export interface GovernanceAuditRow {
  id: string;
  actorId: string | null;
  level: string;
  applicationId: string;
  subjectKey: string;
  action: string;
  beforeState: unknown;
  afterState: unknown;
  createdAt: string;
}
export interface GovernanceProviderRow {
  featureKey: string;
  providerKey: string;
  declared: boolean;
  operational: boolean;
  updatedAt: string;
}
export interface EngineApplicationRow {
  id: string;
  applicationKey: string;
  name: string;
  status: "draft" | "active" | "suspended" | "archived";
  capabilities: string[];
  configuration: Record<string, unknown>;
  version: number;
  updatedAt: string;
}

const APPLICATION_ID = /^[a-z][a-z0-9_-]{0,63}$/;
const CAPABILITY_KEY = /^[a-z][a-z0-9_.-]{0,79}$/;

/** Thin typed adapter over the ADM05 RPCs. Callers pass the Supabase rpc function; the server
 * authorizes every call (platform owner or assigned application administrator) and is authoritative. */
export async function setApplicationAllocation(rpc: GovernanceRpc, applicationId: string, capabilityKey: string, allocated: boolean): Promise<boolean> {
  if (!APPLICATION_ID.test(applicationId) || !CAPABILITY_KEY.test(capabilityKey) || typeof allocated !== "boolean") return false;
  try {
    const { error } = await rpc("voiceup_governance_set_application_allocation", { p_application: applicationId, p_capability: capabilityKey, p_allocated: allocated });
    return !error;
  } catch { return false; }
}

export async function setPlatformPermission(rpc: GovernanceRpc, applicationId: string, capabilityKey: string, permitted: boolean): Promise<boolean> {
  if (!APPLICATION_ID.test(applicationId) || !CAPABILITY_KEY.test(capabilityKey) || typeof permitted !== "boolean") return false;
  try {
    const { error } = await rpc("voiceup_governance_set_platform_permission", { p_application: applicationId, p_capability: capabilityKey, p_permitted: permitted });
    return !error;
  } catch { return false; }
}

/** Strict parse; malformed rows are dropped rather than trusted. */
export function parseCapabilityRows(data: unknown): ApplicationCapabilityRow[] {
  if (!Array.isArray(data)) return [];
  const rows: ApplicationCapabilityRow[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const { capabilityKey, platformPermitted, applicationAllocated } = item as Record<string, unknown>;
    if (typeof capabilityKey !== "string" || !CAPABILITY_KEY.test(capabilityKey) || typeof platformPermitted !== "boolean" || typeof applicationAllocated !== "boolean") continue;
    if (applicationAllocated && !platformPermitted) continue; // violates the upper-level invariant
    rows.push({ capabilityKey, platformPermitted, applicationAllocated });
  }
  return rows;
}

export type GovernanceLoadErrorKind = "unauthorized" | "invalid_scope" | "unavailable" | "transport";

export type GovernanceLoadResult<T> =
  | { ok: true; data: T }
  | { ok: false; kind: GovernanceLoadErrorKind; message: string; code?: string };

export interface GovernanceRuntimePolicy {
  applicationId: string;
  effective: Record<string, unknown>;
  enforcement: Record<string, string>;
}

function classifyGovernanceRpcError(error: unknown, fallbackMessage: string): {
  kind: GovernanceLoadErrorKind;
  message: string;
  code?: string;
} {
  if (!error || typeof error !== "object") {
    return { kind: "transport", message: fallbackMessage };
  }
  const errObj = error as { code?: unknown; message?: unknown };
  const code = typeof errObj.code === "string" ? errObj.code : undefined;
  const rawMessage = typeof errObj.message === "string" ? errObj.message : fallbackMessage;
  if (code === "42501" || /forbidden|required|unauthorized|permission/i.test(rawMessage)) {
    return { kind: "unauthorized", message: rawMessage || "Governance access denied.", code };
  }
  return { kind: "unavailable", message: rawMessage || fallbackMessage, code };
}

export async function loadApplicationCapabilitiesResult(
  rpc: GovernanceRpc,
  applicationId: string
): Promise<GovernanceLoadResult<ApplicationCapabilityRow[]>> {
  if (!APPLICATION_ID.test(applicationId)) {
    return { ok: false, kind: "invalid_scope", message: "Invalid application identifier." };
  }
  try {
    const { data, error } = await rpc("voiceup_governance_capabilities", { p_application: applicationId });
    if (error) return { ok: false, ...classifyGovernanceRpcError(error, "Unable to load capabilities.") };
    return { ok: true, data: parseCapabilityRows(data) };
  } catch (err) {
    return { ok: false, kind: "transport", message: err instanceof Error ? err.message : "Network error loading capabilities." };
  }
}

export async function loadApplicationCapabilities(rpc: GovernanceRpc, applicationId: string): Promise<ApplicationCapabilityRow[]> {
  const result = await loadApplicationCapabilitiesResult(rpc, applicationId);
  return result.ok ? result.data : [];
}

export function parseConfigurationRows(data: unknown): GovernanceConfigurationRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.key !== "string" || !["flag", "limit", "set"].includes(String(row.kind))) return [];
    const status = row.status as EngineApplicationRow["status"];
    return [{
      key: row.key,
      kind: row.kind as GovernanceConfigurationRow["kind"],
      platform: row.platform ?? null,
      application: row.application ?? null,
      effective: row.effective ?? null,
      version: typeof row.version === "number" ? row.version : undefined
    }];
  });
}

export async function loadGovernanceConfigurationResult(
  rpc: GovernanceRpc,
  applicationId: string
): Promise<GovernanceLoadResult<GovernanceConfigurationRow[]>> {
  if (!APPLICATION_ID.test(applicationId)) {
    return { ok: false, kind: "invalid_scope", message: "Invalid application identifier." };
  }
  try {
    const { data, error } = await rpc("voiceup_governance_effective_configuration", { p_application: applicationId });
    if (error) return { ok: false, ...classifyGovernanceRpcError(error, "Unable to load configuration.") };
    return { ok: true, data: parseConfigurationRows(data) };
  } catch (err) {
    return { ok: false, kind: "transport", message: err instanceof Error ? err.message : "Network error loading configuration." };
  }
}

export async function loadGovernanceConfiguration(rpc: GovernanceRpc, applicationId: string): Promise<GovernanceConfigurationRow[]> {
  const result = await loadGovernanceConfigurationResult(rpc, applicationId);
  return result.ok ? result.data : [];
}

export async function setGovernanceConfiguration(
  rpc: GovernanceRpc,
  level: "platform" | "application",
  applicationId: string,
  key: string,
  value: boolean | number | string[],
  expectedVersion: number | null
): Promise<boolean> {
  if (!CAPABILITY_KEY.test(key) || !["platform", "application"].includes(level)) return false;
  if (level === "application" && !APPLICATION_ID.test(applicationId)) return false;
  try {
    const { error } = await rpc("voiceup_governance_set_configuration", {
      p_level: level,
      p_application: level === "platform" ? "*" : applicationId,
      p_key: key,
      p_value: value,
      p_expected_version: expectedVersion
    });
    return !error;
  } catch { return false; }
}

export function parseGovernanceAuditRows(data: unknown): GovernanceAuditRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.applicationId !== "string" ||
        typeof row.subjectKey !== "string" || typeof row.action !== "string" ||
        typeof row.createdAt !== "string") return [];
    return [{
      id: row.id,
      actorId: typeof row.actorId === "string" ? row.actorId : null,
      level: typeof row.level === "string" ? row.level : "",
      applicationId: row.applicationId,
      subjectKey: row.subjectKey,
      action: row.action,
      beforeState: row.beforeState ?? null,
      afterState: row.afterState ?? null,
      createdAt: row.createdAt
    }];
  });
}

export async function loadGovernanceAuditResult(
  rpc: GovernanceRpc,
  applicationId: string
): Promise<GovernanceLoadResult<GovernanceAuditRow[]>> {
  if (!APPLICATION_ID.test(applicationId)) {
    return { ok: false, kind: "invalid_scope", message: "Invalid application identifier." };
  }
  try {
    const { data, error } = await rpc("voiceup_governance_audit", { p_application: applicationId });
    if (error) return { ok: false, ...classifyGovernanceRpcError(error, "Unable to load governance audit history.") };
    return { ok: true, data: parseGovernanceAuditRows(data) };
  } catch (err) {
    return { ok: false, kind: "transport", message: err instanceof Error ? err.message : "Network error loading governance audit." };
  }
}

export async function loadGovernanceAudit(rpc: GovernanceRpc, applicationId: string): Promise<GovernanceAuditRow[]> {
  const result = await loadGovernanceAuditResult(rpc, applicationId);
  return result.ok ? result.data : [];
}

export function parseProviderRows(data: unknown): GovernanceProviderRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.featureKey !== "string" || typeof row.providerKey !== "string" ||
        typeof row.declared !== "boolean" || typeof row.operational !== "boolean" ||
        typeof row.updatedAt !== "string") return [];
    return [{
      featureKey: row.featureKey,
      providerKey: row.providerKey,
      declared: row.declared,
      operational: row.operational,
      updatedAt: row.updatedAt
    }];
  });
}

export async function loadGovernanceProvidersResult(
  rpc: GovernanceRpc,
  applicationId: string
): Promise<GovernanceLoadResult<GovernanceProviderRow[]>> {
  if (!APPLICATION_ID.test(applicationId)) {
    return { ok: false, kind: "invalid_scope", message: "Invalid application identifier." };
  }
  try {
    const { data, error } = await rpc("voiceup_governance_providers", { p_application: applicationId });
    if (error) return { ok: false, ...classifyGovernanceRpcError(error, "Unable to load provider readiness.") };
    return { ok: true, data: parseProviderRows(data) };
  } catch (err) {
    return { ok: false, kind: "transport", message: err instanceof Error ? err.message : "Network error loading provider readiness." };
  }
}

export async function loadGovernanceProviders(rpc: GovernanceRpc, applicationId: string): Promise<GovernanceProviderRow[]> {
  const result = await loadGovernanceProvidersResult(rpc, applicationId);
  return result.ok ? result.data : [];
}

export async function loadGovernanceRuntimePolicyResult(
  rpc: GovernanceRpc,
  applicationId: string
): Promise<GovernanceLoadResult<GovernanceRuntimePolicy>> {
  if (!APPLICATION_ID.test(applicationId)) {
    return { ok: false, kind: "invalid_scope", message: "Invalid application identifier." };
  }
  try {
    const { data, error } = await rpc("voiceup_governance_runtime_policy", { p_application: applicationId });
    if (error) return { ok: false, ...classifyGovernanceRpcError(error, "Unable to load runtime policy.") };
    const record = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
    return {
      ok: true,
      data: {
        applicationId: typeof record.applicationId === "string" ? record.applicationId : applicationId,
        effective: (record.effective && typeof record.effective === "object" && !Array.isArray(record.effective) ? record.effective : {}) as Record<string, unknown>,
        enforcement: (record.enforcement && typeof record.enforcement === "object" && !Array.isArray(record.enforcement) ? record.enforcement : {}) as Record<string, string>
      }
    };
  } catch (err) {
    return { ok: false, kind: "transport", message: err instanceof Error ? err.message : "Network error loading runtime policy." };
  }
}

export async function setGovernanceProvider(
  rpc: GovernanceRpc,
  applicationId: string,
  featureKey: string,
  providerKey: string,
  declared: boolean,
  operational: boolean
): Promise<boolean> {
  if (!APPLICATION_ID.test(applicationId) || !CAPABILITY_KEY.test(featureKey) || !CAPABILITY_KEY.test(providerKey)) return false;
  try {
    const { error } = await rpc("voiceup_governance_set_provider", {
      p_application: applicationId,
      p_feature: featureKey,
      p_provider: providerKey,
      p_declared: declared,
      p_operational: operational
    });
    return !error;
  } catch { return false; }
}

export function parseEngineApplicationRows(data: unknown): EngineApplicationRow[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.applicationKey !== "string" ||
        typeof row.name !== "string" || typeof row.status !== "string" ||
        !["draft", "active", "suspended", "archived"].includes(row.status) ||
        !Array.isArray(row.capabilities) || row.capabilities.some((value) => typeof value !== "string") ||
        !row.configuration || typeof row.configuration !== "object" || Array.isArray(row.configuration) ||
        typeof row.version !== "number" || typeof row.updatedAt !== "string") return [];
    const status = row.status as EngineApplicationRow["status"];
    return [{
      id: row.id,
      applicationKey: row.applicationKey,
      name: row.name,
      status,
      capabilities: row.capabilities,
      configuration: row.configuration as Record<string, unknown>,
      version: row.version,
      updatedAt: row.updatedAt
    }];
  });
}

export async function loadEngineApplications(rpc: GovernanceRpc): Promise<EngineApplicationRow[]> {
  try {
    const { data, error } = await rpc("voiceup_engine_applications", {});
    return error ? [] : parseEngineApplicationRows(data);
  } catch { return []; }
}

export async function saveEngineApplication(
  rpc: GovernanceRpc,
  input: {
    id?: string;
    applicationKey: string;
    name: string;
    status: EngineApplicationRow["status"];
    capabilities: string[];
    configuration: Record<string, unknown>;
    expectedVersion?: number;
  }
): Promise<boolean> {
  if (!APPLICATION_ID.test(input.applicationKey) || !input.name.trim() || input.name.length > 120 ||
      !input.capabilities.every((key) => CAPABILITY_KEY.test(key))) return false;
  try {
    const { error } = await rpc("voiceup_engine_save_application", {
      p_id: input.id ?? null,
      p_application_key: input.applicationKey,
      p_name: input.name.trim(),
      p_status: input.status,
      p_capabilities: input.capabilities,
      p_configuration: input.configuration,
      p_expected_version: input.expectedVersion ?? null
    });
    return !error;
  } catch { return false; }
}
