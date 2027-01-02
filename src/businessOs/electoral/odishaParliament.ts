// The 21 parliamentary constituencies of Odisha and the Assembly constituencies each consists of.
// Source: Report of the Delimitation Commission of India, "Parliamentary Constituencies and their Extent", as published by the Government of
// Odisha (Odisha Reference Annual 2011, pages 417 to 430). Eight of them were also compared with the poll notifications of April 2024.
// The seat is held here, never its member: VoiceUp keeps no list of members of the Lok Sabha, so none is named or guessed.
import type { AuthorityRule } from "../../contracts/authority.ts";

export const ODISHA_PARLIAMENT_SOURCE = "https://magazines.odisha.gov.in/orissaannualreference/ORA-2011/pdf/417-430.pdf", ODISHA_PARLIAMENT_RETRIEVED_ON = "2027-01-02";
export interface ParliamentarySeat { pcNo: number; id: string; name: string; reservation: "GEN" | "SC" | "ST"; acNos: readonly number[] }

const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const rows: [name: string, reservation: ParliamentarySeat["reservation"], acNos: number[]][] = [
  ["Bargarh", "GEN", run(1, 7)], ["Sundargarh", "ST", run(8, 14)], ["Sambalpur", "GEN", [...run(15, 19), 62, 63]], ["Keonjhar", "ST", [...run(20, 25), 30]],
  ["Mayurbhanj", "ST", [...run(26, 29), 31, 33, 34]], ["Balasore", "GEN", [32, ...run(35, 40)]], ["Bhadrak", "SC", run(41, 47)], ["Jajpur", "SC", run(48, 54)],
  ["Dhenkanal", "GEN", run(55, 61)], ["Bolangir", "GEN", run(64, 70)], ["Kalahandi", "GEN", [71, 72, ...run(77, 81)]], ["Nabarangpur", "ST", [...run(73, 76), 142, 146, 147]],
  ["Kandhamal", "GEN", [...run(82, 86), 121, 123]], ["Cuttack", "GEN", [...run(87, 91), 93, 120]], ["Kendrapara", "GEN", run(94, 100)], ["Jagatsinghpur", "SC", [92, ...run(101, 106)]],
  ["Puri", "GEN", [...run(107, 110), 118, 119, 122]], ["Bhubaneswar", "GEN", run(111, 117)], ["Aska", "GEN", [...run(124, 126), ...run(128, 131)]],
  ["Berhampur", "GEN", [127, ...run(132, 137)]], ["Koraput", "ST", [...run(138, 141), ...run(143, 145)]]
];
export const ODISHA_PARLIAMENTARY_SEATS: readonly ParliamentarySeat[] = rows.map(([name, reservation, acNos], i) => ({ pcNo: i + 1, id: `parliament-od-pc-${String(i + 1).padStart(2, "0")}`, name, reservation, acNos }));

export const findParliamentarySeat = (id: string) => ODISHA_PARLIAMENTARY_SEATS.find(seat => seat.id === id);
/** The seats that a list of Assembly constituencies lies in. One answer only when all of them lie in the same seat. */
export const parliamentarySeatsOf = (acNos: readonly number[]) => ODISHA_PARLIAMENTARY_SEATS.filter(seat => acNos.some(acNo => seat.acNos.includes(acNo)));

/** The office of the member, without a person and without contacts. */
export function parliamentaryRule(seat: ParliamentarySeat): AuthorityRule {
  const evidence = { sourceUrl: ODISHA_PARLIAMENT_SOURCE, retrievedOn: ODISHA_PARLIAMENT_RETRIEVED_ON };
  return {
    id: seat.id, name: `Member of Parliament, ${seat.name}`, department: "Lok Sabha", position: "Member of Parliament", institutionLevel: "parliamentary",
    level: "state", state: "Odisha", district: "", address: "", phone: "", email: "", category: "Any", locationKeyword: seat.name, postalPrefix: "", submissionMethod: "Physical office", confidence: 0,
    intelligence: { details: {
      designation: { value: `Member of Parliament, ${seat.pcNo}-${seat.name}${seat.reservation === "GEN" ? "" : ` (${seat.reservation})`}`, evidence },
      responsibilities: { value: `Assembly constituencies ${seat.acNos.join(", ")}`, evidence }
    }, officeholderHistory: [] }
  };
}
