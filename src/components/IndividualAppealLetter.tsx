import { useState } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { buildIndividualAppealLetter } from "../businessOs/individualAppeal.ts";
import type { AuthorityRule } from "../types.ts";
import { IndividualAppealConsent } from "./IndividualAppealConsent";
import { individualLetterConsentVersion, type IndividualAppealScope } from "../businessOs/individualAppealConsent.ts";

export function IndividualAppealLetter({ recipient, campaignTitle, appeal, supporterName, ownership }: {
  recipient: Pick<AuthorityRule, "name" | "department" | "position">;
  campaignTitle: string;
  appeal: string;
  supporterName: string;
  ownership?: IndividualAppealScope & { recipientId: string };
}) {
  const { t, language } = useTranslation();
  const tr = (key: string) => t("individualAppeal." + key);
  const [text, setText] = useState(appeal);
  const [includeName, setIncludeName] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const letter = buildIndividualAppealLetter({ recipient, campaignTitle, appeal: text, includedName: includeName ? supporterName : undefined });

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
    try {
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF({ unit: "pt", format: "a4" });
      const margin = 52;
      const maxWidth = doc.internal.pageSize.getWidth() - margin * 2;
      let y = 56;

      // Clean institutional header band
      doc.setFillColor(18, 58, 140);
      doc.rect(0, 0, doc.internal.pageSize.getWidth(), 8, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(18, 58, 140);
      doc.text("VOICEUP — INDIVIDUAL CITIZEN APPEAL", margin, y);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(100, 116, 139);
      doc.text(new Date().toISOString().slice(0, 10), doc.internal.pageSize.getWidth() - margin, y, { align: "right" });
      y += 22;

      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y, doc.internal.pageSize.getWidth() - margin, y);
      y += 22;

      // Recipient block
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      const recipientLines = [...new Set([recipient.name, recipient.position, recipient.department]
        .map(v => (v ?? "").replace(/[\r\n]+/g, " ").trim()).filter(Boolean))];
      for (const line of recipientLines) {
        const wrapped = doc.splitTextToSize(line, maxWidth) as string[];
        doc.text(wrapped, margin, y);
        y += wrapped.length * 15;
      }
      y += 14;

      // Subject
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      const subjectLines = doc.splitTextToSize(`Subject: ${campaignTitle.trim()}`, maxWidth) as string[];
      doc.text(subjectLines, margin, y);
      y += subjectLines.length * 17 + 12;

      // Body
      doc.setFont("helvetica", "normal");
      doc.setFontSize(11);
      doc.setTextColor(30, 41, 59);
      const bodyLines = doc.splitTextToSize(text.trim(), maxWidth) as string[];
      const pageHeight = doc.internal.pageSize.getHeight();
      for (const line of bodyLines) {
        if (y > pageHeight - 90) {
          doc.addPage();
          y = 56;
        }
        doc.text(line, margin, y);
        y += 16;
      }

      if (includeName && supporterName.trim()) {
        if (y > pageHeight - 100) {
          doc.addPage();
          y = 56;
        }
        y += 22;
        doc.setFont("helvetica", "bold");
        doc.text(supporterName.trim(), margin, y);
      }

      // Honest provenance footer (never fabricates official seal or signature)
      const footerY = pageHeight - 40;
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, footerY - 12, doc.internal.pageSize.getWidth() - margin, footerY - 12);
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text("Generated from supporter-reviewed text via VoiceUp. Contains no official seal or unverified signature.", margin, footerY);

      doc.save("voiceup-individual-appeal.pdf");
    } finally {
      setPdfBusy(false);
    }
  }

  return <details className="public-consent-group">
    <summary>{tr("title")}</summary>
    <div className="form-stack">
      <p>{tr("help")}</p>
      <label className="field"><span>{tr("content")}</span>
        <textarea rows={5} maxLength={12000} value={text} onChange={event => setText(event.target.value)} />
      </label>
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
      </div>
      <p className="field-hint">{tr("pdfDisclaimer")}</p>
      {ownership && <IndividualAppealConsent scope={ownership} review={{
        recipientId: ownership.recipientId, recipient, campaignTitle: campaignTitle.trim(), appeal: text.trim(),
        includedName: includeName ? supporterName.trim() : undefined, locale: language,
        consentVersion: individualLetterConsentVersion
      }} />}
    </div>
  </details>;
}
