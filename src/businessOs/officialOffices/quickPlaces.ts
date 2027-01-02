// One box for "where": a state, a district, a block, a town or an Assembly constituency of Odisha, in a few letters.
import { ODISHA_ASSEMBLY_CONSTITUENCIES, ODISHA_BLOCK_CONSTITUENCY_MAPPINGS } from "../electoral/electoralAuthorityResolver.ts";
import { ODISHA_TOWN_CONSTITUENCIES } from "../electoral/odishaTownConstituencies.ts";
import { INDIA_STATE_AND_UNION_TERRITORY_NAMES } from "../geography/IndiaAdministrativeHierarchy.ts";
import { findPlaces, type Place } from "../location/smart/model.ts";

export interface QuickPlace { kind: "state" | "district" | "block" | "town" | "constituency"; name: string; state: string; district?: string; block?: string; acCode?: string }
// The electoral table names the same 30 districts and 314 blocks as the LGD dataset (a test compares them). The dataset itself is over
// 20 MB, and this search also runs where somebody is only trying VoiceUp out.
const districts = [...new Set(ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.map(block => block.lgdDistrictName))];
const all: QuickPlace[] = [
  ...INDIA_STATE_AND_UNION_TERRITORY_NAMES.map(name => ({ kind: "state" as const, name, state: name })),
  ...districts.map(name => ({ kind: "district" as const, name, state: "Odisha", district: name })),
  ...ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.map(block => ({ kind: "block" as const, name: block.blockName, state: "Odisha", district: block.lgdDistrictName, block: block.blockName })),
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

/** The place behind the official codes of a position: the district in Odisha, elsewhere the state. Undefined when the codes are unknown. */
export function placeOfCodes(stateCode: string, stateName: string, districtCode: string): QuickPlace | undefined {
  const district = stateCode === "21" ? ODISHA_BLOCK_CONSTITUENCY_MAPPINGS.find(block => block.lgdDistrictId.endsWith(`-district-${districtCode}`))?.lgdDistrictName : undefined;
  if (stateCode === "21") return all.find(place => place.kind === "district" && place.name === district);
  const plain = (text: string) => text.toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");
  return all.find(place => place.kind === "state" && plain(place.name) === plain(stateName));
}
