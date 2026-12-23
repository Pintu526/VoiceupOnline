import { SmartLocation } from "../../businessOs/location/smart/SmartLocation";
import { label } from "../../businessOs/location/smart/model";
import { useState } from "react";
import { Canvas } from "../ui/Canvas";
import { translate, type Locale } from "../ui/copy";
import { makeExperience, type BusinessDraft } from "./drafts";
import { availableModels } from "./drafts";
import { modelLabel } from "./modelCopy";
import type { OwnerTranslate } from "./copy";

export function OwnerPreview({ draft, locale, t, example = false }: {
  draft: BusinessDraft; locale: Locale; t: OwnerTranslate; example?: boolean;
}) {
  const [selection,setSelection]=useState<{key:string;label:string}>();
  const key=draft.id+draft.locationPurpose;
  const experience = makeExperience(draft, locale);
  return <div className="eo-preview">
    {!example && <ul className="eo-summary" aria-label={t("features")}>
      <li>{modelLabel(draft.model, t)}</li>
      {draft.catalogue && <li>{t(availableModels.find(({ key }) => key === draft.model)?.offerings.length ? "showcase" : "directoryShowcase")}</li>}
      {draft.bookings && <li>{t("bookings")}</li>}
    </ul>}
    {draft.locationPurpose&&<><SmartLocation key={key} lang={locale} manual
      config={{purpose:draft.locationPurpose,gps:draft.locationPurpose!=="jurisdiction",map:true}}
      onConfirm={c=>setSelection({key,label:label(c.place)})}/><output>{selection?.key===key?selection.label:""}</output></>}
    <Canvas fixture={experience} locale={locale} mode="light" viewport="desktop" selected={-1} t={translate(locale)} />
  </div>;
}
