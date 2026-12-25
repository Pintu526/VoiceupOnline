// One booking as a calendar file that every calendar program reads (RFC 5545). Made on the reader's own device.
const safe = (x: string) => x.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n").replace(/[\p{Cc}]/gu, "");
/** Lines of at most 75 bytes; a longer one goes on after a space, never inside a letter. */
function fold(line: string): string {
  const out: string[] = []; let now = "", size = 0; const bytes = (c: string) => new TextEncoder().encode(c).length;
  for (const c of line) { const n = bytes(c); if (size + n > 74) { out.push(now); now = " "; size = 1; } now += c; size += n; }
  return [...out, now].join("\r\n");
}
const at = (x: string) => new Date(x).toISOString().replace(/[-:]|\.\d{3}/g, "");
export function bookingCalendar(b: { id: string; title: string; start: string; end: string; place?: string; description?: string; now?: string }): string {
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//VoiceUp//Engine//EN", "METHOD:PUBLISH", "BEGIN:VEVENT", `UID:${safe(b.id)}@engine.voiceup`, `DTSTAMP:${at(b.now ?? new Date().toISOString())}`, `DTSTART:${at(b.start)}`, `DTEND:${at(b.end)}`, `SUMMARY:${safe(b.title)}`, ...(b.place ? [`LOCATION:${safe(b.place)}`] : []), ...(b.description ? [`DESCRIPTION:${safe(b.description)}`] : []), "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT2H", `DESCRIPTION:${safe(b.title)}`, "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}
