import { describeFile, validManifest, type LocalFile, type CampaignFile, type MediaScope } from "./media";

export type UploadScope = {trial:true} | {workspaceId:string; campaignId:string};
export async function uploadMedia(scope: UploadScope, files: LocalFile[]): Promise<CampaignFile[]> {
  const { campaignAssetRequest } = await import("../backend");
  const clean = files.map(({file: _file, ...meta})=>meta);
  if (!validManifest(clean)) throw Error("invalid_media");
  for (const item of files) {
    if (!item.file) continue;
    const form = new FormData();
    form.append("scope",JSON.stringify(scope));
    form.append("asset",item.file);
    form.append("alt",item.alt);
    const result=await campaignAssetRequest<{file: CampaignFile}>(form);
    if (!result?.file || result.file.id!==item.id || result.file.name!==item.name ||
        result.file.size!==item.size || result.file.mime!==item.mime || result.file.alt!==item.alt) throw Error("upload_mismatch");
  }
  return clean;
}

export async function readMedia(scope: MediaScope | undefined, item: LocalFile): Promise<File> {
  if (item.file) return item.file;
  if (!scope) throw Error("missing_scope");
  const {campaignAssetRequest}=await import("../backend");
  const blob=await campaignAssetRequest<Blob>("slug" in scope ? {...scope,id:item.id} : {...scope,file:item});
  if (!(blob instanceof Blob) || blob.size!==item.size) throw Error("file_size");
  const file=new File([blob],item.name,{type:item.mime});
  if ((await describeFile(file,item.alt)).id!==item.id) throw Error("file_integrity");
  return file;
}

export async function previewBanner(scope: MediaScope | undefined, files: LocalFile[]) {
  const banner=files.find(f=>f.mime==="image/jpeg");
  if (!banner) return "";
  const file=await readMedia(scope,banner);
  // Only for the isolated static document. Never put the result in a draft or workspace.
  return new Promise<string>((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(String(r.result));
    r.onerror=()=>reject(r.error);
    r.readAsDataURL(file);
  });
}
