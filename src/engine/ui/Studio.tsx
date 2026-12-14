import {
  ArrowUpRight, BookOpen, ChevronRight, Command, Layers3, Menu, Monitor,
  Package, PanelRight, Redo2, Search, Smartphone, SunMoon, Tablet, Undo2
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button, Modal } from "../../businessOs/design/Primitives";
import { resolveColorMode, type ThemePreference } from "../../businessOs/design/theme";
import { Canvas, type Viewport } from "./Canvas";
import { isLocale, localeOptions, translate, type CopyKey, type Locale } from "./copy";
import { createHistory, recordChange, redoChange, undoChange } from "./editor";
import { buildFixture, componentLabel, editableFields, fixtureViews, registry, type FixtureId } from "./previewFixtures";
import { applyPropertyEdit, validatePropertyEdit, type PropertyOverrides } from "./propertyModel";
import { PropertyInspector } from "./PropertyInspector";
import type { PreviewExperience } from "./presentation";
import "../../businessOs/design/tokens.css";
import "./studio.css";

const selectionKeys = Object.keys(fixtureViews) as FixtureId[];
const sizes = [
  ["desktop", Monitor], ["tablet", Tablet], ["mobile", Smartphone]
] as const;
const media = "(prefers-color-scheme: dark)";
const localeStorage = "voiceup.engine.preview.locale.v1";
const themeStorage = "voiceup.engine.preview.theme.v1";

function readSetting(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeSetting(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Local state remains usable. */ }
}
function themeSetting(value: string | null): ThemePreference {
  return value === "light" || value === "dark" ? value : "system";
}
function usePreferences() {
  const [preferred, setPreferred] = useState<ThemePreference>(() => themeSetting(readSetting(themeStorage)));
  const [locale, setLocale] = useState<Locale>(() => {
    const saved = readSetting(localeStorage);
    return isLocale(saved) ? saved : "en";
  });
  const [systemDark, setSystemDark] = useState(() => matchMedia(media).matches);
  useEffect(() => {
    const query = matchMedia(media);
    const update = () => setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return { preferred, locale, mode: resolveColorMode(preferred, systemDark),
    setTheme(value: ThemePreference) { setPreferred(value); writeSetting(themeStorage, value); },
    setLanguage(value: Locale) { setLocale(value); writeSetting(localeStorage, value); }
  };
}

type StudioView = "commands" | "navigation" | "inspector";

function canFocus(element: HTMLElement | null): element is HTMLElement {
  return Boolean(element?.isConnected && element.getClientRects().length &&
    getComputedStyle(element).visibility === "visible" && !element.matches(":disabled"));
}

export interface StudioApplication {
  name: string;
  locale: Locale;
  setLocale(locale: Locale): void;
  build(locale: Locale, edits: PropertyOverrides): PreviewExperience;
}

export function Studio({ application }: { application?: StudioApplication } = {}) {
  const mainId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const preferences = usePreferences();
  const prefs = application
    ? { ...preferences, locale: application.locale, setLanguage: application.setLocale }
    : preferences;
  const availableKeys = application ? [] : selectionKeys;
  const t = translate(prefs.locale);
  const [app, setApp] = useState<FixtureId | "owner">(application ? "owner" : "goudhan");
  const [selected, setSelected] = useState(() => {
    const preview = application?.build(application.locale, {}).preview;
    return preview?.ok ? Math.max(0, preview.pages[0].components.findIndex(({ key }) => editableFields[key]?.length)) : 0;
  });
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [history, setHistory] = useState(() => ({
    goudhan: createHistory<PropertyOverrides>({}), topicwise: createHistory<PropertyOverrides>({}),
    directory: createHistory<PropertyOverrides>({}), owner: createHistory<PropertyOverrides>({})
  }));
  const [revision, setRevision] = useState(0);
  const [modal, setModal] = useState<StudioView | null>(null);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLElement | null>(null);
  const lastFocused = useRef<HTMLElement | null>(null);
  const restore = useRef<"trigger" | "heading" | null>(null);
  const [focusRevision, requestFocus] = useState(0);

  function openModal(view: StudioView, source = document.activeElement) {
    if (!modal && source instanceof HTMLElement) trigger.current = source;
    setModal(view);
  }
  function closeModal(destination: "trigger" | "heading" = "trigger") {
    restore.current = destination;
    setModal(null);
    requestFocus((step) => step + 1);
  }
  useLayoutEffect(() => {
    if (modal || !restore.current) return;
    const target = restore.current === "trigger" && canFocus(trigger.current) ? trigger.current : heading.current;
    restore.current = null;
    trigger.current = null;
    target?.focus({ preventScroll: true });
  }, [modal, focusRevision]);

  useEffect(() => {
    const desktop = matchMedia("(min-width: 1200px)");
    const tablet = matchMedia("(min-width: 768px)");
    let frame = 0;
    const handle = () => {
      if (desktop.matches && (modal === "navigation" || modal === "inspector")) {
        restore.current = "heading";
        setModal(null);
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const active = document.activeElement;
        const previous = lastFocused.current;
        if (!modal && previous && !canFocus(previous) && (active === document.body || active === previous)) {
          heading.current?.focus({ preventScroll: true });
        }
      });
    };
    desktop.addEventListener("change", handle);
    tablet.addEventListener("change", handle);
    return () => {
      cancelAnimationFrame(frame);
      desktop.removeEventListener("change", handle);
      tablet.removeEventListener("change", handle);
    };
  }, [modal]);

  const experience = (edits: PropertyOverrides) => app === "owner"
    ? application?.build(prefs.locale, edits)
    : buildFixture(app, prefs.locale, edits);
  const fixture = experience(history[app].present);
  if (!fixture) return <div className="vu-design"><p role="alert">{t("unavailable")}</p></div>;
  const page = fixture.preview.ok ? fixture.preview.pages[0] : undefined;

  function selectApp(id: FixtureId) {
    setApp(id);
    setSelected(0);
    closeModal("heading");
  }
  function editProperty(field: string, value: unknown): boolean {
    const component = page?.components[selected];
    if (!component) return false;
    const schema = registry.components.get(component.key)?.props;
    if (!schema) return false;
    const edit = validatePropertyEdit({ index: selected, key: component.key }, schema,
      editableFields[component.key] ?? [], component.props, field, value);
    if (!edit) return false;
    const next = applyPropertyEdit(history[app].present, edit);
    if (!experience(next)?.preview.ok) return false;
    setHistory((current) => ({ ...current, [app]: recordChange(current[app], next) }));
    return true;
  }
  function moveHistory(move: typeof undoChange<PropertyOverrides>) {
    setHistory((current) => ({ ...current, [app]: move(current[app]) }));
    setRevision((step) => step + 1);
  }
  const navigate = (
    <>
      {availableKeys.length > 0 && <nav className="engine-app-nav" aria-label={t("applications")}>
        <h2>{t("applications")}</h2>
        {availableKeys.map((id) => {
          const Icon = fixtureViews[id].presentation.layout === "editorial" ? Package : BookOpen;
          return (
            <Button key={id} aria-pressed={id === app} onClick={() => selectApp(id)}>
              <span className="engine-nav-icon" data-layout={fixtureViews[id].presentation.layout}><Icon size={18} aria-hidden="true" /></span>
              <span><b>{fixtureViews[id].name}</b><small>{t(fixtureViews[id].type)}</small></span>
              {id === app && <ChevronRight className="engine-nav-arrow" size={17} aria-hidden="true" />}
            </Button>
          );
        })}
      </nav>}
      <section className="engine-lib" aria-label={t("components")}>
        <h2>{t("components")}</h2>
        {page?.components.map((component, index) => (
          <Button key={index} aria-pressed={index === selected} onClick={() => {
            setSelected(index);
            setModal((open) => open === "navigation" ? "inspector" : open);
          }}><Layers3 size={16} aria-hidden="true" /><span>{componentLabel(component.key, t)}</span></Button>
        ))}
      </section>
    </>
  );
  const inspector = <PropertyInspector key={`${app}-${selected}-${prefs.locale}`} fixture={fixture} selected={selected}
    revision={revision} t={t} commit={editProperty} />;
  const commands = [
    ...availableKeys.map((id) => ({ label: fixtureViews[id].name, run: () => selectApp(id) })),
    ...sizes.map(([size]) => ({ label: t(size), run: () => setViewport(size) })),
    ...(["light", "dark", "system"] as const).map((mode) => ({
      label: `${t("theme")} · ${t(mode)}`, run: () => prefs.setTheme(mode)
    }))
  ].filter((command) => command.label.toLocaleLowerCase(prefs.locale).includes(query.trim().toLocaleLowerCase(prefs.locale)));
  const openCommands = (source?: HTMLElement) => { setQuery(""); openModal("commands", source); };
  function handleShortcut(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openCommands();
    }
  }

  return (
    <div className="vu-design engine-studio" data-mode={prefs.mode} lang={prefs.locale} dir="ltr" onKeyDown={handleShortcut}
      onFocusCapture={(event) => { if (event.target instanceof HTMLElement) lastFocused.current = event.target; }}>
      <a className="engine-skip" href={`#${mainId}`}>{t("skip")}</a>
      <header className="engine-header">
        <div className="engine-brand">
          <Button className="engine-menu" aria-label={t("menu")} onClick={(event) => openModal("navigation", event.currentTarget)}><Menu size={21} aria-hidden="true" /></Button>
          <span className="engine-brand-mark"><Layers3 size={22} strokeWidth={1.7} aria-hidden="true" /></span>
          <strong>VoiceUp <span>Engine</span></strong>
        </div>
        <div className="engine-header-controls">
          <Button className="engine-command" aria-label={t("commands")} onClick={(event) => openCommands(event.currentTarget)}>
            <Search size={17} aria-hidden="true" /><span>{t("commands")}</span><kbd aria-hidden="true"><Command size={11} /> K</kbd>
          </Button>
          <label className="engine-control-label engine-theme" title={t("theme")}>
            <SunMoon size={17} aria-hidden="true" />
            <select aria-label={t("theme")} value={prefs.preferred} onChange={(event) => prefs.setTheme(themeSetting(event.target.value))}>
              <option value="system">{t("system")}</option><option value="light">{t("light")}</option><option value="dark">{t("dark")}</option>
            </select>
          </label>
          <label className="engine-control-label">
            <select aria-label={t("language")} value={prefs.locale} onChange={(event) => {
              if (isLocale(event.target.value)) prefs.setLanguage(event.target.value);
            }}>{localeOptions.map(([value, label]) => <option key={value} lang={value} value={value}>{label}</option>)}</select>
          </label>
        </div>
      </header>

      <div className="engine-workspace">
        <aside className="engine-sidebar">{navigate}</aside>
        <main className="engine-main" id={mainId} tabIndex={-1}>
          <header className="engine-work-title">
            <div className="engine-crumb"><span>{t("workspace")}</span><ChevronRight size={14} aria-hidden="true" /><b>{fixture.name}</b></div>
            <h1 tabIndex={-1} ref={heading}>{t("studio")}</h1>
            <p>{t("studioHelp")}</p>
          </header>
          <div className="engine-canvas-toolbar">
            <h2>{t("canvas")}</h2>
            <div className="engine-canvas-actions">
              <div className="engine-history">
                <Button aria-label={t("undo")} disabled={!history[app].past.length} title={t("undo")}
                  onClick={() => moveHistory(undoChange)}><Undo2 size={17} aria-hidden="true" /></Button>
                <Button aria-label={t("redo")} disabled={!history[app].future.length} title={t("redo")}
                  onClick={() => moveHistory(redoChange)}><Redo2 size={17} aria-hidden="true" /></Button>
              </div>
              <div role="group" aria-label={t("viewport")} className="engine-devices">
                {sizes.map(([size, Icon]) => <Button key={size} aria-label={t(size)} title={t(size)} aria-pressed={viewport === size}
                  onClick={() => setViewport(size)}><Icon size={17} aria-hidden="true" /></Button>)}
              </div>
              <Button className="engine-inspector-trigger" aria-label={t("inspector")} onClick={(event) => openModal("inspector", event.currentTarget)}><PanelRight size={18} aria-hidden="true" /></Button>
            </div>
          </div>
          <Canvas fixture={fixture} locale={prefs.locale} mode={prefs.mode} viewport={viewport} selected={selected} t={t} />
        </main>
        <aside className="engine-inspector" aria-label={t("inspector")}>
          <h2>{t("inspector")}</h2>
          {inspector}
        </aside>
      </div>

      {modal && <Modal title={t(modal === "navigation" ? "workspace" : modal)} closeLabel={t("close")}
        onClose={() => closeModal()} view={modal} variant={modal === "commands" ? "dialog" : "drawer"}>
        {modal === "commands" ? <>
        <input className="engine-search" data-dialog-initial value={query} aria-label={t("search")} placeholder={t("search")}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && commands.length) {
              closeModal();
              commands[0].run();
            }
          }} />
        <div className="engine-command-list">
          {commands.map(({ label, run }) => <Button key={label} onClick={() => { closeModal(); run(); }}>
            {label}<ArrowUpRight size={16} aria-hidden="true" />
          </Button>)}
          {!commands.length && <p role="status">{t("noCommands")}</p>}
        </div>
        </> : modal === "navigation" ? navigate : inspector}
      </Modal>}
    </div>
  );
}
