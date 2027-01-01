export type LifecycleAction = {
  at: string;
  kind: "business" | "installation" | "domain" | "release" | "evidence" | "certify";
  result: string;
};

export function parseJsonObject(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function validSha256(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value.trim());
}

export function validContractKey(value: string): boolean {
  return /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(value.trim());
}
