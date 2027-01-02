import "./trialAuthorities.css";
import type { AuthorityRule, Campaign } from "../types";
import { readAuthorityDetail } from "../businessOs/authorityIntelligence";
import { contactState } from "../businessOs/officialOffices/officialOffices";
import { authorityWords, type AuthorityWord } from "./copy";
import { giveRole, moveOffice, roleOf, selectedIds, selectionConcerns, selectionRoles, type AuthoritySelection, type SelectionConcern, type SelectionRole } from "./selection";

const roleWords: Record<SelectionRole, AuthorityWord> = { primary: "rolePrimary", supporting: "roleSupporting", implementing: "roleImplementing", information: "roleInformation", copy: "roleCopy", escalation: "roleEscalation" };
const concernWords: Record<SelectionConcern, AuthorityWord> = { noMain: "concernNoMain", missing: "concernMissing", elsewhere: "concernElsewhere", notCompared: "concernNotCompared", noContact: "concernNoContact", stale: "concernStale", typed: "concernTyped" };
const old = 180 * 24 * 60 * 60 * 1000;
export const officeLabel = (rule: AuthorityRule) => rule.id.startsWith("custom-") || rule.id.startsWith("parliament-") || rule.constituencyCode ? rule.name : [rule.position || rule.name, rule.district || rule.department].filter(Boolean).join(", ");
export const roleName = (role: SelectionRole, language: string) => authorityWords(language)(roleWords[role]);
/** What is known about the source of an office, for the check before publication. */
export function officeFacts(rule: AuthorityRule, now: Date) {
  const evidence = (["email", "officeAddress", "phone", "designation"] as const).map(field => readAuthorityDetail(rule, field).evidence).find(Boolean);
  return { contact: contactState(rule, now), sourced: Boolean(evidence), stale: Boolean(evidence) && now.getTime() - Date.parse(evidence!.retrievedOn) > old };
}

/** Who is chosen, for what, and in which order. The same list is used for a trial, a new campaign and a campaign that is edited. */
export function SelectedOffices({ language, selection, authorities, locked, state, onChange, replacing, onReplace }: {
  language: string; selection: AuthoritySelection; authorities: readonly AuthorityRule[]; locked: boolean; state?: "saved" | "changed" | "browser";
  onChange: (next: AuthoritySelection) => void; replacing?: string; onReplace: (id?: string) => void;
}) {
  const w = authorityWords(language), ids = selectedIds(selection);
  if (!ids.length) return <div className="vu-selected" role="status"><h5>{w("selTitle")}</h5><p>{w("nothingYet")}</p></div>;
  const places = { main: [selection.main], also: selection.also, cc: selection.cc, later: selection.later };
  return <div className="vu-selected">
    <h5>{w("selTitle")} ({ids.length.toLocaleString(`${language}-IN`)})</h5>
    <p className="helper-text">{w("selHelp")}</p>
    {state && <p role="status" className="vu-selected-state" data-state={state}>{w(state === "saved" ? "stateSaved" : state === "changed" ? "stateChanged" : "stateBrowser")}</p>}
    <ol>{ids.map(id => {
      const rule = authorities.find(item => item.id === id), name = rule ? officeLabel(rule) : w("goneOffice"), role = roleOf(selection, id)!;
      const line = Object.values(places).find(list => list.includes(id))!, at = line.indexOf(id);
      return <li key={id} data-office-selected={id} data-replacing={replacing === id || undefined}>
        <strong lang={rule && !rule.id.startsWith("custom-") ? "en" : undefined}>{name}</strong>
        <label><span>{w("part")}</span><select value={role} disabled={locked} aria-label={`${w("part")}: ${name}`} onChange={event => onChange(giveRole(selection, id, event.target.value as SelectionRole))}>
          {selectionRoles.map(item => <option key={item} value={item}>{roleName(item, language)}</option>)}</select></label>
        <span className="vu-selected-ways">
          {line.length > 1 && <><button type="button" className="text-button" disabled={locked || at === 0} aria-label={`${w("moveUp")}: ${name}`} onClick={() => onChange(moveOffice(selection, id, -1))}>{w("moveUp")}</button>
            <button type="button" className="text-button" disabled={locked || at === line.length - 1} aria-label={`${w("moveDown")}: ${name}`} onClick={() => onChange(moveOffice(selection, id, 1))}>{w("moveDown")}</button></>}
          <button type="button" className="text-button" disabled={locked} aria-pressed={replacing === id} aria-label={`${w("replace")}: ${name}`} onClick={() => onReplace(replacing === id ? undefined : id)}>{w("replace")}</button>
          <button type="button" className="text-button" disabled={locked} aria-label={`${w("remove")}: ${name}`} onClick={() => { if (replacing === id) onReplace(undefined); onChange(giveRole(selection, id)); }}>{w("remove")}</button>
        </span>
      </li>; })}</ol>
    {selection.later.length > 0 && <small>{w("laterPrivate")}</small>}
    {replacing && <p role="status" className="vu-replacing">{w("replacing")} <strong>{(rule => rule ? officeLabel(rule) : w("goneOffice"))(authorities.find(item => item.id === replacing))}</strong> <button type="button" className="text-button" onClick={() => onReplace(undefined)}>{w("cancel")}</button></p>}
  </div>;
}

/** What deserves a look before publication. It informs; it never stops the organiser. */
export function SelectionReview({ language, selection, authorities, campaign, compact = false, onOpen }: {
  language: string; selection: AuthoritySelection; authorities: readonly AuthorityRule[]; campaign: Pick<Campaign, "state" | "district">; compact?: boolean; onOpen?: () => void;
}) {
  const w = authorityWords(language), now = new Date(), concerns = selectionConcerns(selection, authorities, campaign, rule => officeFacts(rule, now));
  const name = (id: string) => { const rule = authorities.find(item => item.id === id); return rule ? officeLabel(rule) : w("goneOffice"); };
  return <section className="vu-selection-review" aria-label={w("checkTitle")}>
    {!compact && <><h4>{w("selTitle")}</h4>
      {selectedIds(selection).length === 0 ? <p>{w("nothingYet")}</p> : <dl>{selectionRoles.map(role => { const ids = selectedIds(selection).filter(id => roleOf(selection, id) === role); return ids.length > 0 && <div key={role}><dt>{roleName(role, language)}</dt><dd>{ids.map(id => <span key={id}>{name(id)}</span>)}</dd></div>; })}</dl>}</>}
    {concerns.length > 0 && <><h5>{w("checkTitle")}</h5><ul>{concerns.map(({ concern, ids }) => <li key={concern} data-concern={concern}>{w(concernWords[concern])}{ids.length > 0 && ` ${ids.slice(0, 3).map(name).join("; ")}${ids.length > 3 ? ` (+${(ids.length - 3).toLocaleString(`${language}-IN`)})` : ""}`}</li>)}</ul></>}
    {onOpen && <button type="button" className="secondary-button" onClick={onOpen}>{w("chooseOffices")}</button>}
  </section>;
}
