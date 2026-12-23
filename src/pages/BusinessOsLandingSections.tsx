import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BellRing,
  Bot,
  BriefcaseBusiness,
  Building2,
  ChartNoAxesCombined,
  ChevronDown,
  CircleDollarSign,
  FileCheck2,
  FileStack,
  Fingerprint,
  FolderOpen,
  Globe2,
  HandCoins,
  Languages,
  Megaphone,
  Network,
  Pause,
  PlugZap,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UsersRound,
  Workflow,
  type LucideIcon
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
import type { BusinessOsApplicationStatus } from "../components/ApplicationStatusCard";
import type { MarketingApplicationKey } from "./marketingApplications";
import { useTranslation } from "../i18n";
import { civicInkText } from "./civicInkCopy";

type Translate = (key: string) => string;

interface BusinessOsApplication {
  key: MarketingApplicationKey;
  name: string;
  description: string;
  status: BusinessOsApplicationStatus;
  statusDisplay: string;
  enabled: boolean;
  hasDetailPage?: false;
  icon: LucideIcon;
}

const lifecycleStages = [
  { key: "organise", icon: UsersRound, items: ["teams", "roles", "coordinatorNetwork", "organizationSetup"] },
  { key: "plan", icon: BriefcaseBusiness, items: ["campaigns", "projects", "events", "missions", "aiPlanning"] },
  { key: "act", icon: Megaphone, items: ["execute", "volunteers", "tasks", "mobileWorkforce", "offlineOperations"] },
  { key: "fund", icon: HandCoins, items: ["donations", "membership", "marketplace", "commerce", "subscriptions"] },
  { key: "prove", icon: FileCheck2, items: ["transparency", "evidence", "reports", "analytics", "auditTrail"] },
  { key: "grow", icon: ChartNoAxesCombined, items: ["crm", "referrals", "recognition", "rewards", "communication", "aiInsights"] }
] as const;

const heroFeatures: Array<{ key: string; icon: LucideIcon }> = [
  { key: "applications", icon: BriefcaseBusiness },
  { key: "ai", icon: Sparkles },
  { key: "enterprise", icon: ShieldCheck },
  { key: "modular", icon: Network }
];

const platformServices: Array<{ key: string; icon: LucideIcon }> = [
  { key: "aiCopilot", icon: Bot },
  { key: "identity", icon: Fingerprint },
  { key: "notifications", icon: BellRing },
  { key: "reports", icon: FileStack },
  { key: "analytics", icon: ChartNoAxesCombined },
  { key: "payments", icon: CircleDollarSign },
  { key: "localization", icon: Languages },
  { key: "integrations", icon: PlugZap },
  { key: "automation", icon: Workflow },
  { key: "documents", icon: FolderOpen },
  { key: "media", icon: Globe2 },
  { key: "audit", icon: BadgeCheck }
];

/** Capabilities shown on the page that are not generally available yet. Remove an entry when it is released. */
const capabilityStatus: Partial<Record<string, "COMING SOON" | "IN PROGRESS">> = {
  "plan.projects": "COMING SOON",
  "plan.missions": "COMING SOON",
  "plan.aiPlanning": "COMING SOON",
  "act.mobileWorkforce": "COMING SOON",
  "fund.donations": "COMING SOON",
  "fund.membership": "COMING SOON",
  "fund.marketplace": "COMING SOON",
  "fund.commerce": "COMING SOON",
  "grow.rewards": "IN PROGRESS",
  "grow.aiInsights": "IN PROGRESS",
  "services.aiCopilot": "IN PROGRESS",
  "services.notifications": "IN PROGRESS",
  "services.payments": "COMING SOON",
  "services.integrations": "IN PROGRESS",
  "services.automation": "IN PROGRESS",
  "services.media": "IN PROGRESS"
};

function CapabilityStatus({ id, t }: { id: string; t: Translate }) {
  const status = capabilityStatus[id];
  return status ? <>{" "}<small className="business-capability-status">{t(`landing.saas.status.${status}`)}</small></> : null;
}

export function BusinessOsHeroCards({ t }: { t: Translate }) {
  const reduceMotion = useReducedMotion();
  return (
    <div className="business-os-hero-cards">
      {heroFeatures.map(({ key, icon: Icon }, index) => (
        <motion.article
          key={key}
          initial={reduceMotion ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12 + index * 0.06, duration: 0.42 }}
        >
          <Icon size={20} aria-hidden="true" />
          <strong>{t(`landing.businessOs.hero.cards.${key}.title`)}</strong>
          <p>{t(`landing.businessOs.hero.cards.${key}.description`)}</p>
        </motion.article>
      ))}
    </div>
  );
}

export function BusinessOsLifecycle({ t }: { t: Translate }) {
  const [activeStage, setActiveStage] = useState<(typeof lifecycleStages)[number]["key"] | null>("organise");

  return (
    <section className="business-os-section business-os-lifecycle" id="lifecycle" aria-labelledby="business-os-lifecycle-title">
      <div className="business-os-section-heading">
        <span>{t("landing.businessOs.lifecycle.eyebrow")}</span>
        <h2 id="business-os-lifecycle-title">{t("landing.businessOs.lifecycle.title")}</h2>
        <p>{t("landing.businessOs.lifecycle.subtitle")}</p>
      </div>
      <div className="business-os-lifecycle-flow">
        {lifecycleStages.map(({ key, icon: Icon, items }, index) => {
          const expanded = activeStage === key;
          return (
            <div className={`business-os-lifecycle-stage${expanded ? " is-active" : ""}`} key={key}>
              <button type="button" aria-expanded={expanded} aria-controls={expanded ? `lifecycle-panel-${key}` : undefined} onClick={() => setActiveStage(expanded ? null : key)}>
                <span className="business-os-stage-index">{String(index + 1).padStart(2, "0")}</span>
                <span className="business-os-stage-icon"><Icon size={21} /></span>
                <strong>{t(`landing.businessOs.lifecycle.stages.${key}.title`)}</strong>
                <ChevronDown size={18} className="business-os-stage-chevron" />
              </button>
              <AnimatePresence initial={false}>
                {expanded && (
                  <motion.div
                    id={`lifecycle-panel-${key}`}
                    className="business-os-lifecycle-panel"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <div>
                      {items.map((item) => <span key={item}>{t(`landing.businessOs.lifecycle.stages.${key}.items.${item}`)}<CapabilityStatus id={`${key}.${item}`} t={t} /></span>)}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              {index < lifecycleStages.length - 1 && <span className="business-os-stage-arrow" aria-hidden="true"><ArrowDown size={18} /></span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function statusClass(status: BusinessOsApplicationStatus) {
  return status.toLowerCase().replace(/\s+/g, "-");
}

export function BusinessApplicationDirectory({
  applications,
  t, portfolio
}: {
  applications: BusinessOsApplication[];
  t: Translate;
  portfolio?: { title: string; description: string };
}) {
  const applicationEntries = applications.map((application) => ({
      ...application,
      displayName: application.key === "campaign" ? "CampaignOS" : application.name,
      detailHref: application.hasDetailPage === false ? "" : `/applications/${application.key}`
    }));
  const campaignEntry = applicationEntries.find((application) => application.key === "campaign");
  const directoryApplications = [
    ...(campaignEntry ? [campaignEntry] : []),
    ...applicationEntries.filter((application) => application.key !== "campaign")
  ];

  return (
    <section className="business-os-section business-application-directory" id="application-directory" aria-labelledby="business-application-directory-title">
      <div className="business-os-section-heading">
        {portfolio ? <h2 id="business-application-directory-title">{portfolio.title}</h2> : <>
          <span>{t("landing.businessOs.directory.eyebrow")}</span>
          <h2 id="business-application-directory-title">{t("landing.businessOs.directory.title")}</h2>
        </>}
        <p>{portfolio?.description ?? t("landing.businessOs.directory.subtitle")}</p>
      </div>
      <div className="business-application-directory-grid">
        {directoryApplications.map((application) => {
          const Icon = application.icon;
          const isCampaign = application.key === "campaign";
          return (
            <article className={`business-directory-card${isCampaign ? " is-featured" : ""}`} key={application.key}>
              <div className="business-directory-card-heading">
                <span className="business-directory-icon"><Icon size={23} /></span>
                <span className={`business-application-status status-${statusClass(application.status)}`}>{application.statusDisplay}</span>
              </div>
              <div>
                <h3>{application.displayName}</h3>
                <p>{application.description}</p>
              </div>
              <div className="business-directory-actions">
                {isCampaign && (
                  <a className="business-directory-primary" href="/CampaignOS">{t("landing.businessOs.directory.openWorkspace")} <ArrowUpRight size={15} /></a>
                )}
                {!isCampaign && application.detailHref && (
                  <a href={application.detailHref}>{t("landing.saas.actions.learnMore")}</a>
                )}
                {!application.detailHref && <span>{t("landing.businessOs.directory.noEntryYet")}</span>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

const CAROUSEL_INTERVAL_MS = 5000;

export function BusinessApplicationCarousel({
  applications,
  campaignImageUrl,
  t,
  onOrganise,
  onLearnMore,
  onStart
}: {
  applications: BusinessOsApplication[];
  campaignImageUrl: string;
  t: Translate;
  onOrganise: (applicationKey: MarketingApplicationKey) => void;
  onLearnMore: (applicationKey: MarketingApplicationKey) => void;
  onStart: (applicationKey: MarketingApplicationKey) => void;
}) {
  const { language } = useTranslation();
  const reduceMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [touching, setTouching] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const elapsed = useRef(0);
  const progress = useRef<HTMLSpanElement>(null);
  const slideTabs = useRef<Array<HTMLButtonElement | null>>([]);
  const application = applications[activeIndex] ?? applications[0];

  function resetProgress() {
    elapsed.current = 0;
    if (progress.current) progress.current.style.transform = "scaleX(0)";
  }

  function move(direction: number) {
    if (applications.length < 2) return;
    resetProgress();
    setActiveIndex((current) => (current + direction + applications.length) % applications.length);
  }

  const playing = !reduceMotion && !userPaused && !hovered && !focused && !touching && applications.length > 1;

  useEffect(() => {
    if (reduceMotion) resetProgress();
    if (!playing) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(tick);

    function tick(now: number) {
      elapsed.current += Math.max(0, now - previous);
      previous = now;
      if (elapsed.current >= CAROUSEL_INTERVAL_MS) {
        move(1);
        return;
      }
      if (progress.current) {
        progress.current.style.transform = "scaleX(" + elapsed.current / CAROUSEL_INTERVAL_MS + ")";
      }
      frame = requestAnimationFrame(tick);
    }

    return () => cancelAnimationFrame(frame);
  }, [playing, activeIndex, applications.length, reduceMotion]);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      move(1);
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      move(-1);
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = applications.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (activeIndex + 1) % applications.length; break;
      case "ArrowLeft": next = (activeIndex + last) % applications.length; break;
      case "Home": next = 0; break;
      case "End": next = last; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    resetProgress();
    setActiveIndex(next);
    slideTabs.current[next]?.focus();
  }

  function handleTouchStart(event: TouchEvent<HTMLElement>) {
    touchStartX.current = event.touches[0]?.clientX ?? null;
    setTouching(true);
  }

  function handleTouchEnd(event: TouchEvent<HTMLElement>) {
    const startX = touchStartX.current;
    const endX = event.changedTouches[0]?.clientX;
    touchStartX.current = null;
    if (startX !== null && endX !== undefined && Math.abs(startX - endX) > 42) move(startX > endX ? 1 : -1);
    setTouching(false);
  }

  if (!application) return null;
  const Icon = application.icon;

  return (
    <section className="business-os-section business-application-carousel" id="applications" aria-labelledby="business-applications-title">
      <div className="business-os-section-heading">
        <span>{t("landing.businessOs.carousel.eyebrow")}</span>
        <h2 id="business-applications-title">{t("landing.businessOs.carousel.title")}</h2>
        <p>{t("landing.businessOs.carousel.subtitle")}</p>
      </div>
      <div
        className="business-application-carousel-shell"
        role="region"
        aria-roledescription="carousel"
        aria-live={playing ? "off" : "polite"}
        aria-label={t("landing.businessOs.carousel.title")}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocusCapture={() => setFocused(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => {
          touchStartX.current = null;
          setTouching(false);
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.article
            className="business-application-card"
            key={application.key}
            id="business-application-slide"
            role="tabpanel"
            aria-labelledby={`business-application-tab-${application.key}`}
            initial={reduceMotion ? false : { opacity: 0, x: 28 }}
            animate={{ opacity: 1, x: 0 }}
            exit={reduceMotion ? undefined : { opacity: 0, x: -28 }}
            transition={{ duration: reduceMotion ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className={`business-application-image business-application-image--${application.key}`} role="img" aria-label={`${application.name} ${t("landing.businessOs.carousel.illustration")}`}>
              {application.key === "campaign" ? <img src={campaignImageUrl} alt="" /> : <Icon size={86} aria-hidden="true" />}
              <span className="business-application-orbit orbit-one" />
              <span className="business-application-orbit orbit-two" />
              <span className="business-application-image-label"><Building2 size={16} /> VoiceUp OS</span>
            </div>
            <div className="business-application-copy">
              <span className={`business-application-status status-${statusClass(application.status)}`}>{application.statusDisplay}</span>
              <span className="business-application-count">{String(activeIndex + 1).padStart(2, "0")} / {String(applications.length).padStart(2, "0")}</span>
              <h3>{application.name}</h3>
              <p>{application.description}</p>
              <div className="business-application-actions">
                <button type="button" className="secondary-button" onClick={() => onOrganise(application.key)}>{t("landing.businessOs.carousel.actions.organise")}</button>
                <button type="button" className="secondary-button" onClick={() => onLearnMore(application.key)}>{t("landing.businessOs.carousel.actions.learnMore")}</button>
                <button type="button" className="primary-button" disabled={!application.enabled} onClick={() => onStart(application.key)}>{t("landing.businessOs.carousel.actions.start")}</button>
              </div>
            </div>
          </motion.article>
        </AnimatePresence>
        <div className="business-application-controls">
          <button type="button" className="icon-button" onClick={() => move(-1)} aria-label={t("landing.businessOs.carousel.previous")}><ArrowLeft size={18} /></button>
          <div className="business-application-dots" role="tablist" aria-label={t("landing.businessOs.carousel.navigation")} onKeyDown={handleTabKeyDown}>
            {applications.map((item, index) => (
              <button
                key={item.key}
                ref={(button) => { slideTabs.current[index] = button; }}
                id={`business-application-tab-${item.key}`}
                type="button"
                role="tab"
                tabIndex={index === activeIndex ? 0 : -1}
                aria-controls="business-application-slide"
                aria-selected={index === activeIndex}
                aria-label={item.name}
                onClick={() => { resetProgress(); setActiveIndex(index); }}
              />
            ))}
          </div>
          <button type="button" className="icon-button" onClick={() => move(1)} aria-label={t("landing.businessOs.carousel.next")}><ArrowRight size={18} /></button>
        </div>
      </div>
      {!reduceMotion && applications.length > 1 && (
        <div className="civic-carousel-bar">
            <button type="button" className="secondary-button civic-carousel-toggle" onClick={() => setUserPaused((current) => !current)}>
              {userPaused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
              {civicInkText(language, userPaused ? "playCarousel" : "pauseCarousel")}
            </button>
          <span className="civic-carousel-progress" aria-hidden="true">
            <span ref={progress} />
          </span>
        </div>
      )}
    </section>
  );
}

export function SharedPlatformServices({ t }: { t: Translate }) {
  const reduceMotion = useReducedMotion();
  return (
    <section className="business-os-section business-platform-services" id="services" aria-labelledby="business-platform-services-title">
      <div className="business-os-section-heading">
        <span>{t("landing.businessOs.services.eyebrow")}</span>
        <h2 id="business-platform-services-title">{t("landing.businessOs.services.title")}</h2>
        <p>{t("landing.businessOs.services.subtitle")}</p>
      </div>
      <div className="business-platform-service-grid">
        {platformServices.map(({ key, icon: Icon }, index) => (
          <motion.article key={key} initial={reduceMotion ? false : { opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.35 }} transition={{ delay: (index % 4) * 0.04 }}>
            <span><Icon size={20} /></span>
            <div>
              <strong>{t(`landing.businessOs.services.items.${key}`)}</strong>
              <CapabilityStatus id={`services.${key}`} t={t} />
            </div>
          </motion.article>
        ))}
      </div>
      <div className="business-platform-foundation" aria-label={t("landing.businessOs.services.foundation") }>
        <RefreshCw size={18} />
        <span>{t("landing.businessOs.services.foundation")}</span>
      </div>
    </section>
  );
}
