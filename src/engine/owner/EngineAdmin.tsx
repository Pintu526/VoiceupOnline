import { useEffect, useState, type FormEvent } from "react";
import { Trouble } from "../saas/ready/Ready";
import { translateReady } from "../saas/ready/copy";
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
import { StatusText } from "../../design/kit";
import { adminWord, type AdminWord } from "./adminWords";
import "./engineAdmin.css";
import { OwnerLifecyclePanel } from "./lifecycle/OwnerLifecyclePanel";
import { lifecycleCopy } from "./lifecycle/lifecycleCopy";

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
    return <main className="eo-guide" id="engine-content"><Trouble code="engine_not_set_up" locale={locale} /></main>;
  }
  if (admission.status === "idle" || admission.status === "loading") {
    return <main className="eo-guide" id="engine-content"><p role="status">{t("adminChecking")}</p></main>;
  }
  if (admission.status === "denied") {
    return (
      <main className="eo-guide" id="engine-content">
        <h1>{t(signedIn ? "adminTitle" : "adminSignInTitle")}</h1>
        {signedIn ? (
          <>
            <p role="alert"><strong>{t("adminNoAccess")}</strong></p><p>{t("adminNoAccessHelp")}</p>
            <div className="es-actions" style={{ justifyContent: "flex-start" }}><a className="vu-button" data-variant="primary" href="/engine/apps/business">{translateReady(locale)("mine")}</a>
            <button type="button" className="vu-button" data-variant="outline" onClick={() => { void signOut(); }}>{t("adminSignOut")}</button></div>
            {signOutFailed && <p role="alert">{t("adminSignOutFailed")}</p>}
          </>
        ) : (
          <form className="es-form ea-signin" onSubmit={(event) => { void submit(event); }}>
            <label>{t("adminEmail")}<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label>{t("adminPassword")}<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            {failed && <p role="alert">{t("adminSignInFailed")}</p>}
            <button type="submit" className="vu-button" data-variant="primary" disabled={busy}>{t("adminSignIn")}</button>
          </form>
        )}
      </main>
    );
  }

  const sections: AdminWord[] = admission.admission === "platform_owner" ? ["customers", "blueprints", "plan", "billing", "support", "governance", "applications", "registry"] : ["governance", "applications", "registry"];
  return (
    <main className="ea-page" id="engine-content">
      <nav className="ea-nav" aria-label={adminWord(locale, "sections")}><ul>{admission.admission === "platform_owner" && <li><a href="#lifecycle">{lifecycleCopy(locale, "title")}</a></li>}{sections.map((key) => <li key={key}><a href={`#${key}`}>{adminWord(locale, key)}</a></li>)}</ul></nav>
      <div className="ea-body">
      <div className="eo-page-title">
        <div><h1>{t("adminTitle")}</h1><p className="eo-lede">{t("adminIntro")} {t(admission.admission === "platform_owner" ? "adminAccessPlatform" : "adminAccessApplication")}</p></div>
        <button type="button" className="vu-button" data-variant="outline" onClick={() => { void signOut(); }}>{t("adminSignOut")}</button>
      </div>
      {signOutFailed && <p role="alert">{t("adminSignOutFailed")}</p>}
      <PlatformPanel locale={locale} />
      {admission.admission === "platform_owner" && <div className="ea-section" id="lifecycle"><OwnerLifecyclePanel locale={locale} /></div>}
      <div className="ea-section" id="governance"><GovernanceAdministrationPanel
        applicationId="engine"
        scope={admission.admission === "platform_owner" ? "platform" : "application"}
        title={adminWord(locale, "governance")}
      /></div>
      <div className="ea-section" id="applications"><EngineApplicationManager locale={locale} /></div>
      <section className="ea-section" id="registry" aria-labelledby="engine-admin-registry">
        <h3 id="engine-admin-registry">{t("adminRegistry")}</h3>
        <ul className="ea-blocks">
          {capabilitySources.map(({ key, state, scope }) => (
            <li key={key}><strong>{key.split("@")[0]}</strong><StatusText tone={state === "existing" ? "ok" : state === "limited" ? "wait" : "plain"}>{t(stateLabel[state])}</StatusText><span>{t(scopeLabel[scope])}</span></li>
          ))}
        </ul>
      </section>
      </div>
    </main>
  );
}
