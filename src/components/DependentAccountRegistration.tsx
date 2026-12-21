import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { PasswordField } from "../ui/PasswordField";
import { provisionDependentAccount, type DependentProvisioningResult } from "../dependentAccounts.ts";

export function DependentAccountRegistration({ invitationToken }: { invitationToken: string }) {
  const { t } = useTranslation();
  const inFlight = useRef(false);
  const completed = useRef(false);
  const [chosenId, setChosenId] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<DependentProvisioningResult>();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current || completed.current) return;
    setError("");
    if (password !== confirm) { setError("dependentRegistration.passwordMismatch"); return; }
    inFlight.current = true;
    setBusy(true);
    try {
      const provisioned = await provisionDependentAccount(invitationToken, chosenId, password);
      completed.current = true;
      setResult(provisioned);
      setPassword(""); setConfirm("");
    } catch { setError("dependentRegistration.unavailable"); }
    finally { inFlight.current = false; setBusy(false); }
  }

  if (result) return <section className="account-state-card" aria-live="polite">
    <h2>{t("dependentRegistration.pending")}</h2>
    <p>{t("dependentRegistration.keepAccountId")}</p>
    <p><strong>{t("dependentRegistration.accountId")}:</strong> <bdi>{result.accountId}</bdi></p>
    <p><strong>{t("dependentRegistration.chosenId")}:</strong> <bdi>{result.chosenId}</bdi></p>
    <p>{t("dependentRegistration.recoveryUnavailable")}</p>
    <a className="primary-link-button" href="/login">{t("dependentRegistration.returnToLogin")}</a>
  </section>;

  return <form className="form-stack login-form" onSubmit={submit} aria-busy={busy}>
    <h2>{t("dependentRegistration.title")}</h2>
    <p>{t("dependentRegistration.privacy")}</p>
    <label className="field" htmlFor="dependent-chosen-id"><span className="label">{t("dependentRegistration.chosenId")}</span>
      <input id="dependent-chosen-id" type="text" autoComplete="username" required minLength={4} maxLength={32}
        pattern="[A-Za-z][A-Za-z0-9._\-]{3,31}" disabled={busy} value={chosenId}
        onChange={event => setChosenId(event.target.value)} />
    </label>
    <label className="field" htmlFor="dependent-password"><span className="label">{t("dependentRegistration.password")}</span>
      <PasswordField id="dependent-password" name="password" autoComplete="new-password" required minLength={12} maxLength={128}
        disabled={busy} value={password} onChange={event => setPassword(event.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
    </label>
    <label className="field" htmlFor="dependent-password-confirm"><span className="label">{t("dependentRegistration.confirmPassword")}</span>
      <PasswordField id="dependent-password-confirm" name="password-confirm" autoComplete="new-password" required minLength={12} maxLength={128}
        disabled={busy} value={confirm} onChange={event => setConfirm(event.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
    </label>
    <p>{t("dependentRegistration.noMessages")}</p>
    {error && <p className="error-message" role="alert">{t(error)}</p>}
    <button className="primary-button" type="submit" disabled={busy}>{t(busy ? "dependentRegistration.creating" : "dependentRegistration.create")}</button>
  </form>;
}
