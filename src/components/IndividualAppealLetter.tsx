import { here, tell } from "../i18n/phrases";
import { useRef, useState } from "react";
import { useTranslation } from "../i18n/useTranslation";
import {
  buildIndividualAppealLetter,
  buildProfessionalAppealText,
  type AppealRecipient
} from "../businessOs/individualAppeal.ts";
import type { AuthorityRule } from "../types.ts";
import { IndividualAppealConsent } from "./IndividualAppealConsent";
import { individualLetterConsentVersion, type IndividualAppealScope } from "../businessOs/individualAppealConsent.ts";

function indiaDay(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

const PROFESSIONAL_COPY = {
  en: {
    background: "Campaign background", subject: "Professional subject", specific: "Specific appeal",
    evidence: "Supporting evidence", documents: "Original legislative documents (names or URLs)",
    date: "Date", signature: "Name under the letter (optional)", print: "Print", long: "The letter is longer than 12,000 characters. Shorten it before you give consent."
  },
  hi: {
    background: "अभियान पृष्ठभूमि", subject: "औपचारिक विषय", specific: "विशिष्ट अपील",
    evidence: "समर्थक साक्ष्य", documents: "मूल विधान दस्तावेज़ (नाम या URL)",
    date: "तारीख", signature: "पत्र के नीचे नाम (वैकल्पिक)", print: "प्रिंट", long: "पत्र 12,000 अक्षरों से लंबा है। सहमति देने से पहले इसे छोटा करें।"
  },
  or: {
    background: "ଅଭିଯାନ ପୃଷ୍ଠଭୂମି", subject: "ବୃତ୍ତିଗତ ବିଷୟ", specific: "ନିର୍ଦ୍ଦିଷ୍ଟ ଆବେଦନ",
    evidence: "ସହାୟକ ପ୍ରମାଣ", documents: "ମୂଳ ବିଧାନ ଦଲିଲ (ନାମ କିମ୍ବା URL)",
    date: "ତାରିଖ", signature: "ପତ୍ର ତଳେ ନାମ (ଇଚ୍ଛାଧୀନ)", print: "ପ୍ରିଣ୍ଟ", long: "ପତ୍ରଟି 12,000 ଅକ୍ଷରରୁ ଲମ୍ବା। ସମ୍ମତି ଦେବା ପୂର୍ବରୁ ଏହାକୁ ଛୋଟ କରନ୍ତୁ।"
  }
} as const;

export function IndividualAppealLetter({ recipient, alsoTo, copyTo, campaignTitle, appeal, supporterName, ownership }: {
  recipient: AppealRecipient;
  alsoTo?: readonly AppealRecipient[];
  copyTo?: readonly AppealRecipient[];
  campaignTitle: string;
  appeal: string;
  supporterName: string;
  ownership?: IndividualAppealScope & { recipientId: string };
}) {
  const { t, language } = useTranslation();
  const tr = (key: string) => t("individualAppeal." + key);
  const [text, setText] = useState(appeal);
  const [professionalSubject, setProfessionalSubject] = useState(campaignTitle);
  const [specificAppeal, setSpecificAppeal] = useState("");
  const [supportingEvidence, setSupportingEvidence] = useState("");
  const [originalDocuments, setOriginalDocuments] = useState("");
  const initialDate = useRef(indiaDay()).current;
  const [dateIso, setDateIso] = useState(initialDate);
  // The supporter's own name enters the letter only after they tick the box below, here as everywhere else.
  const [signatureName, setSignatureName] = useState("");
  const [includeName, setIncludeName] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [archiveMessage, setArchiveMessage] = useState("");
  const [archivedDocs, setArchivedDocs] = useState<Array<{
    id: string;
    documentVersion: number;
    mimeType: string;
    locale: string;
    sha256Hash: string;
    storagePath: string;
    accessibilityNote: string;
    createdAt: string;
  }>>([]);
  const alsoToLabel = language === "hi" ? "अन्य प्राप्तकर्ता:" : language === "or" ? "ଅନ୍ୟ ପ୍ରାପକ:" : "Also addressed to:";
  const copyToLabel = language === "hi" ? "प्रतिलिपि (CC):" : language === "or" ? "ପ୍ରତିଲିପି (CC):" : "Copy to (CC):";
  const notSentNotice = language === "hi"
    ? "नोट: यह पत्र आपके डाउनलोड के लिए तैयार किया गया है — यह स्वतः भेजा नहीं गया है।"
    : language === "or"
      ? "ନୋଟ୍: ଏହି ପତ୍ର ଆପଣଙ୍କ ଡାଉନଲୋଡ୍ ପାଇଁ ପ୍ରସ୍ତୁତ — ଏହା ସ୍ୱୟଂଚାଳିତ ଭାବେ ପଠାଯାଇ ନାହିଁ।"
      : "Note: Prepared for your download only — VoiceUp has not sent this letter automatically.";
  const hasProfessionalFields = specificAppeal.trim()
    || supportingEvidence.trim()
    || originalDocuments.trim()
    || professionalSubject.trim() !== campaignTitle.trim()
    || dateIso !== initialDate
    || signatureName.trim();
  const professionalText = hasProfessionalFields ? buildProfessionalAppealText({
    subject: professionalSubject,
    background: text,
    specificAppeal,
    supportingEvidence,
    originalDocuments,
    dateIso,
    signatureName: signatureName.trim() || (includeName ? supporterName : ""),
    language
  }) : text;
  // The reviewed letter that somebody consents to is kept by the server, which takes up to 12,000 characters.
  const tooLong = professionalText.trim().length > 12000;
  const letter = buildIndividualAppealLetter({ recipient, alsoTo, copyTo, alsoToLabel, copyToLabel, notSentNotice, campaignTitle, appeal: professionalText, includedName: includeName ? supporterName : undefined });
  const copy = PROFESSIONAL_COPY[language === "hi" || language === "or" ? language : "en"];

  /** Prints the letter alone. The page around it holds other people's campaign and the supporter's account. */
  function printLetter() {
    const sheet = window.open("", "_blank", "width=800,height=900");
    if (!sheet) return;
    sheet.opener = null;
    sheet.document.title = campaignTitle;
    const page = sheet.document.createElement("pre");
    page.lang = language;
    page.style.cssText = "white-space:pre-wrap;font:12pt/1.5 serif;margin:2cm";
    page.textContent = letter;
    sheet.document.body.append(page);
    sheet.focus();
    sheet.print();
  }

  async function archiveCopy(kind: "pdf" | "txt") {
    if (!ownership || !text.trim() || archiveBusy) return;
    setArchiveBusy(true);
    setArchiveMessage("");
    try {
      const { manageIndividualAppeal } = await import("../businessOs/individualAppealConsent.ts");
      const history = await manageIndividualAppeal(ownership, { action: "list" });
      const active = history.find(item => !item.withdrawnAt);
      if (!active) {
        setArchiveMessage("Record your letter consent first before archiving to your private vault.");
        return;
      }
      const { archiveAppealDocument, listArchivedAppealDocuments } = await import("../businessOs/appealDocumentClient.ts");
      let blob: Blob;
      let mimeType: "application/pdf" | "text/plain;charset=utf-8";
      if (kind === "pdf") {
        const { renderIndividualAppealPdfBlob } = await import("../businessOs/individualAppealPdf.ts");
        blob = await renderIndividualAppealPdfBlob({
          recipient,
          alsoTo,
          copyTo,
          alsoToLabel,
          copyToLabel,
          campaignTitle,
          appeal: professionalText,
          includedName: includeName ? supporterName : undefined,
          language: language ?? "en",
          heading: tr("pdfHeading"),
          subjectPrefix: tr("pdfSubjectPrefix"),
          disclaimer: tr("pdfDisclaimer")
        });
        mimeType = "application/pdf";
      } else {
        blob = new Blob([letter], { type: "text/plain;charset=utf-8" });
        mimeType = "text/plain;charset=utf-8";
      }
      await archiveAppealDocument({
        appealId: active.id,
        blob,
        mimeType,
        locale: (language ?? "en") as "en" | "hi" | "or",
        isCanvasRasterized: kind === "pdf"
      });
      const updated = await listArchivedAppealDocuments(active.id);
      setArchivedDocs(updated);
      setArchiveMessage(`Archived ${kind.toUpperCase()} v${updated[0]?.documentVersion ?? 1} privately (SHA-256 verified).`);
    } catch (err) {
      setArchiveMessage(err instanceof Error ? `Private archive unavailable (${err.message}).` : "Private archive unavailable.");
    } finally {
      setArchiveBusy(false);
    }
  }

  async function openArchived(storagePath: string) {
    try {
      const { createSignedAppealDownloadUrl } = await import("../businessOs/appealDocumentClient.ts");
      const signed = await createSignedAppealDownloadUrl(storagePath, 120);
      window.open(signed, "_blank", "noopener,noreferrer");
    } catch {
      setArchiveMessage("Signed download URL unavailable. Sign in as the document owner and retry.");
    }
  }

  function download() {
    if (!text.trim()) return;
    const url = URL.createObjectURL(new Blob([letter], { type: "text/plain;charset=utf-8" }));
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = "voiceup-individual-appeal.txt";
      document.body.append(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }

  async function downloadPdf() {
    if (!text.trim() || pdfBusy) return;
    setPdfBusy(true);
    setPdfError("");
    try {
      const { downloadIndividualAppealPdf } = await import("../businessOs/individualAppealPdf.ts");
      await downloadIndividualAppealPdf({
        recipient,
        alsoTo,
        copyTo,
        alsoToLabel,
        copyToLabel,
        campaignTitle,
        appeal: professionalText,
        includedName: includeName ? supporterName : undefined,
        language: language ?? "en",
        heading: tr("pdfHeading"),
        subjectPrefix: tr("pdfSubjectPrefix"),
        disclaimer: tr("pdfDisclaimer")
      });
    } catch {
      setPdfError(tr("pdfError"));
    } finally {
      setPdfBusy(false);
    }
  }

  return <details className="public-consent-group">
    <summary>{tr("title")}</summary>
    <div className="form-stack">
      <p>{tr("help")}</p>
      <label className="field"><span>{copy.background}</span>
        <textarea rows={5} maxLength={12000} value={text} onChange={event => setText(event.target.value)} />
      </label>
      <label className="field"><span>{copy.subject}</span><input value={professionalSubject} onChange={event => setProfessionalSubject(event.target.value)} /></label>
      <label className="field"><span>{copy.specific}</span><textarea rows={5} maxLength={12000} value={specificAppeal} onChange={event => setSpecificAppeal(event.target.value)} /></label>
      <label className="field"><span>{copy.evidence}</span><textarea rows={4} maxLength={12000} value={supportingEvidence} onChange={event => setSupportingEvidence(event.target.value)} /></label>
      <label className="field"><span>{copy.documents}</span><textarea rows={3} maxLength={6000} value={originalDocuments} onChange={event => setOriginalDocuments(event.target.value)} /></label>
      <label className="field"><span>{copy.date}</span><input type="date" value={dateIso} onChange={event => setDateIso(event.target.value)} /></label>
      <label className="field"><span>{copy.signature}</span><input value={signatureName} onChange={event => setSignatureName(event.target.value)} /></label>
      {supporterName.trim() && <label className="check-row">
        <input type="checkbox" checked={includeName} onChange={event => setIncludeName(event.target.checked)} />
        {tr("includeName")} <bdi>{supporterName}</bdi>
      </label>}
      <label className="field"><span>{tr("preview")}</span>
        <textarea readOnly value={letter} rows={6} />
      </label>
      <div className="button-row">
        <button type="button" className="secondary-button" disabled={!text.trim()} onClick={download}>{tr("download")}</button>
        <button type="button" className="primary-button" disabled={!text.trim() || pdfBusy} onClick={downloadPdf}>{tr("downloadPdf")}</button>
        <button type="button" className="secondary-button" disabled={!text.trim()} onClick={printLetter}>{copy.print}</button>
      </div>
      {pdfError && <p role="alert">{pdfError}</p>}
      <p className="field-hint">{tr("pdfDisclaimer")}</p>
      {ownership && (
        <div className="form-stack">
          <div className="button-row" style={{ flexWrap: "wrap", gap: 6 }}>
            <button type="button" className="secondary-button" disabled={!text.trim() || archiveBusy} onClick={() => void archiveCopy("pdf")}>
              {here("Archive PDF privately")}
            </button>
            <button type="button" className="secondary-button" disabled={!text.trim() || archiveBusy} onClick={() => void archiveCopy("txt")}>
              {here("Archive UTF-8 text privately")}
            </button>
          </div>
          {archiveMessage && <p role="status" className="field-hint">{tell(archiveMessage)}</p>}
          {archivedDocs.length > 0 && (
            <ul className="form-stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {archivedDocs.map((doc) => (
                <li key={doc.id} className="panel" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div>
                    <strong>v{doc.documentVersion} · {doc.mimeType === "application/pdf" ? "PDF" : here("UTF-8 TXT")} ({doc.locale.toUpperCase()})</strong>
                    <small style={{ display: "block" }}>SHA-256:{" "}<code>{doc.sha256Hash.slice(0, 12)}…</code> · {doc.accessibilityNote}</small>
                  </div>
                  <button type="button" className="secondary-button" onClick={() => void openArchived(doc.storagePath)}>
                    {here("Signed download")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {tooLong && <p role="alert">{copy.long}</p>}
      {ownership && !tooLong && <IndividualAppealConsent scope={ownership} review={{
        recipientId: ownership.recipientId, recipient, campaignTitle: campaignTitle.trim(), appeal: professionalText.trim(),
        includedName: includeName ? supporterName.trim() : undefined, locale: language,
        consentVersion: individualLetterConsentVersion
      }} />}
    </div>
  </details>;
}
