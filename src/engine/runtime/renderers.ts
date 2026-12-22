// AR-03 rendering compatibility: which renderer implementation draws a component contract version. Renderers are
// selected by contract name and major version; minor and patch versions are backward compatible by the registry's
// versioning rule. A component the frontend has no renderer for (a newer major, or an unknown name) is drawn by the
// generic renderer: its label and disabled actions only, never a guess at props it does not understand.
export type RendererKind = "header" | "catalog-cards" | "booking-button" | "generic";

const renderers: Record<string, { kind: Exclude<RendererKind, "generic">; majors: readonly number[] }> = {
  "presentation.header": { kind: "header", majors: [1] },
  "catalog.cards": { kind: "catalog-cards", majors: [1] },
  "booking.request-button": { kind: "booking-button", majors: [1] }
};

export function rendererFor(componentKey: string): { kind: RendererKind; compatible: boolean } {
  const match = /^(.+)@(\d+)\.\d+\.\d+$/.exec(componentKey);
  if (!match) return { kind: "generic", compatible: false };
  const entry = Object.prototype.hasOwnProperty.call(renderers, match[1]) ? renderers[match[1]] : undefined;
  return entry && entry.majors.includes(Number(match[2])) ? { kind: entry.kind, compatible: true } : { kind: "generic", compatible: false };
}

/** Props a renderer may read; anything else in a component's props is ignored. */
export function catalogCardProps(props: unknown): { titles: string[]; columns: 1 | 2 } {
  const p = (props && typeof props === "object" ? props : {}) as { sampleTitles?: unknown; columns?: unknown };
  const titles = Array.isArray(p.sampleTitles) ? p.sampleTitles.filter((v): v is string => typeof v === "string") : [];
  return { titles, columns: p.columns === 2 ? 2 : 1 };
}
