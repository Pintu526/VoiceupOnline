import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWorkspaceId, invokeWorkspaceLocationCatalog } from "../../backend";
import type { CoordinatorNetworkSnapshot } from "../../coordinators/types";
import type { Campaign, Signer } from "../../types";
import { LocationBrowserCatalogClient } from "../location/browser/LocationBrowserCatalogClient";
import type { LocationBrowserCanonicalNode } from "../location/browser/LocationBrowserCatalogContract";
import { createIndiaLgdCatalogReader } from "../location/ui/IndiaLgdCatalogReader";
import { inGeographicScope, verifiedGeographicIds } from "./OrganiseGeographicMetrics";

type Language = "en" | "hi" | "or";
type Metric = "supporters" | "verified" | "coordinators";
const copy = {
  en: { title: "Geographical intelligence", metric: "Metric", supporters: "Supporters", verified: "Verified supporters", coordinators: "Active coordinators", search: "Filter locations", india: "India", loading: "Loading canonical locations…", error: "Locations could not be loaded. Try again.", retry: "Retry", empty: "No locations found at this level.", boundary: "Verified boundaries are unavailable for this level", boundaryHelp: "Choose a location in the canonical list to drill down. No illustrative boundaries are shown.", performance: "Geographical performance", region: "Location", value: "Count", details: "Region details", select: "Select a location for details", drill: "Open", full: "Full screen", exit: "Exit full screen", unresolved: "Records not matched to a displayed child location", limit: "The location catalog returned its maximum of 100 results; this list may be incomplete.", description: "Counts include only records with verified canonical locations; unmatched records are shown separately. Coordinators are active campaign-linked network records; volunteer counts are unavailable until jurisdictions can be reliably matched.", campaign: "Select an active campaign to view campaign metrics.", noData: "Unavailable", all: "All", back: "Back", level: "Level" },
  hi: { title: "भौगोलिक जानकारी", metric: "मापदंड", supporters: "समर्थक", verified: "सत्यापित समर्थक", coordinators: "सक्रिय समन्वयक", search: "स्थान खोजें", india: "भारत", loading: "प्रमाणित स्थान लोड हो रहे हैं…", error: "स्थान लोड नहीं हो सके। पुनः प्रयास करें।", retry: "पुनः प्रयास", empty: "इस स्तर पर कोई स्थान नहीं मिला।", boundary: "इस स्तर की सत्यापित सीमाएं उपलब्ध नहीं हैं", boundaryHelp: "आगे जाने के लिए सूची में स्थान चुनें। काल्पनिक सीमाएं नहीं दिखाई गई हैं।", performance: "भौगोलिक प्रदर्शन", region: "स्थान", value: "संख्या", details: "क्षेत्र का विवरण", select: "विवरण के लिए स्थान चुनें", drill: "खोलें", full: "पूर्ण स्क्रीन", exit: "पूर्ण स्क्रीन से बाहर", unresolved: "इस स्तर पर सत्यापित स्थान के बिना रिकॉर्ड", limit: "सूची में अधिकतम 100 स्थान मिले हैं; सूची अधूरी हो सकती है।", description: "गणना में सत्यापित स्थान वाले रिकॉर्ड शामिल हैं। समन्वयक अभियान से जुड़े नेटवर्क से हैं; स्वयंसेवक का क्षेत्र विश्वसनीय रूप से मिलान होने तक उपलब्ध नहीं है।", campaign: "अभियान की गणना के लिए सक्रिय अभियान चुनें।", noData: "उपलब्ध नहीं", all: "सभी", back: "पीछे", level: "स्तर" },
  or: { title: "ଭୌଗୋଳିକ ସୂଚନା", metric: "ମାପକ", supporters: "ସମର୍ଥକ", verified: "ଯାଞ୍ଚିତ ସମର୍ଥକ", coordinators: "ସକ୍ରିୟ ସଂଯୋଜକ", search: "ସ୍ଥାନ ଖୋଜନ୍ତୁ", india: "ଭାରତ", loading: "ପ୍ରମାଣିତ ସ୍ଥାନ ଲୋଡ୍ ହେଉଛି…", error: "ସ୍ଥାନ ଲୋଡ୍ ହୋଇପାରିଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।", retry: "ପୁଣି ଚେଷ୍ଟା", empty: "ଏହି ସ୍ତରରେ ସ୍ଥାନ ମିଳିଲା ନାହିଁ।", boundary: "ଏହି ସ୍ତରର ଯାଞ୍ଚିତ ସୀମା ଉପଲବ୍ଧ ନାହିଁ", boundaryHelp: "ଆଗକୁ ଯିବା ପାଇଁ ତାଲିକାରେ ସ୍ଥାନ ବାଛନ୍ତୁ। କଳ୍ପିତ ସୀମା ଦର୍ଶାଯାଇନାହିଁ।", performance: "ଭୌଗୋଳିକ ପ୍ରଦର୍ଶନ", region: "ସ୍ଥାନ", value: "ସଂଖ୍ୟା", details: "ଅଞ୍ଚଳ ବିବରଣୀ", select: "ବିବରଣୀ ପାଇଁ ସ୍ଥାନ ବାଛନ୍ତୁ", drill: "ଖୋଲନ୍ତୁ", full: "ପୂର୍ଣ୍ଣ ପରଦା", exit: "ପୂର୍ଣ୍ଣ ପରଦାରୁ ବାହାରନ୍ତୁ", unresolved: "ଏହି ସ୍ତରରେ ଯାଞ୍ଚିତ ସ୍ଥାନ ନଥିବା ରେକର୍ଡ", limit: "ସର୍ବାଧିକ ୧୦୦ ସ୍ଥାନ ମିଳିଛି; ତାଲିକା ଅସମ୍ପୂର୍ଣ୍ଣ ହୋଇପାରେ।", description: "ଯାଞ୍ଚିତ ସ୍ଥାନ ଥିବା ରେକର୍ଡ ଗଣନାରେ ଅଛି। ସଂଯୋଜକ ଅଭିଯାନ ସହ ଯୋଡ଼ିତ ନେଟୱର୍କରୁ ଆସନ୍ତି; ସ୍ୱେଚ୍ଛାସେବକଙ୍କ ଅଞ୍ଚଳ ନିର୍ଭରଯୋଗ୍ୟ ଭାବେ ମେଳ ହେବା ପର୍ଯ୍ୟନ୍ତ ଉପଲବ୍ଧ ନୁହେଁ।", campaign: "ଅଭିଯାନ ଗଣନା ପାଇଁ ସକ୍ରିୟ ଅଭିଯାନ ବାଛନ୍ତୁ।", noData: "ଉପଲବ୍ଧ ନୁହେଁ", all: "ସମସ୍ତ", back: "ପଛକୁ", level: "ସ୍ତର" }
} as const;

export function OrganiseMapView({ campaign, signers, snapshot, language }: { campaign?: Campaign; signers: Signer[]; snapshot: CoordinatorNetworkSnapshot; language: Language }) {
  const text = copy[language] ?? copy.en;
  const workspaceId = getCurrentWorkspaceId();
  const client = useMemo(() => createIndiaLgdCatalogReader(new LocationBrowserCatalogClient({ access: { type: "workspace", workspaceId }, transport: invokeWorkspaceLocationCatalog })), [workspaceId]);
  const [path, setPath] = useState<LocationBrowserCanonicalNode[]>([]);
  const [nodes, setNodes] = useState<readonly LocationBrowserCanonicalNode[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const [metric, setMetric] = useState<Metric>("supporters");
  const [selected, setSelected] = useState<LocationBrowserCanonicalNode | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const parentId = path[path.length - 1]?.nodeId ?? "in";
  useEffect(() => {
    let live = true;
    setStatus("loading"); setNodes([]); setSelected(null); setQuery("");
    client.children(parentId, 100).then(result => { if (live) { setNodes(result); setStatus("ready"); } }).catch(() => { if (live) setStatus("error"); });
    return () => { live = false; };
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
  const rows = nodes.map(node => ({ node, supporters: records.people.filter(p => inScope(p.ids) && p.ids.includes(node.nodeId)).length, verified: records.people.filter(p => inScope(p.ids) && p.verified && p.ids.includes(node.nodeId)).length, coordinators: records.coordinators.filter(p => inScope(p) && p.includes(node.nodeId)).length }));
  const filtered = rows.filter(row => row.node.label.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a, b) => b[metric] - a[metric] || a.node.label.localeCompare(b.node.label));
  const selectedRow = rows.find(row => row.node.nodeId === selected?.nodeId);
  const unresolved = metric === "coordinators" ? records.coordinators.filter(p => (parentId === "in" || inScope(p)) && !nodes.some(n => p.includes(n.nodeId))).length : records.people.filter(p => (parentId === "in" || inScope(p.ids)) && (metric !== "verified" || p.verified) && !nodes.some(n => p.ids.includes(n.nodeId))).length;
  const max = Math.max(1, ...filtered.map(row => row[metric]));
  const drill = (node: LocationBrowserCanonicalNode) => setPath(current => [...current, node]);
  return <div className="organise-map" id="coordinator-map-panel" role="tabpanel" ref={container}>
    <header className="organise-map-head"><h3>{text.title}</h3><button type="button" className="secondary-button" onClick={() => { if (document.fullscreenElement === container.current) void document.exitFullscreen(); else void container.current?.requestFullscreen(); }}>{fullscreen ? text.exit : text.full}</button></header>
    {!campaign ? <p>{text.campaign}</p> : <>
      <div className="organise-map-kpis">{(["supporters", "verified", "coordinators"] as const).map(key => <button type="button" key={key} className={metric === key ? "active" : ""} onClick={() => setMetric(key)}><span>{text[key]}</span><strong>{key === "coordinators" ? records.coordinators.filter(inScope).length : records.people.filter(p => inScope(p.ids) && (key !== "verified" || p.verified)).length}</strong></button>)}</div>
      <div className="organise-map-toolbar"><nav aria-label={text.level}><button type="button" onClick={() => setPath([])}>{text.india}</button>{path.map((node, index) => <span key={node.nodeId}> / <button type="button" onClick={() => setPath(path.slice(0, index + 1))}>{node.label}</button></span>)}</nav><label>{text.metric} <select value={metric} onChange={e => setMetric(e.target.value as Metric)}>{(["supporters", "verified", "coordinators"] as const).map(key => <option value={key} key={key}>{text[key]}</option>)}</select></label><label><span className="sr-only">{text.search}</span><input placeholder={text.search} value={query} onChange={e => setQuery(e.target.value)} /></label></div>
      <p className="organise-map-note">{text.description}</p>
      <div className="organise-map-grid"><div className="organise-map-main"><div className="organise-map-unavailable"><strong>{text.boundary}</strong><p>{text.boundaryHelp}</p></div><div className="organise-map-table"><table><thead><tr><th>{text.region}</th><th>{text.value}</th><th /></tr></thead><tbody>{filtered.map(row => <tr key={row.node.nodeId}><th><button type="button" onClick={() => setSelected(row.node)}>{row.node.label}</button></th><td>{row[metric]}</td><td><button type="button" onClick={() => drill(row.node)}>{text.drill}</button></td></tr>)}</tbody></table>{status === "loading" && <p role="status">{text.loading}</p>}{status === "error" && <p role="alert">{text.error} <button type="button" onClick={() => setRetry(n => n + 1)}>{text.retry}</button></p>}{status === "ready" && !filtered.length && <p>{text.empty}</p>}</div></div><aside className="organise-map-aside"><h4>{text.performance}</h4>{filtered.slice(0, 8).map(row => <button type="button" key={row.node.nodeId} onClick={() => setSelected(row.node)}><span>{row.node.label}</span><strong>{row[metric]}</strong><i style={{ width: `${row[metric] / max * 100}%` }} /></button>)}<details open={!!selected}><summary>{text.details}</summary>{selectedRow ? <><strong>{selectedRow.node.label}</strong>{(["supporters", "verified", "coordinators"] as const).map(key => <p key={key}>{text[key]}: {selectedRow[key]}</p>)}<button type="button" onClick={() => drill(selectedRow.node)}>{text.drill}</button></> : <p>{text.select}</p>}</details></aside></div>
      {status === "ready" && <p className="organise-map-note">{text.unresolved}: {unresolved}{nodes.length === 100 ? ` · ${text.limit}` : ""}</p>}
    </>}
  </div>;
}
