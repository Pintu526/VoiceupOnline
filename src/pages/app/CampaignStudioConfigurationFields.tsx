import type { Dispatch, SetStateAction } from "react";
import { studioAuthorityMatches, type CampaignStudioConfiguration, type CampaignStudioEditorState } from "../../campaignStudio/editor";
import { invokeWorkspaceLocationCatalog } from "../../backend";
import { WorkspaceCanonicalLocationPicker } from "../../businessOs/location/ui";
import { useTranslation } from "../../i18n";

export function CampaignStudioConfigurationFields({ value, update, workspaceId, context, disabled }: {
  value: CampaignStudioConfiguration; update: Dispatch<SetStateAction<CampaignStudioConfiguration | null>>;
  workspaceId: string; context?: CampaignStudioEditorState["context"]; disabled: boolean;
}) {
  const { t } = useTranslation(); const tr = (key: string) => t("cp2Functional." + key);
  const set = (key: keyof CampaignStudioConfiguration, next: unknown) => update(previous => previous && ({ ...previous, [key]: next }));
  const textFields = ["objectives", "location", "postalCode", "heroImage", "campaignVideoUrl", "heroImagePosition", "donationUpiId", "donationQrImage", "donationPaymentDetails"] as const;
  const choices = {
    geographyMode: ["india_detailed", "global"], campaignScope: ["local", "city", "state_province", "national", "global"],
    authorityTargetLevel: ["district", "state", "country"], authoritySelectionMode: ["admin_enforced", "public_choice"],
    signerLocationRestrictionLevel: ["none", "state", "district", "block", "panchayat"]
  } as const;
  return <fieldset className="wide" disabled={disabled}>
    <legend>{tr("configuration")}</legend>
    {context && <p>{tr("organization")}: {context.organizationName} · {tr("identity")}: {context.slug}</p>}
    <div className="form-grid">
      {textFields.map(field => <label key={field}>{tr(field)}
        <textarea rows={field === "objectives" || field === "donationPaymentDetails" ? 3 : 1}
          maxLength={field === "objectives" || field === "donationPaymentDetails" ? 12000 : 2048}
          value={value[field] ?? ""} onChange={event => set(field, event.target.value)} />
      </label>)}
      <label>{tr("heroImageZoom")}<input type="number" min={100} max={220} step={5} value={(value.heroImageZoom ?? 100) <= 5 ? Math.round((value.heroImageZoom ?? 1) * 100) : value.heroImageZoom ?? 100}
        onChange={event => { const percent = event.target.valueAsNumber; if (Number.isFinite(percent)) set("heroImageZoom", percent); }} /></label>
      {Object.entries(choices).map(([field, options]) => <label key={field}>{tr(field)}
        <select value={String(value[field as keyof CampaignStudioConfiguration] ?? "")} onChange={event => set(field as keyof CampaignStudioConfiguration, event.target.value || null)}>
          <option value="">{tr("existing")}</option>
          {options.map(option => <option key={option} value={option}>{tr(option)}</option>)}
        </select>
      </label>)}
      <label>{tr("selectedAuthorityId")}
        <select value={value.selectedAuthorityId ?? ""} onChange={event => set("selectedAuthorityId", event.target.value)}>
          <option value="">{tr("authorityNone")}</option>
          {value.selectedAuthorityId && !context?.authorities.some(authority => authority.id === value.selectedAuthorityId) &&
            <option value={value.selectedAuthorityId}>{tr("existing")} ({value.selectedAuthorityId})</option>}
          {context?.authorities.filter(authority => authority.id === value.selectedAuthorityId || studioAuthorityMatches(value, authority))
            .map(authority => <option key={authority.id} value={authority.id} disabled={!studioAuthorityMatches(value, authority)}>{authority.name}</option>)}
        </select>
      </label>
      <div className="wide">
        <WorkspaceCanonicalLocationPicker workspaceId={workspaceId} transport={invokeWorkspaceLocationCatalog}
          label={tr("canonicalLocation")} id="cp2-configuration-location" disabled={disabled}
          onChange={(labels, reference) => {
            // Reuse the canonical adapter's local-body/ward compatibility mapping.
            const fields: Partial<CampaignStudioConfiguration> = { ...labels, locationReference: reference };
            const nodes = [...reference.lineageSnapshot, reference];
            for (const level of ["country"] as const) {
              const node = nodes.find(item => item.level === level);
              // Missing dataset ancestry is not permission to fabricate it.
              // Keep a legacy country label; clear narrower omitted selections.
              if (node) fields[level] = node.labelSnapshot;
            }
            update(previous => previous && ({ ...previous, ...fields }));
          }} />
        <p>{value.locationReference?.labelSnapshot ?? tr("legacyLocation")}</p>
        <p>{[value.country, value.state, value.district, value.block, value.panchayat].filter(Boolean).join(" / ")}</p>
      </div>
      {(["donationEnabled", "donationAllowOneTime", "donationAllowRecurring"] as const).map(field => <label className="check-row" key={field}>
        <input type="checkbox" checked={value[field] ?? false} onChange={event => set(field, event.target.checked)} />{tr(field)}
      </label>)}
    </div>
    <p>{tr("fundingBoundary")}</p>
  </fieldset>;
}
