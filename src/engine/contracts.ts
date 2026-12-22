export type Version = `${number}.${number}.${number}`;
export type ContractKey = `${string}@${Version}`;
export type Offering = "product" | "service";
export type Readiness = "READY" | "PARTIAL" | "MISSING" | "DISABLED" | "DEPRECATED" | "SUSPENDED";

export interface ApplicationType {
  key: string;
  offerings: readonly Offering[];
}

export type Schema =
  | { type: "text"; maxLength: number }
  | { type: "enum"; values: readonly string[] }
  | { type: "boolean" }
  | { type: "integer"; min: number; max: number }
  | { type: "record"; maxEntries: number }
  | { type: "list"; items: Schema; maxItems: number }
  | ObjectSchema;

export interface ObjectSchema {
  type: "object";
  fields: Readonly<Record<string, { schema: Schema; optional?: true }>>;
}

export interface VersionedContract {
  key: ContractKey;
  description: string;
}

export interface ServiceContract extends VersionedContract {
  readiness: Readiness;
  configuration: ObjectSchema;
  input: ObjectSchema;
  output: ObjectSchema;
  requiredActions: readonly string[];
  requiredEntitlements: readonly string[];
  effects: readonly ("read" | "write" | "notify" | "charge")[];
  dataScope: "workspace" | "installation";
  /** Configuration fields the public runtime may see (ENG-IR-010). Everything not listed stays server-side. */
  publicConfiguration?: readonly string[];
}

export interface CapabilityContract extends VersionedContract {
  readiness: Readiness;
  applicationTypes: readonly string[];
  requiredOfferings?: readonly Offering[];
  dependencies: readonly ContractKey[];
  services: readonly ContractKey[];
  configuration: ObjectSchema;
  /** Configuration fields the public runtime may see (ENG-IR-010). Everything not listed stays server-side. */
  publicConfiguration?: readonly string[];
}

export interface ComponentContract extends VersionedContract {
  category: "content" | "navigation" | "display" | "entry" | "system";
  props: ObjectSchema;
  capabilities: readonly ContractKey[];
  events: Readonly<Record<string, ContractKey>>;
  accessibility: { landmark?: "main" | "navigation" | "region"; labelRequired: boolean };
}

export interface EngineContracts {
  applicationTypes: readonly ApplicationType[];
  capabilities: readonly CapabilityContract[];
  services: readonly ServiceContract[];
  components: readonly ComponentContract[];
}

export interface ValidationIssue {
  path: string;
  code: "invalid" | "unknown" | "duplicate" | "dependency" | "cycle" | "incompatible";
  message: string;
}

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Blueprint {
  schemaVersion: "engine.config/v1";
  key: string;
  applicationType: string;
  defaultLocale: string;
  locales: Record<string, Record<string, string>>;
  capabilities: { key: ContractKey; configuration: Record<string, Json> }[];
  services: { key: ContractKey; configuration: Record<string, Json> }[];
  pages: {
    slug: string;
    titleKey: string;
    components: {
      key: ContractKey;
      props: Record<string, Json>;
      labelKey?: string;
      bindings?: Record<string, ContractKey>;
    }[];
  }[];
  /** Role-action bindings (specification section 13, "access"). Optional for backward compatibility. */
  access?: { roles: AccessRole[] };
}

export interface AccessRole {
  key: string;
  labelKey: string;
  /** Actions granted; each must be a core Engine action or an action required by a pinned service. */
  permissions: string[];
}
