import "./trialAuthorities.css";
import { useMemo, useState } from "react";
import { AuthorityManager } from "../components/AuthorityManager";
import { emptyTrialChoice, resolveTrialAuthorities, trialChoiceLimit, trialDistricts, type TrialAuthorityChoice } from "../campaignStudio/trialAuthorities";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../businessOs/geography/IndiaAdministrativeHierarchy";
import { stateName } from "../i18n/officialNames";
import type { AuthorityRule, Campaign } from "../types";
import { authorityWords } from "./copy";
import { institutionLevelOf } from "./levels";
import { letterFromCampaign, printLetter, type LetterLocale, type TrialLetter } from "./letter";

export interface TrialAuthorityValues { trialState?: string; trialDistrict?: string; authorityChoice?: TrialAuthorityChoice; letter?: TrialLetter }
interface Props {
  language: string; title: string; goal: string; organisation: string; state: string; district: string;
  choice?: TrialAuthorityChoice; letter?: TrialLetter; onChange: (values: TrialAuthorityValues) => void;
}
const officeLine = (rule: AuthorityRule) => rule.id.startsWith("custom-") || rule.constituencyCode ? rule.name : [rule.position, rule.district || rule.department].filter(Boolean).join(", ");

/** The same authority screen that a Campaign Admin uses, before a workspace exists. The browser keeps ids; the server reads the rest. */
export function TrialAuthorities({ language, title, goal, organisation, state, district, choice = emptyTrialChoice, letter, onChange }: Props) {
  const w = authorityWords(language), [open, setOpen] = useState(false), [full, setFull] = useState(false);
  const resolved = useMemo(() => resolveTrialAuthorities("India", state, district, choice, new Date()), [state, district, choice]);
  const rules = resolved?.authorities ?? [], byId = (id: string) => rules.find(rule => rule.id === id);
  const districts = trialDistricts(state), place = (values: TrialAuthorityValues) => { setFull(false); onChange({ ...values, authorityChoice: undefined }); };
  // Only what the authority screen reads. This is a form, not a campaign: nothing of it is stored as one.
  const campaign = { title, description: goal, appealContent: "", state, district, block: "", country: "India", category: "Civic",
    selectedAuthorityId: choice.main, secondaryAuthorityIds: choice.also, ccAuthorityIds: choice.cc } as unknown as Campaign;
  const store = (next: TrialAuthorityChoice) => {
    if ([next.main, ...next.also, ...next.cc].filter(Boolean).length > trialChoiceLimit) { setFull(true); return; }
    setFull(false); onChange({ authorityChoice: next });
  };
  function authoritiesChanged(update: (current: AuthorityRule[]) => AuthorityRule[]) {
    const custom = update(rules).filter(rule => rule.id.startsWith("custom-"))
      .map(rule => ({ id: rule.id, name: rule.name, department: rule.department, position: rule.position, kind: institutionLevelOf(rule) }));
    if (JSON.stringify(custom) !== JSON.stringify(choice.custom)) store({ ...choice, custom });
  }
  const without = (id: string) => store({ main: choice.main === id ? "" : choice.main, also: choice.also.filter(item => item !== id), cc: choice.cc.filter(item => item !== id), custom: choice.custom.filter(item => item.id !== id) });
  const list = (label: string, ids: string[]) => ids.length > 0 && <div><dt>{label}</dt><dd><ul>{ids.map(id => { const rule = byId(id); return rule && <li key={id}><span lang={id.startsWith("custom-") ? undefined : "en"}>{officeLine(rule)}</span>
    <button type="button" className="text-button" aria-label={`${w("remove")}: ${officeLine(rule)}`} onClick={() => without(id)}>{w("remove")}</button></li>; })}</ul></dd></div>;
  const chosen = [choice.main, ...choice.also, ...choice.cc].filter(Boolean).length;
  const locale: LetterLocale = letter?.locale ?? (language === "hi" || language === "or" ? language : "en");
  const write = (next: LetterLocale, old?: TrialLetter) => onChange({ letter: { id: old?.id ?? crypto.randomUUID(), request: crypto.randomUUID(), locale: next, ...letterFromCampaign({ title, goal, organisation }, next) } });
  const edit = (values: Partial<TrialLetter>) => letter && onChange({ letter: { ...letter, ...values, request: crypto.randomUUID() } });

  return <section className="vu-trial-auth" aria-labelledby="trial-authorities-title">
    <h3 id="trial-authorities-title">{w("trialTitle")}</h3>
    <p>{w("trialHelp")}</p>
    <div className="vu-trial-where" role="group" aria-label={w("where")}>
      <label className="field"><span className="label">{w("state")}</span><select value={state} onChange={event => place({ trialState: event.target.value, trialDistrict: "" })}>
        <option value="">{w("whole")}</option>{INDIA_STATE_AND_UNION_TERRITORY_NAMES.map(name => <option key={name} value={name}>{stateName(language, name)}</option>)}</select></label>
      {districts.length > 0 && <label className="field"><span className="label">{w("district")}</span><select value={district} onChange={event => place({ trialDistrict: event.target.value })}>
        <option value="">{w("wholeState")}</option>{districts.map(name => <option key={name} value={name} lang="en">{name}</option>)}</select></label>}
    </div>
    <div className="vu-trial-chosen" role="status">
      {chosen === 0 ? <p>{w("nothingYet")}</p> : <><h4>{w("yourChoice")} ({chosen.toLocaleString(`${language}-IN`)})</h4><dl>{list(w("main"), choice.main ? [choice.main] : [])}{list(w("also"), choice.also)}{list(w("copies"), choice.cc)}</dl>
        {!choice.main && <p className="vu-trial-note">{w("noMain")}</p>}</>}
    </div>
    {full && <p role="alert">{w("choiceFull")}</p>}
    <button type="button" className="secondary-button" aria-expanded={open} onClick={() => setOpen(!open)}>{w(open ? "closeChoice" : "openChoice")}</button>
    {open && <AuthorityManager trial campaign={campaign} authorities={rules} locked={false} canSave={async () => true} onAuthorities={authoritiesChanged}
      onCampaign={values => store({ main: values.selectedAuthorityId ?? choice.main, also: values.secondaryAuthorityIds ?? choice.also, cc: values.ccAuthorityIds ?? choice.cc, custom: choice.custom })}
      onPlace={next => place({ trialState: next.state, trialDistrict: trialDistricts(next.state).includes(next.district ?? "") ? next.district : "" })} />}
    {choice.main && <div className="vu-trial-letter">
      <h4>{w("letter")}</h4>
      {!letter ? <><p>{w("letterHelp")}</p><button type="button" className="secondary-button" disabled={!title.trim() || !goal.trim()} onClick={() => write(locale)}>{w("letterStart")}</button></> : <>
        <label className="field"><span className="label">{w("letterLanguage")}</span><select value={letter.locale} onChange={event => write(event.target.value as LetterLocale, letter)}>
          <option value="en">English</option><option value="hi" lang="hi">हिन्दी</option><option value="or" lang="or">ଓଡ଼ିଆ</option></select></label>
        <p className="vu-trial-note">{w("letterOwnWords")}</p>
        <label className="field"><span className="label">{w("subject")}</span><input value={letter.subject} maxLength={500} lang={letter.locale} onChange={event => edit({ subject: event.target.value })} /></label>
        <label className="field"><span className="label">{w("text")}</span><textarea rows={12} value={letter.body} maxLength={12000} lang={letter.locale} onChange={event => edit({ body: event.target.value })} /></label>
        <div className="vu-trial-ways"><button type="button" className="secondary-button" onClick={() => printTrialLetter(letter, organisation, rules, choice)}>{w("print")}</button>
          <button type="button" className="text-button" onClick={() => write(letter.locale, letter)}>{w("letterFresh")}</button><button type="button" className="text-button" onClick={() => onChange({ letter: undefined })}>{w("letterRemove")}</button></div>
      </>}
      <p className="vu-trial-note">{w("trialCan")} {w("trialCannot")}</p>
    </div>}
  </section>;
}

export function printTrialLetter(letter: TrialLetter, organisation: string, rules: readonly AuthorityRule[], choice: Pick<TrialAuthorityChoice, "main" | "also" | "cc">) {
  const lines = (id: string) => { const rule = rules.find(item => item.id === id); return rule ? [officeLine(rule)] : []; };
  printLetter({ locale: letter.locale, date: new Date().toLocaleDateString(`${letter.locale}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" }), subject: letter.subject, body: letter.body, organisation,
    to: lines(choice.main), also: choice.also.flatMap(lines), copies: choice.cc.flatMap(lines) });
}
/** For the review: who is chosen, in the order main, further recipients, copies. */
export function trialChoiceSummary(state: string, district: string, choice: TrialAuthorityChoice) {
  const rules = resolveTrialAuthorities("India", state, district, choice, new Date())?.authorities ?? [];
  const names = (ids: string[]) => ids.flatMap(id => { const rule = rules.find(item => item.id === id); return rule ? [officeLine(rule)] : []; });
  return { main: names(choice.main ? [choice.main] : []), also: names(choice.also), cc: names(choice.cc) };
}
