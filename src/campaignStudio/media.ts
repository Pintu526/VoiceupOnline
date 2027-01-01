// Shared by the browser, trial review and authenticated asset service.
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MAX_BYTES = 2 * 1024 * 1024;
export type CampaignFile = {
  id: string; name: string; mime: string; size: number; alt: string;
};
export type LocalFile = CampaignFile & { file?: File };
export type MediaScope = { campaignId: string; workspaceId: string } | { slug: string };
const docTypes = new Map([["docx", DOCX], ["pdf", "application/pdf"], ["jpg", "image/jpeg"]]);

export function validFile(f: CampaignFile): boolean {
  return !!f && typeof f === "object" && typeof f.id === "string" && /^[a-f0-9]{64}$/.test(f.id)
    && typeof f.name === "string" && f.name.length <= 140 && !/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(f.name)
    && docTypes.get(f.name.split(".").pop()!.toLowerCase()) === f.mime && typeof f.mime === "string"
    && Number.isSafeInteger(f.size) && f.size > 0 && f.size <= MAX_BYTES
    && typeof f.alt === "string" && (f.mime === "image/jpeg" ? !!f.alt.trim() && f.alt.length <= 240 : f.alt === "");
}
export function validManifest(files: unknown): files is CampaignFile[] {
  return Array.isArray(files) && files.length <= 5 && files.every(f => validFile(f) &&
    Object.keys(f).every(k => ["id","name","mime","size","alt"].includes(k)))
    && new Set(files.map(f => f.id)).size === files.length
    && files.filter(f => f.mime === "image/jpeg").length <= 1
    && files.filter(f => f.mime !== "image/jpeg").length <= 4;
}

// customXml holds the document properties that Word itself writes. Its files pass the same inspection as all others.
async function checkDocx(bytes: Uint8Array) {
  // Check the ZIP directory and local headers before expanding any XML.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true), u32 = (i: number) => view.getUint32(i, true);
  const end = bytes.length - 22;
  if (end < 30 || u32(0) !== 0x04034b50 || u32(end) !== 0x06054b50 || u16(end+20) || u32(end+4)) return false;
  let pos = u32(end+16), total = 0;
  const count = u16(end+10), names = new Set<string>();
  if (count > 256 || count !== u16(end+8) || pos + u32(end+12) !== end) return false;
  const text = new TextDecoder("utf-8", {fatal:true});
  for (let n=0; n<count; n++) {
    if (u32(pos) !== 0x02014b50) return false;
    const offset = u32(pos+42), method = u16(pos+10), size = u32(pos+24), packed = u32(pos+20);
    const name = text.decode(bytes.slice(pos+46,pos+46+u16(pos+28)));
    total += size;
    if (total > 12000000 || size > 4000000 || names.has(name) || u16(pos+8)&1 || ![0,8].includes(method) ||
      !/^(?:\[Content_Types\]\.xml|(?:word|docProps|_rels)\/[a-zA-Z0-9_./-]*\.(?:xml|rels|png|jpeg|jpg)|customXml\/(?:item(?:Props)?\d{1,3}\.xml|_rels\/item\d{1,3}\.xml\.rels))$/.test(name)
      || name.includes("..") || u32(offset)!==0x04034b50 || u16(offset+8)!==method || u16(offset+6)!==u16(pos+8)
      || text.decode(bytes.slice(offset+30,offset+30+u16(offset+26)))!==name) return false;
    names.add(name);
    const start=offset+30+u16(offset+26)+u16(offset+28);
    if (start+packed > u32(end+16)) return false;
    if (/\.(xml|rels)$/.test(name)) {
      const source = new Blob([bytes.slice(start,start+packed)]).stream();
      const stream = method===8 ? (source as ReadableStream<BufferSource>).pipeThrough(new DecompressionStream("deflate-raw")) : source;
      const reader = stream.getReader(), data = new Uint8Array(size);
      let used=0;
      for (;;) {
        const part=await reader.read();
        if (part.done) break;
        if (used+part.value.length>size) { await reader.cancel(); return false; }
        data.set(part.value,used); used+=part.value.length;
      }
      const xml=text.decode(data);
      if (used!==size || /<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject|oleObject|attachedTemplate|altChunk|DDEAUTO|TargetMode\s*=\s*["']External/i.test(xml)) return false;
      if (name==="word/document.xml" && !/<w:document\b/.test(xml)) return false;
      if (name==="[Content_Types].xml" && !xml.includes("wordprocessingml.document.main+xml")) return false;
    }
    pos+=46+u16(pos+28)+u16(pos+30)+u16(pos+32);
  }
  return pos===end && ["[Content_Types].xml","word/document.xml","_rels/.rels"].every(name=>names.has(name));
}

function isCroppedJpeg(bytes:Uint8Array){
  if(bytes[0]!==255 || bytes[1]!==216 || bytes[bytes.length-2]!==255 || bytes[bytes.length-1]!==217)return false;
  let sized=false;
  for(let i=2;i+4<bytes.length;){
    if(bytes[i++]!==255)return false;
    const marker=bytes[i++];
    const length=bytes[i]*256+bytes[i+1];
    if(length<2 || i+length>bytes.length-2)return false;
    if(marker===0xc0 || marker===0xc2){
      if(sized || length<8 || bytes[i+3]*256+bytes[i+4]!==900 || bytes[i+5]*256+bytes[i+6]!==1600)return false;
      sized=true;
    } else if(marker===0xda)return sized && i+length<bytes.length-2;
    else if(![0xe0,0xe2,0xdb,0xc4,0xdd].includes(marker))return false;
    i+=length;
  }
  return false;
}

export async function describeFile(file: File, alt = ""): Promise<CampaignFile> {
  if (!file.size || file.size > MAX_BYTES) throw new Error("file_size");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)), b=>b.toString(16).padStart(2,"0")).join("");
  const mime=docTypes.get(file.name.split(".").pop()!.toLowerCase()) || "";
  const result = {id, name:file.name, size:file.size, mime, alt:alt.trim()};
  if (!validFile(result) || (file.type && file.type !== mime && file.type !== "application/octet-stream")) throw new Error("file_type");
  if (mime===DOCX) {
    if (!await checkDocx(bytes)) throw new Error("file_docx");
  } else if (mime==="application/pdf") {
    const pdf=new TextDecoder("latin1").decode(bytes);
    if (!/^%PDF-\d\.\d/.test(pdf) || !/%%EOF\s*$/.test(pdf) || /\/(JavaScript|JS|Launch|EmbeddedFile|OpenAction|AA|Encrypt|RichMedia)\b/i.test(pdf)) throw new Error("file_pdf");
  } else if (!isCroppedJpeg(bytes)) throw new Error("file_image");
  return result;
}
