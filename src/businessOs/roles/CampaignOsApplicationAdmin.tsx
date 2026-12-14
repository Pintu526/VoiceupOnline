import { useState, type FormEvent } from "react";
import { useTranslation } from "../../i18n/useTranslation";
import { legacyCampaignAdminPath } from "./legacyCampaignAdminPath";
import { GovernanceAdministrationPanel } from "../governance/GovernanceAdministrationPanel";

export function CampaignOsApplicationAdmin({ onSignOut }: { onSignOut: () => boolean | Promise<boolean> }) {
  const { t } = useTranslation();
  const tx = (key: string) => t(`campaignOsApplicationAdmin.${key}`);
  const [slug, setSlug] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  async function confirmSignOut() {
    setSignOutFailed(false);
    let ok = false;
    try { ok = (await onSignOut()) === true; } catch { ok = false; }
    if (!ok) setSignOutFailed(true);
  }

  function openCampaign(event: FormEvent) {
    event.preventDefault();
    const path = legacyCampaignAdminPath(slug);
    setInvalid(!path);
    if (path) window.location.assign(path);
  }

  return (
    <main className="login-shell" aria-labelledby="campaignos-app-admin-title">
      <section className="login-layout" style={{ maxWidth: 880, margin: "0 auto", padding: "24px 16px", display: "grid", gap: 20 }}>
        <header>
          <span className="eyebrow">{tx("eyebrow")}</span>
          <h1 id="campaignos-app-admin-title">{tx("title")}</h1>
          <p>{tx("intro")}</p>
        </header>
        <article className="panel" aria-labelledby="campaignos-app-admin-access">
          <h2 id="campaignos-app-admin-access">{tx("accessTitle")}</h2>
          <p>{tx("accessScope")}</p>
        </article>
        <article className="panel" aria-labelledby="campaignos-app-admin-open">
          <h2 id="campaignos-app-admin-open">{tx("openCampaignTitle")}</h2>
          <p>{tx("openCampaignHelp")}</p>
          <form onSubmit={openCampaign} style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "end" }}>
            <label style={{ display: "grid", gap: 6, flex: "1 1 240px" }}>
              <span>{tx("slugLabel")}</span>
              <input
                value={slug}
                onChange={(event) => { setSlug(event.target.value); setInvalid(false); }}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={invalid}
                aria-describedby={invalid ? "campaignos-app-admin-slug-error" : undefined}
              />
            </label>
            <button type="submit" className="primary-button">{tx("openAction")}</button>
          </form>
          {invalid && <p id="campaignos-app-admin-slug-error" role="alert">{tx("slugInvalid")}</p>}
        </article>
        <article className="panel" aria-labelledby="campaignos-app-admin-restricted">
          <h2 id="campaignos-app-admin-restricted">{tx("restrictedTitle")}</h2>
          <p>{tx("restrictedBody")}</p>
        </article>
        <GovernanceAdministrationPanel
          applicationId="campaignos"
          scope="application"
          title="CampaignOS application governance"
        />
        <div>
          {confirmingSignOut ? (
            <div role="alertdialog" aria-labelledby="campaignos-app-admin-signout-note">
              <p id="campaignos-app-admin-signout-note">{tx("signOutNote")}</p>
              <button type="button" className="primary-button" onClick={() => { void confirmSignOut(); }}>{tx("signOutConfirm")}</button>{" "}
              <button type="button" className="secondary-button" onClick={() => { setConfirmingSignOut(false); setSignOutFailed(false); }}>{tx("signOutCancel")}</button>
              {signOutFailed && <p role="alert">{tx("signOutFailed")}</p>}
            </div>
          ) : (
            <button type="button" className="secondary-button" onClick={() => setConfirmingSignOut(true)}>{tx("signOut")}</button>
          )}
        </div>
      </section>
    </main>
  );
}
