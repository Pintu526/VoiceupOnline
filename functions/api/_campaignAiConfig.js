/* Where the campaign AI may answer, and which sign-in service it asks. Both come from the environment of the deployment:
 *   CAMPAIGN_AI_HOSTNAMES   host names, separated by commas. "*.example.pages.dev" allows the previews below that name.
 *   CAMPAIGN_AI_AUTH_URL    the https address of the Supabase project whose sign-ins count.
 * Where they are absent, the settings of the banner AI are used (BANNER_AI_ALLOWED_HOSTS, a name there includes what lies below it, and
 * BANNER_AI_AUTH_URL), so that one pair of settings is enough for both functions.
 * Without the first, only the staging site answers, as before. Without the second, only the staging site has a sign-in service (Development).
 * A new site is therefore closed until somebody names both, and can never ask the Development project by mistake. */
const STAGING = "voiceup-staging.pages.dev";
const DEVELOPMENT = "https://ravweavcfrpiykfgtmbf.supabase.co";
const under = (host, name) => name.startsWith("*.") ? host.endsWith(name.slice(1)) && host.length > name.length - 1 : host === name;
const isStaging = host => host === STAGING || host.endsWith(`.${STAGING}`);

export function campaignAiHostAllowed(hostname, env = {}) {
  const host = hostname.toLowerCase(), list = value => String(value ?? "").split(",").map(item => item.trim().toLowerCase()).filter(Boolean);
  const own = list(env.CAMPAIGN_AI_HOSTNAMES), named = own.length ? own : list(env.BANNER_AI_ALLOWED_HOSTS).flatMap(name => name.startsWith("*") ? [name] : [name, `*.${name}`]);
  if (!named.length) return isStaging(host);
  // A bare "*" or a top-level pattern would open the function to every site.
  return named.some(name => /^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(name) && (!name.startsWith("*.") || name.split(".").length > 3) && under(host, name));
}
/** The address that answers who a caller is, or null where none is configured. */
export function campaignAiUserUrl(hostname, env = {}) {
  const configured = String(env.CAMPAIGN_AI_AUTH_URL || env.BANNER_AI_AUTH_URL || "").trim();
  if (!configured) return isStaging(hostname.toLowerCase()) ? `${DEVELOPMENT}/auth/v1/user` : null;
  try {
    const url = new URL(configured);
    return url.protocol === "https:" && !url.username && !url.password && ["/", "/auth/v1/user"].includes(url.pathname) && !url.search && !url.hash ? `${url.origin}/auth/v1/user` : null;
  } catch { return null; }
}
