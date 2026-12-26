// The door to the constituency records. The records are large, so a page fetches them only when its campaign addresses MLAs.
type Resolver = Pick<typeof import("./electoralAuthorityResolver.ts"), "getElectoralDatasetForState" | "resolveConstituenciesForLocation" | "resolveElectoralDistrictName">;

let resolver: Resolver | null = null;

export function registerElectoralResolver(next: Resolver) { resolver = next; }
export const electoralResolver = () => resolver;

/** Fetches the records once. False when they cannot be reached: the signer then chooses from the full list. */
export async function loadElectoralResolver(): Promise<boolean> {
  if (!resolver) try { await import("./electoralAuthorityResolver.ts"); } catch { return false; }
  return Boolean(resolver);
}
