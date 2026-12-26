import { here } from "../i18n/phrases";
import { useEffect, useMemo, useState } from "react";
import { IndiaLocationFields } from "../components/IndiaLocationFields";
import { emptyLocationDeletions, isUrbanLocalBodySelection, type LocationWithPin } from "../geography";
import { buildCollectionGeography, sessionGeographyStorageKey, type CollectionGeography } from "./collectionGeography";

const EMPTY: LocationWithPin = { country: "India", state: "", district: "", block: "", panchayat: "", postalCode: "" };
const NO_OVERRIDES = {};

// Collection geography for the session, captured with the CANONICAL location components (state/district/block|urban
// local body/panchayat from the campaign location catalog). Bound to uploader + workspace + campaign; kept in
// sessionStorage only (cleared when the browser session ends). Nothing is invented: "unknown" must be chosen explicitly.
export function SessionCollectionGeography({ language="en", userKey, workspaceId, campaignId, campaignSlug, required, onChange }: {
  language?: "en"|"hi"|"or"; userKey: string; workspaceId: string; campaignId: string; campaignSlug: string; required: boolean;
  onChange: (geo: CollectionGeography | null) => void;
}) {
  const storageKey = sessionGeographyStorageKey(userKey, workspaceId, campaignId);
  const [values, setValues] = useState<LocationWithPin>(EMPTY);
  const [capture,setCapture]=useState<import("../businessOs/location/smart/model").Capture>();
  const [unknown, setUnknown] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const raw = userKey==="unknown" ? null : window.sessionStorage.getItem(storageKey);
      if (raw) {
        const saved = JSON.parse(raw) as { values?: LocationWithPin; unknown?: boolean; capture?: typeof capture };
        const fix = saved.capture;
        if (fix?.purpose==="collection" && fix.confirmed===true && fix.place?.state &&
          ["gps","search","pin","saved"].includes(fix.method) &&
          typeof fix.capturedAt==="string" && Number.isFinite(Date.parse(fix.capturedAt)) &&
          (fix.accuracyMeters===undefined || Number.isFinite(fix.accuracyMeters)) &&
          (fix.place.ids===undefined || Array.isArray(fix.place.ids))) setCapture(fix);
        setValues({ ...EMPTY, ...(saved.values ?? {}) });
        setUnknown(Boolean(saved.unknown));
      }
      else { setValues(EMPTY); setUnknown(false); }
    } catch { setValues(EMPTY); setUnknown(false); }
    setLoaded(true);
  }, [storageKey]);

  const geo = useMemo(() => buildCollectionGeography(values, {
    unknownHistorical: unknown, urbanLocalBody: isUrbanLocalBodySelection(values.state, values.district, values.block)
  }), [values, unknown]);

  useEffect(() => {
    if (!loaded) return;
    try { if(userKey!=="unknown")window.sessionStorage.setItem(storageKey, JSON.stringify({ values, unknown, capture })); } catch { /* kept in memory for this page */ }
    const same=capture && geo && capture.place.state===geo.state && capture.place.district===geo.district &&
      (!capture.place.block || capture.place.block===geo.block) && (!capture.place.panchayat || capture.place.panchayat===geo.panchayat);
    onChange(same ? {...geo,observation:JSON.stringify({method:capture.method,purpose:"collection",capturedAt:capture.capturedAt,
      accuracyMeters:capture.accuracyMeters,confirmed:capture.confirmed,ids:capture.place.ids?.filter(id=>typeof id==="string" && /^[a-zA-Z0-9:-]{1,128}$/.test(id)).slice(0,16)})} : geo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, capture, loaded, storageKey]);

  return <fieldset style={{ border: "1px solid currentColor", borderRadius: 8, padding: "0.5rem", minWidth: 0 }}>
    <legend>{here("Collection location")}{required ? " (required once per session)" : " (optional)"}</legend>
    <label style={{ display: "flex", gap: "0.4rem", alignItems: "center", minHeight: 40 }}>
      <input type="checkbox" checked={unknown} onChange={(e) => {setCapture(undefined);setUnknown(e.target.checked)}} />
      {here("The original collection location is genuinely unknown (historical sheets)")}
    </label>
    {!unknown && <IndiaLocationFields smart={{onCapture:setCapture,lang:language,purpose:"collection",storageKey:userKey==="unknown"?undefined:storageKey+".locations"}} idPrefix="fc-session-geo" values={values} onChange={(v) => setValues({ ...EMPTY, ...v })}
      locationOverrides={NO_OVERRIDES} locationDeletions={emptyLocationDeletions} campaign={{ id: campaignId, slug: campaignSlug, workspaceId }}
      requiredFields={["state", "district", "block"]} verifiedSuggestionsOnly />}
    <p className="field-hint" role="status">{geo ? (geo.locationClass === "unknown_historical" ? here("Recorded as: historical location unknown.") : `Recorded as ${geo.locationClass}: ${geo.block}, ${geo.district}, ${geo.state}`) : here("Select state, district and block / urban local body to continue.")}</p>
  </fieldset>;
}
