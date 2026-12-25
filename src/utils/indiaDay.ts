/** The day it is in India (YYYY-MM-DD) at a moment. In UTC it is still the day before until 5:30 in the morning in India. */
export function indiaDay(at: number | string | Date = Date.now()): string {
  return new Date(new Date(at).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}
/** A calendar date some days later. Counted without a clock, so the reader's time zone cannot take a day away. */
export function daysAfter(day: string, days: number): string {
  const [year, month, date] = day.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}
