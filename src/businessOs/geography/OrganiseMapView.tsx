import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWorkspaceId, getPlatformCampaignCatalogClient, invokeWorkspaceLocationCatalog } from "../../backend";
import type { CoordinatorNetworkSnapshot } from "../../coordinators/types";
import type { Campaign, Signer } from "../../types";
import { LocationBrowserCatalogClient } from "../location/browser/LocationBrowserCatalogClient";
import type { LocationBrowserCanonicalNode } from "../location/browser/LocationBrowserCatalogContract";
import { createIndiaLgdCatalogReader } from "../location/ui/IndiaLgdCatalogReader";
import { createSupabaseRoleManagementService } from "../roles/supabaseRoleService";
import { OrganiseBoundaryMap, scannableLgdCode } from "./OrganiseBoundaryMap";
import { activeVolunteerAssignments, countVolunteers, inGeographicScope, verifiedGeographicIds } from "./OrganiseGeographicMetrics";

type Language = "en" | "hi" | "or";
const metrics = ["supporters", "verified", "coordinators", "volunteers"] as const;
export type OrganiseMapMetric = typeof metrics[number];
const mapCopy = {"en": {"zoomIn": "Zoom in", "zoomOut": "Zoom out", "reset": "Reset map", "left": "Pan left", "right": "Pan right", "up": "Pan up", "down": "Pan down", "low": "Low", "high": "High", "compare": "Compare region"}, "hi": {"zoomIn": "ज़ूम बढ़ाएँ", "zoomOut": "ज़ूम घटाएँ", "reset": "मानचित्र रीसेट करें", "left": "बाएँ जाएँ", "right": "दाएँ जाएँ", "up": "ऊपर जाएँ", "down": "नीचे जाएँ", "low": "कम", "high": "अधिक", "compare": "क्षेत्र की तुलना"}, "or": {"zoomIn": "ବଡ଼ କରନ୍ତୁ", "zoomOut": "ଛୋଟ କରନ୍ତୁ", "reset": "ମାନଚିତ୍ର ପୁନଃସେଟ୍", "left": "ବାମକୁ", "right": "ଡାହାଣକୁ", "up": "ଉପରକୁ", "down": "ତଳକୁ", "low": "କମ୍", "high": "ଅଧିକ", "compare": "ଅଞ୍ଚଳ ତୁଳନା"}} as const;
const copy = {
  en: { volunteers: "Visible active volunteers", coverage: "Matched LGD boundaries", unmatched: "Boundary has no matching canonical location", title: "Geographical intelligence", metric: "Metric", supporters: "Supporters", verified: "Verified supporters", coordinators: "Active coordinators", search: "Filter locations", india: "India", loading: "Loading canonical locations…", error: "Locations could not be loaded. Try again.", retry: "Retry", empty: "No locations found at this level.", boundary: "Verified boundaries are unavailable for this level", boundaryHelp: "Choose a location in the canonical list to drill down. No illustrative boundaries are shown.", performance: "Geographical performance", region: "Location", value: "Count", details: "Region details", select: "Select a location for details", drill: "Open", full: "Full screen", exit: "Exit full screen", unresolved: "Records not matched to a displayed child location", description: "Counts include only records with verified canonical locations; unmatched records are shown separately. Volunteer counts use active assignments visible to your role and match them to canonical jurisdictions.", campaign: "Select an active campaign to view campaign metrics.", noData: "Unavailable", all: "All", back: "Back", level: "Level" },
  hi: { volunteers: "दृश्य सक्रिय स्वयंसेवक", coverage: "मिलान की गई LGD सीमाएं", unmatched: "इस सीमा का प्रमाणित स्थान नहीं मिला", title: "भौगोलिक जानकारी", metric: "मापदंड", supporters: "समर्थक", verified: "सत्यापित समर्थक", coordinators: "सक्रिय समन्वयक", search: "स्थान खोजें", india: "भारत", loading: "प्रमाणित स्थान लोड हो रहे हैं…", error: "स्थान लोड नहीं हो सके। पुनः प्रयास करें।", retry: "पुनः प्रयास", empty: "इस स्तर पर कोई स्थान नहीं मिला।", boundary: "इस स्तर की सत्यापित सीमाएं उपलब्ध नहीं हैं", boundaryHelp: "आगे जाने के लिए सूची में स्थान चुनें। काल्पनिक सीमाएं नहीं दिखाई गई हैं।", performance: "भौगोलिक प्रदर्शन", region: "स्थान", value: "संख्या", details: "क्षेत्र का विवरण", select: "विवरण के लिए स्थान चुनें", drill: "खोलें", full: "पूर्ण स्क्रीन", exit: "पूर्ण स्क्रीन से बाहर", unresolved: "इस स्तर पर सत्यापित स्थान के बिना रिकॉर्ड", description: "गणना में सत्यापित स्थान वाले रिकॉर्ड शामिल हैं। स्वयंसेवकों की गणना आपकी भूमिका को दिखाई देने वाले सक्रिय कार्यक्षेत्रों से होती है।", campaign: "अभियान की गणना के लिए सक्रिय अभियान चुनें।", noData: "उपलब्ध नहीं", all: "सभी", back: "पीछे", level: "स्तर" },
  or: { volunteers: "ଦୃଶ୍ୟମାନ ସକ୍ରିୟ ସ୍ୱେଚ୍ଛାସେବକ", coverage: "ମେଳ ହୋଇଥିବା LGD ସୀମା", unmatched: "ଏହି ସୀମାର ଯାଞ୍ଚିତ ସ୍ଥାନ ମିଳିଲା ନାହିଁ", title: "ଭୌଗୋଳିକ ସୂଚନା", metric: "ମାପକ", supporters: "ସମର୍ଥକ", verified: "ଯାଞ୍ଚିତ ସମର୍ଥକ", coordinators: "ସକ୍ରିୟ ସଂଯୋଜକ", search: "ସ୍ଥାନ ଖୋଜନ୍ତୁ", india: "ଭାରତ", loading: "ପ୍ରମାଣିତ ସ୍ଥାନ ଲୋଡ୍ ହେଉଛି…", error: "ସ୍ଥାନ ଲୋଡ୍ ହୋଇପାରିଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।", retry: "ପୁଣି ଚେଷ୍ଟା", empty: "ଏହି ସ୍ତରରେ ସ୍ଥାନ ମିଳିଲା ନାହିଁ।", boundary: "ଏହି ସ୍ତରର ଯାଞ୍ଚିତ ସୀମା ଉପଲବ୍ଧ ନାହିଁ", boundaryHelp: "ଆଗକୁ ଯିବା ପାଇଁ ତାଲିକାରେ ସ୍ଥାନ ବାଛନ୍ତୁ। କଳ୍ପିତ ସୀମା ଦର୍ଶାଯାଇନାହିଁ।", performance: "ଭୌଗୋଳିକ ପ୍ରଦର୍ଶନ", region: "ସ୍ଥାନ", value: "ସଂଖ୍ୟା", details: "ଅଞ୍ଚଳ ବିବରଣୀ", select: "ବିବରଣୀ ପାଇଁ ସ୍ଥାନ ବାଛନ୍ତୁ", drill: "ଖୋଲନ୍ତୁ", full: "ପୂର୍ଣ୍ଣ ପରଦା", exit: "ପୂର୍ଣ୍ଣ ପରଦାରୁ ବାହାରନ୍ତୁ", unresolved: "ଏହି ସ୍ତରରେ ଯାଞ୍ଚିତ ସ୍ଥାନ ନଥିବା ରେକର୍ଡ", description: "ଯାଞ୍ଚିତ ସ୍ଥାନ ଥିବା ରେକର୍ଡ ଗଣନାରେ ଅଛି। ଆପଣଙ୍କ ଭୂମିକାକୁ ଦେଖାଯାଉଥିବା ସକ୍ରିୟ ନିଯୁକ୍ତିରୁ ସ୍ୱେଚ୍ଛାସେବକ ଗଣନା ହୁଏ।", campaign: "ଅଭିଯାନ ଗଣନା ପାଇଁ ସକ୍ରିୟ ଅଭିଯାନ ବାଛନ୍ତୁ।", noData: "ଉପଲବ୍ଧ ନୁହେଁ", all: "ସମସ୍ତ", back: "ପଛକୁ", level: "ସ୍ତର" }
} as const;

export function OrganiseMapView({
  campaign, signers, snapshot, language, selectedMetric, onMetricChange, onRegionChange, onVolunteerTotalChange, coordinatorDataAvailable = true
}: {
  campaign?: Campaign; signers: Signer[]; snapshot: CoordinatorNetworkSnapshot; language: Language;
  selectedMetric?: OrganiseMapMetric; onMetricChange?: (metric: OrganiseMapMetric) => void;
  coordinatorDataAvailable?: boolean;
  onRegionChange?: (region: { id: string; label: string } | null) => void;
  onVolunteerTotalChange?: (count: number | null) => void;
}) {
  const text = copy[language] ?? copy.en;
  const workspaceId = getCurrentWorkspaceId();
  const client = useMemo(() => createIndiaLgdCatalogReader(new LocationBrowserCatalogClient({ access: { type: "workspace", workspaceId }, transport: invokeWorkspaceLocationCatalog })), [workspaceId]);
  const [path, setPath] = useState<LocationBrowserCanonicalNode[]>([]);
  const [loadedNodes, setNodes] = useState<readonly LocationBrowserCanonicalNode[]>([]);
  const [loadedParent, setLoadedParent] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [internalMetric, setInternalMetric] = useState<OrganiseMapMetric>("supporters");
  const metric = selectedMetric ?? internalMetric;
  const setMetric = onMetricChange ?? setInternalMetric;
  const [comparisonId, setComparisonId] = useState("");
  const [selected, setSelected] = useState<LocationBrowserCanonicalNode | null>(null);
  const [referenceState, setReferenceState] = useState<{ code: string; label: string } | null>(null);
  const [referenceRegion, setReferenceRegion] = useState<{ code: string; label: string } | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const parent = path[path.length - 1];
  const parentId = parent?.nodeId ?? "in";
  const nodes = loadedParent === parentId ? loadedNodes : [];
  const campaignId = campaign?.id ?? "";
  useEffect(() => {
    const region = selected ?? parent;
    onRegionChange?.(
      referenceState || referenceRegion || !region
        ? null
        : { id: region.nodeId, label: region.label }
    );
  }, [selected, parent, referenceState, referenceRegion, onRegionChange]);
  const volunteerScope = JSON.stringify([workspaceId, campaignId]);
  const [volunteerResult, setVolunteerResult] = useState<{
    scope: string;
    entries: { accountId: string; ids: readonly string[] }[] | null;
  } | null>(null);
  const volunteers = volunteerResult?.scope === volunteerScope ? volunteerResult.entries : null;

  useEffect(() => {
    onVolunteerTotalChange?.(
      volunteers ? new Set(volunteers.map(row => row.accountId)).size : null
    );
  }, [volunteers, onVolunteerTotalChange]);

  useEffect(() => {
    if (!workspaceId || !campaignId) return;
    const controller = new AbortController();
    async function loadVolunteers() {
      const service = createSupabaseRoleManagementService(getPlatformCampaignCatalogClient());
      const snapshot = await service.loadSnapshot(workspaceId, campaignId);
      const assignments = activeVolunteerAssignments(snapshot.assignments, workspaceId, campaignId);
      const jurisdictions = [...new Set(assignments.map(row => row.jurisdictionId))];
      const verified = new Map<string, readonly string[]>();
      for (let start = 0; start < jurisdictions.length; start += 6) {
        controller.signal.throwIfAborted();
        await Promise.all(jurisdictions.slice(start, start + 6).map(async id => {
          try {
            const node = await client.node(id);
            verified.set(id, [node.nodeId, ...node.lineage.map(item => item.nodeId)]);
          } catch {
            // Keep unverified assignments out of regional counts.
          }
        }));
      }
      if (!controller.signal.aborted) setVolunteerResult({
        scope: volunteerScope,
        entries: assignments.map(a => ({ accountId: a.accountId, ids: verified.get(a.jurisdictionId) ?? [] }))
      });
    }
    void loadVolunteers().catch(() => {
      if (!controller.signal.aborted) setVolunteerResult({ scope: volunteerScope, entries: null });
    });
    return () => controller.abort();
  }, [client, workspaceId, campaignId, volunteerScope]);
  useEffect(() => {
    const request = new AbortController();
    setStatus("loading"); setNodes([]); setSelected(null); setComparisonId(""); setQuery("");
    void client.allChildren(parentId, request.signal).then(result => {
      if (!request.signal.aborted) { setLoadedParent(parentId); setNodes(result); setStatus("ready"); }
    }).catch(() => { if (!request.signal.aborted) setStatus("error"); });
    return () => request.abort();
  }, [client, parentId, retry]);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement === container.current);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const scopedSigners = useMemo(() => [...new Map(signers.filter(s => s.campaignId === campaign?.id).map(s => [s.id, s])).values()], [signers, campaign?.id]);
  const linked = useMemo(() => new Set(snapshot.campaignLinks.filter(link => link.campaignId === campaign?.id).map(link => link.coordinatorId)), [snapshot, campaign?.id]);
  const geographies = useMemo(() => new Map(snapshot.geographies.map(g => [g.id, g])), [snapshot]);
  const records = useMemo(() => {
    const people = scopedSigners.map(s => ({ ids: verifiedGeographicIds(s.locationReference), verified: s.status === "verified" || s.otpVerified }));
    const coordinators = snapshot.coordinators.filter(c => c.status === "active" && linked.has(c.id)).map(c => verifiedGeographicIds(geographies.get(c.geographyId)?.locationReference));
    return { people, coordinators };
  }, [scopedSigners, snapshot, linked, geographies]);
  const inScope = (recordIds: string[]) => inGeographicScope(recordIds, parentId);
  const rows = nodes.map(node => ({ node, supporters: records.people.filter(p => inScope(p.ids) && p.ids.includes(node.nodeId)).length, verified: records.people.filter(p => inScope(p.ids) && p.verified && p.ids.includes(node.nodeId)).length, coordinators: coordinatorDataAvailable ? records.coordinators.filter(p => inScope(p) && p.includes(node.nodeId)).length : null, volunteers: volunteers ? countVolunteers(volunteers, parentId, node.nodeId) : null }));
  const filtered = rows.filter(row => row.node.label.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a, b) => (b[metric] ?? -1) - (a[metric] ?? -1) || a.node.label.localeCompare(b.node.label));
  const selectedRow = rows.find(row => row.node.nodeId === selected?.nodeId);
  const comparison = rows.find(row => row.node.nodeId === comparisonId);
  const nodeIds = new Set(nodes.map(node => node.nodeId));
  const unresolved = metric === "volunteers"
    ? volunteers && new Set(volunteers.filter(row => (parentId === "in" || inScope([...row.ids])) &&
      !row.ids.some(id => nodeIds.has(id))).map(row => row.accountId)).size
    : metric === "coordinators" ? records.coordinators.filter(p => (parentId === "in" || inScope(p)) && !nodes.some(n => p.includes(n.nodeId))).length : records.people.filter(p => (parentId === "in" || inScope(p.ids)) && (metric !== "verified" || p.verified) && !nodes.some(n => p.ids.includes(n.nodeId))).length;
  const max = filtered.reduce((total, row) => Math.max(total, row[metric] ?? 0), 1);
  const stateCode = referenceState?.code ?? (parent?.level === "state" ? scannableLgdCode(parent.officialCode) : null);
  const showBoundary = !parent || stateCode !== null;
  const showCount = (value: number | null) => value ?? text.noData;
  const drill = (node: LocationBrowserCanonicalNode) => {
    setReferenceState(null);
    setReferenceRegion(null);
    setPath(current => [...current, node]);
  };
  const resetMap = () => {
    setPath([]);
    setReferenceState(null);
    setReferenceRegion(null);
  };
  return <div className="organise-map" id={selectedMetric === undefined ? "coordinator-map-panel" : undefined} role={selectedMetric === undefined ? "tabpanel" : undefined} ref={container}>
    <header className="organise-map-head"><h3>{text.title}</h3><button type="button" className="secondary-button" onClick={() => { if (document.fullscreenElement === container.current) void document.exitFullscreen(); else void container.current?.requestFullscreen(); }}>{fullscreen ? text.exit : text.full}</button></header>
    {!campaign ? <p>{text.campaign}</p> : <>
      <div className="organise-map-kpis">{metrics.map(key => <button type="button" key={key} className={metric === key ? "active" : ""} onClick={() => setMetric(key)}><span>{text[key]}</span><strong>{referenceState ? text.noData : key === "volunteers" ? showCount(volunteers ? countVolunteers(volunteers, parentId) : null) : key === "coordinators" ? showCount(coordinatorDataAvailable ? records.coordinators.filter(inScope).length : null) : records.people.filter(p => inScope(p.ids) && (key !== "verified" || p.verified)).length}</strong></button>)}</div>
      <div className="organise-map-toolbar"><nav aria-label={text.level}><button type="button" onClick={resetMap}>{text.india}</button>{path.map((node, index) => <span key={node.nodeId}> / <button type="button" onClick={() => setPath(path.slice(0, index + 1))}>{node.label}</button></span>)}{referenceState && <span> / {referenceState.label}</span>}</nav><label>{text.metric} <select value={metric} onChange={e => setMetric(e.target.value as OrganiseMapMetric)}>{metrics.map(key => <option value={key} key={key}>{text[key]}</option>)}</select></label><label><span className="sr-only">{text.search}</span><input placeholder={text.search} value={query} onChange={e => setQuery(e.target.value)} /></label></div>
      <p className="organise-map-note">{text.description}</p>
      <div className="organise-map-grid"><div className="organise-map-main">{showBoundary ? <OrganiseBoundaryMap title={referenceState?.label ?? parent?.label ?? text.india}
          metricLabel={text[metric]} controls={mapCopy[language]} unavailable={text.boundary} coverage={text.coverage} unmatched={text.unmatched} loading={text.loading}
          stateCode={stateCode} rows={(referenceState ? [] : rows).filter(row => row.node.level === (parent ? "district" : "state")).map(row => ({ node: row.node, value: row[metric] }))}
          selectedId={referenceRegion?.code ?? selected?.nodeId} onChoose={node => {
            setReferenceRegion(null);
            if (parent) setSelected(node);
            else drill(node);
          }} onBrowse={region => {
            setSelected(null);
            setReferenceRegion(region);
            if (!parent && !referenceState) setReferenceState(region);
          }} />
          : <div className="organise-map-unavailable"><strong>{status === "loading" ? text.loading : text.boundary}</strong><p>{text.boundaryHelp}</p></div>}<div className="organise-map-table">{referenceState ? <p>{text.unmatched}</p> : <><table><thead><tr><th>{text.region}</th><th>{text.value}</th><th /></tr></thead><tbody>{filtered.map(row => <tr key={row.node.nodeId}><th><button type="button" onClick={() => setSelected(row.node)}>{row.node.label}</button></th><td>{showCount(row[metric])}</td><td><button type="button" onClick={() => drill(row.node)}>{text.drill}</button></td></tr>)}</tbody></table>{status === "loading" && <p role="status">{text.loading}</p>}{status === "error" && <p role="alert">{text.error} <button type="button" onClick={() => setRetry(n => n + 1)}>{text.retry}</button></p>}{status === "ready" && !filtered.length && <p>{text.empty}</p>}</>}</div></div><aside className="organise-map-aside">{referenceRegion && <p><strong>{referenceRegion.label}</strong> · {text.noData}</p>}<h4>{text.performance}</h4>{(referenceState ? [] : filtered).slice(0, 8).map(row => <button type="button" key={row.node.nodeId} onClick={() => setSelected(row.node)}><span>{row.node.label}</span><strong>{showCount(row[metric])}</strong><i style={{ width: `${(row[metric] ?? 0) / max * 100}%` }} /></button>)}<details open={!!selected}><summary>{text.details}</summary>{selectedRow ? <><strong>{selectedRow.node.label}</strong>{metrics.map(key => <p key={key}>{text[key]}: {showCount(selectedRow[key])}</p>)}<label>{mapCopy[language].compare} <select value={comparisonId} onChange={event => setComparisonId(event.target.value)}>
          <option value="">—</option>{rows.filter(row => row.node.nodeId !== selectedRow.node.nodeId).map(row =>
            <option key={row.node.nodeId} value={row.node.nodeId}>{row.node.label} · {row.node.officialCode ?? row.node.level}</option>)}
        </select></label>
        {comparison && <p>{comparison.node.label} · {text[metric]}: {showCount(comparison[metric])}</p>}
        <button type="button" onClick={() => drill(selectedRow.node)}>{text.drill}</button></> : <p>{text.select}</p>}</details></aside></div>
      {!referenceState && status === "ready" && <p className="organise-map-note">{text.unresolved}: {showCount(metric === "coordinators" && !coordinatorDataAvailable ? null : unresolved)}</p>}
    </>}
  </div>;
}
