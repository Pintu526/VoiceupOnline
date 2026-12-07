import { EmailCodePasswordRecovery } from "./EmailCodePasswordRecovery";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, BriefcaseBusiness, KeyRound, Mail, ShieldCheck } from "lucide-react";
import {
  AccountAccessError,
  getAuthorizedDestinations,
  loadVoiceupAccessManifest,
  resolveCampaignSupporterDestination,
  selectVoiceupWorkspace,
  writeUnifiedLoginHandoff,
  type AccessDestination,
  type VoiceupAccessManifest
} from "../accountAccess.ts";
import {
  getCampaignLoginPath,
  type CampaignAuthContext
} from "../campaignAuthContext.ts";
import { useTranslation } from "../i18n/useTranslation";
import {
  getCurrentSupporterIdentity,
  getSupporterAuthClient,
  loginSupporterWithIdentifier,
  loginSupporterWithEmail,
  registerSupporterWithEmailForContext,
  logoutSupporter,
  requestSupporterIdentifierOtp,
  requestSupporterEmailOtp,
  requestSupporterMobilePasswordRecovery,
  requestSupporterPasswordRecovery,
  SupporterAuthError,
  verifySupporterIdentifierOtp,
  verifySupporterEmailOtp,
  verifySupporterSignupOtp
} from "../supporterAuth.ts";
import { PasswordField } from "../ui/PasswordField";

type SignInMethod = "password" | "email_otp";

interface CampaignInlineAuthPanelProps {
  active: boolean;
  context: CampaignAuthContext;
  routingToken?: string;
  initialRoute?: "new_number" | "existing_account" | "historical_signature" | "ambiguous";
  onContinueSigning?: () => void;
  onAuthenticated?: (identity?: { id: string; email: string }) => void;
}

function safeMessage(error: unknown, t: (key: string) => string): string {
  if (error instanceof SupporterAuthError) {
    if (error.code === "supporter_email_not_confirmed") return t("account.login.confirmEmail");
    if (error.code === "supporter_otp_request_failed") return t("account.login.otpRequestFailed");
    if (error.code === "supporter_otp_verification_failed") return t("account.login.otpVerificationFailed");
  }
  if (error instanceof AccountAccessError) {
    return error.code === "email_confirmation_required"
      ? t("account.login.confirmEmail")
      : t("account.login.accessUnavailable");
  }
  return t("account.login.failed");
}

export function CampaignInlineAuthPanel({
  active,
  context,
  initialRoute,
  onContinueSigning,
  onAuthenticated
}: CampaignInlineAuthPanelProps) {
  const { t } = useTranslation();
  const returnPath = getCampaignLoginPath(context);
  const [method, setMethod] = useState<SignInMethod>("password");
  const [creatingAccount, setCreatingAccount] = useState(initialRoute === "historical_signature");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [activationPending, setActivationPending] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [manifest, setManifest] = useState<VoiceupAccessManifest | null>(null);
  const [accessMissing, setAccessMissing] = useState(false);
  const [canContinueSigning, setCanContinueSigning] = useState(false);
  const [routingRevision, setRoutingRevision] = useState(0);
  const routingGeneration = useRef(0);
  const authSubmissionInProgress = useRef(false);
  const rerouteAfterSubmission = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  async function continueWithGoogle() {
    setBusy(true);
    setIsError(false);
    try {
      const client = getSupporterAuthClient();
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: new URL(`/c/${encodeURIComponent(context.campaignSlug.trim().toLowerCase())}`, window.location.origin).href }
      });
      if (error) throw error;
    } catch {
      setIsError(true);
      setMessage("Google sign-in could not start. You can continue as a guest or use email.");
    } finally {
      setBusy(false);
    }
  }

  function openDestination(value: VoiceupAccessManifest, destination: AccessDestination) {
    if (destination.workspaceId) selectVoiceupWorkspace(destination.workspaceId);
    writeUnifiedLoginHandoff(value, destination);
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

  function resolveManifest(value: VoiceupAccessManifest) {
    const destination = resolveCampaignSupporterDestination(value, context);
    if (destination) {
      setManifest(value);
      setAccessMissing(false);
      setIsError(false);
      setMessage(t("account.login.campaignAccessFound"));
      return;
    }
    setManifest(value);
    setAccessMissing(true);
    setIsError(false);
    setMessage(t("account.login.noCampaignAccess"));
  }

  async function finishAuthenticatedRouting(
    identity?: { id: string; email: string },
    isCurrent: () => boolean = () => activeRef.current
  ) {
    const principal = identity ?? await getCurrentSupporterIdentity();
    if (!principal || !isCurrent()) return;
    // A phone precheck is not proof of ownership. Only the authenticated
    // manifest may select a supporter destination, and signing itself must
    // decide whether the phone is already recorded. In particular, do not
    // request a legacy claim grant as a side effect of signing in.
    const value = await loadVoiceupAccessManifest();
    const currentIdentity = await getCurrentSupporterIdentity();
    if (!isCurrent() || !currentIdentity || currentIdentity.id !== principal.id || value.user.id !== principal.id) return;
    setCanContinueSigning(!resolveCampaignSupporterDestination(value, context));
    resolveManifest(value);
    onAuthenticated?.(principal);
  }

  async function finishRoutingWithTimeout(
    identity: { id: string; email: string } | undefined,
    isCurrent: () => boolean
  ) {
    let expired = false;
    let timeoutId = 0;
    try {
      await Promise.race([
        finishAuthenticatedRouting(identity, () => !expired && isCurrent()),
        new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(() => {
            expired = true;
            reject(new Error("routing_timeout"));
          }, 12_000);
        })
      ]);
    } finally {
      expired = true;
      window.clearTimeout(timeoutId);
    }
  }

  useEffect(() => {
    if (!active || initialRoute === "historical_signature") return;
    if (authSubmissionInProgress.current) {
      // A campaign context may change while authentication is in flight.
      // Do not race it against the explicit submission; recheck afterwards.
      routingGeneration.current += 1;
      rerouteAfterSubmission.current = true;
      return;
    }
    let current = true;
    const generation = ++routingGeneration.current;
    const isCurrent = () => current && activeRef.current && generation === routingGeneration.current;
    void (async () => {
      try {
        const identity = await getCurrentSupporterIdentity();
        if (!isCurrent() || !identity) return;
        setEmail(identity.primaryIdentifier ?? identity.email ?? identity.phone ?? "");
        setBusy(true);
        await finishRoutingWithTimeout(identity, isCurrent);
      } catch {
        if (isCurrent()) {
          setIsError(true);
          setMessage(t("account.login.accessUnavailable"));
        }
      } finally {
        if (isCurrent()) setBusy(false);
        current = false;
      }
    })();
    return () => {
      // `activeRef` may already be false after a close render. Clear this
      // effect's own spinner without clearing a newer submission's spinner.
      if (current && generation === routingGeneration.current) setBusy(false);
      current = false;
    };
    // A phone precheck is not an ownership signal and must not restart routing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, context.campaignId, context.campaignSlug, routingRevision]);

  useEffect(() => {
    if (!active || !initialRoute) return;
    if (initialRoute === "historical_signature") {
      setCreatingAccount(true);
    } else {
      setCreatingAccount(false);
    }
  }, [active, initialRoute]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (authSubmissionInProgress.current) return;
    authSubmissionInProgress.current = true;
    const generation = ++routingGeneration.current;
    const isCurrent = () => activeRef.current && generation === routingGeneration.current;
    setBusy(true);
    setIsError(false);
    setAccessMissing(false);
    try {
      if (creatingAccount && !activationPending) {
        if (password.length < 8 || password !== confirmPassword) {
          setIsError(true);
          setMessage(t("phase3.authPasswordHint"));
          return;
        }
        await registerSupporterWithEmailForContext(email, password, returnPath);
        setPassword("");
        setConfirmPassword("");
        setActivationPending(true);
        setIsError(false);
        setOtp("");
        setMessage(t("phase3.authEnterCode"));
        return;
      }
      if (activationPending) {
        setMessage(t("phase3.authVerifying"));
        const verifiedIdentity = await verifySupporterSignupOtp(email, otp);
        setOtp("");
        setMessage(t("phase3.authVerified"));
        await finishRoutingWithTimeout(verifiedIdentity, isCurrent);
        setActivationPending(false);
        return;
      }
      let verifiedIdentity: { id: string; email: string };
      if (method === "email_otp") {
        if (!otpSent) {
          if (email.includes("@")) await requestSupporterEmailOtp(email, returnPath);
          else await requestSupporterIdentifierOtp(email, returnPath);
          setOtpSent(true);
          setMessage(t("account.login.otpSent"));
          return;
        }
        setMessage(t("account.login.verifyingOtp"));
        verifiedIdentity = email.includes("@")
          ? await verifySupporterEmailOtp(email, otp)
          : await verifySupporterIdentifierOtp(email, otp);
        setOtp("");
      } else {
        setMessage(t("account.login.checking"));
        verifiedIdentity = email.includes("@")
          ? await loginSupporterWithEmail(email, password)
          : await loginSupporterWithIdentifier(email, password);
        setPassword("");
      }
      // Do not silently route a different shared-session principal if another
      // tab changes the account between authentication and the access lookup.
      await finishRoutingWithTimeout(verifiedIdentity, isCurrent);
    } catch (error) {
      if (isCurrent()) {
        setPassword("");
        setIsError(true);
        setMessage(safeMessage(error, t));
      }
    } finally {
      authSubmissionInProgress.current = false;
      setBusy(false);
      if (rerouteAfterSubmission.current) {
        rerouteAfterSubmission.current = false;
        setRoutingRevision((value) => value + 1);
      }
    }
  }

  async function recoverPassword() {
    if (!email.trim()) {
      setIsError(true);
      setMessage(t("account.login.enterEmail"));
      return;
    }
    setBusy(true);
    setIsError(false);
    try {
      if (email.includes("@")) await requestSupporterPasswordRecovery(email);
      else await requestSupporterMobilePasswordRecovery(email);
      setRecovering(true);
      setMessage("");
    } catch {
      setIsError(true);
      setMessage(t("account.login.recoveryFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function switchAccount() {
    routingGeneration.current += 1;
    setBusy(true);
    try {
      await logoutSupporter();
      setManifest(null);
      setAccessMissing(false);
      setCanContinueSigning(false);
      setEmail("");
      setPassword("");
      setOtp("");
      setOtpSent(false);
      setCreatingAccount(false);
      setActivationPending(false);
      setConfirmPassword("");
      setMessage("");
    } finally {
      setBusy(false);
    }
  }

  if (!active) return null;
  const alternatives = manifest ? getAuthorizedDestinations(manifest) : [];

  return (
    <section id="campaign-sign-in-panel" className="campaign-inline-auth" aria-labelledby="campaign-inline-auth-heading">
      <div className="public-section-heading">
        <span className="eyebrow">{t("account.login.secureAccess")}</span>
        <h3 id="campaign-inline-auth-heading">{creatingAccount ? "Activate your existing campaign signature" : t("account.login.campaignTitle")}</h3>
        <p>{t("account.login.inlineHelp")}</p>
      </div>

      {accessMissing && manifest ? (
        <div className="campaign-inline-auth-no-access" aria-live="polite">
          <ShieldCheck size={28} aria-hidden="true" />
          <strong>{t("account.login.noCampaignAccessTitle")}</strong>
          <p>{message}</p>
          {alternatives.length > 0 && (
            <div className="account-login-alternatives" aria-label={t("account.login.authorizedAlternatives")}>
              {alternatives.map((destination) => (
                <button key={destination.id} type="button" onClick={() => openDestination(manifest, destination)}>
                  <BriefcaseBusiness size={18} aria-hidden="true" />
                  <span>{destination.title}<small>{destination.detail}</small></span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
          <button className="secondary-button" type="button" disabled={busy} onClick={() => void switchAccount()}>
            {t("account.login.useAnotherAccount")}
          </button>
          {canContinueSigning && onContinueSigning && (
            <button className="primary-button" type="button" disabled={busy} onClick={onContinueSigning}>
              {t("account.login.supportTab")}
            </button>
          )}
        </div>
      ) : (
        <>
          <button className="primary-button" type="button" disabled={busy} onClick={() => void continueWithGoogle()}>
            Continue with Google
          </button>
          {recovering ? <EmailCodePasswordRecovery email={email.trim()} onClose={() => { setRecovering(false); setMessage(""); }} /> : <>
          {!creatingAccount && <div className="account-login-methods" role="group" aria-label={t("account.login.signInMethod")}>
            <button type="button" aria-pressed={method === "password"} onClick={() => { setMethod("password"); setOtpSent(false); setMessage(""); }}>
              <KeyRound size={16} aria-hidden="true" /> {t("account.login.passwordMethod")}
            </button>
            <button type="button" aria-pressed={method === "email_otp"} onClick={() => { setMethod("email_otp"); setMessage(""); }}>
              <Mail size={16} aria-hidden="true" /> {email && !email.includes("@") ? "SMS code" : t("account.login.emailOtpMethod")}
            </button>
          </div>}
          <form className="form-stack campaign-inline-auth-form" onSubmit={submit} aria-busy={busy}>
            <label className="field" htmlFor="campaign-account-email">
              <span className="label">{creatingAccount ? t("account.login.email") : "Email or mobile User ID"}</span>
              <input id="campaign-account-email" type={creatingAccount ? "email" : "text"} autoComplete="username" required value={email} onChange={(event) => { setEmail(event.target.value); setOtpSent(false); setOtp(""); }} />
            </label>
            {!activationPending && (creatingAccount || method === "password") && (
              <label className="field" htmlFor="campaign-account-password">
                <span className="label">{t("account.login.password")}</span>
                <PasswordField
                  id="campaign-account-password"
                  name="password"
                  autoComplete={creatingAccount ? "new-password" : "current-password"}
                  required
                  disabled={busy}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  showLabel={t("account.login.showPassword")}
                  hideLabel={t("account.login.hidePassword")}
                />
              </label>
            )}
            {creatingAccount && !activationPending && (
              <label className="field" htmlFor="campaign-account-confirm-password">
                <span className="label">{t("phase3.authConfirmPassword")}</span>
                <PasswordField id="campaign-account-confirm-password" name="confirmPassword" autoComplete="new-password" required disabled={busy} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
              </label>
            )}
            {activationPending && (
              <p role="status">
                {t("phase3.authActivationHint")}
              </p>
            )}
            {(activationPending || (!creatingAccount && method === "email_otp" && otpSent)) && (
              <label className="field" htmlFor="campaign-account-otp">
                <span className="label">{email.includes("@") ? t("account.login.emailOtp") : "SMS verification code"}</span>
                <input id="campaign-account-otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 10))} />
              </label>
            )}
            <button className="primary-button" type="submit" disabled={busy}>
              {busy ? t("account.login.working") : activationPending ? t("phase3.authVerifyLink") : creatingAccount ? t("phase3.authCreate") : method === "email_otp" ? t(otpSent ? "account.login.verifyOtp" : "account.login.sendOtp") : t("account.login.continue")}
              {!busy && <ArrowRight size={17} aria-hidden="true" />}
            </button>
            {!creatingAccount && method === "email_otp" && otpSent && (
              <button className="secondary-button" type="button" disabled={busy} onClick={() => { setOtpSent(false); setOtp(""); setMessage(""); }}>
                {t("account.login.resendOtp")}
              </button>
            )}
            {!creatingAccount && method === "password" && (
              <button className="secondary-button" type="button" disabled={busy} onClick={() => void recoverPassword()}>
                {t("account.login.forgotPassword")}
              </button>
            )}
            {message && <p className={isError ? "error-message" : "info-message"} role="status" aria-live="polite">{message}</p>}
          </form>
          {creatingAccount && !activationPending && (
            <button className="secondary-button" type="button" disabled={busy} onClick={() => { setCreatingAccount(false); setMessage(""); }}>
              {t("phase3.authExisting")}
            </button>
          )}
          </>}
        </>
      )}
      <a className="secondary-link-button campaign-inline-auth-fallback" href={returnPath} target="_blank" rel="noopener noreferrer">
        {t("account.login.openFullLogin")}
      </a>
    </section>
  );
}
