import { useState } from "react";
import { SmartLocation } from "../../businessOs/location/smart/SmartLocation";
import { label, purposes, type Purpose } from "../../businessOs/location/smart/model";

export function EngineLocation({purpose, locale}:{purpose:unknown;locale:string}) {
  const [selected,setSelected]=useState("");
  if (!purposes.includes(purpose as Purpose)) return null;
  return <section data-location-purpose={String(purpose)}>
    <SmartLocation lang={locale==="hi"||locale==="or"?locale:"en"} manual
      config={{purpose:purpose as Purpose,gps:purpose!=="jurisdiction",map:true}}
      onConfirm={capture=>setSelected(label(capture.place))}/>
    <output>{selected}</output>
  </section>;
}
