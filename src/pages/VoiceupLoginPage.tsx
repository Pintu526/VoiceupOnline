import { SupportContactLine } from "../support/SupportContact";
import { VoiceUpMark } from "../components/VoiceUpMark";
import { EmailCodePasswordRecovery } from "../components/EmailCodePasswordRecovery";
import { SupporterEnrollmentForm } from "../components/SupporterEnrollmentForm";
import { readSupporterEnrollmentContinuation } from "../supporterEnrollmentContinuation.ts";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRight, BriefcaseBusiness, KeyRound, LockKeyhole, Mail, Megaphone, Moon, ShieldCheck, Sun, UserPlus } from "lucide-react";
import { LanguageSwitcher } from "../i18n";
import "./site/signIn.css";
import { useTranslation } from "../i18n/useTranslation";
import { PasswordField } from "../ui/PasswordField";
import {
  getCurrentSupporterIdentity,
  getSupporterAuthClient,
  getUniversalSupporterEnrollmentStatus,
  loginSupporterWithIdentifier,
  logoutSupporter,
  requestSupporterIdentifierOtp,
  requestSupporterMobilePasswordRecovery,
  requestSupporterPasswordRecovery,
  SupporterAuthError,
  verifySupporterIdentifierOtp,
  type SupporterIdentity
} from "../supporterAuth.ts";
import {
  AccountAccessError,
  getAuthorizedDestinations,
  getDestinationWorkspaceSelection,
  loadVoiceupAccessManifest,
  loadAccountEntryAccessManifest,
  resolveCampaignSupporterDestination,
  selectVoiceupWorkspace,
  writeUnifiedLoginHandoff,
  type AccessDestination,
  type VoiceupAccessManifest
} from "../accountAccess.ts";
import {
  executePaperActivationClaimFlow,
  ensurePaperClaimRewards,
  scrubPaperActivationTokenFromBrowserUrl,
  normalizePaperActivationLocale,
  PAPER_ACTIVATION_LOCALE_COPY
} from "../paperActivationClaim.ts";
import { getCampaignLoginPath, getCampaignPublicPath, readCampaignAuthContext, readPaperActivationTokenFromSearch } from "../campaignAuthContext.ts";
import { engineReturn } from "../engine/platform/signIn.ts";
import { claimPaperSupporterActivation } from "../backend.ts";
import { DependentAccountRegistration } from "../components/DependentAccountRegistration";

type LoginMode = "sign_in" | "register";
type SignInMethod = "password" | "email_otp";

function safeLoginMessageKey(error: unknown): string {
  if (error instanceof SupporterAuthError) {
    if (error.code === "supporter_email_not_confirmed") return "account.login.confirmEmail";
    if (error.code === "supporter_email_confirmation_not_enforced") return "account.login.configurationError";
    if (error.code === "supporter_registration_failed") return "account.login.registrationFailed";
    if (error.code === "supporter_otp_request_failed") return "account.login.otpRequestFailed";
    if (error.code === "supporter_otp_verification_failed") return "account.login.otpVerificationFailed";
  }
  if (error instanceof AccountAccessError) {
    if (error.code === "email_confirmation_required") return "account.login.confirmEmail";
    return "account.login.accessUnavailable";
  }
  return "account.login.failed";
}

function safeLoginMessage(error: unknown, t: (key: string) => string): string {
  return t(safeLoginMessageKey(error));
}

export function VoiceupLoginPage({ theme, onToggleTheme }: { theme?: "light" | "dark"; onToggleTheme?: () => void } = {}) {
  const { t, language } = useTranslation();
  const campaignContext = useMemo(() => readCampaignAuthContext(window.location.search), []);
  const dependentInvitation = useMemo(() => new URLSearchParams(window.location.search).get("dependent_invitation")?.trim() ?? "", []);
  const paperActivationToken = useMemo(() => readPaperActivationTokenFromSearch(window.location.search), []);
  const returnPath = campaignContext ? getCampaignLoginPath(campaignContext) : "/login";
  const campaignPath = campaignContext ? getCampaignPublicPath(campaignContext) : "/";
  const [mode, setMode] = useState<LoginMode>("sign_in");
  const [signInMethod, setSignInMethod] = useState<SignInMethod>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [resume, setResume] = useState<{ identity: SupporterIdentity; fresh: boolean }>();
  const [recovering, setRecovering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [messageKey, setMessageKey] = useState("");
  const [isError, setIsError] = useState(false);

  function showLocalizedMessage(key: string) {
    setMessageKey(key);
    setMessage(t(key));
  }

  function clearMessage() {
    setMessageKey("");
    setMessage("");
  }

  const displayMessage = messageKey ? t(messageKey) : message;
  const [authenticatedManifest, setAuthenticatedManifest] = useState<VoiceupAccessManifest | null>(null);
  const [campaignAccessMissing, setCampaignAccessMissing] = useState(false);
  const [paperActivationClaimError, setPaperActivationClaimError] = useState("");
  const [paperActivationRetryable, setPaperActivationRetryable] = useState(false);
  const [claimingPaperActivation, setClaimingPaperActivation] = useState(false);
  const paperClaimInFlight = useRef(false);
  const [paperActivationPendingSubject, setPaperActivationPendingSubject] = useState("");

  function openDestination(manifest: VoiceupAccessManifest, destination: AccessDestination) {
    const workspaceSelection = getDestinationWorkspaceSelection(destination);
    if (workspaceSelection) selectVoiceupWorkspace(workspaceSelection);
    writeUnifiedLoginHandoff(manifest, destination);
    if (destination.kind === "supporter") {
      // With noopener, window.open may return null even when the tab opens.
      // Do not treat that return value as evidence of a blocked popup.
      window.open(destination.path, "_blank", "noopener,noreferrer");
      setIsError(false);
      setMessage(t("phase3.authDashboardTab"));
      return;
    }
    window.location.assign(destination.path);
  }

  async function claimAndRoutePaperActivation(subject = "") {
    if (!campaignContext || !paperActivationToken || paperClaimInFlight.current) return;
    paperClaimInFlight.current = true;
    setClaimingPaperActivation(true);
    setPaperActivationClaimError("");
    setPaperActivationRetryable(false);
    setPaperActivationPendingSubject(subject);
    setBusy(true);
    setIsError(false);
    setMessage(PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].claiming);
    try {
      const expectedIdentity = await getCurrentSupporterIdentity();
      if (!expectedIdentity) throw new Error("authentication_required");
      const outcome = await executePaperActivationClaimFlow({
        activationToken: paperActivationToken,
        campaignPath: getCampaignPublicPath(campaignContext),
        claimFn: claimPaperSupporterActivation,
        afterClaim: async () => {
          if ((await getCurrentSupporterIdentity())?.id !== expectedIdentity.id) throw new Error("authentication_required");
          await ensurePaperClaimRewards(getSupporterAuthClient());
          if ((await getCurrentSupporterIdentity())?.id !== expectedIdentity.id) throw new Error("authentication_required");
        },
        onNavigate: (path) => window.location.assign(path),
        language
      });
      if (!outcome.ok) {
        const errMsg = outcome.errorMessage || PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].failed;
        setPaperActivationClaimError(errMsg);
        setPaperActivationRetryable(Boolean(outcome.retryable));
        setIsError(true);
        setMessage(errMsg);
      }
    } catch {
      setPaperActivationClaimError(PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].failed);
      setPaperActivationRetryable(true);
    } finally {
      paperClaimInFlight.current = false;
      setClaimingPaperActivation(false);
      setBusy(false);
    }
  }

  function routeAuthenticatedManifest(manifest: VoiceupAccessManifest) {
    if (campaignContext && paperActivationToken) {
      void claimAndRoutePaperActivation(email.trim());
      return;
    }
    if (campaignContext) {
      const campaignDestination = resolveCampaignSupporterDestination(manifest, campaignContext);
      if (campaignDestination) {
        setMessage(t("account.login.campaignAccessFound"));
        openDestination(manifest, campaignDestination);
        return;
      }
      setAuthenticatedManifest(manifest);
      setCampaignAccessMissing(true);
      setIsError(false);
      setMessage(t("account.login.noCampaignAccess"));
      return;
    }

    const supporterDestination = getAuthorizedDestinations(manifest)
      .find((destination) => destination.kind === "supporter");
    if (supporterDestination) {
      openDestination(manifest, supporterDestination);
      return;
    }
    // A supporter entry point never silently chooses an admin/workspace role.
    // Server-authorized alternatives remain available for explicit selection.
    setAuthenticatedManifest(manifest);
    setCampaignAccessMissing(true);
    setIsError(!manifest.hasAuthorizedAccess);
    setMessage(t(manifest.hasAuthorizedAccess ? "account.login.chooseDestination" : "account.login.noAccess"));
  }

  // Somebody who came from a VoiceUp Engine page goes back to it. Only plain /engine/ addresses of this site are accepted.
  function continueAfterSignIn(manifest: VoiceupAccessManifest) {
    const enginePath = campaignContext ? null : engineReturn(window.location.search);
    if (enginePath) window.location.assign(enginePath);
    else routeAuthenticatedManifest(manifest);
  }

  async function finishAuthentication(expected: SupporterIdentity, isCurrent = () => true) {
    if (!isCurrent()) return;
    if (expected.dependentAccount) {
      const current = await getCurrentSupporterIdentity();
      if (!isCurrent()) return;
      if (current?.id !== expected.id) {
        throw new AccountAccessError("authentication_required");
      }
      if (campaignContext && paperActivationToken) {
        await claimAndRoutePaperActivation(expected.email || expected.phone || "");
        return;
      }
      window.location.assign(campaignContext ? campaignPath : "/account");
      return;
    }
    setMessage(t("account.login.checking"));
    const manifest = await (campaignContext ? loadVoiceupAccessManifest() : loadAccountEntryAccessManifest());
    const current = await getCurrentSupporterIdentity();
    if (!isCurrent()) return;
    if (manifest.user.id !== expected.id || current?.id !== expected.id) {
      throw new AccountAccessError("authentication_required");
    }
    continueAfterSignIn(manifest);
  }

  async function resumeEnrollment(identity: SupporterIdentity) {
    const fresh = await getUniversalSupporterEnrollmentStatus(identity.id).then(
      status => status === "password_required", () => false
    );
    if ((await getCurrentSupporterIdentity())?.id !== identity.id) {
      throw new AccountAccessError("authentication_required");
    }
    return { identity, fresh };
  }

  useEffect(() => {
    // An invitation is an explicit registration journey, including on a shared
    // device already signed in as the referrer. Never replace it with auto-resume.
    if (dependentInvitation) return;
    let active = true;
    void (async () => {
      try {
        const identity = await getCurrentSupporterIdentity();
        if (!active || !identity) return;
        setEmail(identity.primaryIdentifier ?? identity.email ?? identity.phone ?? "");
        setBusy(true);
        if (identity.dependentAccount) {
          await finishAuthentication(identity, () => active);
          return;
        }
        if (identity.passwordEnrollmentPending || readSupporterEnrollmentContinuation(identity.id)?.authUserId === identity.id) {
          const resumed = await resumeEnrollment(identity);
          if (active) { setResume(resumed); setMode("register"); }
          return;
        }
        const manifest = await (campaignContext ? loadVoiceupAccessManifest() : loadAccountEntryAccessManifest());
        const current = await getCurrentSupporterIdentity();
        if (active && manifest.user.id === identity.id && current?.id === identity.id) continueAfterSignIn(manifest);
      } catch {
        // An absent or expired session leaves the normal sign-in form available.
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => { active = false; };
    // Campaign context is immutable for this page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (paperActivationToken) scrubPaperActivationTokenFromBrowserUrl(); }, [paperActivationToken]);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setIsError(false);
    setCampaignAccessMissing(false);
    try {
      let identity: SupporterIdentity;
      if (signInMethod === "email_otp") {
        if (!otpSent) {
          await requestSupporterIdentifierOtp(email, returnPath);
          setOtpSent(true);
          showLocalizedMessage("account.login.otpSent");
          return;
        }
        showLocalizedMessage("account.login.verifyingOtp");
        identity = await verifySupporterIdentifierOtp(email, otp);
        setOtp("");
      } else {
        showLocalizedMessage("account.login.checking");
        identity = await loginSupporterWithIdentifier(email, password);
        setPassword("");
      }
      if (identity.passwordEnrollmentPending) {
        setResume(await resumeEnrollment(identity));
        setMode("register");
      } else await finishAuthentication(identity);
    } catch (error) {
      setPassword("");
      setIsError(true);
      showLocalizedMessage(safeLoginMessageKey(error));
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    setBusy(true);
    setIsError(false);
    try {
      const { error } = await getSupporterAuthClient().auth.signInWithOAuth({
        provider: "google", options: { redirectTo: new URL(returnPath, window.location.origin).href }
      });
      if (error) throw error;
    } catch {
      setIsError(true);
      showLocalizedMessage("account.enrollment.googleFailed");
    } finally {
      setBusy(false);
    }
  }

  async function recoverPassword() {
    if (!email.trim()) {
      setIsError(true);
      showLocalizedMessage("account.login.enterEmail");
      return;
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(email.trim())) {
      setIsError(true);
      showLocalizedMessage("account.login.dependentRecoveryDisabled");
      return;
    }
    setBusy(true);
    setIsError(false);
    try {
      if (email.includes("@")) await requestSupporterPasswordRecovery(email);
      else await requestSupporterMobilePasswordRecovery(email);
      setRecovering(true);
      clearMessage();
    } catch {
      setIsError(true);
      showLocalizedMessage("account.login.recoveryFailed");
    } finally {
      setBusy(false);
    }
  }

  async function switchAccount() {
    setBusy(true);
    try {
      await logoutSupporter();
      setAuthenticatedManifest(null);
      setCampaignAccessMissing(false);
      setPaperActivationClaimError("");
      setPaperActivationRetryable(false);
      setClaimingPaperActivation(false);
      setPaperActivationPendingSubject("");
      setEmail("");
      setPassword("");
      setOtp("");
      setOtpSent(false);
      setRecovering(false);
      setResume(undefined);
      setMode("sign_in");
      clearMessage();
    } catch {
      setIsError(true);
      showLocalizedMessage("accountSession.signOutFailed");
    } finally {
      setBusy(false);
    }
  }

  const alternatives = authenticatedManifest ? getAuthorizedDestinations(authenticatedManifest) : [];

  return (
    <main className="login-shell account-login-shell civic-ink-login">
      <section className="login-layout" aria-labelledby="voiceup-login-title">
        <div className="login-hero-panel">
          <div className="account-login-toolbar">
            <div className="brand login-brand">
              <VoiceUpMark />
              <div><strong>VoiceUp</strong><span>Business OS</span></div>
            </div>
            <div className="civic-login-settings">
              <LanguageSwitcher />
              {onToggleTheme && (
                <button type="button" className="civic-theme-toggle" onClick={onToggleTheme} aria-label={t("landing.nav.toggleTheme")}>
                  {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
                </button>
              )}
            </div>
          </div>
          <div className="login-copy">
            <span className="eyebrow">{t("account.login.eyebrow")}</span>
            <h1 id="voiceup-login-title">{campaignContext ? t("account.login.campaignTitle") : t("account.login.title")}</h1>
            <p>{campaignContext ? t("account.login.campaignHelp") : t("account.login.help")}</p>
          </div>
          {campaignContext && (
            <div className="account-campaign-context" role="status">
              <Megaphone size={20} aria-hidden="true" />
              <div><strong>{t("account.login.campaignContext")}</strong><span>{campaignContext.campaignSlug}</span></div>
            </div>
          )}
          <div className="account-login-assurance">
            <ShieldCheck size={22} aria-hidden="true" />
            <p>{t("account.login.authorizationHelp")}</p>
          </div>
        </div>

        <div className="login-form-panel">
          <div className="login-form-header">
            <span className="login-lock-icon" aria-hidden="true">
              {mode === "sign_in" && !dependentInvitation ? <LockKeyhole size={20} /> : <UserPlus size={20} />}
            </span>
            <div><span className="eyebrow">{t("account.login.secureAccess")}</span><h2>{t(dependentInvitation ? "dependentRegistration.title" : mode === "sign_in" ? "account.login.signIn" : "account.login.create")}</h2></div>
          </div>

          {campaignContext && paperActivationToken && (claimingPaperActivation || paperActivationClaimError) ? (
            <section className="account-campaign-no-access" role="status" aria-live="polite" data-testid="paper-activation-claim-status">
              <ShieldCheck size={30} aria-hidden="true" />
              <h2>{claimingPaperActivation ? PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].claiming : PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].failed}</h2>
              {paperActivationClaimError ? (
                <p className="error-message" role="alert">{paperActivationClaimError}</p>
              ) : null}
              {!claimingPaperActivation ? (
                <p>{PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].switchAccountHint}</p>
              ) : null}
              <div className="account-resume-actions">
                {!claimingPaperActivation && paperActivationRetryable ? (
                  <button
                    className="primary-button"
                    type="button"
                    disabled={busy}
                    onClick={() => void claimAndRoutePaperActivation(paperActivationPendingSubject)}
                  >
                    {PAPER_ACTIVATION_LOCALE_COPY[normalizePaperActivationLocale(language)].retryButton}
                  </button>
                ) : null}
                <button
                  className="secondary-button"
                  type="button"
                  disabled={busy}
                  onClick={() => void switchAccount()}
                >
                  {t("account.login.useAnotherAccount")}
                </button>
              </div>
            </section>
          ) : dependentInvitation ? <DependentAccountRegistration invitationToken={dependentInvitation} /> : campaignAccessMissing && authenticatedManifest ? (
            <section className="account-campaign-no-access" aria-live="polite">
              <ShieldCheck size={30} aria-hidden="true" />
              <h3>{t(campaignContext ? "account.login.noCampaignAccessTitle" : "account.enrollment.signedIn")}</h3>
              <p>{t(campaignContext ? "account.login.noCampaignAccess"
                : authenticatedManifest.hasAuthorizedAccess ? "account.login.chooseDestination" : "account.login.noAccess")}</p>
              {alternatives.length > 0 && (
                <div className="account-login-alternatives" aria-label={t("account.login.authorizedAlternatives")}>
                  <strong>{t("account.login.authorizedAlternatives")}</strong>
                  {alternatives.map((destination) => (
                    <button key={destination.id} type="button" onClick={() => openDestination(authenticatedManifest, destination)}>
                      <BriefcaseBusiness size={18} aria-hidden="true" />
                      <span>{destination.kind === "field_collection" ? t("fieldCollectionAccess.title") : destination.title}<small>{destination.detail}</small></span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
              <div className="account-card-actions">
                <a className="secondary-link-button" href="/account?manage=identifiers">{t("account.enrollment.manageIdentifiers")}</a>
                {campaignContext
                  ? <a className="secondary-link-button" href={campaignPath}>{t("account.login.returnCampaign")}</a>
                  : <a className="secondary-link-button" href="/">{t("account.login.back")}</a>}
                <button className="secondary-button" type="button" disabled={busy} onClick={() => void switchAccount()}>{t("account.login.useAnotherAccount")}</button>
              </div>
            </section>
          ) : (
            <>
                <div className="account-login-tabs" role="tablist" aria-label={t("account.login.mode")}>
                  <button type="button" role="tab" disabled={busy} aria-selected={mode === "sign_in"} onClick={() => { if (resume) void switchAccount(); else { setMode("sign_in"); setOtp(""); setOtpSent(false); clearMessage(); } }}>{t("account.login.signIn")}</button>
                  <button type="button" role="tab" disabled={busy} aria-selected={mode === "register"} onClick={() => { setMode("register"); setRecovering(false); setPassword(""); clearMessage(); setOtpSent(false); }}>{t("account.login.create")}</button>
                </div>
              {mode === "register" ? <SupporterEnrollmentForm returnPath={returnPath} resume={resume} onAuthenticated={finishAuthentication} /> : recovering ? <EmailCodePasswordRecovery email={email.trim()} onClose={() => { setRecovering(false); clearMessage(); }} /> : <>
              <button className="secondary-button" type="button" disabled={busy} onClick={() => void continueWithGoogle()}>{t("account.enrollment.google")}</button>
              <div className="account-login-methods" role="group" aria-label={t("account.login.signInMethod")}>
                  <button type="button" aria-pressed={signInMethod === "password"} onClick={() => { setSignInMethod("password"); setOtpSent(false); clearMessage(); }}><KeyRound size={16} /> {t("account.login.passwordMethod")}</button>
                  <button type="button" aria-pressed={signInMethod === "email_otp"} onClick={() => { setSignInMethod("email_otp"); clearMessage(); setPassword(""); }}><Mail size={16} /> {t("account.enrollment.codeMethod")}</button>
              </div>
              <form className="form-stack login-form" onSubmit={signIn} aria-busy={busy}>
                <label className="field" htmlFor="voiceup-account-email">
                  <span className="label">{t(signInMethod === "password" ? "account.login.passwordIdentifier" : "account.enrollment.identifier")}</span>
                  <input id="voiceup-account-email" type="text" autoComplete="username" required disabled={busy} value={email} onChange={(event) => { setEmail(event.target.value); setOtpSent(false); setOtp(""); }} />
                </label>
                {signInMethod === "password" && (
                  <label className="field" htmlFor="voiceup-account-password">
                    <span className="label">{t("account.login.password")}</span>
                    <PasswordField
                      id="voiceup-account-password"
                      name="password"
                      autoComplete="current-password"
                      required
                      disabled={busy}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      showLabel={t("account.login.showPassword")}
                      hideLabel={t("account.login.hidePassword")}
                    />
                  </label>
                )}
                {signInMethod === "email_otp" && otpSent && (
                  <label className="field" htmlFor="voiceup-account-otp">
                    <span className="label">{t("account.enrollment.code")}</span>
                    <input id="voiceup-account-otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 10))} />
                  </label>
                )}
                <button className="primary-button" type="submit" disabled={busy}>
                  {t(busy ? "account.login.working" : signInMethod === "email_otp" ? otpSent ? "account.login.verifyOtp" : "account.enrollment.sendCode" : "account.login.continue")}
                  {!busy && <ArrowRight size={17} />}
                </button>
                {signInMethod === "email_otp" && otpSent && (
                  <button className="secondary-button" type="button" disabled={busy} onClick={() => { setOtpSent(false); setOtp(""); clearMessage(); }}>{t("account.enrollment.resendCode")}</button>
                )}
                {signInMethod === "password" && (
                  <button className="secondary-button" type="button" disabled={busy} onClick={() => void recoverPassword()}>{t("account.login.forgotPassword")}</button>
                )}
                {displayMessage && <p className={isError ? "error-message" : "info-message"} role={isError ? "alert" : "status"} aria-live={isError ? "assertive" : "polite"}>{displayMessage}</p>}
              </form>
              </>}
              <a className="secondary-link-button" href={campaignContext ? campaignPath : "/"}>{campaignContext ? t("account.login.returnCampaign") : t("account.login.back")}</a>
              <SupportContactLine topic="Sign in" />
            </>
          )}
        </div>
      </section>
    </main>
  );
}
