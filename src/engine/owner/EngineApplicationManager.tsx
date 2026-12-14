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

export function EngineApplicationManager() {
  const rpc = useMemo(() => rpcForCurrentProject(), []);
  const [applications, setApplications] = useState<EngineApplicationRow[]>([]);
  const [applicationKey, setApplicationKey] = useState("");
  const [name, setName] = useState("");
  const [status, setStatus] = useState<EngineApplicationRow["status"]>("draft");
  const [capabilities, setCapabilities] = useState("");
  const [configuration, setConfiguration] = useState("{}");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);

  async function refresh() {
    if (!rpc) {
      setLoading(false);
      setMessage("Persisted Engine applications require Supabase.");
      return;
    }
    setApplications(await loadEngineApplications(rpc));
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
      setMessage("Configuration must be a JSON object.");
      return;
    }
    const saved = await saveEngineApplication(rpc, {
      applicationKey,
      name,
      status,
      capabilities: capabilities.split(",").map((value) => value.trim()).filter(Boolean),
      configuration: parsedConfiguration
    });
    setMessage(saved ? "Application saved." : "Application was rejected by server policy.");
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
      <h2 id="engine-application-manager">Persisted application registry</h2>
      <p>Application records are server-authorized and remain scoped to the authenticated administrator.</p>
      {loading ? <p role="status">Loading applications…</p> : (
        <>
          {applications.length === 0 ? <p>No persisted applications exist.</p> : (
            <ul>
              {applications.map((application) => (
                <li key={application.id}>
                  <strong>{application.name}</strong> · {application.applicationKey} · {application.status} · v{application.version}
                </li>
              ))}
            </ul>
          )}
          <form className="form-grid" onSubmit={(event) => void save(event)}>
            <label>
              Application key
              <input value={applicationKey} onChange={(event) => setApplicationKey(event.target.value)} pattern="[a-z][a-z0-9_-]{0,63}" required />
            </label>
            <label>
              Name
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
            </label>
            <label>
              Lifecycle
              <select value={status} onChange={(event) => setStatus(event.target.value as EngineApplicationRow["status"])}>
                <option value="draft">Draft</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label>
              Capability keys (comma-separated)
              <input value={capabilities} onChange={(event) => setCapabilities(event.target.value)} />
            </label>
            <label>
              Configuration JSON
              <textarea value={configuration} onChange={(event) => setConfiguration(event.target.value)} rows={5} />
            </label>
            <button type="submit" className="vu-button" data-variant="primary">Save application</button>
          </form>
          {message && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}
