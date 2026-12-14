import { useEffect, useRef, useState } from "react";
import { invokeWorkspaceLocationCatalog, loadStudioDelegations, updateStudioDelegation, assignStudioExistingMember, type StudioDelegation } from "../../backend";
import { WorkspaceCanonicalLocationPicker } from "../../businessOs/location/ui";
import { useTranslation } from "../../i18n";

function localInputValue(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function CampaignStudioDelegationPanel({ workspaceId, campaignId }: { workspaceId: string; campaignId: string }) {
  const { t } = useTranslation();
  const tr = (key: string) => t("cp2Studio." + key);
  const [rows, setRows] = useState<StudioDelegation[]>([]);
  const [assignmentId, setAssignmentId] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [jurisdiction, setJurisdiction] = useState<Parameters<typeof updateStudioDelegation>[4]>(undefined);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [memberId, setMemberId] = useState("");
  const scope = JSON.stringify([workspaceId, campaignId]);
  const currentScope = useRef({ scope });
  if (currentScope.current.scope !== scope) currentScope.current = { scope };
  useEffect(() => () => { currentScope.current = { scope }; }, []);
  const mutation = useRef(false);
  useEffect(() => {
    if (!show) return;
    let active = true;
    setRows([]); setAssignmentId(""); setMemberId(""); setJurisdiction(undefined); setExpiresAt("");
    setBusy(true);
    setNotice("");
    loadStudioDelegations(workspaceId, campaignId)
      .then(value => { if (active) setRows(value); })
      .catch(() => { if (active) setNotice("delegationFailed"); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [show, workspaceId, campaignId]);
  const selected = rows.find(row => row.id === assignmentId);
  async function assign() {
    if (busy || mutation.current || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(memberId.trim())) return;
    mutation.current = true; const origin = currentScope.current;
    setBusy(true); setNotice("");
    try {
      await assignStudioExistingMember(workspaceId, campaignId, memberId.trim());
      const refreshed = await loadStudioDelegations(workspaceId, campaignId);
      if (currentScope.current === origin) { setRows(refreshed); setMemberId(""); setNotice("delegationSaved"); }
    } catch { if (currentScope.current === origin) setNotice("delegationFailed"); }
    finally { mutation.current = false; if (currentScope.current === origin) setBusy(false); }
  }
  async function save(revoke: boolean) {
    if (!selected || busy || mutation.current || (revoke && !window.confirm(tr("delegationConfirm")))) return;
    mutation.current = true; const origin = currentScope.current;
    setBusy(true);
    setNotice("");
    try {
      await updateStudioDelegation(workspaceId, campaignId, selected.id,
        expiresAt ? new Date(expiresAt).toISOString() : null, jurisdiction, revoke);
      const result = await loadStudioDelegations(workspaceId, campaignId);
      if (currentScope.current !== origin) return;
      setRows(result);
      if (revoke) setAssignmentId("");
      setJurisdiction(undefined);
      setNotice("delegationSaved");
    } catch {
      if (currentScope.current === origin) setNotice("delegationFailed");
    } finally {
      mutation.current = false;
      if (currentScope.current === origin) setBusy(false);
    }
  }
  return <section aria-label={tr("delegationTitle")} aria-busy={busy}>
    <button type="button" className="button secondary" aria-expanded={show} onClick={() => setShow(value => !value)}>
      {tr("delegationTitle")}
    </button>
    {show && <div className="form-grid">
      <label>{t("cp2Functional.memberId")}<input value={memberId} disabled={busy} onChange={event => setMemberId(event.target.value)} /></label>
      <button type="button" className="button secondary" disabled={busy || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(memberId.trim())}
        onClick={() => void assign()}>{t("cp2Functional.assignMember")}</button>
      {notice && <p role={notice === "delegationFailed" ? "alert" : "status"}>{tr(notice)}</p>}
      <label>{tr("delegationAssignment")}
        <select value={assignmentId} disabled={busy} onChange={event => {
          const entry = rows.find(row => row.id === event.target.value);
          setAssignmentId(entry?.id ?? "");
          setExpiresAt(localInputValue(entry?.expiresAt ?? null));
          setJurisdiction(undefined);
        }}>
          <option value="">{tr("delegationSelect")}</option>
          {rows.map(row => <option key={row.id} value={row.id}>{row.userId}</option>)}
        </select>
      </label>
      {selected && <>
        <label>{tr("delegationExpiry")}
          <input type="datetime-local" value={expiresAt} disabled={busy} onChange={event => setExpiresAt(event.target.value)} />
        </label>
        <p>{selected.jurisdiction?.labelSnapshot ?? tr("delegationNoArea")}</p>
        <WorkspaceCanonicalLocationPicker key={selected.id} workspaceId={workspaceId} transport={invokeWorkspaceLocationCatalog}
          label={tr("delegationArea")} id={"cp2-jurisdiction-" + selected.id} disabled={busy}
          onChange={(_, reference) => setJurisdiction(reference)} onClear={() => setJurisdiction(null)} />
        <div className="inline-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={() => setJurisdiction(null)}>
            {tr("delegationClear")}
          </button>
          {jurisdiction === null && <span role="status">{tr("delegationAreaRemoved")}</span>}
          <button type="button" className="button primary" disabled={busy} onClick={() => void save(false)}>{tr("save")}</button>
          <button type="button" className="button secondary" disabled={busy} onClick={() => void save(true)}>{tr("delegationRevoke")}</button>
        </div>
      </>}
    </div>}
  </section>;
}
