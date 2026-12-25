/** The shared sign-in page, told which Engine page to come back to. Only plain Engine addresses are ever carried, never another site. */
const enginePath = /^\/engine(\/[a-z0-9-]+)*$/;
export const signInHref = (path: string = location.pathname): string => enginePath.test(path) ? `/login?return=${encodeURIComponent(path)}` : "/login";
/** For the sign-in page: the Engine page to open after signing in, or null for the page's usual way. */
export function engineReturn(search: string): string | null {
  const path = new URLSearchParams(search).get("return") ?? "";
  return enginePath.test(path) ? path : null;
}
