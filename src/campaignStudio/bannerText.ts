// Where the lines of a banner's text go on the 1600 by 900 picture. Kept apart from the editor so that it can be tested.
export interface BannerText { title: string; subtitle: string; organizer: string; cta: string; showTitle: boolean; showSubtitle: boolean; showOrganizer: boolean; showCta: boolean }
export const bannerLines = (text: BannerText): string[] =>
  [text.showTitle ? text.title : "", text.showSubtitle ? text.subtitle : "", text.showOrganizer ? text.organizer : "", text.showCta ? text.cta : ""].flatMap(value => value.split("\n")).filter(line => line.trim());
/** The baseline of the first line. The last line ends at the margin, so that no line leaves the picture at the bottom. */
export function bannerFirstLine(text: { position: string; fontSize: number; safeMargin: number }, lines: number, height=900): number {
  const rest = Math.max(0, lines - 1) * text.fontSize * 1.12;
  return text.position === "top" ? text.safeMargin + text.fontSize : text.position === "center" ? height/2 + text.fontSize * .35 - rest / 2 : height - text.safeMargin - text.fontSize * .25 - rest;
}
