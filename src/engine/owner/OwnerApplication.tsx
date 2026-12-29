import { SupportView } from "../../support/SupportView";
import { ProductMark } from "../../design/kit";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Plus, Settings2 } from "lucide-react";
import { Button } from "../../businessOs/design/Primitives";
import { OwnerPreview } from "./OwnerPreview";
import { ConfirmAction } from "./ConfirmAction";
import type { StudioApplication } from "../ui/Studio";
import { isLocale, localeOptions, translate, type Locale } from "../ui/copy";
import { translateOwner, type OwnerTranslate } from "./copy";
import { availableModels, isModel, makeExperience, type BusinessDraft } from "./drafts";
import { createDraftGate, deleteDraft, draftStorageKey, DraftConflict, readDrafts, type SavedDraft } from "./draftStore";
import { modelHelp, modelIcon, modelLabel } from "./modelCopy";
import { engineRoute } from "./routes";
import { WayToSell } from "./WayToSell";
import { LiveApplications } from "./LiveApplications";
import { deleteAccountDraft, mergeDrafts, saveAccountDraft } from "./accountDrafts";
import { useOwnerAccount, type OwnerAccount } from "./useOwnerAccount";
import { translateSaas } from "../saas/copy";
import "../../businessOs/design/tokens.css";
import "../ui/studio.css";
import "./owner.css";

function StudioUnavailable({ application }: { application?: StudioApplication }) {
  const t = translateOwner(application?.locale ?? "en");
  return <div className="eo-guide">
    <p role="alert">{t("studioUnavailable")}</p>
    <Button variant="outline" onClick={() => location.reload()}>{t("reloadStudio")}</Button>
  </div>;
}

function SetupUnavailable({ locale }: { locale: Locale }) {
  const t = translateOwner(locale);
  return <main className="eo-guide" id="engine-content">
    <p role="alert">{t("setupUnavailable")}</p>
    <Button variant="outline" onClick={() => location.reload()}>{t("reloadSetup")}</Button>
  </main>;
}

const CreateApplication = lazy(() => import("./CreateApplication")
  .then(({ CreateApplication }) => ({ default: CreateApplication }))
  .catch(() => ({ default: SetupUnavailable })));
const Studio = lazy(() => import("../ui/Studio")
  .then(({ Studio }) => ({ default: Studio }))
  .catch(() => ({ default: StudioUnavailable })));
function AdminUnavailable({ t }: { t: OwnerTranslate; locale: Locale }) {
  return <main className="eo-guide" id="engine-content"><p role="alert">{t("adminUnavailable")}</p></main>;
}
const EngineAdmin = lazy(() => import("./EngineAdmin").catch(() => ({ default: AdminUnavailable })));
const SaasConsole = lazy(() => import("../saas/SaasConsole").catch(() => ({ default: ({ locale }: { locale: Locale }) => <SetupUnavailable locale={locale} /> })));
const localeKey = "voiceup.engine.owner.locale.v1";

function initialLocale(search: URLSearchParams): Locale {
  const param = search.get("lang");
  if (isLocale(param)) return param;
  try {
    const saved = localStorage.getItem(localeKey);
    if (isLocale(saved)) return saved;
  } catch { /* Keep an in-memory preference when storage is unavailable. */ }
  return "en";
}

function Header({ locale, setLocale, t, showLanguage }: {
  locale: Locale; setLocale: (locale: Locale) => void; t: OwnerTranslate; showLanguage: boolean;
}) {
  return (
    <header className="eo-header">
      <div className="eo-header-inner">
        <a className="eo-brand" href="/engine" aria-label={`VoiceUp Engine, ${t("home")}`}>
          <ProductMark product="engine" size={34} /><strong>VoiceUp Engine</strong>
        </a>
        <nav aria-label={t("home")}>
          {/^\/engine\/?$/.test(location.pathname) && <a href="/#products">← VoiceUp</a>}
          <a href="/engine/apps/business" aria-current={/^\/engine\/apps\/(business|saas)/.test(location.pathname) ? "page" : undefined}>{translateSaas(locale)("saasTitle")}</a>
          <a href="/engine/apps" aria-current={location.pathname === "/engine/apps" ? "page" : undefined}>{t("apps")}</a>
          {showLanguage && <select aria-label={t("language")} value={locale} onChange={(event) => {
            if (isLocale(event.target.value)) setLocale(event.target.value);
          }}>
            {localeOptions.map(([value, label]) => <option key={value} value={value} lang={value}>{label}</option>)}
          </select>}
        </nav>
      </div>
    </header>
  );
}

function Home({ locale, t }: { locale: Locale; t: OwnerTranslate }) {
  const sample: BusinessDraft = {
    id: "00000000-0000-4000-8000-000000000000", idea: t("exampleIdea"), name: t("exampleName"),
    model: "product", catalogue: true, bookings: false, offerings: [t("exampleFirst"), t("exampleSecond")]
  };
  return (
    <main className="eo-home" id="engine-content">
      <section className="eo-hero">
        <div className="eo-hero-copy">
          <h1>{t("hero")}</h1>
          <p>{t("intro")}</p>
          <a className="vu-button eo-primary" data-variant="primary" href="/engine/create">
            {t("create")}<ArrowRight size={19} aria-hidden="true" />
          </a>
          <p className="eo-footnote">{t("liveBoundary")}</p>
        </div>
        <div className="eo-example engine-studio">
          <span className="eo-example-label">{t("sample")}</span>
          <OwnerPreview draft={sample} locale={locale} t={t} example />
        </div>
      </section>
      <section className="eo-model-links" aria-label={t("featuresStep")}>
        {availableModels.slice(0, 3).map(({ key: model }) => {
          const Icon = modelIcon(model);
          return <a key={model} href={`/engine/create?model=${model}`}>
            <Icon size={23} aria-hidden="true" />
            <span><strong>{modelLabel(model, t)}</strong><small>{t(modelHelp[model as keyof typeof modelHelp])}</small></span>
            <ArrowRight size={17} aria-hidden="true" />
          </a>;
        })}
      </section>
      <footer className="eo-footer"><a href="/">VoiceUp</a><a href="/CampaignOS">CampaignOS</a></footer>
    </main>
  );
}

type ListedDraft = ReturnType<typeof mergeDrafts>[number];

function Applications({ drafts, account, setDrafts, saved, locale, t }: {
  drafts: ListedDraft[]; account: OwnerAccount; setDrafts: (drafts: SavedDraft[]) => void; saved: boolean; locale: Locale; t: OwnerTranslate;
}) {
  const [result, setResult] = useState<"deleted" | "storageError" | "deleteConflict" | "movedToAccount">();
  const [pendingDelete, setPendingDelete] = useState<ListedDraft>();
  const [deleting, setDeleting] = useState(false);
  const launch = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  async function moveToAccount(draft: ListedDraft) {
    if (!account.platform) return;
    setDeleting(true);
    try {
      await saveAccountDraft(account.platform, draft, null);
      // The browser copy is removed only after the account copy is confirmed.
      setDrafts(await deleteDraft(localStorage, createDraftGate(navigator.locks), draft.id, draft.revision));
      await account.refresh();
      setResult("movedToAccount");
    } catch (failure) { setResult(failure instanceof DraftConflict ? "deleteConflict" : "storageError"); }
    finally { setDeleting(false); }
  }
  return (
    <main className="eo-guide eo-wide" id="engine-content">
      <div className="eo-page-title">
        <div><h1 ref={heading} tabIndex={-1}>{t("apps")}</h1>
          <p className="eo-lede">{t(account.status === "on" ? "accountDrafts" : account.status === "checking" ? "accountChecking" : "localOnly")}</p></div>
        <a className="vu-button" data-variant="primary" href="/engine/create"><Plus size={18} aria-hidden="true" />{t("create")}</a>
      </div>
      {account.status === "error" && <p role="alert">{t("accountUnavailable")}</p>}
      {account.unreadable.length > 0 && <p role="alert">{t("accountUnreadable")} {account.unreadable.join(", ")}</p>}
      {result === "storageError" || result === "deleteConflict" ? <>
        <p role="alert">{t(result)}</p><Button variant="outline" onClick={() => location.reload()}>{t("refresh")}</Button>
      </>
        : (result || saved) && <p role="status">{t(result ?? "saved")}</p>}
      {!drafts.length ? <p className="eo-empty">{t("noApps")}</p> : (
        <ul className="eo-draft-list">
          {drafts.map((draft) => {
            const path = `/engine/apps/${draft.id}`;
            const Icon = modelIcon(draft.model);
            const status = draft.origin === "account"
              ? (draft.latestVersion ? `${t("publishedVersion")} v${draft.latestVersion}` : t("draft"))
              : t("browserOnly");
            return <li key={draft.id}>
              <div className="eo-draft-icon"><Icon size={22} aria-hidden="true" /></div>
              <div className="eo-draft-summary"><h2>{draft.name}</h2><span>{modelLabel(draft.model, t)} · {status}</span></div>
              <div className="eo-draft-actions">
                <a className="vu-button" data-variant="outline" href={`${path}/preview`}>{t("preview")}</a>
                <a className="vu-button" href={`${path}/edit`}>{t("edit")}</a>
                {draft.origin === "browser" && account.status === "on" &&
                  <Button disabled={deleting} onClick={() => void moveToAccount(draft)}>{t("moveToAccount")}</Button>}
                <Button disabled={deleting} onClick={(event) => {
                  launch.current = event.currentTarget;
                  setPendingDelete(draft);
                }}>{t("remove")}</Button>
              </div>
            </li>;
          })}
        </ul>
      )}
      <WayToSell t={t} />
      <LiveApplications drafts={drafts} locale={locale} t={t} />
      {pendingDelete && <ConfirmAction title={t("remove")} message={`${pendingDelete.name} · ${t(pendingDelete.origin === "account" ? "confirmDeleteAccount" : "confirmDelete")}`}
        confirmLabel={t("remove")} t={t} cancelTarget={launch.current} fallback={heading.current}
        onDismiss={() => setPendingDelete(undefined)} onConfirm={() => {
          setDeleting(true);
          void (async () => {
            try {
              if (pendingDelete.origin === "account" && account.platform) {
                await deleteAccountDraft(account.platform, pendingDelete.id, pendingDelete.revision);
                await account.refresh();
              } else {
                setDrafts(await deleteDraft(localStorage, createDraftGate(navigator.locks), pendingDelete.id, pendingDelete.revision));
              }
              setResult("deleted");
            } catch (failure) { setResult(failure instanceof DraftConflict ? "deleteConflict" : "storageError"); }
            finally { setDeleting(false); }
          })();
        }} />}
    </main>
  );
}

export default function OwnerApplication() {
  const search = new URLSearchParams(location.search);
  const route = engineRoute(location.pathname);
  const [locale, setLocale] = useState(() => initialLocale(search));
  const [stored, setStored] = useState(() => {
    try { return { drafts: readDrafts(localStorage), failed: false }; }
    catch { return { drafts: [] as SavedDraft[], failed: true }; }
  });
  useEffect(() => {
    if (route.view !== "apps") return;
    const refresh = (event: StorageEvent) => {
      if (event.key !== draftStorageKey && event.key !== null) return;
      try { setStored({ drafts: readDrafts(localStorage), failed: false }); }
      catch { setStored({ drafts: [], failed: true }); }
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [route.view]);
  const t = translateOwner(locale);
  const account = useOwnerAccount();
  const requestedModel = search.get("model");
  const listed = mergeDrafts(account.drafts, stored.drafts);
  const draft = "id" in route && route.view !== "saas" ? listed.find(({ id }) => id === route.id) : undefined;
  // Account drafts load asynchronously; an edit link must not show "missing" before they arrive.
  const waiting = "id" in route && route.view !== "saas" && !draft && account.status === "checking";
  useEffect(() => {
    document.documentElement.lang = locale;
    const url = new URL(location.href);
    if (isLocale(url.searchParams.get("lang"))) {
      url.searchParams.delete("lang");
      history.replaceState(history.state, "", url);
    }
    document.title = `${draft?.name ?? (route.view === "saas" ? translateSaas(locale)("saasTitle") : undefined) ?? t(route.view === "home" ? "home" : route.view === "apps" ? "apps" : route.view === "admin" ? "adminTitle" : "create")} | VoiceUp Engine`;
    try { localStorage.setItem(localeKey, locale); } catch { /* The current selection stays active. */ }
  }, [locale, route.view, draft?.name]);
  let content;
  if (route.view === "home") content = <Home locale={locale} t={t} />;
  else if (route.view === "admin") {
    content = <Suspense fallback={<main className="eo-guide" id="engine-content"><p role="status">{t("adminChecking")}</p></main>}>
      <EngineAdmin t={t} locale={locale} />
    </Suspense>;
  }
  else if (route.view === "saas") {
    content = <Suspense fallback={<main className="eo-guide" id="engine-content"><p role="status">{t("loadingGuide")}</p></main>}>
      <SaasConsole key={route.id ?? "list"} businessId={route.id} locale={locale} />
    </Suspense>;
  }
  else if (route.view === "create" || (route.view === "edit" && draft)) {
    content = <Suspense fallback={<main className="eo-guide" id="engine-content"><p role="status">{t("loadingGuide")}</p></main>}>
      <CreateApplication initial={draft} preferredModel={isModel(requestedModel) ? requestedModel : undefined} locale={locale} t={t}
        save={account.status === "on" && account.platform && draft?.origin !== "browser"
          ? (next, expected) => saveAccountDraft(account.platform!, next, expected) : undefined}
        accountSaving={account.status === "on" && draft?.origin !== "browser"} />
    </Suspense>;
  } else if (waiting) {
    content = <main className="eo-guide" id="engine-content"><p role="status">{t("accountChecking")}</p></main>;
  } else if (route.view === "apps" && !stored.failed) {
    content = <Applications drafts={listed} account={account} setDrafts={(drafts) => setStored({ drafts, failed: false })}
      saved={search.get("saved") === "1"} locale={locale} t={t} />;
  } else if (draft && route.view === "preview") {
    const path = `/engine/apps/${draft.id}`;
    content = <main className="eo-guide eo-wide" id="engine-content">
      <a className="eo-back" href="/engine/apps"><ArrowLeft size={17} aria-hidden="true" />{t("apps")}</a>
      <div className="eo-page-title">
        <h1>{draft.name}</h1><a className="vu-button" data-variant="outline" href={`${path}/edit`}>{t("edit")}</a>
      </div>
      <p className="eo-preview-notice">{t("liveBoundary")}</p>
      <OwnerPreview draft={draft} locale={locale} t={t} />
      <section className="eo-studio-entry">
        <div><h2>{t("studio")}</h2><p>{t("studioHelp")}</p></div>
        <a className="vu-button" data-variant="outline" href={`${path}/studio`}><Settings2 size={18} aria-hidden="true" />{t("studio")}</a>
      </section>
    </main>;
  } else if (draft && route.view === "studio") {
    const application = draft;
    content = <>
      <div className="eo-studio-return" id="engine-content" tabIndex={-1}>
        <a href={`/engine/apps/${draft.id}/preview`}><ArrowLeft size={17} aria-hidden="true" />{t("preview")}</a>
        <span>{t("liveBoundary")}</span>
      </div>
      <Suspense fallback={<p className="eo-guide" role="status">{t("loadingStudio")}</p>}><Studio key={draft.id} application={{
        name: draft.name, locale, setLocale,
        build: (language, edits) => makeExperience(application, language, edits)
      }} /></Suspense>
    </>;
  } else {
    content = <main className="eo-guide" id="engine-content">
      <h1>{t(stored.failed ? "storageError" : "missing")}</h1>
      <a className="vu-button" data-variant="primary" href={stored.failed ? "/engine" : "/engine/apps"}>
        {t(stored.failed ? "home" : "returnToList")}
      </a>
    </main>;
  }
  return (
    <div className="vu-design engine-owner" data-mode="light" lang={locale} dir="ltr">
      <a className="eo-skip" href="#engine-content">{translate(locale)("skip")}</a>
      <Header locale={locale} setLocale={setLocale} t={t} showLanguage={route.view !== "studio" || !draft} />
      {content}
      {route.view !== "studio" && <div className="eo-support"><SupportView language={locale} topic="VoiceUp Engine" /></div>}
    </div>
  );
}
