import { claimSupporterAccount, isUsableSupporterClaimGrant } from "../supporterAccountClaim";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Award,
  BadgeCheck,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardList,
  Copy,
  HeartHandshake,
  Home,
  Landmark,
  LockKeyhole,
  LogIn,
  LogOut,
  LayoutDashboard,
  Mail,
  MapPin,
  MessageCircle,
  QrCode,
  Share2,
  ShieldCheck,
  Smartphone,
  UserRound,
  Users,
  Volume2,
  VolumeX,
  X
} from "lucide-react";
import type {
  AuthorityRule,
  Campaign,
  Organization,
  ParticipationRequestLevel,
  ParticipationRequestSubmission,
  PublicParticipationRequest,
  Signer,
  SignerRequiredField
} from "../types";
import { getConfiguredGrowthShareMessages } from "../growth/configuration";
import type { GrowthShareContext, GrowthSupporterSnapshot } from "../growth/lifecycle";
import type { SupporterGrowthPortalModel } from "../growth/tree";
import type {
  LocationDeletions,
  LocationOverrides,
  LocationWithPin
} from "../geography";
import type { getCampaignMetrics } from "../lib";
import { Panel } from "../ui/Panel";
import { Field } from "../ui/Field";
import { DonationCard } from "../components/DonationCard";
import { IndiaLocationFields, preloadIndiaLocationFields } from "../components/IndiaLocationFieldsLazy";
import { resolveIndiaLocationCatalog } from "../components/indiaLocationCatalogResolver";
import { usePublicCampaignLocationCatalog } from "../components/usePublicCampaignLocationCatalog";
import { GlobalLocationFields } from "../components/GlobalLocationFields";
import { ReferralQrPreview } from "../components/ReferralQrPreview";
import { VoiceUpStoryCarousel } from "../components/VoiceUpStoryCarousel";
import { GauSammanApprovedContent } from "../components/GauSammanApprovedContent";
import { PublicCampaignCanonicalLocationDisplay } from "../businessOs/location/ui";
import {
  createObservedLocationReference,
  createUnverifiedLocationReference
} from "../businessOs/location/persistence/LocationReferenceGovernance.ts";
import type { PersistedLocationReference } from "../businessOs/location/persistence/PersistedLocationReference.ts";
import {
  PublicSupporterPhoto,
  type PublicSupporterPhotoCopy
} from "../components/PublicSupporterPhoto";
import { SupporterAccountClaimPanel } from "../components/SupporterAccountClaimPanel";
import { CampaignInlineAuthPanel } from "../components/CampaignInlineAuthPanel";
import { SupporterGrowthCenter, VoiceUpPublicPromotions } from "../components/SupporterGrowthCenter";
import type {
  SupporterAccountClaimGrant,
  SupporterAccountLink
} from "../supporterAccountClaim";
import { getCampaignLoginPath } from "../campaignAuthContext";
import {
  beginUniversalSupporterEnrollment,
  getUniversalSupporterEnrollmentStatus,  finalizeUniversalSupporterPassword,
  requestSecondarySupporterIdentifier,
  verifySecondarySupporterIdentifier,
  getCurrentSupporterIdentity,
  getSupporterAuthClient,
  logoutSupporter,
  verifySupporterIdentifierOtp
} from "../supporterAuth";
import "../gsaaV3AccountHeader.css";
import {
  loadOwnedSupporterDashboard,
  loadVoiceupAccessManifest,
  resolveCampaignSupporterDestination,
  type SupporterDashboardModel
} from "../accountAccess";
import { blankSigner } from "../constants";
import {
  isGaumataPublicHostname,
  isGoudhanProductionCampaign
} from "../config/goudhanProduction";
import {
  INDIAN_MOBILE_INPUT_MAX_LENGTH,
  getPublicCampaignPresentation,
  getPublicCampaignPresentationCopy,
  getSafeOtpDisplayMessage,
  getVisiblePublicMetrics,
  normalizeIndianMobileInput,
  sanitizePublicCampaignMediaUrl
} from "../config/publicCampaignPresentation";
import { LanguageSwitcher, useTranslation, type Language } from "../i18n";
import { getLocalizedCampaignContent } from "../i18n/campaignContent";
import {
  getAppealAuthority,
  getAuthorityOptionsForCampaign,
  getConfiguredAppealAuthority,
  getPublicAuthorityOptions,
  formatAuthorityDisplay
} from "../utils/authority";
import {
  applySignerLocationRestriction,
  formatLocationForCampaign,
  getCampaignGoalValue,
  getCampaignGeographyMode,
  getCampaignLocationLabels,
  getCampaignPublicUrl,
  getCampaignScope,
  getEffectiveSignerLocationRestrictionLevel,
  getLocationRestrictionMessage,
  getLockedLocationValues,
  renderCampaignMessage
} from "../utils/campaign";
import {
  downloadQrPosterSvg,
  getCampaignReferralUrl,
  getPersistedSupporterReferralCode,
  normalizeReferralCode
} from "../utils/referrals";
import {
  clearPublicSigningJourney,
  clearPublicSigningOtpState,
  canonicalPublicSigningPhone,
  getPublicSigningJourneyStorageKey,
  isValidPublicSignerEmail,
  readPublicSigningDraft,
  type PublicSigningStepId,
  type PublicSigningVerificationOutcome,
  writePublicSigningDraft
} from "../publicSigningJourney";
import { createConsentVersion } from "../utils/consent";
import {
  PARTICIPATION_REQUEST_LEVELS,
  createParticipationRequestIdempotencyKey,
  getMinimumParticipationLevels,
  parseParticipationRequestList,
  participationRequestFingerprint
} from "../movementRequests";
import "../publicSigningExperience.css";
import {
  invokePublicCampaignLocationCatalog,
  type PublicCampaignCustomLocation
} from "../backend";
import {
  clearSupporterRoutingPrecheck,
  precheckPublicSupporterRouting,
  readSupporterRoutingPrecheck,
  writeSupporterRoutingPrecheck,
  type PublicSupporterRoutingPrecheck
} from "../supporterRouting";
import { resolveCampaignVerificationPolicy } from "../universalIdentity";

interface PublicCampaignPageProps {
  campaign: Campaign;
  organization?: Organization;
  metrics: ReturnType<typeof getCampaignMetrics>;
  authority?: AuthorityRule;
  authorities: AuthorityRule[];
  campaignSigners: Signer[];
  publicForm: typeof blankSigner;
  setPublicForm: React.Dispatch<React.SetStateAction<typeof blankSigner>>;
  publicMessage: string;
  lastSignedSigner: Signer | null;
  supporterAccountClaimGrant?: SupporterAccountClaimGrant | null;
  linkedSupporterAccount?: SupporterAccountLink | null;
  onSupporterAccountLinked?: (link: SupporterAccountLink) => void;
  growthSnapshot?: GrowthSupporterSnapshot;
  growthPortal?: SupporterGrowthPortalModel;
  otpInput: string;
  setOtpInput: React.Dispatch<React.SetStateAction<string>>;
  otpMessage: string;
  onSendOtp: (method?: "screen_otp" | "phone_otp") => void | boolean | Promise<void | boolean>;
  onVerifyOtp: () => PublicSigningVerificationOutcome | Promise<PublicSigningVerificationOutcome>;
  onRetryVerifiedSupporterLookup?: () =>
    PublicSigningVerificationOutcome | Promise<PublicSigningVerificationOutcome>;
  locationOverrides: LocationOverrides;
  locationDeletions: LocationDeletions;
  customLocations?: PublicCampaignCustomLocation[];
  onGrowthShare?: (share: GrowthShareContext) => void;
  onUploadSupporterPhoto?: (file: File) => Promise<void>;
  onSaveDraft?: () => void | Promise<void>;
  onCommunicationConsentChange?: (granted: boolean) => void | Promise<void>;
  onSubmitMovementRequest?: (
    request: ParticipationRequestSubmission,
    idempotencyKey: string
  ) => Promise<PublicParticipationRequest>;
  movementRequests?: PublicParticipationRequest[];
  movementRequestsLoading?: boolean;
  movementRequestsError?: string;
  onRefreshMovementRequests?: () => void | Promise<void>;
  onSubmitCoordinatorApplication?: () => void | Promise<void>;
  onStartNewJourney: () => void;
  onSubmit: (event: FormEvent) => Signer | boolean | void | Promise<Signer | boolean | void>;
}

type SigningStepId = PublicSigningStepId;
type InvolvementPanel = "none" | "volunteer" | "coordinator";

interface CampaignSupporterSession {
  authUserId: string;
  campaignId: string;
  campaignSlug: string;
  name: string;
  email: string;
  dashboardPath: string;
  dashboard: SupporterDashboardModel | null;
  approvedVolunteer: boolean;
  authorizedCoordinator: boolean;
}

const signingSteps: Array<{ id: SigningStepId }> = [
  { id: "phone" },
  { id: "otp" },
  { id: "profile" },
  { id: "address" },
  { id: "review" },
  { id: "done" }
];

function isPublicFailureMessage(message: string) {
  return (
    /\([a-z][a-z0-9_]{1,63}\)\s*$/i.test(message) ||
    /\b(could not|failed|failure|expired|invalid|unavailable|required|outside|retry|error|blocked|has ended|past due|cancelled|not active|not currently open|reached its|reached the)\b/i.test(message) ||
    /^(create and publish|enter |request |please verify|verify your)/i.test(message)
  );
}

const participationRequestErrorCodes = new Set([
  "invalid_request_payload",
  "invalid_request_type",
  "invalid_coordinator_level",
  "invalid_minimum_level",
  "incomplete_request_geography",
  "request_consent_required",
  "support_completion_required",
  "otp_verification_required",
  "active_participation_request_exists",
  "busy"
]);

function participationRequestErrorCode(error: unknown): string {
  if (!error || typeof error !== "object" || !("code" in error)) return "";
  const code = String((error as { code?: string }).code ?? "");
  return participationRequestErrorCodes.has(code) ? code : "";
}

function formatParticipationRequestGeography(request: PublicParticipationRequest): string {
  return [
    request.geographicScope.country,
    request.geographicScope.state,
    request.geographicScope.district,
    request.geographicScope.block,
    request.geographicScope.panchayat,
    request.geographicScope.ward
  ].filter(Boolean).join(", ");
}

function getYouTubeEmbedUrl(value: string): string {
  if (!value.trim()) return "";
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    const videoId =
      hostname === "youtu.be"
        ? url.pathname.split("/").filter(Boolean)[0] ?? ""
        : hostname === "youtube.com" || hostname === "m.youtube.com"
          ? url.pathname.startsWith("/shorts/")
            ? url.pathname.split("/")[2] ?? ""
            : url.searchParams.get("v") ?? ""
          : "";
    return /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)
      ? `https://www.youtube-nocookie.com/embed/${videoId}`
      : "";
  } catch {
    return "";
  }
}

const publicSigningCopyEn = {
  steps: {
    phone: "Phone",
    otp: "Verify",
    profile: "Profile",
    address: "Details",
    review: "Review",
    done: "Done"
  },
  panelTitleComplete: "Signature complete",
  panelTitleSign: "Sign this campaign",
  secureSigning: "Secure signing",
  headerComplete: "Thank you for adding your voice.",
  headerActive: "Sign in about 60 seconds.",
  headerHelp: "Only required fields are shown first. Optional details stay available when needed.",
  invitedBy: "You were invited by",
  invitedFallback: "a campaign supporter",
  referralOptional: "Referral is optional and never affects your ability to sign.",
  phoneVerifiedBody: "Continue to sign, review your details, or share the campaign.",
  viewSignature: "View signature",
  referFriends: "Refer friends",
  phoneTitle: "Start with your phone",
  phoneHelp: "A six-digit code will appear on the next screen to protect this signing journey from automated submissions.",
  directPhoneHelp: "Enter your mobile number to continue to your profile.",
  smsPhoneHelp: "A six-digit verification code will be sent to your mobile number by SMS.",
  requestVerification: "Continue to verification",
  otpTitle: "Complete verification",
  otpHelp: "Enter the code shown below. This verifies the signing journey, not ownership of the mobile number.",
  smsOtpHelp: "Enter the code sent to your mobile number by SMS.",
  verifyCode: "Verify",
  verificationProtected: "Verification-protected participation",
  resendOtp: "Get a new code",
  phoneVerified: "Verification complete",
  verificationCompleteBody: "Signing verification is complete. Mobile number and email ownership were not verified.",
  profileTitle: "Your signature profile",
  profileHelp: "Enter the required signer details.",
  emailLabel: "Email",
  emailPlaceholder: "Email",
  authorityLabel: "Choose authority for your appeal",
  addOptionalDetails: "Add optional details",
  detailsTitle: "Required location and optional details",
  detailsHelp: "Location helps the campaign show where public support is coming from.",
  locationLimitTitle: "This campaign is limited to",
  addressLabel: "Address",
  addressPlaceholder: "House, street, locality",
  optionalDetails: "Contact and referral options",
  whatsappLabel: "WhatsApp number",
  whatsappPlaceholder: "If different from phone",
  telegramLabel: "Telegram handle or number",
  telegramPlaceholder: "@handle or number",
  referralLabel: "Referred by phone, name, or referral code",
  referralHelp: "Use a referrer phone, name, or code if someone invited you.",
  reviewTitle: "Review and sign",
  reviewHelp: "Confirm your support and submit your signature to this campaign.",
  reviewAuthority: "Authority",
  reviewReferral: "Referral",
  notEntered: "Not entered",
  none: "None",
  trustLabel: "Trust and privacy",
  privacyRespected: "Privacy respected",
  storedSecurely: "Stored securely only after successful submission",
  routedAuthority: "Prepared for the selected authority; delivery is not yet claimed",
  supportCheckbox: "I have read and support the campaign appeal/cause shown above.",
  consentRequiredInline: "Please review and accept both consent confirmations before signing.",
  doneBody: "Your voice has been recorded. Share this campaign to help it reach the next supporter.",
  locationLabels: {
    country: "Country",
    state: "State / Union Territory",
    district: "District",
    block: "Block / Tehsil / Taluk",
    panchayat: "Gram Panchayat / Ward",
    postalCode: "PIN / Postal Code"
  }
};

const publicSigningCopy: Record<Language, typeof publicSigningCopyEn> = {
  en: publicSigningCopyEn,
  hi: {
    steps: {
      phone: "फोन",
      otp: "सत्यापन",
      profile: "प्रोफाइल",
      address: "विवरण",
      review: "समीक्षा",
      done: "पूर्ण"
    },
    panelTitleComplete: "हस्ताक्षर पूर्ण",
    panelTitleSign: "इस अभियान पर हस्ताक्षर करें",
    secureSigning: "सुरक्षित हस्ताक्षर",
    headerComplete: "अपनी आवाज जोड़ने के लिए धन्यवाद।",
    headerActive: "लगभग 60 सेकंड में हस्ताक्षर करें।",
    headerHelp: "पहले केवल जरूरी जानकारी दिखाई जाती है। वैकल्पिक विवरण जरूरत पड़ने पर उपलब्ध हैं।",
    invitedBy: "आपको आमंत्रित किया",
    invitedFallback: "एक अभियान समर्थक",
    referralOptional: "रेफ़रल वैकल्पिक है और हस्ताक्षर करने की क्षमता को प्रभावित नहीं करता।",
    phoneVerifiedBody: "हस्ताक्षर जारी रखें, विवरण देखें, या अभियान साझा करें।",
    viewSignature: "हस्ताक्षर देखें",
    referFriends: "मित्रों को भेजें",
    phoneTitle: "अपने फोन से शुरू करें",
    phoneHelp: "स्वचालित प्रस्तुतियों से बचाने के लिए अगली स्क्रीन पर छह अंकों का कोड दिखेगा।",
    directPhoneHelp: "अपनी प्रोफ़ाइल पर जाने के लिए मोबाइल नंबर दर्ज करें।",
    smsPhoneHelp: "आपके मोबाइल नंबर पर एसएमएस से छह अंकों का सत्यापन कोड भेजा जाएगा।",
    requestVerification: "सत्यापन के लिए आगे बढ़ें",
    otpTitle: "सत्यापन पूरा करें",
    otpHelp: "नीचे दिखाया गया कोड दर्ज करें। यह हस्ताक्षर यात्रा को सत्यापित करता है, मोबाइल नंबर के स्वामित्व को नहीं।",
    smsOtpHelp: "अपने मोबाइल नंबर पर एसएमएस से भेजा गया कोड दर्ज करें।",
    verifyCode: "सत्यापित करें",
    verificationProtected: "सत्यापन-सुरक्षित भागीदारी",
    resendOtp: "नया कोड लें",
    phoneVerified: "सत्यापन पूरा हुआ",
    verificationCompleteBody: "हस्ताक्षर सत्यापन पूरा हुआ। मोबाइल नंबर और ईमेल के स्वामित्व का सत्यापन नहीं किया गया।",
    profileTitle: "आपका हस्ताक्षर प्रोफाइल",
    profileHelp: "जरूरी समर्थक विवरण दर्ज करें।",
    emailLabel: "ईमेल",
    emailPlaceholder: "ईमेल",
    authorityLabel: "अपील के लिए अधिकारी चुनें",
    addOptionalDetails: "वैकल्पिक विवरण जोड़ें",
    detailsTitle: "जरूरी स्थान और वैकल्पिक विवरण",
    detailsHelp: "स्थान से अभियान को सार्वजनिक समर्थन का क्षेत्र दिखाने में मदद मिलती है।",
    locationLimitTitle: "यह अभियान सीमित है",
    addressLabel: "पता",
    addressPlaceholder: "घर, सड़क, मोहल्ला",
    optionalDetails: "संपर्क और रेफ़रल विकल्प",
    whatsappLabel: "WhatsApp नंबर",
    whatsappPlaceholder: "यदि फोन से अलग है",
    telegramLabel: "Telegram हैंडल या नंबर",
    telegramPlaceholder: "@handle या नंबर",
    referralLabel: "रेफ़र करने वाले का फोन, नाम, या कोड",
    referralHelp: "यदि किसी ने आमंत्रित किया है तो फोन, नाम, या कोड दर्ज करें।",
    reviewTitle: "समीक्षा करें और हस्ताक्षर करें",
    reviewHelp: "अपना समर्थन पुष्टि करें और हस्ताक्षर जमा करें।",
    reviewAuthority: "अधिकारी",
    reviewReferral: "रेफ़रल",
    notEntered: "दर्ज नहीं",
    none: "कोई नहीं",
    trustLabel: "विश्वास और गोपनीयता",
    privacyRespected: "गोपनीयता का सम्मान",
    storedSecurely: "सफल जमा करने के बाद ही सुरक्षित रूप से संग्रहीत",
    routedAuthority: "चयनित अधिकारी के लिए तैयार; भेजे जाने का अभी दावा नहीं किया गया है",
    supportCheckbox: "मैंने ऊपर दिखाए गए अभियान अपील/कारण को पढ़ा है और समर्थन करता/करती हूं।",
    consentRequiredInline: "हस्ताक्षर करने से पहले दोनों सहमति पुष्टिकरण स्वीकार करें।",
    doneBody: "आपकी आवाज दर्ज हो गई है। अगले समर्थक तक पहुंचने के लिए अभियान साझा करें।",
    locationLabels: {
      country: "देश",
      state: "राज्य / केंद्र शासित प्रदेश",
      district: "जिला",
      block: "ब्लॉक / तहसील / तालुक",
      panchayat: "ग्राम पंचायत / वार्ड",
      postalCode: "PIN / पोस्टल कोड"
    }
  },
  or: {
    steps: {
      phone: "ଫୋନ",
      otp: "ଯାଞ୍ଚ",
      profile: "ପ୍ରୋଫାଇଲ",
      address: "ବିବରଣୀ",
      review: "ସମୀକ୍ଷା",
      done: "ସମ୍ପୂର୍ଣ୍ଣ"
    },
    panelTitleComplete: "ସହି ସମ୍ପୂର୍ଣ୍ଣ",
    panelTitleSign: "ଏହି ଅଭିଯାନରେ ସହି କରନ୍ତୁ",
    secureSigning: "ସୁରକ୍ଷିତ ସହି",
    headerComplete: "ଆପଣଙ୍କ ଆବାଜ ଯୋଡିଥିବାରୁ ଧନ୍ୟବାଦ।",
    headerActive: "ପ୍ରାୟ 60 ସେକେଣ୍ଡରେ ସହି କରନ୍ତୁ।",
    headerHelp: "ପ୍ରଥମେ କେବଳ ଆବଶ୍ୟକ ତଥ୍ୟ ଦେଖାଯାଏ। ବୈକଳ୍ପିକ ବିବରଣୀ ଆବଶ୍ୟକ ହେଲେ ଉପଲବ୍ଧ ରହେ।",
    invitedBy: "ଆପଣଙ୍କୁ ଆମନ୍ତ୍ରଣ କରିଛନ୍ତି",
    invitedFallback: "ଏକ ଅଭିଯାନ ସମର୍ଥକ",
    referralOptional: "ରେଫରାଲ ବୈକଳ୍ପିକ ଏବଂ ସହି କରିବାକୁ ପ୍ରଭାବିତ କରେ ନାହିଁ।",
    phoneVerifiedBody: "ସହି ଜାରି ରଖନ୍ତୁ, ବିବରଣୀ ଦେଖନ୍ତୁ, କିମ୍ବା ଅଭିଯାନ ସେୟାର କରନ୍ତୁ।",
    viewSignature: "ସହି ଦେଖନ୍ତୁ",
    referFriends: "ମିତ୍ରଙ୍କୁ ପଠାନ୍ତୁ",
    phoneTitle: "ଆପଣଙ୍କ ଫୋନରୁ ଆରମ୍ଭ କରନ୍ତୁ",
    phoneHelp: "ସ୍ୱୟଂଚାଳିତ ଦାଖଲକୁ ରୋକିବା ପାଇଁ ପରବର୍ତ୍ତୀ ସ୍କ୍ରିନରେ ଛଅ ଅଙ୍କର କୋଡ୍ ଦେଖାଯିବ।",
    directPhoneHelp: "ଆପଣଙ୍କ ପ୍ରୋଫାଇଲକୁ ଯିବା ପାଇଁ ମୋବାଇଲ ନମ୍ବର ଦିଅନ୍ତୁ।",
    smsPhoneHelp: "ଆପଣଙ୍କ ମୋବାଇଲ ନମ୍ବରକୁ ଏସଏମଏସ ମାଧ୍ୟମରେ ଛଅ ଅଙ୍କର ଯାଞ୍ଚ କୋଡ୍ ପଠାଯିବ।",
    requestVerification: "ଯାଞ୍ଚ ପାଇଁ ଆଗକୁ ବଢ଼ନ୍ତୁ",
    otpTitle: "ଯାଞ୍ଚ ସମ୍ପୂର୍ଣ୍ଣ କରନ୍ତୁ",
    otpHelp: "ତଳେ ଦେଖାଯାଇଥିବା କୋଡ୍ ଦିଅନ୍ତୁ। ଏହା ସହି ପ୍ରକ୍ରିୟାକୁ ଯାଞ୍ଚ କରେ, ମୋବାଇଲ ନମ୍ବର ମାଲିକାନାକୁ ନୁହେଁ।",
    smsOtpHelp: "ଆପଣଙ୍କ ମୋବାଇଲକୁ ଏସଏମଏସରେ ପଠାଯାଇଥିବା କୋଡ୍ ଦିଅନ୍ତୁ।",
    verifyCode: "ଯାଞ୍ଚ କରନ୍ତୁ",
    verificationProtected: "ଯାଞ୍ଚ-ସୁରକ୍ଷିତ ଅଂଶଗ୍ରହଣ",
    resendOtp: "ନୂଆ କୋଡ୍ ନିଅନ୍ତୁ",
    phoneVerified: "ଯାଞ୍ଚ ସମ୍ପୂର୍ଣ୍ଣ",
    verificationCompleteBody: "ସହି ଯାଞ୍ଚ ସମ୍ପୂର୍ଣ୍ଣ ହୋଇଛି। ମୋବାଇଲ ନମ୍ବର ଓ ଇମେଲ୍ ମାଲିକାନା ଯାଞ୍ଚ ହୋଇନାହିଁ।",
    profileTitle: "ଆପଣଙ୍କ ସହି ପ୍ରୋଫାଇଲ",
    profileHelp: "ଆବଶ୍ୟକ ସମର୍ଥକ ବିବରଣୀ ଦିଅନ୍ତୁ।",
    emailLabel: "ଇମେଲ",
    emailPlaceholder: "ଇମେଲ",
    authorityLabel: "ଆପଣଙ୍କ ଅପିଲ ପାଇଁ କର୍ତ୍ତୃପକ୍ଷ ବାଛନ୍ତୁ",
    addOptionalDetails: "ବୈକଳ୍ପିକ ବିବରଣୀ ଯୋଡନ୍ତୁ",
    detailsTitle: "ଆବଶ୍ୟକ ସ୍ଥାନ ଏବଂ ବୈକଳ୍ପିକ ବିବରଣୀ",
    detailsHelp: "ସ୍ଥାନ ଅଭିଯାନକୁ ସମର୍ଥନ କେଉଁଠାରୁ ଆସୁଛି ଦେଖାଇବାରେ ସାହାଯ୍ୟ କରେ।",
    locationLimitTitle: "ଏହି ଅଭିଯାନ ସୀମିତ",
    addressLabel: "ଠିକଣା",
    addressPlaceholder: "ଘର, ରାସ୍ତା, ସ୍ଥାନୀୟ ଅଞ୍ଚଳ",
    optionalDetails: "ଯୋଗାଯୋଗ ଏବଂ ରେଫରାଲ ବିକଳ୍ପ",
    whatsappLabel: "WhatsApp ନମ୍ବର",
    whatsappPlaceholder: "ଫୋନରୁ ଭିନ୍ନ ହେଲେ",
    telegramLabel: "Telegram ହ୍ୟାଣ୍ଡଲ କିମ୍ବା ନମ୍ବର",
    telegramPlaceholder: "@handle କିମ୍ବା ନମ୍ବର",
    referralLabel: "ରେଫର କରିଥିବା ଫୋନ, ନାମ, କିମ୍ବା କୋଡ୍",
    referralHelp: "କେହି ଆମନ୍ତ୍ରଣ କରିଥିଲେ ଫୋନ, ନାମ, କିମ୍ବା କୋଡ୍ ବ୍ୟବହାର କରନ୍ତୁ।",
    reviewTitle: "ସମୀକ୍ଷା କରନ୍ତୁ ଏବଂ ସହି କରନ୍ତୁ",
    reviewHelp: "ଆପଣଙ୍କ ସମର୍ଥନ ନିଶ୍ଚିତ କରି ସହି ଦାଖଲ କରନ୍ତୁ।",
    reviewAuthority: "କର୍ତ୍ତୃପକ୍ଷ",
    reviewReferral: "ରେଫରାଲ",
    notEntered: "ଦିଆଯାଇନାହିଁ",
    none: "କିଛି ନାହିଁ",
    trustLabel: "ଭରସା ଏବଂ ଗୋପନୀୟତା",
    privacyRespected: "ଗୋପନୀୟତାର ସମ୍ମାନ",
    storedSecurely: "ସଫଳ ଦାଖଲ ପରେ ମାତ୍ର ସୁରକ୍ଷିତ ଭାବେ ସଂରକ୍ଷିତ",
    routedAuthority: "ଚୟିତ କର୍ତ୍ତୃପକ୍ଷଙ୍କ ପାଇଁ ପ୍ରସ୍ତୁତ; ପଠାଯାଇଥିବା ଦାବି ଏପର୍ଯ୍ୟନ୍ତ କରାଯାଇନାହିଁ",
    supportCheckbox: "ମୁଁ ଉପରେ ଦେଖାଯାଇଥିବା ଅଭିଯାନ ଅପିଲ/କାରଣ ପଢିଛି ଏବଂ ସମର୍ଥନ କରୁଛି।",
    consentRequiredInline: "ସହି କରିବା ପୂର୍ବରୁ ଦୁଇଟି ସମ୍ମତି ନିଶ୍ଚିତକରଣ ଗ୍ରହଣ କରନ୍ତୁ।",
    doneBody: "ଆପଣଙ୍କ ଆବାଜ ରେକର୍ଡ ହୋଇଛି। ପରବର୍ତ୍ତୀ ସମର୍ଥକଙ୍କୁ ପହଞ୍ଚିବା ପାଇଁ ଅଭିଯାନ ସେୟାର କରନ୍ତୁ।",
    locationLabels: {
      country: "ଦେଶ",
      state: "ରାଜ୍ୟ / କେନ୍ଦ୍ରଶାସିତ ଅଞ୍ଚଳ",
      district: "ଜିଲ୍ଲା",
      block: "ବ୍ଲକ / ତହସିଲ / ତାଲୁକ",
      panchayat: "ଗ୍ରାମ ପଞ୍ଚାୟତ / ୱାର୍ଡ",
      postalCode: "PIN / ପୋଷ୍ଟାଲ କୋଡ୍"
    }
  }
};

interface PublicExperienceCopy {
  signNow: string;
  campaignAtGlance: string;
  locationTitle: string;
  locationHelp: string;
  submitWorking: string;
  otpSending: string;
  otpVerifying: string;
  optionalNext: string;
  helpOrganise: string;
  notNow: string;
  learnMore: string;
  becomeCoordinator: string;
  coordinatorLearn: string;
  coordinatorHandoff: string;
  coordinatorContact: string;
  coordinatorPending: string;
  nationwideReach: string;
  statesReached: string;
  districtsReached: string;
  paperSupporters: string;
  remainingToGoal: string;
  structuredLocationTitle: string;
  structuredLocationHelp: string;
  paperReminderTitle: string;
  paperReminderWithCount: string;
  paperReminderEmpty: string;
  photo: PublicSupporterPhotoCopy;
}

const publicExperienceCopyEn: PublicExperienceCopy = {
  signNow: "SIGN NOW",
  campaignAtGlance: "Campaign at a glance",
  locationTitle: "Location (Optional)",
  locationHelp: "Location is optional. Choose your administrative area using the fields below.",
  submitWorking: "Recording support...",
  otpSending: "Sending...",
  otpVerifying: "Verifying...",
  optionalNext: "Optional next steps",
  helpOrganise: "Would you like to help organise this campaign?",
  notNow: "Not Now",
  learnMore: "Learn More",
  becomeCoordinator: "Become Coordinator",
  coordinatorLearn: "Coordinators help organise verified local activity through the existing campaign hierarchy.",
  coordinatorHandoff: "For security, a campaign manager must create the invited coordinator inside Coordinator Network.",
  coordinatorContact: "Request an invitation",
  coordinatorPending: "Invitation requested",
  nationwideReach: "Nationwide campaign reach",
  statesReached: "States / UTs reached",
  districtsReached: "Districts reached",
  paperSupporters: "Paper signatures",
  remainingToGoal: "Verified support needed",
  structuredLocationTitle: "Confirmed administrative path",
  structuredLocationHelp: "Matched against the India geography hierarchy. Review every field before signing.",
  paperReminderTitle: "Already signed on paper?",
  paperReminderWithCount: "{count} paper signatures are already included. Use the same mobile number so duplicates can be identified safely.",
  paperReminderEmpty: "Use the same mobile number if you signed a paper sheet. Paper entries may require review before appearing in totals.",
  photo: {
    title: "Optional private photo",
    help: "Add a profile photo after signing",
    selfie: "Take Selfie",
    rearCamera: "Rear Camera",
    choosePhoto: "Upload",
    skip: "Skip",
    retake: "Retake",
    rotate: "Rotate",
    crop: "Crop / zoom",
    lighting: "Use even lighting and keep your face inside the preview. The photo stays private.",
    upload: "Upload privately",
    uploading: "Uploading...",
    uploaded: "Private photo uploaded.",
    invalidImage: "Choose a JPEG, PNG, or WebP image up to 5 MB.",
    uploadFailed: "Private photo upload failed."
  }
};

const publicExperienceCopy: Record<Language, PublicExperienceCopy> = {
  en: publicExperienceCopyEn,
  hi: {
    signNow: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
    campaignAtGlance: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚ÂÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
  locationTitle: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ (ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢)",
    locationHelp: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã…Â¡ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¶ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã…Â¡ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤",
    submitWorking: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã…â€œ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ...",
    otpSending: "ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ...",
    otpVerifying: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ...",
    optionalNext: "ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â®",
    helpOrganise: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚Âª ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â¸ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¦ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã…Â¡ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡?",
    notNow: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
    learnMore: "ÃƒÂ Ã‚Â¤Ã¢â‚¬ÂÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
    becomeCoordinator: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
    coordinatorLearn: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã…â€™ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â® ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â§ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â® ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã‚Â¯ ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â§ÃƒÂ Ã‚Â¤Ã‚Â¿ ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤",
    coordinatorHandoff: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â§ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¥Ã‚Â¤",
    coordinatorContact: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â£ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â§ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
    coordinatorPending: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â£ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â§ ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾",
    nationwideReach: "ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂÃƒÂ Ã‚Â¤Ã…Â¡",
    statesReached: "ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ / ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â¶ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â¶",
    districtsReached: "ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡",
    paperSupporters: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â°",
    remainingToGoal: "ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¥ÃƒÂ Ã‚Â¤Ã‚Â¨",
    structuredLocationTitle: "ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã…Â¸ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¶ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã¢â‚¬â€",
    structuredLocationHelp: "ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â­ÃƒÂ Ã‚Â¥Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â® ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤",
    paperReminderTitle: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡?",
    paperReminderWithCount: "{count} ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¶ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â¡ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã…Â¸ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Âª ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã…Â¡ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã¢â‚¬Â°ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤",
    paperReminderEmpty: "ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â¿ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¶ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã…Â¸ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã¢â‚¬Â°ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¥Ã‚Â¤",
    photo: {
      title: "ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹",
      help: "ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â·ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¬ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¦ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
      selfie: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
      rearCamera: "ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã¢â‚¬ÂºÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‹â€ ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¾",
      choosePhoto: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡",
      skip: "ÃƒÂ Ã‚Â¤Ã¢â‚¬ÂºÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
      retake: "ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
      rotate: "ÃƒÂ Ã‚Â¤Ã‹Å“ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â",
      crop: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â°ÃƒÂ Ã‚Â¤Ã‚Âª / ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â®",
      lighting: "ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¤Ã‚Â®ÃƒÂ Ã‚Â¤Ã‚Â¾ÃƒÂ Ã‚Â¤Ã‚Â¨ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¶ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã¢â‚¬â€œÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬ÂÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã…Â¡ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¥Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Â¦ÃƒÂ Ã‚Â¤Ã‚Â° ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã¢â‚¬â€œÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬â€ÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ÃƒÂ Ã‚Â¥Ã‚Â¤",
      upload: "ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¤Ã‚Âª ÃƒÂ Ã‚Â¤Ã‚Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡",
      uploading: "ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã‚Â°ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¤Ã‚Â¾ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‹â€ ...",
      uploaded: "ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‹â€ ÃƒÂ Ã‚Â¥Ã‚Â¤",
      invalidImage: "5 MB ÃƒÂ Ã‚Â¤Ã‚Â¤ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¢ JPEG, PNG ÃƒÂ Ã‚Â¤Ã‚Â¯ÃƒÂ Ã‚Â¤Ã‚Â¾ WebP ÃƒÂ Ã‚Â¤Ã¢â‚¬ÂºÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¿ ÃƒÂ Ã‚Â¤Ã…Â¡ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¤Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¥Ã‚Â¤",
      uploadFailed: "ÃƒÂ Ã‚Â¤Ã‚Â¨ÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã…â€œÃƒÂ Ã‚Â¥Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â¼ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã…Â¸ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¤Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¤Ã‚ÂªÃƒÂ Ã‚Â¤Ã‚Â²ÃƒÂ Ã‚Â¥Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¤Ã‚Â¡ ÃƒÂ Ã‚Â¤Ã‚ÂµÃƒÂ Ã‚Â¤Ã‚Â¿ÃƒÂ Ã‚Â¤Ã‚Â«ÃƒÂ Ã‚Â¤Ã‚Â² ÃƒÂ Ã‚Â¤Ã‚Â¹ÃƒÂ Ã‚Â¥Ã‚ÂÃƒÂ Ã‚Â¤Ã‹â€ ÃƒÂ Ã‚Â¥Ã‚Â¤"
    }
  },
  or: {
    signNow: "ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
    campaignAtGlance: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã…â€œÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡",
  locationTitle: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ (ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‹â€ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢)",
    locationHelp: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‹â€ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â¬Ã‚Â¼ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¶ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤",
    submitWorking: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¿...",
    otpSending: "ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¿...",
    otpVerifying: "ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã…Â¾ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã…Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¿...",
    optionalNext: "ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‹â€ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¦ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Âª",
    helpOrganise: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â£ ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¿?",
    notNow: "ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â",
    learnMore: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â§ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã…â€œÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â£ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
    becomeCoordinator: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã‚Â±ÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
    coordinatorLearn: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã‚Â±ÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¦ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â® ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â§ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ÃƒÂ Ã‚Â­Ã…Â¸ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Âª ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¥Ã‚Â¤",
    coordinatorHandoff: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â¬Ã‚Â¾ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã…Â¡ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã¢â€žÂ¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã‚Â±ÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã‚Â±ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã‚Â±ÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã†â€™ÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â¬Ã‚Â¼ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¥Ã‚Â¤",
    coordinatorContact: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â£ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â§ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
    coordinatorPending: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â£ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â§ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¿",
    nationwideReach: "ÃƒÂ Ã‚Â¬Ã‚Â¦ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â¶ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã¢â€šÂ¬ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã…Â¾ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã…Â¡",
    statesReached: "ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã…â€œÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ / ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¦ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¶ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã…Â¾ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã…Â¡ÃƒÂ Ã‚Â¬Ã‚Â³",
    districtsReached: "ÃƒÂ Ã‚Â¬Ã…â€œÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â¬Ã‚Â¾",
    paperSupporters: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã…â€œ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿",
    remainingToGoal: "ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¨",
    structuredLocationTitle: "ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¶ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã…Â¡ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¶ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¥",
    structuredLocationHelp: "ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â­Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â³ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¦ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â® ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â³ ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â¬Ã‚Â¾ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤",
    paperReminderTitle: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â£ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã…â€œÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¿?",
    paperReminderWithCount: "{count} ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã…â€œ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â² ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã…Â¡ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã…Â¸ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤",
    paperReminderEmpty: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã…â€œ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ¢Ã¢â€šÂ¬Ã…â€™ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¥ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â° ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã¢â‚¬Å¡ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬â€ÃƒÂ Ã‚Â¬Ã…â€œ ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â£ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â€šÂ¬ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â·ÃƒÂ Ã‚Â¬Ã‚Â¾ ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¥Ã‚Â¤",
    photo: {
      title: "ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã‹â€ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã‹Å“ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹",
      help: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â¬Ã‚Â¼ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
      selfie: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
      rearCamera: "ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã¢â‚¬Âº ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¾",
      choosePhoto: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â­Ã‚Â",
      skip: "ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â¬Ã‚Â¼ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
      retake: "ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â£ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
      rotate: "ÃƒÂ Ã‚Â¬Ã‹Å“ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
      crop: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚Â / ÃƒÂ Ã‚Â¬Ã…â€œÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã‚Â",
      lighting: "ÃƒÂ Ã‚Â¬Ã‚Â¸ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¨ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬â€œÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã¢â‚¬Å¡ ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚ÂÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬â€œÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤ ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¬Ã‹Å“ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¥Ã‚Â¤",
      upload: "ÃƒÂ Ã‚Â¬Ã‹Å“ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â­ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚Â",
      uploading: "ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã¢â‚¬Â°ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¿...",
      uploaded: "ÃƒÂ Ã‚Â¬Ã‹Å“ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¹ÃƒÂ Ã‚Â­Ã¢â‚¬Â¡ÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¥Ã‚Â¤",
      invalidImage: "5 MB ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¯ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â­Ã…Â¸ÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ JPEG, PNG ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¢ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â®ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ WebP ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¿ ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¾ÃƒÂ Ã‚Â¬Ã¢â‚¬ÂºÃƒÂ Ã‚Â¬Ã‚Â¨ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¬Ã‚Â¤ÃƒÂ Ã‚Â­Ã‚ÂÃƒÂ Ã‚Â¥Ã‚Â¤",
      uploadFailed: "ÃƒÂ Ã‚Â¬Ã‹Å“ÃƒÂ Ã‚Â¬Ã‚Â°ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¡ ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã…Â¸ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ ÃƒÂ Ã‚Â¬Ã¢â‚¬Â¦ÃƒÂ Ã‚Â¬Ã‚ÂªÃƒÂ Ã‚Â¬Ã‚Â²ÃƒÂ Ã‚Â­Ã¢â‚¬Â¹ÃƒÂ Ã‚Â¬Ã‚Â¡ÃƒÂ Ã‚Â­Ã‚Â ÃƒÂ Ã‚Â¬Ã‚Â¬ÃƒÂ Ã‚Â¬Ã‚Â¿ÃƒÂ Ã‚Â¬Ã‚Â«ÃƒÂ Ã‚Â¬Ã‚Â³ÃƒÂ Ã‚Â¥Ã‚Â¤"
    }
  }
};

function isContinuingSamePublicPhoneIdentity(previousPhone: string, nextPhone: string): boolean {
  if (!previousPhone || !nextPhone) return false;
  return previousPhone.startsWith(nextPhone) || nextPhone.startsWith(previousPhone);
}

function shouldStartNewJourneyForPhoneInput(
  previousPhone: string,
  nextPhone: string,
  form: Pick<typeof blankSigner, "otpVerified" | "otpChallengeId" | "otpVerificationToken">
): boolean {
  if (previousPhone === nextPhone) return false;
  if (form.otpVerified || form.otpChallengeId || form.otpVerificationToken) return true;
  return !isContinuingSamePublicPhoneIdentity(previousPhone, nextPhone);
}

function useGeographyPreload(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;

    let cancelled = false;

    const preload = () => {
      if (!cancelled) preloadIndiaLocationFields();
    };

    const timer = window.setTimeout(preload, 400);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
}
export function PublicCampaignPage({
  campaign,
  organization,
  metrics,
  authority,
  authorities,
  campaignSigners,
  publicForm,
  setPublicForm,
  publicMessage,
  lastSignedSigner,
  supporterAccountClaimGrant = null,
  linkedSupporterAccount = null,
  onSupporterAccountLinked,
  otpInput,
  setOtpInput,
  otpMessage,
  onSendOtp,
  onVerifyOtp,
  onRetryVerifiedSupporterLookup = onVerifyOtp,
  locationOverrides,
  locationDeletions,
  customLocations = [],
  onGrowthShare,
  onUploadSupporterPhoto,
  onSaveDraft,
  onCommunicationConsentChange,
  onSubmitMovementRequest,
  movementRequests,
  movementRequestsLoading = false,
  movementRequestsError = "",
  onRefreshMovementRequests,
  onSubmitCoordinatorApplication,
  onStartNewJourney,
  onSubmit
}: PublicCampaignPageProps) {
  useGeographyPreload();
  const { language, t } = useTranslation();
  const premiumPresentation = getPublicCampaignPresentation(campaign.slug);
  const presentationCopy = premiumPresentation
    ? getPublicCampaignPresentationCopy(premiumPresentation, language)
    : null;
  const isGoudhanExperience =
    Boolean(premiumPresentation) &&
    isGoudhanProductionCampaign(campaign, organization);
  const isGaumataHost =
    typeof window !== "undefined" &&
    isGaumataPublicHostname(window.location.hostname);
  const isGaumataCampaignExperience = isGoudhanExperience && isGaumataHost;
  const campaignHeroImage = sanitizePublicCampaignMediaUrl(campaign.heroImage);
  const campaignSupportingArtwork =
    premiumPresentation &&
    campaignHeroImage === premiumPresentation.placeholderHeroAsset
      ? ""
      : campaignHeroImage;
  const campaignHeroArtwork = sanitizePublicCampaignMediaUrl(
    premiumPresentation?.heroAsset.trim() || campaignSupportingArtwork
  );
  const displayCampaign: Campaign = isGoudhanExperience
    ? {
        ...campaign,
        title: t("goudhanCampaign.title"),
        description: t("goudhanCampaign.summary"),
        appealContent: t("goudhanCampaign.appeal"),
        socialShareText: t("goudhanCampaign.share"),
        thankYouMessage: t("goudhanCampaign.thankYou"),
        qrLabel: t("goudhanCampaign.qrLabel"),
        consentText: t("goudhanCampaign.consent"),
        heroImage: campaignHeroImage
      }
    : {
        ...campaign,
        ...getLocalizedCampaignContent(campaign, language),
        heroImage: campaignHeroImage
      };
  const campaignAccountAccessPath = getCampaignLoginPath({
    campaignId: campaign.id,
    campaignSlug: campaign.slug
  });
  const publicOrganizationLabel = organization?.name?.trim() ?? "";
  const configuredAuthorityOptions = getAuthorityOptionsForCampaign(campaign, authorities);
  const publicAuthorityOptions = isGaumataCampaignExperience
    ? configuredAuthorityOptions
    : getPublicAuthorityOptions(campaign, authorities);
  const campaignConfiguredAuthority =
    getConfiguredAppealAuthority(campaign, authorities);
  const configuredAuthority = authority ?? campaignConfiguredAuthority;
  const hasConfiguredAuthority = Boolean(configuredAuthority);
  const showNeutralAuthority =
    isGaumataCampaignExperience && !hasConfiguredAuthority;
  const resolvedAuthority = configuredAuthority ?? getAppealAuthority(campaign);
  const isGlobalMode = getCampaignGeographyMode(campaign) === "global";
  const locationLabels = getCampaignLocationLabels(campaign);
  const signerRestrictionLevel = getEffectiveSignerLocationRestrictionLevel(campaign, organization);
  const restrictedPublicForm = applySignerLocationRestriction(campaign, publicForm, organization);
  const publicLocationForm =
    isGlobalMode && getCampaignScope(campaign) !== "global" && campaign.country && !restrictedPublicForm.country
      ? { ...restrictedPublicForm, country: campaign.country }
      : restrictedPublicForm;
  const restrictionMessage = getLocationRestrictionMessage(campaign, organization);
  const lockedLocation = {
    ...(isGlobalMode && getCampaignScope(campaign) !== "global" && campaign.country
      ? { country: campaign.country }
      : {}),
    ...getLockedLocationValues(campaign, signerRestrictionLevel)
  };
  const lockedLocationParts = formatLocationForCampaign(campaign, lockedLocation).split(", ").filter(Boolean);
  const publicIndiaAllowedLocation = lockedLocation.state?.trim() ? lockedLocation : undefined;
  const campaignCustomLocations = (campaign as Campaign & { customLocations?: unknown }).customLocations;
  const publicCampaignLocationCatalog = usePublicCampaignLocationCatalog(campaign.slug, publicLocationForm);
  const signerLocationCatalog = useMemo(
    () => resolveIndiaLocationCatalog(
      [...customLocations, ...publicCampaignLocationCatalog.locations],
      campaignCustomLocations
    ),
    [campaignCustomLocations, customLocations, publicCampaignLocationCatalog.locations]
  );
  const requiredFields = campaign.requiredFields ?? [];
  const verificationPolicy = resolveCampaignVerificationPolicy(campaign);
  const directParticipation = verificationPolicy.direct;
  const [selectedVerificationMethod, setSelectedVerificationMethod] = useState<"screen_otp" | "phone_otp">(
    verificationPolicy.screenEnabled || verificationPolicy.legacyScreenFallback ? "screen_otp" : "phone_otp"
  );
  const copy = publicSigningCopy[language];
  const phoneHelp = directParticipation
    ? copy.directPhoneHelp
    : selectedVerificationMethod === "phone_otp" ? copy.smsPhoneHelp : copy.phoneHelp;
  const otpHelp = (publicForm.verificationMethod ?? selectedVerificationMethod) === "phone_otp"
    ? copy.smsOtpHelp : copy.otpHelp;
  const experienceCopy = publicExperienceCopy[language];
  const addressLabel = copy.addressLabel;
  const addressPlaceholder = copy.addressPlaceholder;
  const locationSectionTitle = isGoudhanExperience
    ? t("goudhanCampaign.locationTitle")
    : experienceCopy.locationTitle;
  const locationSectionHelp = isGoudhanExperience
    ? t("goudhanCampaign.locationHelp")
    : experienceCopy.locationHelp;
  const displayPublicMessage =
    publicMessage === "consent_required"
      ? t("public.consentRequiredInline")
      : publicMessage === "existing_supporter_duplicate"
        ? t("public.existingSupporterDuplicate")
        : publicMessage;
  const publicMessageIsError =
    publicMessage === "consent_required" ||
    publicMessage === "existing_supporter_duplicate" ||
    isPublicFailureMessage(displayPublicMessage);
  const safeOtpMessage =
    publicForm.verificationMethod === "screen_otp" &&
    /^Verification code: \d{6}$/.test(otpMessage.trim())
      ? otpMessage
      : getSafeOtpDisplayMessage(otpMessage, {
    hostname: typeof window === "undefined" ? "" : window.location.hostname,
    isDevelopment: import.meta.env.DEV,
    explicitTestDisplayEnabled: import.meta.env.VITE_VOICEUP_SHOW_OTP === "true",
    neutralMessage: otpHelp
  });
  const otpMessageIsError =
    safeOtpMessage.trim() !== otpHelp.trim() && isPublicFailureMessage(safeOtpMessage);
  const signerFieldLabel = (label: string, field: SignerRequiredField) =>
    requiredFields.includes(field) ? `${label} *` : label;
  const prefersReducedMotion = useMemo(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, []);
  const [audioEnabled, setAudioEnabled] = useState(false);
  const mantraAudioRef = useRef<HTMLAudioElement | null>(null);
  const [monkpujaVideoIndex, setMonkpujaVideoIndex] = useState(0);
  const monkpujaVideoSources = ["/assets/gemini_generated_video_4.mp4"] as const;
  const [panchagavyaVideoIndex, setPanchagavyaVideoIndex] = useState(0);
  const panchagavyaVideoSources = ["/assets/panchagabyavideo.mp4", "/assets/dhanlaxmi.mp4"] as const;

  useEffect(() => {
    const audio = mantraAudioRef.current;
    if (!audio) return;

    audio.src = "/assets/sri-surabhyai-namah.mp3";
    audio.load();
    audio.volume = 0.25;
    audio.loop = true;
    audio.muted = false;

    void audio.play().then(() => {
      setAudioEnabled(true);
    }).catch(() => {
      setAudioEnabled(false);
    });
  }, []);

  const handleMantraToggle = async () => {
    const audio = mantraAudioRef.current;
    if (!audio) return;
    if (audioEnabled) {
      audio.pause();
      audio.muted = false;
      setAudioEnabled(false);
      return;
    }
    try {
      audio.volume = 0.25;
      audio.loop = true;
      audio.muted = false;
      await audio.play();
      setAudioEnabled(true);
    } catch (error) {
      console.warn("Unable to play mantra audio on demand:", error);
      audio.pause();
      setAudioEnabled(false);
    }
  };
  const publicUrl = getCampaignPublicUrl(organization, campaign);
  const incomingReferralCode = useMemo(() => {
    if (typeof window === "undefined") return "";
    const referralValues = new URLSearchParams(window.location.search).getAll("ref");
    if (referralValues.length !== 1) return "";
    const normalized = normalizeReferralCode(referralValues[0]);
    return /^VU-[A-Z0-9]{6,64}$/.test(normalized) ? normalized : "";
  }, [campaign.id]);
  const personalReferralCode =
    lastSignedSigner?.campaignId === campaign.id ? getPersistedSupporterReferralCode(lastSignedSigner) : "";
  const personalReferralUrl = personalReferralCode
    ? getCampaignReferralUrl(organization, campaign, personalReferralCode)
    : publicUrl;
  const configuredShareMessages = getConfiguredGrowthShareMessages({
    campaign: displayCampaign,
    organization,
    signer: lastSignedSigner,
    referralLink: personalReferralUrl,
    campaignProgress: metrics.progress,
    supporterCount: metrics.total,
    verifiedSupporters: metrics.verified
  });
  const shareMessages = isGoudhanExperience
    ? {
        ...configuredShareMessages,
        whatsapp: `${displayCampaign.socialShareText}\n${personalReferralUrl}`,
        emailSubject: displayCampaign.title,
        emailBody: `${displayCampaign.socialShareText}\n${personalReferralUrl}`,
        social: displayCampaign.socialShareText,
        instagramCaption: displayCampaign.socialShareText
      }
    : configuredShareMessages;
  const [copiedReferral, setCopiedReferral] = useState("");
  const [wizardStep, setWizardStep] = useState<SigningStepId>(
    publicForm.otpVerified ||
    (publicForm.verificationMethod === "screen_otp" && Boolean(publicForm.otpVerificationToken))
      ? "profile"
      : "phone"
  );
  const [projectedSupporterSession, setSupporterSession] = useState<CampaignSupporterSession | null>(null);
  const supporterSessionRef = useRef<CampaignSupporterSession | null>(null);
  const supporterAuthUserIdRef = useRef<string | null | undefined>(undefined);
  const supporterSessionGenerationRef = useRef(0);
  const supporterSession = projectedSupporterSession &&
    projectedSupporterSession.campaignId === campaign.id &&
    projectedSupporterSession.campaignSlug === campaign.slug.trim().toLowerCase()
    ? projectedSupporterSession : null;
  const [supporterSessionChecking, setSupporterSessionChecking] = useState(true);
  const [supporterAccessError, setSupporterAccessError] = useState(false);
  const [supporterSessionRevision, setSupporterSessionRevision] = useState(0);
  const [supporterSignOutBusy, setSupporterSignOutBusy] = useState(false);
  const [authPopoverOpen, setAuthPopoverOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const signInTriggerRef = useRef<HTMLButtonElement>(null);
  const authPopoverRef = useRef<HTMLDivElement>(null);
  const accountMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      const { data } = getSupporterAuthClient().auth.onAuthStateChange((event, session) => {
        if (!["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(event)) return;
        if (event === "INITIAL_SESSION" && !session?.user?.id) {
          supporterSessionGenerationRef.current += 1;
          if (!supporterSessionRef.current) setSupporterSessionChecking(true);
          setSupporterSessionRevision((value) => value + 1);
          return;
        }
        const nextUserId = event === "SIGNED_OUT" ? null : session?.user?.id ?? null;
        const sameUser = nextUserId !== null && nextUserId === supporterAuthUserIdRef.current;
        supporterSessionGenerationRef.current += 1;
        supporterAuthUserIdRef.current = nextUserId;
        if (!sameUser) {
          supporterSessionRef.current = null;
          setSupporterSession(null);
          setAccountMenuOpen(false);
        }
        setSupporterAccessError(false);
        if (!sameUser || !supporterSessionRef.current) setSupporterSessionChecking(true);
        setSupporterSessionRevision((value) => value + 1);
      });
      return () => data.subscription.unsubscribe();
    } catch {
      return undefined;
    }
  }, []);
  useEffect(() => {
    let alive = true;
    const generation = ++supporterSessionGenerationRef.current;
    const scopeSlug = campaign.slug.trim().toLowerCase();
    const cached = supporterSessionRef.current;
    const reusable = cached && cached.campaignId === campaign.id && cached.campaignSlug === scopeSlug &&
      cached.authUserId === supporterAuthUserIdRef.current;
    if (!reusable) {
      supporterSessionRef.current = null;
      setSupporterSession(null);
      setSupporterSessionChecking(true);
    }
    setSupporterAccessError(false);
    const isCurrent = () => alive && generation === supporterSessionGenerationRef.current;
    void (async () => {
      try {
        const { data, error } = await getSupporterAuthClient().auth.getUser();
        if (error) {
          const status = typeof error === "object" && error && "status" in error
            ? (error as { status?: unknown }).status : undefined;
          const name = typeof error === "object" && error && "name" in error
            ? (error as { name?: unknown }).name : undefined;
          if (status === 401 || status === 403 || name === "AuthSessionMissingError") {
            if (isCurrent()) {
              supporterAuthUserIdRef.current = null;
              supporterSessionRef.current = null;
              setSupporterSession(null);
            }
            return;
          }
          throw error;
        }
        if (!isCurrent()) return;
        const user = data.user;
        if (!user?.id || !user.email || !user.email_confirmed_at) {
          supporterAuthUserIdRef.current = null;
          supporterSessionRef.current = null;
          setSupporterSession(null);
          return;
        }
        if (supporterAuthUserIdRef.current !== undefined && supporterAuthUserIdRef.current !== user.id) {
          // A stale inline callback may arrive after a newer auth event. Clear its
          // projection and continue with the principal returned by getUser().
          supporterSessionRef.current = null;
          setSupporterSession(null);
        }
        supporterAuthUserIdRef.current = user.id;
        // Authentication alone is never campaign ownership. Resolve the server-owned
        // manifest first, then read the exact owned dashboard before hiding signing.
        const manifest = await loadVoiceupAccessManifest();
        if (!isCurrent()) return;
        if (manifest.user.id !== user.id) {
          supporterSessionRef.current = null;
          setSupporterSession(null);
          throw new Error("supporter_identity_changed");
        }
        const ownership = manifest.supporterOwnerships.find((item) =>
          item.campaignId === campaign.id &&
          (!item.campaignSlug || item.campaignSlug.trim().toLowerCase() === campaign.slug.trim().toLowerCase())
        );
        const destination = resolveCampaignSupporterDestination(manifest, {
          campaignId: campaign.id,
          campaignSlug: campaign.slug
        });
        if (ownership && destination && (
          destination.id !== `campaign-supporter:${ownership.accountId}` ||
          destination.workspaceId !== ownership.workspaceId
        )) {
          supporterSessionRef.current = null;
          setSupporterSession(null);
          throw new Error("supporter_ownership_mismatch");
        }
        let dashboard: SupporterDashboardModel | null = null;
        if (ownership && destination) {
          const candidate = await loadOwnedSupporterDashboard(ownership.accountId);
          if (
            candidate.account.accountId === ownership.accountId &&
            candidate.account.workspaceId === ownership.workspaceId &&
            candidate.account.campaignId === campaign.id &&
            candidate.account.supporterId === ownership.supporterId &&
            candidate.campaign.slug.trim().toLowerCase() === campaign.slug.trim().toLowerCase() &&
            candidate.supporter.status === "verified"
          ) {
            dashboard = candidate;
          }
        }
        if (!isCurrent()) return;
        if (ownership && destination && dashboard) {
          const verifiedSession: CampaignSupporterSession = {
            authUserId: user.id,
            campaignId: campaign.id,
            campaignSlug: scopeSlug,
            name: dashboard.supporter.name.trim() || ownership.supporterName.trim(),
            email: user.email,
            dashboardPath: destination.path,
            dashboard,
            approvedVolunteer: manifest.volunteerAssignments.some((item) =>
              item.accountId === ownership.accountId &&
              item.campaignId === campaign.id &&
              item.supporterId === ownership.supporterId &&
              (item.status === "approved" || item.status === "assigned")
            ),
            authorizedCoordinator: manifest.coordinatorBindings.some((item) =>
              item.workspaceId === dashboard.account.workspaceId &&
              item.campaignIds.includes(campaign.id) &&
              item.status === "active" &&
              item.canOpenBusinessOs
            )
          };
          supporterSessionRef.current = verifiedSession;
          setSupporterSession(verifiedSession);
        } else {
          supporterSessionRef.current = null;
          setSupporterSession(null);
        }
      } catch {
        if (isCurrent()) {
          // A cached dashboard may be displayed during revalidation to avoid
          // flicker, but it cannot prove that ownership still exists after a
          // failed check. Fail closed until the server can verify it again.
          supporterSessionRef.current = null;
          setSupporterSession(null);
          setSupporterAccessError(true);
        }
      } finally {
        if (isCurrent()) setSupporterSessionChecking(false);
      }
    })();
    return () => { alive = false; };
  }, [campaign.id, campaign.slug, supporterSessionRevision]);
  const ownedCampaignSignature = supporterSession?.dashboard?.supporter.status === "verified";
  const supporterReferralCode = normalizeReferralCode(
    supporterSession?.dashboard?.supporter.referralCode ?? ""
  );
  const supporterReferralUrl = supporterReferralCode && /^VU-[A-Z0-9]{6,64}$/.test(supporterReferralCode)
    ? getCampaignReferralUrl(organization, campaign, supporterReferralCode)
    : "";
  async function signOutFromCampaign() {
    if (supporterSignOutBusy) return;
    setSupporterSignOutBusy(true);
    try {
      await logoutSupporter();
      supporterSessionGenerationRef.current += 1;
      supporterAuthUserIdRef.current = null;
      supporterSessionRef.current = null;
      setSupporterSession(null);
      setSupporterAccessError(false);
      setAuthPopoverOpen(false);
      setAccountMenuOpen(false);
      setParticipationMode("support");
      setSupporterSessionRevision((value) => value + 1);
    } catch {
      // Do not claim logout succeeded when the auth provider reports failure.
    } finally {
      setSupporterSignOutBusy(false);
    }
  }
  const supporterHeaderCopy = language === "hi"
    ? { welcome: "इस रूप में साइन इन", dashboard: "मेरा डैशबोर्ड", certificates: "मेरे प्रमाणपत्र", home: "होम", signOut: "साइन आउट", account: "समर्थक खाता" }
    : language === "or"
      ? { welcome: "ଏହି ନାମରେ ସାଇନ୍ ଇନ୍", dashboard: "ମୋ ଡ୍ୟାସବୋର୍ଡ", certificates: "ମୋ ପ୍ରମାଣପତ୍ର", home: "ହୋମ୍", signOut: "ସାଇନ୍ ଆଉଟ୍", account: "ସମର୍ଥକ ଖାତା" }
      : { welcome: "Signed in as", dashboard: "My Dashboard", certificates: "My Certificates", home: "Home", signOut: "Sign Out", account: "Supporter account" };
  const [participationMode, setParticipationMode] = useState<"support" | "sign_in">(() =>
    typeof window !== "undefined" && window.location.hash === "#campaign-sign-in"
      ? "sign_in"
      : "support"
  );
  useEffect(() => {
    const panel = authPopoverOpen ? authPopoverRef.current : accountMenuOpen ? accountMenuRef.current : null;
    const trigger = authPopoverOpen ? signInTriggerRef.current : accountMenuTriggerRef.current;
    if (!panel) return;
    const focusableSelector = "button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
    const frame = window.requestAnimationFrame(() => {
      panel.querySelector<HTMLElement>(focusableSelector)?.focus();
    });
    function closeAndRestoreFocus() {
      setAuthPopoverOpen(false);
      setAccountMenuOpen(false);
      window.requestAnimationFrame(() => trigger?.focus());
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAndRestoreFocus();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (!panel?.contains(target) && !trigger?.contains(target)) closeAndRestoreFocus();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [accountMenuOpen, authPopoverOpen]);

  useEffect(() => {
    // Only an authorized, verified campaign signature may dismiss account access.
    // A valid login without campaign ownership must retain the secure access UI.
    if (!supporterSessionChecking && supporterSession?.dashboard?.supporter.status === "verified") {
      setAuthPopoverOpen(false);
    }
  }, [supporterSession, supporterSessionChecking]);
  const [supporterRoutingPrecheck, setSupporterRoutingPrecheck] =
    useState<PublicSupporterRoutingPrecheck | null>(() => readSupporterRoutingPrecheck(campaign.id));
  const [supporterRoutingChecking, setSupporterRoutingChecking] = useState(false);
  const [supporterRoutingError, setSupporterRoutingError] = useState(false);
  const [supporterRoutingAttempt, setSupporterRoutingAttempt] = useState(0);
  const [verificationOutcome, setVerificationOutcome] =
    useState<PublicSigningVerificationOutcome | null>(null);
  const [returningSupporterDetected, setReturningSupporterDetected] = useState(false);
  const [retryingSupporterLookup, setRetryingSupporterLookup] = useState(false);
  const [restoredDraftStorageKey, setRestoredDraftStorageKey] = useState("");
  const [sendingOtp, setSendingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [enrollAccount, setEnrollAccount] = useState(!supporterSession);
  const [enrollmentPhone, setEnrollmentPhone] = useState("");
  const [emailLoginAvailable, setEmailLoginAvailable] = useState(true);
  const [mobileLoginAvailable, setMobileLoginAvailable] = useState(true);
  const [activateByEmail, setActivateByEmail] = useState(true);
  const [activateBySms, setActivateBySms] = useState(true);
  const [enrollmentPassword, setEnrollmentPassword] = useState("");
  const [confirmEnrollmentPassword, setConfirmEnrollmentPassword] = useState("");
  const [enrollmentMessage, setEnrollmentMessage] = useState("");
  const [pendingActivation, setPendingActivation] = useState<{
    email: string;
    phone: string;
    channels: Array<"email" | "sms">;
    authUserId?: string;
    passwordPendingAuthUserId?: string;
    secondaryRequested?: boolean;
  } | null>(null);
  const [activationChannel, setActivationChannel] = useState<"email" | "sms">("email");
  const [activationCode, setActivationCode] = useState("");
  const [activationBusy, setActivationBusy] = useState(false);
  const [postSignPanel, setPostSignPanel] = useState<InvolvementPanel>("none");
  const [coordinatorLearnMore, setCoordinatorLearnMore] = useState(false);
  const [communicationConsent, setCommunicationConsent] = useState(false);
  const [appealConsent, setAppealConsent] = useState(false);
  const [campaignConsent, setCampaignConsent] = useState(false);
  const [photoPanelDismissed, setPhotoPanelDismissed] = useState(false);
  const [volunteerSkills, setVolunteerSkills] = useState("");
  const [volunteerInterests, setVolunteerInterests] = useState("");
  const [volunteerAvailability, setVolunteerAvailability] = useState("");
  const [volunteerWorkingArea, setVolunteerWorkingArea] = useState("");
  const [volunteerConsent, setVolunteerConsent] = useState(false);
  const [coordinatorLevel, setCoordinatorLevel] =
    useState<ParticipationRequestLevel>("ward");
  const [coordinatorMinimumLevel, setCoordinatorMinimumLevel] =
    useState<ParticipationRequestLevel | "">("");
  const [coordinatorLocation, setCoordinatorLocation] = useState<LocationWithPin>({
    country: "India",
    state: "",
    district: "",
    block: "",
    panchayat: "",
    postalCode: ""
  });
  const [coordinatorLocationReference, setCoordinatorLocationReference] =
    useState<PersistedLocationReference | null>(null);
  const [coordinatorWard, setCoordinatorWard] = useState("");
  const [coordinatorExperience, setCoordinatorExperience] = useState("");
  const [coordinatorMotivation, setCoordinatorMotivation] = useState("");
  const [coordinatorAvailability, setCoordinatorAvailability] = useState("");
  const [coordinatorConsent, setCoordinatorConsent] = useState(false);
  const [submittingMovementRequest, setSubmittingMovementRequest] = useState(false);
  const [savedMovementRequests, setSavedMovementRequests] =
    useState<PublicParticipationRequest[]>([]);
  const [showMovementDashboard, setShowMovementDashboard] = useState(false);
  const [movementRequestError, setMovementRequestError] = useState("");
  const movementRequestAttemptRef = useRef<{
    fingerprint: string;
    idempotencyKey: string;
  } | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const publicMessageRef = useRef<HTMLParagraphElement>(null);
  const movementRequestResultRef = useRef<HTMLHeadingElement>(null);
  const previousWizardStepRef = useRef<SigningStepId>(wizardStep);
  const hasSignedCampaign = lastSignedSigner?.campaignId === campaign.id;
  const neutralSubmissionReceived = publicMessage === "screen_submission_received";
  const publicVerificationComplete = Boolean(
    publicForm.otpVerificationToken &&
    (publicForm.otpVerified || publicForm.verificationMethod === "screen_otp")
  );
  const participationVerificationSatisfied = directParticipation || publicVerificationComplete;
  const campaignGoal = getCampaignGoalValue(campaign);
  const configuredCampaignGoal =
    Number.isFinite(campaign.goal) && campaign.goal > 0 ? campaign.goal : null;
  const signingCampaignScope = useMemo(
    () => ({ campaignId: campaign.id, slug: campaign.slug }),
    [campaign.id, campaign.slug]
  );
  const draftStorageKey = getPublicSigningJourneyStorageKey(signingCampaignScope);
  useEffect(() => {
    if (restoredDraftStorageKey !== draftStorageKey || !supporterSession || hasSignedCampaign) return;
    let cancelled = false;
    void getCurrentSupporterIdentity().then((identity) => {
      if (cancelled || !identity || identity.email !== supporterSession.email) return;
      const name = identity.name?.trim() ?? "";
      const email = identity.email.trim();
      setPublicForm((current) => {
        const nextName = current.name.trim() ? current.name : name;
        const nextEmail = current.email.trim() ? current.email : email;
        return nextName === current.name && nextEmail === current.email
          ? current
          : { ...current, name: nextName, email: nextEmail };
      });
    }).catch(() => {
      // Autofill failure must never block signing.
    });
    return () => { cancelled = true; };
  }, [draftStorageKey, restoredDraftStorageKey, supporterSession, hasSignedCampaign, setPublicForm]);
  const isRequired = (field: SignerRequiredField) => requiredFields.includes(field);
  const emailRequired = isRequired("email") || isGoudhanExperience;
  const locationRequired = requiredFields.some((field) =>
    ["country", "state", "district", "block", "panchayat", "postalCode"].includes(field)
  );
  const detailsRequired = Boolean(restrictionMessage || locationRequired || isRequired("address"));
  const hasOptionalDetails = Boolean(
    publicForm.country ||
      publicForm.state ||
      publicForm.district ||
      publicForm.block ||
      publicForm.panchayat ||
      publicForm.postalCode ||
      publicForm.address ||
      publicForm.whatsappNumber ||
      publicForm.telegramHandle ||
      publicForm.referredByPhoneOrCode
  );
  const activeSigningSteps = signingSteps.filter((step) =>
    (step.id !== "otp" || !directParticipation) &&
    (step.id !== "address" || detailsRequired || hasOptionalDetails || wizardStep === "address")
  );
  const activeStepIndex = Math.max(0, activeSigningSteps.findIndex((step) => step.id === wizardStep));
  const indianMobile = normalizeIndianMobileInput(publicForm.phone);
  const canonicalSigningPhone = canonicalPublicSigningPhone(publicForm.phone);
  const phoneNumberReady = premiumPresentation ? indianMobile.valid : canonicalSigningPhone !== null;
  const phoneReady = phoneNumberReady;
  const showPhoneError = premiumPresentation
    ? indianMobile.complete && !indianMobile.valid
    : Boolean(publicForm.phone.trim()) && !phoneNumberReady;
  const otpReady = /^\d{6}$/.test(otpInput.trim());
  const emailReady = publicForm.email.trim()
    ? isValidPublicSignerEmail(publicForm.email)
    : !emailRequired;
  const profileReady =
    (!isRequired("name") || Boolean(publicForm.name.trim())) && emailReady;
  const detailsReady = requiredFields
    .filter((field) =>
      ["country", "state", "district", "block", "panchayat", "postalCode", "address"].includes(field)
    )
    .every((field) => Boolean(restrictedPublicForm[field]?.trim()));
  const requiredConsentsAccepted = appealConsent && campaignConsent;

  useEffect(() => {
    if (wizardStep !== "phone") {
      setSupporterRoutingChecking(false);
      setSupporterRoutingError(false);
      return;
    }
    if (!phoneReady) {
      clearSupporterRoutingPrecheck(campaign.id);
      setSupporterRoutingPrecheck(null);
      setSupporterRoutingChecking(false);
      setSupporterRoutingError(false);
      return;
    }
    clearSupporterRoutingPrecheck(campaign.id);
    setSupporterRoutingPrecheck(null);
    setSupporterRoutingChecking(true);
    setSupporterRoutingError(false);
    let active = true;
    const timer = window.setTimeout(() => {
      void precheckPublicSupporterRouting(campaign.slug, publicForm.phone)
        .then((precheck) => {
          if (!active) return;
          writeSupporterRoutingPrecheck(campaign.id, precheck);
          setSupporterRoutingPrecheck(precheck);
        })
        .catch(() => {
          if (!active) return;
          // Preserve the entered number and require an explicit retry instead
          // of bypassing the server-side routing check.
          clearSupporterRoutingPrecheck(campaign.id);
          setSupporterRoutingPrecheck(null);
          setSupporterRoutingError(true);
        })
        .finally(() => {
          if (active) setSupporterRoutingChecking(false);
        });
    }, 450);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [campaign.id, campaign.slug, phoneReady, publicForm.phone, supporterRoutingAttempt, wizardStep]);
  const currentStepLabel =
    wizardStep === "review" ? t("public.review") : copy.steps[wizardStep];
  const stepProgressLabel = t("public.stepProgress")
    .replace("{current}", String(activeStepIndex + 1))
    .replace("{total}", String(activeSigningSteps.length))
    .replace("{step}", currentStepLabel);
  const heroSummary =
    displayCampaign.description.trim() ||
    t("public.defaultCampaignSummary").replace("{campaign}", displayCampaign.title);
  const signedAtValues = campaignSigners
    .map((signer) => signer.signedAt?.trim())
    .filter((value): value is string => Boolean(value))
    .sort();
  const latestSignatureAt = signedAtValues.length > 0 ? signedAtValues[signedAtValues.length - 1] : undefined;
  const localizedGoudhanUpdate = renderCampaignMessage(t("goudhanCampaign.latestUpdate"),
    { ...displayCampaign, shareUrl: publicUrl },
    metrics
  );
  const campaignUpdates = campaign.participantUpdateMessage.trim()
    ? [
        isGoudhanExperience
          ? localizedGoudhanUpdate
          : renderCampaignMessage(
              campaign.participantUpdateMessage,
              { ...displayCampaign, shareUrl: publicUrl },
              metrics
            )
      ]
    : [];
  const youtubeEmbedUrl = getYouTubeEmbedUrl(campaign.campaignVideoUrl);
  const configuredCampaignMedia = Boolean(displayCampaign.heroImage || campaign.campaignVideoUrl.trim());
  const hasCampaignMedia = premiumPresentation
    ? Boolean(campaignSupportingArtwork || campaign.campaignVideoUrl.trim())
    : configuredCampaignMedia;
  const premiumVisibleMetrics = premiumPresentation && presentationCopy
    ? getVisiblePublicMetrics([
        { key: "online", label: presentationCopy.statOnline, value: metrics.online },
        { key: "verified", label: presentationCopy.statVerified, value: metrics.verified },
        {
          key: "paper",
          label: presentationCopy.statHardcopy,
          value: metrics.scanned
        },
        {
          key: "goal",
          label: t("campaignAdmin.fields.targetSignatures"),
          value: configuredCampaignGoal
        },
        {
          key: "total",
          label: presentationCopy.statTotal,
          value: metrics.total
        }
      ])
    : [];
  const authorityCards = (
    showNeutralAuthority
      ? []
      : campaign.authoritySelectionMode === "public_choice" && publicAuthorityOptions.length > 0
        ? publicAuthorityOptions
        : [resolvedAuthority]
  ).slice(0, 3);
  const storyCards = [
    {
      icon: <HeartHandshake size={20} />,
      title: t("public.story.publicAsk"),
      body: displayCampaign.appealContent || displayCampaign.description
    },
    ...(showNeutralAuthority
      ? []
      : [{
          icon: <Landmark size={20} />,
          title: t("public.story.recipient"),
          body: formatAuthorityDisplay(resolvedAuthority)
        }]),
    {
      icon: <CalendarDays size={20} />,
      title: t("public.story.window"),
      body: [campaign.startDate, campaign.endDate].filter(Boolean).join(` ${t("public.to")} `)
    }
  ].filter((item) => item.body.trim());
  const movementMatterCards = (
    presentationCopy
      ? [
          {
            icon: <HeartHandshake size={20} />,
            title: presentationCopy.pillars[0],
            body: displayCampaign.description
          },
          {
            icon: <ShieldCheck size={20} />,
            title: presentationCopy.pillars[1],
            body: displayCampaign.appealContent
          },
          {
            icon: <Users size={20} />,
            title: presentationCopy.pillars[2],
            body: displayCampaign.socialShareText || displayCampaign.appealContent
          }
        ]
      : [
          {
            icon: <ClipboardList size={20} />,
            title: t("public.movement.problem"),
            body: displayCampaign.description
          },
          {
            icon: <HeartHandshake size={20} />,
            title: t("public.movement.whyItMatters"),
            body: displayCampaign.appealContent
          },
          {
            icon: <Landmark size={20} />,
            title: t("public.movement.desiredChange"),
            body: displayCampaign.appealContent
          },
          {
            icon: <Users size={20} />,
            title: t("public.movement.supporterHelp"),
            body: displayCampaign.socialShareText || displayCampaign.appealContent
          }
        ]
  ).filter((item) => item.body.trim());
  const movementTrustItems = [
    campaign.status === "Published"
      ? {
          icon: <CheckCircle2 size={20} />,
          label: t("public.movement.campaignStatus"),
          value: t("campaignAdmin.status.published"),
          href: undefined
        }
      : null,
    organization?.name.trim()
      ? {
          icon: <Users size={20} />,
          label: t("public.movement.organiser"),
          value: organization.name.trim(),
          href: undefined
        }
      : null,
    campaignConfiguredAuthority
      ? {
          icon: <Landmark size={20} />,
          label: t("public.movement.receivingAuthority"),
          value: formatAuthorityDisplay(campaignConfiguredAuthority),
          href: undefined
        }
      : null,
    displayCampaign.consentText.trim()
      ? {
          icon: <ShieldCheck size={20} />,
          label: t("public.movement.transparency"),
          value: displayCampaign.consentText.trim(),
          href: undefined
        }
      : null,
    (campaign.adminEmail ?? "").trim()
      ? {
          icon: <Mail size={20} />,
          label: t("public.movement.campaignContact"),
          value: (campaign.adminEmail ?? "").trim(),
          href: `mailto:${(campaign.adminEmail ?? "").trim()}`
        }
      : null
  ].filter((item): item is NonNullable<typeof item> => Boolean(item));
  const movementFaqItems = [
    {
      question: t("public.movement.faqWhyJoin"),
      answer: displayCampaign.description
    },
    {
      question: t("public.movement.faqInformation"),
      answer: displayCampaign.consentText
    },
    {
      question: t("public.movement.faqVolunteer"),
      answer: t("public.movement.faqVolunteerAnswer")
    },
    {
      question: t("public.movement.faqSubmission"),
      answer: campaignConfiguredAuthority
        ? t("public.movement.faqSubmissionConfigured").replace(
            "{authority}",
            formatAuthorityDisplay(campaignConfiguredAuthority)
          )
        : t("public.movement.faqSubmissionPending")
    },
    ...(organization?.name.trim()
      ? [{
          question: t("public.movement.faqOrganising"),
          answer: t("public.movement.faqOrganisingAnswer").replace(
            "{organiser}",
            organization.name.trim()
          )
        }]
      : [])
  ].filter((item) => item.answer.trim());
  const minimumCoordinatorLevels = getMinimumParticipationLevels(coordinatorLevel);
  const coordinatorRequiredFields: SignerRequiredField[] =
    coordinatorLevel === "national"
      ? []
      : coordinatorLevel === "state"
        ? ["state"]
        : coordinatorLevel === "district"
          ? ["state", "district"]
          : coordinatorLevel === "block"
            ? ["state", "district", "block"]
            : ["state", "district", "block", "panchayat"];
  const coordinatorLocationReady =
    coordinatorRequiredFields.every((field) =>
      Boolean(coordinatorLocation[field as keyof LocationWithPin]?.trim())
    )
    && (coordinatorLevel !== "ward" || Boolean(coordinatorWard.trim()));
  const requestConsentVersion = createConsentVersion(isGoudhanExperience ? displayCampaign.consentText : campaign.consentText);
  const savedMovementRequest = savedMovementRequests[0] ?? null;
  const requestDateLocale =
    language === "hi" ? "hi-IN" : language === "or" ? "or-IN" : "en-IN";
  const shareText = `${shareMessages.social}\n${personalReferralUrl}`;
  const whatsappText = shareMessages.whatsapp.includes(personalReferralUrl)
    ? shareMessages.whatsapp
    : `${shareMessages.whatsapp || shareMessages.social}\n${personalReferralUrl}`;
  const shareLinks = {
    whatsapp: `https://wa.me/?text=${encodeURIComponent(whatsappText || shareText)}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent(personalReferralUrl)}&text=${encodeURIComponent(shareMessages.social)}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(personalReferralUrl)}`,
    x: `https://twitter.com/intent/tweet?url=${encodeURIComponent(personalReferralUrl)}&text=${encodeURIComponent(shareMessages.social)}`,
    email: `mailto:?subject=${encodeURIComponent(shareMessages.emailSubject)}&body=${encodeURIComponent(shareMessages.emailBody)}`
  };
  const nativeShareSupported =
    typeof navigator !== "undefined" && typeof navigator.share === "function";
  const locationFields = isGoudhanExperience ? (
    <IndiaLocationFields
      idPrefix="public-signer-location"
      values={{ ...publicLocationForm, address: publicForm.address, country: "India" }}
      onChange={(values) => setPublicForm((current) =>
        applySignerLocationRestriction(
          campaign,
          {
            ...current,
            ...values,
            address: values.address ?? current.address,
            country: "India",
            locationReference: createUnverifiedLocationReference(
              { ...values, country: "India" },
              "public_signer_manual"
            )
          },
          organization
        )
      )}
      locationOverrides={locationOverrides}
      locationDeletions={locationDeletions}
      allowedLocation={publicIndiaAllowedLocation}
      hiddenLockedLevel={signerRestrictionLevel}
      requiredFields={requiredFields}
      labelOverrides={copy.locationLabels}
      fixedCountry="India"
      customLocations={signerLocationCatalog}
      catalogStatus={publicCampaignLocationCatalog.status}
      onPinObservation={(values, postalCode) => setPublicForm((current) => ({
        ...current,
        ...values,
        locationReference: createObservedLocationReference(
          values,
          "public_signer_pin",
          [{ kind: "pin", valueSnapshot: postalCode }]
        )
      }))}
    />
  ) : isGlobalMode ? (
    <GlobalLocationFields
      idPrefix="public-signer-location"
      values={publicLocationForm}
      onChange={(values) => setPublicForm((current) =>
        applySignerLocationRestriction(campaign, {
          ...current,
          ...values,
          locationReference: createUnverifiedLocationReference(values, "public_signer_global_manual")
        }, organization)
      )}
      allowedLocation={lockedLocation}
      hiddenLockedLevel={signerRestrictionLevel}
      requiredFields={requiredFields}
      labelOverrides={copy.locationLabels}
    />
  ) : (
    <IndiaLocationFields
      idPrefix="public-signer-location"
      values={{ ...restrictedPublicForm, address: publicForm.address }}
      onChange={(values) => setPublicForm((current) =>
        applySignerLocationRestriction(campaign, {
          ...current,
          ...values,
          address: values.address ?? current.address,
          locationReference: createUnverifiedLocationReference(values, "public_signer_manual")
        }, organization)
      )}
      locationOverrides={locationOverrides}
      locationDeletions={locationDeletions}
      allowedLocation={publicIndiaAllowedLocation}
      hiddenLockedLevel={signerRestrictionLevel}
      requiredFields={requiredFields}
      labelOverrides={copy.locationLabels}
      customLocations={signerLocationCatalog}
      catalogStatus={publicCampaignLocationCatalog.status}
      onPinObservation={(values, postalCode) => setPublicForm((current) => ({
        ...current,
        ...values,
        locationReference: createObservedLocationReference(
          values,
          "public_signer_pin",
          [{ kind: "pin", valueSnapshot: postalCode }]
        )
      }))}
    />
  );

  useEffect(() => {
    if (!incomingReferralCode) return;
    setPublicForm((current) =>
      current.referredByPhoneOrCode === incomingReferralCode && current.referralSource === "url"
        ? current
        : { ...current, referredBy: "", referredByPhoneOrCode: incomingReferralCode, referralSource: "url" }
    );
  }, [
    incomingReferralCode,
    publicForm.referredByPhoneOrCode,
    publicForm.referralSource,
    setPublicForm
  ]);

  useEffect(() => {
    if (typeof window === "undefined" || restoredDraftStorageKey === draftStorageKey) return;
    const saved = readPublicSigningDraft(window.sessionStorage, signingCampaignScope);
    if (saved?.form) {
      setPublicForm((current) =>
        clearPublicSigningOtpState({
          ...current,
          ...saved.form,
          ...(incomingReferralCode
            ? { referredBy: "", referredByPhoneOrCode: incomingReferralCode, referralSource: "url" as const }
            : {})
        })
      );
    }
    setWizardStep("phone");
    setCommunicationConsent(false);
    setAppealConsent(false);
    setCampaignConsent(false);
    setRestoredDraftStorageKey(draftStorageKey);
  }, [draftStorageKey, incomingReferralCode, restoredDraftStorageKey, setPublicForm, signingCampaignScope]);

  useEffect(() => {
    if (restoredDraftStorageKey !== draftStorageKey || typeof window === "undefined") return;
    if (hasSignedCampaign) {
      clearPublicSigningJourney(window.sessionStorage, signingCampaignScope);
      return;
    }
    writePublicSigningDraft(window.sessionStorage, signingCampaignScope, publicForm);
  }, [draftStorageKey, restoredDraftStorageKey, hasSignedCampaign, publicForm, signingCampaignScope]);

  useEffect(() => {
    if (!onSaveDraft || !publicForm.otpVerified || !publicForm.otpVerificationToken || hasSignedCampaign) return;
    const timer = window.setTimeout(() => {
      void onSaveDraft();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [
    hasSignedCampaign,
    onSaveDraft,
    publicForm,
    publicForm.otpVerificationToken,
    publicForm.otpVerified
  ]);

  useEffect(() => {
    if (hasSignedCampaign && wizardStep !== "done") {
      setCommunicationConsent(false);
      setAppealConsent(false);
      setCampaignConsent(false);
      setWizardStep("done");
    }
  }, [hasSignedCampaign, wizardStep]);

  useEffect(() => {
    if (previousWizardStepRef.current === wizardStep) return;
    previousWizardStepRef.current = wizardStep;
    const frame = window.requestAnimationFrame(() => stepHeadingRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [wizardStep]);

  useEffect(() => {
    if (!publicMessageIsError || !displayPublicMessage) return;
    const frame = window.requestAnimationFrame(() => publicMessageRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [displayPublicMessage, publicMessageIsError]);

  useEffect(() => {
    if (!hasSignedCampaign || !lastSignedSigner) return;
    setCoordinatorLocation((current) => {
      if (current.state || current.district || current.block || current.panchayat) return current;
      return {
        country: lastSignedSigner.country || "India",
        state: lastSignedSigner.state || "",
        district: lastSignedSigner.district || "",
        block: lastSignedSigner.block || "",
        panchayat: lastSignedSigner.panchayat || "",
        postalCode: lastSignedSigner.postalCode || ""
      };
    });
    setCoordinatorWard((current) => current || lastSignedSigner.address || "");
  }, [hasSignedCampaign, lastSignedSigner]);

  useEffect(() => {
    if (!movementRequests) return;
    setSavedMovementRequests(movementRequests);
  }, [movementRequests]);

  async function persistMovementRequest(request: ParticipationRequestSubmission) {
    if (!onSubmitMovementRequest || submittingMovementRequest) return;
    const fingerprint = participationRequestFingerprint(request);
    if (movementRequestAttemptRef.current?.fingerprint !== fingerprint) {
      movementRequestAttemptRef.current = {
        fingerprint,
        idempotencyKey: createParticipationRequestIdempotencyKey()
      };
    }
    setSubmittingMovementRequest(true);
    setMovementRequestError("");
    try {
      const saved = await onSubmitMovementRequest(
        request,
        movementRequestAttemptRef.current.idempotencyKey
      );
      setSavedMovementRequests((current) => [
        saved,
        ...current.filter((item) => item.id !== saved.id && item.requestType !== saved.requestType)
      ]);
      movementRequestAttemptRef.current = null;
      window.requestAnimationFrame(() => movementRequestResultRef.current?.focus());
    } catch (error) {
      const code = participationRequestErrorCode(error);
      setMovementRequestError(
        code
          ? `${t(`public.requests.error.${code}`)} (${code})`
          : t("public.requests.retry")
      );
    } finally {
      setSubmittingMovementRequest(false);
    }
  }

  async function submitVolunteerMovementRequest() {
    if (!volunteerConsent) return;
    await persistMovementRequest({
      requestType: "volunteer",
      requestedRole: "volunteer",
      geographicScope: {
        country: lastSignedSigner?.country || "India",
        state: lastSignedSigner?.state || "",
        district: lastSignedSigner?.district || "",
        block: lastSignedSigner?.block || "",
        panchayat: lastSignedSigner?.panchayat || "",
        locationReference: lastSignedSigner?.locationReference ?? null
      },
      skills: parseParticipationRequestList(volunteerSkills),
      areasOfInterest: parseParticipationRequestList(volunteerInterests),
      availability: volunteerAvailability.trim(),
      preferredWorkingArea: volunteerWorkingArea.trim(),
      consent: {
        granted: true,
        version: requestConsentVersion,
        policyId: requestConsentVersion
      }
    });
  }

  async function submitCoordinatorMovementRequest() {
    if (!coordinatorConsent || !coordinatorLocationReady) return;
    await persistMovementRequest({
      requestType: "coordinator",
      requestedRole: "coordinator",
      preferredLevel: coordinatorLevel,
      minimumAcceptableLevel: coordinatorMinimumLevel || undefined,
      geographicScope: {
        country: coordinatorLocation.country || "India",
        state: coordinatorLocation.state,
        district: coordinatorLocation.district,
        block: coordinatorLocation.block,
        panchayat: coordinatorLocation.panchayat,
        ward: coordinatorWard.trim(),
        locationReference: coordinatorLocationReference
      },
      motivation: coordinatorMotivation.trim(),
      experience: coordinatorExperience.trim(),
      availability: coordinatorAvailability.trim(),
      consent: {
        granted: true,
        version: requestConsentVersion,
        policyId: requestConsentVersion
      }
    });
  }

  async function handleSendOtpWizard() {
    if (sendingOtp || supporterRoutingChecking || supporterRoutingError || !phoneReady) return;
    setSendingOtp(true);
    try {
      const sent = await onSendOtp(selectedVerificationMethod);
      if (sent === false) return;
      setVerificationOutcome(null);
      setWizardStep("otp");
    } finally {
      setSendingOtp(false);
    }
  }

  function handleDirectParticipationContinue() {
    if (!phoneReady) return;
    setPublicForm((current) => ({
      ...current,
      verificationMethod: "direct",
      otpVerified: false,
      phoneOwnershipVerified: false,
      emailOwnershipVerified: false,
      otpChallengeId: "",
      otpVerificationToken: ""
    }));
    setVerificationOutcome("new_supporter");
    setReturningSupporterDetected(false);
    setWizardStep("profile");
  }

  async function handleVerifyOtpWizard() {
    if (verifyingOtp) return;
    setVerifyingOtp(true);
    try {
      const outcome = await onVerifyOtp();
      // Anonymous precheck never discloses whether a phone has an account.
      // Screen OTP authorizes a signing attempt, not account ownership.
      // The server rejects duplicate supporters during atomic submission.
      applyVerificationOutcome(outcome);
    } finally {
      setVerifyingOtp(false);
    }
  }

  function applyVerificationOutcome(outcome: PublicSigningVerificationOutcome) {
    if (outcome === "stale") return;
    setVerificationOutcome(outcome);
    if (outcome === "returning_supporter") {
      setReturningSupporterDetected(true);
      setWizardStep("done");
      return;
    }
    if (outcome === "new_supporter") {
      setReturningSupporterDetected(false);
      setWizardStep("profile");
      return;
    }
    if (outcome === "secure_access_required") {
      setAuthPopoverOpen(true);
    }
  }

  async function handleRetrySupporterLookup() {
    if (retryingSupporterLookup) return;
    setRetryingSupporterLookup(true);
    try {
      applyVerificationOutcome(await onRetryVerifiedSupporterLookup());
    } finally {
      setRetryingSupporterLookup(false);
    }
  }

  async function handlePublicSubmit(event: FormEvent) {
    if (wizardStep !== "review") {
      event.preventDefault();
      return;
    }
    if (submitting) {
      event.preventDefault();
      return;
    }
    const enrollmentSnapshot = {
      fullName: publicForm.name,
      email: publicForm.email,
      phone: enrollmentPhone ? canonicalPublicSigningPhone(enrollmentPhone) ?? "" : canonicalSigningPhone ?? "",
      enableEmailLogin: emailLoginAvailable,
      enablePhoneLogin: mobileLoginAvailable,
      activationChannels: [
        ...(activateByEmail ? ["email" as const] : []),
        ...(activateBySms ? ["sms" as const] : [])
      ]
    };
    if (enrollAccount && (
      (!emailLoginAvailable && !mobileLoginAvailable) ||
      (emailLoginAvailable && !publicForm.email.trim()) ||
      (mobileLoginAvailable && !/^\+[1-9][0-9 ().-]{7,}$/.test(enrollmentSnapshot.phone.trim())) ||
      (!activateByEmail && !activateBySms)
    )) {
      event.preventDefault();
      setEnrollmentMessage("Choose an available login ID and activation method. Include the country code for mobile login, for example +91.");
      return;
    }
    setSubmitting(true);
    try {
      const committed = await onSubmit(event);
      if (committed && enrollAccount) {
        const result = await beginUniversalSupporterEnrollment({
          ...enrollmentSnapshot,
          campaignId: campaign.id,
          campaignSlug: campaign.slug,
          supporterId: typeof committed === "object" ? committed.id : undefined
        });
        const channels = result.activationChannels;
        setPendingActivation({
          email: enrollmentSnapshot.email.trim().toLowerCase(),
          phone: enrollmentSnapshot.phone.trim(),
          channels
        });
        setActivationChannel(channels[0] ?? "email");
        setEnrollmentPassword("");
        setConfirmEnrollmentPassword("");
        setEnrollmentMessage("Participation recorded. Enter the expiring activation code sent to your selected email or mobile. Your password is never sent back to you.");
      }
    } catch {
      setEnrollmentMessage("Participation may be recorded, but account activation could not start. You can retry securely without creating a second identity.");
    } finally {
      setSubmitting(false);
    }
  }

  async function redeemIntegratedOwnership(expectedAuthUserId: string): Promise<boolean> {
    if (!lastSignedSigner || !onSupporterAccountLinked) return false;

    try {
      const identity = await getCurrentSupporterIdentity();
      if (!identity || identity.id !== expectedAuthUserId) return false;

      if (
        linkedSupporterAccount?.campaignId === campaign.id &&
        linkedSupporterAccount.supporterId === lastSignedSigner.id
      ) return true;

      if (!supporterAccountClaimGrant ||
          !isUsableSupporterClaimGrant(supporterAccountClaimGrant)) return false;

      const link = await claimSupporterAccount(supporterAccountClaimGrant);

      if (
        link.campaignId !== campaign.id ||
        link.supporterId !== lastSignedSigner.id
      ) return false;

      onSupporterAccountLinked(link);
      return true;
    } catch {
      return false;
    }
  }

  async function completeIntegratedActivation() {
    if (!pendingActivation || activationBusy) return;

    const pending = pendingActivation;
    const identifier = activationChannel === "email"
      ? pending.email
      : pending.phone;

    if (!identifier) return;

    setActivationBusy(true);

    try {
      if (pending.authUserId && !pending.secondaryRequested) {
        const result = await requestSecondarySupporterIdentifier(
          identifier,
          pending.authUserId
        );

        if (result === "already_verified") {
          setPendingActivation(null);
          const linked = await redeemIntegratedOwnership(pending.authUserId);
        setEnrollmentMessage(linked
          ? "Both login IDs are verified and your participation is linked."
          : "Both login IDs are verified. Complete secure participation linking if required.");
        } else {
          setPendingActivation({
            ...pending,
            secondaryRequested: true
          });
          setEnrollmentMessage("Enter the verification code sent to your second login ID.");
        }
        return;
      }

      if (!pending.passwordPendingAuthUserId && !/^\d{6,10}$/.test(activationCode.trim())) {
        setEnrollmentMessage("Enter the expiring verification code.");
        return;
      }

      if (pending.authUserId) {
        await verifySecondarySupporterIdentifier(
          identifier,
          activationCode,
          pending.authUserId
        );

        setPendingActivation(null);
        setActivationCode("");
        const linked = await redeemIntegratedOwnership(pending.authUserId);
        setEnrollmentMessage(linked
          ? "Both login IDs are verified and your participation is linked."
          : "Both login IDs are verified. Complete secure participation linking if required.");
        return;
      }

      let verifiedAuthUserId = pending.passwordPendingAuthUserId;
      let activationStatus:
        "password_activated" | "existing_account_authenticated";

      if (verifiedAuthUserId) {
        if (
          enrollmentPassword.length < 12 ||
          enrollmentPassword.length > 128 ||
          enrollmentPassword !== confirmEnrollmentPassword
        ) {
          setEnrollmentMessage(
            "Enter and confirm a password of 12 to 128 characters."
          );
          return;
        }

        activationStatus = await finalizeUniversalSupporterPassword(
          enrollmentPassword,
          verifiedAuthUserId
        );
      } else {
        const identity = await verifySupporterIdentifierOtp(
          identifier,
          activationCode
        );

        verifiedAuthUserId = identity.id;

        const status = await getUniversalSupporterEnrollmentStatus(
          verifiedAuthUserId
        );

        setActivationCode("");

        if (status === "password_required") {
          setPendingActivation({
            ...pending,
            passwordPendingAuthUserId: verifiedAuthUserId
          });

          setEnrollmentMessage(
            "Login ID verified. Create and confirm your permanent password."
          );
          return;
        }

        activationStatus = status;
      }

      setEnrollmentPassword("");
      setConfirmEnrollmentPassword("");
      setActivationCode("");

      const remaining = pending.channels.filter(
        channel => channel !== activationChannel
      );

      if (remaining.length > 0) {
        setPendingActivation({
          ...pending,
          channels: remaining,
          authUserId: verifiedAuthUserId,
          passwordPendingAuthUserId: undefined,
          secondaryRequested: false
        });

        setActivationChannel(remaining[0]);
        setEnrollmentMessage(
          activationStatus === "existing_account_authenticated"
            ? "Your existing account is authenticated. Your password is unchanged. Request verification of your second login ID."
            : "Your primary login ID and password are active. Request verification of your second login ID."
        );
      } else {
        const linked = await redeemIntegratedOwnership(verifiedAuthUserId);
        setPendingActivation(null);
        setEnrollmentMessage(
          (activationStatus === "existing_account_authenticated"
            ? "Your existing VoiceUp account is authenticated. Your original password remains unchanged."
            : "Your verified login ID and permanent password are active.") + (linked ? " Your participation is linked." : " Complete secure participation linking if required.")
        );
      }
    } catch {
      setEnrollmentPassword("");
      setConfirmEnrollmentPassword("");
      setActivationCode("");
      setEnrollmentMessage("Activation could not be completed. Use secure sign-in or password recovery if required.");
    } finally {
      setActivationBusy(false);
    }
  }

  function handleStartNewJourney() {
    setCommunicationConsent(false);
    setAppealConsent(false);
    setCampaignConsent(false);
    clearSupporterRoutingPrecheck(campaign.id);
    setSupporterRoutingPrecheck(null);
    setVerificationOutcome(null);
    setReturningSupporterDetected(false);
    setRetryingSupporterLookup(false);
    onStartNewJourney();
  }

  async function copyReferralText(
    label: string,
    value: string,
    channel: GrowthShareContext["channel"] = "copy"
  ) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedReferral(t("public.copied"));
      onGrowthShare?.({ channel, url: value });
    } catch {
      setCopiedReferral(t("public.copyFailed"));
    }
  }

  function trackShareClick(channel: GrowthShareContext["channel"]) {
    onGrowthShare?.({ channel, url: personalReferralUrl });
  }

  function downloadActQr() {
    trackShareClick("qr");
    downloadQrPosterSvg({
      campaign: displayCampaign,
      organizationName: publicOrganizationLabel || "VoiceUp",
      url: personalReferralUrl,
      referralCode: personalReferralCode
    });
  }

  async function shareNatively() {
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: displayCampaign.title,
        text: shareMessages.social,
        url: personalReferralUrl
      });
      trackShareClick("native");
    } catch {
      // Cancellation and browser share failures are intentionally not recorded.
    }
  }

  const accountToolbar = (
      <div className="public-page-language-toolbar" aria-label="Language selector">
        {supporterSession ? (
          <div className="gsaa-account-menu-anchor">
            <button
              ref={accountMenuTriggerRef}
              type="button"
              className="gsaa-account-menu-trigger"
              aria-haspopup="menu"
              aria-expanded={accountMenuOpen}
              aria-controls="gsaa-supporter-account-menu"
              onClick={() => {
                setAuthPopoverOpen(false);
                setAccountMenuOpen((value) => !value);
              }}
            >
              <span className="gsaa-v3-account-identity" aria-label={supporterHeaderCopy.welcome}>
                <span className="gsaa-v3-account-eyebrow">{supporterHeaderCopy.welcome}</span>
                <strong className="gsaa-v3-account-name">{supporterSession.name}</strong>
                <span className="gsaa-v3-account-email" title={supporterSession.email}>{supporterSession.email}</span>
              </span>
              <ChevronDown aria-hidden="true" size={17} />
            </button>
            {accountMenuOpen && (
              <div ref={accountMenuRef} id="gsaa-supporter-account-menu" className="gsaa-account-menu" role="menu" aria-label={supporterHeaderCopy.account}>
                {supporterSession.dashboardPath && (
                  <a role="menuitem" href={supporterSession.dashboardPath}><LayoutDashboard size={17} /> {supporterHeaderCopy.dashboard}</a>
                )}
                <a role="menuitem" href="https://voiceup.live/"><Home size={17} /> {supporterHeaderCopy.home}</a>
                {supporterSession.dashboardPath && (
                  <a role="menuitem" href={`${supporterSession.dashboardPath}#certificates`}><Award size={17} /> {supporterHeaderCopy.certificates}</a>
                )}
                <button role="menuitem" type="button" disabled={supporterSignOutBusy} onClick={() => void signOutFromCampaign()}>
                  <LogOut aria-hidden="true" size={17} /> {supporterHeaderCopy.signOut}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="gsaa-auth-popover-anchor">
            <button
              ref={signInTriggerRef}
              type="button"
              className="public-campaign-sign-in"
              aria-haspopup="dialog"
              aria-expanded={authPopoverOpen}
              aria-controls="gsaa-header-auth-popover"
              onClick={() => {
                setAccountMenuOpen(false);
                setAuthPopoverOpen((value) => !value);
              }}
            >
              <LogIn aria-hidden="true" size={17} />
              <span>{t("account.login.campaignSignIn")}</span>
            </button>
            {authPopoverOpen && (
              <div
                ref={authPopoverRef}
                id="gsaa-header-auth-popover"
                className="gsaa-auth-popover"
                role="dialog"
                aria-modal="false"
                aria-labelledby="gsaa-header-auth-title"
              >
                <div className="gsaa-auth-popover-heading">
                  <strong id="gsaa-header-auth-title">{t("account.login.campaignTitle")}</strong>
                  <button type="button" aria-label="Close sign in" onClick={() => {
                    setAuthPopoverOpen(false);
                    signInTriggerRef.current?.focus();
                  }}><X size={18} /></button>
                </div>
                <CampaignInlineAuthPanel
                  active
                  context={{ campaignId: campaign.id, campaignSlug: campaign.slug }}
                  routingToken={supporterRoutingPrecheck?.routingToken}
                  initialRoute={undefined}
                  onAuthenticated={(principal) => {
                    // Auth events and the inline callback can arrive in either order.
                    // Invalidate any other user's projection before rechecking ownership.
                    if (principal?.id && principal.id !== supporterAuthUserIdRef.current) {
                      supporterAuthUserIdRef.current = principal.id;
                      supporterSessionGenerationRef.current += 1;
                      supporterSessionRef.current = null;
                      setSupporterSession(null);
                      setSupporterSessionChecking(true);
                      setAccountMenuOpen(false);
                    }
                    setSupporterSessionRevision((value) => value + 1);
                  }}
                  onContinueSigning={() => {
                    // Account access does not establish signing eligibility. Return to
                    // the phone step for a fresh server precheck and verification;
                    // never jump directly to a new signature profile.
                    handleStartNewJourney();
                    setSupporterRoutingAttempt((current) => current + 1);
                    setParticipationMode("support");
                    setWizardStep("phone");
                    setAuthPopoverOpen(false);
                  }}
                />
              </div>
            )}
          </div>
        )}
        <LanguageSwitcher />
      </div>
  );

  return (
    <>
      {premiumPresentation && (
        <header className="gsaa-v3-fixed-header" aria-label="Campaign account header">
          <div className="gsaa-v3-fixed-header-inner">
            <div className="gsaa-v3-header-brand">
              <img src={premiumPresentation.logoAsset} alt="" aria-hidden="true" />
              <strong title={displayCampaign.title}>{displayCampaign.title}</strong>
            </div>
            {accountToolbar}
          </div>
        </header>
      )}
    <section
      className="public-layout public-campaign-modern public-campaign-v2"
      data-wizard-step={wizardStep}
      data-goudhan-experience={isGoudhanExperience ? "true" : undefined}
      data-gaumata-host={isGaumataCampaignExperience ? "true" : undefined}
      data-premium-presentation={premiumPresentation?.kind}
    >
      {!premiumPresentation && accountToolbar}
      <div className="public-story-column">
        <article
          className={`public-campaign-v2-hero ${campaignHeroArtwork ? "campaign-page campaign-page-with-media" : "campaign-page"}`}
          style={{
            backgroundImage: displayCampaign.heroImage
              ? !premiumPresentation
                ? `linear-gradient(135deg, rgba(4, 13, 31, 0.82), rgba(4, 13, 31, 0.46)), url(${campaignHeroArtwork})`
                : undefined
              : undefined,
            backgroundPosition: campaign.heroImagePosition,
            backgroundSize: `${campaign.heroImageZoom}%`
          }}
        >
          <div className="public-hero-surface public-campaign-v2-hero-surface">
            <div className="public-campaign-v2-hero-main">
            <div className="public-hero-content">
              {premiumPresentation ? (
                <div className="public-premium-brand" aria-label={publicOrganizationLabel || undefined}>
                  <img
                    src={premiumPresentation.logoAsset}
                    alt={`${displayCampaign.title} logo`}
                  />
                  {isGaumataCampaignExperience && (
                    <small className="public-premium-attribution">{t("goudhanCampaign.poweredByVoiceUp")}</small>
                  )}
                </div>
              ) : isGoudhanExperience ? (
                <div
                  className="goudhan-public-brand public-premium-brand"
                  aria-label={publicOrganizationLabel || undefined}
                >
                  <img
                    src="/brands/gau-samman/campaign-logo.png"
                    alt={`${displayCampaign.title} logo`}
                  />
                  <span>{t("goudhanCampaign.tagline")}</span>
                  {isGaumataCampaignExperience && (
                    <small className="goudhan-powered-by public-premium-attribution">{t("goudhanCampaign.poweredByVoiceUp")}</small>
                  )}
                </div>
              ) : null}
              {!premiumPresentation && (
                <div className="public-hero-kicker">
                  <span className="eyebrow">
                    {isGoudhanExperience
                      ? t("public.movement.publicCampaign")
                      : t("public.verifiedCampaign")}
                  </span>
                  <span className="status-pill" data-status={campaign.status}>{t(`campaignAdmin.status.${campaign.status.toLowerCase()}`)}</span>
                </div>
              )}
              <h1>{displayCampaign.title}</h1>
              {presentationCopy && (
                <p className="public-premium-identity" aria-label={presentationCopy.identityLine}>
                  <span aria-hidden="true" className="public-premium-ornament" />
                  <strong>{presentationCopy.identityLine}</strong>
                  <span aria-hidden="true" className="public-premium-ornament" />
                </p>
              )}
              {presentationCopy && (
                <>
                  <p className="public-premium-subtitle">{presentationCopy.subtitle}</p>
                  <p className="public-premium-invocation">{presentationCopy.invocation}</p>
                </>
              )}
              {!isGoudhanExperience && language !== "en" && <span className="original-language-notice">{t("public.originalLanguageNotice")}</span>}
              {!presentationCopy && <p className="public-summary">{heroSummary}</p>}
              {!premiumPresentation && (
              <div className="public-hero-actions">
                <a className="primary-button" href="#public-sign-form" onClick={() => setParticipationMode("support")}>
                  {isGoudhanExperience ? t("goudhanCampaign.joinMovement") : t("public.signInMinutes")} <ArrowRight size={18} />
                </a>
                {!isGoudhanExperience && nativeShareSupported && (
                  <button className="secondary-button" type="button" onClick={shareNatively}>
                    <Share2 size={18} /> {t("public.shareCampaign")}
                  </button>
                )}
              </div>
              )}
            </div>
            </div>
            {premiumPresentation ? null : (
              <>
            <div className="public-campaign-v2-metrics" aria-label={t("public.supporterCount")}>
              <div className="public-campaign-v2-metric">
                <Users size={16} />
                <span>{t("public.totalSupporters")}</span>
                <strong>{metrics.total.toLocaleString()}</strong>
              </div>
              <div className="public-campaign-v2-metric">
                <BadgeCheck size={16} />
                <span>{t("public.verifiedSupporters")}</span>
                <strong>{metrics.verified.toLocaleString()}</strong>
              </div>
              {metrics.online > 0 && (
                <div className="public-campaign-v2-metric">
                  <Smartphone size={16} />
                  <span>{t("reports.collection.online")}</span>
                  <strong>{metrics.online.toLocaleString()}</strong>
                </div>
              )}
              {metrics.scanned > 0 && (
                <div className="public-campaign-v2-metric">
                  <ClipboardList size={16} />
                  <span>{t("reports.collection.paper")}</span>
                  <strong>{metrics.scanned.toLocaleString()}</strong>
                </div>
              )}
              {(!isGoudhanExperience || configuredCampaignGoal !== null) && (
                <div
                  className="public-campaign-v2-metric public-campaign-v2-metric-progress"
                  aria-label={t("public.campaignProgress")}
                >
                  <span>{t("public.liveProgress")}</span>
                  <strong>{metrics.progress}%</strong>
                  <div className="progress public-progress-bar">
                    <div style={{ width: `${metrics.progress}%` }} />
                  </div>
                  <span className="public-campaign-v2-metric-goal">
                    {t("public.verifiedGoal").replace(
                      "{goal}",
                      (isGoudhanExperience ? configuredCampaignGoal ?? 0 : campaignGoal).toLocaleString()
                    )}
                  </span>
                </div>
              )}
            </div>

            <div className="public-trust-strip" aria-label={t("public.trustIndicators")}>
              <span><ShieldCheck size={16} /> {presentationCopy?.privacyRespect ?? t("public.privacyRespected")}</span>
              <span>
                <LockKeyhole size={16} />{" "}
                {presentationCopy?.verifiedParticipation ?? (isGoudhanExperience ? copy.verificationProtected : t("public.otpVerified"))}
              </span>
              <span>
                {showNeutralAuthority ? <Landmark size={16} /> : <CheckCircle2 size={16} />}
                {presentationCopy?.transparentCampaign ?? (showNeutralAuthority
                  ? t("public.authorityNotConfigured")
                  : isGoudhanExperience
                    ? t("public.movement.authorityConfigured")
                    : t("public.routedToAuthority"))}
              </span>
            </div>
              </>
            )}
          </div>
        </article>

        {premiumPresentation && (
          <div
            className={`public-national-hero-art ${campaignHeroArtwork ? "has-artwork" : "is-awaiting-artwork"}`}
            aria-label={campaignHeroArtwork ? displayCampaign.title : presentationCopy?.heroFallbackLabel}
            role="img"
          >
            {campaignHeroArtwork ? (
              <>
                <img
                  src={campaignHeroArtwork}
                  alt=""
                  fetchPriority="high"
                  decoding="async"
                />
                <div className="public-national-hero-devotional" aria-label="Devotional media block for Gau Samman" >
                  <div className="public-national-hero-devotional-header">
                    <span className="public-national-hero-devotional-title">{"\u0965\u0020\u0936\u094d\u0930\u0940\u0020\u0938\u0941\u0930\u092d\u094d\u092f\u0948\u0020\u0928\u092e\u0903\u0020\u0965"}</span>
                    <button
                      type="button"
                      className="public-national-hero-audio-button"
                      onClick={handleMantraToggle}
                      aria-label={audioEnabled ? "Pause mantra audio" : "Play mantra audio"}
                      title={audioEnabled ? "Pause mantra audio" : "Play mantra audio"}
                    >
                      {audioEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    </button>
                  </div>
                  <video
                    key={monkpujaVideoSources[monkpujaVideoIndex]}
                    className="public-national-hero-video"
                    style={{ height: "clamp(180px, 22vw, 250px)" }}
                    src={monkpujaVideoSources[monkpujaVideoIndex]}
                    title="Gau Samman Ahvaan video"
                    autoPlay
                    muted
                    playsInline
                    controls={false}
                    preload="auto"
                    loop
                    aria-label="Gau Samman Ahvaan video"
                    onEnded={() => setMonkpujaVideoIndex(0)}
                  />
                  <audio
                    ref={mantraAudioRef}
                    src="/assets/sri-surabhyai-namah.mp3"
                    preload="auto"
                    loop
                    aria-label="Mantra audio"
                    onPause={() => setAudioEnabled(false)}
                    onEnded={() => setAudioEnabled(false)}
                    onError={() => setAudioEnabled(false)}
                  />
                  <div className="public-national-hero-youtube-wrap">
                    <div className="public-national-hero-youtube-frame">
                      <video
                        key={panchagavyaVideoSources[panchagavyaVideoIndex]}
                        className="public-national-hero-local-video"
                        src={panchagavyaVideoSources[panchagavyaVideoIndex]}
                        title="Gau Samman Ahvaan video"
                        autoPlay
                        muted
                        playsInline
                        controls={false}
                        preload="auto"
                        aria-label="Gau Samman Ahvaan video"
                        onEnded={() => setPanchagavyaVideoIndex((current) => (current + 1) % panchagavyaVideoSources.length)}
                      />
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="public-national-hero-fallback" aria-hidden="true">
                <span className="public-national-hero-halo" />
              </div>
            )}
          </div>
        )}

        {!premiumPresentation && (
          <div className="public-campaign-v2-blank-visual" aria-hidden="true">
            <div className="public-campaign-v2-blank-scene">
              <div className="public-campaign-v2-blank-sun" />
              <div className="public-campaign-v2-blank-diya public-campaign-v2-blank-diya-left" />
              <div className="public-campaign-v2-blank-diya public-campaign-v2-blank-diya-right" />
              <div className="public-campaign-v2-blank-practitioner">
                <div className="public-campaign-v2-blank-head" />
                <div className="public-campaign-v2-blank-robe" />
                <div className="public-campaign-v2-blank-hand public-campaign-v2-blank-hand-left" />
                <div className="public-campaign-v2-blank-hand public-campaign-v2-blank-hand-right" />
              </div>
              <div className="public-campaign-v2-blank-carpet" />
              <div className="public-campaign-v2-blank-chant">{"\u0965\u0020\u0936\u094d\u0930\u0940\u0020\u0938\u0941\u0930\u092d\u094d\u092f\u0948\u0020\u0928\u092e\u0903\u0020\u0965"}</div>
            </div>
          </div>
        )}

        {presentationCopy && (
          <GauSammanApprovedContent
            copy={presentationCopy}
            language={language}
            metrics={metrics}
            variant="cards"
          />
        )}



        {!premiumPresentation && (
        <details className="public-campaign-v2-guide">
          <summary className="public-campaign-v2-guide-summary">Campaign Guide</summary>
          <VoiceUpStoryCarousel
            experience="publicCampaign"
            className="voiceup-story-carousel--compact"
            slideIds={["objective", "evidence", "progress", "afterSigning", "share"]}
            mediaBySlide={campaignSupportingArtwork ? { objective: { imageUrl: campaignSupportingArtwork } } : undefined}
            lazyLoadImages
          />
        </details>
        )}

        {isGoudhanExperience && !premiumPresentation && (
          <section className="public-section movement-matters" aria-labelledby="movement-matters-heading">
            <div className="public-section-heading">
              {publicOrganizationLabel && <span className="eyebrow">{publicOrganizationLabel}</span>}
              <h2 id="movement-matters-heading">{presentationCopy?.storyTitle ?? t("public.movement.whyTitle")}</h2>
              <p>{presentationCopy?.storyHelp ?? t("public.movement.whyHelp")}</p>
            </div>
            <div className="movement-matters-grid">
              {movementMatterCards.map((item, index) => (
                <article className={index === 0 ? "movement-matter-card is-featured" : "movement-matter-card"} key={item.title}>
                  {item.icon}
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </article>
              ))}
            </div>
            {presentationCopy && (
              <div className="public-premium-journey" aria-labelledby="premium-journey-heading">
                <h3 id="premium-journey-heading">{presentationCopy.journeyTitle}</h3>
                <ol>
                  {presentationCopy.journeySteps.map((step, index) => (
                    <li key={step}>
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <strong>{step}</strong>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>
        )}

        {!premiumPresentation && !hasSignedCampaign && (
          <section className="public-section public-share-panel" aria-labelledby="share-campaign-heading">
            <div className="public-section-heading">
              <span className="eyebrow">{t("public.shareThisCampaign")}</span>
              <h2 id="share-campaign-heading">{t("public.shareImpact")}</h2>
            </div>
            <div className="share-panel-grid">
              <div className="share-qr-card">
                <ReferralQrPreview value={personalReferralUrl} label={t("public.campaignQr")} caption={displayCampaign.qrLabel} compact />
                <code>{personalReferralUrl}</code>
                {copiedReferral && <span className="inline-copy-state">{copiedReferral}</span>}
              </div>
              <div className="share-actions-grid">
                <button className="secondary-button" type="button" onClick={() => copyReferralText(t("public.campaignLink"), personalReferralUrl, "copy")}>
                  <Copy size={16} /> {t("public.copyLink")}
                </button>
                {nativeShareSupported && (
                  <button className="secondary-button" type="button" onClick={shareNatively}>
                    <Share2 size={16} /> {t("public.share")}
                  </button>
                )}
                <a className="secondary-link-button" href={shareLinks.whatsapp} target="_blank" rel="noreferrer" onClick={() => trackShareClick("whatsapp")}>WhatsApp</a>
                <a className="secondary-link-button" href={shareLinks.telegram} target="_blank" rel="noreferrer" onClick={() => trackShareClick("telegram")}>Telegram</a>
                <a className="secondary-link-button" href={shareLinks.facebook} target="_blank" rel="noreferrer" onClick={() => trackShareClick("facebook")}>Facebook</a>
                <a className="secondary-link-button" href={shareLinks.email} onClick={() => trackShareClick("email")}><Mail size={16} /> {t("public.email")}</a>
              </div>
            </div>
          </section>
        )}

        {!premiumPresentation && (
        <section className="public-section" aria-labelledby="authority-heading">
          <div className="public-section-heading">
            <span className="eyebrow">{t("public.authorityPath")}</span>
            <h2 id="authority-heading">{t("public.authorityPathHelp")}</h2>
          </div>
          <div className="public-card-grid authority-card-grid">
            {showNeutralAuthority ? (
              <article className="authority-card-modern authority-card-neutral">
                <Landmark size={22} />
                <strong>{t("public.authorityNotConfigured")}</strong>
                <p>{t("public.authorityNotConfiguredHelp")}</p>
              </article>
            ) : (
              authorityCards.map((item) => (
                <article className="authority-card-modern" key={item.id || item.name}>
                  <Landmark size={22} />
                  <span>{item.level}</span>
                  <strong>{item.name}</strong>
                  <p>{formatAuthorityDisplay(item)}</p>
                </article>
              ))
            )}
          </div>
        </section>
        )}

        {!isGoudhanExperience && (
          <section className="public-section" aria-labelledby="story-heading">
            <div className="public-section-heading">
              <span className="eyebrow">{t("public.campaignStory")}</span>
              <h2 id="story-heading">{t("public.campaignStoryHelp")}</h2>
            </div>
            <div className="public-card-grid story-card-grid">
              {storyCards.map((item) => (
                <article className="story-card" key={item.title}>
                  {item.icon}
                  <h3>{item.title}</h3>
                  <p>{item.body}</p>
                </article>
              ))}
            </div>
          </section>
        )}

        {isGoudhanExperience && !premiumPresentation && (
          <section className="public-section movement-media" aria-labelledby="campaign-media-heading">
            <div className="public-section-heading">
              {publicOrganizationLabel && <span className="eyebrow">{publicOrganizationLabel}</span>}
              <h2 id="campaign-media-heading">{t("public.movement.mediaTitle")}</h2>
              <p>{t("public.movement.mediaHelp")}</p>
            </div>
            {hasCampaignMedia ? (
              <div className="movement-media-grid">
                {campaignSupportingArtwork && (
                  <figure className="movement-media-card">
                    <img
                      src={campaignSupportingArtwork}
                      alt={t("public.movement.bannerAlt").replace(
                        "{campaign}",
                        displayCampaign.title
                      )}
                      loading="lazy"
                    />
                  </figure>
                )}
                {youtubeEmbedUrl ? (
                  <div className="movement-video-frame">
                    <iframe
                      src={youtubeEmbedUrl}
                      title={t("public.movement.videoTitle").replace(
                        "{campaign}",
                        displayCampaign.title
                      )}
                      loading="lazy"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen
                    />
                  </div>
                ) : campaign.campaignVideoUrl.trim() ? (
                  <a
                    className="secondary-link-button movement-media-link"
                    href={campaign.campaignVideoUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("public.movement.openMedia")}
                  </a>
                ) : null}
              </div>
            ) : (
              <p className="public-empty-state">{t("public.movement.noMedia")}</p>
            )}
          </section>
        )}

        {isGoudhanExperience && !premiumPresentation && (
          <section className="public-section goudhan-latest-update" aria-labelledby="latest-updates-heading">
            <div className="public-section-heading">
              {publicOrganizationLabel && <span className="eyebrow">{publicOrganizationLabel}</span>}
              <h2 id="latest-updates-heading">{t("public.movement.updatesTitle")}</h2>
              <p>{t("public.movement.updatesHelp")}</p>
            </div>
            {campaignUpdates.length > 0 ? (
              <div className="movement-update-list">
                {campaignUpdates.map((update, index) => (
                  <article className="movement-update-card" key={`${campaign.id}-update-${index}`}>
                    <p>{update}</p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="public-empty-state">{t("public.movement.noUpdates")}</p>
            )}
          </section>
        )}

        {!premiumPresentation && (
        <section className="public-section" aria-labelledby="faq-heading">
          <div className="public-section-heading">
            <span className="eyebrow">{t("public.faq")}</span>
            <h2 id="faq-heading">{t("public.simpleAnswersBeforeSigning")}</h2>
          </div>
          <div className="faq-list">
            {isGoudhanExperience ? (
              movementFaqItems.map((item) => (
                <details key={item.question}>
                  <summary>{item.question}</summary>
                  <p>{item.answer}</p>
                </details>
              ))
            ) : (
              <>
                <details>
                  <summary>{t("public.howLongSigningTakes")}</summary>
                  <p>{t("public.howLongSigningAnswer")}</p>
                </details>
                <details>
                  <summary>{t("public.whyOtpRequired")}</summary>
                  <p>{t("public.whyOtpRequiredAnswer")}</p>
                </details>
                <details>
                  <summary>{t("public.whatHappensAfterSigning")}</summary>
                  <p>{t("public.whatHappensAfterSigningAnswer")}</p>
                </details>
              </>
            )}
          </div>
        </section>
        )}

        {isGoudhanExperience && !premiumPresentation && (
          <section className="public-section movement-volunteer" aria-labelledby="movement-volunteer-heading">
            <div className="public-section-heading">
              <span className="eyebrow">{t("public.movement.faqVolunteer")}</span>
              <h2 id="movement-volunteer-heading">{t("public.movement.volunteerTitle")}</h2>
              <p>{t("public.movement.volunteerHelp")}</p>
            </div>
            <a
              className="secondary-link-button movement-volunteer-cta"
              href="#public-sign-form"
              onClick={() => {
                setParticipationMode("support");
                if (hasSignedCampaign) setPostSignPanel("coordinator");
              }}
            >
              <Users size={18} /> {t("public.movement.helpOrganise")}
            </a>
          </section>
        )}

        {isGoudhanExperience && !premiumPresentation && movementTrustItems.length > 0 && (
          <section className="public-section movement-trust" aria-labelledby="movement-trust-heading">
            <div className="public-section-heading">
              <span className="eyebrow">{t("public.trustIndicators")}</span>
              <h2 id="movement-trust-heading">{t("public.movement.trustTitle")}</h2>
              <p>{t("public.movement.trustHelp")}</p>
            </div>
            <div className="movement-trust-grid">
              {movementTrustItems.map((item) => (
                <article className="movement-trust-card" key={item.label}>
                  {item.icon}
                  <span>{item.label}</span>
                  {item.href ? <a href={item.href}>{item.value}</a> : <p>{item.value}</p>}
                </article>
              ))}
            </div>
          </section>
        )}

        {!isGoudhanExperience && campaign.campaignVideoUrl && (
          <a className="video-link" href={campaign.campaignVideoUrl} target="_blank" rel="noreferrer">
            {t("public.watchCampaignVideo")}
          </a>
        )}

        <VoiceUpPublicPromotions />

        {presentationCopy && (
          <GauSammanApprovedContent
            copy={presentationCopy}
            language={language}
            metrics={metrics}
            variant="closing"
            shareLinks={shareLinks}
            onShareClick={trackShareClick}
            lastUpdatedLabel={
              latestSignatureAt
                ? new Date(latestSignatureAt).toLocaleString(requestDateLocale)
                : undefined
            }
          />
        )}

      </div>

      <div className="public-campaign-v2-signing-panel" id="campaign-sign-in">
      <Panel title={neutralSubmissionReceived ? "Request received" : ownedCampaignSignature ? "Supporter Growth Center" : hasSignedCampaign ? copy.panelTitleComplete : presentationCopy?.participationTitle ?? copy.panelTitleSign} icon={<ClipboardList />}>
        <div className="public-mobile-campaign-summary">
          <span className="eyebrow">{experienceCopy.campaignAtGlance}</span>
          <strong>{displayCampaign.title}</strong>
          <p>{heroSummary}</p>
          <div className="public-mobile-progress">
            <progress max={100} value={metrics.progress}>{metrics.progress}%</progress>
            <span>{metrics.progress}% · {metrics.verified.toLocaleString()} {t("public.verifiedSupporters")}</span>
          </div>
        </div>
        {!hasSignedCampaign && !ownedCampaignSignature && supporterSession && (
          <div className="gsaa-v3-account-status" role="status">
            <BadgeCheck size={19} aria-hidden="true" />
            <span>
              {supporterHeaderCopy.welcome}: <strong>{supporterSession.name}</strong>. {t("goudhanCampaign.completeSixSteps")}
            </span>
          </div>
        )}
        {!neutralSubmissionReceived && ownedCampaignSignature && supporterSession?.dashboard && (
          <SupporterGrowthCenter
            language={language}
            dashboard={supporterSession.dashboard}
            dashboardPath={supporterSession.dashboardPath}
            referralUrl={supporterReferralUrl}
            approvedVolunteer={supporterSession.approvedVolunteer}
            authorizedCoordinator={supporterSession.authorizedCoordinator}
          />
        )}
        {enrollmentMessage && (
          <section className="public-secure-access-note" role="status" aria-live="polite">
            <ShieldCheck size={22} aria-hidden="true" />
            <div>
              <strong>VoiceUp account activation</strong>
              <p>{enrollmentMessage}</p>
              {pendingActivation && (
                <div className="form-stack">
                  {pendingActivation.passwordPendingAuthUserId && (
                    <>
                      <input
                        type="password"
                        aria-label="Permanent password"
                        autoComplete="new-password"
                        maxLength={128}
                        placeholder="Permanent password"
                        value={enrollmentPassword}
                        onChange={(event) => setEnrollmentPassword(event.target.value)}
                      />
                      <input
                        type="password"
                        aria-label="Confirm permanent password"
                        autoComplete="new-password"
                        maxLength={128}
                        placeholder="Confirm permanent password"
                        value={confirmEnrollmentPassword}
                        onChange={(event) => setConfirmEnrollmentPassword(event.target.value)}
                      />
                    </>
                  )}
                  <strong>
                    {activationChannel === "email" ? "Email verification" : "Mobile verification"}
                  </strong>
                  {!pendingActivation.passwordPendingAuthUserId && (!pendingActivation.authUserId || pendingActivation.secondaryRequested) && (<input aria-label="Account activation code" inputMode="numeric" autoComplete="one-time-code" value={activationCode} onChange={(event) => setActivationCode(event.target.value.replace(/\D/g, "").slice(0, 10))} />)}
                  <button type="button" className="primary-button" disabled={activationBusy} onClick={() => void completeIntegratedActivation()}>
                    {activationBusy ? "Activating…" : pendingActivation.passwordPendingAuthUserId ? "Create permanent password" : pendingActivation.authUserId && !pendingActivation.secondaryRequested ? "Send verification code" : "Activate login ID"}
                  </button>
                </div>
              )}
            </div>
          </section>
        )}
        {neutralSubmissionReceived ? (
          <section className="public-secure-access-note" role="status" aria-live="polite">
            <ShieldCheck size={22} aria-hidden="true" />
            <div>
              <strong>Request received</strong>
              <p>Sign in to check your account.</p>
              {!supporterSession && !supporterSessionChecking && (
                <button type="button" className="secondary-button" onClick={() => setAuthPopoverOpen(true)}>
                  {t("account.login.campaignSignIn")}
                </button>
              )}
            </div>
          </section>
        ) : supporterSessionChecking ? (
          <div className="gsaa-supporter-access-state" role="status" aria-live="polite">
            <div className="app-loading-spinner" aria-hidden="true" />
            <strong>Checking your campaign access…</strong>
          </div>
        ) : supporterAccessError ? (
          <div className="public-secure-access-stack">
            <section className="public-secure-access-note" role="alert">
              <ShieldCheck size={22} aria-hidden="true" />
              <div>
                <strong>{publicMessage === "existing_supporter_duplicate"
                  ? t("public.existingSupporterDuplicate")
                  : t("account.login.accessUnavailable")}</strong>
                <p>{t("public.returning.secureHelp")}</p>
                <button type="button" className="secondary-button" onClick={() => setSupporterSessionRevision((value) => value + 1)}>
                  {t("public.retry")}
                </button>
              </div>
            </section>
          </div>
        ) : ownedCampaignSignature ? null :
        (publicMessage === "existing_supporter_duplicate" || verificationOutcome === "secure_access_required") ? (
          <div className="public-secure-access-stack">
            <section className="public-secure-access-note" role="alert">
              <ShieldCheck size={22} aria-hidden="true" />
              <div>
                <strong>{publicMessage === "existing_supporter_duplicate"
                  ? t("public.existingSupporterDuplicate")
                  : t("account.login.accessUnavailable")}</strong>
                <p>{t("public.returning.secureHelp")}</p>
                <button type="button" className="primary-button" onClick={() => setAuthPopoverOpen(true)}>
                  {t("account.login.campaignSignIn")}
                </button>
                <button type="button" className="secondary-button" onClick={() => {
                  handleStartNewJourney();
                  setWizardStep("phone");
                  setAuthPopoverOpen(false);
                }}>
                  {t("public.retry")}
                </button>
              </div>
            </section>
          </div>
        ) : (
        <>
        <div className="wizard-header">
          <span className="eyebrow">{copy.secureSigning}</span>
          {hasSignedCampaign && <h2>{copy.headerComplete}</h2>}
          {presentationCopy && !hasSignedCampaign && (
            <strong className="gsaa-authenticated-signing-heading">
              {supporterSession
                ? t("goudhanCampaign.completeCampaignSupport")
                : presentationCopy.participationTime}
            </strong>
          )}
          <p>{copy.headerHelp}</p>
          {!hasSignedCampaign && !ownedCampaignSignature && (
            <p className="public-step-progress" aria-live="polite">{stepProgressLabel}</p>
          )}
        </div>

        {publicVerificationComplete && !hasSignedCampaign && (
          <div className="verified-welcome" aria-live="polite">
            <UserRound size={20} />
            <div>
              <strong>{copy.phoneVerified}</strong>
              <span>
                {publicForm.verificationMethod === "screen_otp"
                  ? copy.verificationCompleteBody
                  : t("public.welcomeBack")}
              </span>
            </div>
          </div>
        )}

        {!participationVerificationSatisfied &&
          !hasSignedCampaign &&
          wizardStep !== "phone" &&
          wizardStep !== "otp" && (
            <div className="public-verification-recovery" role="alert">
              <ShieldCheck size={20} aria-hidden="true" />
              <div>
                <strong>{t("public.verificationRecoveryTitle")}</strong>
                <span>{t("public.verificationRecoveryHelp")}</span>
              </div>
              <button className="secondary-button" type="button" onClick={() => setWizardStep("phone")}>
                {t("public.verifyAgain")}
              </button>
            </div>
          )}

        <ol className="wizard-steps" aria-label={t("public.signingSteps")}>
          {activeSigningSteps.map((step, index) => (
            <li key={step.id} aria-current={index === activeStepIndex ? "step" : undefined}>
              <div
                className={index === activeStepIndex ? "wizard-step is-active" : index < activeStepIndex ? "wizard-step is-complete" : "wizard-step"}
              >
                <span>{index + 1}</span>
                {step.id === "review" ? t("public.review") : copy.steps[step.id]}
              </div>
            </li>
          ))}
        </ol>

        <form
          id="public-sign-form"
          className="form-stack public-sign-form public-sign-wizard"
          aria-busy={sendingOtp || verifyingOtp || submitting}
          onSubmit={handlePublicSubmit}
        >
          <span className="sr-only" aria-live="polite">
            {sendingOtp
              ? experienceCopy.otpSending
              : verifyingOtp
                ? experienceCopy.otpVerifying
                : submitting
                  ? experienceCopy.submitWorking
                  : ""}
          </span>
          <p className="required-note">* {t("public.required")}</p>
          {incomingReferralCode && (
            <div className="referral-invite-note">
              <Share2 size={18} />
              <div>
                <strong>
                  {copy.invitedBy} {copy.invitedFallback}.
                </strong>
                <span>{copy.referralOptional}</span>
              </div>
            </div>
          )}

          {wizardStep === "phone" && (
            <div className="wizard-body">
              <div className="wizard-copy">
                <Smartphone size={22} />
                <h3 ref={stepHeadingRef} tabIndex={-1}>{copy.phoneTitle}</h3>
                <p id="public-phone-help">{phoneHelp}</p>
              </div>
              {!supporterSession && (
                <button className="secondary-button" type="button" onClick={() => { setAccountMenuOpen(false); setAuthPopoverOpen(true); }}>
                  Continue with Google (recommended) or use guest signing
                </button>
              )}
              <Field label={premiumPresentation ? `${presentationCopy?.phoneLabel ?? t("public.phone")} *` : signerFieldLabel(t("public.phone"), "phone")}>
                <div className={premiumPresentation ? "public-india-phone-input" : undefined}>
                  {premiumPresentation && (
                    <span aria-hidden="true">+91</span>
                  )}
                  <input
                  aria-label={presentationCopy?.phoneLabel ?? t("public.phone")}
                  aria-describedby="public-phone-help public-phone-validation"
                  aria-invalid={showPhoneError}
                  placeholder={premiumPresentation ? "98765 43210" : t("public.phone")}
                  value={premiumPresentation ? indianMobile.display : publicForm.phone}
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={premiumPresentation ? INDIAN_MOBILE_INPUT_MAX_LENGTH : undefined}
                  required
                  onChange={(event) => {
                    const phone = premiumPresentation
                      ? normalizeIndianMobileInput(event.target.value).canonical
                      : event.target.value;
                    if (publicForm.phone === phone) return;
                    if (!shouldStartNewJourneyForPhoneInput(publicForm.phone, phone, publicForm)) {
                      setPublicForm({ ...publicForm, phone });
                      return;
                    }
                    handleStartNewJourney();
                    setPublicForm({
                      ...blankSigner,
                      name: publicForm.name,
                      phone,
                      referredByPhoneOrCode: publicForm.referredByPhoneOrCode,
                      referralSource: publicForm.referralSource
                    });
                  }}
                />
                </div>
              </Field>
              <p
                id="public-phone-validation"
                className={showPhoneError ? "public-validation-hint is-error" : "public-validation-hint"}
                role={showPhoneError ? "alert" : undefined}
              >
                {presentationCopy
                  ? showPhoneError
                    ? presentationCopy.phoneInvalid
                    : indianMobile.complete
                      ? presentationCopy.phoneHint
                      : presentationCopy.phoneIncomplete
                  : t("public.phoneValidation")}
              </p>
              {verificationPolicy.screenEnabled && verificationPolicy.smsEnabled && (
                <fieldset className="public-verification-methods">
                  <legend>Choose campaign verification</legend>
                  <label><input type="radio" name="campaignVerificationMethod" value="screen_otp" checked={selectedVerificationMethod === "screen_otp"} onChange={() => setSelectedVerificationMethod("screen_otp")} /> On-screen code</label>
                  <label><input type="radio" name="campaignVerificationMethod" value="phone_otp" checked={selectedVerificationMethod === "phone_otp"} onChange={() => setSelectedVerificationMethod("phone_otp")} /> SMS code</label>
                </fieldset>
              )}
              {directParticipation ? (
                <button className="primary-button" type="button" disabled={supporterRoutingChecking || supporterRoutingError || !phoneReady} onClick={handleDirectParticipationContinue}>
                  Continue <ArrowRight size={18} />
                </button>
              ) : (
                <button className="primary-button" type="button" disabled={sendingOtp || supporterRoutingChecking || supporterRoutingError || !phoneReady} aria-busy={sendingOtp || supporterRoutingChecking} onClick={() => void handleSendOtpWizard()}>
                  {sendingOtp ? experienceCopy.otpSending : (isGoudhanExperience ? copy.requestVerification : t("public.sendOtp"))} <ArrowRight size={18} />
                </button>
              )}
              {supporterRoutingChecking && (
                <p className="info-message" role="status" aria-live="polite">
                  {t("account.login.checking")}
                </p>
              )}
              {supporterRoutingError && (
                <div className="public-phone-check-error" role="alert">
                  <p className="error-message">{t("public.phoneCheckFailed")}</p>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setSupporterRoutingAttempt((current) => current + 1)}
                  >
                    {t("public.retryPhoneCheck")}
                  </button>
                </div>
              )}
              {otpMessage && (
                <p
                  className={otpMessageIsError ? "error-message" : "info-message"}
                  role={otpMessageIsError ? "alert" : "status"}
                  aria-live={otpMessageIsError ? "assertive" : "polite"}
                >
                  {!otpMessageIsError && /^Verification code:\s*(\d{6})$/.test(safeOtpMessage.trim()) ? (
                    <span className="public-signing-verification-code">
                      <span>
                        <strong>{safeOtpMessage.trim().match(/\d{6}$/)?.[0]}</strong>
                      </span>
                      <button
                        type="button"
                        aria-label="Copy verification code"
                        onClick={() => {
                          const code = safeOtpMessage.trim().match(/\d{6}$/)?.[0];
                          if (code) void navigator.clipboard.writeText(code);
                        }}
                      >
                        Copy code
                      </button>
                    </span>
                  ) : safeOtpMessage}
                </p>
              )}
            </div>
          )}

          {wizardStep === "otp" && (
            <div className="wizard-body">
              <div className="wizard-copy">
                <LockKeyhole size={22} />
                <h3 ref={stepHeadingRef} tabIndex={-1}>{copy.otpTitle}</h3>
                <p id="public-otp-help">{otpHelp}</p>
              </div>
              <div className="otp-box">
                <input
                  aria-label={t("public.enterOtp")}
                  aria-describedby="public-otp-help public-otp-validation"
                  aria-invalid={Boolean(otpInput.trim()) && !otpReady}
                  placeholder={t("public.enterOtp")}
                  value={otpInput}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  required
                  onChange={(event) => setOtpInput(event.target.value.replace(/\D/g, "").slice(0, 6))}
                />
                <p
                  id="public-otp-validation"
                  className={otpInput.trim() && !otpReady ? "public-validation-hint is-error" : "public-validation-hint"}
                >
                  {t("public.otpValidation")}
                </p>
                <div className="button-row">
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => {
                      handleStartNewJourney();
                      setWizardStep("phone");
                    }}
                  >
                    {t("public.changePhone")}
                  </button>
                  <button className="secondary-button" type="button" disabled={sendingOtp} onClick={() => void handleSendOtpWizard()}>
                    {sendingOtp ? experienceCopy.otpSending : copy.resendOtp}
                  </button>
                  <button className="primary-button" type="button" disabled={verifyingOtp || !otpReady} aria-busy={verifyingOtp} onClick={() => void handleVerifyOtpWizard()}>
                    {verifyingOtp ? experienceCopy.otpVerifying : (isGoudhanExperience ? copy.verifyCode : t("public.verifyOtp"))}
                  </button>
                </div>
                {publicVerificationComplete && <span className="status-pill">{copy.phoneVerified}</span>}
                {otpMessage && (
                  <p
                    className={otpMessageIsError ? "error-message" : "info-message"}
                    role={otpMessageIsError ? "alert" : "status"}
                    aria-live={otpMessageIsError ? "assertive" : "polite"}
                  >
                    {!otpMessageIsError && /^Verification code:\s*(\d{6})$/.test(safeOtpMessage.trim()) ? (
                    <span className="public-signing-verification-code">
                      <span>
                        <strong>{safeOtpMessage.trim().match(/\d{6}$/)?.[0]}</strong>
                      </span>
                      <button
                        type="button"
                        aria-label="Copy verification code"
                        onClick={() => {
                          const code = safeOtpMessage.trim().match(/\d{6}$/)?.[0];
                          if (code) void navigator.clipboard.writeText(code);
                        }}
                      >
                        Copy code
                      </button>
                    </span>
                  ) : safeOtpMessage}
                  </p>
                )}

                {verificationOutcome === "lookup_unavailable" && (
                  <section className="public-supporter-lookup-state" role="alert">
                    <ShieldCheck size={20} aria-hidden="true" />
                    <div>
                      <strong>{t("public.returning.lookupTitle")}</strong>
                      <p>{t("public.returning.lookupHelp")}</p>
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={retryingSupporterLookup}
                        aria-busy={retryingSupporterLookup}
                        onClick={() => void handleRetrySupporterLookup()}
                      >
                        {retryingSupporterLookup
                          ? t("public.returning.lookupWorking")
                          : t("public.returning.retryLookup")}
                      </button>
                    </div>
                  </section>
                )}
              </div>
            </div>
          )}

          {wizardStep === "profile" && (
            <div className="wizard-body">
              <section className="public-supporter-lookup-state" aria-label="Existing supporter account access">
                <ShieldCheck size={20} aria-hidden="true" />
                <div>
                  <strong>Already signed this campaign?</strong>
                  <p>Use your existing VoiceUp account (Google, email code, or password) to access your signature. An on-screen signing code does not verify account ownership.</p>
                  <button className="secondary-button" type="button" onClick={() => {
                    setAccountMenuOpen(false);
                    setAuthPopoverOpen(true);
                  }}>Sign in to your existing account</button>
                </div>
              </section>
              <div className="wizard-copy">
                <UserRound size={22} />
                <h3 ref={stepHeadingRef} tabIndex={-1}>{copy.profileTitle}</h3>
                <p>{copy.profileHelp}</p>
              </div>
              <Field label={signerFieldLabel(t("public.name"), "name")}>
                <input
                  aria-label={t("public.name")}
                  placeholder={t("public.name")}
                  value={publicForm.name}
                  required={isRequired("name")}
                  onChange={(event) => setPublicForm({ ...publicForm, name: event.target.value })}
                />
              </Field>
              {emailRequired && (
                <Field label={`${copy.emailLabel} *`}>
                  <input
                    aria-label={copy.emailLabel}
                    placeholder={copy.emailPlaceholder}
                    type="email"
                    value={publicForm.email}
                    required
                    onChange={(event) => setPublicForm({ ...publicForm, email: event.target.value })}
                  />
                </Field>
              )}
              {campaign.authoritySelectionMode === "public_choice" && (
                <Field label={copy.authorityLabel}>
                  <select
                    value={publicForm.selectedAuthorityId || publicAuthorityOptions[0]?.id || ""}
                    onChange={(event) => {
                      const selected = publicAuthorityOptions.find((item) => item.id === event.target.value);
                      setPublicForm({
                        ...publicForm,
                        selectedAuthorityId: event.target.value,
                        selectedAuthorityName: selected?.name ?? ""
                      });
                    }}
                  >
                    {publicAuthorityOptions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {formatAuthorityDisplay(option)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <div className="wizard-actions">
                <button className="secondary-button" type="button" onClick={() => setWizardStep(directParticipation ? "phone" : "otp")}>{t("public.back")}</button>
                {!detailsRequired && (
                  <button className="secondary-button" type="button" onClick={() => setWizardStep("address")}>{copy.addOptionalDetails}</button>
                )}
                <button className="primary-button" type="button" disabled={!profileReady} onClick={() => setWizardStep(detailsRequired ? "address" : "review")}>{t("public.continue")} <ArrowRight size={18} /></button>
              </div>
              {!profileReady && <p className="public-validation-hint">{t("public.completeRequiredFields")}</p>}
            </div>
          )}

          {wizardStep === "address" && (
            <div className="wizard-body">
              <div className="wizard-copy">
                <MapPin size={22} />
                <h3 ref={stepHeadingRef} tabIndex={-1}>{copy.detailsTitle}</h3>
                <p>{copy.detailsHelp}</p>
              </div>
              <div className="public-smart-location">
                <div>
                  <strong>{locationSectionTitle}</strong>
                  <span>{locationSectionHelp}</span>
                </div>
                <PublicCampaignCanonicalLocationDisplay
                  campaignSlug={campaign.slug}
                  values={{
                    country: publicLocationForm.country || campaign.country || (isGlobalMode ? "" : "India"),
                    state: publicLocationForm.state,
                    district: publicLocationForm.district,
                    block: publicLocationForm.block,
                    panchayat: publicLocationForm.panchayat
                  }}
                  campaignPolicy={signerLocationCatalog}
                  transport={invokePublicCampaignLocationCatalog}
                  title={experienceCopy.structuredLocationTitle}
                  help={experienceCopy.structuredLocationHelp}
                  labels={locationLabels}
                  unavailableMessage={t("public.canonicalLocationUnavailable")}
                  onConfirmCanonicalReference={(locationReference) =>
                    setPublicForm((current) => ({ ...current, locationReference }))
                  }
                />
              </div>
              {(restrictionMessage || locationRequired) && (
                <div className="public-location-limit" aria-live="polite">
                  <MapPin size={18} aria-hidden="true" />
                  <div>
                    <strong>{copy.locationLimitTitle}</strong>
                    {lockedLocationParts.length > 0 ? (
                      <ul>
                        {lockedLocationParts.map((location) => (
                          <li key={location}>{location}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>{restrictionMessage}</p>
                    )}
                  </div>
                </div>
              )}
              {(restrictionMessage || locationRequired) && locationFields}
              {!restrictionMessage && !locationRequired && locationFields}
              {isGlobalMode && !isGoudhanExperience && (
                <Field label={isRequired("address") ? signerFieldLabel(addressLabel, "address") : addressLabel}>
                  <input
                    aria-label={addressLabel}
                    placeholder={addressPlaceholder}
                    value={publicForm.address}
                    required={isRequired("address")}
                    onChange={(event) => setPublicForm({ ...publicForm, address: event.target.value })}
                  />
                </Field>
              )}
              <details className="optional-details">
                <summary>{copy.optionalDetails}</summary>
                {!emailRequired && (
                  <Field label={`${copy.emailLabel} (${t("public.optional")})`}>
                    <input
                      aria-label={copy.emailLabel}
                      placeholder={copy.emailPlaceholder}
                      type="email"
                      value={publicForm.email}
                      onChange={(event) => setPublicForm({ ...publicForm, email: event.target.value })}
                    />
                  </Field>
                )}
                <Field label={copy.whatsappLabel}>
                  <input
                    aria-label={copy.whatsappLabel}
                    placeholder={copy.whatsappPlaceholder}
                    value={publicForm.whatsappNumber}
                    onChange={(event) => setPublicForm({ ...publicForm, whatsappNumber: event.target.value })}
                  />
                </Field>
                <Field label={copy.telegramLabel}>
                  <input
                    aria-label={copy.telegramLabel}
                    placeholder={copy.telegramPlaceholder}
                    value={publicForm.telegramHandle}
                    onChange={(event) => setPublicForm({ ...publicForm, telegramHandle: event.target.value })}
                  />
                </Field>
                <Field label={copy.referralLabel}>
                  <input
                    aria-label={copy.referralLabel}
                    placeholder={t("public.optional")}
                    value={publicForm.referredByPhoneOrCode ?? ""}
                    readOnly={Boolean(incomingReferralCode)}
                    aria-readonly={Boolean(incomingReferralCode)}
                    onChange={(event) =>
                      setPublicForm({
                        ...publicForm,
                        referredBy: "",
                        referredByPhoneOrCode: event.target.value,
                        referralSource: event.target.value.trim() ? "manual" : undefined
                      })
                    }
                  />
                  <small>{copy.referralHelp}</small>
                  {incomingReferralCode && (
                    <small role="status" aria-live="polite">
                      {copy.referralOptional}
                    </small>
                  )}
                </Field>
              </details>
              <div className="wizard-actions">
                <button className="secondary-button" type="button" onClick={() => setWizardStep("profile")}>{t("public.back")}</button>
                <button className="primary-button" type="button" disabled={!detailsReady} onClick={() => setWizardStep("review")}>{t("public.review")} <ArrowRight size={18} /></button>
              </div>
              {!detailsReady && <p className="public-validation-hint">{t("public.completeRequiredFields")}</p>}
            </div>
          )}

          {wizardStep === "review" && (
            <div className="wizard-body">
              <div className="wizard-copy">
                <ClipboardList size={22} />
                <h3 ref={stepHeadingRef} tabIndex={-1}>{copy.reviewTitle}</h3>
                <p>{copy.reviewHelp}</p>
              </div>
              <div className="review-card">
                <span>{t("public.name")} <strong>{publicForm.name || copy.notEntered}</strong></span>
                <span>
                  {t("public.phone")}{" "}
                  <strong>
                    {publicForm.phone
                      ? premiumPresentation
                        ? `+91 ${indianMobile.display}`
                        : publicForm.phone
                      : copy.notEntered}
                  </strong>
                </span>
                {publicForm.state.trim() ? (
                  <span>{copy.locationLabels.state} <strong>{publicForm.state}</strong></span>
                ) : null}
                {publicForm.district.trim() ? (
                  <span>{copy.locationLabels.district} <strong>{publicForm.district}</strong></span>
                ) : null}
                {publicForm.block.trim() ? (
                  <span>{copy.locationLabels.block} <strong>{publicForm.block}</strong></span>
                ) : null}
                {publicForm.panchayat.trim() ? (
                  <span>{copy.locationLabels.panchayat} <strong>{publicForm.panchayat}</strong></span>
                ) : null}
                <span>
                  {copy.reviewAuthority}{" "}
                  <strong>
                    {showNeutralAuthority
                      ? t("public.authorityNotConfigured")
                      : publicForm.selectedAuthorityName || resolvedAuthority.name}
                  </strong>
                </span>
                <span>{copy.reviewReferral} <strong>{publicForm.referredByPhoneOrCode || copy.none}</strong></span>
              </div>
              {!supporterSession && (
                <fieldset className="public-consent-group public-account-enrollment">
                  <legend>Account enrollment</legend>
                  <label className="check-row">
                    <input type="checkbox" checked={enrollAccount} onChange={(event) => setEnrollAccount(event.target.checked)} />
                    Create my permanent VoiceUp account as part of participation
                  </label>
                  {enrollAccount && (
                    <>
                      <p className="helper-text">Your full name and selected login IDs will be enrolled only after participation is recorded. Existing accounts are never merged or given a new password.</p>
                      <label className="check-row">
                        <input type="checkbox" checked={mobileLoginAvailable} onChange={(event) => { setMobileLoginAvailable(event.target.checked); if (!event.target.checked) setActivateBySms(false); }} />
                        Mobile number available for login
                      </label>
                      {mobileLoginAvailable && (
                        <Field label="Mobile login ID (with country code)">
                          <input type="tel" autoComplete="tel" required value={enrollmentPhone || canonicalSigningPhone || ""} onChange={(event) => setEnrollmentPhone(event.target.value)} placeholder="+91 98765 43210" />
                        </Field>
                      )}
                      <label className="check-row">
                        <input type="checkbox" checked={emailLoginAvailable} onChange={(event) => { setEmailLoginAvailable(event.target.checked); if (!event.target.checked) setActivateByEmail(false); }} />
                        Email address available for login
                      </label>
                      {emailLoginAvailable && (
                        <Field label="Email login ID">
                          <input type="email" autoComplete="email" required value={publicForm.email} onChange={(event) => setPublicForm({ ...publicForm, email: event.target.value })} />
                        </Field>
                      )}
                      <p>Verify your login ID first. New accounts create a password after verification.</p>
                      <strong>Activation credentials</strong>
                      <label className="check-row"><input type="checkbox" checked={activateBySms} disabled={!mobileLoginAvailable} onChange={(event) => setActivateBySms(event.target.checked)} /> Send expiring SMS activation code</label>
                      <label className="check-row"><input type="checkbox" checked={activateByEmail} disabled={!emailLoginAvailable} onChange={(event) => setActivateByEmail(event.target.checked)} /> Send expiring email activation code</label>
                    </>
                  )}
                </fieldset>
              )}
              <div className="trust-section" aria-label={copy.trustLabel}>
                <span><ShieldCheck size={18} /> {copy.privacyRespected}</span>
                <span><LockKeyhole size={18} /> {copy.storedSecurely}</span>
                <span>
                  {showNeutralAuthority ? <Landmark size={18} /> : <CheckCircle2 size={18} />}
                  {showNeutralAuthority ? t("public.authorityNotConfigured") : copy.routedAuthority}
                </span>
              </div>
              <fieldset className="public-consent-group">
                <legend>{t("public.consentChoices")}</legend>
                <label className="check-row">
                  <input required type="checkbox"
                    name="supportAppealConsent"
                    checked={appealConsent}
                    onChange={(event) => setAppealConsent(event.target.checked)}
                  />
                  <span><strong>{t("public.required")}</strong>{copy.supportCheckbox}</span>
                </label>
                <label className="check-row">
                  <input required type="checkbox"
                    name="campaignConsent"
                    checked={campaignConsent}
                    onChange={(event) => setCampaignConsent(event.target.checked)}
                  />
                  <span><strong>{t("public.required")}</strong>{displayCampaign.consentText}</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    name="campaignCommunicationConsent"
                    checked={communicationConsent}
                    onChange={(event) => {
                      const granted = event.target.checked;
                      setCommunicationConsent(granted);
                      void onCommunicationConsentChange?.(granted);
                    }}
                  />
                  <span><strong>{t("public.optional")}</strong>{t("public.communicationConsentHelp")}</span>
                </label>
              </fieldset>
              <div className="wizard-actions">
                <button className="secondary-button" type="button" onClick={() => setWizardStep(detailsRequired || hasOptionalDetails ? "address" : "profile")}>{t("public.back")}</button>
                <button className="primary-button" type="submit" disabled={submitting || !requiredConsentsAccepted} aria-busy={submitting}>
                  <CheckCircle2 size={18} /> {submitting ? experienceCopy.submitWorking : t("public.submitSupport")}
                </button>
              </div>
              {!requiredConsentsAccepted && (
                <p className="public-validation-hint">{t("public.acceptRequiredConsents")}</p>
              )}
            </div>
          )}

          {wizardStep === "done" && hasSignedCampaign && returningSupporterDetected && (
            <div className="wizard-body public-returning-supporter">
              <section aria-labelledby="public-returning-supporter-heading">
                <div className="public-returning-mark" aria-hidden="true">
                  <BadgeCheck size={34} />
                </div>
                <span className="eyebrow">{t("public.returning.eyebrow")}</span>
                <h3 id="public-returning-supporter-heading" ref={stepHeadingRef} tabIndex={-1}>
                  {t("public.returning.title")}
                </h3>
                <strong>{t("public.returning.recorded")}</strong>
                <p>{t("public.returning.help")}</p>
                <div className="public-returning-actions">
                  <a
                    className="primary-link-button"
                    href={linkedSupporterAccount
                      ? `/account/supporter/${encodeURIComponent(linkedSupporterAccount.accountId)}`
                      : campaignAccountAccessPath}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <LogIn size={18} />
                    {linkedSupporterAccount
                      ? t("public.returning.dashboard")
                      : t("public.returning.secureAccess")}
                  </a>
                  <a
                    className="secondary-link-button"
                    href={shareLinks.whatsapp}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackShareClick("whatsapp")}
                  >
                    <Share2 size={18} /> {t("public.returning.share")}
                  </a>
                </div>
                <p className="public-returning-privacy">
                  <ShieldCheck size={16} aria-hidden="true" />
                  {t("public.returning.privacy")}
                </p>
              </section>
            </div>
          )}

          {wizardStep === "done" && hasSignedCampaign && !returningSupporterDetected && (
            <div className="wizard-body done-card">
              {isGoudhanExperience ? (
                <>
                  <section
                    className="public-premium-success"
                    aria-labelledby="public-premium-success-heading"
                  >
                    <div className="public-success-mark" aria-hidden="true">
                      <CheckCircle2 size={32} />
                    </div>
                    <span className="eyebrow">{t("public.success.supportVerified")}</span>
                    <h3
                      id="public-premium-success-heading"
                      ref={stepHeadingRef}
                      tabIndex={-1}
                    >
                      {lastSignedSigner?.name
                        ? `${t("public.thankYou")}, ${lastSignedSigner.name}`
                        : t("public.thankYou")}
                    </h3>
                    {!prefersReducedMotion && (
                      <figure className="public-success-celebration-animation" aria-hidden="true">
                        <img
                          src="/brands/gau-samman/scene-1.gif"
                          alt=""
                          decoding="async"
                          draggable={false}
                        />
                      </figure>
                    )}
                    <p>{t("public.success.recorded")}</p>
                    <p>
                      {t("public.success.verifiedSupporterOf")} {displayCampaign.title}.
                    </p>
                    <strong>{t("public.success.partOfMovement")}</strong>
                    <dl className="public-success-facts">
                      {lastSignedSigner?.name && (
                        <div>
                          <dt>{t("public.success.supporterName")}</dt>
                          <dd>{lastSignedSigner.name}</dd>
                        </div>
                      )}
                      {lastSignedSigner?.id && (
                        <div>
                          <dt>{t("public.success.supporterId")}</dt>
                          <dd><code>{lastSignedSigner.id}</code></dd>
                        </div>
                      )}
                      <div>
                        <dt>{t("public.success.campaign")}</dt>
                        <dd>{displayCampaign.title}</dd>
                      </div>
                      <div>
                        <dt>{t("public.success.supporterCount")}</dt>
                        <dd>{metrics.total.toLocaleString()}</dd>
                      </div>
                      {configuredCampaignGoal !== null && (
                        <div>
                          <dt>{t("public.success.campaignProgress")}</dt>
                          <dd>{metrics.progress}%</dd>
                        </div>
                      )}
                    </dl>
                  </section>

                  <section className="public-celebration" aria-labelledby="public-celebration-heading">
                    <HeartHandshake size={26} aria-hidden="true" />
                    <div>
                      <h4 id="public-celebration-heading">{t("public.success.welcome")}</h4>
                      <p>{displayCampaign.thankYouMessage}</p>
                      <span>{t("goudhanCampaign.tagline")}</span>
                    </div>
                  </section>
                </>
              ) : (
                <>
                  <CheckCircle2 size={28} />
                  <h3 ref={stepHeadingRef} tabIndex={-1}>
                    {lastSignedSigner?.name
                      ? `${t("public.thankYou")}, ${lastSignedSigner.name}`
                      : t("public.thankYou")}
                  </h3>
                  <p>{copy.doneBody}</p>
                  <p>
                    {t("public.success.verifiedSupporterOf")} {displayCampaign.title}.
                  </p>
                </>
              )}

              <section className="public-post-sign-next" aria-labelledby="public-campaign-journey-heading">
                <div className="public-section-heading">
                  <span className="eyebrow">{t("public.success.journeyReadyTitle")}</span>
                  <h4 id="public-campaign-journey-heading">{t("public.success.journeyReadyHelp")}</h4>
                </div>
                {personalReferralCode ? (
                  <>
                    <a
                      className="primary-link-button"
                      href={`/r/${encodeURIComponent(personalReferralCode)}`}
                    >
                      <ArrowRight size={18} /> {t("public.success.viewJourney")}
                    </a>
                    <p>
                      {t("public.success.supporterCode")}
                      <br />
                      <code>{personalReferralCode}</code>
                    </p>
                  </>
                ) : null}
                <p>{t("public.success.returnLater")}</p>
              </section>

              {lastSignedSigner &&
                onSupporterAccountLinked &&
                (supporterAccountClaimGrant || linkedSupporterAccount) && (
                  <SupporterAccountClaimPanel
                    grant={supporterAccountClaimGrant}
                    linkedAccount={linkedSupporterAccount}
                    campaignId={campaign.id}
                    campaignSlug={campaign.slug}
                    campaignTitle={displayCampaign.title}
                    supporterId={lastSignedSigner.id}
                    supporterName={lastSignedSigner.name}
                    supporterEmail={lastSignedSigner.email}
                    onLinked={onSupporterAccountLinked}
                    copy={{
                      eyebrow: t("public.success.account.eyebrow"),
                      title: t("public.success.account.title"),
                      help: t("public.success.account.help"),
                      email: t("public.success.account.email"),
                      password: t("public.success.account.password"),
                      showPassword: t("public.success.account.showPassword"),
                      hidePassword: t("public.success.account.hidePassword"),
                      register: t("public.success.account.register"),
                      loginAndClaim: t("public.success.account.loginAndClaim"),
                      claim: t("public.success.account.claim"),
                      useAnotherAccount: t("public.success.account.useAnotherAccount"),
                      registrationSent: t("public.success.account.registrationSent"),
                      signedInAs: t("public.success.account.signedInAs"),
                      signingEmail: t("public.success.account.signingEmail"),
                      accountEmail: t("public.success.account.accountEmail"),
                      emailMismatch: t("public.success.account.emailMismatch"),
                      linkedTitle: t("public.success.account.linkedTitle"),
                      linkedHelp: t("public.success.account.linkedHelp"),
                      profileName: t("public.success.account.profileName"),
                      supporterId: t("public.success.account.supporterId"),
                      campaign: t("public.success.account.campaign"),
                      openProfile: t("public.success.account.openProfile"),
                      working: t("public.success.account.working"),
                      authFailed: t("public.success.account.authFailed"),
                      confirmationRequired: t("public.success.account.confirmationRequired"),
                      claimInvalid: t("public.success.account.claimInvalid"),
                      claimExpired: t("public.success.account.claimExpired"),
                      claimFailed: t("public.success.account.claimFailed"),
                      skip: t("public.success.account.skip"),
                      openingDashboard: t("public.success.account.openingDashboard"),
                      forgotPassword: t("account.login.forgotPassword"),
                      recoverySent: t("account.login.recoverySent"),
                      recoveryFailed: t("account.login.recoveryFailed")
                    }}
                  />
                )}

              <section className="public-post-sign-sharing" aria-label={t("public.shareThisCampaign")}>
                <div className="public-section-heading">
                  <span className="eyebrow">{t("public.success.shareMySupport")}</span>
                  <h4>{t("public.success.inviteOthers")}</h4>
                  <p>{t("public.success.personalLinkHelp")}</p>
                </div>
                <ReferralQrPreview
                  value={personalReferralUrl}
                  label={t("public.campaignQr")}
                  caption={displayCampaign.qrLabel}
                  compact
                />
                <code className="public-personal-referral-url">{personalReferralUrl}</code>
                <div className="public-post-sign-actions">
                  <a
                    className="secondary-link-button"
                    href={shareLinks.whatsapp}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackShareClick("whatsapp")}
                  >
                    <MessageCircle size={18} /> WhatsApp
                  </a>
                  <a
                    className="secondary-link-button"
                    href={shareLinks.facebook}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackShareClick("facebook")}
                  >
                    Facebook
                  </a>
                  <a
                    className="secondary-link-button"
                    href={shareLinks.x}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackShareClick("x")}
                  >
                    X
                  </a>
                  <a
                    className="secondary-link-button"
                    href={shareLinks.telegram}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => trackShareClick("telegram")}
                  >
                    Telegram
                  </a>
                  {nativeShareSupported && (
                    <button className="secondary-button" type="button" onClick={shareNatively}>
                      <Share2 size={18} /> {t("referrals.dashboard.nativeShare")}
                    </button>
                  )}
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => void copyReferralText(t("public.referralLink"), personalReferralUrl, "copy")}
                  >
                    <Copy size={18} /> {t("public.success.copyReferralLink")}
                  </button>
                  <button className="secondary-button" type="button" onClick={downloadActQr}>
                    <QrCode size={18} /> {t("public.campaignQr")}
                  </button>
                </div>
                {copiedReferral && <span className="public-share-status" role="status">{copiedReferral}</span>}
              </section>

              {isGoudhanExperience && personalReferralCode && (
                <a className="secondary-link-button public-supporter-profile-link" href={`/r/${encodeURIComponent(personalReferralCode)}`}>
                  <UserRound size={18} /> {t("goudhanCampaign.myProfile")}
                </a>
              )}

              {isGoudhanExperience &&
                onUploadSupporterPhoto &&
                !lastSignedSigner?.profilePhotoPath &&
                !photoPanelDismissed && (
                  <PublicSupporterPhoto
                    copy={experienceCopy.photo}
                    onUpload={async (file) => {
                      await onUploadSupporterPhoto(file);
                      setPhotoPanelDismissed(true);
                    }}
                    onSkip={() => setPhotoPanelDismissed(true)}
                  />
                )}

              {isGoudhanExperience && lastSignedSigner?.profilePhotoPath && (
                <p className="success-message" role="status">{t("goudhanCampaign.photoSaved")}</p>
              )}

              {isGoudhanExperience && onSubmitMovementRequest && (
                <section
                  className="public-movement-requests"
                  aria-labelledby="public-movement-requests-heading"
                >
                  <div className="public-section-heading">
                    <span className="eyebrow">{t("public.requests.getInvolved")}</span>
                    <h4 id="public-movement-requests-heading">
                      {t("public.requests.choosePath")}
                    </h4>
                    <p>{t("public.requests.reviewOnly")}</p>
                  </div>
                  <div className="public-involvement-options">
                    <article>
                      <UserRound size={20} />
                      <strong>{t("public.success.continueSupporter")}</strong>
                      <p>{t("public.success.continueSupporterHelp")}</p>
                      {personalReferralCode ? (
                        <a
                          className="secondary-link-button"
                          href={`/r/${encodeURIComponent(personalReferralCode)}`}
                        >
                          {t("goudhanCampaign.myProfile")}
                        </a>
                      ) : (
                        <span className="public-request-muted">
                          {t("public.success.supportRecorded")}
                        </span>
                      )}
                    </article>
                    <article>
                      <HeartHandshake size={20} />
                      <strong>{t("public.requests.volunteerTitle")}</strong>
                      <p>{t("public.requests.volunteerHelp")}</p>
                      <button
                        className="secondary-button"
                        type="button"
                        aria-expanded={postSignPanel === "volunteer"}
                        onClick={() => {
                          setMovementRequestError("");
                          setPostSignPanel((current) =>
                            current === "volunteer" ? "none" : "volunteer"
                          );
                        }}
                      >
                        {t("public.requests.applyVolunteer")}
                      </button>
                    </article>
                    <article>
                      <Users size={20} />
                      <strong>{t("public.requests.coordinatorTitle")}</strong>
                      <p>{t("public.requests.coordinatorHelp")}</p>
                      <button
                        className="secondary-button"
                        type="button"
                        aria-expanded={postSignPanel === "coordinator"}
                        onClick={() => {
                          setMovementRequestError("");
                          setPostSignPanel((current) =>
                            current === "coordinator" ? "none" : "coordinator"
                          );
                        }}
                      >
                        {t("public.requests.applyCoordinator")}
                      </button>
                    </article>
                  </div>

                  {savedMovementRequest && (
                    <div className="public-request-result success-message" role="status">
                      <CheckCircle2 size={20} />
                      <h5 ref={movementRequestResultRef} tabIndex={-1}>
                        {savedMovementRequest.requestType === "volunteer"
                          ? t("public.requests.volunteerSubmitted")
                          : t("public.requests.coordinatorSubmitted")}
                      </h5>
                      <span>
                        {t("public.requests.requestId")}: <code>{savedMovementRequest.id}</code>
                      </span>
                      <span>
                        {t("public.requests.currentStatus")}:{" "}
                        {t(`public.requests.status.${savedMovementRequest.status}`)}
                      </span>
                      {savedMovementRequest.requestType === "coordinator" && (
                        <>
                          <span>
                            {t("public.requests.preferredLevel")}:{" "}
                            {savedMovementRequest.preferredLevel
                              ? t(`public.requests.level.${savedMovementRequest.preferredLevel}`)
                              : t("public.requests.noMinimum")}
                          </span>
                          <span>
                            {t("public.requests.minimumLevel")}:{" "}
                            {savedMovementRequest.minimumAcceptableLevel
                              ? t(`public.requests.level.${savedMovementRequest.minimumAcceptableLevel}`)
                              : t("public.requests.noMinimum")}
                          </span>
                          <span>
                            {t("public.requests.geographicArea")}:{" "}
                            {formatParticipationRequestGeography(savedMovementRequest)}
                          </span>
                          {savedMovementRequest.preferredLevel && (
                            <p>
                              {t(`public.requests.responsibility.${savedMovementRequest.preferredLevel}`)}
                            </p>
                          )}
                        </>
                      )}
                      <p>{t("public.requests.pendingReview")}</p>
                    </div>
                  )}

                  {movementRequestError && (
                    <p className="error-message" role="alert">{movementRequestError}</p>
                  )}

                  {postSignPanel === "volunteer" && (
                    <div className="public-request-form" aria-labelledby="volunteer-request-heading">
                      <h5 id="volunteer-request-heading">{t("public.requests.volunteerForm")}</h5>
                      <Field label={t("public.requests.skills")}>
                        <input
                          value={volunteerSkills}
                          placeholder={t("public.requests.listPlaceholder")}
                          onChange={(event) => setVolunteerSkills(event.target.value)}
                        />
                      </Field>
                      <Field label={t("public.requests.interests")}>
                        <input
                          value={volunteerInterests}
                          placeholder={t("public.requests.listPlaceholder")}
                          onChange={(event) => setVolunteerInterests(event.target.value)}
                        />
                      </Field>
                      <Field label={t("public.requests.availability")}>
                        <input
                          value={volunteerAvailability}
                          onChange={(event) => setVolunteerAvailability(event.target.value)}
                        />
                      </Field>
                      <Field label={t("public.requests.preferredWorkingArea")}>
                        <input
                          value={volunteerWorkingArea}
                          onChange={(event) => setVolunteerWorkingArea(event.target.value)}
                        />
                      </Field>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={volunteerConsent}
                          onChange={(event) => setVolunteerConsent(event.target.checked)}
                        />
                        <span>
                          <strong>{t("public.required")}</strong>
                          {t("public.requests.consent")} {displayCampaign.consentText}
                        </span>
                      </label>
                      <button
                        className="primary-button"
                        type="button"
                        disabled={!volunteerConsent || submittingMovementRequest}
                        aria-busy={submittingMovementRequest}
                        onClick={() => void submitVolunteerMovementRequest()}
                      >
                        {submittingMovementRequest
                          ? t("public.requests.submitting")
                          : t("public.requests.submitVolunteer")}
                      </button>
                    </div>
                  )}

                  {postSignPanel === "coordinator" && (
                    <div className="public-request-form" aria-labelledby="coordinator-request-heading">
                      <h5 id="coordinator-request-heading">{t("public.requests.coordinatorForm")}</h5>
                      <Field label={t("public.requests.preferredLevel")}>
                        <select
                          value={coordinatorLevel}
                          onChange={(event) => {
                            const level = event.target.value as ParticipationRequestLevel;
                            setCoordinatorLevel(level);
                            if (
                              coordinatorMinimumLevel
                              && !getMinimumParticipationLevels(level).includes(coordinatorMinimumLevel)
                            ) {
                              setCoordinatorMinimumLevel("");
                            }
                          }}
                        >
                          {PARTICIPATION_REQUEST_LEVELS.map((level) => (
                            <option value={level} key={level}>
                              {t(`public.requests.level.${level}`)}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <p className="public-request-responsibility" role="status">
                        {t(`public.requests.responsibility.${coordinatorLevel}`)}
                      </p>
                      <Field label={t("public.requests.minimumLevel")}>
                        <select
                          value={coordinatorMinimumLevel}
                          onChange={(event) =>
                            setCoordinatorMinimumLevel(
                              event.target.value as ParticipationRequestLevel | ""
                            )
                          }
                        >
                          <option value="">{t("public.requests.noMinimum")}</option>
                          {minimumCoordinatorLevels.map((level) => (
                            <option value={level} key={level}>
                              {t(`public.requests.level.${level}`)}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <div className="public-request-geography">
                        <strong>{t("public.requests.geographicArea")}</strong>
                        <IndiaLocationFields
                          idPrefix="public-coordinator-request"
                          values={coordinatorLocation}
                          onChange={(values) => {
                            setCoordinatorLocation(values);
                            setCoordinatorLocationReference(createUnverifiedLocationReference(
                              { ...values, ward: coordinatorWard },
                              "public_coordinator_manual"
                            ));
                          }}
                          locationOverrides={locationOverrides}
                          locationDeletions={locationDeletions}
                          requiredFields={coordinatorRequiredFields}
                          labelOverrides={copy.locationLabels}
                          customLocations={signerLocationCatalog}
                          catalogStatus={publicCampaignLocationCatalog.status}
                          onPinObservation={(values, postalCode) => {
                            setCoordinatorLocation(values);
                            setCoordinatorLocationReference(createObservedLocationReference(
                              { ...values, ward: coordinatorWard },
                              "public_coordinator_pin",
                              [{ kind: "pin", valueSnapshot: postalCode }]
                            ));
                          }}
                        />
                        <PublicCampaignCanonicalLocationDisplay
                          campaignSlug={campaign.slug}
                          values={{ ...coordinatorLocation, country: "India" }}
                          campaignPolicy={signerLocationCatalog}
                          transport={invokePublicCampaignLocationCatalog}
                          title={experienceCopy.structuredLocationTitle}
                          help={experienceCopy.structuredLocationHelp}
                          labels={locationLabels}
                          unavailableMessage={t("public.canonicalLocationUnavailable")}
                          onConfirmCanonicalReference={setCoordinatorLocationReference}
                        />
                        {coordinatorLevel === "ward" && (
                          <Field label={`${t("public.requests.villageWard")} *`}>
                            <input
                              required
                              value={coordinatorWard}
                              onChange={(event) => {
                                setCoordinatorWard(event.target.value);
                                setCoordinatorLocationReference(createUnverifiedLocationReference(
                                  { ...coordinatorLocation, ward: event.target.value },
                                  "public_coordinator_manual"
                                ));
                              }}
                            />
                          </Field>
                        )}
                      </div>
                      <Field label={t("public.requests.experience")}>
                        <textarea
                          value={coordinatorExperience}
                          onChange={(event) => setCoordinatorExperience(event.target.value)}
                        />
                      </Field>
                      <Field label={t("public.requests.motivation")}>
                        <textarea
                          value={coordinatorMotivation}
                          onChange={(event) => setCoordinatorMotivation(event.target.value)}
                        />
                      </Field>
                      <Field label={t("public.requests.availability")}>
                        <input
                          value={coordinatorAvailability}
                          onChange={(event) => setCoordinatorAvailability(event.target.value)}
                        />
                      </Field>
                      <label className="check-row">
                        <input
                          type="checkbox"
                          checked={coordinatorConsent}
                          onChange={(event) => setCoordinatorConsent(event.target.checked)}
                        />
                        <span>
                          <strong>{t("public.required")}</strong>
                          {t("public.requests.consent")} {displayCampaign.consentText}
                        </span>
                      </label>
                      {!coordinatorLocationReady && (
                        <p className="public-validation-hint">
                          {t("public.requests.completeGeography")}
                        </p>
                      )}
                      <button
                        className="primary-button"
                        type="button"
                        disabled={
                          !coordinatorConsent
                          || !coordinatorLocationReady
                          || submittingMovementRequest
                        }
                        aria-busy={submittingMovementRequest}
                        onClick={() => void submitCoordinatorMovementRequest()}
                      >
                        {submittingMovementRequest
                          ? t("public.requests.submitting")
                          : t("public.requests.submitCoordinator")}
                      </button>
                    </div>
                  )}
                </section>
              )}

              {isGoudhanExperience
                && (movementRequestsLoading || movementRequestsError || savedMovementRequests.length > 0)
                && (
                <section
                  className="public-request-tracker"
                  aria-labelledby="public-request-tracker-heading"
                >
                  <div className="public-section-heading">
                    <div>
                      <span className="eyebrow">{t("public.success.trackRequest")}</span>
                      <h4 id="public-request-tracker-heading">
                        {t("public.success.myRequests")}
                      </h4>
                    </div>
                    {onRefreshMovementRequests && (
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={movementRequestsLoading}
                        aria-busy={movementRequestsLoading}
                        onClick={() => void onRefreshMovementRequests()}
                      >
                        {t("public.success.refreshRequests")}
                      </button>
                    )}
                  </div>
                  {movementRequestsLoading && (
                    <p className="public-request-loading" role="status" aria-live="polite">
                      {t("public.success.loadingRequests")}
                    </p>
                  )}
                  {movementRequestsError && !movementRequestsLoading && (
                    <p className="error-message" role="alert">
                      {movementRequestsError === "otp_verification_required"
                        ? t("public.success.requestReadVerificationRequired")
                        : t("public.success.requestReadFailed")}
                    </p>
                  )}
                  <div className="public-request-tracker-list">
                    {savedMovementRequests.map((request) => {
                      return (
                        <article key={request.id} className="public-request-tracker-card">
                          <div>
                            <strong>
                              {request.requestType === "volunteer"
                                ? t("public.requests.volunteerTitle")
                                : t("public.requests.coordinatorTitle")}
                            </strong>
                            <span className="status-pill" data-status={request.status}>
                              {t(`public.requests.status.${request.status}`)}
                            </span>
                          </div>
                          <dl>
                            <div>
                              <dt>{t("public.requests.requestId")}</dt>
                              <dd><code>{request.id}</code></dd>
                            </div>
                            <div>
                              <dt>{t("public.success.requestType")}</dt>
                              <dd>
                                {request.requestType === "volunteer"
                                  ? t("public.requests.volunteerTitle")
                                  : t("public.requests.coordinatorTitle")}
                              </dd>
                            </div>
                            <div>
                              <dt>{t("public.success.submittedTime")}</dt>
                              <dd>{new Date(request.submittedAt).toLocaleString(requestDateLocale)}</dd>
                            </div>
                            <div>
                              <dt>{t("public.success.campaign")}</dt>
                              <dd>{request.campaign.title}</dd>
                            </div>
                            <div>
                              <dt>{t("public.success.currentStage")}</dt>
                              <dd>{t(`public.success.stage.${request.currentStage}`)}</dd>
                            </div>
                            <div>
                              <dt>{t("public.success.lastUpdated")}</dt>
                              <dd>{new Date(request.updatedAt).toLocaleString(requestDateLocale)}</dd>
                            </div>
                            {request.requestType === "coordinator" && request.preferredLevel && (
                              <>
                                <div>
                                  <dt>{t("public.requests.preferredLevel")}</dt>
                                  <dd>{t(`public.requests.level.${request.preferredLevel}`)}</dd>
                                </div>
                                <div>
                                  <dt>{t("public.requests.minimumLevel")}</dt>
                                  <dd>
                                    {request.minimumAcceptableLevel
                                      ? t(`public.requests.level.${request.minimumAcceptableLevel}`)
                                      : t("public.requests.noMinimum")}
                                  </dd>
                                </div>
                                <div>
                                  <dt>{t("public.requests.geographicArea")}</dt>
                                  <dd>{formatParticipationRequestGeography(request)}</dd>
                                </div>
                              </>
                            )}
                          </dl>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {isGoudhanExperience && (
                <section className="public-movement-dashboard-entry">
                  <button
                    className="secondary-button"
                    type="button"
                    aria-expanded={showMovementDashboard}
                    aria-controls="public-movement-dashboard"
                    onClick={() => setShowMovementDashboard((current) => !current)}
                  >
                    <UserRound size={18} /> {t("public.success.movementDashboard")}
                  </button>
                  {showMovementDashboard && (
                    <div
                      id="public-movement-dashboard"
                      className="public-movement-dashboard"
                      aria-label={t("public.success.movementDashboard")}
                    >
                      <article>
                        <CheckCircle2 size={20} />
                        <strong>{t("public.success.mySupport")}</strong>
                        <span>{displayCampaign.title}</span>
                        {lastSignedSigner?.id && <code>{lastSignedSigner.id}</code>}
                      </article>
                      <article>
                        <ClipboardList size={20} />
                        <strong>{t("public.success.myRequests")}</strong>
                        <span>
                          {movementRequestsLoading
                            ? t("public.success.loadingRequests")
                            : savedMovementRequests.length > 0
                            ? String(savedMovementRequests.length)
                            : t("public.success.noRequests")}
                        </span>
                        {movementRequestsError && !movementRequestsLoading && (
                          <span className="error-message" role="alert">
                            {movementRequestsError === "otp_verification_required"
                              ? t("public.success.requestReadVerificationRequired")
                              : t("public.success.requestReadFailed")}
                          </span>
                        )}
                        {onRefreshMovementRequests && (
                          <button
                            className="secondary-button"
                            type="button"
                            disabled={movementRequestsLoading}
                            onClick={() => void onRefreshMovementRequests()}
                          >
                            {t("public.success.refreshRequests")}
                          </button>
                        )}
                      </article>
                      <article>
                        <QrCode size={20} />
                        <strong>{t("public.success.myReferralLink")}</strong>
                        <code>{personalReferralUrl}</code>
                        <button
                          className="secondary-button"
                          type="button"
                          onClick={() =>
                            void copyReferralText(
                              t("public.referralLink"),
                              personalReferralUrl,
                              "copy"
                            )
                          }
                        >
                          <Copy size={16} /> {t("public.copyLink")}
                        </button>
                      </article>
                      <article>
                        <Share2 size={20} />
                        <strong>{t("public.success.mySharedLinks")}</strong>
                        <div className="public-dashboard-share-links">
                          <a href={shareLinks.whatsapp} target="_blank" rel="noreferrer" onClick={() => trackShareClick("whatsapp")}>WhatsApp</a>
                          <a href={shareLinks.facebook} target="_blank" rel="noreferrer" onClick={() => trackShareClick("facebook")}>Facebook</a>
                          <a href={shareLinks.x} target="_blank" rel="noreferrer" onClick={() => trackShareClick("x")}>X</a>
                          <a href={shareLinks.telegram} target="_blank" rel="noreferrer" onClick={() => trackShareClick("telegram")}>Telegram</a>
                        </div>
                      </article>
                    </div>
                  )}
                </section>
              )}

              {(!isGoudhanExperience || !onSubmitMovementRequest) && (
                <button
                  className="secondary-button public-coordinator-action"
                  type="button"
                  onClick={() => setPostSignPanel((current) => current === "coordinator" ? "none" : "coordinator")}
                >
                  <Users size={18} /> {experienceCopy.becomeCoordinator}
                </button>
              )}

              {(!isGoudhanExperience || !onSubmitMovementRequest) && postSignPanel === "coordinator" && (
                <div className="public-coordinator-handoff">
                  <h4>{experienceCopy.helpOrganise}</h4>
                  <p>{experienceCopy.coordinatorHandoff}</p>
                  {coordinatorLearnMore && <p>{experienceCopy.coordinatorLearn}</p>}
                  <div className="button-row">
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => setCoordinatorLearnMore((value) => !value)}
                    >
                      {experienceCopy.learnMore}
                    </button>
                    {onSubmitCoordinatorApplication ? (
                      <button
                        className="primary-button"
                        type="button"
                        disabled={lastSignedSigner?.coordinatorApplication?.status === "Pending Approval"}
                        onClick={() => void onSubmitCoordinatorApplication()}
                      >
                        <Mail size={18} /> {
                          lastSignedSigner?.coordinatorApplication?.status === "Pending Approval"
                            ? experienceCopy.coordinatorPending
                            : experienceCopy.coordinatorContact
                        }
                      </button>
                    ) : (
                      <a
                        className="primary-link-button"
                        href={`mailto:${campaign.adminEmail}?subject=${encodeURIComponent(
                          `${experienceCopy.becomeCoordinator}: ${displayCampaign.title}`
                        )}&body=${encodeURIComponent(
                          t("goudhanCampaign.coordinatorRequestBody")
                        )}`}
                      >
                        <Mail size={18} /> {experienceCopy.coordinatorContact}
                      </a>
                    )}
                  </div>
                </div>
              )}
              {campaign.donationEnabled && <DonationCard campaign={campaign} compact />}
            </div>
          )}

          {displayPublicMessage && (
            <p
              ref={publicMessageRef}
              tabIndex={publicMessageIsError ? -1 : undefined}
              className={publicMessageIsError ? "error-message" : "success-message"}
              role={publicMessageIsError ? "alert" : "status"}
              aria-live={publicMessageIsError ? "assertive" : "polite"}
            >
              {displayPublicMessage}
              {publicMessage === "existing_supporter_duplicate" && (
                <>
                  {" "}
                  <a
                    className="primary-link-button"
                    href={shareLinks.whatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackShareClick("whatsapp")}
                  >
                    <Share2 size={16} /> {t("public.shareCampaign")}
                  </a>
                </>
              )}
            </p>
          )}
        </form>
        </>
        )}
        {premiumPresentation && !neutralSubmissionReceived && !hasSignedCampaign && !ownedCampaignSignature && (
          <div className="public-mobile-trust-progress">
            <div className="public-mobile-trust-row">
              <span><LockKeyhole size={16} /> {presentationCopy?.verifiedParticipation}</span>
              <span><ShieldCheck size={16} /> {presentationCopy?.privacyRespect}</span>
              <span><BadgeCheck size={16} /> {presentationCopy?.transparentCampaign}</span>
              <span><Users size={16} /> {presentationCopy?.publicCollaboration}</span>
            </div>
            {premiumVisibleMetrics.length > 0 && (
              <div className="public-campaign-v2-metrics" aria-label={t("public.supporterCount")}>
                {premiumVisibleMetrics.map((metric) => (
                  <div className="public-campaign-v2-metric" key={`mobile-${metric.key}`}>
                    <span>{metric.label}</span>
                    <strong>{metric.value.toLocaleString()}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {presentationCopy && (
          <p className="public-premium-privacy-footer">
            <LockKeyhole size={14} /> {presentationCopy.privacyFooter}
          </p>
        )}
        {!neutralSubmissionReceived && !hasSignedCampaign && !ownedCampaignSignature && (
          <div className="public-sign-share-tools" aria-label={t("public.shareThisCampaign")}>
            <ReferralQrPreview value={personalReferralUrl} label={t("public.campaignQr")} caption={displayCampaign.qrLabel} compact />
            <div>
              {nativeShareSupported && (
                <button className="secondary-button" type="button" onClick={shareNatively}>
                  <Share2 size={17} /> {t("public.share")}
                </button>
              )}
              <a className="secondary-link-button" href={shareLinks.whatsapp} target="_blank" rel="noreferrer" onClick={() => trackShareClick("whatsapp")}>
                WhatsApp
              </a>
              <button
                className="secondary-button"
                type="button"
                onClick={() => void copyReferralText(t("public.campaignLink"), personalReferralUrl, "copy")}
              >
                <Copy size={17} /> {t("public.copyLink")}
              </button>
            </div>
            {copiedReferral && <span className="public-share-status" role="status">{copiedReferral}</span>}
          </div>
        )}
      </Panel>
      </div>

      {!neutralSubmissionReceived && !hasSignedCampaign && !ownedCampaignSignature && (
        <a className="sticky-support-button" href="#public-sign-form" onClick={() => setParticipationMode("support")}>
          <CheckCircle2 size={18} />{" "}
          {isGaumataCampaignExperience
            ? t("goudhanCampaign.joinMovement")
            : t("public.supportCampaign")}
        </a>
      )}
    </section>
    </>
  );
}
