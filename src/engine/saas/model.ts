// Pure helpers shared by the SaaS console and the marketplace screens.
import type { Category, Limits, Path, PlanInput, Right } from "./client.ts";
import type { Locale } from "../ui/copy.ts";

const languageTag: Record<Locale, string> = { en: "en-IN", hi: "hi-IN", or: "or-IN" };
const digits = (currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

export function formatMoney(minor: number, currency: string, locale: Locale): string {
  const scale = digits(currency);
  const amount = minor / 10 ** scale;
  return new Intl.NumberFormat(languageTag[locale], { style: "currency", currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : scale }).format(amount);
}
export const formatNumber = (value: number, locale: Locale) => new Intl.NumberFormat(languageTag[locale]).format(value);
export const formatDate = (value: string, locale: Locale) => new Intl.DateTimeFormat(languageTag[locale], { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
export const formatMoment = (value: string, locale: Locale) => new Intl.DateTimeFormat(languageTag[locale], { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

/** "4,999.50" -> 499950. Undefined for anything that is not an exact amount in the currency's smallest unit. */
export function parseMoney(text: string, currency: string): number | undefined {
  const scale = digits(currency);
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(text.replace(/[,\s]/g, ""));
  if (!match || (match[2]?.length ?? 0) > scale) return;
  return Number(match[1]) * 10 ** scale + Number((match[2] ?? "").padEnd(scale, "0") || 0);
}
export const moneyInput = (minor: number, currency: string) => String(minor / 10 ** digits(currency));

/** A web address from a name; Hindi and Odia names have no Latin letters, so the fallback is used. */
export function toSlug(name: string, fallback: string): string {
  const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return slug.length >= 3 ? slug : fallback;
}

export const pathKey = (path: Path) => path.join("/");
export function categoryName(categories: readonly Category[], path: Path, locale: Locale, everything: string): string {
  if (!path.length) return everything;
  return path.map((_, i) => {
    const node = categories.find((c) => pathKey(c.path) === pathKey(path.slice(0, i + 1)));
    return node?.labels[locale] ?? node?.labels.en ?? path[i];
  }).join(" › ");
}
/** Country names come from the platform's own language data; other names from the territory service. */
export function territoryName(path: Path, names: ReadonlyMap<string, string>, locale: Locale, everywhere: string): string {
  if (!path.length) return everywhere;
  const country = countryName(path[0], locale);
  return path.length === 1 ? country : `${names.get(path[path.length - 1]) ?? path[path.length - 1]}, ${country}`;
}
export function countryName(code: string, locale: Locale): string {
  try { return new Intl.DisplayNames([languageTag[locale], "en"], { type: "region" }).of(code.toUpperCase()) ?? code.toUpperCase(); }
  catch { return code.toUpperCase(); }
}
export const countries = ("in ae af al am ao ar at au az ba bd be bf bg bh bi bj bn bo br bt bw by ca cd cf cg ch ci cl cm cn co cr cu cv cy cz de dj dk do dz ec ee eg er es et fi fj fr ga gb ge gh gm gn gq gr gt gy hk hn hr ht hu id ie il iq ir is it jm jo jp ke kg kh km kr kw kz la lb lk lr ls lt lu lv ly ma md me mg mk ml mm mn mr mt mu mv mw mx my mz na ne ng ni nl no np nz om pa pe pg ph pk pl ps pt py qa ro rs ru rw sa sb sc sd se sg si sk sl sn so sr ss sv sy sz td tg th tj tl tm tn to tr tt tw tz ua ug us uy uz ve vn vu ws ye za zm zw").split(" ");

/** Every chosen place with every chosen category; "everything" is one empty path. Duplicates are dropped. */
export function combineRights(territories: readonly Path[], categories: readonly Path[], exclusive: boolean): Right[] {
  const seen = new Set<string>();
  return territories.flatMap((territory) => categories.map((category): Right => ({ territory, category, ...(exclusive ? { exclusive } : {}) })))
    .filter((right) => { const key = JSON.stringify([right.territory, right.category]); return seen.has(key) ? false : (seen.add(key), true); });
}
/** The places and categories behind a set of rights, when it is such a combination; otherwise undefined. */
export function splitRights(rights: readonly Right[]): { territories: Path[]; categories: Path[]; exclusive: boolean } | undefined {
  const unique = (paths: Path[]) => [...new Map(paths.map((p) => [JSON.stringify(p), p])).values()];
  const territories = unique(rights.map((r) => r.territory)), categories = unique(rights.map((r) => r.category));
  const exclusive = rights.some((r) => r.exclusive);
  if (territories.length * categories.length !== rights.length || rights.some((r) => Boolean(r.exclusive) !== exclusive)) return;
  // A duplicate can mask an absent pair even when the total matches the grid.
  const pairs = new Set(rights.map((r) => JSON.stringify([r.territory, r.category])));
  if (pairs.size !== rights.length) return;
  return { territories, categories, exclusive };
}

export interface PlanForm {
  name: string; price: string; currency: string; interval: "month" | "year" | "days" | "forever"; days: string; trialDays: string; graceDays: string; commission: string;
  sellers: string; providers: string; listings: string; reverse: boolean; participantPlans: boolean; exclusive: boolean;
}
export const blankPlan: PlanForm = { name: "", price: "", currency: "INR", interval: "month", days: "90", trialDays: "0", graceDays: "7", commission: "0", sellers: "25", providers: "25", listings: "500", reverse: true, participantPlans: true, exclusive: false };
const whole = (text: string, max: number) => /^\d{1,9}$/.test(text.trim()) && Number(text) <= max ? Number(text) : undefined;

/** The same name publishes a new revision of the plan; names in other scripts still get a key of their own. */
export const planKey = (name: string) => toSlug(name, `plan-${[...name.trim()].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7).toString(36)}`);

/** A blank limit means unlimited. Returns the first field that needs correcting, or the plan the server expects. */
export function planInput(form: PlanForm): { ok: true; input: PlanInput } | { ok: false; field: keyof PlanForm } {
  if (!form.name.trim() || form.name.trim().length > 80) return { ok: false, field: "name" };
  const forever = form.interval === "forever", priceMinor = forever ? 0 : parseMoney(form.price, form.currency);
  if (priceMinor === undefined) return { ok: false, field: "price" };
  const trialDays = forever ? 0 : whole(form.trialDays, 365), graceDays = whole(form.graceDays, 90), days = form.interval === "days" ? whole(form.days, 1095) : 1;
  if (!days) return { ok: false, field: "days" };
  if (trialDays === undefined) return { ok: false, field: "trialDays" };
  if (graceDays === undefined) return { ok: false, field: "graceDays" };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(form.commission) || Number(form.commission) > 100) return { ok: false, field: "commission" };
  const limits: Limits = { admins: 5 };
  for (const field of ["sellers", "providers", "listings"] as const) {
    if (!form[field].trim()) { limits[field] = null; continue; }
    const value = whole(form[field], 999999999);
    if (value === undefined) return { ok: false, field };
    limits[field] = value;
  }
  return { ok: true, input: { key: planKey(form.name), name: form.name.trim(), priceMinor, currency: form.currency, trialDays, graceDays,
    ...(form.interval === "month" || form.interval === "year" ? { interval: form.interval } : { interval: "once" as const, ...(forever ? { permanent: true } : { validDays: days }) }),
    commissionBps: Math.round(Number(form.commission) * 100), limits, features: ["listings", ...(form.reverse ? ["reverse-marketplace"] : []), ...(form.participantPlans ? ["participant-plans"] : [])],
    exclusiveAllowed: form.exclusive } };
}
