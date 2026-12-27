import "./movement.css";
import { here } from "../i18n/phrases";
import type { Campaign } from "../types";
import { portalSettings } from "./directory.ts";

/** How one campaign stands on the homepage of the organisation's own web address. */
export function PortalSettings({ campaign, onChange }: { campaign: Campaign; onChange: (portal: Campaign["portal"]) => void }) {
  const now = campaign.portal ?? {}, set = (change: NonNullable<Campaign["portal"]>) => onChange(portalSettings({ ...now, ...change })), shown = now.visible !== false;
  return <fieldset className="mv-settings"><legend>{here("On your homepage")}</legend>
    <p>{here("The homepage of your own web address lists every published campaign. A draft is never shown.")} {here("These settings take effect as soon as you save. They do not change the campaign, its link or its signatures.")}</p>
    <label className="mv-check"><input type="checkbox" checked={shown} onChange={(e) => set({ visible: e.target.checked })} /><span>{here("Show this campaign on the homepage")}</span><small>{here("The link and QR code keep working when it is not shown.")}</small></label>
    <label className="mv-check"><input type="checkbox" disabled={!shown} checked={Boolean(now.featured)} onChange={(e) => set({ featured: e.target.checked })} /><span>{here("Feature it at the top")}</span></label>
    <label><span>{here("Position in the list")}</span><input type="number" inputMode="numeric" min={1} max={999} step={1} disabled={!shown} value={now.order ?? ""} onChange={(e) => set({ order: e.target.value === "" ? undefined : Number(e.target.value) })} /><small>{here("1 comes first. Leave it empty to sort by date.")}</small></label>
  </fieldset>;
}
