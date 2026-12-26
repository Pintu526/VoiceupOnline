import type { Locale } from "../ui/copy";
import { useEffect, useMemo, useState } from "react";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import {
  loadEngineApplications,
  saveEngineApplication,
  type EngineApplicationRow
} from "../../businessOs/governance/governanceClient";

function rpcForCurrentProject() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return null;
  const client = getVoiceupSupabaseClient(url, key);
  return async (fn: string, args: Record<string, unknown>) => await client.rpc(fn, args);
}

// [English, Hindi, Odia]. Hindi and Odia need a native reader.
const words = {
  title: ["List of applications on the server", "सर्वर पर ऐप्लिकेशन की सूची", "ସର୍ଭରରେ ଆପ୍ଲିକେସନ୍ ତାଲିକା"], help: ["Applications kept here are open only to the administrators the server allows.", "यहाँ रखे ऐप्लिकेशन केवल उन प्रशासकों के लिए खुले हैं जिन्हें सर्वर अनुमति देता है।", "ଏଠାରେ ଥିବା ଆପ୍ଲିକେସନ୍ କେବଳ ସର୍ଭର ଅନୁମତି ଦେଇଥିବା ପ୍ରଶାସକଙ୍କ ପାଇଁ ଖୋଲା।"],
  loading: ["Opening the list…", "सूची खुल रही है…", "ତାଲିକା ଖୋଲୁଛି…"], none: ["The list is empty.", "सूची खाली है।", "ତାଲିକା ଖାଲି ଅଛି।"], offline: ["This copy is not connected to a server.", "यह प्रति सर्वर से जुड़ी नहीं है।", "ଏହି ନକଲ ସର୍ଭର ସହ ଯୋଡ଼ା ନୁହେଁ।"], failed: ["The list cannot be opened now.", "सूची अभी नहीं खुल सकती।", "ତାଲିକା ଏବେ ଖୋଲିପାରୁନାହିଁ।"], again: ["Try again", "फिर कोशिश करें", "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ"],
  form: ["Add or change one (for developers)", "जोड़ें या बदलें (डेवलपर के लिए)", "ଯୋଡ଼ନ୍ତୁ କିମ୍ବା ବଦଳାନ୍ତୁ (ଡେଭଲପରଙ୍କ ପାଇଁ)"], key: ["Short name in addresses (small letters, numbers, - or _)", "पते में छोटा नाम (छोटे अंग्रेज़ी अक्षर, अंक, - या _)", "ଠିକଣାରେ ଛୋଟ ନାମ (ଛୋଟ ଇଂରାଜୀ ଅକ୍ଷର, ସଂଖ୍ୟା, - କିମ୍ବା _)"], name: ["Name", "नाम", "ନାମ"], state: ["State", "स्थिति", "ସ୍ଥିତି"], draft: ["Not open yet", "अभी खुला नहीं", "ଏପର୍ଯ୍ୟନ୍ତ ଖୋଲା ନାହିଁ"], active: ["Open", "खुला", "ଖୋଲା"], suspended: ["Paused", "रुका हुआ", "ବନ୍ଦ ରହିଛି"], archived: ["Put away", "हटाकर रखा", "ସରାଇ ରଖାଯାଇଛି"],
  parts: ["Parts it uses, with commas between them", "इसमें लगे भाग, अल्पविराम से अलग", "ଏଥିରେ ଥିବା ଅଂଶ, କମା ଦେଇ ଅଲଗା"], settings: ["Settings (JSON)", "सेटिंग (JSON)", "ସେଟିଂ (JSON)"], save: ["Save", "सहेजें", "ସଞ୍ଚୟ କରନ୍ତୁ"], json: ["The settings are not a JSON object. Nothing was saved.", "सेटिंग सही JSON नहीं है। कुछ सहेजा नहीं गया।", "ସେଟିଂ ଠିକ୍ JSON ନୁହେଁ। କିଛି ସଞ୍ଚୟ ହେଲା ନାହିଁ।"], saved: ["Saved.", "सहेजा गया।", "ସଞ୍ଚୟ ହେଲା।"], refused: ["The server did not accept this. Nothing was changed.", "सर्वर ने इसे स्वीकार नहीं किया। कुछ बदला नहीं।", "ସର୍ଭର ଏହା ଗ୍ରହଣ କଲା ନାହିଁ। କିଛି ବଦଳିଲା ନାହିଁ।"]
} as const;
type Word = keyof typeof words;

export function EngineApplicationManager({ locale }: { locale: Locale }) {
  const say = (key: Word) => words[key][locale === "hi" ? 1 : locale === "or" ? 2 : 0];
  const rpc = useMemo(() => rpcForCurrentProject(), []);
  const [applications, setApplications] = useState<EngineApplicationRow[]>([]);
  const [applicationKey, setApplicationKey] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState<EngineApplicationRow["status"]>("draft");
  const [capabilities, setCapabilities] = useState("");
  const [configuration, setConfiguration] = useState("{}");
  const [message, setMessage] = useState<Word>();
  const [loading, setLoading] = useState(true);

  async function refresh() {
    if (!rpc) {
      setLoading(false);
      setMessage("offline");
      return;
    }
    try { const next = await loadEngineApplications(rpc); if (!next.length && (await rpc("voiceup_engine_applications", {})).error) throw new Error("unavailable"); setApplications(next); setMessage((now) => now === "failed" ? undefined : now); } catch { setMessage("failed"); }
    setLoading(false);
  }

  useEffect(() => { void refresh(); }, [rpc]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!rpc) return;
    let parsedConfiguration: Record<string, unknown>;
    try {
      parsedConfiguration = JSON.parse(configuration);
      if (!parsedConfiguration || typeof parsedConfiguration !== "object" || Array.isArray(parsedConfiguration)) throw new Error();
    } catch {
      setMessage("json");
      return;
    }
    const saved = await saveEngineApplication(rpc, {
      applicationKey,
      name,
      status,
      capabilities: capabilities.split(",").map((value) => value.trim()).filter(Boolean),
      configuration: parsedConfiguration
    });
    setMessage(saved ? "saved" : "refused");
    if (saved) {
      setApplicationKey("");
      setName("");
      setStatus("draft");
      setCapabilities("");
      setConfiguration("{}");
      await refresh();
    }
  }

  return (
    <section aria-labelledby="engine-application-manager">
      <h2 id="engine-application-manager">{say("title")}</h2>
      <p>{say("help")}</p>
      {loading ? <p role="status">{say("loading")}</p> : message === "offline" ? <p role="status">{say("offline")}</p> : message === "failed" ? <div role="alert"><p>{say("failed")}</p><button type="button" className="vu-button" data-variant="outline" onClick={() => void refresh()}>{say("again")}</button></div> : (
        <>
          {applications.length === 0 ? <p>{say("none")}</p> : (
            <ul>{applications.map((application) => <li key={application.id}><strong>{application.name}</strong> ({application.applicationKey}), {say(application.status as Word)}</li>)}</ul>
          )}
          <details><summary>{say("form")}</summary>
          <form className="es-form" onSubmit={(event) => void save(event)}>
            <label>{say("key")}<input value={applicationKey} onChange={(event) => setApplicationKey(event.target.value)} pattern="[a-z][a-z0-9_-]{0,63}" required /></label>
            <label>{say("name")}<input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required /></label>
            <label>{say("state")}<select value={status} onChange={(event) => setStatus(event.target.value as EngineApplicationRow["status"])}>{(["draft", "active", "suspended", "archived"] as const).map((key) => <option key={key} value={key}>{say(key)}</option>)}</select></label>
            <label>{say("parts")}<input value={capabilities} onChange={(event) => setCapabilities(event.target.value)} /></label>
            <label>{say("settings")}<textarea value={configuration} onChange={(event) => setConfiguration(event.target.value)} rows={5} spellCheck={false} /></label>
            <button type="submit" className="vu-button" data-variant="primary">{say("save")}</button>
          </form></details>
          {message && <p role="status">{say(message)}</p>}
        </>
      )}
    </section>
  );
}
