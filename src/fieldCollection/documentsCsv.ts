// Filtered CSV inventory of the document archive. Reuses the SAME server contract as the archive list
// (voiceup_fc_list_documents_page_v1: authorization, filters, keyset cursor) - no separate export engine, no extra data.
export interface ExportableDocument {
  kind: string; id: string; filename: string; mediaType?: string; isOriginal?: boolean; byteSize: number; sha256: string;
  pageCount: number; batchId: string | null; createdAt: string; state?: string | null; district?: string | null;
  uploaderId?: string | null; ownedByMe?: boolean;
}
export const CSV_COLUMNS = ["document_id", "kind", "origin", "media_type", "filename", "bytes", "sha256", "pages", "batch_id", "uploaded_at", "state", "district", "uploader_id", "own_document"] as const;
export const MAX_EXPORT_ROWS = 50_000;

/** Neutralises spreadsheet formula injection (=,+,-,@, tab, CR) and quotes per RFC 4180. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function documentsToCsv(items: ExportableDocument[]): string {
  const rows = items.map((d) => [d.id, d.kind, d.isOriginal === false ? "derived_page" : "original", d.mediaType ?? "", d.filename, d.byteSize, d.sha256, d.pageCount,
    d.batchId ?? "", d.createdAt, d.state ?? "", d.district ?? "", d.uploaderId ?? "", d.ownedByMe ? "yes" : "no"].map(csvCell).join(","));
  return `\uFEFF${CSV_COLUMNS.join(",")}\r\n${rows.join("\r\n")}${rows.length ? "\r\n" : ""}`;
}
/** Walks the keyset cursor until exhausted or MAX_EXPORT_ROWS; reports truncation instead of hiding it. */
export async function collectAllPages(
  fetchPage: (cursor: { createdAt: string; id: string } | null) => Promise<{ items: ExportableDocument[]; hasMore: boolean; nextCursor: { createdAt: string; id: string } | null }>,
  max = MAX_EXPORT_ROWS
): Promise<{ items: ExportableDocument[]; truncated: boolean }> {
  const out: ExportableDocument[] = []; let cursor: { createdAt: string; id: string } | null = null;
  for (let guard = 0; guard < 1000; guard += 1) {
    const page = await fetchPage(cursor);
    out.push(...page.items);
    if (out.length >= max) return { items: out.slice(0, max), truncated: page.hasMore || out.length > max };
    if (!page.hasMore || !page.nextCursor) return { items: out, truncated: false };
    cursor = page.nextCursor;
  }
  return { items: out, truncated: true };
}
