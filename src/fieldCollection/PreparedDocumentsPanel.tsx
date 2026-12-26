import { here } from "../i18n/phrases";
import { useEffect, useState } from "react";
import { cancelPreparation, listPreparationsForScope, preparedFileToFile, removeFilesBySha256, type PreparationRecord } from "./guestLocalStash";
import type { StagedIngestSheet } from "./types";

const PERSISTED: ReadonlySet<StagedIngestSheet["status"]> = new Set(["uploaded", "ocr_ready", "needs_manual_transcription"]);

// Documents prepared before sign-in are shown here for explicit confirmation. Nothing is staged or uploaded
// automatically. Recovery copies are removed ONLY for documents whose durable registration is confirmed
// (every derived sheet uploaded); failed or pending documents stay for retry.
export function PreparedDocumentsPanel({ scope, accountLabel, destinationLabel, geographyReady, geographyLabel, stagedSheets, busy, onStage }: {
  scope: { workspaceId: string; campaignId: string }; accountLabel: string; destinationLabel: string;
  geographyReady: boolean; geographyLabel: string; stagedSheets: StagedIngestSheet[]; busy: boolean;
  onStage: (files: File[]) => Promise<void>;
}) {
  const [records, setRecords] = useState<PreparationRecord[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [staged, setStaged] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState("");

  const refresh = () => listPreparationsForScope(scope).then(setRecords);
  useEffect(() => { void refresh(); }, [scope.workspaceId, scope.campaignId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clear only successfully persisted documents.
  useEffect(() => {
    if (!records.length || !stagedSheets.length) return;
    let alive = true;
    void (async () => {
      let cleared = 0;
      for (const rec of records) {
        const done = new Set<string>();
        for (const f of rec.files) {
          const sheets = stagedSheets.filter((s) => s.fileSha256 === f.sha256 || s.sourcePdfSha256 === f.sha256);
          if (sheets.length && sheets.every((s) => PERSISTED.has(s.status)) && (f.type !== "application/pdf" || sheets.every((s) => s.originalDocumentId))) done.add(f.sha256);
        }
        if (done.size) cleared += await removeFilesBySha256(rec.id, done);
      }
      if (alive && cleared) { setNote(`${cleared} document(s) confirmed stored and removed from the recovery copy.`); void refresh(); }
    })();
    return () => { alive = false; };
  }, [stagedSheets, records]); // eslint-disable-line react-hooks/exhaustive-deps

  const files = records.flatMap((r) => r.files.map((f) => ({ rec: r, f })));
  if (!files.length && !note) return null;
  const pending = files.filter(({ f }) => !staged.has(f.sha256));

  return <section aria-label={here("Prepared documents")} className="field-hint" style={{ border: "1px solid currentColor", borderRadius: 8, padding: "0.6rem" }}>
    <h3>{here("Prepared documents (")}{files.length})</h3>
    {note && <p role="status">{note}</p>}
    {files.length > 0 && <>
      <p>{here("Destination:")}{" "}<strong>{destinationLabel}</strong><br />{here("Signed in as:")}{" "}<strong>{accountLabel}</strong><br />{here("Collection location:")}{" "}<strong>{geographyReady ? geographyLabel : "not completed yet"}</strong></p>
      <ul>{files.map(({ rec, f }) => <li key={`${rec.id}-${f.sha256}`} style={{ overflowWrap: "anywhere" }}>{f.name} ({Math.ceil(f.size / 1024)}{" "}KB){staged.has(f.sha256) ? " · queued" : ""}</li>)}</ul>
      <label style={{ display: "flex", gap: "0.4rem", alignItems: "flex-start" }}>
        <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        {here("I confirm these documents are for this campaign and this account.")}
      </label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.4rem" }}>
        <button type="button" className="primary-button" disabled={busy || !confirmed || !geographyReady || pending.length === 0}
          onClick={async () => {
            const toStage = pending.map(({ f }) => preparedFileToFile(f));
            await onStage(toStage);
            setStaged((cur) => new Set([...cur, ...pending.map(({ f }) => f.sha256)]));
          }}>{here("Add to upload queue")}</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={async () => {
          for (const r of records) await cancelPreparation(r.id);
          setConfirmed(false); setStaged(new Set()); await refresh();
        }}>{here("Not my account / discard")}</button>
      </div>
      {!geographyReady && <p role="note"><small>{here("Complete the collection location above to continue.")}</small></p>}
      <p><small>{here("Then press “Upload & Extract”. Documents are kept here until storage is confirmed; failed ones stay for retry.")}</small></p>
    </>}
  </section>;
}
