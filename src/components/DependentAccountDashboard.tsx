import { LogOut, Megaphone, ShieldCheck } from "lucide-react";
import { LanguageSwitcher, useTranslation } from "../i18n";
import type { DependentAccountManifest } from "../dependentAccounts.ts";

export function DependentAccountDashboard({ manifest, onSignOut, onRefresh }: {
  manifest: DependentAccountManifest;
  onSignOut(): void;
  onRefresh?(): void;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t("dependentDashboard." + key);
  const statusLabel = (status: string) => tr(["pending", "approved", "rejected"].includes(status) ? status : "unknown");
  return <main className="account-shell account-supporter-v2-shell">
    <header className="account-header account-supporter-v2-header">
      <a className="brand" href="/account" aria-label={t("account.dashboard.portal.productName")}><span className="brand-mark"><Megaphone size={22} /></span><span><strong>VoiceUp</strong><small>{tr("title")}</small></span></a>
      <div className="account-header-actions"><LanguageSwitcher /><span className="account-identity"><bdi>{manifest.chosenId}</bdi></span>
        <button className="secondary-button" type="button" onClick={onSignOut}><LogOut size={16} /> {t("account.dashboard.signOut")}</button></div>
    </header>
    <section className="account-switcher">
      <span className="eyebrow">{tr("contactFree")}</span>
      <h1>{tr("permanentId")}</h1>
      <p><bdi>{manifest.accountId}</bdi></p>
      <div className="account-state-card"><ShieldCheck size={30} /><h2>{tr("security")}</h2>
        <p>{tr("activation")}: <strong>{statusLabel(manifest.approvalStatus)}</strong></p>
        <p>{tr("privacy")}</p>
        <p>{tr("restrictedRecovery")}</p></div>
      <section className="account-state-card"><h2>{tr("participation")}</h2>
        {manifest.participations.length === 0 ? <p>{tr("empty")}</p> : <ul>
          {manifest.participations.map(item => <li key={item.id}><bdi>{item.campaignId}</bdi>: <strong>{statusLabel(item.decision)}</strong>
            {item.decision !== "approved" && <p>{tr("notCounted")}</p>}</li>)}
        </ul>}
        <p>{tr("requestHelp")}</p>
        {onRefresh && <button className="secondary-button" type="button" onClick={onRefresh}>{t("account.dependentReviews.refresh")}</button>}
      </section>
    </section>
  </main>;
}
