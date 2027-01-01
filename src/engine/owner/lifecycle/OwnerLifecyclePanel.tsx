import { useMemo, useState } from "react";
import { getVoiceupSupabaseClient } from "../../../voiceupSupabaseClient";
import { createEnginePlatformClient } from "../../platform/client";
import type { Locale } from "../../ui/copy";
import { lifecycleCopy, lifecycleCheck, type LifecycleKey } from "./lifecycleCopy";
import { parseJsonObject, validContractKey, validSha256, type LifecycleAction } from "./lifecycleContracts";
import "./lifecycle.css";

interface Customer { businessId: string; name: string; status: "active" | "suspended"; marketplaces: number }
interface Installation { installationId: string; slug: string; status: string; releaseClass: "preview" | "production"; activeVersion: number | null; application: string }

function connect() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return null;
  const supabase = getVoiceupSupabaseClient(url, key);
  return { supabase, platform: createEnginePlatformClient(supabase) };
}

async function invokeCommand(supabase: ReturnType<typeof getVoiceupSupabaseClient>, action: string, input: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("voiceup-engine", { body: { action, input } });
  const payload = data as { ok?: boolean; result?: unknown; error?: string; detail?: string } | null;
  if (error || !payload?.ok) throw new Error(payload?.error ?? (error as { message?: string } | null)?.message ?? "command_failed");
  return payload.result;
}

export function OwnerLifecyclePanel({ locale }: { locale: Locale }) {
  const api = useMemo(connect, []);
  const say = (key: LifecycleKey) => lifecycleCopy(locale, key);
  const [message, setMessage] = useState("");
  const [history, setHistory] = useState<LifecycleAction[]>([]);
  const [businesses, setBusinesses] = useState<Customer[]>([]);
  const [businessReason, setBusinessReason] = useState("");
  const [installationId, setInstallationId] = useState("");
  const [installation, setInstallation] = useState<Installation>();
  const [installationStatus, setInstallationStatus] = useState<"active" | "suspended" | "archived">("active");
  const [installationReason, setInstallationReason] = useState("");
  const [hostname, setHostname] = useState("");
  const [releaseKind, setReleaseKind] = useState<"capability" | "service" | "component">("capability");
  const [contractJson, setContractJson] = useState("{}");
  const [contractKey, setContractKey] = useState("");
  const [reportJson, setReportJson] = useState("{}");
  const [evidenceSha256, setEvidenceSha256] = useState("");
  const [busy, setBusy] = useState(false);

  function record(kind: LifecycleAction["kind"], result: string) {
    setHistory((current) => [{ at: new Date().toISOString(), kind, result }, ...current].slice(0, 30));
  }
  function fail(error: unknown) {
    const code = (error as { code?: string; message?: string })?.code ?? (error as { message?: string })?.message ?? "command_failed";
    setMessage(code === "platform_admin_required" || code === "403" ? say("denied") : say("unavailable"));
  }
  async function loadBusinesses() {
    if (!api) { setMessage(say("unavailable")); return; }
    setBusy(true);
    try {
      const { data, error } = await api.supabase.rpc("voiceup_engine_saas_platform_overview");
      if (error) throw error;
      setBusinesses(data as Customer[]);
      setMessage("");
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function setBusinessStatus(customer: Customer, status: "active" | "suspended") {
    if (!api || !businessReason.trim()) { setMessage(say("reason")); return; }
    setBusy(true);
    try {
      const { error } = await api.supabase.rpc("voiceup_engine_saas_set_business_status", {
        p_business_id: customer.businessId, p_status: status, p_expected_status: customer.status, p_reason: businessReason.trim()
      });
      if (error) throw error;
      record("business", `${customer.name}: ${status}`);
      setBusinessReason("");
      await loadBusinesses();
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function loadInstallation() {
    if (!api || !installationId.trim()) { setMessage(say("installationId")); return; }
    setBusy(true);
    try {
      const value = await api.platform.installation(installationId.trim()) as Installation;
      setInstallation(value);
      setInstallationStatus(value.status === "active" || value.status === "suspended" || value.status === "archived" ? value.status : "active");
      setMessage("");
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function changeInstallationStatus() {
    if (!api || !installation || !installationReason.trim()) { setMessage(say("reason")); return; }
    setBusy(true);
    try {
      await api.platform.setInstallationStatus(installation.installationId, installationStatus, installation.status, installationReason.trim());
      record("installation", `${installation.slug}: ${installationStatus}`);
      setInstallationReason("");
      await loadInstallation();
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function registerDomain() {
    if (!api || !installationId.trim() || !hostname.trim()) { setMessage(say("hostname")); return; }
    setBusy(true);
    try {
      const { data, error } = await api.supabase.rpc("voiceup_engine_register_domain", {
        p_installation_id: installationId.trim(), p_hostname: hostname.trim()
      });
      if (error) throw error;
      record("domain", `${data?.hostname ?? hostname.trim()}: verified`);
      setMessage(say("domainVerified"));
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function registerRelease() {
    if (!api) { setMessage(say("unavailable")); return; }
    const contract = parseJsonObject(contractJson);
    if (!contract) { setMessage(say("contractJson")); return; }
    setBusy(true);
    try {
      const result = await invokeCommand(api.supabase, "register_release", { kind: releaseKind, contract });
      record("release", JSON.stringify(result));
      setMessage("");
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function submitEvidence() {
    if (!api || !validContractKey(contractKey)) { setMessage(say("contractKey")); return; }
    const report = parseJsonObject(reportJson);
    if (!report) { setMessage(say("reportJson")); return; }
    setBusy(true);
    try {
      const result = await invokeCommand(api.supabase, "submit_certification_evidence", { contractKey: contractKey.trim(), report });
      record("evidence", JSON.stringify(result));
      setMessage("");
    } catch (error) { fail(error); } finally { setBusy(false); }
  }
  async function certify() {
    if (!api || !validContractKey(contractKey) || !validSha256(evidenceSha256)) { setMessage(say("evidenceSha256")); return; }
    setBusy(true);
    try {
      const result = await invokeCommand(api.supabase, "certify_release", { contractKey: contractKey.trim(), evidenceSha256: evidenceSha256.trim() });
      record("certify", JSON.stringify(result));
      setMessage("");
    } catch (error) { fail(error); } finally { setBusy(false); }
  }

  return <section className="eol" aria-labelledby="eol-title">
    <h2 id="eol-title">{say("title")}</h2>
    <p>{say("intro")}</p>
    {message && <p role="alert" className="eol-alert">{message}</p>}
    <div className="eol-grid">
      <section className="eol-card">
        <h3>{say("business")}</h3><p>{say("businessHelp")}</p>
        <button type="button" className="vu-button" data-variant="outline" disabled={busy} onClick={() => void loadBusinesses()}>{say("loading")}</button>
        <label>{say("reason")}<input value={businessReason} onChange={(event) => setBusinessReason(event.target.value)} maxLength={500} /></label>
        {businesses.length === 0 ? <p>{say("noBusinesses")}</p> : <ul>{businesses.map((customer) => <li key={customer.businessId}>
          <strong>{customer.name}</strong> · {customer.status}
          {customer.status === "active" ? <button type="button" className="vu-button" data-variant="outline" disabled={busy} onClick={() => void setBusinessStatus(customer, "suspended")}>{say("suspend")}</button>
            : <button type="button" className="vu-button" data-variant="primary" disabled={busy} onClick={() => void setBusinessStatus(customer, "active")}>{say("reactivate")}</button>}
        </li>)}</ul>}
      </section>
      <section className="eol-card">
        <h3>{say("installation")}</h3>
        <label>{say("installationId")}<input value={installationId} onChange={(event) => setInstallationId(event.target.value)} /></label>
        <button type="button" className="vu-button" data-variant="outline" disabled={busy} onClick={() => void loadInstallation()}>{say("loadInstallation")}</button>
        {installation && <div><p><strong>{installation.slug}</strong> · {installation.status} · v{installation.activeVersion ?? "-"}</p>
          <label>{say("status")}<select value={installationStatus} onChange={(event) => setInstallationStatus(event.target.value as typeof installationStatus)}>
            <option value="active">{say("active")}</option><option value="suspended">{say("suspended")}</option><option value="archived">{say("archived")}</option>
          </select></label>
          <label>{say("reason")}<input value={installationReason} onChange={(event) => setInstallationReason(event.target.value)} maxLength={500} /></label>
          <button type="button" className="vu-button" data-variant="primary" disabled={busy} onClick={() => void changeInstallationStatus()}>{say("changeStatus")}</button>
        </div>}
      </section>
      <section className="eol-card">
        <h3>{say("domain")}</h3><p>{say("domainHistoryUnavailable")}</p>
        <label>{say("installationId")}<input value={installationId} onChange={(event) => setInstallationId(event.target.value)} /></label>
        <label>{say("hostname")}<input value={hostname} onChange={(event) => setHostname(event.target.value)} /></label>
        <button type="button" className="vu-button" data-variant="primary" disabled={busy} onClick={() => void registerDomain()}>{say("registerDomain")}</button>
      </section>
      <section className="eol-card">
        <h3>{say("release")}</h3>
        <label>{say("kind")}<select value={releaseKind} onChange={(event) => setReleaseKind(event.target.value as typeof releaseKind)}><option value="capability">capability</option><option value="service">service</option><option value="component">component</option></select></label>
        <label>{say("contractJson")}<textarea rows={5} value={contractJson} onChange={(event) => setContractJson(event.target.value)} /></label>
        <button type="button" className="vu-button" data-variant="primary" disabled={busy} onClick={() => void registerRelease()}>{say("registerRelease")}</button>
      </section>
      <section className="eol-card">
        <h3>{say("evidence")}</h3>
        <label>{say("contractKey")}<input value={contractKey} onChange={(event) => setContractKey(event.target.value)} /></label>
        <label>{say("reportJson")}<textarea rows={5} value={reportJson} onChange={(event) => setReportJson(event.target.value)} /></label>
        <button type="button" className="vu-button" data-variant="outline" disabled={busy} onClick={() => void submitEvidence()}>{say("submitEvidence")}</button>
        <label>{say("evidenceSha256")}<input value={evidenceSha256} onChange={(event) => setEvidenceSha256(event.target.value)} /></label>
        <button type="button" className="vu-button" data-variant="primary" disabled={busy} onClick={() => void certify()}>{say("certify")}</button>
      </section>
      <section className="eol-card">
        <h3>{say("statusHistory")}</h3><p>{say("statusHistoryUnavailable")}</p>
        <h4>{say("localHistory")}</h4>
        {history.length === 0 ? <p>{say("noHistory")}</p> : <ul>{history.map((item, index) => <li key={`${item.at}-${index}`}><time dateTime={item.at}>{item.at.slice(0, 19)}</time> · {item.kind} · {item.result}</li>)}</ul>}
      </section>
      <section className="eol-card eol-readiness">
        <h3>{say("readiness")}</h3><p>{say("readinessHelp")}</p>
        <ul>{[0,1,2,3,4,5].map((index) => <li key={index}><input type="checkbox" disabled aria-label={lifecycleCheck(locale, index)} />{lifecycleCheck(locale, index)}</li>)}</ul>
        <button type="button" className="vu-button" data-variant="outline" disabled>{say("productionDisabled")}</button>
      </section>
    </div>
  </section>;
}
