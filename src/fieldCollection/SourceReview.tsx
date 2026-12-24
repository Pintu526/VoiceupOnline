import { useState } from "react";
import type { ServerReviewRowItem } from "./types";
import type { FcLanguage } from "./i18n";
import { supabaseRpc } from "./ParticipantNotificationTab";

const labels={
 en:["Compare with original","Source rows including exclusions","Blank or excluded rows","Explain exceptions or unnumbered rows","Add missing record","I checked each record against this page","Confirm reconciliation","Page checked. Approval still requires consent.","Check counts, explain exceptions and refresh all page rows.","Serials in storage order","Records retained"],
 hi:["मूल पृष्ठ से मिलाएँ","कुल पंक्तियाँ (छोड़ी गई सहित)","खाली या छोड़ी गई पंक्तियाँ","अपवाद या बिना क्रमांक वाली पंक्तियों का कारण","छूटा रिकॉर्ड जोड़ें","मैंने इस पृष्ठ से हर रिकॉर्ड मिलाया है","मिलान की पुष्टि करें","मिलान हुआ। स्वीकृति के लिए सहमति आवश्यक है।","गिनती जाँचें, कारण लिखें और सभी पंक्तियाँ फिर लोड करें।","संग्रह क्रम में क्रमांक","रखे गए रिकॉर्ड"],
 or:["ମୂଳ ପୃଷ୍ଠା ସହ ମିଳାନ୍ତୁ","ବାଦ ଦେଇଥିବା ଧାଡ଼ି ସହ ମୋଟ","ଖାଲି ବା ବାଦ ଧାଡ଼ି","ବ୍ୟତିକ୍ରମ ବା କ୍ରମାଙ୍କ ନଥିବାର କାରଣ","ଛାଡ଼ିଯାଇଥିବା ରେକର୍ଡ ଯୋଡ଼ନ୍ତୁ","ମୁଁ ପ୍ରତ୍ୟେକ ରେକର୍ଡ ଏହି ପୃଷ୍ଠା ସହ ମିଳାଇଛି","ମିଳାନ ନିଶ୍ଚିତ କରନ୍ତୁ","ମିଳାନ ହେଲା। ଅନୁମୋଦନ ପାଇଁ ସମ୍ମତି ଆବଶ୍ୟକ।","ସଂଖ୍ୟା ଯାଞ୍ଚ କରି କାରଣ ଲେଖନ୍ତୁ ଓ ସବୁ ଧାଡ଼ି ପୁଣି ଲୋଡ୍ କରନ୍ତୁ।","ସଂରକ୍ଷିତ କ୍ରମରେ କ୍ରମାଙ୍କ","ରଖାଯାଇଥିବା ରେକର୍ଡ"]
};
export function SourceReview({rows,scope,language,add}:{
 rows:ServerReviewRowItem[]; scope:{workspaceId:string;campaignId:string};language:FcLanguage;add:()=>void
}) {
 const t=labels[language];
 const [message,setMessage]=useState("");
 const [busy,setBusy]=useState(false);
 const sorted=[...rows].sort((a,b)=>a.sheetRowIndex-b.sheetRowIndex);
 const first=sorted[0];
 const kept=rows.filter(r=>r.reviewStatus!=="rejected").length;
 const issue=sorted.some((r,i)=>r.reportedSerialNumber!==i+1||r.missingBeforeRow||r.reviewStatus==="rejected");
 return <details>
   <summary>{t[0]} · {t[10]} {kept}</summary>
   <p>{t[9]} {sorted.map((r,i)=> <span key={r.rowId}>{r.reportedSerialNumber!==i+1||r.missingBeforeRow?"⚠ ":""}{r.reportedSerialNumber??"?"} </span>)}</p>
   <button type="button" onClick={add}>{t[4]}</button>
   <form className="page-stack" onChange={()=>setMessage("")} onSubmit={async e=>{
     e.preventDefault();
     const f=new FormData(e.currentTarget);
     const count=Number(f.get("count")),excluded=Number(f.get("excluded")),reason=String(f.get("reason")).trim();
     if(count-excluded!==kept||((issue||excluded)&&!reason)){setMessage(t[8]);return}
     setBusy(true);
     try {
       const {data,error}=await supabaseRpc("voiceup_fc_source_check_v1",{
         p_workspace_id:scope.workspaceId,p_campaign_id:scope.campaignId,p_sheet_id:first.sheetId,p_batch_id:first.batchId,
         p_checked:Object.fromEntries(rows.map(r=>[r.rowId,r.rowVersion])),p_count:count,p_excluded:excluded,p_reason:reason,p_confirm:f.has("checked")
       });
       setMessage(error||(data as {checked?:number}|null)?.checked!==kept?t[8]:t[7]);
     } catch {setMessage(t[8])} finally {setBusy(false)}
   }}>
    <label>{t[1]} <input name="count" type="number" min="1" required /></label>
    <label>{t[2]} <input name="excluded" type="number" min="0" defaultValue="0" required /></label>
    <label>{t[3]} <textarea name="reason" required={issue} /></label>
    <label><input type="checkbox" name="checked" required /> {t[5]}</label>
    <button disabled={busy}>{t[6]}</button>
    <span role="status">{message}</span>
   </form>
 </details>
}