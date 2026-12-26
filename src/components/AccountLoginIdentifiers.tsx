import { here } from "../i18n/phrases";
import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import {
  requestSecondarySupporterIdentifier,
  requestSupporterIdentifierOtp,
  verifySecondarySupporterIdentifier,
  verifySupporterIdentifierOtp
} from "../supporterAuth.ts";
import { normalizeLoginIdentifier } from "../universalIdentity.ts";

interface AccountLoginIdentifiersProps {
  authUserId: string;
  permanentAccountId?: string;
  email: string;
  phone?: string;
}

export function AccountLoginIdentifiers({ authUserId, permanentAccountId, email, phone }: AccountLoginIdentifiersProps) {
  const { t } = useTranslation();
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [updatedIdentifiers, setUpdatedIdentifiers] = useState<{ email?: string; phone?: string }>({});
  const [pending, setPending] = useState<{ value: string; current?: string; step: "reauth" | "verify" | "current_email" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const currentPrincipal = useRef(authUserId);
  currentPrincipal.current = authUserId;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const principal = authUserId;
    try {
      if (pending) {
        if (pending.step === "reauth" && pending.current) {
          const identity = await verifySupporterIdentifierOtp(pending.current, code);
          if (currentPrincipal.current !== principal || identity.id !== principal) throw new Error("account_changed");
          await requestSecondarySupporterIdentifier(pending.value, principal, undefined, true);
          if (currentPrincipal.current !== principal) return;
          setPending({ ...pending, step: "verify" });
          setCode("");
          setMessage("account.enrollment.codeSent");
          return;
        }
        const verified = await verifySecondarySupporterIdentifier(pending.value, code, principal, undefined, {
          replaceExisting: Boolean(pending.current), currentEmailCode: pending.step === "current_email"
        });
        if (currentPrincipal.current !== principal) return;
        if (verified === "current_email_code_required") {
          setPending({ ...pending, step: "current_email" });
          setCode("");
          setMessage("account.enrollment.currentEmailCode");
          return;
        }
        setPending(null);
        const next = normalizeLoginIdentifier(pending.value);
        if (next && next.kind !== "chosen_user_id") setUpdatedIdentifiers(values => ({ ...values, [next.kind]: next.value }));
        setIdentifier("");
        setCode("");
        setMessage("account.enrollment.identifierVerified");
      } else {
        const next = normalizeLoginIdentifier(identifier);
        if (!next || next.kind === "chosen_user_id") throw new Error("invalid_identifier");
        const current = updatedIdentifiers[next.kind] ?? (next.kind === "email" ? email : phone);
        if (current && current !== next.value) {
          await requestSupporterIdentifierOtp(current);
          if (currentPrincipal.current !== principal) return;
          setPending({ value: next.value, current, step: "reauth" });
          setMessage("account.enrollment.confirmCurrent");
          return;
        }
        const result = await requestSecondarySupporterIdentifier(next.value, principal);
        if (currentPrincipal.current !== principal) return;
        if (result === "already_verified") {
          setMessage("account.enrollment.identifierVerified");
        } else {
          setPending({ value: next.value, step: "verify" });
          setMessage("account.enrollment.codeSent");
        }
      }
    } catch {
      if (currentPrincipal.current === principal) {
        setCode("");
        setMessage("account.enrollment.linkFailed");
      }
    } finally {
      inFlight.current = false;
      if (currentPrincipal.current === principal) setBusy(false);
    }
  }

  return (
    <details className="account-state-card">
      <summary>{t("account.enrollment.manageIdentifiers")}</summary>
      {permanentAccountId && <><p className="v-acct-number">{here("Your account number")} <bdi>{permanentAccountId}</bdi><button type="button" className="secondary-button" onClick={() => void navigator.clipboard.writeText(permanentAccountId).then(() => setCopied(true), () => undefined)}>{here(copied ? "Copied" : "Copy")}</button></p><p>{here("Give this number to somebody who wants to invite you to a role.")}</p></>}
      {(updatedIdentifiers.email ?? email) && <p>{t("account.login.email")} <bdi>{updatedIdentifiers.email ?? email}</bdi></p>}
      {(updatedIdentifiers.phone ?? phone) && <p>{t("account.enrollment.mobile")} <bdi>{updatedIdentifiers.phone ?? phone}</bdi></p>}
      <p>{t("account.enrollment.manageHelp")}</p>
      <form className="form-stack" onSubmit={submit} aria-busy={busy}>
        <label className="field">
          <span className="label">{t("account.enrollment.identifier")}</span>
          <input required autoComplete="off" value={identifier} readOnly={Boolean(pending)} disabled={busy} onChange={event => setIdentifier(event.target.value)} />
        </label>
        {pending && <label className="field">
          <span className="label">{t("account.enrollment.code")}</span>
          <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" value={code} disabled={busy} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 10))} />
        </label>}
        <button className="secondary-button" disabled={busy} type="submit">{t(busy ? "account.login.working" : pending ? "account.login.verifyOtp" : "account.enrollment.sendCode")}</button>
        {pending && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setPending(null); setCode(""); setMessage(""); }}>{t("account.enrollment.resendCode")}</button>}
        {message && <p role="status" aria-live="polite">{t(message)}</p>}
      </form>
    </details>
  );
}
