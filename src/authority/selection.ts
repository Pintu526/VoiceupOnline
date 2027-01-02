// Which office has which part in a campaign, in which order. The campaign keeps three lists that the petition, the letters and the public
// page already read: the main office, further recipients and copies. What those lists cannot say (who would carry it out, who is only
// informed, who is next when nobody answers) is kept with the office, out of the public page.
import type { AuthorityRule, CampaignSubject } from "../contracts/authority.ts";
import type { AuthorityCampaignPart } from "../businessOs/authorityIntelligence.ts";

export const selectionRoles = ["primary", "supporting", "implementing", "information", "copy", "escalation"] as const;
export type SelectionRole = typeof selectionRoles[number];
export type NamedPart = Exclude<AuthorityCampaignPart, "escalation">;
export interface AuthoritySelection { main: string; also: string[]; cc: string[]; later: string[]; parts: Record<string, NamedPart> }
export interface SelectionLists { id: string; selectedAuthorityId: string; secondaryAuthorityIds?: string[]; ccAuthorityIds?: string[] }
type List = "also" | "cc" | "later";
const listOf: Record<Exclude<SelectionRole, "primary">, List> = { supporting: "also", implementing: "also", information: "cc", copy: "cc", escalation: "later" };
const lists: List[] = ["also", "cc", "later"];

export function readSelection(campaign: SelectionLists, authorities: readonly AuthorityRule[]): AuthoritySelection {
  const main = campaign.selectedAuthorityId ?? "", seen = new Set([main]), once = (ids: string[] = []) => ids.filter(id => id && !seen.has(id) && seen.add(id));
  const also = once(campaign.secondaryAuthorityIds), cc = once(campaign.ccAuthorityIds), part = (rule: AuthorityRule) => rule.intelligence?.parts?.[campaign.id];
  const later = once(authorities.filter(rule => part(rule)?.part === "escalation").sort((a, b) => (part(a)?.rank ?? 0) - (part(b)?.rank ?? 0)).map(rule => rule.id));
  const parts: AuthoritySelection["parts"] = {};
  for (const rule of authorities) { const found = part(rule)?.part; if ((found === "implementing" && also.includes(rule.id)) || (found === "information" && cc.includes(rule.id))) parts[rule.id] = found as NamedPart; }
  return { main, also, cc, later, parts };
}
export function roleOf(selection: AuthoritySelection, id: string): SelectionRole | undefined {
  if (!id) return undefined;
  if (selection.main === id) return "primary";
  if (selection.also.includes(id)) return selection.parts[id] === "implementing" ? "implementing" : "supporting";
  if (selection.cc.includes(id)) return selection.parts[id] === "information" ? "information" : "copy";
  return selection.later.includes(id) ? "escalation" : undefined;
}
export const selectedIds = (selection: AuthoritySelection) => [selection.main, ...selection.also, ...selection.cc, ...selection.later].filter(Boolean);

/** One office has one part. No part takes it out. A new main office moves the earlier one to the further recipients, so that nobody is lost. */
export function giveRole(selection: AuthoritySelection, id: string, role?: SelectionRole): AuthoritySelection {
  const before = roleOf(selection, id);
  if (!id || before === role) return selection;
  const parts = { ...selection.parts }; delete parts[id];
  const next: AuthoritySelection = { main: selection.main === id ? "" : selection.main, also: [...selection.also], cc: [...selection.cc], later: [...selection.later], parts };
  const to = role && role !== "primary" ? listOf[role] : undefined;
  for (const list of lists) if (list !== to) next[list] = next[list].filter(item => item !== id);
  if (role === "primary") { if (next.main) next.also = [next.main, ...next.also]; next.main = id; }
  else if (to) { if (!next[to].includes(id)) next[to].push(id); if (role === "implementing" || role === "information") parts[id] = role; }
  return next;
}
/** One step up or down among the offices of the same list. */
export function moveOffice(selection: AuthoritySelection, id: string, by: -1 | 1): AuthoritySelection {
  const list = lists.find(name => selection[name].includes(id));
  if (!list) return selection;
  const ids = [...selection[list]], at = ids.indexOf(id), to = at + by;
  if (to < 0 || to >= ids.length) return selection;
  [ids[at], ids[to]] = [ids[to], ids[at]];
  return { ...selection, [list]: ids };
}
/** Another office takes the part and the position of this one. If it already had a part, it gives that up. */
export function replaceOffice(selection: AuthoritySelection, old: string, next: string): AuthoritySelection {
  const role = roleOf(selection, old);
  if (!role || !next || old === next) return selection;
  const clear = giveRole(selection, next), swap = (ids: string[]) => ids.map(id => id === old ? next : id), { [old]: part, ...parts } = clear.parts;
  return { main: clear.main === old ? next : clear.main, also: swap(clear.also), cc: swap(clear.cc), later: swap(clear.later), parts: part ? { ...parts, [next]: part } : parts };
}
export const campaignLists = (selection: AuthoritySelection) => ({ selectedAuthorityId: selection.main, secondaryAuthorityIds: selection.also, ccAuthorityIds: selection.cc });
/** The offices with what the campaign's lists cannot say. An office whose part did not change stays the same object. */
export function withParts(authorities: AuthorityRule[], campaignId: string, selection: AuthoritySelection): AuthorityRule[] {
  let changed = false;
  const next = authorities.map(rule => {
    const old = rule.intelligence?.parts?.[campaignId], rank = selection.later.indexOf(rule.id);
    const part = rank >= 0 ? { part: "escalation" as const, rank } : selection.parts[rule.id] ? { part: selection.parts[rule.id] } : undefined;
    if (JSON.stringify(old) === JSON.stringify(part)) return rule;
    changed = true;
    const { [campaignId]: _old, ...others } = rule.intelligence?.parts ?? {}, parts = part ? { ...others, [campaignId]: part } : others;
    const { parts: _parts, ...rest } = rule.intelligence ?? { details: {}, officeholderHistory: [] };
    return { ...rule, intelligence: { ...rest, ...(Object.keys(parts).length ? { parts } : {}) } };
  });
  return changed ? next : authorities;
}
export const sameLists = (a: SelectionLists, b: SelectionLists) =>
  JSON.stringify([a.selectedAuthorityId ?? "", a.secondaryAuthorityIds ?? [], a.ccAuthorityIds ?? []]) === JSON.stringify([b.selectedAuthorityId ?? "", b.secondaryAuthorityIds ?? [], b.ccAuthorityIds ?? []]);

const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/&/g, " and ").replace(/\b(?:the|of|office|shri|smt)\b/g, " ").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** An office that is already there under the same name, or under its post and its department or district. */
export function sameOffice<T extends { id: string; name: string; position: string; department: string; district: string }>(known: readonly T[], office: { id?: string; name: string; position?: string; department?: string }): T | undefined {
  const name = plain(office.name), full = plain([office.position, office.department].filter(Boolean).join(" ")), named = plain([office.name, office.department].filter(Boolean).join(" "));
  if (!name) return undefined;
  return known.find(item => item.id !== office.id && (() => {
    const names = [item.name, [item.position, item.department].filter(Boolean).join(" "), item.district ? [item.position, item.district].join(" ") : ""].map(plain).filter(Boolean);
    return names.includes(name) || names.includes(named) || Boolean(office.position && office.department && names.includes(full) && plain(item.name) === name);
  })());
}

export type SelectionConcern = "noMain" | "missing" | "elsewhere" | "notCompared" | "noContact" | "stale" | "typed";
/** What an organiser should look at before the campaign is published. None of it stops anything. */
export function selectionConcerns(selection: AuthoritySelection, authorities: readonly AuthorityRule[], campaign: Pick<CampaignSubject, "state" | "district">,
  read: (rule: AuthorityRule) => { contact: "none" | "toReview" | "inUse" | "approved" | "changed" | "reviewDue"; stale: boolean; sourced: boolean }): { concern: SelectionConcern; ids: string[] }[] {
  const found = new Map<SelectionConcern, string[]>(), add = (concern: SelectionConcern, id: string) => found.set(concern, [...(found.get(concern) ?? []), id]);
  if (!selection.main) add("noMain", "");
  for (const id of selectedIds(selection)) {
    const rule = authorities.find(item => item.id === id);
    if (!rule) { add("missing", id); continue; }
    if ((rule.state && campaign.state && rule.state !== campaign.state) || (rule.district && campaign.district && rule.district !== campaign.district)) add("elsewhere", id);
    const { contact, stale, sourced } = read(rule);
    if (!sourced) add("typed", id);
    else if (contact === "none") add("noContact", id);
    if (contact === "toReview" || contact === "changed" || contact === "inUse") add("notCompared", id);
    if (stale || contact === "reviewDue") add("stale", id);
  }
  return [...found].map(([concern, ids]) => ({ concern, ids: ids.filter(Boolean) }));
}
