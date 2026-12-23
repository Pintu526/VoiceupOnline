import type { ScanReviewItem } from "../../../types";
import type { Capture } from "../smart/model.ts";
import { createObservedLocationReference } from "./LocationReferenceGovernance.ts";

export function assignDocumentedResidence(item:ScanReviewItem, capture:Capture):ScanReviewItem {
  if(item.status!=="Needs review" || !capture.confirmed || capture.purpose!=="residential" ||
     !capture.place.district || item.locationReference?.verificationState==="canonical_verified" ||
     item.parsedSigner.locationReference?.verificationState==="canonical_verified")return item;
  const {place,method,accuracyMeters,capturedAt,purpose,confirmed}=capture;
  const fields={country:"India",state:place.state,district:capture.place.district,block:place.block??"",
    panchayat:place.panchayat??"",postalCode:place.postalCode??""};
  const locationReference=createObservedLocationReference({...fields,village:place.village},"scan_manual_review",[
    {kind:method==="gps"?"gps":"other",valueSnapshot:JSON.stringify({purpose,method,capturedAt,accuracyMeters,confirmed,ids:place.ids})}
  ],{sourceRecordId:item.id});
  return {...item,locationReference,parsedSigner:{...item.parsedSigner,...fields,
    address:place.village??item.parsedSigner.address,locationReference}};
}
