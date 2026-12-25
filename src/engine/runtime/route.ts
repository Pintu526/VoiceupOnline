// R1 runtime addressing. The Engine shell serves both the owner console and manufactured applications:
//   /engine, /engine/create, /engine/apps/..., /engine/admin, /engine/manufacture/...  -> owner console
//   /engine/<slug>[/<page>]                                                            -> application, public area
//   /engine/<slug>/(account|seller|provider|admin)[/<page>]                            -> application area
// On a host that is not a VoiceUp platform host, the application is resolved by host (verified installation domain)
// and the same area/page grammar applies from the root. Slugs follow the database rule, so a reserved word can never
// shadow an owner route.
import { isValidSlug } from "../owner/ownerJourney.ts";

export const runtimeAreas = ["public", "account", "seller", "provider", "admin"] as const;
export type RuntimeArea = typeof runtimeAreas[number];

export type RuntimeTarget = { slug: string } | { host: string };

export type ShellRoute =
  | { kind: "owner" }
  | { kind: "runtime"; target: RuntimeTarget; area: RuntimeArea; page?: string; base: string }
  | { kind: "invalid" };

const ownerSegments = new Set(["create", "apps", "admin", "manufacture"]);
const pageSlug = /^[a-z][a-z0-9-]{0,62}$/;

/** Hosts that serve VoiceUp itself, where applications are addressed by path. */
export function isPlatformHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "voiceup.live" || host === "www.voiceup.live" ||
    host.endsWith(".localhost") || host.endsWith(".pages.dev") || host.endsWith(".netlify.app") || host.endsWith(".vercel.app");
}

function areaAndPage(segments: string[]): { area: RuntimeArea; page?: string } | undefined {
  let area: RuntimeArea = "public";
  let rest = segments;
  if (rest.length && (runtimeAreas as readonly string[]).includes(rest[0]) && rest[0] !== "public") {
    area = rest[0] as RuntimeArea;
    rest = rest.slice(1);
  }
  if (rest.length > 1 || (rest.length === 1 && !pageSlug.test(rest[0]))) return undefined;
  return rest.length ? { area, page: rest[0] } : { area };
}

export function shellRoute(location: { hostname: string; pathname: string }): ShellRoute {
  const segments = location.pathname.split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return "\u0000"; }
  });
  if (!isPlatformHost(location.hostname)) {
    const resolved = areaAndPage(segments);
    return resolved ? { kind: "runtime", target: { host: location.hostname.toLowerCase().replace(/\.$/, "") }, ...resolved, base: "" }
      : { kind: "invalid" };
  }
  if (segments[0] !== "engine") return { kind: "invalid" };
  if (segments.length === 1 || ownerSegments.has(segments[1])) return { kind: "owner" };
  const slug = segments[1];
  if (!isValidSlug(slug)) return { kind: "invalid" };
  const resolved = areaAndPage(segments.slice(2));
  return resolved ? { kind: "runtime", target: { slug }, ...resolved, base: `/engine/${slug}` } : { kind: "invalid" };
}

export function areaPath(base: string, area: RuntimeArea, page?: string): string {
  return `${base}${area === "public" ? "" : `/${area}`}${page ? `/${page}` : ""}` || "/";
}
