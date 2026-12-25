// The rules of pages and collections. The database holds the same rules (20261224170000) and decides; this copy serves the screens.
import { checkForm, type Field, type Words } from "../forms/model.ts";

export type Who = "everyone" | "signed_in" | "sellers" | "owner";
export type PageLink = { page: string } | { area: "home" | "account" | "seller" | "provider" } | { url: string };
type Common = { id: string; show?: "signed_in" | "signed_out" };
export type SimplePart = Common & (
  | { type: "heading"; text: Words; level: 2 | 3 } | { type: "text"; text: Words } | { type: "notice"; text: Words; tone: "info" | "good" | "warn" }
  | { type: "button"; label: Words; to: PageLink; strong?: boolean } | { type: "image"; image: string; alt: Words } | { type: "faq"; items: { q: Words; a: Words }[] }
  | { type: "facts"; items: { value: Words; label: Words }[] } | { type: "line" } | { type: "goods"; most: number; category?: string[]; words?: string }
  | { type: "records"; collection: string; most: number; search?: boolean; sort?: string; down?: boolean } | { type: "entry"; collection: string });
export type Part = SimplePart | (Common & { type: "columns"; columns: SimplePart[][] }) | { id: string; type: "shop" };
export type PartType = Part["type"];
export const partTypes: readonly PartType[] = ["heading", "text", "image", "button", "notice", "columns", "facts", "faq", "goods", "records", "entry", "line", "shop"];
export interface Page { title: Words; about?: Words; for: Who; parts: Part[] }
export interface CollectionLink { key: string; label: Words; to: string; many?: boolean; required?: boolean }
export interface Definition { name: Words; fields: Field[]; title: string; readers: Who; writers: Exclude<Who, "everyone">; hidden?: string[]; review?: boolean; links?: CollectionLink[] }

const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v), chars = (s: string) => [...s].length;
const words = (v: unknown, max: number) => plain(v) && typeof v.en === "string" && /[^ \t\n\r\f\v]/.test(v.en) && Object.entries(v).every(([k, x]) => ["en", "hi", "or"].includes(k) && typeof x === "string" && chars(x) <= max);
const only = (v: unknown, must: string[], may: string[] = []): v is Record<string, unknown> => plain(v) && must.every((k) => k in v) && Object.keys(v).every((k) => must.includes(k) || may.includes(k));
const whole = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi, yes = (v: unknown) => v === undefined || typeof v === "boolean", key = (v: unknown, r: RegExp) => typeof v === "string" && r.test(v);
const collectionKey = /^[a-z][a-z0-9-]{0,39}$/, fieldKey = /^[a-z][a-z0-9_]{0,39}$/;
export const pageAddress = /^(?!(?:public|account|seller|provider|admin|shop)$)[a-z][a-z0-9-]{0,62}$/;
export function linkOk(v: unknown): v is PageLink {
  if (!plain(v) || Object.keys(v).length !== 1) return false;
  if ("page" in v) return key(v.page, /^[a-z][a-z0-9-]{0,62}$/);
  if ("area" in v) return ["home", "account", "seller", "provider"].includes(v.area as string);
  return typeof v.url === "string" && chars(v.url) <= 500 && /^https:\/\/[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?([/?#][^\s"'<>\\]*)?$/.test(v.url);
}
function partOk(b: Record<string, unknown>, inside: boolean): boolean {
  const is = (must: string[], may: string[] = []) => only(b, ["id", "type", ...must], ["show", ...may]);
  switch (b.type) {
    case "heading": return is(["text", "level"]) && words(b.text, 160) && (b.level === 2 || b.level === 3);
    case "text": return is(["text"]) && words(b.text, 5000);
    case "notice": return is(["text", "tone"]) && words(b.text, 500) && ["info", "good", "warn"].includes(b.tone as string);
    case "button": return is(["label", "to"], ["strong"]) && words(b.label, 60) && linkOk(b.to) && yes(b.strong);
    case "image": return is(["image", "alt"]) && key(b.image, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/) && words(b.alt, 200);
    case "faq": return is(["items"]) && Array.isArray(b.items) && b.items.length >= 1 && b.items.length <= 20 && b.items.every((i) => only(i, ["q", "a"]) && words(i.q, 200) && words(i.a, 2000));
    case "facts": return is(["items"]) && Array.isArray(b.items) && b.items.length >= 1 && b.items.length <= 6 && b.items.every((i) => only(i, ["value", "label"]) && words(i.value, 30) && words(i.label, 100));
    case "line": return is([]);
    case "goods": return is(["most"], ["category", "words"]) && whole(b.most, 1, 12) && (!("category" in b) || (Array.isArray(b.category) && b.category.length <= 6 && b.category.every((x) => typeof x === "string" && chars(x) <= 80))) && (!("words" in b) || (typeof b.words === "string" && chars(b.words) <= 80));
    case "records": return is(["collection", "most"], ["search", "sort", "down"]) && key(b.collection, collectionKey) && whole(b.most, 1, 24) && yes(b.search) && yes(b.down) && (!("sort" in b) || key(b.sort, fieldKey));
    case "entry": return is(["collection"]) && key(b.collection, collectionKey);
    case "shop": return !inside && only(b, ["id", "type"]);
    case "columns": return !inside && is(["columns"]) && Array.isArray(b.columns) && b.columns.length >= 2 && b.columns.length <= 3;
    default: return false;
  }
}
/** The id of the first part that is wrong, "id" or "page" for the page itself, or null. */
export function pageProblem(input: unknown, inside = false): string | null {
  if (!Array.isArray(input) || input.length > (inside ? 10 : 60)) return "page";
  for (const b of input as unknown[]) {
    if (!plain(b) || !key(b.id, /^[a-z0-9]{4,12}$/)) return "id";
    if (("show" in b && b.show !== "signed_in" && b.show !== "signed_out") || !partOk(b, inside)) return b.id as string;
    if (b.type === "columns") for (const column of b.columns as unknown[]) { const p = pageProblem(column, true); if (p) return p === "page" ? b.id as string : p; }
  }
  if (!inside) { const all = allParts(input as Part[]); if (new Set(all.map((x) => x.id)).size !== all.length) return "id"; if (input.filter((x) => (x as Part).type === "shop").length > 1) return "page"; }
  return null;
}
export const allParts = (parts: readonly Part[]): Part[] => [...parts, ...parts.flatMap((p) => p.type === "columns" ? p.columns.flat() : [])];
export function definitionProblem(input: unknown): string | null {
  if (!only(input, ["name", "fields", "title", "readers", "writers"], ["hidden", "review", "links"])) return "shape";
  if (!words(input.name, 80)) return "name";
  if (checkForm(input.fields).length) return "fields";
  const fields = input.fields as Field[], keys = fields.map((f) => f.key), title = fields.find((f) => f.key === input.title);
  if (!title || title.type !== "text" || !title.required || title.showWhen) return "title";
  if (!["everyone", "signed_in", "sellers", "owner"].includes(input.readers as string)) return "readers";
  if (!["signed_in", "sellers", "owner"].includes(input.writers as string)) return "writers";
  if (!yes(input.review)) return "review";
  if ("hidden" in input && !(Array.isArray(input.hidden) && input.hidden.every((h) => typeof h === "string" && keys.includes(h) && h !== input.title))) return "hidden";
  if ("links" in input) {
    const seen = [...keys]; if (!Array.isArray(input.links) || input.links.length > 5) return "links";
    for (const l of input.links as unknown[]) { if (!only(l, ["key", "label", "to"], ["many", "required"]) || !key(l.key, fieldKey) || seen.includes(l.key as string) || !words(l.label, 80) || !key(l.to, collectionKey) || !yes(l.many) || !yes(l.required)) return "links"; seen.push(l.key as string); }
  }
  return null;
}

// ---- editing a page: every change makes a new list, so undo is only going back.
export type Spot = { column?: { id: string; n: number }; at: number };
export const newId = (parts: readonly Part[], random = Math.random) => { const used = new Set(allParts(parts).map((p) => p.id)); for (;;) { const id = `p${Math.floor(random() * 36 ** 7).toString(36).padStart(7, "0")}`; if (!used.has(id)) return id; } };
export const findPart = (parts: readonly Part[], id: string) => allParts(parts).find((p) => p.id === id);
export const changePart = (parts: readonly Part[], next: Part): Part[] => parts.map((p) => p.id === next.id ? next : p.type === "columns" ? { ...p, columns: p.columns.map((c) => c.map((x) => x.id === next.id ? next as SimplePart : x)) } : p);
export const removePart = (parts: readonly Part[], id: string): Part[] => parts.filter((p) => p.id !== id).map((p) => p.type === "columns" ? { ...p, columns: p.columns.map((c) => c.filter((x) => x.id !== id)) } : p);
export function placePart(parts: readonly Part[], part: Part, spot: Spot): Part[] {
  if (!spot.column) return [...parts.slice(0, spot.at), part, ...parts.slice(spot.at)];
  if (part.type === "columns" || part.type === "shop") return [...parts];
  return parts.map((p) => p.type === "columns" && p.id === spot.column!.id ? { ...p, columns: p.columns.map((c, n) => n === spot.column!.n ? [...c.slice(0, spot.at), part, ...c.slice(spot.at)] : c) } : p);
}
export function whereIs(parts: readonly Part[], id: string): Spot | undefined {
  const at = parts.findIndex((p) => p.id === id); if (at >= 0) return { at };
  for (const p of parts) if (p.type === "columns") for (let n = 0; n < p.columns.length; n += 1) { const k = p.columns[n].findIndex((x) => x.id === id); if (k >= 0) return { column: { id: p.id, n }, at: k }; }
  return undefined;
}
/** Moves a part to a place counted before it was taken out. A part never moves into itself. */
export function movePart(parts: readonly Part[], id: string, spot: Spot): Part[] {
  const part = findPart(parts, id), from = whereIs(parts, id); if (!part || !from || spot.column?.id === id || (spot.column && (part.type === "columns" || part.type === "shop"))) return [...parts];
  const same = from.column?.id === spot.column?.id && from.column?.n === spot.column?.n;
  return placePart(removePart(parts, id), part, { ...spot, at: same && from.at < spot.at ? spot.at - 1 : spot.at });
}
export const copyPart = (parts: readonly Part[], id: string, random = Math.random): Part[] => {
  const part = findPart(parts, id), at = whereIs(parts, id); if (!part || !at || part.type === "shop") return [...parts];
  let known = [...parts]; const fresh = <P extends Part>(p: P): P => { const next = { ...structuredClone(p), id: newId(known, random) }; known = [...known, { id: next.id, type: "line" }]; return next; }, next = fresh(part);
  return placePart(parts, next.type === "columns" ? { ...next, columns: next.columns.map((c) => c.map((x) => fresh(x))) } : next, { ...at, at: at.at + 1 });
};
