import { here, tell } from "../i18n/phrases";
import { useState, type FormEvent } from "react";
import { Building2, CheckCircle2, LockKeyhole, Megaphone, ShieldCheck } from "lucide-react";
import { requestSaasAdminPasswordRecovery } from "../backend";
import { PasswordField } from "../ui/PasswordField";
import { blankAppLogin } from "../constants";
import { useTranslation } from "../i18n/useTranslation";

interface SaasAppLoginPageProps {
  mode?: "platform" | "workspace";
  appLogin: typeof blankAppLogin;
  setAppLogin: React.Dispatch<React.SetStateAction<typeof blankAppLogin>>;
  message: string;
  onSubmit: (event: FormEvent) => void;
  onSwitchAccount?: () => Promise<boolean>;
}

export function SaasAppLoginPage({
  mode = "platform",
  appLogin,
  setAppLogin,
  message,
  onSubmit,
  onSwitchAccount
}: SaasAppLoginPageProps) {
  const { t } = useTranslation();
  const isWorkspaceMode = mode === "workspace";
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [recoverySending, setRecoverySending] = useState(false);

  const [switching, setSwitching] = useState(false);
  const [switchFailed, setSwitchFailed] = useState(false);

  async function switchAccount() {
    if (!onSwitchAccount || switching) return;
    setSwitching(true);
    setSwitchFailed(false);
    try {
      const success = await onSwitchAccount();
      if (!success) {
        setSwitchFailed(true);
        return;
      }
      setAppLogin({ ...appLogin, passcode: "" });
      window.location.reload();
    } catch {
      setSwitchFailed(true);
    } finally {
      setSwitching(false);
    }
  }

  async function requestPasswordRecovery() {
    const email = appLogin.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setRecoveryFailed(true);
      setRecoveryMessage("Enter your SaaS Admin email address first.");
      return;
    }

    setRecoverySending(true);
    setRecoveryFailed(false);
    setRecoveryMessage("");
    try {
      await requestSaasAdminPasswordRecovery(email);
      setRecoveryMessage("If the account exists, a password recovery link has been sent.");
    } catch {
      setRecoveryFailed(true);
      setRecoveryMessage("Password recovery could not be started. Try again later.");
    } finally {
      setRecoverySending(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-layout" aria-labelledby="saas-login-title">
        <div className="login-hero-panel">
          <div className="brand login-brand">
            <div className="brand-mark">
              <Megaphone size={24} />
            </div>
            <div>
              <strong>VoiceUp Business OS</strong>
              <span>{t("workspace.login.enterpriseOperations")}</span>
            </div>
          </div>

          <div className="login-copy">
            <span className="eyebrow">
              {t(isWorkspaceMode ? "workspace.login.protectedWorkspace" : "workspace.login.protectedPlatform")}
            </span>
            <h1 id="saas-login-title">
              {isWorkspaceMode
                ? t("workspace.login.restoreTitle")
                : t("workspace.login.manageTitle")}
            </h1>
            <p>
              {isWorkspaceMode
                ? t("workspace.login.workspaceIntro")
                : t("workspace.login.platformIntro")}
            </p>
          </div>

          <div className="login-value-grid" aria-label={t("workspace.login.capabilitiesAria")}>
            <div>
              <Building2 size={18} />
              <span>{t("workspace.login.organizations")}</span>
              <strong>{t("workspace.login.tenantReady")}</strong>
            </div>
            <div>
              <ShieldCheck size={18} />
              <span>{t("workspace.login.access")}</span>
              <strong>{t("workspace.login.protected")}</strong>
            </div>
            <div>
              <CheckCircle2 size={18} />
              <span>{t("workspace.login.operations")}</span>
              <strong>{t("workspace.login.protected")}</strong>
            </div>
          </div>
        </div>

        <div className="login-form-panel">
          <div className="login-form-header">
            <span className="login-lock-icon" aria-hidden="true">
              <LockKeyhole size={20} />
            </span>
            <div>
              <span className="eyebrow">
                {t(isWorkspaceMode ? "workspace.login.customerAccess" : "workspace.login.saasAccess")}
              </span>
              <h2>{t(isWorkspaceMode ? "workspace.login.verifySupport" : "workspace.login.signIn")}</h2>
            </div>
          </div>

          {isWorkspaceMode && (
            <a className="primary-link-button" href="/start">
              {t("workspace.login.verifyMobile")}
            </a>
          )}

          <form className="form-stack login-form" onSubmit={onSubmit}>
            <label className="field" htmlFor="saas-admin-email">
              <span className="label">{t("login.email")}</span>
              <input
                id="saas-admin-email"
                name="email"
                type="email"
                placeholder={t("workspace.login.emailPlaceholder")}
                autoComplete="email"
                value={appLogin.email}
                onChange={(event) => setAppLogin({ ...appLogin, email: event.target.value })}
              />
            </label>
            <label className="field" htmlFor="saas-admin-passcode">
              <span className="label">{t("workspace.login.passcode")}</span>
              <PasswordField
                id="saas-admin-passcode"
                name="password"
                placeholder={t("workspace.login.passcodePlaceholder")}
                autoComplete="current-password"
                value={appLogin.passcode}
                onChange={(event) => setAppLogin({ ...appLogin, passcode: event.target.value })}
              />
            </label>
          <div className="login-role-note">
            <strong>
              {t("workspace.login.role")}: {t(isWorkspaceMode ? "workspace.login.customerRole" : "workspace.login.platformRole")}
            </strong>
            <span>
              {isWorkspaceMode
                ? t("workspace.login.customerRoleHelp")
                : t("workspace.login.platformRoleHelp")}
            </span>
          </div>
          <button className="primary-button" type="submit" disabled={switching}>
            {t(isWorkspaceMode ? "workspace.login.supportLogin" : "workspace.login.adminLogin")}
          </button>
          {!isWorkspaceMode && (
            <button
              className="secondary-button"
              type="button"
              disabled={recoverySending}
              onClick={() => void requestPasswordRecovery()}
            >
              {recoverySending ? here("Sending recovery link...") : here("Forgot password?")}
            </button>
          )}
          {message && <p className="error-message" role="alert" aria-live="assertive">{tell(message)}</p>}
          {onSwitchAccount && message.includes("Another VoiceUp account") && (
            <button
              type="button"
              className="secondary-button"
              disabled={switching}
              onClick={() => void switchAccount()}
            >
              {switching ? here("Switching account...") : here("Switch account")}
            </button>
          )}
          {switchFailed && (
            <p className="error-message" role="alert">
              {here("Unable to switch accounts safely. Please try again.")}
            </p>
          )}
          {recoveryMessage && (
            <p className={recoveryFailed ? "error-message" : "info-message"} role="status">
              {recoveryMessage}
            </p>
          )}
          <p className="helper-text">
            {isWorkspaceMode
              ? t("workspace.login.customerSessionHelp")
              : t("workspace.login.platformSessionHelp")}
          </p>
          </form>
        </div>
      </section>
    </main>
  );
}
