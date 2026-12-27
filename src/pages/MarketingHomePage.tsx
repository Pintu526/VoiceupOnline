import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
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
import { isCreateCampaignPath } from "../utils/routing";
import { voiceUpProducts } from "./voiceUpProducts";
import { HomePage } from "./site/HomePage";
import { DirectoryPage } from "./site/DirectoryPage";
import { siteWord } from "./site/copy";
import { SiteFooter, SiteHeader } from "./site/SiteFrame";
import { marketingApplicationDefinitions, resolveMarketingApplicationPath, type MarketingApplicationKey } from "./marketingApplications";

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
  return /^\/(?:index\.html|app(?:\/.*)?)?$/.test(pathname) || isCreateCampaignPath(pathname);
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
        aria-controls={open ? id : undefined}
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
  onCloseOnboarding,
  onCompleteOnboarding
}: MarketingHomePageProps) {
  const { language, t } = useTranslation();
  const [showBackToTop, setShowBackToTop] = useState(false);
  const mainTargetRef = useRef<HTMLElement | null>(null);
  const focusMainOnRender = useRef(false);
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

  const routeResolution = resolveMarketingApplicationPath(window.location.pathname);
  const featuredProducts = voiceUpProducts.filter((product) => product.featured);

  const productsMenu = (
    <HeaderMenu
      id="landing-product-links"
      className="landing-products-menu"
      label={civicInkText(language, "products")}
      links={voiceUpProducts.map((product) => ({ key: product.key, href: product.href(language), label: product.name }))}
    />
  );
  const accountMenu = <HeaderMenu id="landing-signin-links" label={t("landing.signIn.title")} links={signInEntries} />;
  const publicHeader = (
    <SiteHeader
      links={<>{productsMenu}<a href="/applications" aria-current={landingView === "applications" ? "page" : undefined}>{siteWord(language, "applications")}</a></>}
      account={<>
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
        {accountMenu}
      </>}
    />
  );

  const gateways = (page: Exclude<LandingView, "landing">) => (
    <MarketingApplicationGateways
      page={page}
      applications={businessOsApplications}
      activeApplicationKey={activeApplicationKey}
      onBackToLanding={() => navigateLanding("/", "landing")}
      onBackToApplications={() => navigateLanding("/applications", "applications", activeApplicationKey)}
      onOpenApplicationDetail={(applicationKey) => navigateLanding(`/applications/${applicationKey}`, "application-detail", applicationKey)}
      onOpenActGateway={(applicationKey) => navigateLanding(`/applications/${applicationKey}/act`, "application-act", applicationKey)}
      onOpenTeamGateway={(applicationKey) => navigateLanding(`/applications/${applicationKey}/team`, "application-team", applicationKey)}
      onCampaignAdminLogin={openCampaignAdminLogin}
      onStartFreeTrial={() => window.location.assign("/campaignOS/create")}
      t={t}
      heroImageUrl={heroImage}
    />
  );

  if (landingView !== "landing") {
    return (
      <main className="marketing-home global-landing civic-ink-home st-page" id="main" data-product="os">
        {publicHeader}
        <section id="landing-main" tabIndex={-1} ref={mainTargetRef} className="civic-main-target">
        {landingView !== "applications" && (routeResolution.kind === "unavailable" || routeResolution.kind === "not-found") ? (
          <div className="landing-gateway-surface" role="status">
            <h1>{routeResolution.kind === "unavailable" ? `${routeResolution.application.directoryCopy?.name ?? routeResolution.application.key} — ${t("landing.saas.status.COMING SOON")}` : civicInkText(language, "applicationNotFound")}</h1>
            <a href="/applications">{t("landing.gateways.backToSelector")}</a>
          </div>
        ) : landingView === "applications" ? <DirectoryPage
          products={voiceUpProducts}
          applications={businessOsApplications}
          onOpen={(key) => navigateLanding(`/applications/${key}`, "application-detail", key as MarketingApplicationKey)}
          onTeam={() => navigateLanding("/applications/campaign/team", "application-team", "campaign")}
          tour={gateways("applications")}
        /> : gateways(landingView)}
        </section>
        <SiteFooter />        <button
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

  return <>
    {!isKnownLandingPath(window.location.pathname) && (
      <p className="civic-not-found" role="status">{civicInkText(language, "pageNotFound")}</p>
    )}
    <HomePage products={featuredProducts} menu={productsMenu} account={accountMenu} />
    <OnboardingWizard open={onboardingOpen} onClose={onCloseOnboarding} onComplete={onCompleteOnboarding} />
  </>;
}
