import { phrase } from "../../i18n/phrases";
import { useTranslation } from "../../i18n/useTranslation";
import type { AuthorityRule, Campaign } from "../../types";

/** The offices beside the main one. They are kept with the campaign and are named in the petition file and its covering letter. */
export function MoreAuthorities({ campaign, authorities, primary, locked, onChange }: {
  campaign: Campaign; authorities: AuthorityRule[]; primary: string; locked: boolean; onChange: (next: Pick<Campaign, "secondaryAuthorityIds" | "ccAuthorityIds">) => void;
}) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const secondary = campaign.secondaryAuthorityIds ?? [], cc = campaign.ccAuthorityIds ?? [];
  const usable = authorities.filter((item) => item.name.trim() && item.name !== "New Authority");
  const label = (item: AuthorityRule) => [item.name, item.constituencyCode ? "" : item.position !== item.name ? item.position : "", item.district].filter(Boolean).join(", ");
  const list = (title: string, help: string, ids: string[], save: (ids: string[]) => void) => <div className="v-more-auth">
    <h5>{say(title)}</h5><p>{say(help)}</p>
    {ids.length > 0 && <ul>{ids.map((id) => { const item = authorities.find((a) => a.id === id); return <li key={id}><span>{item ? label(item) : say("An office that is no longer in the list")}</span>
      <button type="button" className="v-quiet" disabled={locked} aria-label={`${say("Remove")}: ${item ? label(item) : id}`} onClick={() => save(ids.filter((other) => other !== id))}>{say("Remove")}</button></li>; })}</ul>}
    <label className="field"><span>{say("Add an office")}</span><select value="" disabled={locked} onChange={(event) => { if (event.target.value) save([...ids, event.target.value]); }}>
      <option value="">{say(usable.length ? "Choose from your list" : "Your list has no office yet")}</option>
      {usable.filter((item) => !secondary.includes(item.id) && !cc.includes(item.id) && item.id !== campaign.selectedAuthorityId).map((item) => <option key={item.id} value={item.id}>{label(item)}</option>)}</select></label>
  </div>;
  return <div className="wide multi-authority-panel">
    <h4>{say("Who receives the petition")}</h4>
    <p className="v-more-first"><strong>{say("Main office")}:</strong> {primary}</p>
    {list("Also addressed to", "These offices are named as further recipients in the petition file.", secondary, (secondaryAuthorityIds) => onChange({ secondaryAuthorityIds, ccAuthorityIds: cc }))}
    {list("Copy to (CC)", "These offices are named under “Copy to” in the covering letter. VoiceUp does not send it by itself.", cc, (ccAuthorityIds) => onChange({ secondaryAuthorityIds: secondary, ccAuthorityIds }))}
  </div>;
}
