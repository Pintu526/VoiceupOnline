// Entry links into the existing Field Collection route. The public slug is the ONLY campaign hint on the
// homepage: the workspace and campaign are resolved server-side (published + opted-in), never trusted from a URL.
export function buildFieldCollectionEntryHref(campaignSlug: string, intent: "scan" | "upload" | "forms"): string {
  return `/field-collection?${new URLSearchParams({ campaignSlug, intent }).toString()}`;
}
