/** ADM04 reusable configuration contract. Pure and server-mirrored: the database enforces the same
 * narrowing rules (voiceup_governance_value_within). Lower levels may only NARROW upper-level values. */
export type ConfigKind = "flag" | "limit" | "set";
export type ConfigLevel = "platform" | "application" | "workspace" | "campaign";
export type ConfigValue = boolean | number | string[];
export interface ConfigKeyDefinition { key: string; kind: ConfigKind }
export interface ConfigLayer { level: ConfigLevel; values: Readonly<Record<string, unknown>> }
export interface ConfigViolation { key: string; level: ConfigLevel; reason: "invalid_value" | "exceeds_upper_level" | "no_upper_value" | "unknown_key" | "layer_order" }

export const configLevelOrder: readonly ConfigLevel[] = ["platform", "application", "workspace", "campaign"];

export function isValidConfigValue(kind: ConfigKind, value: unknown): value is ConfigValue {
  if (kind === "flag") return typeof value === "boolean";
  if (kind === "limit") return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0) && new Set(value).size === value.length;
}

/** True when `lower` is no broader than `upper`. */
export function valueWithin(kind: ConfigKind, upper: ConfigValue, lower: ConfigValue): boolean {
  if (!isValidConfigValue(kind, upper) || !isValidConfigValue(kind, lower)) return false;
  if (kind === "flag") return lower === false || upper === true;
  if (kind === "limit") return (lower as number) <= (upper as number);
  const allowed = new Set(upper as string[]);
  return (lower as string[]).every((item) => allowed.has(item));
}

/** Default deny: a key with no valid platform value has no effective value. Invalid, unknown,
 * widening or out-of-order lower-layer input is ignored (the upper value stands) and reported. */
export function resolveEffectiveConfiguration(
  definitions: readonly ConfigKeyDefinition[],
  layers: readonly ConfigLayer[]
): { effective: Record<string, ConfigValue>; violations: ConfigViolation[] } {
  const kinds = new Map(definitions.map((definition) => [definition.key, definition.kind] as const));
  const effective: Record<string, ConfigValue> = {};
  const violations: ConfigViolation[] = [];
  let lastRank = -1;
  for (const layer of layers) {
    const rank = configLevelOrder.indexOf(layer.level);
    if (rank <= lastRank) {
      for (const key of Object.keys(layer.values)) violations.push({ key, level: layer.level, reason: "layer_order" });
      continue;
    }
    lastRank = rank;
    for (const [key, value] of Object.entries(layer.values)) {
      const kind = kinds.get(key);
      if (!kind) { violations.push({ key, level: layer.level, reason: "unknown_key" }); continue; }
      if (!isValidConfigValue(kind, value)) { violations.push({ key, level: layer.level, reason: "invalid_value" }); continue; }
      if (layer.level === "platform") { effective[key] = value; continue; }
      if (!(key in effective)) { violations.push({ key, level: layer.level, reason: "no_upper_value" }); continue; }
      if (!valueWithin(kind, effective[key], value)) { violations.push({ key, level: layer.level, reason: "exceeds_upper_level" }); continue; }
      effective[key] = value;
    }
  }
  return { effective, violations };
}
