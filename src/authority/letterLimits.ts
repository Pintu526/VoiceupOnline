// How long a letter may be. The server refuses a longer one, so the screen says it while there is still time. Nothing here ever shortens
// what somebody wrote: a cut could take the last request, or half of an Odia or Hindi letter.
export const letterLimit = 12000, subjectLimit = 500;
/** Counted as the server counts: characters, not storage units. */
export const letterLength = (text: string) => { let n = 0; for (const _ of text.trim()) n += 1; return n; };
/** How much room is left. Less than zero: so many characters are too many. */
export const roomIn = (text: string, limit = letterLimit) => limit - letterLength(text);
export const letterFits = (letter: { subject: string; body: string }) => roomIn(letter.subject, subjectLimit) >= 0 && roomIn(letter.body) >= 0;
/** Adds a paragraph once. `fits` is false, and the text unchanged, when there is no room for it. */
export function withParagraph(text: string, paragraph: string): { text: string; fits: boolean } {
  const words = paragraph.trim();
  if (!words || text.split("\n\n").some(part => part.trim() === words)) return { text, fits: true };
  const next = text.trim() ? `${text.trimEnd()}\n\n${words}` : words;
  return roomIn(next) >= 0 ? { text: next, fits: true } : { text, fits: false };
}
