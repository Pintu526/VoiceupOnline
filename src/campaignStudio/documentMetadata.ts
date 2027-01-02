import type { DocumentMetadata } from "./mediaDraft";
export const defaultDocumentMetadata=(order:number):DocumentMetadata=>({
 displayTitle:"",description:"",language:"en",category:"appeal",order
});
export function documentMetadataFor(id:string,metadata:Record<string,DocumentMetadata>,order:number){
 return metadata[id]??defaultDocumentMetadata(order);
}
