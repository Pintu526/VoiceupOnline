import { useEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardList } from "lucide-react";
import {
  loadCampaignPlanWork, saveCampaignPlanWork, subscribeWorkspaceEditingContextInvalidation,
  type CampaignPlanWork
} from "../../backend";
import { useTranslation } from "../../i18n";
import { Panel } from "../../ui/Panel";

const labels = {
  heading: ["Plan work allocation", "योजना कार्य आवंटन", "ଯୋଜନା କାର୍ଯ୍ୟ ବଣ୍ଟନ"],
  title: ["Work item", "कार्य", "କାର୍ଯ୍ୟ"],
  responsible: ["Responsible person", "जिम्मेदार व्यक्ति", "ଦାୟିତ୍ୱପ୍ରାପ୍ତ ବ୍ୟକ୍ତି"],
  jurisdiction: ["Verified jurisdiction", "सत्यापित अधिकार क्षेत्र", "ଯାଞ୍ଚିତ ଅଧିକାର କ୍ଷେତ୍ର"],
  target: ["Target", "लक्ष्य", "ଲକ୍ଷ୍ୟ"],
  progress: ["Reported progress", "दर्ज प्रगति", "ଦାଖଲ ପ୍ରଗତି"],
  starts: ["Start date", "आरंभ तिथि", "ଆରମ୍ଭ ତାରିଖ"],
  due: ["Due date", "अंतिम तिथि", "ଶେଷ ତାରିଖ"],
  create: ["Create work item", "कार्य बनाएँ", "କାର୍ଯ୍ୟ ସୃଷ୍ଟି କରନ୍ତୁ"],
  reassign: ["Reassign", "फिर से सौंपें", "ପୁଣି ଦାୟିତ୍ୱ ଦିଅନ୍ତୁ"],
  save: ["Save progress", "प्रगति सहेजें", "ପ୍ରଗତି ସଞ୍ଚୟ କରନ୍ତୁ"],
  choose: ["Choose an eligible assignment", "पात्र नियुक्ति चुनें", "ଯୋଗ୍ୟ ନିଯୁକ୍ତି ବାଛନ୍ତୁ"],
  loading: ["Loading plan work…", "योजना कार्य लोड हो रहा है…", "ଯୋଜନା କାର୍ଯ୍ୟ ଲୋଡ୍ ହେଉଛି…"],
  empty: ["No work items for this campaign.", "इस अभियान में कोई कार्य नहीं है।", "ଏହି ଅଭିଯାନରେ କୌଣସି କାର୍ଯ୍ୟ ନାହିଁ।"],
  unavailable: ["Plan work could not be loaded.", "योजना कार्य लोड नहीं हो सका।", "ଯୋଜନା କାର୍ଯ୍ୟ ଲୋଡ୍ ହୋଇପାରିଲା ନାହିଁ।"],
  scope: ["A verified campaign jurisdiction and an eligible Organise assignment are required.", "सत्यापित अभियान क्षेत्र और पात्र Organise नियुक्ति आवश्यक है।", "ଯାଞ୍ଚିତ ଅଭିଯାନ କ୍ଷେତ୍ର ଓ ଯୋଗ୍ୟ Organise ନିଯୁକ୍ତି ଆବଶ୍ୟକ।"],
  retry: ["Reload work", "कार्य फिर लोड करें", "କାର୍ଯ୍ୟ ପୁଣି ଲୋଡ୍ କରନ୍ତୁ"],
  failed: ["The change could not be saved.", "बदलाव सहेजा नहीं जा सका।", "ପରିବର୍ତ୍ତନ ସଞ୍ଚୟ ହୋଇପାରିଲା ନାହିଁ।"],
  conflict: ["This work item changed. Reload it before editing.", "यह कार्य बदल गया है। संपादन से पहले फिर लोड करें।", "ଏହି କାର୍ଯ୍ୟ ବଦଳିଛି। ସମ୍ପାଦନ ପୂର୍ବରୁ ପୁଣି ଲୋଡ୍ କରନ୍ତୁ।"],
  refreshFailed: ["Change saved. Reload to see the latest work.", "बदलाव सहेजा गया। नवीनतम कार्य देखने के लिए फिर लोड करें।", "ପରିବର୍ତ୍ତନ ସଞ୍ଚିତ। ନୂଆ କାର୍ଯ୍ୟ ଦେଖିବାକୁ ପୁଣି ଲୋଡ୍ କରନ୍ତୁ।"],
  scheduled: ["Scheduled", "निर्धारित", "ନିର୍ଦ୍ଧାରିତ"],
  active: ["Active", "सक्रिय", "ସକ୍ରିୟ"],
  overdue: ["Overdue", "समय पार", "ବିଳମ୍ବିତ"],
  complete: ["Complete", "पूर्ण", "ସମ୍ପୂର୍ଣ୍ଣ"]
} as const;

export function PlanWorkAllocation({ campaignId }: { campaignId: string }) {
  const { language } = useTranslation();
  const tr = (key: keyof typeof labels) => labels[key][language === "hi" ? 1 : language === "or" ? 2 : 0];
  const [model, setModel] = useState<CampaignPlanWork | null>(null);
  const [message, setMessage] = useState<keyof typeof labels | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const scope = useRef(0);
  const locked = useRef(false);
  const requestId = useRef<string | null>(null);

  useEffect(() => {
    const version = ++scope.current;
    setModel(null);
    setMessage(null);
    void loadCampaignPlanWork(campaignId).then(
      (value) => { if (scope.current === version) setModel(value); },
      () => { if (scope.current === version) setMessage("unavailable"); }
    );
    const unsubscribe = subscribeWorkspaceEditingContextInvalidation(() => {
      scope.current++;
      locked.current = false;
      requestId.current = null;
      setBusy(false);
      setModel(null);
      setMessage("unavailable");
    });
    return () => {
      scope.current++;
      locked.current = false;
      unsubscribe();
    };
  }, [campaignId, refresh]);

  async function save(change: Parameters<typeof saveCampaignPlanWork>[2]) {
    if (!model || locked.current) return false;
    const version = scope.current;
    locked.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await saveCampaignPlanWork(model.workspaceId, campaignId, change);
      if (scope.current !== version) return false;
      requestId.current = null;
      try {
        const value = await loadCampaignPlanWork(campaignId);
        if (scope.current === version) setModel(value);
      } catch {
        if (scope.current === version) {
          setModel(null);
          setMessage("refreshFailed");
        }
      }
      return true;
    } catch (error) {
      if (scope.current === version) {
        const detail = error instanceof Error ? error.message : "";
        setMessage(detail === "plan_revision_changed" ? "conflict" : "failed");
      }
      return false;
    } finally {
      if (scope.current === version) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    requestId.current ??= crypto.randomUUID();
    void save({
      requestId: requestId.current, assignmentId: String(data.get("assignment")),
      title: String(data.get("title")), target: Number(data.get("target")),
      startsOn: String(data.get("starts")), dueOn: String(data.get("due"))
    }).then((saved) => { if (saved) form.reset(); });
  }

  return (
    <Panel title={tr("heading")} icon={<ClipboardList />}>
      {message && <p role="status">{tr(message)}</p>}
      {!model && (message
        ? <button type="button" className="secondary-button" onClick={() => setRefresh((value) => value + 1)}>{tr("retry")}</button>
        : <p role="status">{tr("loading")}</p>)}
      {model && (
        <div className="page-stack" aria-busy={busy}>
          {model.location && <p>{tr("jurisdiction")}: {model.location}</p>}
          {model.canManage && (model.location && model.assignees.length > 0 ? (
            <form onSubmit={create}>
              <fieldset className="form-grid" disabled={busy || message === "conflict"}>
                <label>{tr("title")}<input name="title" maxLength={160} required /></label>
                <label>{tr("responsible")}
                  <select name="assignment" required defaultValue="">
                    <option value="" disabled>{tr("choose")}</option>
                    {model.assignees.map((a) => <option value={a.id} key={a.id}>{a.label} ({a.role})</option>)}
                  </select>
                </label>
                <label>{tr("target")}<input name="target" type="number" min={1} max={2147483647} required /></label>
                <label>{tr("starts")}<input name="starts" type="date" required /></label>
                <label>{tr("due")}<input name="due" type="date" required /></label>
                <button type="submit" className="primary-button">{tr("create")}</button>
              </fieldset>
            </form>
          ) : <p>{tr("scope")}</p>)}
          {model.work.length === 0 && <p>{tr("empty")}</p>}
          {model.work.map((item) => (
            <article key={item.id} className="panel">
              <h3>{item.title}</h3>
              <p>{item.responsible} · {item.location} · {tr(item.status)}</p>
              <p>{item.startsOn} — {item.dueOn}</p>
              <p>{tr("progress")}: {item.progress.toLocaleString(language)} / {item.target.toLocaleString(language)}</p>
              {item.canReport && (
                <form key={item.revision} className="button-row" onSubmit={(event) => {
                  event.preventDefault();
                  void save({ id: item.id, revision: item.revision, progress: Number(new FormData(event.currentTarget).get("progress")) });
                }}>
                  <label>{tr("progress")}<input name="progress" type="number" min={0} max={item.target} defaultValue={item.progress} required disabled={busy} /></label>
                  <button type="submit" className="secondary-button" disabled={busy || message === "conflict"}>{tr("save")}</button>
                </form>
              )}
              {model.canManage && model.assignees.length > 0 && (
                <form key={"assignment-" + item.revision} className="button-row" onSubmit={(event) => {
                  event.preventDefault();
                  const assignmentId = String(new FormData(event.currentTarget).get("assignment"));
                  void save({ id: item.id, revision: item.revision, assignmentId });
                }}>
                  <label>{tr("reassign")}
                    <select name="assignment" required defaultValue="" disabled={busy}>
                      <option value="" disabled>{tr("choose")}</option>
                      {model.assignees.map((a) => <option value={a.id} key={a.id}>{a.label} ({a.role})</option>)}
                    </select>
                  </label>
                  <button type="submit" className="secondary-button" disabled={busy || message === "conflict"}>{tr("reassign")}</button>
                </form>
              )}
            </article>
          ))}
          {message === "conflict" && <button type="button" className="secondary-button" onClick={() => setRefresh((value) => value + 1)}>{tr("retry")}</button>}
        </div>
      )}
    </Panel>
  );
}

