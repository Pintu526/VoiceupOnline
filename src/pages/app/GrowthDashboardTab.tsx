import { campaignFigures } from "../../metrics/campaignFigures";
import { HowCounted } from "../../metrics/HowCounted";
import { lazy, Suspense, useEffect, useState } from "react";
import type { Campaign, Organization, Signer } from "../../types";
import type { LeaderboardEntry } from "../../growth";
import type { GrowthRuntimeState } from "../../growth/lifecycle";
import { GrowthProvider } from "../../growth/providers/GrowthProvider";
import { useGrowth } from "../../growth/hooks/useGrowth";
import { Facts, StatusText } from "../../design/kit";
import { RegisterFoot, useRegister } from "../../design/more";
import { Empty } from "../../design/problem";
import { SectionTabs } from "../../ui/SectionTabs";
import { GrowthFunnelCohortsPanel } from "../../growth/components/GrowthFunnelCohortsPanel";
import { buildGrowthEngagementHubViewModel } from "../../growth/viewModels/engagementViewModel";
import { buildMerchantDashboardModel } from "../../growth/merchant";
import { buildRewardCenterModel } from "../../growth/rewards";
import { applyRewardRuntimeAction, type RewardRuntimeAction } from "../../growth/rewards/rewardRuntimeService";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";
import { getAuthContext, getGauPointsClient } from "../../backend";
import { GauPointsAdminPanel } from "../../growth/gauPoints/GauPointsAdminPanel";

const MerchantDashboard = lazy(() => import("../../growth/merchant/components/MerchantDashboard"));
const ActionCenter = lazy(() => import("../../growth/components/actionCenter/ActionCenter"));

type Part = "growth" | "invites" | "tasks" | "thanks" | "history";
const issued: Record<string, string> = { achievement_qualified: "The supporter reaches a goal", manual: "You decide", signature_verified: "The signature is verified" };
const windows = { today: 1, week: 7, month: 31, everything: Infinity } as const;
const daysAgo = (value: string) => { const at = new Date(value).getTime(); return Number.isNaN(at) ? Infinity : Math.floor((Date.now() - at) / 86_400_000); };

interface GrowthDashboardTabProps {
  executionScope?: { workspaceId: string; principalId: string };
  campaigns: Campaign[];
  activeCampaign: Campaign | undefined;
  organization: Organization;
  signers: Signer[];
  campaignSigners: Signer[];
  growthRuntime?: GrowthRuntimeState;
  onGrowthRuntimeChange: (updater: (current: GrowthRuntimeState) => GrowthRuntimeState) => void;
}

export function GrowthDashboardTab({
  executionScope,
  campaigns,
  activeCampaign,
  organization,
  signers,
  campaignSigners,
  growthRuntime,
  onGrowthRuntimeChange
}: GrowthDashboardTabProps) {
  return (
    <GrowthProvider input={{ executionScope, campaigns, activeCampaign, organization, signers, campaignSigners }}>
      <GrowthDashboardContent
        growthRuntime={growthRuntime}
        activeCampaign={activeCampaign}
        activeCampaignId={activeCampaign?.id}
        campaignSigners={campaignSigners}
        onGrowthRuntimeChange={onGrowthRuntimeChange}
      />
    </GrowthProvider>
  );
}

function GrowthDashboardContent({
  growthRuntime,
  activeCampaign,
  activeCampaignId,
  campaignSigners,
  onGrowthRuntimeChange
}: {
  growthRuntime?: GrowthRuntimeState;
  activeCampaign?: Campaign;
  activeCampaignId?: string;
  campaignSigners: Signer[];
  onGrowthRuntimeChange: (updater: (current: GrowthRuntimeState) => GrowthRuntimeState) => void;
}) {
  const { t, language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const { dashboardModel: model } = useGrowth();
  const [part, setPart] = useState<Part>("growth");
  const [board, setBoard] = useState<"overall" | "referral" | "field">("overall");
  const [period, setPeriod] = useState<keyof typeof windows>("month");
  const [gauPointsWorkspaceId, setGauPointsWorkspaceId] = useState("");

  useEffect(() => {
    let active = true;
    setGauPointsWorkspaceId("");

    getAuthContext()
      .then((context) => {
        if (active && context.workspaceMember && context.workspaceId) {
          setGauPointsWorkspaceId(context.workspaceId);
        }
      })
      .catch(() => {
        if (active) setGauPointsWorkspaceId("");
      });

    return () => {
      active = false;
    };
  }, []);
  const campaignWallets = (growthRuntime?.wallets ?? []).filter((wallet) =>
    activeCampaignId ? wallet.campaignId === activeCampaignId : true
  );
  const walletSummary = campaignWallets.reduce(
    (summary, wallet) => ({
      walletCredits: summary.walletCredits + wallet.balance.walletCredits,
      promotionCredits: summary.promotionCredits + wallet.balance.promotionCredits,
      contributionCredits: summary.contributionCredits + wallet.balance.contributionCredits,
      lifetimeGrowth: summary.lifetimeGrowth + wallet.balance.lifetimeGrowth
    }),
    { walletCredits: 0, promotionCredits: 0, contributionCredits: 0, lifetimeGrowth: 0 }
  );
  const recognitionDistribution = (growthRuntime?.supporterSnapshots ?? [])
    .filter((snapshot) => (activeCampaignId ? snapshot.campaignId === activeCampaignId : true))
    .reduce<Record<string, number>>((items, snapshot) => {
      const label = snapshot.currentRecognitionLevelName ?? t("growth.status.inProgress");
      return { ...items, [label]: (items[label] ?? 0) + 1 };
    }, {});
  const { engagement, intelligence } = buildGrowthEngagementHubViewModel({
    model,
    runtime: growthRuntime,
    activeCampaignId
  });
  const merchantDashboard = activeCampaign
    ? buildMerchantDashboardModel({
        merchants: activeCampaign.growthConfiguration?.merchants ?? [],
        redemptions: (growthRuntime?.redemptions ?? []).filter((item) => item.campaignId === activeCampaign.id),
        campaignLabels: { [activeCampaign.id]: activeCampaign.title },
        supporterLabels: Object.fromEntries(campaignSigners.map((signer) => [signer.id, signer.name || signer.phone || signer.id]))
      })
    : undefined;
  const rewardAnalytics = activeCampaign
    ? buildRewardCenterModel({
        campaign: activeCampaign,
        merchants: activeCampaign.growthConfiguration?.merchants ?? [],
        redemptions: (growthRuntime?.redemptions ?? []).filter((item) => item.campaignId === activeCampaign.id),
        coupons: (growthRuntime?.coupons ?? []).filter((item) => item.campaignId === activeCampaign.id),
        wishlists: (growthRuntime?.wishlists ?? []).filter((item) => item.campaignId === activeCampaign.id),
        wallet: campaignWallets[0] ?? { id: "aggregate-wallet", campaignId: activeCampaign.id, supporterId: "aggregate", balance: { walletCredits: 0, promotionCredits: 0, contributionCredits: 0, recognitionCredits: 0, bonusCredits: 0, redeemedCredits: 0, reservedCredits: 0, expiredCredits: 0, totalEarned: 0, totalContributed: 0, pendingPromotion: 0, lifetimeGrowth: 0, forecastCredits: 0, currentBalance: 0 }, history: [], updatedAt: new Date().toISOString() },
        supporterId: campaignSigners[0]?.id ?? "aggregate",
        wallets: campaignWallets
      }).analytics
    : undefined;
  const pendingRedemptions = (growthRuntime?.redemptions ?? []).filter(
    (item) => item.campaignId === activeCampaignId && (item.status === "reserved" || item.status === "pending" || item.status === "approved")
  );

  function handleRewardAction(action: RewardRuntimeAction) {
    if (!activeCampaign) return;
    onGrowthRuntimeChange((current) => applyRewardRuntimeAction({ runtime: current, campaign: activeCampaign, action }).runtime);
  }

  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const figures = campaignFigures(campaignSigners, activeCampaignId), thisWeek = figures.week, lastWeek = figures.weekBefore;
  const invited = campaignSigners.filter((signer) => Boolean(signer.referredBy)).length;
  const inviters = model.referrals.nodes.filter((node) => node.directSignatures > 0);
  const entries: LeaderboardEntry[] = model.leaderboards[board];
  const people = useRegister(entries, (entry) => entry.name, 10);
  const past = [
    ...engagement.feed.map((item) => ({ id: item.id, title: item.title, detail: item.description, at: item.timestamp })),
    ...(growthRuntime?.timeline ?? []).filter((record) => !activeCampaignId || record.campaignId === activeCampaignId).map((record) => ({ id: `t-${record.id}`, title: record.title, detail: "", at: record.timestamp }))
  ].filter((row, at, all) => all.findIndex((other) => other.title === row.title && other.at === row.at) === at && daysAgo(row.at) < windows[period]).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const history = useRegister(past, (row) => row.title);
  const certificate = intelligence.certificatePreview;
  const waiting = <p role="status">{say("Opening…")}</p>;
  const sum = (key: "reservedCredits" | "redeemedCredits") => campaignWallets.reduce((total, wallet) => total + wallet.balance[key], 0);

  return (
    <section className="v-run" aria-labelledby="grow-title">
      <header className="v-run-head">
        <h1 id="grow-title">{say("How the campaign grows")}</h1>
        <p>{say("Counted from your supporter records. Nothing here is estimated unless it says so.")}</p>
      </header>
      <Facts label={say("How the campaign grows")} items={[
        { label: say("Joined in the last 7 days"), value: number(thisWeek), note: `${number(lastWeek)} ${say("in the 7 days before")}` },
        { label: say("Supporters"), value: number(campaignSigners.length) },
        { label: say("Invited by a supporter"), value: number(invited), note: `${number(campaignSigners.length ? Math.round((invited / campaignSigners.length) * 100) : 0)}% ${say("of all supporters")}` },
        { label: say("Supporters who invited others"), value: number(inviters.length) }
      ]} />
      <SectionTabs label={say("Parts of Grow")} activeTab={part} onChange={(next) => setPart(next as Part)} tabs={[
        { id: "growth", label: say("Growth") }, { id: "invites", label: say("Who invites") }, { id: "tasks", label: say("Tasks") }, { id: "thanks", label: say("Thank-yous") }, { id: "history", label: say("History") }
      ]} />

      {part === "growth" && (campaignSigners.length === 0 ? <Empty title={say("No growth to show yet")}>{say("The first signatures fill this page.")}</Empty> : <><GrowthFunnelCohortsPanel campaignSigners={campaignSigners} /><HowCounted /></>)}

      {part === "invites" && <div className="v-run-part">
        {inviters.length === 0 && <Empty title={say("Nobody has invited anyone yet")}>{say("After signing, each supporter gets a link of their own to share. People who sign through it are counted here.")}</Empty>}
        {campaignSigners.length > 0 && <>
          <div className="v-run-bar"><label className="v-find"><span>{say("Show")}</span><select value={board} onChange={(event) => setBoard(event.target.value as typeof board)}><option value="overall">{say("Most active")}</option><option value="referral">{say("Most invitations")}</option><option value="field">{say("Field team")}</option></select></label></div>
          {entries.length === 0 ? <p>{t("growth.leaderboard.empty")}</p> : <>
            <table className="v-run-table"><thead><tr><th>{say("Name")}</th><th>{say("Place")}</th><th className="num">{say("Signed through them")}</th><th className="num">{say("Points")}</th></tr></thead>
              <tbody>{people.shown.map((entry) => <tr key={entry.id}><th scope="row">{number(entry.rank)}. {entry.name}</th><td data-label={say("Place")}>{entry.location || say("Not given")}</td><td className="num" data-label={say("Signed through them")}>{number(entry.directReferrals)}</td><td className="num" data-label={say("Points")}>{number(entry.score)}</td></tr>)}</tbody></table>
            <RegisterFoot register={people} /></>}
        </>}
      </div>}

      {part === "tasks" && <div className="v-run-part">
        <section className="v-run-block"><h2>{say("Goals reached")}</h2>
          <table className="v-run-table" data-pair=""><thead className="v-hide"><tr><th>{say("Milestone")}</th><th>{say("Status")}</th></tr></thead>
            <tbody>{engagement.milestones.map((goal) => <tr key={goal.id}><th scope="row">{number(goal.target)} {say("Supporters")}</th><td><StatusText tone={goal.achieved ? "ok" : "plain"}>{say(goal.achieved ? "Reached" : "Ahead")}</StatusText></td></tr>)}</tbody></table></section>
        <Suspense fallback={waiting}><ActionCenter runtime={growthRuntime} activeCampaignId={activeCampaignId} /></Suspense>
      </div>}

      {part === "thanks" && <div className="v-run-part">
        <div className="v-run-pair">
          <section><h2>{say("Points given and used")}</h2>
            <table className="v-run-table" data-pair=""><tbody>{([
              ["walletCredits", "retained", walletSummary.walletCredits], ["promotionCredits", "promotionHelp", walletSummary.promotionCredits], ["contributionCredits", "contributionHelp", walletSummary.contributionCredits],
              ["reservedRedeemed", "reservedHelp", sum("reservedCredits") + sum("redeemedCredits")]
            ] as const).map(([label, help, value]) => <tr key={label}><th scope="row">{t(`growth.wallet.${label}`)}<small>{t(`growth.wallet.${help}`)}</small></th><td className="num">{number(value)}</td></tr>)}</tbody></table></section>
          <section><h2>{say("Levels supporters reached")}</h2>
            {Object.keys(recognitionDistribution).length === 0 ? <p>{t("growth.recognition.empty")}</p> :
              <table className="v-run-table" data-pair=""><tbody>{Object.entries(recognitionDistribution).map(([label, count]) => <tr key={label}><th scope="row">{label}</th><td className="num">{number(count)}</td></tr>)}</tbody></table>}</section>
          <section><h2>{say("Rewards you offer")}</h2>
            {model.rewards.catalogCount === 0 ? <Empty title={say("No rewards offered yet")}>{say("Set up thank-yous under Campaigns, in the campaign’s growth settings.")}</Empty> :
              <table className="v-run-table" data-pair=""><tbody>{model.rewards.rules.map((rule) => <tr key={rule.id}><th scope="row">{rule.label}<small>{rule.description}</small></th><td className="num">{number(rule.pointsRequired)} {say("points needed")}</td></tr>)}</tbody></table>}</section>
          <section><h2>{say("Certificate")}</h2>
            <table className="v-run-table" data-pair=""><tbody>
              <tr><th scope="row">{certificate.name}<small>{certificate.title}</small></th><td><StatusText tone={certificate.enabled ? "ok" : "plain"}>{say(certificate.enabled ? "On" : "Off")}</StatusText></td></tr>
              <tr><th scope="row">{say("Given when")}</th><td>{say(issued[certificate.issueRule] ?? certificate.issueRule)}</td></tr>
            </tbody></table></section>
        </div>
        {merchantDashboard && rewardAnalytics && <section className="v-run-block"><h2>{say("Shops and requests")}</h2>
          <Suspense fallback={waiting}><MerchantDashboard model={merchantDashboard} pendingRedemptions={pendingRedemptions} onAction={handleRewardAction} /></Suspense></section>}
        {getGauPointsClient() && activeCampaignId && (
          <GauPointsAdminPanel
            client={getGauPointsClient()!}
            workspaceId={gauPointsWorkspaceId}
            campaignId={activeCampaignId}
            enabled={import.meta.env.DEV && import.meta.env.VITE_GAUPOINTS_READ_ONLY === "true" && Boolean(gauPointsWorkspaceId)}
          />
        )}
      </div>}

      {part === "history" && <div className="v-run-part">
        <div className="v-run-bar"><label className="v-find"><span>{say("Period")}</span><select value={period} onChange={(event) => setPeriod(event.target.value as typeof period)}><option value="today">{say("Today")}</option><option value="week">{say("Last 7 days")}</option><option value="month">{say("Last 31 days")}</option><option value="everything">{say("All time")}</option></select></label></div>
        {past.length === 0 ? <Empty title={say("Nothing has happened yet")}>{say("Invitations, points and rewards appear here as supporters earn them.")}</Empty> : <>
          <table className="v-run-table"><thead><tr><th>{say("What happened")}</th><th>{say("When")}</th></tr></thead>
            <tbody>{history.shown.map((row) => <tr key={row.id}><th scope="row">{row.title}{row.detail && <small>{row.detail}</small>}</th><td data-label={say("When")}>{new Date(row.at).toLocaleString(`${language}-IN`)}</td></tr>)}</tbody></table>
          <RegisterFoot register={history} /></>}
      </div>}
    </section>
  );
}
