import { InvitationCard } from "../organise/InvitationCard";
import { forgetInvitation, invitationHere } from "../organise/invitation.ts";
import { createSupabaseRoleManagementService } from "../businessOs/roles/supabaseRoleService";
import { SupportContactLine } from "../support/SupportContact";
import { here } from "../i18n/phrases";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BriefcaseBusiness,
  LogOut,
  Megaphone,
  ShieldCheck,
  UserRound,
  UsersRound
} from "lucide-react";
import { LanguageSwitcher } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";
import {
  AccountAccessError,
  getAuthorizedDestinations,
  getDestinationWorkspaceSelection,
  loadOwnedSupporterDashboard,
  loadVoiceupAccessManifest,
  loadAccountEntryAccessManifest,
  resolveAutomaticDestination,
  selectVoiceupWorkspace,
  writeUnifiedLoginHandoff,
  type AccessDestination,
  type SupporterDashboardModel,
  type VoiceupAccessManifest
} from "../accountAccess.ts";
import { getCurrentSupporterIdentity, getSupporterAuthClient, logoutSupporter } from "../supporterAuth.ts";
import { subscribeWorkspaceEditingContextInvalidation } from "../backend";
import { clearAccountFieldCollectionRecovery } from "../fieldCollectionRecovery";
import { SupporterDashboardV2 } from "./SupporterDashboardV2";
import { AccountLoginIdentifiers } from "../components/AccountLoginIdentifiers";
import { AccountDependentReviews } from "../components/AccountDependentReviews";
import { ParticipantProfileCompletion } from "../components/ParticipantProfileCompletion";
import { DependentAccountDashboard } from "../components/DependentAccountDashboard";
import { loadDependentAccountManifest, type DependentAccountManifest } from "../dependentAccounts.ts";

interface VoiceupAccountPageProps {
  supporterAccountId?: string;
}

function compactLocation(location: Record<string, string>): string {
  return ["village", "ward", "panchayat", "block", "district", "state", "country"]
    .map((key) => location[key]?.trim())
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(", ");
}

/** Where each entry leads, in words for the person; the entries themselves come from the server's list. */
function destinationTitle(destination: AccessDestination) { return destination.kind === "field_collection" ? here("Collect signatures on paper") : destination.kind === "platform" ? here("VoiceUp platform administration") : destination.title; }
function destinationDetail(destination: AccessDestination, manifest: VoiceupAccessManifest) {
  const campaign = (id?: string) => manifest.supporterOwnerships.find((item) => item.campaignId === id)?.campaignTitle ?? manifest.workspaceMemberships.find((item) => item.workspaceId === destination.workspaceId)?.workspaceName ?? "";
  if (destination.kind === "platform") return here("Platform owner");
  if (destination.kind === "campaign_admin") return here("You look after this campaign");
  if (destination.kind === "field_collection") return campaign(destination.campaignId);
  if (destination.kind === "coordinator") { const own = manifest.coordinatorBindings.find((item) => `coordinator:${item.coordinatorId}` === destination.id); return here("Coordinator for {place}").replace("{place}", own?.geography?.name || campaign(own?.campaignIds[0])); }
  if (destination.kind === "supporter") return here(/volunteer/.test(destination.detail) ? "You support this campaign and help as a volunteer" : "You support this campaign");
  return here(/owner|admin/.test(destination.detail) ? "You run this workspace" : "You work in this workspace");
}

export function VoiceupAccountPage({ supporterAccountId }: VoiceupAccountPageProps) {
  const { t } = useTranslation();
  const translationRef = useRef(t);
  translationRef.current = t;
  const manageIdentifiers = new URLSearchParams(window.location.search).get("manage") === "identifiers";
  // Somebody who comes with an invitation answers it here before going on to a workspace.
  const [invitation, setInvitation] = useState(() => invitationHere(window.location.hash ?? "", window.sessionStorage));
  const invited = Boolean(invitation);
  const [manifest, setManifest] = useState<VoiceupAccessManifest | null>(null);
  const [dashboard, setDashboard] = useState<SupporterDashboardModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [dependentManifest, setDependentManifest] = useState<DependentAccountManifest | null>(null);
  const signingOut = useRef(false);
  const accountGeneration = useRef(0);
  const logoutObserved = useRef(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      const request = ++accountGeneration.current;
      const current = () => active && request === accountGeneration.current && !signingOut.current;
      setLoading(true);
      setManifest(null);
      setDashboard(null);
      setDependentManifest(null);
      setMessage("");
      if (signingOut.current) return;
      if (logoutObserved.current) {
        setLoading(false);
        setMessage(translationRef.current("account.dashboard.sessionExpired"));
        return;
      }
      try {
        const identity = await getCurrentSupporterIdentity();
        if (!current()) return;
        if (!identity) throw new AccountAccessError("authentication_required");
        if (identity.dependentAccount) {
          const dependent = await loadDependentAccountManifest(identity.id);
          const completionIdentity = await getCurrentSupporterIdentity();
          if (!current()) return;
          if (completionIdentity?.id !== identity.id) throw new AccountAccessError("authentication_required");
          setDependentManifest(dependent);
          return;
        }
        const nextManifest = await (supporterAccountId || manageIdentifiers
          ? loadVoiceupAccessManifest()
          : loadAccountEntryAccessManifest());
        if (!current()) return;
        const nextDashboard = supporterAccountId ? await loadOwnedSupporterDashboard(supporterAccountId) : null;
        const completionIdentity = await getCurrentSupporterIdentity();
        if (!current()) return;
        if (nextManifest.user.id !== identity.id || completionIdentity?.id !== identity.id) {
          throw new AccountAccessError("authentication_required");
        }
        setManifest(nextManifest);
        setDashboard(nextDashboard);
        if (supporterAccountId) {
          if (!nextDashboard) throw new AccountAccessError("supporter_dashboard_not_authorized");
        } else if (!manageIdentifiers && !invited) {
          const destination = resolveAutomaticDestination(nextManifest);
          if (destination && destination.path !== "/account") {
            const workspaceSelection = getDestinationWorkspaceSelection(destination);
            if (workspaceSelection) selectVoiceupWorkspace(workspaceSelection);
            writeUnifiedLoginHandoff(nextManifest, destination);
            window.location.replace(destination.path);
            return;
          }
        }
      } catch (error) {
        if (!current()) return;
        setManifest(null);
        setDashboard(null);
        setDependentManifest(null);
        if (error instanceof AccountAccessError) {
          if (error.code === "authentication_required" || error.code === "email_confirmation_required") {
            setMessage(translationRef.current("account.dashboard.sessionExpired"));
          } else if (error.code === "supporter_dashboard_not_authorized") {
            setMessage(translationRef.current("account.dashboard.unauthorized"));
          } else {
            setMessage(translationRef.current("account.dashboard.unavailable"));
          }
        } else {
          setMessage(translationRef.current("account.dashboard.unavailable"));
        }
      } finally {
        if (current()) setLoading(false);
      }
    }
    void load();
    const unsubscribe = subscribeWorkspaceEditingContextInvalidation(reason => {
      if (reason === "logout") {
        logoutObserved.current = true;
        void load();
      } else if (reason === "authentication_changed") {
        logoutObserved.current = false;
        void load();
      }
    });
    window.addEventListener("focus", load);
    return () => { active = false; accountGeneration.current += 1; unsubscribe(); window.removeEventListener("focus", load); };
  }, [supporterAccountId, reload, manageIdentifiers, invited]);

  const destinations = useMemo(() => manifest ? getAuthorizedDestinations(manifest) : [], [manifest]);
  const supporterLocation = dashboard ? compactLocation(dashboard.supporter.location) : "";

  function openDestination(destination: AccessDestination) {
    if (!manifest) return;
    const workspaceSelection = getDestinationWorkspaceSelection(destination);
    if (workspaceSelection) selectVoiceupWorkspace(workspaceSelection);
    writeUnifiedLoginHandoff(manifest, destination);
    window.location.assign(destination.path);
  }

  async function signOut() {
    if (signingOut.current) return;
    signingOut.current = true;
    accountGeneration.current += 1;
    const expectedPrincipal = manifest?.user.id ?? dependentManifest?.authUserId;
    const recoveryAccountKey = manifest?.user.permanentAccountId ?? dependentManifest?.accountId;
    setLoading(true);
    setManifest(null);
    setDashboard(null);
    setDependentManifest(null);
    try {
      if (!expectedPrincipal || (await getCurrentSupporterIdentity())?.id !== expectedPrincipal) throw new Error("account_changed");
      await clearAccountFieldCollectionRecovery(recoveryAccountKey ? { accountKey: recoveryAccountKey } : undefined);
      if ((await getCurrentSupporterIdentity())?.id !== expectedPrincipal) throw new Error("account_changed");
      await logoutSupporter();
      if (await getCurrentSupporterIdentity()) throw new Error("sign_out_not_confirmed");
      window.location.assign("/login");
    } catch {
      setMessage(t("accountSession.signOutFailed"));
      setLoading(false);
    } finally {
      signingOut.current = false;
    }
  }

  if (loading) {
    return (
      <main className="account-shell"><section className="account-state-card" aria-live="polite">
        <div className="app-loading-spinner" aria-hidden="true" />
        <h1>{t("account.dashboard.loading")}</h1>
      </section></main>
    );
  }
  if (dependentManifest) {
    return <DependentAccountDashboard manifest={dependentManifest} onSignOut={signOut} onRefresh={() => setReload(value => value + 1)} />;
  }
  if (message || !manifest) {
    return (
      <main className="account-shell"><section className="account-state-card">
        <ShieldCheck size={34} aria-hidden="true" />
        <h1>{t("account.dashboard.accessTitle")}</h1>
        <p>{message || t("account.dashboard.unavailable")}</p>
        <button className="secondary-button" type="button" onClick={() => { logoutObserved.current = false; setReload(value => value + 1); }}>{t("accountSession.retry")}</button>
        <a className="primary-link-button" href="/login">{t("account.dashboard.signIn")}</a>
        <SupportContactLine topic="My account" />
      </section></main>
    );
  }

  return (
    <main className={`account-shell account-supporter-v2-shell${dashboard ? "" : " civic-ink-account"} v-acct`}>
      <header className="account-header account-supporter-v2-header">
        <a className="brand" href="/account">
          <span className="brand-mark"><Megaphone size={22} /></span>
          <span><strong>VoiceUp</strong><small>{t("account.dashboard.portal.productName")}</small></span>
        </a>
        <div className="account-header-actions">
          <LanguageSwitcher />
          <span className="account-identity">{manifest.user.email || manifest.user.phone || manifest.user.permanentAccountId}</span>
          <button className="secondary-button" type="button" onClick={signOut}>
            <LogOut size={16} /> {t("account.dashboard.signOut")}
          </button>
        </div>
      </header>

      {invitation && <InvitationCard link={invitation} service={createSupabaseRoleManagementService(getSupporterAuthClient() as unknown as Parameters<typeof createSupabaseRoleManagementService>[0])} onSent={() => forgetInvitation(window.sessionStorage)} onDone={() => { forgetInvitation(window.sessionStorage); window.history.replaceState(null, "", "/account?manage=identifiers"); setInvitation(undefined); }} />}
      {dashboard ? (
        <SupporterDashboardV2
          key={dashboard.account.accountId}
          dashboard={dashboard}
          manifest={manifest}
          supporterLocation={supporterLocation}
          authorizedDestinationCount={destinations.length}
          onSwitchWorkspace={() => window.location.assign("/account")}
        />
      ) : (
        <section className="account-switcher" aria-labelledby="account-switcher-title">
          <h1 id="account-switcher-title">{t("account.dashboard.chooseWorkspace")}</h1>
          <p>{t("account.dashboard.chooseHelp")}</p>
          {destinations.length ? (
            <ul className="account-destination-grid">
              {destinations.map((destination) => (
                <li key={destination.id}><button type="button" disabled={destination.path === "/account"} onClick={() => openDestination(destination)}>
                  <span className="account-destination-icon">
                    {destination.kind === "supporter" ? <UserRound size={22} /> : destination.kind === "coordinator" ? <UsersRound size={22} /> : <BriefcaseBusiness size={22} />}
                  </span>
                  <span><strong>{destinationTitle(destination)}</strong><small>{destinationDetail(destination, manifest)}</small></span>
                  {destination.path !== "/account" && <ArrowRight size={18} aria-hidden="true" />}
                </button></li>
              ))}
            </ul>
          ) : (
            <div className="account-state-card account-no-access">
              <ShieldCheck size={30} />
              <h2>{t("account.dashboard.noAccessTitle")}</h2>
              <p>{t("account.dashboard.noAccess")}</p>
            </div>
          )}
        </section>
      )}
      <section className="v-acct-more" aria-labelledby="account-safety"><h2 id="account-safety">{here("Signing in and safety")}</h2>
      <AccountLoginIdentifiers
        key={manifest.user.id}
        authUserId={manifest.user.id}
        permanentAccountId={manifest.user.permanentAccountId}
        email={manifest.user.email}
        phone={manifest.user.phone}
      />
      {manifest.user.permanentAccountId && <AccountDependentReviews key={manifest.user.id + "-dependent-reviews"} authUserId={manifest.user.id} />}
      <ParticipantProfileCompletion key={manifest.user.id + "-participant-profile"} manifest={manifest} />
      </section>
    </main>
  );
}
