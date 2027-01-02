// Places below the district, read one district at a time (public/geography/odisha-places, built from the Local Government Directory).
// A place leads to offices in two ways: a constituency that the official extents settle, and a local body that the directory names.
// Where the directory or the extents leave a question open, the answer says so, and nothing is chosen.
import { resolveConstituenciesForLocation } from "../businessOs/electoral/electoralAuthorityResolver.ts";
import { parliamentarySeatsOf, type ParliamentarySeat } from "../businessOs/electoral/odishaParliament.ts";
import type { ElectoralConstituencyRecord } from "../businessOs/electoral/electoralAuthorityTypes.ts";
import type { InstitutionLevel } from "./levels.ts";

type Row = [code: string, name: string];
export interface DistrictPlaces {
  v: 1; source: string; district: Row;
  blocks: [code: string, name: string, councils: [code: string, name: string, villages: Row[]][], villages: Row[]][];
  /** Gram Panchayats and villages for which the directory gives no certain block. */
  unplaced: [code: string, name: string, samiti: string, villages: Row[]][]; loose: Row[];
  towns: [code: string, name: string, kind: "municipal_corporation" | "municipality" | "nagar_panchayat", wards: Row[]][];
}
export type PlaceKind = "block" | "panchayat" | "village" | "town" | "ward";
export interface LocalPlace {
  kind: PlaceKind; name: string; district: string; block?: string; panchayat?: string; town?: string; townKind?: DistrictPlaces["towns"][number][2]; code?: string;
  /** False where the directory names no certain block. */
  placed: boolean;
  /** Typed by the organiser because the directory does not have it. */
  typed?: boolean;
}

export const placeStates = ["Odisha"];
const kept = new Map<string, Promise<unknown>>();
export function readPlaces<T>(file: string, get: typeof fetch = fetch, base = import.meta.env?.BASE_URL ?? "/"): Promise<T> {
  const known = kept.get(file) as Promise<T> | undefined;
  if (known) return known;
  const reading = get(`${base}geography/odisha-places/${file}.json`).then(async answer => {
    if (!answer.ok) throw new Error("places_unavailable");
    const value = await answer.json() as { v?: number };
    if (value?.v !== 1) throw new Error("places_unavailable");
    return value as T;
  });
  kept.set(file, reading); reading.catch(() => kept.delete(file)); // a failed reading may be tried again
  return reading;
}
export async function placesOfDistrict(name: string, get?: typeof fetch): Promise<DistrictPlaces | undefined> {
  const { districts } = await readPlaces<{ v: 1; districts: Row[] }>("index", get), code = districts.find(([, known]) => known === name)?.[0];
  return code ? readPlaces<DistrictPlaces>(code, get) : undefined;
}

/** Every place of a district as one list, larger ones first. */
export function listPlaces(data: DistrictPlaces): LocalPlace[] {
  const district = data.district[1], out: Record<PlaceKind, LocalPlace[]> = { town: [], block: [], panchayat: [], ward: [], village: [] };
  for (const [code, name, councils, villages] of data.blocks) {
    out.block.push({ kind: "block", name, district, block: name, code, placed: true });
    for (const [gp, council, inside] of councils) {
      out.panchayat.push({ kind: "panchayat", name: council, district, block: name, panchayat: council, code: gp, placed: true });
      for (const [id, village] of inside) out.village.push({ kind: "village", name: village, district, block: name, panchayat: council, code: id, placed: true });
    }
    for (const [id, village] of villages) out.village.push({ kind: "village", name: village, district, block: name, code: id, placed: true });
  }
  for (const [gp, council, , inside] of data.unplaced) {
    out.panchayat.push({ kind: "panchayat", name: council, district, panchayat: council, code: gp, placed: false });
    for (const [id, village] of inside) out.village.push({ kind: "village", name: village, district, panchayat: council, code: id, placed: false });
  }
  for (const [id, village] of data.loose) out.village.push({ kind: "village", name: village, district, code: id, placed: false });
  for (const [code, name, townKind, wards] of data.towns) {
    out.town.push({ kind: "town", name, district, town: name, townKind, code, placed: true });
    for (const [id, ward] of wards) out.ward.push({ kind: "ward", name: ward, district, town: name, townKind, code: id, placed: true });
  }
  return Object.values(out).flat();
}
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** A few letters are enough. Names that begin with them come first; the same name in several places is listed several times. */
export function findLocalPlaces(places: readonly LocalPlace[], typed: string, limit = 12): LocalPlace[] {
  const wanted = plain(typed);
  if (wanted.length < 2) return [];
  return places.map(place => { const name = plain(place.name), at = name === wanted ? 0 : name.startsWith(wanted) ? 1 : ` ${name}`.includes(` ${wanted}`) ? 2 : name.includes(wanted) ? 3 : 9; return { place, at }; })
    .filter(item => item.at < 9 && item.place.kind !== "ward").sort((a, b) => a.at - b.at).slice(0, limit).map(item => item.place);
}

export interface SeatAnswer {
  /** sure: one constituency by the official extents. choose: several are possible. unknown: nothing official settles it. */
  state: "sure" | "choose" | "unknown"; seats: ElectoralConstituencyRecord[];
  parliament: "sure" | "choose" | "unknown"; parliamentSeats: ParliamentarySeat[];
}
export function seatsOfPlace(state: string, place: LocalPlace): SeatAnswer {
  const none: SeatAnswer = { state: "unknown", seats: [], parliament: "unknown", parliamentSeats: [] };
  // A typed place, or one without a certain block, settles nothing below the district.
  const inside = place.town ? `${place.town} Municipality` : place.placed && !place.typed ? place.block : undefined;
  const found = resolveConstituenciesForLocation({ state, district: place.district, block: inside });
  const seats = found.resolved ? [found.resolved] : found.likely?.length ? found.likely : found.candidates;
  if (!seats.length) return none;
  const parliamentSeats = parliamentarySeatsOf(seats.map(seat => seat.acNo));
  return { state: found.resolved ? "sure" : "choose", seats, parliament: parliamentSeats.length === 1 ? "sure" : parliamentSeats.length ? "choose" : "unknown", parliamentSeats };
}

export interface LocalBody { name: string; department: string; kind: InstitutionLevel }
const townWords = { municipal_corporation: "Municipal Corporation", municipality: "Municipality", nagar_panchayat: "Notified Area Council" } as const;
/** The local bodies of a place, by the names of the directory. They are institutions: no person and no address is known. */
export function bodiesOfPlace(place: LocalPlace): LocalBody[] {
  const out: LocalBody[] = [], rural = "Panchayati Raj & Drinking Water Department", urban = "Department of Housing & Urban Development";
  if (place.panchayat) out.push({ name: `${place.panchayat} Gram Panchayat${place.block ? `, ${place.block} Block` : ""}`, department: rural, kind: "panchayat" });
  if (place.block) out.push({ name: `${place.block} Panchayat Samiti (Block)`, department: rural, kind: "block" });
  if (place.kind === "ward") out.push({ name: `Ward ${place.name}, ${place.town}`, department: urban, kind: "ward" });
  if (place.town) out.push({ name: `${place.town} ${townWords[place.townKind ?? "municipality"]}`, department: urban, kind: "municipal" });
  return out.map(body => ({ ...body, name: body.name.includes(place.district) ? body.name : `${body.name}, ${place.district}` }));
}
