import { useEffect, useRef, useState } from "react";
import { readStudioLifecycle, transitionStudioLifecycle, type StudioLifecycle } from "../../backend";
import { useTranslation } from "../../i18n";

export function CampaignStudioLifecyclePanel({ workspaceId, campaignId, editable, onChanged }: {
  workspaceId: string;
  campaignId: string;
  editable: boolean;
  onChanged: (campaignId: string) => void;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t("cp2Studio." + key);
  const [state, setState] = useState<StudioLifecycle | null>(null);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const scope = JSON.stringify([workspaceId, campaignId]);
  const currentScope = useRef({ scope });
  if (currentScope.current.scope !== scope) currentScope.current = { scope };
  useEffect(() => () => { currentScope.current = { scope }; }, []);
  const mutation = useRef(false);

  useEffect(() => {
    let current = true;
    setBusy(true); setState(null); setMessage("");
    readStudioLifecycle(workspaceId, campaignId)
      .then(result => { if (current) setState(result); })
      .catch(() => { if (current) setMessage("lifecycleFailed"); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [workspaceId, campaignId]);

  async function change(action: "pause" | "resume" | "complete") {
    if (busy || mutation.current || !state || !editable) return;
    if (action === "complete" && !window.confirm(t("cp2Functional.completeConfirm"))) return;
    mutation.current = true; const origin = currentScope.current;
    setBusy(true);
    setMessage("");
    try {
      const refreshed = await transitionStudioLifecycle(workspaceId, campaignId, action, state.token);
      if (currentScope.current !== origin) return;
      setState(refreshed);
      setMessage("lifecycleSaved");
      onChanged(campaignId);
    } catch (error) {
      if (currentScope.current !== origin) return;
      setMessage(error instanceof Error && error.message === "campaign_studio_lifecycle_expired" ?
        "lifecycleExpired" : "lifecycleFailed");
      try {
        const refreshed = await readStudioLifecycle(workspaceId, campaignId);
        if (currentScope.current === origin) setState(refreshed);
      } catch {
        if (currentScope.current === origin) setState(null);
      }
    } finally {
      mutation.current = false;
      if (currentScope.current === origin) setBusy(false);
    }
  }

  const action = state?.status === "Published" ? "pause" : state?.status === "Paused" ? "resume" : null;
  return <section aria-label={tr("lifecycleTitle")}>
    <h3>{tr("lifecycleTitle")}</h3>
    {state?.availability && <p>{t("cp2Functional.lifecycleStatus")}: {t("cp2Functional." + state.availability)}</p>}
    {action && !state?.archived && (
      <button type="button" className="button secondary" disabled={busy || !editable}
        onClick={() => void change(action)}>{tr(action === "pause" ? "lifecyclePause" : "lifecycleResume")}</button>
    )}
    {state && ["Published", "Paused"].includes(state.status) && !state.archived && <button type="button" className="button secondary"
      disabled={busy || !editable} onClick={() => void change("complete")}>{t("cp2Functional.complete")}</button>}
    <p role="status">{message && tr(message)}</p>
  </section>;
}
