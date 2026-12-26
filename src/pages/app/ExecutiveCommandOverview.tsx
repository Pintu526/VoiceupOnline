import { phrase } from "../../i18n/phrases";
import { HowCounted } from "../../metrics/HowCounted";
import { useEffect, useMemo, useRef, useState } from "react";
import { ExecutiveIntelligencePanel, useIntelligenceLabels, type ExecutiveSources } from "./ExecutiveIntelligencePanel";
import { aggregateExecutive, INDIA, periods, reportingRange, type Period } from "./executiveIntelligence";
import { ArrowRight, Maximize2 } from "lucide-react";
import { Facts } from "../../design/kit";
import { CampaignPace } from "./command/CampaignPace";
import { CampaignPlaces } from "./command/CampaignPlaces";
import { commandWord } from "./command/copy";
import "./command/command.css";
import { getCurrentWorkspaceId, loadCoordinatorNetwork } from "../../backend";
import { OrganiseMapView, type OrganiseMapMetric } from "../../businessOs/geography/OrganiseMapView";
import type { CoordinatorNetworkSnapshot } from "../../coordinators/types";
import type { Campaign, Signer } from "../../types";
import { useTranslation } from "../../i18n/useTranslation";
import { executiveSignatureMetrics } from "./executiveMetrics";

const copy = {
  en: {
    executive: "Executive Command Center", overview: "Overview", geography: "Geographic intelligence", performance: "Performance",
    actions: "Leadership attention", goal: "Campaign target", recent: "Recent signatures", mapped: "Matched to an official place",
    freshness: "Latest signature", coverage: "Based on authorized campaign records", range: "Reporting window",
    window: (days: number) => "Last " + days + " days", previous: "Previous period", daily: "Daily", cumulative: "Cumulative",
    full: "Presentation view", empty: "No dated signatures in this window.", layer: "Intelligence layer",
    missing: "Regional metrics are unavailable for this layer.", configured: "Campaign settings", available: "Details and evidence",
    state: "Campaign status", boundary: "Campaign scope", source: "Dates in India Standard Time", referrals: "Recorded referrals",
    level: "Regional breakdown", unavailable: "Unavailable"
  },
  hi: {
    executive: "कार्यकारी कमांड सेंटर", overview: "अवलोकन", geography: "भौगोलिक जानकारी", performance: "प्रदर्शन",
    actions: "नेतृत्व की प्राथमिकताएँ", goal: "अभियान लक्ष्य", recent: "हाल के हस्ताक्षर", mapped: "सरकारी सूची के स्थान से मिले",
    freshness: "नवीनतम हस्ताक्षर", coverage: "अधिकृत अभियान रिकॉर्ड पर आधारित", range: "रिपोर्टिंग अवधि",
    window: (days: number) => "पिछले " + days + " दिन", previous: "पिछली अवधि", daily: "दैनिक", cumulative: "संचयी",
    full: "प्रस्तुति दृश्य", empty: "इस अवधि में दिनांकित हस्ताक्षर नहीं हैं।", layer: "विश्लेषण स्तर",
    missing: "इस स्तर के क्षेत्रीय आँकड़े उपलब्ध नहीं हैं।", configured: "अभियान सेटिंग्स", available: "विवरण और प्रमाण",
    state: "अभियान की स्थिति", boundary: "अभियान क्षेत्र", source: "तारीख़ें भारतीय मानक समय में", referrals: "दर्ज रेफ़रल",
    level: "क्षेत्रीय विवरण", unavailable: "उपलब्ध नहीं"
  },
  or: {
    executive: "କାର୍ଯ୍ୟନିର୍ବାହୀ କମାଣ୍ଡ ସେଣ୍ଟର", overview: "ସାରାଂଶ", geography: "ଭୌଗୋଳିକ ସୂଚନା", performance: "କାର୍ଯ୍ୟଦକ୍ଷତା",
    actions: "ନେତୃତ୍ୱର ପ୍ରାଥମିକତା", goal: "ଅଭିଯାନ ଲକ୍ଷ୍ୟ", recent: "ସାମ୍ପ୍ରତିକ ସ୍ୱାକ୍ଷର", mapped: "ସରକାରୀ ତାଲିକାର ସ୍ଥାନ ସହ ମେଳ",
    freshness: "ସଦ୍ୟତମ ସ୍ୱାକ୍ଷର", coverage: "ଅନୁମୋଦିତ ଅଭିଯାନ ରେକର୍ଡ ଆଧାରରେ", range: "ରିପୋର୍ଟ ଅବଧି",
    window: (days: number) => "ଗତ " + days + " ଦିନ", previous: "ପୂର୍ବ ଅବଧି", daily: "ଦୈନିକ", cumulative: "ସଞ୍ଚିତ",
    full: "ଉପସ୍ଥାପନା ଦୃଶ୍ୟ", empty: "ଏହି ଅବଧିରେ ତାରିଖ ସହିତ ସ୍ୱାକ୍ଷର ନାହିଁ।", layer: "ବିଶ୍ଳେଷଣ ସ୍ତର",
    missing: "ଏହି ସ୍ତରର ଆଞ୍ଚଳିକ ତଥ୍ୟ ଉପଲବ୍ଧ ନାହିଁ।", configured: "ଅଭିଯାନ ସେଟିଂସ୍", available: "ବିବରଣୀ ଏବଂ ପ୍ରମାଣ",
    state: "ଅଭିଯାନ ସ୍ଥିତି", boundary: "ଅଭିଯାନ ପରିସର", source: "ତାରିଖ ଭାରତୀୟ ମାନକ ସମୟରେ", referrals: "ରେକର୍ଡ ହୋଇଥିବା ରେଫରାଲ୍",
    level: "ଅଞ୍ଚଳ ଭିତ୍ତିକ ବିବରଣୀ", unavailable: "ଉପଲବ୍ଧ ନାହିଁ"
  }
};
type View = "overview" | "geography" | "performance" | "evidence";
type Layer = "foundation" | "organize" | "plan" | "act" | "fund" | "prove" | "grow";
const layers: Layer[] = ["foundation", "organize", "plan", "act", "fund", "prove", "grow"];
const layerMetrics: Partial<Record<Layer, OrganiseMapMetric>> = { foundation: "supporters", organize: "coordinators", act: "supporters", prove: "verified" };
const emptyNetwork = (workspaceId: string): CoordinatorNetworkSnapshot => ({
  workspaceId, canManage: false, coordinators: [], geographies: [], campaignLinks: [], referrals: [], activity: []
});

export function ExecutiveCommandOverview({
  campaign, signers, actions, openCampaigns, openOrganise, openPlan, openAct, openFund, openProve, openGrow, sources, children
}: {
  campaign?: Campaign;
  signers: Signer[];
  actions: readonly { title: string; reason: string; owner: string; priority: string; action: () => void }[];
  openCampaigns: () => void;
  openOrganise?: () => void;
  openPlan: () => void;
  openAct?: () => void;
  openFund: () => void;
  openProve: () => void;
  openGrow?: () => void;
  sources: ExecutiveSources;
  children: React.ReactNode;
}) {
  const { t, language } = useTranslation();
  const text = copy[language];
  const statusKey = campaign ? `campaignAdmin.status.${campaign.status.toLowerCase()}` : "";
  const localizedStatus = statusKey ? t(statusKey) : "";
  const workspace = getCurrentWorkspaceId();
  const [view, setView] = useState<View>("overview");
  const [layer, setLayer] = useState<Layer>("act");
  const [mapMetric, setMapMetric] = useState<OrganiseMapMetric>("supporters");
  const { label } = useIntelligenceLabels();
  const [period, setPeriod] = useState<Period>("lifetime");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [region, setRegion] = useState<{ id: string; label: string } | null>(null);
  const [mapReset, setMapReset] = useState(0);
  const now = useMemo(() => Date.now(), [campaign?.id, period, from, through]);
  const range = useMemo(() => reportingRange(period, now, from, through, INDIA), [period, now, from, through]);
  const mapSigners = useMemo(() => !range ? [] : signers.filter(signer => {
    const date = Date.parse(signer.signedAt);
    return signer.campaignId === campaign?.id && (date >= range.start && date < range.end || range.start === -Infinity && !Number.isFinite(date));
  }), [signers, campaign?.id, range]);
  const [network, setNetwork] = useState<CoordinatorNetworkSnapshot | null>(null);
  const presentation = useRef<HTMLElement>(null);
  const activeNetwork = openOrganise && network?.workspaceId === workspace ? network : null;
  const [activeVolunteers, setActiveVolunteers] = useState<number | null>(null);
  useEffect(() => {
    if (!workspace || !openOrganise || !campaign?.id) return;
    let current = true;
    void loadCoordinatorNetwork().then(snapshot => { if (current) setNetwork(snapshot); })
      .catch(() => { if (current) setNetwork(null); });
    return () => { current = false; };
  // The callback is supplied by the shell. Its presence, rather than its identity, grants navigation.
  }, [workspace, Boolean(openOrganise), campaign?.id]);

  const linked = useMemo(() => new Set(activeNetwork?.campaignLinks.filter(link => link.campaignId === campaign?.id)
    .map(link => link.coordinatorId)), [activeNetwork, campaign?.id]);
  const appointed = activeNetwork ? new Set(activeNetwork.coordinators
    .filter(person => person.status === "active" && linked.has(person.id)).map(person => person.id)).size : null;
  const facts = useMemo(() => {
    const base = executiveSignatureMetrics(mapSigners, campaign?.id ?? "", 30, now, INDIA);
    if (!range) return base;
    const scoped = aggregateExecutive({
      campaignId: campaign?.id ?? "",
      workspaceId: workspace,
      region: region?.id ?? "",
      range, now, signers, offset: INDIA
    });
    return { ...base, total: scoped.count, verified: scoped.status.verified };
  }, [mapSigners, campaign?.id, now, workspace, region?.id, range, signers]);
  const dateLabel = (ms: number) => new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "Asia/Kolkata" }).format(ms);
  const number = (n: number | null) => n === null || !campaign ? "—" : n.toLocaleString(language);
  const changeView = (key: View) => {
    setView(key);
  };
  const modules: Record<Layer, (() => void) | undefined> = {
    foundation: openCampaigns, organize: openOrganise, plan: openPlan, act: openAct, fund: openFund, prove: openProve, grow: openGrow
  };
  const layerLabel = (key: Layer) => key === "foundation" ? text.boundary : t("framework.nav." + key);
  const tabs: [View, string][] = [["overview", text.overview], ["geography", text.geography], ["performance", text.performance], ["evidence", text.available]];
  const word = (key: Parameters<typeof commandWord>[1], values?: Record<string, string | number>) => commandWord(language, key, values);
  const openPerformance = () => changeView("performance");
  const during = label(period);
  const strip = [
    { label: phrase(language, "All signatures"), value: number(facts.total), note: during, onClick: openPerformance },
    { label: phrase(language, "Verified signatures"), value: number(facts.verified), note: during, onClick: openPerformance },
    { label: text.mapped, value: number(facts.locations), note: during, onClick: () => changeView("geography") },
    { label: t("enterpriseUx.metrics.coordinators"), value: number(appointed), note: phrase(language, "active now"), onClick: openOrganise }
  ];
  const rank: Record<string, "first" | "soon" | "later"> = { P0: "first", P1: "soon", P2: "later" };

  return <section className="exec-workspace" ref={presentation} aria-label={text.executive}>
    <header className="cc-head">
      <div><h2>{t("framework.nav.commandCenter")}</h2>
        <p>{campaign ? localizedStatus === statusKey ? campaign.status : localizedStatus : t("enterpriseUx.command.noCampaign")}, {text.freshness.toLocaleLowerCase(language)} {facts.latest === null ? text.unavailable.toLocaleLowerCase(language) : dateLabel(facts.latest)}</p>
      </div>
      <div className="exec-filters">
        {sources.selectCampaign && sources.campaigns && sources.campaigns.length > 1 && <label>{label("campaign")} <select value={campaign?.id ?? ""} onChange={event => sources.selectCampaign?.(event.target.value)}>
          {sources.campaigns.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>}
        <button type="button" className="secondary-button icon-button" aria-label={text.full} title={text.full} onClick={() => {
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
          else void presentation.current?.requestFullscreen().catch(() => {});
        }}><Maximize2 size={18} /></button>
      </div>
    </header>
    <nav className="exec-tabs" aria-label={text.executive}>
      {tabs.map(([key, label]) => <button type="button" key={key} aria-current={view === key ? "page" : undefined}
        onClick={() => changeView(key)}>{label}</button>)}
    </nav>
    {view === "overview" && <div className="cc-top">
      {campaign && <CampaignPace campaign={campaign} signers={signers} now={now} language={language} onSetGoal={openCampaigns} />}
      <aside className="cc-attention" aria-labelledby="cc-attention-title">
        <h3 id="cc-attention-title">{word("attention")}</h3>
        {actions.length ? <ul>{actions.map((item, i) => <li key={item.title + i}><button type="button" onClick={item.action}>
          <span data-rank={rank[item.priority]}>{word(rank[item.priority] ?? "later")}</span><strong>{item.title}</strong><small>{item.reason}</small><small>{item.owner}</small>
        </button></li>)}</ul> : <p>{word("clear")}</p>}
      </aside>
    </div>}
    <div className="exec-filters cc-period">
      <label>{label("period")} <select value={period} onChange={event => setPeriod(event.target.value as Period)}>
        {periods.map(key => <option key={key} value={key}>{label(key)}</option>)}
      </select></label>
      {period === "custom" && <><label>{label("from")} <input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
        <label>{label("through")} <input type="date" value={through} min={from} onChange={event => setThrough(event.target.value)} /></label></>}
      {region && <div className="exec-region">{region.label} <button type="button" className="cc-link" onClick={() => { setRegion(null); setMapReset(value => value + 1); }}>{label("clear")}</button></div>}
    </div>
    <Facts label={`${text.overview}, ${label(period)}`} items={strip} />
    <p className="cc-zone">{text.source}</p>
    <HowCounted forecast />
    {!range && <p role="status">{label("invalid")}</p>}
    <div className="cc-lower" hidden={view !== "overview" && view !== "performance"} data-view={view}>
      {campaign && range && <ExecutiveIntelligencePanel campaign={campaign} signers={signers} range={range} now={now} region={region?.id ?? ""}
        workspace={workspace} network={activeNetwork} sources={sources} mode={view === "performance" ? "performance" : "overview"}
        onNavigate={modules} activeVolunteers={activeVolunteers} />}
      {view === "overview" && <CampaignPlaces signers={mapSigners} language={language} onOpenMap={() => changeView("geography")} />}
    </div>
    <div className="exec-primary" hidden={view !== "geography"}>
      <section className="exec-card exec-geography">
        <header><div><h3>{text.geography}</h3><small>{text.coverage}</small></div>
          <label>{text.layer}<select value={layer} onChange={event => {
            const next = event.target.value as Layer;
            setLayer(next);
            const selected = layerMetrics[next];
            if (selected) setMapMetric(selected);
          }}>{layers.map(key => <option key={key} value={key}>{layerLabel(key)}</option>)}</select></label>
        </header>
        {!layerMetrics[layer] && <div className="exec-context-note" role="status">{text.missing}
          {modules[layer] && <button type="button" onClick={modules[layer]}>{layerLabel(layer)} <ArrowRight size={14} /></button>}</div>}
        <div hidden={!layerMetrics[layer]}><OrganiseMapView key={mapReset} campaign={campaign} signers={mapSigners}
          onRegionChange={setRegion} onVolunteerTotalChange={setActiveVolunteers}
          snapshot={activeNetwork ?? emptyNetwork(workspace)} coordinatorDataAvailable={activeNetwork !== null}
          selectedMetric={mapMetric} onMetricChange={setMapMetric} language={language} /></div>
      </section>
    </div>
    {view === "evidence" && children}
  </section>;
}
