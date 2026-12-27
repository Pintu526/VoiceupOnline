export const draftId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type OwnerRoute =
  | { view: "home" | "create" | "apps" | "admin" | "missing" }
  | { view: "saas"; id?: string }
  | { view: "edit" | "preview" | "studio"; id: string };

export function isEnginePath(pathname: string): boolean {
  return pathname === "/engine" || pathname.startsWith("/engine/");
}

export function engineRoute(pathname: string): OwnerRoute {
  const path = pathname.replace(/\/$/, "");
  if (path === "/engine") return { view: "home" };
  if (path === "/engine/create") return { view: "create" };
  if (path === "/engine/apps") return { view: "apps" };
  if (path === "/engine/admin") return { view: "admin" };
  // The owner's businesses. "saas" is the earlier address and stays valid.
  const saas = path.match(/^\/engine\/apps\/(?:business|saas)(?:\/([^/]+))?$/);
  if (saas && (saas[1] === undefined || draftId.test(saas[1]))) return { view: "saas", ...(saas[1] ? { id: saas[1] } : {}) };
  const match = path.match(/^\/engine\/apps\/([^/]+)\/(edit|preview|studio)$/);
  if (match && draftId.test(match[1])) return { view: match[2] as "edit" | "preview" | "studio", id: match[1] };
  return { view: "missing" };
}
