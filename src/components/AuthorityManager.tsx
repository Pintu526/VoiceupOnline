import { useMemo, useRef, useState } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { stateName } from "../i18n/officialNames";
import type { AuthorityRule, Campaign } from "../types";
import { constituencyToAuthorityRule, resolveConstituenciesForLocation, findVerifiedOdishaConstituencyByAuthorityId } from "../businessOs/electoral/electoralAuthorityResolver";
import { readAuthorityDetail, type AuthorityIntelligenceField } from "../businessOs/authorityIntelligence";
import {
  approveOfficeContacts, contactState, findOffice, officeHasNews, officesOfState, officeToAuthority, searchOffices, suggestOffices, takeOfficeNews,
  withdrawOfficeContacts
} from "../businessOs/officialOffices/officialOffices";
import { quickPlaces, type QuickPlace } from "../businessOs/officialOffices/quickPlaces";
import "./AuthorityManager.css";

const copy = {
  en: {
    title: "Find the right offices", help: "Type a place, or search by post or department. Every detail names the official page it was read from.",
    place: "Place", placeHint: "District, block, town or constituency", search: "Post or department", searchHint: "Collector, law, animal resources", now: "Showing", usePlace: "Use as the campaign place", clearPlace: "Clear place",
    suggested: "Suggested from your campaign text", why: "Because of", forPlace: "Offices for", results: "Found", yours: "Offices in your list", none: "No office matches. Try another word, or add the office by hand below.",
    noRegister: "Official contacts are held for Odisha so far. For other places, choose a type of office below and add its official contacts yourself.",
    holder: "Officeholder", email: "E-mail", phone: "Telephone", address: "Address", website: "Website", missing: "Not published", source: "Official page", read: "read on",
    main: "Main office", isMain: "Main office ✓", also: "Also address", isAlso: "Also addressed ✓", cc: "Copy (CC)", isCc: "Copy (CC) ✓", add: "Add to my list", setPlace: "Set the campaign place to this district first.",
    approve: "I compared these with the official page. Use them.", withdraw: "Stop using these contacts", news: "The register changed. Take the new details", reviewed: "Compared on", earlier: "Before",
    states: { none: "No contact published", toReview: "Not in use yet: compare first", inUse: "In use, not compared yet", approved: "In use", changed: "Changed: compare again", reviewDue: "In use. Compared over 180 days ago" },
    kinds: { state: "State", district: "District", block: "Block", town: "Town", constituency: "Constituency" }, mlaMany: "This place has more than one constituency. Choose the right one.",
    failed: "The office could not be saved. Private storage is not ready. Try again later.", noSend: "VoiceUp sends nothing to these offices by itself."
  },
  hi: {
    title: "सही कार्यालय खोजें", help: "जगह लिखें, या पद या विभाग से खोजें। हर विवरण के साथ वह आधिकारिक पृष्ठ लिखा है जहाँ से वह पढ़ा गया।",
    place: "जगह", placeHint: "ज़िला, ब्लॉक, शहर या निर्वाचन क्षेत्र", search: "पद या विभाग", searchHint: "Collector, Law, Animal", now: "दिखाया जा रहा है", usePlace: "इसे अभियान की जगह बनाएँ", clearPlace: "जगह हटाएँ",
    suggested: "आपके अभियान के पाठ से सुझाव", why: "कारण", forPlace: "यहाँ के कार्यालय:", results: "मिले", yours: "आपकी सूची के कार्यालय", none: "कोई कार्यालय नहीं मिला। दूसरा शब्द लिखें या नीचे स्वयं जोड़ें।",
    noRegister: "आधिकारिक संपर्क अभी केवल ओडिशा के लिए हैं। दूसरी जगहों के लिए नीचे कार्यालय का प्रकार चुनें और उसके आधिकारिक संपर्क स्वयं जोड़ें।",
    holder: "पदधारी", email: "ई-मेल", phone: "टेलीफ़ोन", address: "पता", website: "वेबसाइट", missing: "प्रकाशित नहीं", source: "आधिकारिक पृष्ठ", read: "पढ़ने की तिथि",
    main: "मुख्य कार्यालय", isMain: "मुख्य कार्यालय ✓", also: "इन्हें भी संबोधित करें", isAlso: "इन्हें भी संबोधित ✓", cc: "प्रतिलिपि (CC)", isCc: "प्रतिलिपि (CC) ✓", add: "मेरी सूची में जोड़ें", setPlace: "पहले अभियान की जगह यह ज़िला चुनें।",
    approve: "मैंने इन्हें आधिकारिक पृष्ठ से मिलाया है। इनका उपयोग करें।", withdraw: "इन संपर्कों का उपयोग रोकें", news: "रजिस्टर बदल गया है। नए विवरण लें", reviewed: "मिलान की तिथि", earlier: "पहले",
    states: { none: "कोई संपर्क प्रकाशित नहीं", toReview: "अभी उपयोग में नहीं: पहले मिलाएँ", inUse: "उपयोग में, पर अभी मिलाया नहीं गया", approved: "उपयोग में", changed: "बदल गया: फिर मिलाएँ", reviewDue: "उपयोग में। मिलान 180 दिन से पुराना" },
    kinds: { state: "राज्य", district: "ज़िला", block: "ब्लॉक", town: "शहर", constituency: "निर्वाचन क्षेत्र" }, mlaMany: "इस जगह में एक से अधिक निर्वाचन क्षेत्र हैं। सही वाला चुनें।",
    failed: "कार्यालय सहेजा नहीं जा सका। निजी संग्रह तैयार नहीं है। बाद में प्रयास करें।", noSend: "VoiceUp इन कार्यालयों को अपने-आप कुछ नहीं भेजता।"
  },
  or: {
    title: "ଠିକ୍ କାର୍ଯ୍ୟାଳୟ ଖୋଜନ୍ତୁ", help: "ସ୍ଥାନ ଲେଖନ୍ତୁ, କିମ୍ବା ପଦ ବା ବିଭାଗରୁ ଖୋଜନ୍ତୁ। ପ୍ରତ୍ୟେକ ବିବରଣୀ ସହ ଯେଉଁ ସରକାରୀ ପୃଷ୍ଠାରୁ ପଢ଼ାଯାଇଛି ତାହା ଲେଖାଅଛି।",
    place: "ସ୍ଥାନ", placeHint: "ଜିଲ୍ଲା, ବ୍ଲକ, ସହର କିମ୍ବା ନିର୍ବାଚନ ମଣ୍ଡଳୀ", search: "ପଦ କିମ୍ବା ବିଭାଗ", searchHint: "Collector, Law, Animal", now: "ଦେଖାଯାଉଛି", usePlace: "ଏହାକୁ ଅଭିଯାନର ସ୍ଥାନ କରନ୍ତୁ", clearPlace: "ସ୍ଥାନ ହଟାନ୍ତୁ",
    suggested: "ଆପଣଙ୍କ ଅଭିଯାନ ଲେଖାରୁ ପରାମର୍ଶ", why: "କାରଣ", forPlace: "ଏଠାର କାର୍ଯ୍ୟାଳୟ:", results: "ମିଳିଲା", yours: "ଆପଣଙ୍କ ତାଲିକାର କାର୍ଯ୍ୟାଳୟ", none: "କୌଣସି କାର୍ଯ୍ୟାଳୟ ମିଳିଲା ନାହିଁ। ଅନ୍ୟ ଶବ୍ଦ ଲେଖନ୍ତୁ କିମ୍ବା ତଳେ ନିଜେ ଯୋଡ଼ନ୍ତୁ।",
    noRegister: "ସରକାରୀ ଯୋଗାଯୋଗ ଏବେ କେବଳ ଓଡ଼ିଶା ପାଇଁ ଅଛି। ଅନ୍ୟ ସ୍ଥାନ ପାଇଁ ତଳେ କାର୍ଯ୍ୟାଳୟର ପ୍ରକାର ବାଛି ତାହାର ସରକାରୀ ଯୋଗାଯୋଗ ନିଜେ ଯୋଡ଼ନ୍ତୁ।",
    holder: "ପଦାଧିକାରୀ", email: "ଇ-ମେଲ୍", phone: "ଟେଲିଫୋନ୍", address: "ଠିକଣା", website: "ୱେବସାଇଟ୍", missing: "ପ୍ରକାଶିତ ନାହିଁ", source: "ସରକାରୀ ପୃଷ୍ଠା", read: "ପଢ଼ା ତାରିଖ",
    main: "ମୁଖ୍ୟ କାର୍ଯ୍ୟାଳୟ", isMain: "ମୁଖ୍ୟ କାର୍ଯ୍ୟାଳୟ ✓", also: "ଏମାନଙ୍କୁ ମଧ୍ୟ ସମ୍ବୋଧନ", isAlso: "ଏମାନଙ୍କୁ ମଧ୍ୟ ସମ୍ବୋଧିତ ✓", cc: "ପ୍ରତିଲିପି (CC)", isCc: "ପ୍ରତିଲିପି (CC) ✓", add: "ମୋ ତାଲିକାରେ ଯୋଡ଼ନ୍ତୁ", setPlace: "ପ୍ରଥମେ ଏହି ଜିଲ୍ଲାକୁ ଅଭିଯାନର ସ୍ଥାନ କରନ୍ତୁ।",
    approve: "ମୁଁ ଏଗୁଡ଼ିକୁ ସରକାରୀ ପୃଷ୍ଠା ସହ ମିଳାଇଛି। ବ୍ୟବହାର କରନ୍ତୁ।", withdraw: "ଏହି ଯୋଗାଯୋଗର ବ୍ୟବହାର ବନ୍ଦ କରନ୍ତୁ", news: "ତାଲିକା ବଦଳିଛି। ନୂଆ ବିବରଣୀ ନିଅନ୍ତୁ", reviewed: "ମିଳାଇବା ତାରିଖ", earlier: "ପୂର୍ବରୁ",
    states: { none: "କୌଣସି ଯୋଗାଯୋଗ ପ୍ରକାଶିତ ନାହିଁ", toReview: "ଏବେ ବ୍ୟବହାରରେ ନାହିଁ: ପ୍ରଥମେ ମିଳାନ୍ତୁ", inUse: "ବ୍ୟବହାରରେ ଅଛି, କିନ୍ତୁ ଏପର୍ଯ୍ୟନ୍ତ ମିଳାଯାଇନାହିଁ", approved: "ବ୍ୟବହାରରେ ଅଛି", changed: "ବଦଳିଛି: ପୁଣି ମିଳାନ୍ତୁ", reviewDue: "ବ୍ୟବହାରରେ ଅଛି। 180 ଦିନରୁ ଅଧିକ ପୂର୍ବରୁ ମିଳାଯାଇଛି" },
    kinds: { state: "ରାଜ୍ୟ", district: "ଜିଲ୍ଲା", block: "ବ୍ଲକ", town: "ସହର", constituency: "ନିର୍ବାଚନ ମଣ୍ଡଳୀ" }, mlaMany: "ଏହି ସ୍ଥାନରେ ଏକାଧିକ ନିର୍ବାଚନ ମଣ୍ଡଳୀ ଅଛି। ଠିକ୍ ଟି ବାଛନ୍ତୁ।",
    failed: "କାର୍ଯ୍ୟାଳୟ ସଞ୍ଚୟ ହୋଇପାରିଲା ନାହିଁ। ବ୍ୟକ୍ତିଗତ ସଞ୍ଚୟ ପ୍ରସ୍ତୁତ ନାହିଁ। ପରେ ଚେଷ୍ଟା କରନ୍ତୁ।", noSend: "VoiceUp ଏହି କାର୍ଯ୍ୟାଳୟଗୁଡ଼ିକୁ ନିଜେ କିଛି ପଠାଏ ନାହିଁ।"
  }
};
type Role = "main" | "secondaryAuthorityIds" | "ccAuthorityIds";

export function AuthorityManager({ campaign, authorities, locked, canSave, onAuthorities, onCampaign, onPlace }: {
  campaign: Campaign; authorities: AuthorityRule[]; locked: boolean;
  /** Research is saved only where the server keeps it out of the public page. */
  canSave: () => Promise<boolean>;
  onAuthorities: (update: (current: AuthorityRule[]) => AuthorityRule[]) => void;
  onCampaign: (values: Partial<Campaign>) => void;
  /** Absent where the place is fixed by the organisation. */
  onPlace?: (place: QuickPlace) => void;
}) {
  const { language } = useTranslation();
  const l = copy[language === "hi" || language === "or" ? language : "en"];
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<QuickPlace | null>(null);
  const [failed, setFailed] = useState(false);
  const saving = useRef(false);
  const where = { state: place?.state ?? campaign.state, district: place ? place.district ?? "" : campaign.district };
  const now = new Date();

  const places = useMemo(() => typed.trim().length >= 2 ? quickPlaces(typed) : [], [typed]);
  const suggested = useMemo(() => place?.district || query.trim() ? [] : suggestOffices({ ...campaign, state: where.state, district: "" }),
    [campaign.title, campaign.description, campaign.appealContent, where.state, place, query]);
  const local = useMemo(() => {
    if (query.trim() || !where.district) return { offices: [] as AuthorityRule[], several: false };
    const collector = officesOfState(where.state).find(office => office.district === where.district);
    const seats = resolveConstituenciesForLocation({ state: where.state, district: where.district, block: place ? place.kind === "town" ? `${place.name} Municipality` : place.block : campaign.block, constituencyCode: place?.acCode });
    const members = seats.resolved ? [seats.resolved] : seats.likely?.length ? seats.likely : seats.candidates;
    return {
      offices: [...(collector ? [officeToAuthority(collector.id, now)!] : []), ...members.map(seat => withdrawOfficeContacts(constituencyToAuthorityRule(seat, "Any")))],
      several: members.length > 1
    };
  }, [where.state, where.district, place, campaign.block, query]);
  const found = useMemo(() => {
    if (!query.trim()) return [];
    // The chosen place comes first. A search that names another district is still answered.
    const near = searchOffices(where.state, query, place?.district);
    return (near.length ? near : searchOffices(where.state, query)).slice(0, 12).map(office => officeToAuthority(office.id, now)!);
  }, [query, where.state, place]);
  const mine = authorities.filter(item => findOffice(item.id) || findVerifiedOdishaConstituencyByAuthorityId(item.id)).slice(0, 40);
  const secondary = campaign.secondaryAuthorityIds ?? [], copies = campaign.ccAuthorityIds ?? [];

  async function save(change: () => void) {
    if (saving.current) return;
    saving.current = true;
    setFailed(false);
    try { if (await canSave()) change(); else setFailed(true); } catch { setFailed(true); } finally { saving.current = false; }
  }
  const keep = (rule: AuthorityRule) => onAuthorities(current => current.some(item => item.id === rule.id) ? current : [...current, rule]);
  const replace = (rule: AuthorityRule, change: (saved: AuthorityRule) => AuthorityRule) =>
    onAuthorities(current => current.map(item => item.id === rule.id ? change(item) : item));
  /** One office has one part: main, further recipient or copy. Pressing a part again takes it away. */
  function give(rule: AuthorityRule, role: Role) {
    void save(() => {
      keep(rule);
      const without = (ids: string[]) => ids.filter(id => id !== rule.id);
      const has = role === "main" ? campaign.selectedAuthorityId === rule.id : (campaign[role] ?? []).includes(rule.id);
      onCampaign({
        secondaryAuthorityIds: role === "secondaryAuthorityIds" && !has ? [...without(secondary), rule.id] : without(secondary),
        ccAuthorityIds: role === "ccAuthorityIds" && !has ? [...without(copies), rule.id] : without(copies),
        ...(role === "main"
          ? has ? { selectedAuthorityId: "" } : { selectedAuthorityId: rule.id, authorityTargetLevel: rule.level === "district" ? "district" : "state", authoritySelectionMode: "admin_enforced" as const }
          : campaign.selectedAuthorityId === rule.id ? { selectedAuthorityId: "" } : {})
      });
    });
  }

  function card(rule: AuthorityRule, because: string[] = []) {
    const saved = authorities.find(item => item.id === rule.id);
    const shown = saved ?? rule, status = contactState(shown, now);
    const detail = (field: AuthorityIntelligenceField) => readAuthorityDetail(shown, field);
    const evidence = (detail("email").evidence ?? detail("designation").evidence);
    const outside = shown.level === "district" && Boolean(shown.district) && shown.district !== campaign.district && !(shown.constituencyCode && !campaign.district);
    const isMain = campaign.selectedAuthorityId === shown.id, isAlso = secondary.includes(shown.id), isCopy = copies.includes(shown.id);
    return <li key={shown.id} className="vu-office" data-office={shown.id}>
      <strong lang="en">{[shown.position, shown.constituencyCode ? "" : shown.district].filter(Boolean).join(", ")}</strong>
      <span lang="en">{shown.department}</span>
      {because.length > 0 && <small>{l.why}: {because.join(", ")}</small>}
      <span className="vu-office-state" data-state={status}>{l.states[status]}</span>
      <dl>
        {([["officeholder", l.holder], ["email", l.email], ["phone", l.phone], ["officeAddress", l.address]] as const).map(([field, label]) =>
          <div key={field} style={{ display: "contents" }}><dt>{label}</dt><dd><bdi>{detail(field).value || l.missing}</bdi></dd></div>)}
      </dl>
      {evidence && <small><a href={evidence.sourceUrl} target="_blank" rel="noopener noreferrer">{l.source}</a> · {l.read} <time dateTime={evidence.retrievedOn}>{evidence.retrievedOn}</time></small>}
      {shown.intelligence?.review && <small>{l.reviewed} <time dateTime={shown.intelligence.review.reviewedOn}>{shown.intelligence.review.reviewedOn}</time></small>}
      {Boolean(shown.intelligence?.officeholderHistory.length) && <small>{l.earlier}: <bdi>{shown.intelligence?.officeholderHistory.map(item => item.officeholder.value).join(", ")}</bdi></small>}
      <div className="vu-office-actions">
        <button type="button" className={isMain ? "primary-button" : "secondary-button"} aria-pressed={isMain} disabled={locked || (outside && !isMain)} onClick={() => give(shown, "main")}>{isMain ? l.isMain : l.main}</button>
        <button type="button" className="secondary-button" aria-pressed={isAlso} disabled={locked} onClick={() => give(shown, "secondaryAuthorityIds")}>{isAlso ? l.isAlso : l.also}</button>
        <button type="button" className="secondary-button" aria-pressed={isCopy} disabled={locked} onClick={() => give(shown, "ccAuthorityIds")}>{isCopy ? l.isCc : l.cc}</button>
        {!saved && <button type="button" className="secondary-button" onClick={() => void save(() => keep(shown))}>{l.add}</button>}
      </div>
      {outside && !isMain && <small>{l.setPlace}</small>}
      {saved && <div className="vu-office-actions">
        {officeHasNews(saved) && <button type="button" className="secondary-button" onClick={() => void save(() => replace(saved, item => takeOfficeNews(item, new Date())))}>{l.news}</button>}
        {["toReview", "inUse", "changed", "reviewDue"].includes(status) && <button type="button" className="secondary-button" onClick={() => void save(() => replace(saved, item => approveOfficeContacts(item, new Date())))}>{l.approve}</button>}
        {["inUse", "approved", "reviewDue", "changed"].includes(status) && <button type="button" className="secondary-button" onClick={() => void save(() => replace(saved, withdrawOfficeContacts))}>{l.withdraw}</button>}
      </div>}
    </li>;
  }
  const group = (title: string, cards: React.ReactNode[]) => cards.length > 0 && <section><h5>{title}</h5><ul className="vu-offices-grid">{cards}</ul></section>;
  const placeText = (item: QuickPlace) => [item.kind === "state" ? stateName(language, item.name) : item.name, item.kind === "state" || item.kind === "district" ? "" : item.district].filter(Boolean).join(", ");

  return <section className="wide vu-offices" aria-label={l.title}>
    <h4>{l.title}</h4>
    <p className="helper-text">{l.help} {l.noSend}</p>
    <div className="form-grid">
      <label className="field"><span>{l.place}</span><input type="search" autoComplete="off" value={typed} placeholder={l.placeHint}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (places[0]) { setPlace(places[0]); setTyped(""); } } }}
        onChange={event => { setTyped(event.target.value); }} /></label>
      <label className="field"><span>{l.search}</span><input type="search" autoComplete="off" value={query} placeholder={l.searchHint}
        onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} onChange={event => setQuery(event.target.value)} /></label>
    </div>
    {places.length > 0 && <div className="vu-places">{places.map(item => <button key={[item.kind, item.name, item.district].join("|")} type="button" className="secondary-button"
      onClick={() => { setPlace(item); setTyped(""); }}>{placeText(item)} · {l.kinds[item.kind]}</button>)}</div>}
    {place && <div className="vu-places" role="status"><span>{l.now}: <strong>{placeText(place)}</strong> ({l.kinds[place.kind]})</span>
      {onPlace && !(place.state === campaign.state && (place.district ?? "") === campaign.district && (place.block ?? "") === (campaign.block ?? "")) &&
        <button type="button" className="secondary-button" onClick={() => { onPlace(place); setPlace(null); }}>{l.usePlace}</button>}
      <button type="button" className="secondary-button" onClick={() => setPlace(null)}>{l.clearPlace}</button></div>}
    {failed && <p role="alert">{l.failed}</p>}
    {where.state && !officesOfState(where.state).length && <p role="status">{l.noRegister}</p>}
    {query.trim() && officesOfState(where.state).length > 0 && found.length === 0 && <p role="status">{l.none}</p>}
    {group(l.results, found.map(rule => card(rule)))}
    {group(`${l.forPlace} ${where.district}`, local.offices.map(rule => card(rule)))}
    {local.several && <small>{l.mlaMany}</small>}
    {group(l.suggested, suggested.map(({ office, because }) => card(officeToAuthority(office.id, now)!, because)))}
    {group(l.yours, mine.filter(item => !found.some(rule => rule.id === item.id) && !local.offices.some(rule => rule.id === item.id) && !suggested.some(({ office }) => office.id === item.id)).map(rule => card(rule)))}
  </section>;
}
