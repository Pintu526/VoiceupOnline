import { useState } from "react";
import { useGrowth } from "../../hooks/useGrowth";
import type { GrowthRuntimeState } from "../../lifecycle";
import type { GrowthActionCard, GrowthCommandId } from "../../commands/types";
import { SERVER_PERSISTED_ACT_COMMANDS } from "../../commands/commandRegistry";
import { useGrowthActionCenter } from "../../commands/useGrowthActionCenter";
import { StatusText } from "../../../design/kit";
import { useTranslation } from "../../../i18n/useTranslation";
import { phrase } from "../../../i18n/phrases";

interface ActionCenterProps {
  runtime?: GrowthRuntimeState;
  activeCampaignId?: string;
}

const words: Partial<Record<GrowthCommandId, readonly [name: string, about: string, doIt: string]>> = {
  launch_mission: ["Start the task for supporters", "Asks supporters to do one thing, such as inviting three friends. It uses the first task set in the campaign’s growth settings.", "Start"],
  launch_challenge: ["Start the challenge", "Opens the first challenge set in the campaign’s growth settings, with its dates.", "Start"],
  create_announcement: ["Post an announcement", "Shows a short announcement to supporters who open their page.", "Post"],
  publish_leaderboard: ["Show the list of most active supporters", "Puts today’s order of names on the campaign page.", "Show it"],
  issue_certificates: ["Give out certificates", "Gives the campaign’s certificate to every supporter who has earned it.", "Give out"]
};
/** What the program answers in English, in words that say what to do next. */
function answer(message: string): string {
  if (/no missions configured/i.test(message)) return "No task has been set. Add one under Campaigns, in the campaign’s growth settings.";
  if (/no challenges configured/i.test(message)) return "No challenge has been set. Add one under Campaigns, in the campaign’s growth settings.";
  if (/issuance is disabled|no template/i.test(message)) return "Certificates are off. Turn them on under Campaigns, in the campaign’s growth settings.";
  if (/no qualified supporters/i.test(message)) return "No supporter has earned the certificate yet.";
  if (/backend is not connected/i.test(message)) return "This workspace is kept on this device only. Sign in to your online workspace to do this.";
  return "VoiceUp did not confirm it, so nothing was changed. Try again.";
}

/** The things a campaign can do for its supporters. Only what the server can carry out and confirm is offered. */
export function ActionCenter({ runtime, activeCampaignId }: ActionCenterProps) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const { dashboardModel } = useGrowth();
  const { model, store, execute, undo } = useGrowthActionCenter({ model: dashboardModel, runtime, activeCampaignId });
  const [busy, setBusy] = useState("");
  const run = (id: string, work: () => Promise<void>) => { setBusy(id); void work().finally(() => setBusy("")); };
  const cards = new Map<GrowthCommandId, GrowthActionCard>();
  for (const card of [...model.urgentActions, ...model.recommendedActions, ...model.scheduledActions, ...model.completedActions, ...model.dismissedActions]) {
    if (SERVER_PERSISTED_ACT_COMMANDS.has(card.descriptor.id) && (!cards.has(card.descriptor.id) || card.execution)) cards.set(card.descriptor.id, card);
  }
  return (
    <section className="v-run-block">
      <h2>{say("For your supporters")}</h2>
      <p className="v-run-note">{say("Messages by SMS, WhatsApp or email need a message service, which is not connected yet.")}</p>
      <ul className="v-rows">
        {[...SERVER_PERSISTED_ACT_COMMANDS].map((id) => {
          const [name, about, doIt] = words[id] ?? [id, "", "Start"], execution = cards.get(id)?.execution;
          const log = store.logs.find((item) => item.commandId === id), done = execution?.status === "success";
          return <li key={id}>
            <div><strong>{say(name)}</strong><p>{say(about)}</p>
              {execution && <p role="status"><StatusText tone={done ? "ok" : execution.status === "failed" ? "bad" : "wait"}>{say(done ? "Done" : execution.status === "failed" ? "Not done" : "Working…")}</StatusText>{execution.status === "failed" && log && <span> {say(answer(log.message))}</span>}</p>}</div>
            <div className="v-run-ways">
              <button type="button" className="secondary-button" disabled={Boolean(busy)} aria-label={`${say(doIt)}: ${say(name)}`} onClick={() => run(id, () => execute(id, "manual"))}>{say(doIt)}</button>
              {done && cards.get(id)?.descriptor.undoSupported && <button type="button" className="v-quiet" disabled={Boolean(busy)} aria-label={`${say("Undo")}: ${say(name)}`} onClick={() => run(id, () => undo(id))}>{say("Undo")}</button>}
            </div>
          </li>;
        })}
      </ul>
    </section>
  );
}

export default ActionCenter;
