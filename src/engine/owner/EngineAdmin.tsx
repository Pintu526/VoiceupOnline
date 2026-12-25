import { useEffect, useState, type FormEvent } from "react";
import {
  administrativeAdmissionDependencies,
  getCurrentAuthUser,
  getCurrentAuthSession,
  isSupabaseAuthAvailable,
  signInWithSupabase,
  signOutSupabase
} from "../../backend";
import { canStartAdministrativeLogin } from "../../businessOs/roles/administrativeLoginSession";
import { useAdministrativeAdmission } from "../../businessOs/roles/useAdministrativeAdmission";
import { capabilitySources } from "../businessRegistry";
import type { OwnerKey, OwnerTranslate } from "./copy";
import { GovernanceAdministrationPanel } from "../../businessOs/governance/GovernanceAdministrationPanel";
import { EngineApplicationManager } from "./EngineApplicationManager";
import { PlatformPanel } from "../saas/PlatformPanel";
import type { Locale } from "../ui/copy";

const stateLabel: Record<string, OwnerKey> = {
  existing: "existingReadiness",
  limited: "limitedReadiness",
  planned: "plannedReadiness"
};
const scopeLabel: Record<string, OwnerKey> = {
  workspace: "scopeWorkspace",
  installation: "scopeInstallation",
  campaign: "scopeCampaign"
};

export default function EngineAdmin({ t, locale }: { t: OwnerTranslate; locale: Locale }) {
  const [epoch, setEpoch] = useState(0);
  const admission = useAdministrativeAdmission(
    "engine",
    isSupabaseAuthAvailable,
    administrativeAdmissionDependencies,
    epoch
  );
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  useEffect(() => {
    if (admission.status !== "denied") return;
    let current = true;
    void getCurrentAuthUser()
      .then((user) => { if (current) setSignedIn(Boolean(user)); })
      .catch(() => { if (current) setSignedIn(false); });
    return () => { current = false; };
  }, [admission.status, epoch]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const session = await getCurrentAuthSession();
      const user = await getCurrentAuthUser();
      if (!canStartAdministrativeLogin(session, user, email)) { setFailed(true); return; }
      await signInWithSupabase(email.trim(), password);
      setPassword("");
      setEpoch((value) => value + 1);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setSignOutFailed(false);
    try {
      await signOutSupabase();
      if (await getCurrentAuthUser()) {
        setSignOutFailed(true);
        return;
      }
      setSignedIn(false);
      setEpoch((value) => value + 1);
    } catch {
      setSignOutFailed(true);
    }
  }

  if (!isSupabaseAuthAvailable) {
    return <main className="eo-guide" id="engine-content"><p role="alert">{t("adminUnavailable")}</p></main>;
  }
  if (admission.status === "idle" || admission.status === "loading") {
    return <main className="eo-guide" id="engine-content"><p role="status">{t("adminChecking")}</p></main>;
  }
  if (admission.status === "denied") {
    return (
      <main className="eo-guide" id="engine-content">
        <h1>{t("adminSignInTitle")}</h1>
        {signedIn ? (
          <>
            <p role="alert">{t("adminNoAccess")}</p>
            <button type="button" className="vu-button" data-variant="outline" onClick={() => { void signOut(); }}>{t("adminSignOut")}</button>
            {signOutFailed && <p role="alert">{t("adminSignOutFailed")}</p>}
          </>
        ) : (
          <form onSubmit={(event) => { void submit(event); }}>
            <label>{t("adminEmail")}<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label>{t("adminPassword")}<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            {failed && <p role="alert">{t("adminSignInFailed")}</p>}
            <button type="submit" className="vu-button" data-variant="primary" disabled={busy}>{t("adminSignIn")}</button>
          </form>
        )}
      </main>
    );
  }

  return (
    <main className="eo-guide eo-wide" id="engine-content">
      <div className="eo-page-title">
        <h1>{t("adminTitle")}</h1>
        <button type="button" className="vu-button" data-variant="outline" onClick={() => { void signOut(); }}>{t("adminSignOut")}</button>
      </div>
      {signOutFailed && <p role="alert">{t("adminSignOutFailed")}</p>}
      <p>{t("adminIntro")}</p>
      <p>{t(admission.admission === "platform_owner" ? "adminAccessPlatform" : "adminAccessApplication")}</p>
      <PlatformPanel locale={locale} />
      <GovernanceAdministrationPanel
        applicationId="engine"
        scope={admission.admission === "platform_owner" ? "platform" : "application"}
        title="Engine governance"
      />
      <EngineApplicationManager />
      <section aria-labelledby="engine-admin-registry">
        <h2 id="engine-admin-registry">{t("adminRegistry")}</h2>
        <ul>
          {capabilitySources.map(({ key, state, scope }) => (
            <li key={key}><strong>{key.split("@")[0]}</strong> · {t(stateLabel[state])} · {t(scopeLabel[scope])}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}
