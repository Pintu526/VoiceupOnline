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
      <button type="button" className="secondary-button" disabled={!text.trim()} onClick={download}>{tr("download")}</button>
      {ownership && <IndividualAppealConsent scope={ownership} review={{
        recipientId: ownership.recipientId, recipient, campaignTitle: campaignTitle.trim(), appeal: text.trim(),
        includedName: includeName ? supporterName.trim() : undefined, locale: language,
        consentVersion: individualLetterConsentVersion
      }} />}
    </div>
  </details>;
}
