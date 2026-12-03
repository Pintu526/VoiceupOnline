import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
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
import { getCampaignPublicUrl } from "../utils/campaign";
import {
  getOnboardingOtpPolicy,
  requestCommunicationOtp,
  verifyCommunicationOtp
} from "../backend";
import {
  ensureSupporterOtpSession,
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

const DRAFT_KEY = "voiceup-onboarding-draft-v1";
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

const languageOptions = [
  "English",
  "Hindi",
  "Odia",
  "Bengali",
  "Tamil",
  "Telugu",
  "Marathi",
  "Gujarati",
  "Spanish",
  "French",
  "Arabic",
  "Portuguese",
  "Indonesian"
];

const countryOptions = [
  "India",
  "United States",
  "United Kingdom",
  "Canada",
  "Australia",
  "South Africa",
  "Brazil",
  "Indonesia",
  "Nigeria",
  "Germany",
  "France",
  "Other"
];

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

function loadDraft(): OnboardingDraft {
  if (typeof window === "undefined") return getDefaultDraft();
  try {
    const stored = window.localStorage.getItem(DRAFT_KEY);
    return stored ? { ...getDefaultDraft(), ...(JSON.parse(stored) as Partial<OnboardingDraft>) } : getDefaultDraft();
  } catch {
    return getDefaultDraft();
  }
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
  const existing = window.localStorage.getItem(key);
  if (existing) return existing;
  const next = `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  window.localStorage.setItem(key, next);
  return next;
}

function inferLanguage(language: string): string {
  const normalized = language.toLowerCase();
  if (normalized.startsWith("hi")) return "Hindi";
  if (normalized.startsWith("or")) return "Odia";
  if (normalized.startsWith("bn")) return "Bengali";
  if (normalized.startsWith("ta")) return "Tamil";
  if (normalized.startsWith("te")) return "Telugu";
  if (normalized.startsWith("mr")) return "Marathi";
  if (normalized.startsWith("gu")) return "Gujarati";
  if (normalized.startsWith("es")) return "Spanish";
  if (normalized.startsWith("fr")) return "French";
  if (normalized.startsWith("ar")) return "Arabic";
  if (normalized.startsWith("pt")) return "Portuguese";
  if (normalized.startsWith("id")) return "Indonesian";
  return "English";
}

function inferCountry(language: string): string {
  const region = language.split("-")[1]?.toUpperCase() ?? "";
  const map: Record<string, string> = {
    IN: "India",
    US: "United States",
    GB: "United Kingdom",
    CA: "Canada",
    AU: "Australia",
    ZA: "South Africa",
    BR: "Brazil",
    ID: "Indonesia",
    NG: "Nigeria",
    DE: "Germany",
    FR: "France"
  };
  return map[region] ?? "India";
}

function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, "");
}

function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length <= 4) return value;
  return `${digits.slice(0, 2)}****${digits.slice(-2)}`;
}

function validateDraft(draft: OnboardingDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!draft.campaignName.trim()) errors.campaignName = "Campaign name is required.";
  if (!draft.campaignGoal.trim()) errors.campaignGoal = "Campaign goal is required.";
  if (!draft.businessName.trim()) errors.businessName = "Business or organization name is required.";
  if (normalizePhone(draft.mobileNumber).replace(/\D/g, "").length < 7) {
    errors.mobileNumber = "Enter a valid mobile number.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) {
    errors.email = "A valid email is required for secure account creation.";
  }
  if (!draft.language) errors.language = "Choose a language.";
  if (!draft.country) errors.country = "Choose a country.";
  return errors;
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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
  const sessions = loadSessions().filter(
    (item) => normalizePhone(item.mobileNumber) !== normalizePhone(session.mobileNumber)
  );
  window.localStorage.setItem(SESSION_KEY, JSON.stringify([session, ...sessions].slice(0, 10)));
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
    window.localStorage.setItem(EVENTS_KEY, JSON.stringify(events.slice(0, 250)));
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
  return <QrCodeGraphic className="onboarding-qr" value={value} label="Campaign QR code preview" />;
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

export function OnboardingWizard({ open, onClose, onComplete }: OnboardingWizardProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<OnboardingDraft>(() => loadDraft());
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [otpChallengeId, setOtpChallengeId] = useState("");
  const [otpInput, setOtpInput] = useState("");
  const [otpMessage, setOtpMessage] = useState("");
  const [otpAttempts, setOtpAttempts] = useState(0);
  const [emailOtpRequested, setEmailOtpRequested] = useState(false);
  const [otpPolicy, setOtpPolicy] = useState<OnboardingOtpPolicy>(DEFAULT_ONBOARDING_OTP_POLICY);
  const [selectedOtpChannel, setSelectedOtpChannel] = useState<OnboardingOtpChannel>("email");
  const [otpMessageStatus, setOtpMessageStatus] = useState<"info" | "success" | "error">("info");
  const [resendSeconds, setResendSeconds] = useState(0);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [creationLog, setCreationLog] = useState<string[]>([]);
  const [result, setResult] = useState<OnboardingCompletionResult | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const tracking = useMemo(() => captureTracking(), []);
  const analyticsRef = useRef<OnboardingAnalyticsEvent[]>([]);
  const provisionStartedRef = useRef(false);
  const otpInputPolicy = getOnboardingOtpInputPolicy(selectedOtpChannel);
  const availableOtpChannels = otpPolicy.enabledChannels.filter((channel) =>
    otpPolicy.operationalChannels.includes(channel)
  );

  useEffect(() => {
    if (!open) return;
    setDraft(loadDraft());
    trackEvent("onboarding_opened", { path: tracking.landingPath });
    let active = true;
    void getOnboardingOtpPolicy()
      .then((policy) => {
        if (!active) return;
        setOtpPolicy(policy);
        setSelectedOtpChannel((current) => selectOnboardingOtpChannel(policy, current));
      })
      .catch((error) => {
        if (!active) return;
        setOtpMessageStatus("error");
        setOtpMessage(error instanceof Error ? error.message : "Verification policy is unavailable.");
      });
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!open || step >= 5) return;
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }, [draft, open, step]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isProvisioning) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isProvisioning, onClose, open]);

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
    setDraft((current) => ({ ...current, ...values }));
    if (values.email !== undefined) {
      setEmailOtpRequested(false);
      setOtpChallengeId("");
      setOtpInput("");
    } else if (values.mobileNumber !== undefined) {
      setOtpChallengeId("");
      setOtpInput("");
    }
    setErrors((current) => {
      const next = { ...current };
      Object.keys(values).forEach((key) => delete next[key]);
      return next;
    });
  }

  function submitBasics(event: FormEvent) {
    event.preventDefault();
    const nextErrors = validateDraft(draft);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      trackEvent("onboarding_validation_failed", { step: "brief" });
      return;
    }
    trackEvent("onboarding_step_completed", { step: "brief" });
    setStep(1);
  }

  async function sendProviderOtp(channel: Exclude<OnboardingOtpChannel, "email">) {
    await ensureSupporterOtpSession();
    const result = await requestCommunicationOtp({
      identifier: draft.mobileNumber,
      channel,
      purpose: "onboarding",
      metadata: { country: draft.country }
    });
    setOtpChallengeId(result.challengeId);
    setOtpInput("");
    setOtpAttempts(0);
    setResendSeconds(result.resendAfterSeconds || OTP_RESEND_SECONDS);
    setOtpMessageStatus("info");
    setOtpMessage(`${channel === "sms" ? "SMS" : "WhatsApp"} code sent to ${maskPhone(draft.mobileNumber)}.`);
    trackEvent("otp_requested", { secureOtp: true, channel });
  }

  async function sendOtp() {
    const nextErrors = validateDraft(draft);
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
    if (!isOnboardingOtpChannelAvailable(otpPolicy, selectedOtpChannel)) {
      setOtpMessageStatus("error");
      setOtpMessage("The selected verification channel is not operational.");
      return;
    }
    setIsSendingOtp(true);
    try {
      if (selectedOtpChannel !== "email") {
        setOtpMessageStatus("info");
        setOtpMessage(`Requesting ${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"} verification code...`);
        await sendProviderOtp(selectedOtpChannel);
        return;
      }

      const currentIdentity = await getCurrentSupporterIdentity();
      if (currentIdentity?.email === draft.email.trim().toLowerCase()) {
        setEmailOtpRequested(false);
        setOtpMessageStatus("success");
        setOtpMessage("Verified email session found. Creating your workspace...");
        await beginProvisioning("", "email");
        return;
      }

      setOtpMessageStatus("info");
      setOtpMessage("Requesting account verification code...");
      // Supabase Auth remains the authority that creates/authenticates the
      // administrator. An MSG91 email proof can never replace this session.
      await requestSupporterEmailOtp(draft.email, window.location.pathname, window.location.origin, undefined, true);
      setEmailOtpRequested(true);
      setOtpInput("");
      setOtpAttempts(0);
      setResendSeconds(OTP_RESEND_SECONDS);
      setOtpMessageStatus("info");
      setOtpMessage("Check your email for the VoiceUp account code.");
      trackEvent("otp_requested", { secureOtp: true, channel: "email" });
    } catch (error) {
      setOtpMessageStatus("error");
      setOtpMessage(error instanceof Error ? error.message : "Unable to send verification code.");
    } finally {
      setIsSendingOtp(false);
    }
  }

  async function verifyOtp() {
    const challengeReady = selectedOtpChannel === "email" ? emailOtpRequested : Boolean(otpChallengeId);
    if (!challengeReady) {
      setOtpMessageStatus("error");
      setOtpMessage(`Request a ${selectedOtpChannel === "email" ? "email" : selectedOtpChannel.toUpperCase()} code first.`);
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
    try {
      if (selectedOtpChannel === "email") {
        const identity = await verifySupporterEmailOtp(draft.email, otpInput);
        if (identity.email !== draft.email.trim().toLowerCase()) {
          throw new Error("Verified email does not match creator email.");
        }
        setEmailOtpRequested(false);
        setOtpInput("");
        setOtpAttempts(0);
        setResendSeconds(0);
        setOtpMessageStatus("success");
        setOtpMessage("Email verified. Creating your workspace...");
        trackEvent("otp_verified", { channel: "email" });
        await beginProvisioning("", "email");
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
      const ownershipVerified = selectedOtpChannel === "sms"
        ? verification.verificationMethod === "phone_otp" && verification.phoneOwnershipVerified
        : verification.verificationMethod === "whatsapp_otp" && verification.whatsappOwnershipVerified;
      if (!ownershipVerified) {
        throw new Error(`The ${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"} provider did not verify ownership.`);
      }
      setOtpMessageStatus("success");
      setOtpMessage(`${selectedOtpChannel === "sms" ? "Mobile" : "WhatsApp number"} verified. Creating your workspace...`);
      trackEvent("otp_verified", { channel: selectedOtpChannel });
      await beginProvisioning(verification.verificationToken, selectedOtpChannel);
    } catch (error) {
      setOtpAttempts((current) => current + 1);
      setOtpMessageStatus("error");
      setOtpMessage(error instanceof Error ? error.message : "Verification failed.");
    }
  }

  async function beginProvisioning(verificationToken: string, otpChannel: OnboardingOtpChannel) {
    if (provisionStartedRef.current) return;
    provisionStartedRef.current = true;
    setIsProvisioning(true);
    setStep(2);
    // Restoration is resolved by verified Auth identity on the server.
    const returningSession = undefined;

    try {
      setCreationLog(["Verifying authenticated account"]);
      await wait(420);
      setCreationLog((current) => [
        ...current,
        returningSession ? "Restoring existing trial workspace" : "Creating tenant and workspace"
      ]);
      await wait(520);
      setCreationLog((current) => [...current, "Assigning 1-day Free Trial plan"]);
      await wait(420);
      setStep(3);
      setCreationLog((current) => [...current, "AI is drafting title, description, slug, link, and QR"]);
      await wait(680);
      const completion = await onComplete({
        ...draft,
        otpVerifiedAt: new Date().toISOString(),
        otpVerificationToken: verificationToken,
        otpChannel,
        tracking,
        analyticsEvents: analyticsRef.current,
        returningSession
      });
      setResult(completion);
      saveSession({
        userId: completion.userId,
        tenantId: completion.tenantId,
        workspaceId: completion.workspaceId,
        campaignId: completion.campaign.id,
        slug: completion.campaign.slug,
        mobileNumber: draft.mobileNumber,
        createdAt: new Date().toISOString()
      });
      trackEvent(completion.restored ? "trial_workspace_restored" : "trial_workspace_created", {
        campaignId: completion.campaign.id,
        slug: completion.campaign.slug
      });
      setStep(4);
      setCreationLog((current) => [...current, "Preparing share cards, QR code, short URL, and preview"]);
      await wait(520);
      setStep(5);
      setCreationLog((current) => [
        ...current,
        "Welcome messages and next steps are prepared"
      ]);
      window.localStorage.removeItem(DRAFT_KEY);
    } catch (error) {
      provisionStartedRef.current = false;
      setStep(1);
      setOtpMessage(error instanceof Error ? error.message : "Campaign creation failed. Please try again.");
      trackEvent("onboarding_create_failed", {
        message: error instanceof Error ? error.message : "unknown"
      });
    } finally {
      setIsProvisioning(false);
    }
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
    if (step <= 0 || isProvisioning) return;
    setStep((current) => Math.max(0, current - 1));
  }

  if (!open) return null;

  const shareText = result ? buildShareText(result) : "";
  const canonicalShareUrl = result ? getCampaignPublicUrl(result.organization, result.campaign) : "";
  const encodedShareUrl = encodeURIComponent(canonicalShareUrl);
  const encodedShareText = encodeURIComponent(shareText);

  return (
    <AnimatePresence>
      <motion.div
        className="onboarding-backdrop"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.section
          aria-modal="true"
          className="onboarding-shell"
          initial={{ opacity: 0, scale: 0.98, y: 18 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.98, y: 18 }}
          role="dialog"
          aria-labelledby="onboarding-title"
        >
          <header className="onboarding-topbar">
            <button
              className="secondary-button icon-button"
              type="button"
              onClick={goBack}
              disabled={step === 0 || isProvisioning}
              aria-label={t("phase3.goBack")}
              title={t("phase3.goBack")}
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <span className="eyebrow">{t("phase3.eyebrow")}</span>
              <h2 id="onboarding-title">{t("phase3.headline")}</h2>
            </div>
            <button
              className="secondary-button icon-button"
              type="button"
              onClick={onClose}
              disabled={isProvisioning}
              aria-label={t("phase3.close")}
              title="Close onboarding"
            >
              <X size={18} />
            </button>
          </header>

          <nav className="onboarding-progress" aria-label={t("phase3.progress")}>
            {progressSteps.map((label, index) => (
              <span
                key={label}
                className={index <= step ? "active" : ""}
                aria-current={index === step ? "step" : undefined}
              >
                <strong>{index + 1}</strong>
                {t(`phase3.step${index}`)}
              </span>
            ))}
          </nav>

          <div className="onboarding-content" aria-live="polite">
            {step === 0 && (
              <form className="onboarding-form" onSubmit={submitBasics}>
                <div className="onboarding-intro-card">
                  <Sparkles size={24} />
                  <div>
                    <strong>{t("phase3.introTitle")}</strong>
                    <p>{t("phase3.introBody")}</p>
                  </div>
                </div>

                <label className="field">
                  <span className="label">{t("phase3.campaignName")}</span>
                  <input
                    autoFocus
                    value={draft.campaignName}
                    onChange={(event) => updateDraft({ campaignName: event.target.value })}
                    placeholder={t("phase3.campaignPlaceholder")}
                    aria-invalid={Boolean(errors.campaignName)}
                  />
                  {errors.campaignName && <small className="field-error">{errors.campaignName}</small>}
                </label>

                <label className="field">
                  <span className="label">{t("phase3.campaignGoal")}</span>
                  <textarea
                    value={draft.campaignGoal}
                    onChange={(event) => updateDraft({ campaignGoal: event.target.value })}
                    placeholder={t("phase3.goalPlaceholder")}
                    rows={3}
                    aria-invalid={Boolean(errors.campaignGoal)}
                  />
                  {errors.campaignGoal && <small className="field-error">{errors.campaignGoal}</small>}
                </label>

                <div className="onboarding-two">
                  <label className="field">
                    <span className="label">{t("phase3.orgName")}</span>
                    <input
                      value={draft.businessName}
                      onChange={(event) => updateDraft({ businessName: event.target.value })}
                      placeholder={t("phase3.orgPlaceholder")}
                      aria-invalid={Boolean(errors.businessName)}
                    />
                    {errors.businessName && <small className="field-error">{errors.businessName}</small>}
                  </label>
                  <label className="field">
                    <span className="label">{t("phase3.mobile")}</span>
                    <input
                      value={draft.mobileNumber}
                      onChange={(event) => updateDraft({ mobileNumber: event.target.value })}
                      placeholder="+91 98765 43210"
                      inputMode="tel"
                      aria-invalid={Boolean(errors.mobileNumber)}
                    />
                    {errors.mobileNumber && <small className="field-error">{errors.mobileNumber}</small>}
                  </label>
                </div>

                <div className="onboarding-two">
                  <label className="field">
                    <span className="label">{t("phase3.email")}</span>
                    <input
                      value={draft.email}
                      onChange={(event) => updateDraft({ email: event.target.value })}
                      placeholder="you@example.com"
                      type="email"
                      aria-invalid={Boolean(errors.email)}
                    />
                    {errors.email && <small className="field-error">{errors.email}</small>}
                  </label>
                  <label className="field">
                    <span className="label">{t("phase3.language")}</span>
                    <select
                      value={draft.language}
                      onChange={(event) => updateDraft({ language: event.target.value })}
                    >
                      {languageOptions.map((language) => (
                        <option key={language} value={language}>{language}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="field">
                  <span className="label">{t("phase3.country")}</span>
                  <select
                    value={draft.country}
                    onChange={(event) => updateDraft({ country: event.target.value })}
                  >
                    {countryOptions.map((country) => (
                      <option key={country} value={country}>{country}</option>
                    ))}
                  </select>
                  <small>
                    {t("phase3.suggestedCountry")}: {tracking.detectedCountry || t("phase3.unknown")} / {tracking.browserLanguage}
                  </small>
                </label>

                <div className="onboarding-actions">
                  <span><ShieldCheck size={16} /> {t("phase3.autoSave")}</span>
                  <button className="primary-button" type="submit">
                    {t("phase3.continueOtp")} <Smartphone size={18} />
                  </button>
                </div>
              </form>
            )}

            {step === 1 && (
              <section className="onboarding-verification">
                {availableOtpChannels.length > 1 && (
                  <label className="field">
                    <span className="label">Choose one verification channel</span>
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
                          {channel === "email" ? "Email" : channel === "sms" ? "SMS" : "WhatsApp"}
                        </option>
                      ))}
                    </select>
                    <small>Only one successful verification is required.</small>
                  </label>
                )}
                <div className="verification-card">
                  {selectedOtpChannel === "email" ? <Mail size={28} /> : <Smartphone size={28} />}
                  <div>
                    <span className="eyebrow">{t("phase3.passwordless")}</span>
                    <h3>{selectedOtpChannel === "email"
                      ? `Verify account email: ${draft.email}`
                      : `Verify ${selectedOtpChannel === "sms" ? "mobile" : "WhatsApp"}: ${maskPhone(draft.mobileNumber)}`}</h3>
                    <p>{selectedOtpChannel === "email"
                      ? "Supabase email authentication identifies the administrator and restores the workspace."
                      : `${selectedOtpChannel === "sms" ? "MSG91 SMS" : "WhatsApp"} verification securely binds this session to the verified number.`}</p>
                  </div>
                </div>

                <div className="otp-provider-card">
                  <div>
                    <strong>{selectedOtpChannel === "email"
                      ? "VoiceUp account verification"
                      : selectedOtpChannel === "sms" ? "MSG91 SMS verification" : "WhatsApp verification"}</strong>
                    <span>{selectedOtpChannel === "email"
                      ? "We will send the Supabase account code to your email."
                      : `We will send one code by ${selectedOtpChannel === "sms" ? "SMS" : "WhatsApp"}.`}</span>
                  </div>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={sendOtp}
                    disabled={isSendingOtp || resendSeconds > 0}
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
                  />
                </label>

                {otpMessage && (
                  <p className={otpMessageStatus === "error" ? "error-message" : "info-message"}>
                    {otpMessageStatus === "error"
                      ? <AlertCircle size={16} />
                      : otpMessageStatus === "success" ? <CheckCircle2 size={16} /> : <ShieldCheck size={16} />}
                    {otpMessage}
                  </p>
                )}

                <div className="onboarding-actions">
                  <button className="secondary-button" type="button" onClick={() => setStep(0)}>
                    <ArrowLeft size={16} /> {t("phase3.back")}
                  </button>
                  <button
                    className="primary-button"
                    type="button"
                    onClick={verifyOtp}
                    disabled={!(selectedOtpChannel === "email" ? emailOtpRequested : otpChallengeId) || !isOnboardingOtpInputComplete(otpInput, otpInputPolicy)}
                  >
                    {selectedOtpChannel === "email" ? "Verify email & continue" : t("phase3.verifyPublish")} <Sparkles size={18} />
                  </button>
                </div>
              </section>
            )}

            {step >= 2 && step < 5 && (
              <section className="onboarding-provisioning">
                <div className="provisioning-hero">
                  <Loader2 className="spin" size={32} />
                  <div>
                    <span className="eyebrow">{t("phase3.background")}</span>
                    <h3>{step === 2 ? t("phase3.createWorkspace") : t("phase3.generateAssets")}</h3>
                    <p>{t("phase3.provisionHint")}</p>
                  </div>
                </div>
                <ProvisioningSkeleton />
                <ul className="creation-log">
                  {creationLog.map((item) => (
                    <li key={item}><CheckCircle2 size={16} /> {item}</li>
                  ))}
                </ul>
              </section>
            )}

            {step === 5 && result && (
              <section className="onboarding-success">
                <div className="success-hero">
                  <CheckCircle2 size={38} />
                  <div>
                    <span className="eyebrow">{result.restored ? t("phase3.restored") : t("phase3.published")}</span>
                    <h3>{result.campaign.title}</h3>
                    <p>{result.campaign.description}</p>
                  </div>
                </div>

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

                {copyMessage && <p className="success-message">{copyMessage}</p>}

                <div className="share-option-grid" aria-label="Share campaign">
                  <a
                    className="secondary-link-button"
                    href={`https://www.facebook.com/sharer/sharer.php?u=${encodedShareUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "facebook" })}
                  >
                    <Share2 size={16} /> Facebook
                  </a>
                  <button className="secondary-button" type="button" onClick={() => copyText("Instagram caption", shareText)}>
                    <Copy size={16} /> Instagram
                  </button>
                  <a
                    className="secondary-link-button"
                    href={`https://twitter.com/intent/tweet?text=${encodedShareText}&url=${encodedShareUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "twitter_x" })}
                  >
                    <Share2 size={16} /> Twitter/X
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodedShareUrl}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "linkedin" })}
                  >
                    <Share2 size={16} /> LinkedIn
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`https://t.me/share/url?url=${encodedShareUrl}&text=${encodedShareText}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackEvent("share_clicked", { channel: "telegram" })}
                  >
                    <Send size={16} /> Telegram
                  </a>
                  <a
                    className="secondary-link-button"
                    href={`mailto:?subject=${encodeURIComponent(result.campaign.title)}&body=${encodedShareText}`}
                    onClick={() => trackEvent("share_clicked", { channel: "email" })}
                  >
                    <Mail size={16} /> Email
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
  );
}
