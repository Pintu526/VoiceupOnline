import { useState } from "react";
import type { CampaignTemplate } from "../campaignTemplates";
import { matchingTemplates, templateBrief } from "./templateBrief";

const labels = {
  en: ["Use a template (optional)", "Search templates", "Category", "All", "Choose a template", "Use this text", "Replace title and goal", "Suggested offices for review", "No matches", "English templates · No AI", "Try again"],
  hi: ["टेम्पलेट चुनें (वैकल्पिक)", "टेम्पलेट खोजें", "श्रेणी", "सभी", "टेम्पलेट चुनें", "यह पाठ अपनाएँ", "शीर्षक और उद्देश्य बदलें", "समीक्षा के लिए सुझाए गए कार्यालय", "कोई परिणाम नहीं", "अंग्रेज़ी टेम्पलेट · एआई नहीं", "फिर प्रयास करें"],
  or: ["ନମୁନା ବାଛନ୍ତୁ (ଇଚ୍ଛାଧୀନ)", "ନମୁନା ଖୋଜନ୍ତୁ", "ବର୍ଗ", "ସବୁ", "ନମୁନା ବାଛନ୍ତୁ", "ଏହି ଲେଖା ବ୍ୟବହାର କରନ୍ତୁ", "ଶୀର୍ଷକ ଓ ଉଦ୍ଦେଶ୍ୟ ବଦଳାନ୍ତୁ", "ସମୀକ୍ଷା ପାଇଁ ପ୍ରସ୍ତାବିତ କାର୍ଯ୍ୟାଳୟ", "କିଛି ମିଳିଲା ନାହିଁ", "ଇଂରାଜୀ ନମୁନା · ଏଆଇ ନୁହେଁ", "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ"]
};

export function TrialTemplatePicker({ language, hasText, apply }: {
  language: keyof typeof labels; hasText: boolean;
  apply: (values: { campaignName: string; campaignGoal: string; templateHint: string; officeId: string }) => void;
}) {
  const [items, setItems] = useState<CampaignTemplate[]>([]);
  const [failed, setFailed] = useState(false);
  const [query, search] = useState("");
  const [group, selectGroup] = useState("All");
  const [id, choose] = useState("");
  const l = labels[language];
  const matches = matchingTemplates(items, group, query);
  const selected = matches.find(t => t.id === id);
  async function load() {
    setFailed(false);
    try {
      const library = await import("../campaignTemplates");
      setItems(library.campaignTemplates.filter(t => !t.productionBlueprint));
    } catch { setFailed(true); }
  }
  return <details style={{ gridColumn: "1 / -1" }} onToggle={e => {
    if (e.currentTarget.open && !items.length) void load();
  }}>
    <summary style={{ cursor: "pointer" }}>{l[0]}</summary>
    <small>{l[9]}</small>
    {failed && <button type="button" onClick={load}>{l[10]}</button>}
    {!!items.length && <>
      <label className="field">{l[1]}<input type="search" value={query} onKeyDown={e => {
        if (e.key === "Enter") e.preventDefault();
      }} onChange={e => { search(e.target.value); choose(""); }} /></label>
      <label className="field">{l[2]}<select value={group} onChange={e => { selectGroup(e.target.value); choose(""); }}>
        <option value="All">{l[3]}</option>
        {[...new Set(items.map(t => t.categoryGroup))].map(g => <option key={g}>{g}</option>)}
      </select></label>
      <label className="field">{l[4]}<select value={id} onChange={e => choose(e.target.value)}>
        <option value="">{matches.length ? l[4] : l[8]}</option>
        {matches.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select></label>
      {selected && <section lang="en"><strong>{selected.campaignTitle}</strong><p>{selected.summary}</p>
        <p><span lang={language}>{l[7]}</span> · {selected.suggestedAuthorities.join(", ")}</p>
        <button className="secondary-button" type="button" lang={language} onClick={e => {
          const copy = templateBrief(selected);
          apply({ campaignName: copy.title, campaignGoal: copy.description, templateHint: selected.name, officeId: "" });
          const panel = e.currentTarget.closest("details");
          if (panel) panel.open = false;
          document.getElementById("onboarding-campaign-name")?.focus();
        }}>{hasText ? l[6] : l[5]}</button>
      </section>}
    </>}
  </details>;
}
