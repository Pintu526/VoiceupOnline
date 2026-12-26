import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import en from "./locales/en.json";
import { campaignStudioEditorTranslations } from "./campaignStudioEditorTranslations";
import { campaignStudioFunctionalTranslations } from "./campaignStudioFunctionalTranslations";

export const supportedLanguages = ["en", "hi", "or"] as const;
export type Language = (typeof supportedLanguages)[number];

type TranslationTree = { [key: string]: string | TranslationTree };

// English is always here. Hindi and Odia are fetched when they are chosen, so that nobody downloads languages they do not read.
const translations: Partial<Record<Language, TranslationTree>> & { en: TranslationTree } = {
  en: { ...en, cp2Studio: campaignStudioEditorTranslations.en, cp2Functional: campaignStudioFunctionalTranslations.en }
};
const fetchLanguage = { hi: () => import("./locales/hi.json"), or: () => import("./locales/or.json") };
export async function loadLanguage(language: Language): Promise<void> {
  if (translations[language] || language === "en") return;
  const words = (await fetchLanguage[language]()).default as TranslationTree;
  translations[language] = { ...words, cp2Studio: campaignStudioEditorTranslations[language], cp2Functional: campaignStudioFunctionalTranslations[language] };
}
/** Before the first drawing: the reader's language is ready, or the page starts in English after three seconds. */
export async function readyLanguage(): Promise<void> {
  const language = readStoredLanguage();
  await Promise.race([loadLanguage(language).catch(() => undefined), new Promise((go) => setTimeout(go, 3000))]);
  if (translations[language]) document.documentElement.lang = language;
}
const languageStorageKey = "voiceup-language";

export interface TranslationContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string) => string;
}

export const TranslationContext = createContext<TranslationContextValue | null>(null);

function isSupportedLanguage(value: string | null): value is Language {
  return supportedLanguages.some((language) => language === value);
}

function readStoredLanguage(): Language {
  try {
    const storedLanguage = window.localStorage.getItem(languageStorageKey);
    return isSupportedLanguage(storedLanguage) ? storedLanguage : "en";
  } catch {
    return "en";
  }
}

let chosen: Language | undefined;

function findTranslation(tree: TranslationTree, key: string): string | undefined {
  const value = key.split(".").reduce<string | TranslationTree | undefined>((current, segment) => {
    if (!current || typeof current === "string") return undefined;
    return current[segment];
  }, tree);
  return typeof value === "string" ? value : undefined;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => { const stored = readStoredLanguage(); return translations[stored] ? stored : "en"; });

  // The choice is kept; if its words were not here in time, the page changes as soon as they arrive.
  useEffect(() => {
    const stored = readStoredLanguage();
    if (!translations[stored]) void loadLanguage(stored).then(() => { if (!chosen) setLanguageState(stored); }, () => undefined);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((nextLanguage: Language) => {
    const safeLanguage = isSupportedLanguage(nextLanguage) ? nextLanguage : "en";
    chosen = safeLanguage;
    if (translations[safeLanguage]) setLanguageState(safeLanguage);
    else void loadLanguage(safeLanguage).then(() => { if (chosen === safeLanguage) setLanguageState(safeLanguage); }, () => undefined);
    try {
      window.localStorage.setItem(languageStorageKey, safeLanguage);
    } catch {
      // Language selection remains available in memory when storage is unavailable.
    }
  }, []);

  const t = useCallback(
    (key: string) =>
      findTranslation(translations[language] ?? translations.en, key) ??
      findTranslation(translations.en, key) ??
      key,
    [language]
  );

  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);

  return <TranslationContext.Provider value={value}>{children}</TranslationContext.Provider>;
}
