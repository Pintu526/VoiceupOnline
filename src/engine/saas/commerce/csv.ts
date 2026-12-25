// CSV in and out, without a library: quoted fields, commas and line breaks inside quotes, any line ending, and a byte order
// mark so spreadsheets open Hindi and Odia correctly.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && source[i + 1] === "\n") i += 1; row.push(field); field = ""; rows.push(row); row = []; }
    else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** A cell that a spreadsheet would run as a formula is stored as text instead. */
const cell = (value: unknown) => {
  const raw = value === null || value === undefined ? "" : String(value);
  const text = typeof value !== "number" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
export const toCsv = (rows: readonly (readonly unknown[])[]) => `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;

export interface ImportedListing { row: number; title: string; description: string; category: string[]; priceMinor: number; stock: number | null }
export type ImportIssue = { row: number; field: "title" | "category" | "price" | "stock" | "header" };
export const importHeader = ["title", "description", "category", "price", "stock"] as const;
/** Checks every row before anything is saved. Categories are given by path ("furniture/sofas") or by any of their names. */
export function readListings(text: string, categories: readonly { path: string[]; labels: Record<string, string> }[], kind: "product" | "service", parsePrice: (text: string) => number | undefined): { listings: ImportedListing[]; issues: ImportIssue[] } {
  const [header, ...rows] = parseCsv(text);
  const column = (name: string) => header?.findIndex((h) => h.trim().toLowerCase() === name) ?? -1;
  const missing = (kind === "product" ? importHeader : importHeader.slice(0, 4)).filter((h) => h !== "description" && column(h) < 0);
  if (missing.length) return { listings: [], issues: [{ row: 1, field: "header" }] };
  const names = new Map(categories.flatMap((c) => [[c.path.join("/"), c.path], ...Object.values(c.labels).map((l) => [l.trim().toLowerCase(), c.path] as const)] as [string, string[]][]));
  const listings: ImportedListing[] = [], issues: ImportIssue[] = [];
  rows.forEach((r, i) => {
    const row = i + 2, get = (name: string) => (column(name) < 0 ? "" : r[column(name)] ?? "").trim();
    const title = get("title"), category = names.get(get("category").toLowerCase()), priceMinor = parsePrice(get("price")), stock = kind === "service" ? null : /^\d{1,9}$/.test(get("stock")) ? Number(get("stock")) : undefined;
    const bad: ImportIssue["field"][] = [...(!title || title.length > 160 ? ["title" as const] : []), ...(!category ? ["category" as const] : []), ...(priceMinor === undefined ? ["price" as const] : []), ...(stock === undefined ? ["stock" as const] : [])];
    if (bad.length) issues.push(...bad.map((field) => ({ row, field })));
    else listings.push({ row, title, description: get("description").slice(0, 4000), category: category!, priceMinor: priceMinor!, stock: stock! });
  });
  return { listings, issues };
}
export function download(name: string, text: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
