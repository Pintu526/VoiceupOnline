// Vite-only browser fixture. No identity, server reads, writes or approval callbacks.
import {createRoot} from "react-dom/client";
import {useState} from "react";
import {LanguageProvider} from "../../src/i18n/provider";
import {IndiaLocationFields} from "../../src/components/IndiaLocationFields";
import {emptyLocationDeletions, type LocationWithPin} from "../../src/geography";
import {PaperLocation} from "../../src/fieldCollection/PaperLocation";
import {SmartLocation} from "../../src/businessOs/location/smart/SmartLocation";
import {label} from "../../src/businessOs/location/smart/model";

function Fixture(){
  const [form,setForm]=useState<LocationWithPin>({country:"India",state:"Odisha",district:"",block:"",panchayat:"",postalCode:""});
  const [action,setAction]=useState("");
  return <LanguageProvider>
    <section id="residential">
      <IndiaLocationFields idPrefix="residence" smart={{lang:"en",purpose:"residential"}} values={form}
        allowedLocation={{state:"Odisha"}} lockedLevel="state" onChange={setForm}
        locationOverrides={{}} locationDeletions={emptyLocationDeletions} customLocations={[]} catalogStatus="idle"/>
      <output>{form.state}/{form.district}/{form.address}</output>
    </section>
    <section id="collection"><SmartLocation lang="en" config={{purpose:"collection",map:true,gps:true}}
      storageKey="test.scope.collection" onConfirm={v=>setAction(JSON.stringify(v))}/></section>
    <section id="paper"><PaperLocation lang="en" scope={["w","u","c"]} count={2}
      apply={(c,all)=>setAction((all?"batch":"individual")+" "+label(c.place))}/></section>
    <output id="action">{action}</output>
  </LanguageProvider>
}
export function mount(){
  const target=document.createElement("main");
  document.body.prepend(target);
  createRoot(target).render(<Fixture/>);
}
