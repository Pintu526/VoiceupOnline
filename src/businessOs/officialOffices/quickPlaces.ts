// One box for "where": a state, a district, a block, a town or an Assembly constituency of Odisha, in a few letters.
import { ODISHA_ASSEMBLY_CONSTITUENCIES } from "../electoral/electoralAuthorityResolver.ts";
import { ODISHA_TOWN_CONSTITUENCIES } from "../electoral/odishaTownConstituencies.ts";
import { odishaLgdDataset } from "../geography/OdishaLgdGenerated.ts";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../geography/IndiaAdministrativeHierarchy.ts";
import { findPlaces, type Place } from "../location/smart/model.ts";

export interface QuickPlace { kind: "state" | "district" | "block" | "town" | "constituency"; name: string; state: string; district?: string; block?: string; acCode?: string }
const districts = new Map(odishaLgdDataset.nodes.filter(node => node.level === "district" && node.active).map(node => [node.id, node.name]));
const all: QuickPlace[] = [
  ...INDIA_STATE_AND_UNION_TERRITORY_NAMES.map(name => ({ kind: "state" as const, name, state: name })),
  ...[...districts.values()].map(name => ({ kind: "district" as const, name, state: "Odisha", district: name })),
  ...odishaLgdDataset.nodes.filter(node => node.level === "block" && node.active).flatMap(node => {
    const district = node.ancestorIds.map(id => districts.get(id)).find(Boolean);
    return district ? [{ kind: "block" as const, name: node.name, state: "Odisha", district, block: node.name }] : [];
  }),
  ...ODISHA_TOWN_CONSTITUENCIES.map(town => ({ kind: "town" as const, name: town.town, state: "Odisha", district: town.district })),
  ...ODISHA_ASSEMBLY_CONSTITUENCIES.map(seat => ({ kind: "constituency" as const, name: seat.constituencyName, state: "Odisha", district: seat.lgdDistrictName, acCode: seat.acCode }))
];
const rows = all.map(place => ({ place, row: { state: place.name, district: place.district } as Place }));
const byRow = new Map(rows.map(({ place, row }) => [row, place]));
const order = { state: 0, district: 1, town: 2, block: 3, constituency: 4 };
/** What begins with the typed letters comes first, larger places before smaller ones. */
export function quickPlaces(text: string, limit = 8): QuickPlace[] {
  const typed = text.trim().toLowerCase();
  return findPlaces(rows.map(item => item.row), text, 60).map(row => byRow.get(row)!)
    .sort((a, b) => Number(b.name.toLowerCase().startsWith(typed)) - Number(a.name.toLowerCase().startsWith(typed)) || order[a.kind] - order[b.kind] || a.name.localeCompare(b.name))
    .slice(0, limit);
}
