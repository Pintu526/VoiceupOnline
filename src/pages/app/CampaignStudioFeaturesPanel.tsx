import { useEffect, useRef, useState } from "react";
import { readStudioFeatureGovernance, saveStudioFeatureAllocation, saveStudioFeaturePolicy, saveStudioCommercialAllocation, type StudioFeatureGovernance } from "../../backend";
import { commercialModels, configuredMoneyMinor, type CommercialModel } from "../../campaignStudio/commercial";
import { useTranslation } from "../../i18n";

function asLocal(iso: string) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function CampaignStudioFeaturesPanel({ workspaceId, campaignId }: { workspaceId: string; campaignId: string }) {
  const { t, language } = useTranslation();
  const tr = (key: string) => t("cp2Studio." + key);
  const [view, setView] = useState<StudioFeatureGovernance | null>(null);
  const [feature, setFeature] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [quota, setQuota] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [model, setModel] = useState<CommercialModel>("free");
  const [unitPrice, setUnitPrice] = useState("0");
  const [budget, setBudget] = useState("");
  const scope = JSON.stringify([workspaceId, campaignId]);
  const currentScope = useRef({ scope });
  if (currentScope.current.scope !== scope) currentScope.current = { scope };
  useEffect(() => () => { currentScope.current = { scope }; }, []);
  const mutation = useRef<object | null>(null);
  const tx = (key: string) => t("cp2Functional." + key);
  useEffect(() => {
    if (!show) return;
    let active = true;
    setView(null); setFeature("");
    setBusy(true);
    setMessage("");
    readStudioFeatureGovernance(workspaceId, campaignId)
      .then(response => { if (active) setView(response); })
      .catch(() => { if (active) setMessage("featureFailed"); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [show, workspaceId, campaignId, reload]);

  const selected = view?.features.find(entry => entry.featureKey === feature);
  const selectFeature = (key: string) => {
    const item = view?.features.find(entry => entry.featureKey === key);
    setFeature(key);
    setEnabled(item?.enabled ?? false);
    setProvider(item?.providerKey ?? "");
    setStart(item?.allocation ? asLocal(item.allocation.startsAt) : "");
    setEnd(item?.allocation ? asLocal(item.allocation.endsAt) : "");
    setQuota(item?.allocation ? String(item.allocation.quota) : "");
    setModel(item?.allocation?.commercialModel ?? "free");
    setUnitPrice(String((item?.allocation?.unitPriceMinor ?? 0) / 100));
    setBudget(item?.allocation?.budgetMinor == null ? "" : String(item.allocation.budgetMinor / 100));
    setMessage("");
  };
  async function save(kind: "policy" | "allocation" | "commercial") {
    const origin = currentScope.current;
    if (!selected || busy || mutation.current === origin) return;
    mutation.current = origin;
    let committed = false;
    setBusy(true);
    setMessage("");
    try {
      if (kind === "policy") {
        await saveStudioFeaturePolicy(workspaceId, campaignId, feature, enabled, provider.trim() || null);
      } else if (kind === "allocation") {
        await saveStudioFeatureAllocation(workspaceId, campaignId, feature,
          new Date(start).toISOString(), new Date(end).toISOString(), Number(quota));
      } else {
        const price = configuredMoneyMinor(unitPrice), ceiling = budget === "" ? null : configuredMoneyMinor(budget);
        if (!selected.allocation || price === null || budget !== "" && ceiling === null) throw new Error("invalid");
        await saveStudioCommercialAllocation(workspaceId, campaignId, feature, selected.allocation.startsAt, model, price, ceiling);
      }
      committed = true;
      if (currentScope.current !== origin) return;
      const refreshed = await readStudioFeatureGovernance(workspaceId, campaignId);
      if (currentScope.current === origin) { setView(refreshed); setMessage("featureSaved"); }
    } catch {
      if (currentScope.current === origin) {
        if (committed) setView(null);
        setMessage(committed ? "featureSavedRefreshFailed" : "featureFailed");
      }
    } finally {
      if (mutation.current === origin) mutation.current = null;
      if (currentScope.current === origin) setBusy(false);
    }
  }
  const count = new Intl.NumberFormat(language);
  return <section aria-label={tr("featureCatalogue")} aria-busy={busy}>
    <button type="button" className="button secondary" aria-expanded={show} onClick={() => setShow(value => !value)}>
      {tr("featureCatalogue")}
    </button>
    {show && <div className="form-grid">
      {message && <p role={message === "featureFailed" ? "alert" : "status"}>{tr(message)}</p>}
      {!view && !busy && message && <button type="button" className="button secondary" onClick={() => setReload(value => value + 1)}>
        {tr("featureRetryRead")}
      </button>}
      <label>{tr("feature")}
        <select value={feature} disabled={busy} onChange={event => selectFeature(event.target.value)}>
          <option value="">{tr("featureSelect")}</option>
          {view?.features.map(item => <option key={item.featureKey} value={item.featureKey}>{tr("feature_" + item.featureKey)}</option>)}
        </select>
      </label>
      {selected && <>
        <p>{tr(selected.policyConfigured ? selected.enabled ? "featureEnabled" : "featureDisabled" : "featureUnmanaged")}</p>
        {!selected.governanceSupported && <p>{tx("featureUnavailable")}</p>}
        {view?.canSetPolicy && selected.governanceSupported && <fieldset className="wide" disabled={busy}>
          <legend>{tr("featureAppPolicy")}</legend>
          <label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />{tr("featureEnable")}</label>
          <label>{tr("featureProvider")}
            <select value={provider} onChange={event => setProvider(event.target.value)}>
              <option value="">{tx("pending")}</option>
              {selected.providers?.map(item => <option key={item.key} value={item.key}>{item.key}{item.operational ? "" : " — " + tx("featureUnavailable")}</option>)}
            </select>
          </label>
          <button type="button" className="button secondary" onClick={() => void save("policy")}
            disabled={enabled && !selected.providers?.some(item => item.key === provider)}>
            {tr("featureSavePolicy")}
          </button>
        </fieldset>}
        {selected.allocation && <p>{tr("featureUsed")} {count.format(selected.allocation.used)} / {count.format(selected.allocation.quota)}</p>}
        {selected.status === "configuration_required" && <p role="status">{tx("featureUnavailable")}</p>}
        {selected.status === "not_allocated" && <p role="status">{tx("pending")}</p>}
        {selected.status === "exhausted" && <p role="status">{tx("featureExhausted")}</p>}
        {selected.allocation && <p>{tx("featureRemaining")}: {count.format(Math.max(0, selected.allocation.quota - selected.allocation.used))}</p>}
        {view?.canAllocate && selected.governanceSupported && <fieldset className="wide" disabled={busy}>
          <legend>{tr("featureAllocation")}</legend>
          <label>{tr("featureStarts")}<input type="datetime-local" value={start} onChange={event => setStart(event.target.value)} /></label>
          <label>{tr("featureEnds")}<input type="datetime-local" value={end} onChange={event => setEnd(event.target.value)} /></label>
          <label>{tr("featureUnits")}<input inputMode="numeric" type="number" min={0} step={1} value={quota} onChange={event => setQuota(event.target.value)} /></label>
          <button type="button" className="button secondary" disabled={!start || !end || end <= start || quota === ""
              || !Number.isSafeInteger(Number(quota)) || Number(quota) < 0} onClick={() => void save("allocation")}>
            {tr("featureSaveAllocation")}
          </button>
        </fieldset>}
        {view?.canAllocate && selected.governanceSupported && selected.allocation && <fieldset className="wide" disabled={busy}>
          <legend>{tx("commercial")}</legend>
          <label>{tx("commercialModel")}<select value={model} onChange={event => setModel(event.target.value as CommercialModel)} disabled={selected.allocation.used > 0}>
            {commercialModels.map(value => <option key={value} value={value}>{tx(value)}</option>)}
          </select></label>
          <label>{tx("unitPrice")}<input type="text" inputMode="decimal" value={unitPrice} disabled={selected.allocation.used > 0} onChange={event => setUnitPrice(event.target.value)} /></label>
          <label>{tx("budget")}<input type="text" inputMode="decimal" value={budget} onChange={event => setBudget(event.target.value)} /></label>
          <p>{tx("commercialHelp")}</p>
          <button type="button" className="button secondary" disabled={configuredMoneyMinor(unitPrice) === null ||
            model === "free" && configuredMoneyMinor(unitPrice) !== 0 || budget !== "" && configuredMoneyMinor(budget) === null}
            onClick={() => void save("commercial")}>{tx("save")}</button>
        </fieldset>}
      </>}
      {!!view?.history?.length && <div className="wide"><h4>{tx("featureHistory")}</h4><ul>{view.history.map(row =>
        <li key={row.feature_key + row.starts_at}>{tr("feature_" + row.feature_key)} · {new Date(row.starts_at).toLocaleString(language)}
          {" — "}{new Date(row.ends_at).toLocaleString(language)} · {count.format(row.used)} / {count.format(row.quota)}</li>
      )}</ul></div>}
      {view && view.recentAudit.length > 0 && <div className="wide">
        <h4>{tr("featureAudit")}</h4>
        <ul>{view.recentAudit.map(entry => <li key={entry.id}>
          {tr("feature_" + entry.resource_key)} · {tr(entry.action === "feature.policy_updated" ? "featurePolicyChanged" : "featureAllocationChanged")}
          {" · "}{new Date(entry.recorded_at).toLocaleString(language)}
        </li>)}</ul>
      </div>}
    </div>}
  </section>;
}
