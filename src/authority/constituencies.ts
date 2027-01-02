// Signatures beside the representative they concern. A supporter's own record of their representative counts first. A block adds to a
// constituency only where the official extents put the whole block into it; everything else stays open and is shown as open.
import type { SignaturePlaces } from "../businessOs/authorityCommunications.ts";
import { constituencyToAuthorityId, findVerifiedOdishaConstituencyByAuthorityId, resolveConstituenciesForLocation } from "../businessOs/electoral/electoralAuthorityResolver.ts";
import type { ElectoralConstituencyRecord } from "../businessOs/electoral/electoralAuthorityTypes.ts";

export interface SeatSignatures { authorityId: string; seat: ElectoralConstituencyRecord; count: number }
export function signaturesBySeat(places: SignaturePlaces, state: string): { seats: SeatSignatures[]; open: { place: string; count: number; possible: string[] }[] } {
  const seats = new Map<string, SeatSignatures>(), open: { place: string; count: number; possible: string[] }[] = [];
  const add = (seat: ElectoralConstituencyRecord, count: number) => { const authorityId = constituencyToAuthorityId(seat), old = seats.get(authorityId); seats.set(authorityId, { authorityId, seat, count: (old?.count ?? 0) + count }); };
  for (const { authorityId, count } of places.seats) { const seat = findVerifiedOdishaConstituencyByAuthorityId(authorityId); if (seat) add(seat, count); else open.push({ place: authorityId, count, possible: [] }); }
  for (const { district, block, count } of places.blocks) {
    const found = resolveConstituenciesForLocation({ state, district, block });
    if (found.resolved && found.mode === "auto_single_block") add(found.resolved, count);
    else open.push({ place: `${block}, ${district}`, count, possible: found.mode === "ambiguous_split_block" ? found.candidates.map(seat => seat.constituencyName) : [] });
  }
  return { seats: [...seats.values()].sort((a, b) => b.count - a.count || a.seat.acNo - b.seat.acNo), open };
}
/** One line for a letter to this representative. It counts; it names nobody. */
export function seatSummaryText(item: SeatSignatures, on: string, locale: "en" | "hi" | "or"): string {
  const count = item.count.toLocaleString(`${locale}-IN`), day = new Date(`${on}T00:00:00+05:30`).toLocaleDateString(`${locale}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" }), name = item.seat.constituencyName;
  return { en: `Checked signatures from ${name} Assembly constituency up to ${day}: ${count}.`, hi: `${day} तक ${name} विधानसभा क्षेत्र से जाँचे गए हस्ताक्षर: ${count}।`, or: `${day} ପର୍ଯ୍ୟନ୍ତ ${name} ବିଧାନସଭା ନିର୍ବାଚନ ମଣ୍ଡଳୀରୁ ଯାଞ୍ଚ ହୋଇଥିବା ଦସ୍ତଖତ: ${count}।` }[locale];
}
