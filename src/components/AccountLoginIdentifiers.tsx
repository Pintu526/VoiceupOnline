import { useRef, useState, type FormEvent } from "react";
import {
  requestSecondarySupporterIdentifier,
  verifySecondarySupporterIdentifier
} from "../supporterAuth.ts";

interface AccountLoginIdentifiersProps {
  authUserId: string;
  permanentAccountId?: string;
  email: string;
  phone?: string;
}

export function AccountLoginIdentifiers({ authUserId, permanentAccountId, email, phone }: AccountLoginIdentifiersProps) {
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
        await verifySecondarySupporterIdentifier(pending, code, principal);
        if (currentPrincipal.current !== principal) return;
        setPending(null);
        setIdentifier("");
        setCode("");
        setMessage("Login ID verified. Both login IDs use your existing password. Refresh this page to see the updated account details.");
      } else {
        const result = await requestSecondarySupporterIdentifier(identifier, principal);
        if (currentPrincipal.current !== principal) return;
        if (result === "already_verified") {
          setMessage("This login ID is already verified on your account.");
        } else {
          setPending(identifier.trim());
          setMessage("Enter the expiring verification code sent to the login ID you are adding.");
        }
      }
    } catch {
      if (currentPrincipal.current === principal) {
        setCode("");
        setMessage("This login ID could not be linked. Check the code or use a different login ID. Your existing account and password remain available.");
      }
    } finally {
      inFlight.current = false;
      if (currentPrincipal.current === principal) setBusy(false);
    }
  }

  return (
    <details className="account-state-card">
      <summary>Account login IDs</summary>
      {permanentAccountId && <p>Permanent account ID: {permanentAccountId}</p>}
      {email && <p>Email: {email}</p>}
      {phone && <p>Mobile: {phone}</p>}
      <p>Add an email or mobile login ID to this account after verifying ownership.</p>
      <form className="form-stack" onSubmit={submit} aria-busy={busy}>
        <label className="field">
          <span className="label">Email or mobile (include country code)</span>
          <input required autoComplete="off" value={identifier} readOnly={Boolean(pending)} disabled={busy} onChange={event => setIdentifier(event.target.value)} />
        </label>
        {pending && <label className="field">
          <span className="label">Verification code</span>
          <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" value={code} disabled={busy} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 10))} />
        </label>}
        <button className="secondary-button" disabled={busy} type="submit">{busy ? "Working…" : pending ? "Verify login ID" : "Send verification code"}</button>
        {pending && <button type="button" className="secondary-button" disabled={busy} onClick={() => { setPending(null); setCode(""); setMessage(""); }}>Use another login ID</button>}
        {message && <p role="status" aria-live="polite">{message}</p>}
      </form>
    </details>
  );
}
