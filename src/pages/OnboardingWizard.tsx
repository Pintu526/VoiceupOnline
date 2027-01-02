import { CampaignAIContext } from "../components/CampaignAIUpload";
import { GoalNumberWords } from "../components/GoalNumberWords";
import {CampaignMedia,CampaignDownloads} from "../campaignStudio/CampaignMedia";
import {uploadMedia,previewBanner} from "../campaignStudio/mediaClient";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../businessOs/geography/IndiaAdministrativeHierarchy";
import { resolveTrialAuthorities, type TrialAuthorityChoice } from "../campaignStudio/trialAuthorities";
import { authorityWords } from "../authority/copy";
import { readTrialLetter, type TrialLetter } from "../authority/letter";
import { letterFits } from "../authority/letterLimits";
import { keepTrialLetter } from "../authority/keepTrialLetter";
import { stateName } from "../i18n/officialNames";
import { PreviewModes } from "../campaignStudio/PreviewModes";
import { TrialTemplatePicker } from "../campaignStudio/TrialTemplatePicker";
import { TrialAiBrief } from "../campaignStudio/TrialAiBrief";
import "./campaignBrief.css";
import { here, tell } from "../i18n/phrases";
import { countryChoices, deviceCountry } from "../onboarding/countries";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { civicInkText, onboardingMessage } from "./civicInkCopy";
import { trapTabKey } from "./civicInkUtils";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  Download,
  ExternalLink,
  Globe2,
  Loader2,
  Mail,
  QrCode,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X
} from "lucide-react";
import type { Campaign, Organization } from "../types";
import { downloadQrPosterSvg } from "../utils/referrals";
import { downloadQrPng } from "../utils/qr";
import { QrCodeGraphic } from "../components/QrCodeGraphic";
import { getCampaignAdminUrl, getCampaignPublicUrl } from "../utils/campaign";
import { normalizeOnboardingCompletionUrls } from "../onboardingF03";
import { createOnboardingOperationScope } from "../onboardingOperationScope";
import {
  reviewTrialCampaign,
  getOnboardingOtpPolicy,
  issueOnboardingEmailProof,
  requestCommunicationOtp,
  subscribeWorkspaceEditingContextInvalidation,
  verifyCommunicationOtp
} from "../backend";
import {
  ensureSupporterOtpSession,
  getSupporterAuthClient,
  getCurrentSupporterIdentity,
  requestSupporterEmailOtp,
  verifySupporterEmailOtp
} from "../supporterAuth";
import {
  DEFAULT_ONBOARDING_OTP_POLICY,
  getOnboardingOtpInputPolicy,
  isOnboardingOtpInputComplete,
  isOnboardingOtpChannelAvailable,
  selectOnboardingOtpChannel,
  sanitizeOnboardingOtpInput,
  type OnboardingOtpChannel,
  type OnboardingOtpPolicy
} from "../onboardingOtpPolicy";

const DRAFT_KEY = "voiceup-onboarding-tab-draft-v2";
const SESSION_KEY = "voiceup-onboarding-session-v1";
const EVENTS_KEY = "voiceup-onboarding-events-v1";
const OTP_RATE_KEY = "voiceup-onboarding-otp-rate-v1";
const OTP_RESEND_SECONDS = 30;
const OTP_RATE_WINDOW_MS = 10 * 60 * 1000;
const OTP_MAX_SENDS_PER_WINDOW = 4;
const OTP_MAX_VERIFY_ATTEMPTS = 5;

export interface OnboardingDraft {
  campaignName: string;
  campaignGoal: string;
  businessName: string;
  mobileNumber: string;
  email: string;
  language: string;
  country: string;
  /** The person chose the country. Without this it follows the device, also in a draft kept from an earlier visit. */
  countryChosen?: boolean;
  supporterGoal?: number;
  activeParticipantGoal?: number;
  trialState?: string;
  /** The older single choice. It is only cleared now; authorityChoice took its place. */
  officeId?: string;
  trialDistrict?: string;
  authorityChoice?: TrialAuthorityChoice;
  /** Kept as a draft in the new workspace. It is no part of the campaign and is not published. */
  letter?: TrialLetter;
  templateHint?: string;
}

export interface OnboardingAnalyticsEvent {
  id: string;
  name: string;
  createdAt: string;
  metadata: Record<string, string | number | boolean>;
}

export interface OnboardingTracking {
  deviceId: string;
  landingPath: string;
  referrer: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  referralCode: string;
  adClickId: string;
  browserLanguage: string;
  timezone: string;
  detectedCountry: string;
  screen: string;
  userAgent: string;
  touchDevice: boolean;
}

export interface OnboardingSession {
  userId: string;
  tenantId: string;
  workspaceId: string;
  campaignId: string;
  slug: string;
  mobileNumber: string;
  createdAt: string;
}

export interface OnboardingCompletionPayload extends OnboardingDraft {
  campaignMedia?: import("../campaignStudio/media").CampaignFile[];
  approval?: { confirmed: true; signature: string; expires: number };
  otpVerifiedAt: string;
  otpVerificationToken: string;
  otpChannel: OnboardingOtpChannel;
  tracking: OnboardingTracking;
  analyticsEvents: OnboardingAnalyticsEvent[];
  returningSession?: OnboardingSession;
}

export interface OnboardingCompletionResult {
  campaign: Campaign;
  organization: Organization;
  userId: string;
  tenantId: string;
  workspaceId: string;
  shareUrl: string;
  shortUrl: string;
  qrValue: string;
  trialEndsAt: string;
  restored: boolean;
}

interface OnboardingWizardProps {
  open: boolean;
  onClose: () => void;
  onComplete: (payload: OnboardingCompletionPayload) => OnboardingCompletionResult | Promise<OnboardingCompletionResult>;
}




const progressSteps = [
  "Brief",
  "Verify",
  "Trial",
  "AI",
  "Share",
  "Welcome"
];

function createEvent(
  name: string,
  metadata: Record<string, string | number | boolean> = {}
): OnboardingAnalyticsEvent {
  return {
    id: `evt-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    name,
    createdAt: new Date().toISOString(),
    metadata
  };
}

function getDefaultDraft(): OnboardingDraft {
  const browserLanguage = typeof navigator === "undefined" ? "en" : navigator.language || "en";
  return {
    campaignName: "",
    campaignGoal: "",
    businessName: "",
    mobileNumber: "",
    email: "",
    language: inferLanguage(browserLanguage),
    country: inferCountry(browserLanguage)
  };
}

function loadDraft(owner: string): OnboardingDraft {
  const fresh = getDefaultDraft();
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return fresh;
    const record = JSON.parse(raw);
    if (record?.owner !== owner || !record.draft) return fresh;
    const kept = record.draft;
    for (const key of ["campaignName", "campaignGoal", "businessName", "mobileNumber", "email", "language"] as const) {
      if (typeof kept[key] === "string") fresh[key] = kept[key];
    }
    if (kept.countryChosen === true && typeof kept.country === "string" && kept.country) {
      fresh.country = kept.country;
      fresh.countryChosen = true;
    }
    if (Number.isSafeInteger(kept.supporterGoal)) fresh.supporterGoal = kept.supporterGoal;
    if (Number.isSafeInteger(kept.activeParticipantGoal)) fresh.activeParticipantGoal = kept.activeParticipantGoal;
    if (["India","IN"].includes(fresh.country) && INDIA_STATE_AND_UNION_TERRITORY_NAMES.some(name => name === kept.trialState)) fresh.trialState = kept.trialState;
    if (typeof kept.templateHint === "string") fresh.templateHint = kept.templateHint;
    if (typeof kept.trialDistrict === "string" && resolveTrialAuthorities(fresh.country, fresh.trialState || "", kept.trialDistrict, {}, new Date())) fresh.trialDistrict = kept.trialDistrict;
    if (kept.authorityChoice && resolveTrialAuthorities(fresh.country, fresh.trialState || "", fresh.trialDistrict || "", kept.authorityChoice, new Date())) fresh.authorityChoice = kept.authorityChoice;
    fresh.letter = readTrialLetter(kept.letter);
  } catch { /* Continue with a blank form when storage is unavailable. */ }
  return fresh;
}

function hasBriefContent(d: OnboardingDraft) {
  return Boolean(d.campaignName || d.campaignGoal || d.businessName || d.mobileNumber || d.email || d.countryChosen || d.authorityChoice || d.letter || d.trialState || d.supporterGoal !== undefined || d.activeParticipantGoal !== undefined);
}

function captureTracking(): OnboardingTracking {
  if (typeof window === "undefined") {
    return {
      deviceId: "server",
      landingPath: "/",
      referrer: "",
      utmSource: "",
      utmMedium: "",
      utmCampaign: "",
      utmContent: "",
      utmTerm: "",
      referralCode: "",
      adClickId: "",
      browserLanguage: "en",
      timezone: "UTC",
      detectedCountry: "",
      screen: "",
      userAgent: "",
      touchDevice: false
    };
  }

  const params = new URLSearchParams(window.location.search);
  const browserLanguage = navigator.language || "en";
  return {
    deviceId: getOrCreateDeviceId(),
    landingPath: `${window.location.pathname}${window.location.search}`,
    referrer: document.referrer,
    utmSource: params.get("utm_source") ?? "",
    utmMedium: params.get("utm_medium") ?? "",
    utmCampaign: params.get("utm_campaign") ?? "",
    utmContent: params.get("utm_content") ?? "",
    utmTerm: params.get("utm_term") ?? "",
    referralCode: params.get("ref") ?? params.get("referral") ?? "",
    adClickId: params.get("gclid") ?? params.get("fbclid") ?? params.get("msclkid") ?? "",
    browserLanguage,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    detectedCountry: inferCountry(browserLanguage),
    screen: `${window.screen.width}x${window.screen.height}`,
    userAgent: navigator.userAgent,
    touchDevice: navigator.maxTouchPoints > 0
  };
}

function getOrCreateDeviceId(): string {
  const key = "voiceup-device-id";
  const next = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    window.localStorage.setItem(key, next);
  } catch { /* Optional local tracking must not block account creation. */ }
  return next;
}

function inferLanguage(language: string): string {
  const normalized = language.toLowerCase();
  if (normalized.startsWith("hi")) return "Hindi";
  if (normalized.startsWith("or")) return "Odia";
  return "English";
}

/** The country of this device. Empty when it cannot be told: then the person chooses, and nothing is assumed. */
const inferCountry = (language: string) => deviceCountry(Intl.DateTimeFormat().resolvedOptions().timeZone || "", language);

function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, "");
}

function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length <= 4) return value;
  return `${digits.slice(0, 2)}****${digits.slice(-2)}`;
}

function validateDraft(draft: OnboardingDraft, channel: OnboardingOtpChannel): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.campaignName.trim()) errors.campaignName = "Campaign name is required.";
  if (!draft.campaignGoal.trim()) errors.campaignGoal = "Campaign goal is required.";
  if (!draft.businessName.trim()) errors.businessName = "Business or organization name is required.";
  if ((channel !== "email" || draft.mobileNumber.trim()) && normalizePhone(draft.mobileNumber).replace(/\D/g, "").length < 7) {
    errors.mobileNumber = "Enter a valid mobile number.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) {
    errors.email = "A valid email is required for secure account creation.";
  }
  if (draft.letter && !letterFits(draft.letter)) errors.letter = "The letter is too long."; // the field itself says by how much
  if (!draft.language) errors.language = "Choose a language.";
  if (!draft.country) errors.country = "Choose a country.";
  return errors;
}

function loadSessions(): OnboardingSession[] {
  if (typeof window === "undefined") return [];
  try {
    const stored = window.localStorage.getItem(SESSION_KEY);
    return stored ? (JSON.parse(stored) as OnboardingSession[]) : [];
  } catch {
    return [];
  }
}

function saveSession(session: OnboardingSession) {
  if (typeof window === "undefined") return;
  try {
    const sessions = loadSessions().filter(
      (item) => item.userId !== session.userId || item.workspaceId !== session.workspaceId
    );
    window.localStorage.setItem(SESSION_KEY, JSON.stringify([session, ...sessions].slice(0, 10)));
  } catch { /* Server ownership is authoritative, not this optional recovery hint. */ }
}

function findSessionForMobile(mobileNumber: string): OnboardingSession | undefined {
  const normalized = normalizePhone(mobileNumber);
  return loadSessions().find((session) => normalizePhone(session.mobileNumber) === normalized);
}

function appendStoredEvents(events: OnboardingAnalyticsEvent[]) {
  if (typeof window === "undefined" || events.length === 0) return;
  try {
    const stored = window.localStorage.getItem(EVENTS_KEY);
    const current = stored ? (JSON.parse(stored) as OnboardingAnalyticsEvent[]) : [];
    window.localStorage.setItem(EVENTS_KEY, JSON.stringify([...events, ...current].slice(0, 250)));
  } catch {
    // Analytics is best effort, including when browser storage is denied/full.
  }
}

function getRateRecord(mobileNumber: string) {
  try {
    const stored = window.localStorage.getItem(OTP_RATE_KEY);
    const records = stored ? (JSON.parse(stored) as Record<string, { count: number; resetAt: number }>) : {};
    const key = normalizePhone(mobileNumber);
    const current = records[key];
    if (!current || Date.now() > current.resetAt) {
      return { key, records, current: { count: 0, resetAt: Date.now() + OTP_RATE_WINDOW_MS } };
    }
    return { key, records, current };
  } catch {
    return { key: normalizePhone(mobileNumber), records: {}, current: { count: 0, resetAt: Date.now() + OTP_RATE_WINDOW_MS } };
  }
}

function saveRateRecord(
  key: string,
  records: Record<string, { count: number; resetAt: number }>,
  current: { count: number; resetAt: number }
) {
  window.localStorage.setItem(OTP_RATE_KEY, JSON.stringify({ ...records, [key]: current }));
}

function createOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function buildShareText(result: OnboardingCompletionResult): string {
  return `I just launched this campaign on Voiceup: ${result.campaign.title}. Add your support here: ${getCampaignPublicUrl(result.organization, result.campaign)}`;
}

function QrPreview({ value }: { value: string }) {
  return <QrCodeGraphic className="onboarding-qr" value={value} label={here("Campaign QR code preview")} />;
}

function ProvisioningSkeleton() {
  return (
    <div className="onboarding-skeleton" aria-hidden="true">
      <span />
      <span />
      <span />
      <div />
    </div>
  );
}

const campaignBriefCopy = {
  en: {
    heading: "Create your campaign",
    terms: "1-day trial for new accounts · Monthly limits apply during the trial",
    limits: "100 signatures · 10 scans · Messaging excluded",
    next: "Continue to verification",
    saved: "Draft saved in this tab",
    failed: "Could not save draft",
    privacy: "Contact details verify your account. Clear your draft on shared devices.",
    clear: "Clear draft",
    confirmClear: "Clear this tab’s campaign draft and contact details?",
    keep: "Keep the draft",
    cleared: "Draft cleared",
    clearFailed: "Could not clear saved draft",
    setup: "Continue setup",
    stepLabel: "Step",
    invalid: "Check the highlighted fields.",
    organisation: "Name or organisation",
    countryHint: "Suggested from your time zone. Change if needed.",
    name: "Safe school crossings",
    goal: "Collect 75 signatures to request a zebra crossing outside the school."
  },
  hi: {
    heading: "अपना अभियान बनाएँ",
    terms: "नए खातों के लिए एक दिन का परीक्षण · मासिक सीमाएँ लागू हैं",
    limits: "100 हस्ताक्षर · 10 स्कैन · संदेश शामिल नहीं हैं",
    next: "सत्यापन के लिए आगे बढ़ें",
    saved: "मसौदा इस टैब में सहेजा गया",
    failed: "मसौदा सहेजा नहीं जा सका",
    privacy: "संपर्क विवरण खाते की पुष्टि के लिए हैं। साझा डिवाइस पर मसौदा मिटाएँ।",
    clear: "मसौदा मिटाएँ",
    confirmClear: "इस टैब से अभियान का मसौदा और संपर्क विवरण मिटाएँ?",
    keep: "मसौदा रखें",
    cleared: "मसौदा मिटा दिया गया",
    clearFailed: "सहेजा गया मसौदा मिटाया नहीं जा सका",
    setup: "आगे बढ़ें",
    stepLabel: "चरण",
    invalid: "चिह्नित जानकारी जाँचें।",
    organisation: "नाम या संस्था",
    countryHint: "समय क्षेत्र के आधार पर चुना गया। ज़रूरत हो तो बदलें।",
    name: "सुरक्षित स्कूल मार्ग",
    goal: "स्कूल के सामने ज़ेब्रा क्रॉसिंग की माँग के लिए 75 हस्ताक्षर जुटाएँ।"
  },
  or: {
    heading: "ଆପଣଙ୍କ ଅଭିଯାନ ଆରମ୍ଭ କରନ୍ତୁ",
    terms: "ନୂଆ ଖାତା ପାଇଁ ଗୋଟିଏ ଦିନର ପରୀକ୍ଷଣ · ମାସିକ ସୀମା ଲାଗୁ ହୁଏ",
    limits: "100ଟି ସ୍ୱାକ୍ଷର · 10ଟି ସ୍କାନ୍ · ବାର୍ତ୍ତା ସୁବିଧା ନାହିଁ",
    next: "ଯାଞ୍ଚ ପାଇଁ ଆଗକୁ ଯାଆନ୍ତୁ",
    saved: "ଚିଠା ଏହି ଟ୍ୟାବ୍‌ରେ ସଞ୍ଚୟ ହୋଇଛି",
    failed: "ଚିଠା ସଞ୍ଚୟ ହୋଇପାରିଲା ନାହିଁ",
    privacy: "ଖାତା ଯାଞ୍ଚ ପାଇଁ ଯୋଗାଯୋଗ ତଥ୍ୟ ଦିଅନ୍ତୁ। ଅନ୍ୟମାନେ ବ୍ୟବହାର କରୁଥିବା ଡିଭାଇସରେ ଚିଠା ଲିଭାନ୍ତୁ।",
    clear: "ଚିଠା ଲିଭାନ୍ତୁ",
    confirmClear: "ଏହି ଟ୍ୟାବ୍‌ରୁ ଅଭିଯାନର ଚିଠା ଓ ଯୋଗାଯୋଗ ତଥ୍ୟ ଲିଭାଇବେ କି?",
    keep: "ଚିଠା ରଖନ୍ତୁ",
    cleared: "ଚିଠା ଲିଭିଗଲା",
    clearFailed: "ଚିଠା ଲିଭାଇବା ସମ୍ଭବ ହେଲା ନାହିଁ",
    setup: "ଆଗକୁ ବଢ଼ନ୍ତୁ",
    stepLabel: "ପଦକ୍ଷେପ",
    invalid: "ଚିହ୍ନିତ ତଥ୍ୟ ଯାଞ୍ଚ କରନ୍ତୁ।",
    organisation: "ନାମ ବା ସଂସ୍ଥା",
    countryHint: "ସମୟ ମଣ୍ଡଳ ଅନୁସାରେ ବଛାଯାଇଛି। ଆବଶ୍ୟକ ହେଲେ ବଦଳାନ୍ତୁ।",
    name: "ସୁରକ୍ଷିତ ସ୍କୁଲ ରାସ୍ତା",
    goal: "ସ୍କୁଲ ସାମ୍ନାରେ ଜେବ୍ରା କ୍ରସିଂ ଦାବିରେ 75ଟି ସ୍ୱାକ୍ଷର ସଂଗ୍ରହ କରନ୍ତୁ।"
  }
};

const TrialAuthorities = lazy(() => import("../authority/TrialAuthorities").then(module => ({ default: module.TrialAuthorities })));
const TrialAuthorityReview = lazy(() => import("../authority/TrialAuthorityReview").then(module => ({ default: module.TrialAuthorityReview })));

export function OnboardingWizard({ open, onClose, onComplete }: OnboardingWizardProps) {
  const { t } = useTranslation();
  const locale = useTranslation();
  const { language, setLanguage } = locale;
  const [draft, setDraft] = useState<OnboardingDraft>(getDefaultDraft);
  const { supporterGoal = 100, activeParticipantGoal = 0, trialState = "" } = draft;
  const [review, setReview] = useState<{
    payload: OnboardingCompletionPayload; principal: string; expires: number; signature: string; html: string;
  } | null>(null);
  const [media,setMedia]=useState<import("../campaignStudio/media").LocalFile[]>([]);
  const [mediaBusy,setMediaBusy]=useState(false);
  const [view, setView] = useState(0);
  const labels = {
    en: ["Campaign targets and scope", "Supporter goal", "Active participant goal", "State (optional)", "National", "Review campaign", "Desktop", "Mobile", "Social preview", "Edit", "Approve and publish", "Trial signature limit", "Enter whole numbers. Supporters 25–1,000,000. Active participants 0–1,000,000."],
    hi: ["लक्ष्य और क्षेत्र", "समर्थक लक्ष्य", "सक्रिय प्रतिभागी लक्ष्य", "राज्य (वैकल्पिक)", "राष्ट्रीय", "अभियान की समीक्षा", "डेस्कटॉप", "मोबाइल", "सोशल पूर्वावलोकन", "संपादित करें", "स्वीकृत करें और प्रकाशित करें", "परीक्षण हस्ताक्षर सीमा", "पूर्ण संख्या लिखें। समर्थक 25–10,00,000। सक्रिय प्रतिभागी 0–10,00,000।"],
    or: ["ଲକ୍ଷ୍ୟ ଓ ଅଞ୍ଚଳ", "ସମର୍ଥକ ଲକ୍ଷ୍ୟ", "ସକ୍ରିୟ ଅଂଶଗ୍ରହଣକାରୀଙ୍କ ଲକ୍ଷ୍ୟ", "ରାଜ୍ୟ (ଇଚ୍ଛାଧୀନ)", "ଜାତୀୟ", "ଅଭିଯାନ ସମୀକ୍ଷା", "ଡେସ୍କଟପ୍", "ମୋବାଇଲ୍", "ସାମାଜିକ ପୂର୍ବାବଲୋକନ", "ସମ୍ପାଦନ କରନ୍ତୁ", "ଅନୁମୋଦନ ଓ ପ୍ରକାଶ କରନ୍ତୁ", "ପରୀକ୍ଷା ଦସ୍ତଖତ ସୀମା", "ପୂର୍ଣ୍ଣ ସଂଖ୍ୟା ଲେଖନ୍ତୁ। ସମର୍ଥକ 25–10,00,000। ସକ୍ରିୟ ଅଂଶଗ୍ରହଣକାରୀ 0–10,00,000।"]
  }[language];
  const trialDistrict = draft.trialDistrict ?? "", w = authorityWords(language);
  const [letterState, setLetterState] = useState<"" | "keeping" | "kept" | "lost" | "earlier">("");
  // An emptied field stays empty and a typed 0 stays a 0. Both are outside the limits and say so.
  const [goalText, setGoalText] = useState<string>(), shownGoal = goalText !== undefined && Number(goalText) === supporterGoal ? goalText : supporterGoal;
  const validSupporterGoal = Number.isInteger(supporterGoal) && supporterGoal >= 25 && supporterGoal <= 1000000;
  const validActiveGoal = Number.isInteger(activeParticipantGoal) && activeParticipantGoal >= 0 && activeParticipantGoal <= 1000000;
  const validGoals = validSupporterGoal && validActiveGoal;
  function clearReview() {
    setMedia([]); setMediaBusy(false);
    setReview(null);
    setView(0);

  }
  const [briefSaved, setBriefSaved] = useState<boolean | null>(null);
  const briefCopy = campaignBriefCopy[language === "hi" || language === "or" ? language : "en"];

  const [draftOwner, setDraftOwner] = useState<string | null>(null);
  const ownerRef = useRef<string | null>(null);
  const expectedLogin = useRef<{ email?: string; anonymous?: boolean } | null>(null);
  const [clearStatus, setClearStatus] = useState<"cleared" | "clearFailed" | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [otpChallengeId, setOtpChallengeId] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [otpAttempts, setOtpAttempts] = useState(0);
  const [emailOtpRequested, setEmailOtpRequested] = useState(false);
  const [otpPolicy, setOtpPolicy] = useState<OnboardingOtpPolicy>(DEFAULT_ONBOARDING_OTP_POLICY);
  const [otpPolicyReady, setOtpPolicyReady] = useState(false);
  const [policyTry, setPolicyTry] = useState(0);
  const [goOnWhenReady, setGoOnWhenReady] = useState(false);
  const countries = useMemo(() => countryChoices(language), [language]);
  const briefRef = useRef<HTMLFormElement>(null);
  const [selectedOtpChannel, setSelectedOtpChannel] = useState<OnboardingOtpChannel>("email");
  const [otpMessageStatus, setOtpMessageStatus] = useState<"info" | "success" | "error">("info");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [creationLog, setCreationLog] = useState<string[]>([]);
  const [result, setResult] = useState<OnboardingCompletionResult | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const tracking = useMemo(() => captureTracking(), []);
  const analyticsRef = useRef<OnboardingAnalyticsEvent[]>([]);
  const provisionStartedRef = useRef(false);
  const operationsRef = useRef(createOnboardingOperationScope());
  const userSelectedOtpChannelRef = useRef(false);
  const shellRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  function focusBriefError() {
    window.requestAnimationFrame(() => {
      const field = briefRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center", inline: "nearest" });
    });
  }
  const otpInputPolicy = getOnboardingOtpInputPolicy(selectedOtpChannel);
  const availableOtpChannels = otpPolicy.enabledChannels.filter((channel) =>
    otpPolicy.operationalChannels.includes(channel)
  );

  useLayoutEffect(() => {
    operationsRef.current.invalidate();
    provisionStartedRef.current = false;
    setIsSendingOtp(false);
    setIsVerifyingOtp(false);
    setIsProvisioning(false);
    setResult(null);
    setStep(0);
    setOtpChallengeId("");
    setOtpInput("");
    setEmailOtpRequested(false);
    setOtpAttempts(0);
    setResendSeconds(0);
    setOtpMessage("");
    setCreationLog([]);
    setErrors({});
    userSelectedOtpChannelRef.current = false;
    expectedLogin.current = null;
    ownerRef.current = null;
    setDraftOwner(null);
    clearReview();
    setDraft(getDefaultDraft());
    setBriefSaved(null);
    setClearStatus(null);
    setGoOnWhenReady(false);
    if (!open) return;
    trackEvent("onboarding_opened", { path: tracking.landingPath });
    let active = true;
    let unsubscribe: (() => void) | undefined;
    try {
      const { subscription } = getSupporterAuthClient().auth.onAuthStateChange((event, session) => {
        if (!active) return;
        const user = session?.user;
        const next = user?.id ? "user:" + user.id : session ? null : "guest";
        const previous = ownerRef.current;
        if (next === previous && event !== "SIGNED_OUT") return;
        ownerRef.current = next;
        setDraftOwner(next);
        if (previous === null && event !== "SIGNED_OUT" && next) {
          const restored = loadDraft(next);
          setDraft(current => hasBriefContent(current) ? current : restored);
          return;
        }
        try { window.sessionStorage.removeItem(DRAFT_KEY); } catch { /* No storage access. */ }
        const expected = expectedLogin.current;
        if (event === "SIGNED_IN" && user?.id && expected &&
            ((expected.email && expected.email === user.email?.trim().toLowerCase()) ||
             (expected.anonymous && "is_anonymous" in user && user.is_anonymous === true))) {
          expectedLogin.current = null;
          return;
        }
        resetBrief();
      }).data;
      unsubscribe = () => subscription.unsubscribe();
    } catch {
      // Without an account service nobody is signed in: the brief is kept for this tab as a guest's.
      ownerRef.current = "guest"; setDraftOwner("guest");
      const restored = loadDraft("guest");
      setDraft(current => hasBriefContent(current) ? current : restored);
    }
    return () => { active = false; unsubscribe?.(); operationsRef.current.invalidate(); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setOtpMessage("");
    setOtpPolicyReady(false);
    void getOnboardingOtpPolicy()
      .then((policy) => {
        if (!active) return;
        setOtpPolicy(policy);
        setOtpPolicyReady(true);
        setSelectedOtpChannel((current) =>
          selectOnboardingOtpChannel(policy, current, userSelectedOtpChannelRef.current)
        );
      })
      .catch((error) => {
        if (!active) return;
        setOtpMessageStatus("error");
        setOtpMessage(error instanceof Error ? error.message : "Verification policy is unavailable.");
      });
    return () => { active = false; };
  }, [open, policyTry]);

  // The line came back: ask again without waiting to be told.
  useEffect(() => {
    if (!open || otpPolicyReady) return;
    const again = () => setPolicyTry((current) => current + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [open, otpPolicyReady]);

  // Continue was pressed before VoiceUp answered: go on as soon as it does. A second failure is shown, never retried silently.
  useEffect(() => {
    if (!open || !goOnWhenReady || (!otpPolicyReady && !otpMessage)) return;
    setGoOnWhenReady(false);
    if (otpPolicyReady) briefRef.current?.requestSubmit();
  }, [open, goOnWhenReady, otpPolicyReady, otpMessage]);

  useLayoutEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement;
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected && !shellRef.current?.contains(previousFocus)) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !contentRef.current) return;
    contentRef.current.scrollTop = 0;
    const first = step === 0 ? contentRef.current.querySelector<HTMLElement>("#onboarding-campaign-name") : null;
    (first ?? contentRef.current).focus({ preventScroll: true });
  }, [open, step]);

  useEffect(() => {
    if (!open || step !== 0 || !draftOwner || ownerRef.current !== draftOwner) return;
    if (!hasBriefContent(draft)) {
      setBriefSaved(null);
      try { window.sessionStorage.removeItem(DRAFT_KEY); } catch { /* Clear action reports failures. */ }
      return;
    }
    try {
      window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ owner: draftOwner, draft }));
      setBriefSaved(true);
    } catch {
      setBriefSaved(false);
    }
  }, [draft, draftOwner, open, step]);

  function resetBrief() {
    setConfirmingClear(false);
    clearReview();
    operationsRef.current.invalidate();
    provisionStartedRef.current = false;
    expectedLogin.current = null;
    setIsSendingOtp(false);
    setIsVerifyingOtp(false);
    setIsProvisioning(false);
    setGoOnWhenReady(false);
    setResult(null);
    setCreationLog([]);
    setDraft({ ...getDefaultDraft(), language: language === "hi" ? "Hindi" : language === "or" ? "Odia" : "English" });
    setStep(0);
    setErrors({});
    setBriefSaved(null);
    setClearStatus(null);
    setOtpMessage("");
    setOtpChallengeId("");
    setEmailOtpRequested(false);
    setOtpInput("");
    setOtpAttempts(0);
    setResendSeconds(0);
  }

  function askToClear() { setConfirmingClear(true); }
  function keepBrief() { setConfirmingClear(false); }
  function clearBrief() {
    resetBrief();
    try {
      window.sessionStorage.removeItem(DRAFT_KEY);
      setClearStatus("cleared");
    } catch { setClearStatus("clearFailed"); }
    briefRef.current?.querySelector<HTMLElement>("#onboarding-campaign-name")?.focus();
  }

  useEffect(() => {
    if (!open || !result) return;
    return subscribeWorkspaceEditingContextInvalidation((reason) => {
      if (reason !== "authentication_changed" && reason !== "workspace_selection_changed") return;
      resetBrief();
    });
  }, [open, result]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isProvisioning && !isVerifyingOtp) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isProvisioning, isVerifyingOtp, onClose, open]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setResendSeconds((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  function trackEvent(name: string, metadata: Record<string, string | number | boolean> = {}) {
    const event = createEvent(name, {
      ...metadata,
      deviceId: tracking.deviceId,
      utmSource: tracking.utmSource,
      referralCode: tracking.referralCode
    });
    analyticsRef.current = [event, ...analyticsRef.current].slice(0, 50);
    appendStoredEvents([event]);
  }

  function updateDraft(values: Partial<OnboardingDraft>) {
    setReview(null);
    if (values.country !== undefined && values.country !== draft.country) values = { ...values, trialState: "", trialDistrict: "", authorityChoice: undefined };
    if (values.trialState !== undefined && values.trialDistrict === undefined) values = { ...values, trialDistrict: "", authorityChoice: undefined };
    operationsRef.current.invalidate();
    setIsVerifyingOtp(false);
    setIsSendingOtp(false);
    setClearStatus(null);
    setDraft((current) => ({ ...current, ...values }));
    if (values.email !== undefined) {
      setEmailOtpRequested(false);
      setOtpChallengeId("");
      setOtpInput("");
    } else if (values.mobileNumber !== undefined || values.country !== undefined) {
      setOtpChallengeId("");
      setOtpInput("");
    }
    setErrors((current) => {
      const next = { ...current };
      Object.keys(values).forEach((key) => delete next[key]);
      return next;
    });
  }

  async function submitBasics(event: FormEvent) {
    if(mediaBusy){event.preventDefault();return;}
    event.preventDefault();
    if (!validGoals) {
      const goals = briefRef.current?.querySelector("[data-goals]");
      goals?.setAttribute("open", ""); goals?.querySelector<HTMLInputElement>("input[aria-invalid=true]")?.focus();
      return;
    }
    if (!otpPolicyReady) {
      const missing = validateDraft(draft, selectedOtpChannel);
      setErrors(missing);
      if (Object.keys(missing).length) focusBriefError();
      if (Object.keys(missing).length === 0) { setOtpMessage(""); setGoOnWhenReady(true); setPolicyTry((current) => current + 1); }
      return;
    }
    const nextErrors = validateDraft(draft, selectedOtpChannel);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      focusBriefError();
      trackEvent("onboarding_validation_failed", { step: "brief" });
      return;
    }
    if (!otpPolicy.verificationRequired) {
      const operation = operationsRef.current.begin();
      if (!operation) return;
      setIsVerifyingOtp(true);
      try {
        const identity = await getCurrentSupporterIdentity();
        if (!operationsRef.current.isCurrent(operation)) return;
        if (selectedOtpChannel === "email") {
          if (!identity || identity.email !== draft.email.trim().toLowerCase()) {
            if (!isOnboardingOtpChannelAvailable(otpPolicy, "email")) {
              throw new Error("Email verification is unavailable. Sign in with the matching verified email before continuing.");
            }
            setOtpMessage("");
            setStep(1);
            return;
          }
        } else {
          if (!identity) {
            throw new Error("Sign in with a verified account before continuing.");
          }
        }
        await beginProvisioning("", selectedOtpChannel, operation, identity!.id);
      } catch (error) {
        if (!operationsRef.current.isCurrent(operation)) return;
        setOtpMessageStatus("error");
        setOtpMessage(error instanceof Error ? error.message : "Secure account verification is required.");
      } finally {
        if (operationsRef.current.finish(operation)) setIsVerifyingOtp(false);
      }
      return;
    }
    if (!isOnboardingOtpChannelAvailable(otpPolicy, selectedOtpChannel)) return;
    trackEvent("onboarding_step_completed", { step: "brief" });
    setStep(1);
  }

  async function sendProviderOtp(channel: Exclude<OnboardingOtpChannel, "email">, operation: object) {
    if (normalizePhone(draft.mobileNumber).replace(/\D/g, "").length < 7) {
      throw new Error("A valid mobile number is required for this verification channel. Go back and enter your number.");
    }
    const expected = { anonymous: true };
    expectedLogin.current = expected;
    try { await ensureSupporterOtpSession(); }
    finally { if (expectedLogin.current === expected) expectedLogin.current = null; }
    if (!operationsRef.current.isCurrent(operation)) return;
    const result = await requestCommunicationOtp({
      identifier: draft.mobileNumber,
      channel,
      purpose: "onboarding",
      metadata: { country: draft.country }
    });
    if (!operationsRef.current.isCurrent(operation)) return;
    setOtpChallengeId(result.challengeId);
    setOtpInput("");
    setOtpAttempts(0);
    setResendSeconds(result.resendAfterSeconds || OTP_RESEND_SECONDS);
    setOtpMessageStatus("info");
    setOtpMessage(`${channel === "sms" ? "SMS" : "WhatsApp"} code sent to ${maskPhone(draft.mobileNumber)}.`);
    trackEvent("otp_requested", { secureOtp: true, channel });
  }

  async function sendOtp() {
    const nextErrors = validateDraft(draft, selectedOtpChannel);
    if (nextErrors.email || nextErrors.mobileNumber) {
      setErrors({
        ...(nextErrors.email ? { email: nextErrors.email } : {}),
        ...(nextErrors.mobileNumber ? { mobileNumber: nextErrors.mobileNumber } : {})
      });
      setStep(0);
      return;
    }
    if (resendSeconds > 0) {
      setOtpMessageStatus("error");
      setOtpMessage(`Please wait ${resendSeconds}s before requesting another OTP.`);
      return;
    }
    if (!otpPolicyReady || !isOnboardingOtpChannelAvailable(otpPolicy, selectedOtpChannel)) {
      setOtpMessageStatus("error");
      setOtpMessage("The selected verification channel is not operational.");
      return;
    }
    const operation = operationsRef.current.begin();
    if (!operation) return;
    setIsSendingOtp(true);
    try {
      if (selectedOtpChannel !== "email") {
        setOtpMessageStatus("info");
        setOtpMessage(`Requesting ${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"} verification code...`);
        await sendProviderOtp(selectedOtpChannel, operation);
        return;
      }


      setOtpMessageStatus("info");
      setOtpMessage("Requesting account verification code...");
      // Supabase Auth remains the authority that creates/authenticates the
      // administrator. An MSG91 email proof can never replace this session.
      await requestSupporterEmailOtp(draft.email, window.location.pathname, window.location.origin, undefined, true);
      if (!operationsRef.current.isCurrent(operation)) return;
      setEmailOtpRequested(true);
      setOtpInput("");
      setOtpAttempts(0);
      setResendSeconds(OTP_RESEND_SECONDS);
      setOtpMessageStatus("info");
      setOtpMessage("Verification code requested successfully. Check your email, including spam, and enter the 8-digit code.");
      trackEvent("otp_requested", { secureOtp: true, channel: "email" });
    } catch (error) {
      if (!operationsRef.current.isCurrent(operation)) return;
      setOtpMessageStatus("error");
      setOtpMessage(error instanceof Error ? error.message : "Unable to send verification code.");
    } finally {
      if (operationsRef.current.finish(operation)) setIsSendingOtp(false);
    }
  }

  async function verifyOtp() {
    if (!otpPolicyReady || !isOnboardingOtpChannelAvailable(otpPolicy, selectedOtpChannel)) {
      setOtpMessageStatus("error");
      setOtpMessage("The selected verification channel is unavailable.");
      return;
    }
    const challengeReady = selectedOtpChannel === "email" ? emailOtpRequested : Boolean(otpChallengeId);
    if (!challengeReady) {
      setOtpMessageStatus("error");
      setOtpMessage(`Request the ${selectedOtpChannel === "email" ? "email" : selectedOtpChannel.toUpperCase()} verification code first.`);
      return;
    }
    if (otpAttempts >= OTP_MAX_VERIFY_ATTEMPTS) {
      setOtpMessageStatus("error");
      setOtpMessage("Too many attempts. Request a fresh code.");
      return;
    }
    if (!isOnboardingOtpInputComplete(otpInput, otpInputPolicy)) {
      setOtpMessageStatus("error");
      setOtpMessage(otpInputPolicy.incompleteMessage);
      return;
    }
    const operation = operationsRef.current.begin();
    if (!operation) return;
    setIsVerifyingOtp(true);
    try {
      if (selectedOtpChannel === "email") {
        const expected = { email: draft.email.trim().toLowerCase() };
        expectedLogin.current = expected;
        const identity = await verifySupporterEmailOtp(draft.email, otpInput).finally(() => {
          if (expectedLogin.current === expected) expectedLogin.current = null;
        });
        if (!operationsRef.current.isCurrent(operation)) return;
        if (identity.email !== draft.email.trim().toLowerCase()) {
          throw new Error("Verified email does not match creator email.");
        }
        const verificationToken = await issueOnboardingEmailProof();
        if (!operationsRef.current.isCurrent(operation)) return;
        setEmailOtpRequested(false);
        setOtpInput("");
        setOtpAttempts(0);
        setResendSeconds(0);
        setOtpMessageStatus("success");
        setOtpMessage(labels[5]);
        trackEvent("otp_verified", { channel: "email" });
        await beginProvisioning(verificationToken, "email", operation, identity.id);
        return;
      }

      const verification = await verifyCommunicationOtp({
        challengeId: otpChallengeId,
        identifier: draft.mobileNumber,
        channel: selectedOtpChannel,
        code: otpInput,
        purpose: "onboarding",
        metadata: { country: draft.country }
      });
      if (!operationsRef.current.isCurrent(operation)) return;
      const ownershipVerified = selectedOtpChannel === "sms"
        ? verification.verificationMethod === "phone_otp" && verification.phoneOwnershipVerified
        : verification.verificationMethod === "whatsapp_otp" && verification.whatsappOwnershipVerified;
      if (!ownershipVerified) {
        throw new Error(`The ${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"} provider did not verify ownership.`);
      }
      setOtpMessageStatus("success");
      setOtpMessage(labels[5]);
      trackEvent("otp_verified", { channel: selectedOtpChannel });
      await beginProvisioning(verification.verificationToken, selectedOtpChannel, operation);
    } catch (error) {
      if (!operationsRef.current.isCurrent(operation)) return;
      setOtpAttempts((current) => current + 1);
      setOtpMessageStatus("error");
      setOtpMessage(error instanceof Error ? error.message : "Verification failed.");
    } finally {
      if (operationsRef.current.finish(operation)) setIsVerifyingOtp(false);
    }
  }

  async function beginProvisioning(verificationToken: string, otpChannel: OnboardingOtpChannel, operation: object, expectedPrincipalId?: string) {
    if (provisionStartedRef.current || !operationsRef.current.isCurrent(operation)) return;
    const campaignMedia = media.length ? await uploadMedia({trial:true},media) : undefined;
    const heroImage = media.length ? await previewBanner(undefined,media) : "";
    if (!operationsRef.current.isCurrent(operation)) return;
    const payload: OnboardingCompletionPayload = {
      ...(campaignMedia ? {campaignMedia} : {}),
      ...draft, supporterGoal, activeParticipantGoal, trialState, trialDistrict, letter: undefined,
      otpVerifiedAt: verificationToken ? new Date().toISOString() : "",
      otpVerificationToken: verificationToken, otpChannel, tracking, analyticsEvents: analyticsRef.current
    };
    const { otpVerificationToken: _token, tracking: _tracking, analyticsEvents: _events, ...brief } = payload;
    const candidate = await reviewTrialCampaign(brief);
    if (!operationsRef.current.isCurrent(operation)) return;
    if (expectedPrincipalId && expectedPrincipalId !== candidate.principal) throw new Error(t("phase3.lifecycleIdentityChanged"));
    const { renderCampaignStudioPublicPreview } = await import("./app/campaignStudioPublicPreview");
    const html = await renderCampaignStudioPublicPreview({
      campaign: { ...candidate.revision.campaign, heroImage, id: "private-preview", slug: "private-preview" },
      organization: candidate.revision.organization, authorities: candidate.revision.authorities,
      metrics: { total: 0, verified: 0, pending: 0, duplicates: 0, online: 0, scanned: 0, progress: 0 }
    }, locale);
    if (!operationsRef.current.isCurrent(operation)) return;
    setReview({ payload, html, principal: candidate.principal, signature: candidate.signature, expires: candidate.expires });
    setView(0);
    setStep(3);
  }

  async function confirmPublication() {
    if (!review || provisionStartedRef.current) return;
    const operation = operationsRef.current.begin();
    if (!operation) return;
    const expectedPrincipalId = review.principal;
    provisionStartedRef.current = true;
    setReview(null);
    setIsProvisioning(true);
    setStep(2);
    // Restoration is resolved by verified Auth identity on the server.
    const returningSession = undefined;

    try {
      const principal = await getCurrentSupporterIdentity();
      if (!operationsRef.current.isCurrent(operation)) return;
      if (!principal || (expectedPrincipalId && principal.id !== expectedPrincipalId)) {
        throw new Error(t("phase3.lifecycleIdentityChanged"));
      }
      setCreationLog(["phase3.lifecyclePending"]);
      const completion = await onComplete({
        ...review.payload,
        approval: { confirmed: true, signature: review.signature, expires: review.expires },
        returningSession
      });
      if (!operationsRef.current.isCurrent(operation)) return;
      const completionPrincipal = await getCurrentSupporterIdentity();
      if (!operationsRef.current.isCurrent(operation)) return;
      if (completion.userId !== principal.id || completionPrincipal?.id !== principal.id) {
        throw new Error(t("phase3.lifecycleIdentityChanged"));
      }
      const canonicalShareUrl = getCampaignPublicUrl(completion.organization, completion.campaign);
      const canonicalAdminUrl = getCampaignAdminUrl(completion.organization, completion.campaign);
      const normalizedCompletion = normalizeOnboardingCompletionUrls(
        completion,
        canonicalShareUrl,
        canonicalAdminUrl
      );
      setResult(normalizedCompletion);
      saveSession({
        userId: normalizedCompletion.userId,
        tenantId: normalizedCompletion.tenantId,
        workspaceId: normalizedCompletion.workspaceId,
        campaignId: normalizedCompletion.campaign.id,
        slug: normalizedCompletion.campaign.slug,
        mobileNumber: draft.mobileNumber,
        createdAt: new Date().toISOString()
      });
      trackEvent(normalizedCompletion.restored ? "trial_workspace_restored" : "trial_workspace_created", {
        campaignId: normalizedCompletion.campaign.id,
        slug: normalizedCompletion.campaign.slug
      });
      setCreationLog([normalizedCompletion.restored ? "phase3.lifecycleRestored" : "phase3.lifecycleCreated"]);
      setStep(5);
      if (draft.letter) void keepLetter(normalizedCompletion, draft.letter);
      try { window.sessionStorage.removeItem(DRAFT_KEY); } catch { /* Optional draft cache. */ }
    } catch (error) {
      if (!operationsRef.current.isCurrent(operation)) return;
      provisionStartedRef.current = false;
      setStep(otpPolicy.verificationRequired ? 1 : 0);
      setOtpMessageStatus("error");
      setOtpMessage(error instanceof Error ? error.message : "Campaign creation failed. Please try again.");
      trackEvent("onboarding_create_failed", {
        message: error instanceof Error ? error.message : "unknown"
      });
    } finally {
      if (operationsRef.current.finish(operation)) setIsProvisioning(false);
    }
  }

  /** The campaign exists already, so a letter that could not be kept never undoes it. The same letter twice is one letter. */
  async function keepLetter(created: OnboardingCompletionResult, letter: TrialLetter) {
    if (created.restored) { setLetterState("earlier"); return; }
    setLetterState("keeping");
    try { await keepTrialLetter(created.workspaceId, created.campaign, letter); setLetterState("kept"); }
    catch { setLetterState("lost"); }
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyMessage(`${label} copied.`);
      trackEvent("share_asset_copied", { label });
    } catch {
      setCopyMessage("Copy failed. Select the link and copy it manually.");
    }
  }

  async function nativeShare() {
    if (!result) return;
    const canonicalShareUrl = getCampaignPublicUrl(result.organization, result.campaign);
    trackEvent("native_share_clicked", { campaignId: result.campaign.id });
    if (navigator.share) {
      try {
        await navigator.share({
          title: result.campaign.title,
          text: result.campaign.description,
          url: canonicalShareUrl
        });
        return;
      } catch {
        // User cancelled or share target failed. Copy fallback is below.
      }
    }
    await copyText("Campaign link", canonicalShareUrl);
  }

  function goBack() {
    if (step <= 0 || isProvisioning || isVerifyingOtp || isSendingOtp) return;
    if (review) { setReview(null); setStep(0); return; }
    setStep((current) => Math.max(0, current - 1));
  }

  if (!open) return null;

  const shareText = result ? buildShareText(result) : "";
  const canonicalShareUrl = result ? getCampaignPublicUrl(result.organization, result.campaign) : "";
  const encodedShareUrl = encodeURIComponent(canonicalShareUrl);
  const encodedShareText = encodeURIComponent(shareText);

  return <CampaignAIContext.Provider value={{title:String(draft.campaignName??""),goal:String(draft.campaignGoal??""),category:String(draft.templateHint??""),jurisdiction:[draft.country,trialState].filter(Boolean).join(", "),language}}>{(
    <AnimatePresence>
      <motion.div
        className="onboarding-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.section
          aria-modal="true"
          className="onboarding-shell civic-ink-onboarding"
          ref={shellRef}
          onKeyDown={trapTabKey}
          initial={{ opacity: 0, scale: 0.98, y: 18 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, y: 18 }}
          role="dialog"
          aria-labelledby="onboarding-title"
        >
          <div className="onboarding-topbar">
            <button
              className="secondary-button icon-button"
              type="button"
              onClick={goBack}
              disabled={step === 0 || isProvisioning || isVerifyingOtp || isSendingOtp}
              aria-label={t("phase3.goBack")}
              title={t("phase3.goBack")}
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              {step !== 0 && <span className="eyebrow">{t("phase3.eyebrow")}</span>}
              <h2 id="onboarding-title">{step === 0 ? briefCopy.heading : t("phase3.headline")}</h2>
            </div>
            <button
              className="secondary-button icon-button"
              type="button"
              onClick={onClose}
              disabled={isProvisioning || isVerifyingOtp}
              aria-label={t("phase3.close")}
              title={t("phase3.close")}
            >
              <X size={18} />
            </button>
          <div className="onboarding-language-bar" role="group" aria-label={t("settings.language")}>
            {([
              { code: "en", name: "English", label: "English" },
              { code: "hi", name: "Hindi", label: "हिन्दी" },
              { code: "or", name: "Odia", label: "ଓଡ଼ିଆ" }
            ] as const).map((item) => (
              <button
                key={item.code}
                type="button"
                lang={item.code}
                aria-pressed={language === item.code}
                disabled={isProvisioning || isVerifyingOtp || isSendingOtp}
                onClick={() => {
                  setLanguage(item.code);
                  if (step === 0) {
                    updateDraft({ language: item.name });
                  }
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          </div>



          <nav className="onboarding-progress" aria-label={t("phase3.progress")} style={{ "--onboarding-progress": (step + 1) / progressSteps.length } as import("react").CSSProperties}>
            {progressSteps.map((label, index) => (
              <span
                key={label}
                className={index <= step ? "active" : ""}
                aria-current={index === step ? "step" : undefined}
              >
                <strong>{index + 1}</strong>
                {index === 0 && step === 0 && <b className="brief-progress">{briefCopy.stepLabel} 1 / {progressSteps.length} · </b>}
                {index === 3 ? t("phase3.lifecycleCampaign") : t(`phase3.step${index}`)}
              </span>
            ))}
          </nav>

          <div className="onboarding-content" ref={contentRef} tabIndex={-1}>
            {step === 0 && (
              <form className="onboarding-form" data-campaign-brief="true" ref={briefRef} onSubmit={submitBasics} noValidate>
                <div className="brief-fields">
                <TrialTemplatePicker language={language} hasText={!!(draft.campaignName || draft.campaignGoal)} apply={updateDraft} />
                {!otpPolicyReady && (
                  otpMessage ? <div className="error-message onboarding-stop" role="alert">
                    <p>{onboardingMessage(language, "Signing up cannot start yet.")} {onboardingMessage(language, otpMessage)}</p>
                    <p>{onboardingMessage(language, "Fill in the form meanwhile: what you write stays on this device.")}</p>
                    <button className="secondary-button" type="button" onClick={function readPolicyAgain() { setPolicyTry((current) => current + 1); }}>{onboardingMessage(language, "Try again")}</button>
                  </div> : <p role="status">{civicInkText(language, "loadingPolicy")}</p>
                )}
                {otpPolicyReady && otpPolicy.verificationRequired && availableOtpChannels.length === 0 && (
                  <p role="alert">{civicInkText(language, "noVerificationChannel")}</p>
                )}
                {otpPolicyReady && availableOtpChannels.length > 1 && (
                  <label className="field">
                    <span className="label">{civicInkText(language, "chooseChannel")}</span>
                    <select
                      value={selectedOtpChannel}
                      onChange={(event) => {
                        operationsRef.current.invalidate();
                        setIsVerifyingOtp(false);
                        setIsSendingOtp(false);
                        userSelectedOtpChannelRef.current = true;
                        setSelectedOtpChannel(event.target.value as OnboardingOtpChannel);
                        setEmailOtpRequested(false);
                        setOtpChallengeId("");
                        setOtpInput("");
                        setOtpAttempts(0);
                        setResendSeconds(0);
                        setOtpMessage("");
                        setErrors({});
                      }}
                    >
                      {availableOtpChannels.map((channel) => (
                        <option key={channel} value={channel}>
                          {channel === "email" ? here("Email") : channel === "sms" ? "SMS" : "WhatsApp"}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <details data-goals="">
                  <summary>{labels[0]}</summary>
                  <label className="field">{labels[1]}<input type="number" min={25} max={1000000} value={shownGoal} aria-invalid={!validSupporterGoal || undefined} aria-describedby={validGoals ? undefined : "onboarding-error-goals"} onChange={e => { setGoalText(e.target.value); updateDraft({ supporterGoal: Number(e.target.value) }); }} />
<GoalNumberWords value={shownGoal} /></label>
                  <label className="field">{labels[2]}<input type="number" min={0} max={1000000} value={draft.activeParticipantGoal ?? ""} placeholder="0" aria-invalid={!validActiveGoal || undefined} aria-describedby={validGoals ? undefined : "onboarding-error-goals"} onChange={e => { updateDraft({ activeParticipantGoal: e.target.value === "" ? undefined : Number(e.target.value) }); }} />
<GoalNumberWords value={activeParticipantGoal || ""} /></label>
                </details>
                {!validGoals && <p id="onboarding-error-goals" className="field-error" role="alert">{labels[12]}</p>}
                <CampaignMedia files={media} language={language} pending={setMediaBusy} change={files=>{updateDraft({}); setMedia(files);}} />
                <div className="brief-trial">
                  <Sparkles size={24} />
                  <div>
                    <strong>{briefCopy.terms}</strong>
                    <div>{briefCopy.limits}</div>
                  </div>
                </div>

                <label className="field">
                  <span className="label">{t("phase3.campaignName")}</span>
                  <input
                    id="onboarding-campaign-name"
                    value={draft.campaignName}
                    onChange={(event) => updateDraft({ campaignName: event.target.value })}
                    placeholder={briefCopy.name}
                    aria-invalid={Boolean(errors.campaignName)} aria-describedby={errors.campaignName ? "onboarding-error-campaignName" : undefined}
                  />
                  {errors.campaignName && <small id="onboarding-error-campaignName" className="field-error" role="alert">{civicInkText(language, "campaignNameError")}</small>}
                </label>

                <label className="field">
                  <span className="label">{t("phase3.campaignGoal")}</span>
                  <textarea
                    value={draft.campaignGoal}
                    onChange={(event) => updateDraft({ campaignGoal: event.target.value })}
                    placeholder={briefCopy.goal}
                    rows={2}
                    aria-invalid={Boolean(errors.campaignGoal)} aria-describedby={errors.campaignGoal ? "onboarding-error-campaignGoal" : undefined}
                  />
                  {errors.campaignGoal && <small id="onboarding-error-campaignGoal" className="field-error" role="alert">{civicInkText(language, "campaignGoalError")}</small>}
                </label>

                <TrialAiBrief language={language} title={draft.campaignName} goal={draft.campaignGoal}
                  location={[trialState, draft.country].filter(Boolean).join(", ")} apply={updateDraft} />

                {["India","IN"].includes(draft.country) && <Suspense fallback={<p role="status">{w("trialTitle")}</p>}>
                  <TrialAuthorities language={language} title={draft.campaignName} goal={draft.campaignGoal} organisation={draft.businessName}
                    state={trialState} district={trialDistrict} choice={draft.authorityChoice} letter={draft.letter} onChange={updateDraft} />
                </Suspense>}

                <div className="onboarding-two">
                  <label className="field">
                    <span className="label">{t("phase3.orgName")}</span>
                    <input
                      value={draft.businessName}
                      onChange={(event) => updateDraft({ businessName: event.target.value })}
                      placeholder={briefCopy.organisation}
                      aria-invalid={Boolean(errors.businessName)} aria-describedby={errors.businessName ? "onboarding-error-businessName" : undefined}
                    />
                    {errors.businessName && <small id="onboarding-error-businessName" className="field-error" role="alert">{civicInkText(language, "businessNameError")}</small>}
                  </label>
                  <label className="field">
                    <span className="label">{civicInkText(language, selectedOtpChannel === "email" ? "mobileOptional" : "mobileRequired")}</span>
                    <input
                      autoComplete="tel" type="tel"
                      value={draft.mobileNumber}
                      onChange={(event) => updateDraft({ mobileNumber: event.target.value })}
                      placeholder={draft.country === "India" || draft.country === "IN" ? "+91 98XXX XXXXX" : civicInkText(language, "mobilePlaceholder")}
                      inputMode="tel"
                      aria-invalid={Boolean(errors.mobileNumber)} aria-describedby={errors.mobileNumber ? "onboarding-error-mobileNumber" : undefined}
                    />
                    {errors.mobileNumber && <small id="onboarding-error-mobileNumber" className="field-error" role="alert">{civicInkText(language, "mobileNumberError")}</small>}
                  </label>
                </div>

                <div className="onboarding-two">
                  <label className="field">
                    <span className="label">{civicInkText(language, "emailRequired")}</span>
                    <input
                      autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false}
                      value={draft.email}
                      onChange={(event) => updateDraft({ email: event.target.value })}
                      placeholder="you@example.com"
                      type="email"
                      aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? "onboarding-error-email" : undefined}
                    />
                    {errors.email && <small id="onboarding-error-email" className="field-error" role="alert">{civicInkText(language, "emailError")}</small>}
                  </label>

                </div>

                <label className="field">
                  <span className="label">{t("phase3.country")}</span>
                  <select
                    autoComplete="country-name"
                    value={draft.country}
                    aria-invalid={Boolean(errors.country)} aria-describedby="onboarding-error-country"
                    onChange={(event) => updateDraft({ country: event.target.value, countryChosen: true })}
                  >
                    {!draft.country && <option value="">{onboardingMessage(language, "Choose a country")}</option>}
                    {countries.map((country) => (
                      <option key={country.value} value={country.value}>{country.label}</option>
                    ))}
                    <option value="Other">{onboardingMessage(language, "Another place")}</option>
                  </select>
                  <small id="onboarding-error-country" role={errors.country ? "alert" : undefined} className={errors.country ? "field-error" : undefined}>
                    {errors.country ? onboardingMessage(language, "Choose a country.") : draft.countryChosen || !tracking.detectedCountry ? "" : briefCopy.countryHint}
                  </small>
                </label>

                {!otpPolicy.verificationRequired && otpMessageStatus === "error" && otpMessage && (
                  <p className="error-message" role="alert">{onboardingMessage(language, otpMessage)}</p>
                )}
                </div>
                <div className="onboarding-actions">
                  <div className="brief-notice">
                    <small id="brief-privacy">{briefCopy.privacy}</small>
                    <span role="status">
                    {Object.keys(errors).length > 0 && <b>{briefCopy.invalid} </b>}
                    {clearStatus && briefCopy[clearStatus]}
                    {briefSaved === true && <><CheckCircle2 size={16} /> {briefCopy.saved}</>}
                    {briefSaved === false && <><AlertCircle size={16} /> {briefCopy.failed}</>}
                  </span>
                  {(hasBriefContent(draft) || clearStatus === "clearFailed") && (confirmingClear
                    ? <div className="brief-confirm" role="alertdialog" aria-labelledby="brief-confirm-text" onKeyDown={(event) => {
                        if (event.key === "Escape") { event.stopPropagation(); keepBrief(); }
                      }}>
                        <span id="brief-confirm-text">{briefCopy.confirmClear}</span>
                        <button className="secondary-button" type="button" autoFocus onClick={keepBrief}>{briefCopy.keep}</button>
                        <button className="brief-clear" type="button" onClick={clearBrief}>{briefCopy.clear}</button>
                      </div>
                    : <button className="brief-clear" type="button" onClick={askToClear}>{briefCopy.clear}</button>)}
                  </div>
                  <button aria-describedby="brief-privacy" className="primary-button" type="submit" disabled={mediaBusy || isVerifyingOtp || isProvisioning || goOnWhenReady || (otpPolicyReady && otpPolicy.verificationRequired && !isOnboardingOtpChannelAvailable(otpPolicy, selectedOtpChannel))}>
                    {otpPolicyReady && otpPolicy.verificationRequired ? briefCopy.next : briefCopy.setup}
                  </button>
                </div>
              </form>
            )}

            {step === 1 && (
              <section className="onboarding-verification">
                {false && availableOtpChannels.length > 1 && (
                  <label className="field">
                    <span className="label">{onboardingMessage(language, "Choose one verification channel")}</span>
                    <select
                      value={selectedOtpChannel}
                      onChange={(event) => {
                        const channel = event.target.value as OnboardingOtpChannel;
                        setSelectedOtpChannel(channel);
                        setEmailOtpRequested(false);
                        setOtpChallengeId("");
                        setOtpInput("");
                        setOtpAttempts(0);
                        setResendSeconds(0);
                        setOtpMessage("");
                        setOtpMessageStatus("info");
                      }}
                    >
                      {availableOtpChannels.map((channel) => (
                        <option key={channel} value={channel}>
                          {channel === "email" ? here("Email") : channel === "sms" ? "SMS" : "WhatsApp"}
                        </option>
                      ))}
                    </select>
                    <small>{onboardingMessage(language, "Only one successful verification is required.")}</small>
                  </label>
                )}
                <div className="verification-card">
                  {selectedOtpChannel === "email" ? <Mail size={28} /> : <Smartphone size={28} />}
                  <div>
                    <span className="eyebrow">{t("phase3.passwordless")}</span>
                    <h3>{selectedOtpChannel === "email"
                      ? `${civicInkText(language, "verifyEmail")}: ${draft.email}`
                      : `${civicInkText(language, selectedOtpChannel === "sms" ? "verifyMobile" : "verifyWhatsapp")}: ${maskPhone(draft.mobileNumber)}`}</h3>
                    <p>{selectedOtpChannel === "email"
                      ? civicInkText(language, "verifyEmailHint")
                      : tell(`${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"} verification securely binds this session to the verified number.`)}</p>
                  </div>
                </div>

                <div className="otp-provider-card">
                  <div>
                    <strong>{selectedOtpChannel === "email"
                      ? onboardingMessage(language, "VoiceUp account verification")
                      : onboardingMessage(language, selectedOtpChannel === "sms" ? "MSG91 SMS verification" : "WhatsApp verification")}</strong>
                    <span>{selectedOtpChannel === "email"
                      ? civicInkText(language, emailOtpRequested ? "codeRequested" : "requestEmailCode")
                      : tell(`We will send one code by ${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"}.`)}</span>
                  </div>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={sendOtp}
                    disabled={!otpPolicyReady || !isOnboardingOtpChannelAvailable(otpPolicy, selectedOtpChannel) || isSendingOtp || isVerifyingOtp || isProvisioning || resendSeconds > 0}
                  >
                    {isSendingOtp ? <Loader2 className="spin" size={16} /> : <RefreshCw size={16} />}
                    {resendSeconds > 0
                      ? `${t("phase3.resendIn")} ${resendSeconds}s`
                      : (selectedOtpChannel === "email" ? emailOtpRequested : otpChallengeId)
                        ? t("phase3.resendOtp")
                        : t("phase3.sendOtp")}
                  </button>
                </div>

                <label className="field">
                  <span className="label">{otpInputPolicy.label}</span>
                  <input
                    value={otpInput}
                    onChange={(event) => setOtpInput(sanitizeOnboardingOtpInput(event.target.value, otpInputPolicy))}
                    placeholder={otpInputPolicy.placeholder}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={otpInputPolicy.length}
                    disabled={isVerifyingOtp || isSendingOtp || isProvisioning}
                  />
                </label>

                {otpMessage && (
                  <p className={otpMessageStatus === "error" ? "error-message" : "info-message"} role={otpMessageStatus === "error" ? "alert" : "status"}>
                    {otpMessageStatus === "error"
                      ? <AlertCircle size={16} />
                      : otpMessageStatus === "success" ? <CheckCircle2 size={16} /> : <ShieldCheck size={16} />}
                    {onboardingMessage(language, otpMessage)}
                  </p>
                )}

                <div className="onboarding-actions">
                  <button className="secondary-button" type="button" onClick={goBack} disabled={isVerifyingOtp || isSendingOtp || isProvisioning}>
                    <ArrowLeft size={16} /> {t("phase3.back")}
                  </button>
                  <button
                    className="primary-button"
                    type="button"
                    onClick={verifyOtp}
                    disabled={isVerifyingOtp || isSendingOtp || isProvisioning || !(selectedOtpChannel === "email" ? emailOtpRequested : otpChallengeId) || !isOnboardingOtpInputComplete(otpInput, otpInputPolicy)}
                  >
                    {selectedOtpChannel === "email" ? civicInkText(language, "verifyEmailContinue") : t("phase3.verifyPublish")} <Sparkles size={18} />
                  </button>
                </div>
              </section>
            )}

            {step === 3 && review && <section className="onboarding-form">
              <h3>{labels[5]}</h3>
              <p>{review.payload.businessName} · {[trialDistrict, trialState ? stateName(language, trialState) : draft.country].filter(Boolean).join(", ")}</p>
              {draft.authorityChoice && <Suspense fallback={null}><TrialAuthorityReview language={language} state={trialState} district={trialDistrict} choice={draft.authorityChoice} /></Suspense>}
              <p>{labels[1]} {supporterGoal.toLocaleString("en-IN")} · {labels[2]} {activeParticipantGoal.toLocaleString("en-IN")} · {labels[11]} {Math.min(100,supporterGoal)}</p>
              <CampaignDownloads files={media} language={language} />
              <PreviewModes language={language} view={view} select={setView} title={draft.campaignName} description={draft.campaignGoal} />
              {view !== 2 &&
                <div style={{overflow:"auto",maxWidth:"100%"}}><iframe sandbox="" referrerPolicy="no-referrer" title={labels[5]} srcDoc={review.html} style={{width:view ? 390 : 1200,height:460,border:0}} /></div>}
              <button className="secondary-button" type="button" onClick={goBack}>{labels[9]}</button>
              <button className="primary-button" type="button" onClick={confirmPublication}>{labels[10]}</button>
            </section>}
            {step >= 2 && step < 5 && !review && (
              <section className="onboarding-provisioning">
                <div className="provisioning-hero" role="status">
                  <Loader2 className="spin" size={32} />
                  <div>
                    <span className="eyebrow">{t("phase3.background")}</span>
                    <h3>{t("phase3.lifecyclePending")}</h3>
                    <p>{t("phase3.lifecyclePendingHint")}</p>
                  </div>
                </div>
                <ProvisioningSkeleton />
                <ul className="creation-log">
                  {creationLog.map((item) => (
                    <li key={item}><Loader2 className="spin" size={16} /> {t(item)}</li>
                  ))}
                </ul>
              </section>
            )}

            {step === 5 && result && (
              <section className="onboarding-success">
                <div className="success-hero" role="status">
                  <CheckCircle2 size={38} />
                  <div>
                    <span className="eyebrow">{result.restored ? t("phase3.restored") : t("phase3.published")}</span>
                    <h3>{result.campaign.title}</h3>
                    <p>{result.campaign.description}</p>
                  </div>
                </div>

                {draft.letter && letterState && <div className="vu-trial-kept" role={letterState === "lost" ? "alert" : "status"}>
                  <p>{w(letterState === "kept" ? "draftKept" : letterState === "keeping" ? "draftKeeping" : letterState === "earlier" ? "draftEarlier" : "draftLost")}</p>
                  {letterState !== "keeping" && <button type="button" className="secondary-button" onClick={() => { const letter = draft.letter!, choice = draft.authorityChoice ?? { main: "", also: [], cc: [], custom: [] };
                    void import("../authority/TrialAuthorities").then(module => module.printTrialLetter(letter, draft.businessName, resolveTrialAuthorities(draft.country, trialState, trialDistrict, choice, new Date())?.authorities ?? [], choice)); }}>{w("print")}</button>}
                  {letterState === "lost" && <button type="button" className="secondary-button" onClick={() => void keepLetter(result, draft.letter!)}>{w("again")}</button>}
                </div>}

                <div className="created-campaign-grid">
                  <div className="created-link-card">
                    <span className="label">{t("phase3.shareLink")}</span>
                    <code>{canonicalShareUrl}</code>
                    <span className="label">{t("phase3.shortUrl")}</span>
                    <code>{result.shortUrl}</code>
                    <div className="button-row">
                      <a
                        className="primary-link-button"
                        href={`https://wa.me/?text=${encodedShareText}`}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => trackEvent("share_clicked", { channel: "whatsapp" })}
                      >
                        <Send size={16} /> {t("phase3.shareWhatsApp")}
                      </a>
                      <button className="secondary-button" type="button" onClick={() => copyText("Campaign link", canonicalShareUrl)}>
                        <ClipboardCopy size={16} /> {t("phase3.copyLink")}
                      </button>
                      <a className="secondary-link-button" href={canonicalShareUrl} target="_blank" rel="noreferrer">
                        <ExternalLink size={16} /> {t("phase3.openCampaign")}
                      </a>
                    </div>
                  </div>
                  <div className="created-qr-card">
                    <QrPreview value={canonicalShareUrl} />
                    <strong>{t("phase3.qrReady")}</strong>
                    <span>{t("phase3.qrHint")}</span>
                  </div>
                </div>

                {copyMessage && <p className="success-message">{onboardingMessage(language, copyMessage)}</p>}

                <div className="share-option-grid" aria-label={onboardingMessage(language, "Share campaign")}>
                  <a
                    className="secondary-link-button"
                    href={`https://www.facebook.com/sharer/sharer.php?u=${encodedShareUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "facebook" })}
                  >
                    <Share2 size={16} />{" "}Facebook
                  </a>
                  <button className="secondary-button" type="button" onClick={() => copyText("Instagram caption", shareText)}>
                    <Copy size={16} />{" "}Instagram
                  </button>
                  <a
                    className="secondary-link-button"
                    href={`https://twitter.com/intent/tweet?text=${encodedShareText}&url=${encodedShareUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "twitter_x" })}
                  >
                    <Share2 size={16} />{" "}Twitter/X
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodedShareUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "linkedin" })}
                  >
                    <Share2 size={16} />{" "}LinkedIn
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`https://t.me/share/url?url=${encodedShareUrl}&text=${encodedShareText}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "telegram" })}
                  >
                    <Send size={16} />{" "}Telegram
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`mailto:?subject=${encodeURIComponent(result.campaign.title)}&body=${encodedShareText}`}
                    onClick={() => trackEvent("share_clicked", { channel: "email" })}
                  >
                    <Mail size={16} />{" "}{here("Email")}
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`sms:?body=${encodedShareText}`}
                    onClick={() => trackEvent("share_clicked", { channel: "sms" })}
                  >
                    <Smartphone size={16} /> SMS
                  </a>
                  <button className="secondary-button" type="button" onClick={nativeShare}>
                    <Globe2 size={16} /> {t("phase3.nativeShare")}
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => downloadQrPosterSvg({
                      campaign: result.campaign,
                      organizationName: result.organization.name,
                      url: canonicalShareUrl
                    })}
                  >
                    <Download size={16} /> {t("phase3.downloadPoster")}
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => downloadQrPng(canonicalShareUrl, `${result.campaign.slug}-qr.png`)}
                  >
                    <QrCode size={16} /> {t("phase3.downloadQr")}
                  </button>
                </div>

                <div className="welcome-message-card">
                  <strong>{t("phase3.nextSteps")}</strong>
                  <span>{t("phase3.nextStepsHint")}</span>
                  <small>{t("phase3.trialEnds")} {result.trialEndsAt}. {t("phase3.trialHint")}</small>
                </div>
              </section>
            )}
          </div>
        </motion.section>
      </motion.div>
    </AnimatePresence>
  )}</CampaignAIContext.Provider>;
}
