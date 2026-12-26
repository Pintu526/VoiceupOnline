import { here, tell } from "../i18n/phrases";
import { useCallback, useEffect, useState } from "react";
import {
  confirmStoredSheet, downloadFieldCollectionDocument, listFieldCollectionDocumentsPage,
  type FieldCollectionDocumentFilters, type FieldCollectionDocumentPage
} from "./portalClient";
import { storageOutcome } from "./storageLifecycle";
import type { FcTranslationPack } from "./i18n";
import { collectAllPages, documentsToCsv } from "./documentsCsv";

type Item = FieldCollectionDocumentPage["items"][number];

// Document archive over the EXISTING source-document/sheet metadata: server keyset pagination, filters, original
// downloads. Originals (PDF / uploaded image) are labelled apart from derived page images.
export function DocumentArchivePanel({ workspaceId, campaignId, isAdmin, refreshKey, copy }: {
  workspaceId: string; campaignId: string; isAdmin: boolean; refreshKey?: unknown; copy: FcTranslationPack;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<FieldCollectionDocumentPage["nextCursor"]>(null);
  const [hasMore, setHasMore] = useState(false);
  const [filters, setFilters] = useState<FieldCollectionDocumentFilters>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const load = useCallback(async (reset: boolean, from: FieldCollectionDocumentPage["nextCursor"]) => {
    setBusy(true); setError("");
    try {
      const page = await listFieldCollectionDocumentsPage(workspaceId, campaignId, { limit: 50, cursor: reset ? null : from, filters });
      setItems((cur) => (reset ? page.items : [...cur, ...page.items]));
      setHasMore(page.hasMore); setCursor(page.nextCursor);
    } catch { setError("Could not load documents."); } finally { setBusy(false); }
  }, [workspaceId, campaignId, filters]);

  useEffect(() => { void load(true, null); }, [load, refreshKey]);

  async function download(d: Item) {
    try {
      const { blob, filename } = await downloadFieldCollectionDocument(workspaceId, campaignId, d.kind, d.id, d.filename);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      document.body.appendChild(a);
      try { a.click(); } finally { a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
    } catch { setError("Download not permitted or unavailable."); }
  }
  async function extract(d: Item) {
    setBusy(true); setError(""); setStatus("");
    try {
      const result = await confirmStoredSheet(workspaceId, campaignId, d.id, true);
      const outcome = storageOutcome(result, d.id, true);
      setStatus(outcome === "deferred" ? copy.extractionDeferred.replace("{seconds}", String(result.retryAfterSeconds ?? 30)) : outcome === "admitted" ? copy.extractionAdmitted : copy.extractionExisting);
    } catch { setError(copy.extractionFailed); } finally { setBusy(false); }
  }
  async function exportCsv() {
    setBusy(true); setError("");
    try {
      const { items: all, truncated } = await collectAllPages((cur) => listFieldCollectionDocumentsPage(workspaceId, campaignId, { limit: 200, cursor: cur, filters }));
      const blob = new Blob([documentsToCsv(all)], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `field-collection-documents-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      if (truncated) setError("Export was limited to the first 50,000 documents; narrow the filters for the rest.");
    } catch { setError("Could not export documents."); } finally { setBusy(false); }
  }
  const set = (k: keyof FieldCollectionDocumentFilters, v: string) => setFilters((f) => ({ ...f, [k]: v || undefined }));

  return <section aria-label={here("Document archive")} className="field-hint">
    <h3>{here("Documents (")}{items.length}{hasMore ? "+" : ""})</h3>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: "0.4rem" }}>
      <label>{here("Type")}<select value={filters.media ?? ""} onChange={(e) => set("media", e.target.value)}><option value="">{here("All")}</option><option value="pdf">PDF</option><option value="image">{here("Image")}</option></select></label>
      <label>{here("Kind")}<select value={filters.origin ?? ""} onChange={(e) => set("origin", e.target.value)}><option value="">{here("All")}</option><option value="original">{here("Originals")}</option><option value="derived_page">{here("Derived page images")}</option></select></label>
      <label>{here("From")}<input type="date" value={filters.from?.slice(0, 10) ?? ""} onChange={(e) => set("from", e.target.value ? new Date(e.target.value).toISOString() : "")} /></label>
      <label>{here("To")}<input type="date" value={filters.to?.slice(0, 10) ?? ""} onChange={(e) => set("to", e.target.value ? new Date(new Date(e.target.value).getTime() + 86_400_000).toISOString() : "")} /></label>
      <label>{here("State")}<input value={filters.state ?? ""} onChange={(e) => set("state", e.target.value)} /></label>
      <label>{here("District")}<input value={filters.district ?? ""} onChange={(e) => set("district", e.target.value)} /></label>
      <label>{here("Batch id")}<input value={filters.batch ?? ""} onChange={(e) => set("batch", e.target.value.trim())} /></label>
      {isAdmin && <label>{here("Uploader id")}<input value={filters.uploader ?? ""} onChange={(e) => set("uploader", e.target.value.trim())} /></label>}
    </div>
    {error && <p role="alert">{tell(error)}</p>}
    {status && <p role="status">{status}</p>}
    <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: "0.35rem" }}>
      {items.map((d) => <li key={`${d.kind}-${d.id}`} style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
        <span style={{ overflowWrap: "anywhere" }}>
          <strong>{d.isOriginal ? (d.mediaType === "pdf" ? here("Original PDF") : here("Original image")) : here("Derived page image")}</strong> · {d.filename} · {new Date(d.createdAt).toLocaleString()}
          {d.state ? ` · ${d.state}${d.district ? `/${d.district}` : ""}` : ""}{d.ownedByMe ? "" : " · other uploader"}
        </span>
        {d.kind === "sheet" && <button type="button" className="secondary-button" disabled={busy} onClick={() => void extract(d)}>{copy.extractStored}</button>}
        {d.isOriginal && <button type="button" className="secondary-button" onClick={() => void download(d)}>{here("Download original")}</button>}
      </li>)}
    </ul>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void exportCsv()}>{here("Export CSV (current filters)")}</button>
    {hasMore && <button type="button" className="secondary-button" disabled={busy} onClick={() => void load(false, cursor)}>{busy ? here("Loading…") : here("Load more")}</button>}
  </section>;
}
