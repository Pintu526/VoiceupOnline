/** The shared sign-in page, told which Engine page to come back to. Only plain Engine addresses are ever carried, never another site. */
const enginePath = /^\/engine(\/[a-z0-9-]+)*$/;
function returnPath(path: string): string | null {
  const canonical = path.replace(/\/$/, "");
  return enginePath.test(canonical) ? canonical : null;
}
export const signInHref = (path: string = location.pathname): string => {
  const target = returnPath(path);
  return target ? `/login?return=${encodeURIComponent(target)}` : "/login";
};
/** For the sign-in page: the Engine page to open after signing in, or null for the page's usual way. */
export function engineReturn(search: string): string | null {
  const path = new URLSearchParams(search).get("return") ?? "";
  return returnPath(path);
}
