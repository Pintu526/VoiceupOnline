import "./movement.css";
import { here } from "../i18n/phrases";
import type { Campaign } from "../types";

type Settings = Pick<Campaign, "publicDirectoryVisible" | "featured" | "displayOrder">;
/** How one campaign stands on the homepage of the organisation's own web address. It is shown only when the organiser says so. */
export function PortalSettings({ campaign, onChange }: { campaign: Campaign; onChange: (settings: Settings) => void }) {
  const shown = campaign.publicDirectoryVisible === true;
  const place = (value: string) => { const n = Number(value); onChange({ displayOrder: value !== "" && Number.isInteger(n) && n >= 1 && n <= 999 ? n : undefined }); };
  return <fieldset className="mv-settings"><legend>{here("On your homepage")}</legend>
    <p>{here("The homepage of your own web address lists the published campaigns that you release here. A draft is never shown.")} {here("These settings take effect as soon as you save. They do not change the campaign, its link or its signatures.")}</p>
    <label className="mv-check"><input type="checkbox" checked={shown} onChange={(e) => onChange({ publicDirectoryVisible: e.target.checked })} /><span>{here("Show this campaign on the homepage")}</span><small>{here("The link and QR code keep working when it is not shown.")}</small></label>
    <label className="mv-check"><input type="checkbox" disabled={!shown} checked={campaign.featured === true} onChange={(e) => onChange({ featured: e.target.checked })} /><span>{here("Feature it at the top")}</span></label>
    <label><span>{here("Position in the list")}</span><input type="number" inputMode="numeric" min={1} max={999} step={1} disabled={!shown} value={campaign.displayOrder ?? ""} onChange={(e) => place(e.target.value)} /><small>{here("1 comes first. Leave it empty to sort by date.")}</small></label>
  </fieldset>;
}
