import type { PaperSupporterActivationClaimResult } from "./backend.ts";

export type PaperActivationLocale = "en" | "hi" | "or";

export interface PaperActivationLocaleCopy {
  claiming: string;
  conflict: string;
  expiredOrInvalid: string;
  unverified: string;
  failed: string;
  retryButton: string;
  switchAccountHint: string;
}

export const PAPER_ACTIVATION_LOCALE_COPY: Record<PaperActivationLocale, PaperActivationLocaleCopy> = {
  en: {
    claiming: "Verifying account ownership and linking your approved paper support...",
    conflict: "Your paper support could not be activated because it belongs to a different VoiceUp account.",
    expiredOrInvalid: "This paper activation link is invalid, expired, or has already been claimed.",
    unverified: "Account ownership could not be verified yet. Please retry or sign in with the matching account.",
    failed: "We could not complete your supporter activation right now. Please retry without re-signing.",
    retryButton: "Retry activation claim",
    switchAccountHint: "If you signed in with a different email or phone number, use another account."
  },
  hi: {
    claiming: "खाते के स्वामित्व की पुष्टि की जा रही है और आपका स्वीकृत कागज़ी समर्थन जोड़ा जा रहा है...",
    conflict: "आपका कागज़ी समर्थन सक्रिय नहीं किया जा सका क्योंकि यह किसी अन्य VoiceUp खाते से जुड़ा है।",
    expiredOrInvalid: "यह कागज़ी सक्रियण लिंक अमान्य है, समाप्त हो चुका है, या पहले ही किसी अन्य खाते द्वारा दावा किया जा चुका है।",
    unverified: "खाते के स्वामित्व की पुष्टि अभी नहीं हो सकी। कृपया पुनः प्रयास करें या सही खाते से साइन इन करें।",
    failed: "अभी आपका समर्थक सक्रियण पूरा नहीं हो सका। कृपया बिना दोबारा हस्ताक्षर किए पुनः प्रयास करें।",
    retryButton: "सक्रियण पुनः प्रयास करें",
    switchAccountHint: "यदि आप किसी अन्य ईमेल या फ़ोन नंबर से साइन इन हैं, तो दूसरा खाता चुनें।"
  },
  or: {
    claiming: "ଆକାଉଣ୍ଟ ମାଲିକାନା ଯାଞ୍ଚ କରି ଆପଣଙ୍କ ଅନୁମୋଦିତ କାଗଜ ସମର୍ଥନ ଯୋଡ଼ାଯାଉଛି...",
    conflict: "ଆପଣଙ୍କ କାଗଜ ସମର୍ଥନ ସକ୍ରିୟ ହୋଇପାରିଲା ନାହିଁ କାରଣ ଏହା ଅନ୍ୟ ଏକ VoiceUp ଆକାଉଣ୍ଟ ସହ ଯୋଡ଼ା ଅଛି।",
    expiredOrInvalid: "ଏହି କାଗଜ ସକ୍ରିୟକରଣ ଲିଙ୍କ୍ ଅବୈଧ, ସମାପ୍ତ କିମ୍ବା ପୂର୍ବରୁ ଦାବି ହୋଇସାରିଛି।",
    unverified: "ଆକାଉଣ୍ଟ ମାଲିକାନା ଏପର୍ଯ୍ୟନ୍ତ ଯାଞ୍ଚ ହୋଇପାରିଲା ନାହିଁ। ଦୟାକରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ କିମ୍ବା ସଠିକ୍ ଆକାଉଣ୍ଟରେ ସାଇନ୍ ଇନ୍ କରନ୍ତୁ।",
    failed: "ଏବେ ସମର୍ଥକ ସକ୍ରିୟକରଣ ସମ୍ପୂର୍ଣ୍ଣ ହୋଇପାରିଲା ନାହିଁ। ଦୟାକରି ପୁଣି ସାଇନ୍ ନକରି ପୁନଃଚେଷ୍ଟା କରନ୍ତୁ।",
    retryButton: "ସକ୍ରିୟକରଣ ପୁନଃଚେଷ୍ଟା କରନ୍ତୁ",
    switchAccountHint: "ଯଦି ଆପଣ ଅନ୍ୟ ଇମେଲ୍ କିମ୍ବା ଫୋନ୍ ନମ୍ବରରେ ସାଇନ୍ ଇନ୍ କରିଛନ୍ତି, ଅନ୍ୟ ଆକାଉଣ୍ଟ ବ୍ୟବହାର କରନ୍ତୁ।"
  }
};

export interface PaperActivationClaimOutcome {
  ok: boolean;
  navigatedTo?: string;
  supporterId?: string;
  alreadyLinked?: boolean;
  errorCode?: string;
  errorMessage?: string;
  retryable?: boolean;
}

export function normalizePaperActivationLocale(lang?: string | null): PaperActivationLocale {
  const code = (lang ?? "en").trim().toLowerCase();
  if (code.startsWith("hi")) return "hi";
  if (code.startsWith("or")) return "or";
  return "en";
}

export function classifyPaperActivationFailureMessage(
  rawMessage: string | undefined,
  lang?: string | null
): { errorCode: string; errorMessage: string; retryable: boolean } {
  const locale = normalizePaperActivationLocale(lang);
  const copy = PAPER_ACTIVATION_LOCALE_COPY[locale];
  const normalized = (rawMessage ?? "").trim().toLowerCase();
  if (
    normalized.includes("conflict")
    || normalized.includes("different")
    || normalized.includes("another account")
    || normalized.includes("ownership")
  ) {
    return {
      errorCode: "supporter_ownership_conflict",
      errorMessage: copy.conflict,
      retryable: false
    };
  }
  if (
    normalized.includes("invalid")
    || normalized.includes("expired")
    || normalized.includes("already claimed")
    || normalized.includes("not found")
    || normalized.includes("revoked")
  ) {
    return {
      errorCode: "activation_grant_invalid",
      errorMessage: copy.expiredOrInvalid,
      retryable: false
    };
  }
  if (normalized.includes("unverified") || normalized.includes("persistence")) {
    return {
      errorCode: "ownership_unverified",
      errorMessage: copy.unverified,
      retryable: true
    };
  }
  return {
    errorCode: "activation_claim_failed",
    errorMessage: copy.failed,
    retryable: true
  };
}

/** Removes any query string/fragment so a one-time token never reappears in a URL after claiming. */
export function stripPaperActivationTokenFromPath(path: string): string {
  const cut = path.search(/[?#]/);
  return cut === -1 ? path : path.slice(0, cut);
}

/** Removes the `confirm` parameter from the visible browser URL without reloading. Safe no-op without history. */
export function scrubPaperActivationTokenFromBrowserUrl(win: { location: { href: string }; history?: { replaceState: (d: unknown, t: string, u: string) => void } } | undefined = typeof window === "undefined" ? undefined : window): boolean {
  if (!win?.history) return false;
  const url = new URL(win.location.href);
  if (!url.searchParams.has("confirm")) return false;
  url.searchParams.delete("confirm");
  win.history.replaceState(null, "", url.pathname + url.search + url.hash);
  return true;
}

export async function executePaperActivationClaimFlow(options: {
  activationToken: string;
  campaignPath: string;
  claimFn: (token: string) => Promise<PaperSupporterActivationClaimResult>;
  onNavigate: (path: string) => void;
  afterClaim?: () => Promise<void>;
  language?: string | null;
}): Promise<PaperActivationClaimOutcome> {
  const locale = normalizePaperActivationLocale(options.language);
  const copy = PAPER_ACTIVATION_LOCALE_COPY[locale];
  const token = options.activationToken.trim();
  if (!token) {
    return {
      ok: false,
      errorCode: "activation_token_missing",
      errorMessage: copy.expiredOrInvalid,
      retryable: false
    };
  }

  try {
    const result = await options.claimFn(token);
    const requiresReSigning = Boolean((result as { requiresReSigning?: unknown }).requiresReSigning);
    if (!result || result.claimed !== true || !result.supporterId || requiresReSigning) {
      return {
        ok: false,
        errorCode: "ownership_claim_not_confirmed",
        errorMessage: copy.unverified,
        retryable: true
      };
    }

    if (options.afterClaim) await options.afterClaim();
    const safePath = stripPaperActivationTokenFromPath(options.campaignPath);
    options.onNavigate(safePath);
    return {
      ok: true,
      navigatedTo: safePath,
      supporterId: result.supporterId,
      alreadyLinked: Boolean(result.alreadyLinked)
    };
  } catch (error) {
    const classified = classifyPaperActivationFailureMessage(
      error instanceof Error ? error.message : String(error ?? ""),
      locale
    );
    return {
      ok: false,
      ...classified
    };
  }
}

/** Best-effort retry of server-owned paper rewards after an authenticated claim.
 * The response is a processed count, not proof that points or certificates were issued. */
export async function ensurePaperClaimRewards(client: { rpc: (name: string) => PromiseLike<{ error: unknown | null }> }): Promise<boolean> {
  try {
    const { error } = await client.rpc("voiceup_fc_paper_ensure_my_rewards_v1");
    return !error;
  } catch {
    return false;
  }
}
