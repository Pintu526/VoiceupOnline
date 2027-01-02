// The whole history of a campaign, page by page. Either every record is there, once and in order, or it ends with a clear reason.
import type { AuthorityCommunication, AuthorityCommunicationExportPage, AuthorityCommunicationFilters } from "../businessOs/authorityCommunications.ts";

interface Source { exportPage(exportId: string, filters: AuthorityCommunicationFilters, page: { size: number; text: boolean; marker?: string; after?: string }): PromiseLike<AuthorityCommunicationExportPage> }
export interface ExportProgress { done: number; total: number }
export interface ExportOptions {
  /** With the text of the letters. The server then gives smaller pages. */
  text: boolean; signal: AbortSignal;
  /** Begins again when somebody changed the history meanwhile; what was taken so far is thrown away. */
  onStart(total: number): void; onPage(items: AuthorityCommunication[]): void; onProgress?(progress: ExportProgress): void;
  size?: number; newId?: () => string;
}
export class ExportStopped extends Error { constructor() { super("authority_communication_export_stopped"); } }
const attempts = 4;

export async function exportCommunications(source: Source, filters: AuthorityCommunicationFilters, { text, signal, onStart, onPage, onProgress, size = text ? 100 : 500, newId = () => crypto.randomUUID() }: ExportOptions): Promise<number> {
  const { limit: _limit, after: _after, ...kept } = filters, going = () => { if (signal.aborted) throw new ExportStopped(); };
  for (let attempt = 1; ; attempt += 1) {
    const id = newId(), seen = new Set<string>();
    try {
      let marker: string | undefined, after: string | undefined, total = 0;
      for (;;) {
        going();
        const page = await source.exportPage(id, kept, { size, text, ...(marker ? { marker, after } : {}) });
        going();
        if (marker === undefined) { total = page.total; onStart(total); }
        for (const item of page.items) { if (seen.has(item.id)) throw new Error("authority_communication_export_incomplete"); seen.add(item.id); }
        onPage(page.items); onProgress?.({ done: seen.size, total });
        if (!page.more) break;
        if (!page.items.length) throw new Error("authority_communication_export_incomplete");
        marker = page.marker; after = page.items[page.items.length - 1].id;
      }
      if (seen.size !== total) throw new Error("authority_communication_export_incomplete");
      return total;
    } catch (error) {
      if (attempt >= attempts || !/_export_changed/.test(String(error))) throw error;
    }
  }
}
