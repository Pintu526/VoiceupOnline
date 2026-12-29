import { WayToSell } from "./WayToSell";
import { purposes, type Purpose } from "../../businessOs/location/smart/model";
import { copy as locationCopy } from "../../businessOs/location/smart/copy";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button, Field } from "../../businessOs/design/Primitives";
import type { Locale } from "../ui/copy";
import { CapabilityDiscovery } from "./CapabilityDiscovery";
import { createDraftGate, DraftConflict, saveDraft, type SavedDraft } from "./draftStore";
import { modelHelp, modelIcon, modelLabel } from "./modelCopy";
import { isPalette, isProfile, paletteKeys, profileKeys, type ProfileKey } from "../ui/businessPresentation";
import { OwnerPreview } from "./OwnerPreview";
import { ConfirmAction } from "./ConfirmAction";
import {
  fromForm, ideaLimit, makeExperience, availableModels, nameLimit, selectModel, suggestModel, supportsBookings, toForm,
  type BusinessDraft, type BusinessForm, type BusinessModel
} from "./drafts";
import { guideKey, offeringsInputLimit, restoreGuide, type GuideSession, type GuideStage } from "./guideSession";
import type { OwnerKey, OwnerTranslate } from "./copy";

const prominentModels = availableModels.slice(0, 3);
const extraModels = availableModels.slice(3);
const styleNames: Record<ProfileKey, OwnerKey> = {
  retail: "retail", repair: "repair", education: "education", hybrid: "hybridStyle", team: "team", general: "general"
};
const stages = ["ideaStep", "featuresStep", "detailsStep", "preview"] as const;
const blank: BusinessForm = { idea: "", name: "", model: "product", catalogue: true, bookings: false, offerings: "" };

export function CreateApplication({ initial, preferredModel, locale, t, save, accountSaving = false }: {
  initial?: SavedDraft; preferredModel?: BusinessModel; locale: Locale; t: OwnerTranslate;
  /** Saves to the account (R2) when given; otherwise the draft is saved in this browser. */
  save?: (draft: BusinessDraft, expected: number | null) => Promise<SavedDraft>;
  accountSaving?: boolean;
}) {
  const key = guideKey(initial?.id, preferredModel);
  const start: GuideSession = {
    form: initial ? toForm(initial) : preferredModel ? selectModel(blank, preferredModel) : blank,
    stage: 0, id: initial?.id, baseRevision: initial?.revision, choice: initial || preferredModel ? "manual" : undefined
  };
  const [restored] = useState(() => {
    try { return restoreGuide(sessionStorage, key, initial?.id); }
    catch { return undefined; }
  });
  const [guide, setGuide] = useState(restored ?? start);
  const [edited, setEdited] = useState(false);
  const [showResumed, setShowResumed] = useState(Boolean(restored));
  const [canRecover, setCanRecover] = useState(true);
  const [resetOpen, setResetOpen] = useState(false);
  const [error, setError] = useState<OwnerKey>();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const committed = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const formElement = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const touched = useRef(false);
  const resetTrigger = useRef<HTMLButtonElement>(null);
  const { stage, form, choice, id } = guide;
  const hasMarket = Boolean(availableModels.find(({ key }) => key === form.model)?.offerings.length);
  const candidate = stage === 3 && id ? fromForm(id, form) : undefined;

  useEffect(() => { if (touched.current) heading.current?.focus(); }, [stage]);
  useEffect(() => {
    if (error) (formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? alert.current)?.focus();
  }, [error]);
  useEffect(() => {
    if (!edited) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(guide));
      setCanRecover(true);
    } catch { setCanRecover(false); }
  }, [guide, key, edited]);

  useEffect(() => {
    if (!edited && !showResumed) return;
    const protect = (event: BeforeUnloadEvent) => {
      if (committed.current) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [edited, showResumed]);

  function change(value: Partial<BusinessForm>) {
    setGuide((current) => ({ ...current, form: { ...current.form, ...value } }));
    setEdited(true);
    setError(undefined);
  }
  function advance(destination: GuideStage, updates?: Partial<GuideSession>) {
    touched.current = true;
    setGuide((current) => ({ ...current, ...updates, stage: destination }));
    setEdited(true);
    setError(undefined);
  }
  function clearProgress() {
    try { sessionStorage.removeItem(key); }
    catch { /* The in-memory workflow remains usable. */ }
  }
  function reset() {
    clearProgress();
    setGuide(start);
    setEdited(false);
    setShowResumed(false);
    setError(undefined);
    heading.current?.focus();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stage === 0) {
      if (!form.idea.trim()) { setError("invalidIdea"); return; }
      const suggested = choice === "manual" ? undefined : suggestModel(form.idea);
      advance(1, choice === "manual" ? undefined : {
        choice: suggested ? "suggested" : undefined,
        form: suggested && suggested !== form.model ? selectModel(form, suggested) : form
      });
      return;
    }
    if (stage === 1) {
      if (!choice) { setError("invalidModel"); return; }
      advance(2);
      return;
    }
    if (stage === 2) {
      if (!form.name.trim()) { setError("invalidName"); return; }
      let draftId: string;
      try { draftId = id ?? crypto.randomUUID(); }
      catch { setError("previewUnavailable"); return; }
      const draft = fromForm(draftId, form);
      if (!draft) { setError("invalidOfferings"); return; }
      if (!makeExperience(draft, locale).preview.ok) { setError("previewUnavailable"); return; }
      advance(3, { id: draftId });
      return;
    }
    if (candidate) void commit(candidate, false);
  }

  async function commit(draft: BusinessDraft, copy: boolean) {
    if (saving.current || committed.current) return;
    saving.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const fresh = copy || !initial;
      const next = fresh ? { ...draft, id: crypto.randomUUID() } : draft;
      const expected = fresh ? null : guide.baseRevision ?? 0;
      if (save) await save(next, expected);
      else await saveDraft(localStorage, createDraftGate(navigator.locks), next, expected);
      clearProgress();
      committed.current = true;
      location.assign("/engine/apps?saved=1");
    } catch (failure) {
      setError(failure instanceof DraftConflict ? "conflict" : "saveError");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function choiceFor({ key: model }: typeof availableModels[number]) {
    const Icon = modelIcon(model);
    const help = Object.prototype.hasOwnProperty.call(modelHelp, model) ? modelHelp[model as keyof typeof modelHelp] : null;
    return <label key={model}>
      <input type="radio" name="model" value={model} checked={choice !== undefined && form.model === model}
        onChange={() => {
          setGuide((current) => ({ ...current, choice: "manual", form: selectModel(current.form, model) }));
          setEdited(true);
          setError(undefined);
        }} />
      <Icon aria-hidden="true" size={22} />
      <span><strong>{modelLabel(model, t)}</strong>{help && <small>{t(help)}</small>}</span>
    </label>;
  }

  // The application beside the questions, from what has been written so far; samples stand in for the rest. Never saved from here.
  const live = useMemo(() => {
    if (stage === 3) return undefined;
    const offers = form.offerings.trim() || t("sampleOffers").split("|").join("\n");
    const draft = fromForm("00000000-0000-4000-8000-000000000000", { ...form, idea: form.idea.trim() || t("ideaPlaceholder"), name: form.name.trim() || t("nameless"), offerings: offers, locationPurpose: undefined });
    try { return draft && makeExperience(draft, locale).preview.ok ? draft : undefined; } catch { return undefined; }
  }, [form, stage, locale, t]);
  const titles = ["ideaTitle", "featuresStep", "detailsTitle", "review"] as const;
  const fieldErrors = ["invalidIdea", "invalidName", "invalidOfferings"];
  const used = showResumed || edited;
  return (
    <main className={`eo-guide eo-wide ${live ? "eo-beside" : ""}`} id="engine-content">
      <ol className="eo-steps" aria-label={t("create")}>
        {stages.map((step, index) => <li key={step} aria-current={index === stage ? "step" : undefined} data-done={index < stage}>
          {index < stage ? <button type="button" disabled={busy} onClick={() => advance(index as GuideStage)}>
            <span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{t(step)}
          </button> : <><span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{t(step)}</>}
        </li>)}
      </ol>
      <div className="eo-guide-title">
        <h1 ref={heading} tabIndex={-1}>{t(titles[stage])}</h1>
        {used && <Button disabled={busy} onClick={(event) => { resetTrigger.current = event.currentTarget; setResetOpen(true); }}>{t("resetGuide")}</Button>}
      </div>
      {showResumed && !edited && <p className="eo-resumed" role="status">{t("resumed")}</p>}
      {stage === 0 && <p className="eo-lede">{t("ideaHelp")}</p>}
      {stage === 1 && <p className="eo-lede">{t(choice === "suggested" ? "suggestion" : "choose")}</p>}
      {stage === 2 && <p className="eo-lede">{t("detailsHelp")}</p>}
      {stage === 3 && <p className="eo-preview-notice">{t("liveBoundary")}</p>}
      {!initial && (stage === 0 || stage === 3) && <WayToSell t={t} />}

      <form ref={formElement} onSubmit={submit} noValidate className="eo-form">
        {stage === 0 && <Field label={t("ideaStep")} help={t("ideaPreview")} error={error === "invalidIdea" ? t(error) : undefined}>
          {(control) => <textarea {...control} value={form.idea} maxLength={ideaLimit} rows={5} required
            placeholder={t("ideaPlaceholder")} onChange={(event) => change({ idea: event.target.value })} />}
        </Field>}
        {stage === 1 && <>
          <fieldset className="eo-model-choices">
            <legend className="eo-visually-hidden">{t("featuresStep")}</legend>
            {prominentModels.map(choiceFor)}
            <details className="eo-more-models" open={extraModels.some(({ key }) => key === form.model) || undefined}>
              <summary>{t("moreModels")}</summary>
              {extraModels.map(choiceFor)}
            </details>
          </fieldset>
          {choice && <fieldset className="eo-features">
            <legend>{t("features")}</legend><p>{t("previewFeaturesHelp")}</p>
            <label><input type="checkbox" checked={form.catalogue}
              onChange={(event) => change({ catalogue: event.target.checked })} />{t(hasMarket ? "showcase" : "directoryShowcase")}</label>
            {supportsBookings(form.model) && <label><input type="checkbox" checked={form.bookings}
              onChange={(event) => change({ bookings: event.target.checked })} />{t("bookings")}</label>}
            <label>{locationCopy(locale)("title")}
              <select value={form.locationPurpose??""} onChange={e=>change({locationPurpose:(e.target.value||undefined) as Purpose|undefined})}>
                <option value="">{locationCopy(locale)("off")}</option>
                {purposes.map(p=><option key={p} value={p}>{locationCopy(locale)(p)}</option>)}
              </select>
            </label>
          </fieldset>}
          {choice && <CapabilityDiscovery model={form.model} t={t} />}
        </>}
        {stage === 2 && <>
          <Field label={t("name")} error={error === "invalidName" ? t(error) : undefined}>
            {(control) => <input {...control} type="text" autoComplete="organization" value={form.name}
              maxLength={nameLimit} required onChange={(event) => change({ name: event.target.value })} />}
          </Field>
          {form.catalogue && <Field label={t(hasMarket ? "offerings" : "resources")} help={t("offeringHelp")} error={error === "invalidOfferings" ? t(error) : undefined}>
            {(control) => <textarea {...control} rows={5} value={form.offerings} maxLength={offeringsInputLimit}
              required onChange={(event) => change({ offerings: event.target.value })} />}
          </Field>}
          <details className="eo-branding">
            <summary>{t("branding")}</summary>
            <Field label={t("industry")}>
              {(control) => <select {...control} value={form.profile ?? ""} onChange={(event) =>
                change({ profile: isProfile(event.target.value) ? event.target.value : undefined })}>
                <option value="">{t("automatic")}</option>
                {profileKeys.map((key) => <option key={key} value={key}>{t(styleNames[key])}</option>)}
              </select>}
            </Field>
            <Field label={t("palette")}>
              {(control) => <select {...control} value={form.theme ?? ""} onChange={(event) =>
                change({ theme: isPalette(event.target.value) ? event.target.value : undefined })}>
                <option value="">{t("automatic")}</option>
                {paletteKeys.map((key) => <option key={key} value={key}>{t(key)}</option>)}
              </select>}
            </Field>
          </details>
        </>}
        {stage === 3 && candidate && <>
          <div className="eo-review-actions">
            <Button variant="outline" disabled={busy} onClick={() => advance(0)}>{t("editIdea")}</Button>
            <Button variant="outline" disabled={busy} onClick={() => advance(1)}>{t("editFeatures")}</Button>
            <Button variant="outline" disabled={busy} onClick={() => advance(2)}>{t("edit")}</Button>
          </div>
          <OwnerPreview draft={candidate} locale={locale} t={t} />
        </>}
        {error && !fieldErrors.includes(error) && <p ref={alert} tabIndex={-1} role="alert" className="eo-error">{t(error)}</p>}
        {error === "conflict" && candidate && <>
          <a className="vu-button" href={`/engine/apps/${candidate.id}/edit`} target="_blank" rel="noopener">{t("latestDraft")}</a>
          <Button onClick={() => void commit(candidate, true)}>{t("saveCopy")}</Button>
        </>}
        <div className="eo-form-actions">
          {stage > 0 && <Button variant="outline" disabled={busy} onClick={() => advance((stage - 1) as GuideStage)}><ArrowLeft aria-hidden="true" size={17} />{t("back")}</Button>}
          <Button type="submit" variant="primary" busy={busy}>
            {t(stage === 0 ? "prepare" : stage === 1 ? "next" : stage === 2 ? "viewPreview" : "save")}
            <ArrowRight aria-hidden="true" size={17} />
          </Button>
        </div>
        {used && <p className="eo-guide-note">{t(canRecover ? "resumeHelp" : "resumeUnavailable")}</p>}
        <p className="eo-footnote">{t(accountSaving ? "savesToAccount" : "savesToBrowser")}</p>
      </form>
      {live && <aside className="eo-live" aria-label={t("besideTitle")}><h2>{t("besideTitle")}</h2><p>{t("liveHelp")}</p><div className="eo-live-screen" inert><OwnerPreview draft={live} locale={locale} t={t} example /></div></aside>}
      {resetOpen && <ConfirmAction title={t("resetGuide")} message={t("confirmReset")} confirmLabel={t("resetGuide")}
        t={t} cancelTarget={resetTrigger.current} fallback={heading.current}
        onDismiss={() => setResetOpen(false)} onConfirm={reset} />}
    </main>
  );
}
