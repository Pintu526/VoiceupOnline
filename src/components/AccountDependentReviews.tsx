import { useRef, useState, type SyntheticEvent } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { getCurrentSupporterIdentity, getSupporterAuthClient } from "../supporterAuth.ts";
import { createDependentInvitation } from "../dependentAccounts.ts";

type Decision = "approved" | "rejected";
interface ActivationReview { accountId: string; chosenId: string }
interface ParticipationReview { id: string; chosenId: string; workspaceId: string; campaignId: string; campaignTitle: string }
interface ReviewQueue { activations: ActivationReview[]; participations: ParticipationReview[] }

export function AccountDependentReviews({ authUserId }: { authUserId: string }) {
  const { t } = useTranslation();
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [invitationUrl, setInvitationUrl] = useState("");
  const inFlight = useRef(false);

  async function readQueue() {
    const result = await getSupporterAuthClient().rpc<ReviewQueue>("voiceup_list_dependent_reviews", {
      p_expected_auth_user_id: authUserId
    });
    if (result.error || !result.data || !Array.isArray(result.data.activations) || !Array.isArray(result.data.participations)) {
      throw new Error("dependent_reviews_unavailable");
    }
    if ((await getCurrentSupporterIdentity())?.id !== authUserId) throw new Error("account_changed");
    setQueue(result.data);
  }

  async function run(operation: () => Promise<void>, success = "") {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    setRefreshFailed(false);
    try {
      if ((await getCurrentSupporterIdentity())?.id !== authUserId) throw new Error("account_changed");
      await operation();
      setMessage(success);
    } catch {
      setQueue(null);
      setMessage("account.dependentReviews.unavailable");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    if (event.currentTarget.open) void run(readQueue);
  }

  async function decide(item: ActivationReview | ParticipationReview, decision: Decision) {
    await run(async () => {
      const client = getSupporterAuthClient();
      const result = "accountId" in item
        ? await client.rpc<string>("voiceup_decide_dependent_activation", { p_dependent_id: item.accountId, p_decision: decision })
        : await client.rpc<string>("voiceup_decide_dependent_participation", {
          p_participation_id: item.id, p_workspace_id: item.workspaceId, p_campaign_id: item.campaignId, p_decision: decision
        });
      if (result.error || result.data !== decision) throw new Error("dependent_decision_unavailable");
      if ((await getCurrentSupporterIdentity())?.id !== authUserId) throw new Error("account_changed");
      setQueue(null);
      try {
        await readQueue();
      } catch {
        if ((await getCurrentSupporterIdentity())?.id !== authUserId) throw new Error("account_changed");
        setRefreshFailed(true);
      }
    }, decision === "approved" ? "account.dependentReviews.approved" : "account.dependentReviews.rejected");
  }

  async function createInvitation() {
    await run(async () => {
      const invitation = await createDependentInvitation(authUserId);
      const url = new URL("/login", window.location.origin);
      url.searchParams.set("dependent_invitation", invitation.invitationToken);
      setInvitationUrl(url.href);
    }, "dependentRegistration.invitationCreated");
  }

  function actions(item: ActivationReview | ParticipationReview) {
    return <div className="account-card-actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void decide(item, "approved")}>{t("account.dependentReviews.approve")}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void decide(item, "rejected")}>{t("account.dependentReviews.reject")}</button>
    </div>;
  }

  return <details className="account-state-card" onToggle={onToggle}>
    <summary>{t("account.dependentReviews.title")}</summary>
    <div className="form-stack" aria-busy={busy}>
      <p>{t("dependentRegistration.invitationPrivacy")}</p>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void createInvitation()}>{t("dependentRegistration.createInvitation")}</button>
      {invitationUrl && <label className="field"><span className="label">{t("dependentRegistration.privateLink")}</span><input readOnly value={invitationUrl} onFocus={event => event.currentTarget.select()} /></label>}
      {busy && <p role="status">{t("account.login.working")}</p>}
      {message && <p role="status">{t(message)}</p>}
      {refreshFailed && <p role="status">{t("account.dependentReviews.refreshFailed")}</p>}
      {queue && <div>
        <section aria-label={t("account.dependentReviews.activations")}>
          <h3>{t("account.dependentReviews.activations")}</h3>
          {queue.activations.length === 0 ? <p>{t("account.dependentReviews.none")}</p> : <ul>
            {queue.activations.map(item => <li key={item.accountId}><bdi>{item.chosenId}</bdi>{actions(item)}</li>)}
          </ul>}
        </section>
        <section aria-label={t("account.dependentReviews.participations")}>
          <h3>{t("account.dependentReviews.participations")}</h3>
          {queue.participations.length === 0 ? <p>{t("account.dependentReviews.none")}</p> : <ul>
            {queue.participations.map(item => <li key={item.id}><bdi>{item.chosenId}</bdi> · <bdi>{item.campaignTitle}</bdi>{actions(item)}</li>)}
          </ul>}
        </section>
      </div>}
      <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(readQueue)}>{t("account.dependentReviews.refresh")}</button>
    </div>
  </details>;
}
