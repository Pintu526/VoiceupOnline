import { useEffect, useMemo, useRef, useState } from "react";
import { DocumentCamera } from "../documentCamera/DocumentCamera.tsx";
import { CampaignInlineAuthPanel } from "../components/CampaignInlineAuthPanel";
import { useTranslation } from "../i18n/useTranslation";
import { buildBlankSignatureForm, buildPdfFromImages, MAX_LOCAL_PAGE_BYTES, triggerDownload } from "./localPdf";
import { cancelPreparation, listPreparationsForScope, preparedFileToFile, savePreparation } from "./guestLocalStash";
import type { FieldCollectionRoute } from "../utils/routing";

type Lang = "en" | "hi" | "or";
const C: Record<Lang, Record<string, string>> = {
  en: { title: "Prepare signature sheets", intro: "Scan or select your signed sheets on this device. Nothing is uploaded until you sign in and submit.",
    scan: "Scan with camera", pick: "Select PDF / image files", pages: "Prepared pages", none: "No pages yet.", remove: "Remove",
    pdf: "Download as PDF", forms: "Download blank signature form", submit: "Sign in or register to submit", submitHelp: "Permanent upload needs an account (name, mobile and verified email).",
    tooBig: "File skipped (unsupported type or larger than 50 MB): ", pdfFail: "Could not build the PDF on this device.", back: "Back to campaign", formsHead: "Blank forms", cancel: "Discard prepared pages", notEnabled: "Submitting documents is not enabled for this campaign yet. You can still scan, download the PDF and use the blank form.", saveWarn: "Could not keep a recovery copy in this browser. Download the PDF now so nothing is lost.", keep: "Your pages are saved on this device only. If Google sign-in leaves this page, they will be restored when you return. Download the PDF above first if you want a copy." },
  hi: { title: "हस्ताक्षर शीट तैयार करें", intro: "अपनी हस्ताक्षरित शीट इसी डिवाइस पर स्कैन करें या चुनें। साइन इन कर जमा करने तक कुछ भी अपलोड नहीं होगा।",
    scan: "कैमरे से स्कैन करें", pick: "PDF / इमेज फ़ाइलें चुनें", pages: "तैयार पृष्ठ", none: "अभी कोई पृष्ठ नहीं।", remove: "हटाएँ",
    pdf: "PDF के रूप में डाउनलोड करें", forms: "खाली हस्ताक्षर फ़ॉर्म डाउनलोड करें", submit: "जमा करने के लिए साइन इन / पंजीकरण करें", submitHelp: "स्थायी अपलोड के लिए खाता (नाम, मोबाइल और सत्यापित ईमेल) आवश्यक है।",
    tooBig: "फ़ाइल छोड़ी गई (असमर्थित प्रकार या 50 MB से बड़ी): ", pdfFail: "इस डिवाइस पर PDF नहीं बन सका।", back: "अभियान पर लौटें", formsHead: "खाली फ़ॉर्म", cancel: "तैयार पृष्ठ हटाएँ", notEnabled: "इस अभियान के लिए दस्तावेज़ जमा करना अभी चालू नहीं है। आप स्कैन, PDF डाउनलोड और खाली फ़ॉर्म का उपयोग कर सकते हैं।", saveWarn: "इस ब्राउज़र में रिकवरी प्रति नहीं रखी जा सकी। कुछ न खोए, इसलिए अभी PDF डाउनलोड करें।", keep: "आपके पृष्ठ केवल इस डिवाइस पर सहेजे गए हैं। Google साइन-इन पेज बदले तो लौटने पर वे वापस मिलेंगे। प्रति चाहिए तो पहले ऊपर से PDF डाउनलोड करें।" },
  or: { title: "ସ୍ବାକ୍ଷର ସିଟ୍ ପ୍ରସ୍ତୁତ କରନ୍ତୁ", intro: "ଆପଣଙ୍କ ସ୍ବାକ୍ଷରିତ ସିଟ୍ ଏହି ଡିଭାଇସରେ ସ୍କାନ୍ କରନ୍ତୁ କିମ୍ବା ବାଛନ୍ତୁ। ସାଇନ୍ ଇନ୍ କରି ଦାଖଲ ନକରିବା ପର୍ଯ୍ୟନ୍ତ କିଛି ଅପଲୋଡ୍ ହେବ ନାହିଁ।",
    scan: "କ୍ୟାମେରାରେ ସ୍କାନ୍ କରନ୍ତୁ", pick: "PDF / ଇମେଜ୍ ଫାଇଲ୍ ବାଛନ୍ତୁ", pages: "ପ୍ରସ୍ତୁତ ପୃଷ୍ଠା", none: "ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି ପୃଷ୍ଠା ନାହିଁ।", remove: "ହଟାନ୍ତୁ",
    pdf: "PDF ଭାବରେ ଡାଉନଲୋଡ୍ କରନ୍ତୁ", forms: "ଖାଲି ସ୍ବାକ୍ଷର ଫର୍ମ ଡାଉନଲୋଡ୍ କରନ୍ତୁ", submit: "ଦାଖଲ ପାଇଁ ସାଇନ୍ ଇନ୍ / ପଞ୍ଜୀକରଣ କରନ୍ତୁ", submitHelp: "ସ୍ଥାୟୀ ଅପଲୋଡ୍ ପାଇଁ ଖାତା (ନାମ, ମୋବାଇଲ୍ ଓ ଯାଞ୍ଚିତ ଇମେଲ୍) ଆବଶ୍ୟକ।",
    tooBig: "ଫାଇଲ୍ ଛାଡ଼ାଗଲା (ଅସମର୍ଥିତ ପ୍ରକାର କିମ୍ବା 50 MB ରୁ ବଡ଼): ", pdfFail: "ଏହି ଡିଭାଇସରେ PDF ତିଆରି ହେଲା ନାହିଁ।", back: "ଅଭିଯାନକୁ ଫେରନ୍ତୁ", formsHead: "ଖାଲି ଫର୍ମ", cancel: "ପ୍ରସ୍ତୁତ ପୃଷ୍ଠା ହଟାନ୍ତୁ", notEnabled: "ଏହି ଅଭିଯାନ ପାଇଁ ଦଲିଲ ଦାଖଲ ଏପର୍ଯ୍ୟନ୍ତ ଚାଲୁ ନାହିଁ। ଆପଣ ସ୍କାନ୍, PDF ଡାଉନଲୋଡ୍ ଓ ଖାଲି ଫର୍ମ ବ୍ୟବହାର କରିପାରିବେ।", saveWarn: "ଏହି ବ୍ରାଉଜରରେ ରିକଭରି କପି ରଖାଗଲା ନାହିଁ। କିଛି ହଜିବା ନ ଦେବାକୁ ବର୍ତ୍ତମାନ PDF ଡାଉନଲୋଡ୍ କରନ୍ତୁ।", keep: "ଆପଣଙ୍କ ପୃଷ୍ଠାଗୁଡ଼ିକ କେବଳ ଏହି ଡିଭାଇସରେ ସଞ୍ଚିତ। Google ସାଇନ୍ ଇନ୍ ପୃଷ୍ଠା ବଦଳାଇଲେ ଫେରିବା ପରେ ସେଗୁଡ଼ିକ ମିଳିବ। ନକଲ ଚାହିଁଲେ ପ୍ରଥମେ ଉପରୁ PDF ଡାଉନଲୋଡ୍ କରନ୍ତୁ।" }
};

interface Page { id: string; file: File; url: string }

// Local-only preparation: camera, preview, PDF generation/download, file selection and blank forms.
// No server call is made here and no administrative permission is involved.
export function GuestLocalPreparation({ route, scopeResolved = true }: { route: FieldCollectionRoute; scopeResolved?: boolean }) {
  const { language } = useTranslation();
  const copy = C[(language === "hi" || language === "or") ? language : "en"];
  const [pages, setPages] = useState<Page[]>([]);
  const [cameraOpen, setCameraOpen] = useState(route.intent === "scan");
  const [message, setMessage] = useState("");
  const [showAuth, setShowAuth] = useState(false);
  const seq = useRef(0);
  const urls = useRef<string[]>([]);
  const formsRef = useRef<HTMLElement | null>(null);

  // Restore a preparation saved for THIS workspace + campaign before a full-page redirect (e.g. Google sign-in).
  const [recoveryId, setRecoveryId] = useState<string | undefined>();
  const scope = route.initialWorkspaceId && route.initialCampaignId ? { workspaceId: route.initialWorkspaceId, campaignId: route.initialCampaignId } : null;
  useEffect(() => {
    if (!scope) return;
    void listPreparationsForScope(scope).then((records) => {
      const rec = records[0]; if (!rec) return;
      setRecoveryId(rec.id); add(rec.files.map(preparedFileToFile));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.workspaceId, scope?.campaignId]);
  useEffect(() => () => { urls.current.forEach(u => URL.revokeObjectURL(u)); }, []);
  useEffect(() => { if (route.intent === "forms") formsRef.current?.scrollIntoView?.({ behavior: "smooth" }); }, [route.intent]);

  const add = (files: File[]) => {
    const rejected: string[] = [];
    const next: Page[] = [];
    for (const f of files) {
      const ok = (f.type.startsWith("image/") || f.type === "application/pdf" || /\.pdf$/i.test(f.name)) && f.size <= MAX_LOCAL_PAGE_BYTES;
      if (!ok) { rejected.push(f.name); continue; }
      const url = URL.createObjectURL(f); urls.current.push(url);
      next.push({ id: `p${++seq.current}`, file: f, url });
    }
    setPages(cur => [...cur, ...next]);
    setMessage(rejected.length ? copy.tooBig + rejected.join(", ") : "");
  };
  const imagePages = useMemo(() => pages.filter(p => p.file.type.startsWith("image/")), [pages]);

  async function downloadPdf() {
    try { triggerDownload(await buildPdfFromImages(imagePages.map(p => p.file))); setMessage(""); }
    catch { setMessage(copy.pdfFail); }
  }
  async function downloadBlank() {
    try { triggerDownload(await buildBlankSignatureForm(route.campaignSlug ? route.campaignSlug.replace(/-/g, " ") : "Signature sheet")); }
    catch { setMessage(copy.pdfFail); }
  }
  async function submit() {
    if (!scope) return;
    const saved = await savePreparation(scope, pages.map(p => p.file), recoveryId);
    if (saved.ok) { setRecoveryId(saved.id); setMessage(""); } else setMessage(copy.saveWarn);
    setShowAuth(true);
  }
  async function discard() {
    if (recoveryId) await cancelPreparation(recoveryId);
    setRecoveryId(undefined); setPages([]); setShowAuth(false);
  }

  const authContext = scope && route.campaignSlug
    ? { campaignId: scope.campaignId, campaignSlug: route.campaignSlug } : null;

  return <section className="fc-guest-prep" aria-labelledby="fc-guest-title" style={{ maxWidth: 720, margin: "0 auto", padding: "1rem", overflowWrap: "anywhere" }}>
    <h1 id="fc-guest-title">{copy.title}</h1>
    <p>{copy.intro}</p>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
      <button type="button" className="primary-button" onClick={() => setCameraOpen(true)}>{copy.scan}</button>
      <label className="secondary-button" style={{ cursor: "pointer" }}>{copy.pick}
        <input type="file" accept="image/*,application/pdf" multiple hidden onChange={e => { add(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      </label>
    </div>
    {cameraOpen && <DocumentCamera continuousMode autoCaptureDefault={false} onCapture={file => add([file])} onClose={() => setCameraOpen(false)} />}
    {message && <p role="status">{message}</p>}
    <h2>{copy.pages} ({pages.length})</h2>
    {pages.length === 0 ? <p>{copy.none}</p> : <ol style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(110px,1fr))", gap: "0.5rem", listStyle: "none", padding: 0 }}>
      {pages.map((p, i) => <li key={p.id}>
        {p.file.type.startsWith("image/") ? <img src={p.url} alt={`${i + 1}`} style={{ width: "100%", height: "auto" }} /> : <div aria-label={p.file.name}>PDF · {p.file.name}</div>}
        <button type="button" className="secondary-button" onClick={() => setPages(cur => cur.filter(x => x.id !== p.id))}>{copy.remove}</button>
      </li>)}
    </ol>}
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
      <button type="button" className="secondary-button" disabled={imagePages.length === 0} onClick={() => void downloadPdf()}>{copy.pdf}</button>
      {scope && scopeResolved
        ? <button type="button" className="primary-button" disabled={pages.length === 0} onClick={() => void submit()}>{copy.submit}</button>
        : <p role="note"><small>{copy.notEnabled}</small></p>}
      {pages.length > 0 && <button type="button" className="secondary-button" onClick={() => void discard()}>{copy.cancel}</button>}
    </div>
    <p><small>{copy.submitHelp}</small></p>
    {showAuth && <p role="note"><small>{copy.keep}</small></p>}
    {showAuth && authContext && <CampaignInlineAuthPanel active context={authContext} />}
    <section ref={formsRef} aria-labelledby="fc-guest-forms"><h2 id="fc-guest-forms">{copy.formsHead}</h2>
      <button type="button" className="secondary-button" onClick={() => void downloadBlank()}>{copy.forms}</button></section>
    <p><a href={route.campaignSlug ? `/c/${route.campaignSlug}` : "/"}>{copy.back}</a></p>
  </section>;
}
