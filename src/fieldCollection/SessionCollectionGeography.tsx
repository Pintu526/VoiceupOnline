import { useEffect, useMemo, useState } from "react";
import { IndiaLocationFields } from "../components/IndiaLocationFields";
import { emptyLocationDeletions, isUrbanLocalBodySelection, type LocationWithPin } from "../geography";
import { buildCollectionGeography, sessionGeographyStorageKey, type CollectionGeography } from "./collectionGeography";

const EMPTY: LocationWithPin = { country: "India", state: "", district: "", block: "", panchayat: "", postalCode: "" };
const NO_OVERRIDES = {};

// Collection geography for the session, captured with the CANONICAL location components (state/district/block|urban
// local body/panchayat from the campaign location catalog). Bound to uploader + workspace + campaign; kept in
// sessionStorage only (cleared when the browser session ends). Nothing is invented: "unknown" must be chosen explicitly.
export function SessionCollectionGeography({ userKey, workspaceId, campaignId, campaignSlug, required, onChange }: {
  userKey: string; workspaceId: string; campaignId: string; campaignSlug: string; required: boolean;
  onChange: (geo: CollectionGeography | null) => void;
}) {
  const storageKey = sessionGeographyStorageKey(userKey, workspaceId, campaignId);
  const [values, setValues] = useState<LocationWithPin>(EMPTY);
  const [unknown, setUnknown] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw) { const s = JSON.parse(raw) as { values?: LocationWithPin; unknown?: boolean }; setValues({ ...EMPTY, ...(s.values ?? {}) }); setUnknown(Boolean(s.unknown)); }
      else { setValues(EMPTY); setUnknown(false); }
    } catch { setValues(EMPTY); setUnknown(false); }
    setLoaded(true);
  }, [storageKey]);

  const geo = useMemo(() => buildCollectionGeography(values, {
    unknownHistorical: unknown, urbanLocalBody: isUrbanLocalBodySelection(values.state, values.district, values.block)
  }), [values, unknown]);

  useEffect(() => {
    if (!loaded) return;
    try { window.sessionStorage.setItem(storageKey, JSON.stringify({ values, unknown })); } catch { /* kept in memory for this page */ }
    onChange(geo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, loaded, storageKey]);

  return <fieldset style={{ border: "1px solid currentColor", borderRadius: 8, padding: "0.5rem", minWidth: 0 }}>
    <legend>Collection location{required ? " (required once per session)" : " (optional)"}</legend>
    <label style={{ display: "flex", gap: "0.4rem", alignItems: "center", minHeight: 40 }}>
      <input type="checkbox" checked={unknown} onChange={(e) => setUnknown(e.target.checked)} />
      The original collection location is genuinely unknown (historical sheets)
    </label>
    {!unknown && <IndiaLocationFields idPrefix="fc-session-geo" values={values} onChange={(v) => setValues({ ...EMPTY, ...v })}
      locationOverrides={NO_OVERRIDES} locationDeletions={emptyLocationDeletions} campaign={{ id: campaignId, slug: campaignSlug }}
      requiredFields={["state", "district", "block"]} verifiedSuggestionsOnly />}
    <p className="field-hint" role="status">{geo ? (geo.locationClass === "unknown_historical" ? "Recorded as: historical location unknown." : `Recorded as ${geo.locationClass}: ${geo.block}, ${geo.district}, ${geo.state}`) : "Select state, district and block / urban local body to continue."}</p>
  </fieldset>;
}
