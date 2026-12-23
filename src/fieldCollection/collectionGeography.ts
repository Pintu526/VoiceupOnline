// Pure helpers for session collection geography (no UI, no network). The geography VALUES come from the canonical
// location components/catalog; this module only validates completeness, classifies and derives a stable batch key.
export interface CollectionGeography {
  country: string; state: string; district: string; block: string; panchayat: string; postalCode: string;
  locationClass: "rural" | "urban" | "unknown_historical";
  observation?: string;
  source: "public_uploader_session";
}
export interface GeographyInput { country?: string; state: string; district: string; block: string; panchayat?: string; postalCode?: string }

const clean = (v: string | undefined) => (v ?? "").trim().slice(0, 160);

/** Returns null while mandatory levels are missing. Nothing is guessed or defaulted except the India country context. */
export function buildCollectionGeography(input: GeographyInput, opts: { urbanLocalBody: boolean; unknownHistorical: boolean }): CollectionGeography | null {
  if (opts.unknownHistorical) {
    return { country: "", state: "", district: "", block: "", panchayat: "", postalCode: "", locationClass: "unknown_historical", source: "public_uploader_session" };
  }
  const g = {
    country: clean(input.country) || "India", state: clean(input.state), district: clean(input.district), block: clean(input.block),
    panchayat: clean(input.panchayat), postalCode: clean(input.postalCode)
  };
  if (!g.state || !g.district || !g.block) return null;
  return { ...g, locationClass: opts.urbanLocalBody ? "urban" : "rural", source: "public_uploader_session" };
}

export function geographyBatchKey(userKey: string, geo: CollectionGeography | null): string {
  const canonical = geo ? [geo.locationClass, geo.country, geo.state, geo.district, geo.block, geo.panchayat, ...(geo.postalCode || geo.observation ? [geo.postalCode,geo.observation??""] : [])].join("|").toLowerCase() : "none";
  let h = 5381; for (let i = 0; i < canonical.length; i += 1) h = ((h * 33) ^ canonical.charCodeAt(i)) >>> 0;
  return `pub:${userKey}:${h.toString(16)}`;
}

export function sessionGeographyStorageKey(userKey: string, workspaceId: string, campaignId: string): string {
  return `voiceup.fc.sessionGeo.v2.${userKey}.${workspaceId}.${campaignId}`;
}
