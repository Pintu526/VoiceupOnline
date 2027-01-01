import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { authorityResearchWritesSupported, sendCampaignAiRequest } from "../backend";
import { campaignAiFailure, extractAuthorityDetails, hasCloudflareTextProvider } from "../ai/campaignTextProvider";
import type { AuthorityRule } from "../types.ts";
import { PublicOfficeholderProfileResults } from "./PublicOfficeholderProfileResults";
import { readOfficialAuthorityMetadata } from "../businessOs/officialAuthorityMetadata.ts";
import {
  authorityEvidenceStatus, authorityIntelligenceFields, isPublicAuthoritySourceUrl, readAuthorityDetail, updateAuthorityIntelligence,
  type AuthorityIntelligenceField, type AuthorityPublicDetail
} from "../businessOs/authorityIntelligence.ts";

export function AuthorityIntelligenceEditor({ authority, onApply }: {
  authority: AuthorityRule;
  onApply(next: AuthorityRule, expected: AuthorityRule): void;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t("authorityIntelligence." + key);
  const [invalidField, setInvalidField] = useState<AuthorityIntelligenceField | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [checking, setChecking] = useState(false);
  const [researchFeedback, setResearchFeedback] = useState("");
  const [reading, setReading] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const inFlight = useRef(false);

  function fillFromSource(mode: "missing" | "refresh" | AuthorityIntelligenceField) {
    const form = formRef.current;
    if (!form || inFlight.current) return;
    const read = (name: string) => {
      const input = form.elements.namedItem(name);
      return input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement ? input.value : "";
    };
    const details = readOfficialAuthorityMetadata(authority, read("metadata-source").trim(), read("metadata-date"), read("metadata-json"), new Date());
    let count = 0;
    for (const field of authorityIntelligenceFields) {
      const proposed = details[field];
      if (!proposed?.evidence || (mode === "missing" ? Boolean(read(field).trim()) : mode !== "refresh" && mode !== field)) continue;
      const input = form.elements.namedItem(field);
      const source = form.elements.namedItem(field + "-source");
      const date = form.elements.namedItem(field + "-date");
      if (input instanceof HTMLInputElement && source instanceof HTMLInputElement && date instanceof HTMLInputElement) {
        input.value = proposed.value;
        source.value = proposed.evidence.sourceUrl;
        date.value = proposed.evidence.retrievedOn;
        count += 1;
      }
    }
    setResearchFeedback(count ? "reviewCopiedDetails" : "noSourceMatch");
  }

  /** Fills empty fields only. Nothing is saved until the reviewed form is applied. */
  async function readWithAi() {
    const form = formRef.current;
    if (!form || inFlight.current) return;
    const control = (name: string) => form.elements.namedItem(name) as HTMLInputElement | null;
    const sourceUrl = control("metadata-source")?.value.trim() ?? "";
    const retrievedOn = control("metadata-date")?.value ?? "";
    const pageText = control("metadata-json")?.value.trim() ?? "";
    if (!isPublicAuthoritySourceUrl(sourceUrl) || !retrievedOn || !pageText) return setResearchFeedback("aiNeedsSource");
    inFlight.current = true;
    setReading(true);
    setResearchFeedback("aiReading");
    try {
      const office = [authority.position, authority.name, authority.department, authority.district, authority.state].filter(Boolean).join(", ");
      const found = await extractAuthorityDetails(office, pageText, sendCampaignAiRequest, AbortSignal.timeout(90_000));
      let count = 0;
      for (const field of authorityIntelligenceFields) {
        const input = control(field), source = control(field + "-source"), date = control(field + "-date");
        const value = found[field];
        if (!value || !input || !source || !date || input.value.trim()) continue;
        try {
          updateAuthorityIntelligence(authority, { [field]: { value, evidence: { sourceUrl, retrievedOn } } }, new Date());
        } catch { continue; }
        input.value = value;
        source.value = sourceUrl;
        date.value = retrievedOn;
        count += 1;
      }
      setResearchFeedback(count ? "reviewCopiedDetails" : "noSourceMatch");
    } catch (error) {
      setResearchFeedback("copilot.live.failure." + campaignAiFailure(error));
    } finally {
      inFlight.current = false;
      setReading(false);
    }
  }

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = new FormData(event.currentTarget);
    const changes: Partial<Record<AuthorityIntelligenceField, AuthorityPublicDetail>> = {};
    for (const field of authorityIntelligenceFields) {
      const value = String(form.get(field) ?? "");
      const sourceUrl = String(form.get(field + "-source") ?? "");
      const retrievedOn = String(form.get(field + "-date") ?? "");
      changes[field] = { value, ...(sourceUrl || retrievedOn ? { evidence: { sourceUrl, retrievedOn } } : {}) };
    }
    let next: AuthorityRule;
    try {
      next = updateAuthorityIntelligence(authority, changes, new Date());
    } catch (error) {
      const field = authorityIntelligenceFields.find(key => error instanceof Error && error.message === key);
      if (field) setInvalidField(field);
      else throw error;
      return;
    }
    setInvalidField(null);
    setUnavailable(false);
    inFlight.current = true;
    setChecking(true);
    try {
      if (await authorityResearchWritesSupported()) onApply(next, authority);
      else setUnavailable(true);
    } catch {
      setUnavailable(true);
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }

  return <details className="wide">
    <summary>{tr("title")}</summary>
    <p>{tr("publicOnly")}</p>
    <form ref={formRef} className="form-stack" onSubmit={apply} aria-busy={checking}>
      <details>
        <summary>{tr("sourceResearch")}</summary>
        <p>{tr("sourceResearchHelp")}</p>
        <label className="field"><span>{tr("source")}</span><input name="metadata-source" type="url" maxLength={2048} /></label>
        <label className="field"><span>{tr("retrievedOn")}</span><input name="metadata-date" type="date" /></label>
        <label className="field"><span>{tr("metadataInput")}</span><textarea name="metadata-json" rows={4} maxLength={65536} /></label>
        <div className="button-row">
          <button type="button" className="secondary-button" disabled={checking} onClick={() => fillFromSource("missing")}>{tr("findMissing")}</button>
          <button type="button" className="secondary-button" disabled={checking} onClick={() => fillFromSource("refresh")}>{tr("refreshFromSource")}</button>
          {hasCloudflareTextProvider() && <button type="button" className="secondary-button" disabled={checking || reading} onClick={() => void readWithAi()}>{tr("aiRead")}</button>}
        </div>
        {hasCloudflareTextProvider() && <small>{tr("aiReadHelp")}</small>}
        {researchFeedback && <p role="status">{researchFeedback.includes(".") ? t(researchFeedback) : tr(researchFeedback)}</p>}
      </details>
      {authorityIntelligenceFields.map(field => {
        const detail = readAuthorityDetail(authority, field);
        return <fieldset key={field} className="form-stack" disabled={checking}>
          <legend>{tr(field)}</legend>
          <label className="field">
            <span>{tr("value")}</span>
            <input name={field} defaultValue={detail.value} maxLength={2048} placeholder={tr("missing")}
              aria-invalid={invalidField === field}
              onChange={event => {
                const form = event.currentTarget.form;
                const source = form?.elements.namedItem(field + "-source");
                const date = form?.elements.namedItem(field + "-date");
                if (source instanceof HTMLInputElement) source.value = "";
                if (date instanceof HTMLInputElement) date.value = "";
              }} />
          </label>
          <label className="field"><span>{tr("source")}</span>
            <input type="url" name={field + "-source"} defaultValue={detail.evidence?.sourceUrl} maxLength={2048} />
          </label>
          <label className="field"><span>{tr("retrievedOn")}</span>
            <input type="date" name={field + "-date"} defaultValue={detail.evidence?.retrievedOn} />
          </label>
          <small>{tr(authorityEvidenceStatus(detail))}</small>
          {["email", "phone", "website", "officeAddress"].includes(field) && (
            <button type="button" className="secondary-button" onClick={() => fillFromSource(field)}>{tr("findFromSource")}</button>
          )}
          {invalidField === field && <p role="alert">{tr("invalid")}</p>}
        </fieldset>;
      })}
      {unavailable && <p role="alert">{tr("saveUnavailable")}</p>}
      <button type="submit" className="secondary-button" disabled={checking}>{tr("apply")}</button>
    </form>
    {authority.intelligence?.publicProfile && <PublicOfficeholderProfileResults profile={authority.intelligence.publicProfile} />}
    {Boolean(authority.intelligence?.officeholderHistory.length) && <section>
      <h4>{tr("history")}</h4>
      <ul>{authority.intelligence?.officeholderHistory.map((item, index) => <li key={index}>
        <bdi>{item.officeholder.value}</bdi> · <time dateTime={item.replacedAt}>{item.replacedAt.slice(0, 10)}</time>
        {item.officeholder.evidence && <small> · <bdi>{item.officeholder.evidence.sourceUrl}</bdi></small>}
      </li>)}</ul>
    </section>}
  </details>;
}
