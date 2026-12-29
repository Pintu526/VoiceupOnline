import type { Campaign } from "../types.ts";

/** Settings that are kept with the campaign itself and not with a revision of its configuration. They apply at once.
 *  secondaryAuthorityIds and ccAuthorityIds belong to Campaign Studio revisions (voiceup_cp2_extended_configuration_keys)
 *  and must never be written directly to the live campaign behind cp2_base_checksum. */
const settings = ["publicDirectoryVisible", "featured", "displayOrder"] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The stored campaign with the settings that this organiser changed in the form. Nothing else of the form is taken over, and a
 *  setting that somebody else changed meanwhile stays as they left it. */
export function withOrganiserSettings(stored: Campaign, opened: Campaign | null, form: Campaign): Campaign {
  const changed = settings.filter((key) => !same(form[key], opened?.[key]) && !same(form[key], stored[key]));
  if (!changed.length) return stored;
  const next: Campaign = { ...stored };
  for (const key of changed) if (form[key] === undefined) delete next[key]; else Object.assign(next, { [key]: form[key] });
  return next;
}
