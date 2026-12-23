import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  ArrowRight,
  BriefcaseBusiness,
  ChevronDown,
  Landmark,
  Megaphone,
  Moon,
  Smartphone,
  Sparkles,
  ShoppingBasket,
  Sun,
  GraduationCap,
  WalletCards
} from "lucide-react";
import heroImage from "../assets/voiceup-global-hero.jpg";
import { civicInkText } from "./civicInkCopy";
import { scrollToTopSafely } from "./civicInkUtils";
import { LanguageSwitcher, useTranslation } from "../i18n";
import {
  OnboardingWizard,
  type OnboardingCompletionPayload,
  type OnboardingCompletionResult
} from "./OnboardingWizard";
import { MarketingApplicationGateways } from "./MarketingGateways";
import { voiceUpProducts } from "./voiceUpProducts";
import { marketingApplicationDefinitions, resolveMarketingApplicationPath, type MarketingApplicationKey } from "./marketingApplications";
import {
  BusinessApplicationDirectory,
  BusinessApplicationCarousel,
  BusinessOsHeroCards,
  BusinessOsLifecycle,
  SharedPlatformServices
} from "./BusinessOsLandingSections";

interface MarketingHomePageProps {
  theme: "light" | "dark";
  setTheme: Dispatch<SetStateAction<"light" | "dark">>;
  onboardingOpen: boolean;
  onOpenOnboarding: () => void;
  onCloseOnboarding: () => void;
  onCompleteOnboarding: (payload: OnboardingCompletionPayload) => OnboardingCompletionResult | Promise<OnboardingCompletionResult>;
}

type LandingView = "landing" | "applications" | "application-detail" | "application-act" | "application-team";

const appIcons: Record<MarketingApplicationKey, typeof Megaphone> = {
  voiceup: Sparkles,
  campaign: Megaphone,
  topicwise: BriefcaseBusiness,
  goudhan: WalletCards,
  panditOnline: Landmark,
  teachToday: GraduationCap,
  homeNurseHub: Smartphone,
  cateringHub: ShoppingBasket
};

function getLandingViewFromPath(pathname: string): LandingView {
  if (pathname === "/applications" || pathname === "/applications/") return "applications";
  if (/^\/applications\/[^/]+\/act\/?$/.test(pathname)) return "application-act";
  if (/^\/applications\/[^/]+\/team\/?$/.test(pathname)) return "application-team";
  if (/^\/applications\/[^/]+\/?$/.test(pathname)) return "application-detail";
  return "landing";
}

function getApplicationKeyFromPath(pathname: string): MarketingApplicationKey | undefined {
  const result = resolveMarketingApplicationPath(pathname);
  return result.kind === "available" ? result.application.key : undefined;
}

/** Paths that render this page on purpose. Anything else reached it as an unknown address. */
function isKnownLandingPath(pathname: string) {
  return /^\/(?:index\.html|start\/?|app(?:\/.*)?)?$/.test(pathname);
}

const landingThemeControlVisible: boolean = false;

interface HeaderMenuLink {
  key: string;
  href: string;
  label: string;
}

function HeaderMenu({ id, className = "", label, links }: {
  id: string;
  className?: string;
  label: string;
  links: readonly HeaderMenuLink[];
}) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const closeOnOutside = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutside);
    return () => document.removeEventListener("mousedown", closeOnOutside);
  }, []);

  return (
    <div
      className={`landing-signin-menu ${className}`.trim()}
      ref={menuRef}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        type="button"
        className="landing-signin-trigger"
        ref={triggerRef}
        aria-controls={id}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {label} <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="landing-signin-dropdown" id={id}>
          {links.map((link) => (
            <a key={link.key} href={link.href} onClick={() => setOpen(false)}>
              {link.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function MarketingHomePage({
  theme,
  setTheme,
  onboardingOpen,
  onOpenOnboarding,
  onCloseOnboarding,
  onCompleteOnboarding
}: MarketingHomePageProps) {
  const { language, t } = useTranslation();
  const isVoiceUpHome = window.location.pathname === "/";
  const [showBackToTop, setShowBackToTop] = useState(false);
  const mainTargetRef = useRef<HTMLElement | null>(null);
  const focusMainOnRender = useRef(false);
  const reduceMotion = useReducedMotion();
  const [landingView, setLandingView] = useState<LandingView>(() => getLandingViewFromPath(window.location.pathname));
  const [activeApplicationKey, setActiveApplicationKey] = useState<MarketingApplicationKey | undefined>(() => getApplicationKeyFromPath(window.location.pathname));

  const signInEntries = [
    { key: "account", href: "/login", label: civicInkText(language, "accountSignIn") },
    { key: "platformAdmin", href: "/admin", label: t("landing.signIn.platformAdmin") }
  ] as const;

  function navigateLanding(targetPath: string, view: LandingView, applicationKey?: MarketingApplicationKey) {
    window.history.pushState({}, "", targetPath);
    focusMainOnRender.current = true;
    setLandingView(view);
    if (applicationKey) setActiveApplicationKey(applicationKey);
    scrollToTopSafely();
  }

  useLayoutEffect(() => {
    if (!focusMainOnRender.current) return;
    focusMainOnRender.current = false;
    mainTargetRef.current?.focus({ preventScroll: true });
  }, [activeApplicationKey, landingView]);

  useEffect(() => {
    const onPopState = () => {
      focusMainOnRender.current = true;
      const view = getLandingViewFromPath(window.location.pathname);
      setLandingView(view);
      setActiveApplicationKey(getApplicationKeyFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const handleScroll = () => setShowBackToTop(window.scrollY > 260);
    window.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  function trackLandingAction(eventName: string, context: string) {
    if (typeof window !== "undefined" && window.va) {
      window.va(eventName, {
        context,
        page: "landing",
        language
      });
    }
  }

  function organizeApplication(applicationKey: MarketingApplicationKey) {
    trackLandingAction("landing_organize_clicked", `application_carousel_${applicationKey}`);
    navigateLanding(`/applications/${applicationKey}/team`, "application-team", applicationKey);
  }

  function startApplication(applicationKey: MarketingApplicationKey) {
    trackLandingAction("landing_start_clicked", `application_carousel_${applicationKey}`);
    navigateLanding(`/applications/${applicationKey}/act`, "application-act", applicationKey);
  }

  function scrollToApplication(applicationKey: string, context: string) {
    trackLandingAction("landing_application_learn_more_clicked", context);
    const targetKey = applicationKey as MarketingApplicationKey;
    navigateLanding(`/applications/${targetKey}`, "application-detail", targetKey);
  }

  function openCampaignAdminLogin(campaignSlug: string, openCoordinatorTab: boolean) {
    const normalizedSlug = campaignSlug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!normalizedSlug) return;
    const suffix = openCoordinatorTab ? "?tab=coordinators" : "";
    window.location.assign(`/admin/${normalizedSlug}${suffix}`);
  }

  const businessOsApplications = marketingApplicationDefinitions.map((application) => ({
    ...application,
    icon: appIcons[application.key],
    name: application.directoryCopy?.name ?? t(`landing.saas.apps.${application.key}.name`),
    description: t(application.directoryCopy?.descriptionKey ?? `landing.saas.apps.${application.key}.description`),
    statusDisplay: application.key === "voiceup"
      ? t("landing.saas.status.platform")
      : t(`landing.saas.status.${application.status}`),
    highlights: [1, 2, 3, 4]
      .map((index) => {
        const key = `landing.saas.apps.${application.key}.highlights.${index}`;
        const value = t(key);
        return value && value !== key ? value : "";
      })
      .filter(Boolean)
  }));

  const landingApplications = businessOsApplications.filter((application) => application.key !== "voiceup");
  const routeResolution = resolveMarketingApplicationPath(window.location.pathname);
  const productApplicationKeys = voiceUpProducts.map((product) => product.applicationKey);
  const featuredProducts = voiceUpProducts.filter((product) => product.featured);

  const publicHeader = (
    <header className="global-nav">
      <a className="global-brand" href="/" aria-label={t("landing.nav.homeAria")}>
        <span className="brand-mark">
          <Megaphone size={24} />
        </span>
        <span>
          <strong>VoiceUp</strong>
          <small>{t("landing.saas.hero.title")}</small>
        </span>
      </a>
      <nav className="global-nav-links" aria-label={t("landing.nav.sectionsAria")}>
        <HeaderMenu
          id="landing-product-links"
          className="landing-products-menu"
          label={civicInkText(language, "products")}
          links={voiceUpProducts.map((product) => ({ key: product.key, href: product.href(language), label: product.name }))}
        />
        <a href="/applications">{t("landing.saas.applications.title")}</a>
      </nav>
      <div className="button-row">
        <LanguageSwitcher />
        {/* The public landing pages have no dark styles yet, so the control is hidden here only.
            Theme state, saved preference and the control on other pages are unchanged. */}
        {landingThemeControlVisible && (
          <button
            className="secondary-button icon-button"
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label={t("landing.nav.toggleTheme")}
            title={t("landing.nav.toggleTheme")}
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        )}
        <HeaderMenu id="landing-signin-links" label={t("landing.signIn.title")} links={signInEntries} />
      </div>
    </header>
  );

  if (landingView !== "landing") {
    return (
      <main className="marketing-home global-landing civic-ink-home">
        <a className="civic-skip" href="#landing-main">{civicInkText(language, "skip")}</a>
        {publicHeader}
        <section id="landing-main" tabIndex={-1} ref={mainTargetRef} className="civic-main-target">
        {landingView !== "applications" && (routeResolution.kind === "unavailable" || routeResolution.kind === "not-found") ? (
          <div className="landing-gateway-surface" role="status">
            <h1>{routeResolution.kind === "unavailable" ? `${routeResolution.application.directoryCopy?.name ?? routeResolution.application.key} — ${t("landing.saas.status.COMING SOON")}` : civicInkText(language, "applicationNotFound")}</h1>
            <a href="/applications">{t("landing.gateways.backToSelector")}</a>
          </div>
        ) : <MarketingApplicationGateways
          page={landingView === "applications" ? "applications" : landingView}
          applications={businessOsApplications}
          activeApplicationKey={activeApplicationKey}
          onBackToLanding={() => navigateLanding("/", "landing")}
          onBackToApplications={() => navigateLanding("/applications", "applications", activeApplicationKey)}
          onOpenApplicationDetail={(applicationKey) => navigateLanding(`/applications/${applicationKey}`, "application-detail", applicationKey)}
          onOpenActGateway={(applicationKey) => navigateLanding(`/applications/${applicationKey}/act`, "application-act", applicationKey)}
          onOpenTeamGateway={(applicationKey) => navigateLanding(`/applications/${applicationKey}/team`, "application-team", applicationKey)}
          onCampaignAdminLogin={openCampaignAdminLogin}
          onStartFreeTrial={() => window.location.assign("/start")}
          t={t}
          heroImageUrl={heroImage}
        />}
        </section>
        <button
          type="button"
          className={`back-to-top-button ${showBackToTop ? "is-visible" : ""}`}
          onClick={scrollToTopSafely}
          aria-label={t("landing.gateways.backToTop")}
        >
          ↑
        </button>
      </main>
    );
  }

  return (
    <main className="marketing-home global-landing civic-ink-home">
      <a className="civic-skip" href="#top">{civicInkText(language, "skip")}</a>
      {publicHeader}
      {!isKnownLandingPath(window.location.pathname) && (
        <p className="civic-not-found" role="status">{civicInkText(language, "pageNotFound")}</p>
      )}

      <section className="global-hero business-os-hero" id="top" tabIndex={-1} ref={mainTargetRef}>
        <div className="business-os-hero-ambient" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <motion.div
          className="global-hero-content"
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        >
          <span className="eyebrow">{t("landing.businessOs.hero.eyebrow")}</span>
          <h1>{t("landing.businessOs.hero.title")}</h1>
          <p className="business-os-hero-tagline">{t("landing.businessOs.hero.tagline")}</p>
          <p className="business-os-hero-description">{t("landing.businessOs.hero.description")}</p>
          <div className="business-os-hero-lines">
            <span>{t("landing.businessOs.hero.lines.organise")}</span>
            <span>{t("landing.businessOs.hero.lines.launch")}</span>
            <span>{t("landing.businessOs.hero.lines.operate")}</span>
            <span>{t("landing.businessOs.hero.lines.impact")}</span>
          </div>
          <div className="business-os-hero-actions" aria-label={t("landing.businessOs.directory.entryPoints")}>
            {featuredProducts.slice(0, 1).map((product) => (
              <a key={product.key} className="business-os-hero-primary" href={product.href(language)}>
                {product.openLabel[language]} <ArrowRight size={17} aria-hidden="true" />
              </a>
            ))}
            {isVoiceUpHome ? featuredProducts.slice(1).map((product) => (
              <a key={product.key} href={`#${product.sectionId}`}>{product.name} <ArrowRight size={17} aria-hidden="true" /></a>
            )) : <a href="/applications">{t("landing.businessOs.directory.exploreApplications")}</a>}
          </div>
          <BusinessOsHeroCards t={t} />
        </motion.div>
      </section>

      {isVoiceUpHome ? <div className="business-os-product-hierarchy" aria-label="VoiceUp Business OS">
        {voiceUpProducts.map((product) => (
          <section key={product.key} id={product.sectionId} className="business-os-section business-os-product" aria-labelledby={`${product.sectionId}-title`}>
            <div className="business-os-section-heading">
              <h2 id={`${product.sectionId}-title`}>{product.name}</h2>
              {product.summaryKey && <p>{t(product.summaryKey)}</p>}
              <a href={product.href(language)}>{product.openLabel[language]} <ArrowRight size={17} aria-hidden="true" /></a>
              {product.start && <a href={product.start.href}>{t(product.start.labelKey)} <ArrowRight size={17} aria-hidden="true" /></a>}
            </div>
          </section>
        ))}
        <BusinessApplicationDirectory
          applications={landingApplications.filter(({ key }) => !productApplicationKeys.includes(key))}
          t={t}
          portfolio={{ title: t("landing.saas.applications.title"), description: civicInkText(language, "plannedApplications") }}
        />
      </div> : <>
        <BusinessApplicationDirectory applications={landingApplications} t={t} />
        <BusinessOsLifecycle t={t} />
        <BusinessApplicationCarousel
          applications={landingApplications.filter((application) => application.hasDetailPage !== false)}
          campaignImageUrl={heroImage}
          t={t}
          onOrganise={organizeApplication}
          onLearnMore={(applicationKey) => scrollToApplication(applicationKey, `application_carousel_${applicationKey}`)}
          onStart={startApplication}
        />
      </>}
      {isVoiceUpHome && <BusinessOsLifecycle t={t} />}
      <SharedPlatformServices t={t} />

      <footer className="marketing-footer global-footer">
        <a href="/privacy">{t("landing.footer.privacy")}</a>
        <a href="/terms">{t("landing.footer.terms")}</a>
        <a href="/refund">{t("landing.footer.refund")}</a>
        <a href="/data-deletion">{t("landing.footer.dataDeletion")}</a>
        <span>{t("landing.freeze.footerTagline")}</span>
      </footer>
      <OnboardingWizard
        open={onboardingOpen}
        onClose={onCloseOnboarding}
        onComplete={onCompleteOnboarding}
      />
      <button
        type="button"
        className={`back-to-top-button ${showBackToTop ? "is-visible" : ""}`}
        onClick={scrollToTopSafely}
        aria-label={t("landing.gateways.backToTop")}
      >
        ↑
      </button>
    </main>
  );
}
