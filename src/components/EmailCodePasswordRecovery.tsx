import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import {
  completeSupporterMobilePasswordRecovery,
  completeSupporterPasswordRecovery,
  requestSupporterMobilePasswordRecovery,
  requestSupporterPasswordRecovery
} from "../supporterAuth.ts";
import { PasswordField } from "../ui/PasswordField";

interface Props {
  email: string;
  onClose: () => void;
}

export function EmailCodePasswordRecovery({ email, onClose }: Props) {
  const { t } = useTranslation();
  const mobile = !email.includes("@");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (password.length < 12 || password !== confirm) {
      setError(true);
      setMessage(password.length < 12 ? "account.recovery.minimum" : "account.login.passwordMismatch");
      return;
    }
    inFlight.current = true;
    setBusy(true); setError(false);
    try {
      if (mobile) await completeSupporterMobilePasswordRecovery(email, code, password);
      else await completeSupporterPasswordRecovery(email, code, password);
      setComplete(true);
      setMessage("account.recovery.updated");
    } catch {
      setError(true);
      setMessage("account.recovery.failed");
    } finally {
      setCode(""); setPassword(""); setConfirm(""); setBusy(false);
      inFlight.current = false;
    }
  }
  async function resend() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(false);
    try {
      if (mobile) await requestSupporterMobilePasswordRecovery(email);
      else await requestSupporterPasswordRecovery(email);
      setMessage("account.recovery.sent");
    } catch {
      setError(true); setMessage("account.login.recoveryFailed");
    } finally { setBusy(false); inFlight.current = false; }
  }
  return (
    <section className="form-stack" aria-label={t("account.recovery.title")}>
      <h3>{t("account.recovery.title")}</h3>
      <p>{t("account.recovery.help")} <bdi>{email}</bdi></p>
      {!complete && <form className="form-stack" onSubmit={submit} aria-busy={busy}>
        <label className="field" htmlFor="recovery-code"><span className="label">{t("account.enrollment.code")}</span>
          <input id="recovery-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required value={code} disabled={busy} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 10))} />
        </label>
        <label className="field" htmlFor="recovery-new-password"><span className="label">{t("account.enrollment.passwordHelp")}</span>
          <PasswordField id="recovery-new-password" name="newPassword" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} value={password} onChange={e => setPassword(e.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
        </label>
        <label className="field" htmlFor="recovery-confirm-password"><span className="label">{t("account.login.confirmPassword")}</span>
          <PasswordField id="recovery-confirm-password" name="confirmPassword" autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} value={confirm} onChange={e => setConfirm(e.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
        </label>
        <button className="primary-button" type="submit" disabled={busy}>{t(busy ? "account.login.working" : "account.recovery.verify")}</button>
      </form>}
      {message && <p className={error ? "error-message" : "info-message"} role="status" aria-live="polite">{t(message)}</p>}
      {!complete && <button className="secondary-button" type="button" disabled={busy} onClick={() => void resend()}>{t("account.login.resendOtp")}</button>}
      <button className="secondary-button" type="button" disabled={busy} onClick={onClose}>{t("account.recovery.back")}</button>
    </section>
  );
}
