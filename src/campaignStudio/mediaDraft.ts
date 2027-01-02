import type { FormatDesigns } from "./designHistory";

export interface DocumentMetadata {
 displayTitle:string; description:string; language:"en"|"hi"|"or";
 category:"appeal"|"bill"|"annexure"|"memorandum";
 order:number;
}
export interface MediaDraft {
 sourceId:string; formats:FormatDesigns; documents:Record<string,DocumentMetadata>;
}
const key=(scope:string)=>`voiceup-c09-media-draft:${scope}`;
export function draftScope(workspaceId?:string,campaignId?:string){
 return workspaceId&&campaignId?`${workspaceId}:${campaignId}`:"trial";
}
export function loadMediaDraft(scope:string):MediaDraft|null{
 try{
  const value=localStorage.getItem(key(scope));if(!value)return null;
  const parsed=JSON.parse(value) as MediaDraft;
  if(!parsed||typeof parsed.sourceId!!="string"||!parsed.formats||!parsed.documents)return null;
  return parsed;
 }catch{return null;}
}
export function saveMediaDraft(scope:string,draft:MediaDraft){
 localStorage.setItem(key(scope),JSON.stringify(draft));
}
export function removeMediaDraft(scope:string){localStorage.removeItem(key(scope));}
