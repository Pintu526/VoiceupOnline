// Reading what came from outside without trusting its shape.
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const at = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((x, k) => isRecord(x) ? x[k] : undefined, v);
