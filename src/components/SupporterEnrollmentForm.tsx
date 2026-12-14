import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import {
  beginUniversalSupporterEnrollment,
  finalizeUniversalSupporterPassword,
  getCurrentSupporterIdentity,
  getUniversalSupporterEnrollmentStatus,
  requestSecondarySupporterIdentifier,
  requestSupporterIdentifierOtp,
  verifySecondarySupporterIdentifier,
  verifySupporterIdentifierOtp,
  type SupporterIdentity
} from "../supporterAuth.ts";
import { PasswordField } from "../ui/PasswordField";
import { clearSupporterEnrollmentContinuation, readSupporterEnrollmentContinuation, saveSupporterEnrollmentContinuation } from "../supporterEnrollmentContinuation.ts";

type Stage = "details" | "primary" | "password" | "link" | "secondary" | "routing" | "complete";

interface SupporterEnrollmentFormProps {
  returnPath: string;
  resume?: { identity: SupporterIdentity; fresh: boolean };
  onAuthenticated: (identity: SupporterIdentity) => Promise<void>;
}

export function SupporterEnrollmentForm({ returnPath, resume, onAuthenticated }: SupporterEnrollmentFormProps) {
  const { t } = useTranslation();
  const [continuation, setContinuation] = useState(() => readSupporterEnrollmentContinuation(resume?.identity.id));
  const [stage, setStage] = useState<Stage>(resume ? resume.fresh ? "password" : "primary" : continuation ? "primary" : "details");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [emailAvailable, setEmailAvailable] = useState(true);
  const [phoneAvailable, setPhoneAvailable] = useState(true);
  const [primary, setPrimary] = useState(continuation?.primary ?? resume?.identity.primaryIdentifier ?? "");
  const [secondary, setSecondary] = useState(continuation?.secondary ?? "");
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [identity, setIdentity] = useState(resume?.identity);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(resume && !resume.fresh ? "account.enrollment.requestFreshCode" : "");
  const inFlight = useRef(false);

  async function guarded(action: () => Promise<void>, failure: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch {
      setMessage(failure);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function start(emailInput: string, phoneInput: string, by: "email" | "sms") {
    await beginUniversalSupporterEnrollment({
      fullName: name, email: emailInput, phone: phoneInput,
      enableEmailLogin: Boolean(emailInput), enablePhoneLogin: Boolean(phoneInput),
      activationChannels: [by]
    });
    setPrimary(by === "email" ? emailInput : phoneInput);
    setSecondary(by === "email" ? phoneInput : emailInput);
    saveSupporterEnrollmentContinuation({ primary: by === "email" ? emailInput : phoneInput,
      secondary: by === "email" ? phoneInput : emailInput });
    setCode("");
    setStage("primary");
    setMessage("account.enrollment.codeSent");
  }

  async function finish(person: SupporterIdentity) {
    // Password/identifier verification may already have succeeded. A failed
    // ownership or routing callback must retry only the handoff, not activation.
    setIdentity(person);
    setStage("routing");
    setPassword("");
    setConfirmation("");
    if ((await getCurrentSupporterIdentity())?.id !== person.id) throw new Error("account_changed");
    await onAuthenticated(person);
    if ((await getCurrentSupporterIdentity())?.id !== person.id) throw new Error("account_changed");
    clearSupporterEnrollmentContinuation();
    setStage("complete");
  }

  async function requestAnotherCode() {
    await guarded(async () => {
      await requestSupporterIdentifierOtp(primary, returnPath);
      setCode("");
      setPassword("");
      setConfirmation("");
      setStage("primary");
      setMessage("account.enrollment.codeSent");
    }, "account.login.otpRequestFailed");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const failure = stage === "primary" || stage === "secondary" ? "account.enrollment.invalidCode"
      : stage === "password" ? "account.enrollment.passwordRetry"
      : stage === "link" ? "account.enrollment.linkFailed" : "account.enrollment.unavailable";
    await guarded(async () => {
      if (stage === "details") {
        const emailInput = emailAvailable ? email.trim() : "";
        const phoneInput = phoneAvailable ? phone.trim() : "";
        await start(emailInput, phoneInput, emailInput && phoneInput ? channel : emailInput ? "email" : "sms");
        return;
      }
      if (stage === "primary") {
        const person = await verifySupporterIdentifierOtp(primary, code);
        if ((identity && person.id !== identity.id) || (continuation?.authUserId && person.id !== continuation.authUserId)) throw new Error("account_changed");
        setIdentity(person);
        saveSupporterEnrollmentContinuation({ primary, secondary, authUserId: person.id });
        setCode("");
        const status = await getUniversalSupporterEnrollmentStatus(person.id);
        if (status === "password_required") setStage("password");
        else if (secondary) setStage("link");
        else await finish(person);
        return;
      }
      if (!identity) return;
      if (stage === "password") {
        if (password !== confirmation) {
          setMessage("account.login.passwordMismatch");
          return;
        }
        try {
          await finalizeUniversalSupporterPassword(password, identity.id);
        } finally {
          setPassword("");
          setConfirmation("");
        }
        if (secondary) setStage("link");
        else await finish(identity);
      } else if (stage === "link") {
        const result = await requestSecondarySupporterIdentifier(secondary, identity.id);
        if (result === "already_verified") await finish(identity);
        else {
          setStage("secondary");
          setMessage("account.enrollment.codeSent");
        }
      } else if (stage === "secondary") {
        await verifySecondarySupporterIdentifier(secondary, code, identity.id);
        setCode("");
        await finish(identity);
      } else {
        await finish(identity);
      }
    }, failure);
  }

  return <form className="form-stack login-form" onSubmit={submit} aria-busy={busy}>
    {stage === "details" && <>
      <p>{t("account.enrollment.identifiersHelp")}</p>
      <label className="field"><span className="label">{t("account.enrollment.name")}</span>
        <input required autoComplete="name" maxLength={160} disabled={busy} value={name} onChange={event => setName(event.target.value)} />
      </label>
      <label className="field"><span className="label">{t("account.login.email")}</span>
        <input type="email" autoComplete="email" maxLength={254} disabled={busy || !emailAvailable} value={email} onChange={event => setEmail(event.target.value)} />
      </label>
      <label className="check-row"><input type="checkbox" disabled={busy} checked={emailAvailable} onChange={event => setEmailAvailable(event.target.checked)} />{t("account.integrated.emailAvailable")}</label>
      <label className="field"><span className="label">{t("account.enrollment.mobile")}</span>
        <input type="tel" autoComplete="tel" maxLength={32} disabled={busy || !phoneAvailable} value={phone} onChange={event => setPhone(event.target.value)} />
      </label>
      <label className="check-row"><input type="checkbox" disabled={busy} checked={phoneAvailable} onChange={event => setPhoneAvailable(event.target.checked)} />{t("account.integrated.mobileAvailable")}</label>
      {emailAvailable && phoneAvailable && email.trim() && phone.trim() && <label className="field"><span className="label">{t("account.enrollment.firstCode")}</span>
        <select disabled={busy} value={channel} onChange={event => setChannel(event.target.value === "sms" ? "sms" : "email")}>
          <option value="email">{t("account.login.email")}</option>
          <option value="sms">{t("account.enrollment.mobile")}</option>
        </select>
      </label>}
    </>}
    {(stage === "primary" || stage === "secondary") && <>
      <p>{t("account.enrollment.codeDestination")} <bdi>{stage === "primary" ? primary : secondary}</bdi></p>
      <label className="field"><span className="label">{t("account.enrollment.code")}</span>
        <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required disabled={busy} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 10))} />
      </label>
    </>}
    {stage === "link" && <p>{t("account.enrollment.linkHelp")} <bdi>{secondary}</bdi></p>}
    {stage === "password" && <>
      <p>{t("account.enrollment.passwordHelp")}</p>
      <label className="field"><span className="label">{t("account.login.password")}</span>
        <PasswordField autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} value={password} onChange={event => setPassword(event.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
      </label>
      <label className="field"><span className="label">{t("account.login.confirmPassword")}</span>
        <PasswordField autoComplete="new-password" required minLength={12} maxLength={128} disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} showLabel={t("account.login.showPassword")} hideLabel={t("account.login.hidePassword")} />
      </label>
    </>}
    <button className="primary-button" type="submit" disabled={busy || stage === "complete" || (stage === "details" && !(emailAvailable && email.trim()) && !(phoneAvailable && phone.trim()))}>
      {t(busy ? "account.login.working" : stage === "details" || stage === "link" ? "account.enrollment.sendCode"
        : stage === "primary" || stage === "secondary" ? "account.login.verifyOtp"
        : stage === "password" ? "account.enrollment.setPassword" : "account.login.continue")}
    </button>
    {(stage === "primary" || stage === "password") && <button type="button" className="secondary-button" disabled={busy} onClick={() => void requestAnotherCode()}>{t("account.enrollment.resendCode")}</button>}
    {stage === "primary" && !resume && !identity && <button type="button" className="secondary-button" disabled={busy} onClick={() => {
      clearSupporterEnrollmentContinuation(); setContinuation(null); setPrimary(""); setSecondary(""); setCode(""); setStage("details"); setMessage("");
    }}>{t("account.login.useAnotherAccount")}</button>}
    {stage === "secondary" && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setCode(""); setStage("link"); }}>{t("account.enrollment.resendCode")}</button>}
    {(stage === "link" || stage === "secondary") && identity && <button type="button" className="secondary-button" disabled={busy} onClick={() => void guarded(() => finish(identity), "account.enrollment.unavailable")}>{t("account.enrollment.finishWithOne")}</button>}
    {message && <p role="status" aria-live="polite">{t(message)}</p>}
  </form>;
}
