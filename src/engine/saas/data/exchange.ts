// The file people take away, and the one they bring in. Both are versioned JSON; a checksum shows whether a file was changed or cut short.
import type { EngineSupabase } from "../../platform/client.ts";
import { toEngineError } from "../../platform/commands.ts";

export type ExportScope = "marketplace" | "seller" | "buyer" | "business";
type Row = Record<string, unknown>;
export interface ExportFile { schema: "engine.export/v1"; scope: ExportScope; exportId: string; at: string; withheld: string[]; counts: Record<string, number>; sha256: string; sections: Record<string, Row[]> }
export interface ImportListing { kind: "product" | "service"; title: string; description: string; category: string[]; territory: string[]; priceMinor: number; currency: string; stock?: number; minQuantity?: number; tiers?: unknown[]; taxBps?: number; returnDays?: number; attributes?: unknown[]; variants?: Row[] }
export interface ImportResult { applied: boolean; importId?: string; new: number; duplicates: number; refused: number; rows: { row: number; title: string | null; result: "new" | "duplicate" | "refused"; code?: string; detail?: string }[] }

/** Keys in a fixed order, so the same data always has the same checksum. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Row)[k])}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export async function checksum(sections: ExportFile["sections"]): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(sections)));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** Reads a file somebody chose. Says what is wrong instead of guessing. */
export async function openExport(text: string): Promise<{ ok: true; file: ExportFile } | { ok: false; reason: "not-an-export" | "changed" }> {
  let f: Partial<ExportFile>;
  try { f = JSON.parse(text); } catch { return { ok: false, reason: "not-an-export" }; }
  if (!f || f.schema !== "engine.export/v1" || typeof f.sections !== "object" || !f.sections || !f.counts || Object.values(f.sections).some((x) => !Array.isArray(x))) return { ok: false, reason: "not-an-export" };
  if (await checksum(f.sections) !== f.sha256 || Object.entries(f.sections).some(([k, v]) => v.length !== f.counts![k])) return { ok: false, reason: "changed" };
  return { ok: true, file: f as ExportFile };
}
/** The listings in an export, in the form the import accepts. Withdrawn and refused ones stay behind. */
export function listingsFrom(file: Pick<ExportFile, "sections">): ImportListing[] {
  return (file.sections.listings ?? []).filter((l) => l.status === "published" || l.status === "pending").map((l) => {
    const terms = (l.terms ?? {}) as Row, variants = ((l.variants ?? []) as Row[]).filter((v) => v.active !== false).map(({ sku, label, priceMinor, stock }) => ({ sku, label, priceMinor, stock }));
    return { kind: l.kind, title: l.title, description: l.description, category: l.category, territory: l.territory, priceMinor: l.priceMinor, currency: l.currency, ...(l.kind === "product" ? { stock: l.stock } : {}),
      ...(l.terms ? { minQuantity: terms.minQuantity, tiers: terms.tiers, taxBps: terms.taxBps, returnDays: terms.returnDays, attributes: terms.attributes } : {}), ...(variants.length ? { variants } : {}) } as ImportListing;
  });
}

/** What an owner designed, as far as another marketplace can take it. The rest belongs to people or to trade and stays behind. */
export const designSections = ["pageImages", "collections", "records", "pages", "forms", "manufacturers", "products", "synonyms", "workflows", "memberPlans", "plans", "coupons", "policies"] as const;
export const designFrom = (file: Pick<ExportFile, "sections">): Record<string, Row[]> => Object.fromEntries(designSections.filter((k) => file.sections[k]?.length).map((k) => [k, file.sections[k]]));
export interface RestoreResult { applied: boolean; new: number; exists: number; refused: number; rows: { section: string; name: string; result: "new" | "exists" | "refused"; code?: string; detail?: string | null }[] }

export function createExchangeClient(supabase: Pick<EngineSupabase, "rpc">) {
  async function rpc<T>(name: string, args: Row): Promise<T> {
    const { data, error } = await supabase.rpc(`voiceup_engine_${name}`, args);
    if (error) throw toEngineError(error);
    return data as T;
  }
  type Begun = Omit<ExportFile, "sections" | "sha256"> & { sections: string[] };
  return {
    async exportAll(scope: ExportScope, id: string, progress?: (done: number, all: number) => void): Promise<ExportFile> {
      const x = scope === "business" ? await rpc<Begun>("saas_export", { p_business_id: id }) : await rpc<Begun>("market_export", { p_installation_id: id, p_scope: scope });
      const sections: ExportFile["sections"] = {}, all = Object.values(x.counts).reduce((a, b) => a + b, 0);
      let done = 0;
      for (const section of x.sections) {
        sections[section] = [];
        for (let after: string | null = null, first = true; first || after !== null; first = false) {
          const page: { rows: Row[]; next: string | null } = await rpc("export_page", { p_export_id: x.exportId, p_section: section, p_after: after });
          sections[section].push(...page.rows); done += page.rows.length; after = page.next; progress?.(done, all);
        }
      }
      // Trade goes on while a long export runs; the counts describe what is in the file.
      return { ...x, counts: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, v.length])), sha256: await checksum(sections), sections };
    },
    exports: (inst: string) => rpc<{ exportId: string; scope: ExportScope; at: string; mine: boolean; records: number }[]>("market_exports", { p_installation_id: inst }),
    importListings: (inst: string, listings: ImportListing[], trial: boolean, key: string) => rpc<ImportResult>("market_import", { p_installation_id: inst, p_document: { schema: "engine.listings/v1", listings }, p_trial: trial, p_idempotency_key: key }),
    restore: (inst: string, sections: Record<string, Row[]>, trial: boolean) => rpc<RestoreResult>("market_restore", { p_installation_id: inst, p_sections: sections, p_trial: trial }),
    imports: (inst: string) => rpc<{ importId: string; at: string; listings: number; status: "applied" | "undone" }[]>("market_imports", { p_installation_id: inst }),
    undo: (id: string) => rpc<{ withdrawn: number }>("market_undo_import", { p_import_id: id })
  };
}
