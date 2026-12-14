import type { PublicOfficeholderProfile } from "./publicOfficeholderProfiles.ts";
import { readLimitedAuthorityText } from "./boundedAuthorityResponse.ts";

export { readLimitedAuthorityText } from "./boundedAuthorityResponse.ts";

const home = new URL("https://fard.odisha.gov.in/en");
const register = new URL("https://odisha.gov.in/index.php/en/about-us/whos-who/department?page=2");
const department = "Fisheries & Animal Resources Development Department";
const allowedOrigins = new Set([home.origin, register.origin]);

export interface OdishaAuthorityEvidence {
  value: string;
  evidence: { sourceUrl: string; retrievedOn: string };
}

export interface OdishaAuthorityDiscovery {
  institutionKey: "odisha-fard-minister";
  fields: Record<"officeholder" | "designation" | "department" | "website", OdishaAuthorityEvidence>
    & Partial<Record<"photograph" | "responsibilities" | "officeAddress" | "email" | "phone", OdishaAuthorityEvidence>>;
  verifiedSources: string[];
  publicProfile?: PublicOfficeholderProfile;
}

export function createOdishaProfileSourceReader(transport = fetch) {
  return async (url: URL, kind: "html" | "json"): Promise<string> => {
    const htmlAllowed = kind === "html" && url.origin === "https://assembly.odisha.gov.in"
      && (url.pathname === "/CouncilOfMinister.aspx" && !url.search
        || url.pathname === "/Details.aspx" && /^CouncilOfMinister\/[^/&<>]{1,160}\.HTML$/i.test(url.searchParams.get("page") ?? "")
          && [...url.searchParams.keys()].length === 1
        || url.pathname === "/MemberofAssembly.aspx" && url.searchParams.get("filterType") === "constituency"
          && /^[a-z][a-z .-]{0,79}$/i.test(url.searchParams.get("filterValue") ?? "") && [...url.searchParams.keys()].length === 2);
    const jsonAllowed = kind === "json" && url.origin === "https://www.wikidata.org" && url.pathname === "/w/api.php"
      && ["wbsearchentities", "wbgetentities"].includes(url.searchParams.get("action") ?? "");
    if ((!htmlAllowed && !jsonAllowed) || url.username || url.password || url.hash) throw new Error("profile_source_not_allowed");
    const response = await transport(url, {
      redirect: "error", signal: AbortSignal.timeout(6500),
      headers: { Accept: kind === "html" ? "text/html" : "application/json", "User-Agent": "VoiceUpAuthorityDiscovery/1.0 (+https://voiceup.live/)" }
    });
    if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes(kind === "html" ? "text/html" : "application/json")
      || (response.url && new URL(response.url).href !== url.href)) throw new Error("profile_source_unavailable");
    return readLimitedAuthorityText(response, kind === "html" ? 600_000 : 450_000);
  };
}

export function supportsOdishaAuthorityDiscovery(campaign: {
  title?: string; objectives?: string; description?: string; appealContent?: string;
  locationReference?: { verificationState?: string; sourceDataset?: string; level?: string; officialCode?: string | null };
}): boolean {
  const location = campaign.locationReference;
  return location?.verificationState === "canonical_verified"
    && location.sourceDataset === "india-lgd" && location.level === "state" && location.officialCode === "21"
    && /\b(?:animal husbandry|animal welfare|livestock|veterinary|cow|cattle|gau samman|gauvansh|gaushala)\b/i.test(
      [campaign.title, campaign.objectives, campaign.description, campaign.appealContent].filter(Boolean).join(" ")
    );
}

const decode = (html: string) => html.replace(/<[^>]*>/g, " ")
  .replace(/&(?:amp|#38);/g, "&").replace(/&(?:nbsp|#160);/g, " ").replace(/&(?:quot|#34);/g, '"')
  .replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
const key = (label: string) => label.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

async function retrieve(url: URL, transport: typeof fetch): Promise<string> {
  if (!allowedOrigins.has(url.origin) || url.username || url.password || url.protocol !== "https:") {
    throw new Error("authority_source_not_allowed");
  }
  const response = await transport(url, { redirect: "error", signal: AbortSignal.timeout(8000), headers: { Accept: "text/html" } });
  if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes("text/html")
    || (response.url && new URL(response.url).href !== url.href)) throw new Error("authority_source_unavailable");
  return readLimitedAuthorityText(response, 600_000);
}

export async function discoverOdishaAnimalWelfareAuthority(
  campaign: Parameters<typeof supportsOdishaAuthorityDiscovery>[0], transport = fetch, now = new Date()
): Promise<OdishaAuthorityDiscovery> {
  if (!supportsOdishaAuthorityDiscovery(campaign)) throw new Error("authority_scope_unsupported");
  const officialPage = await retrieve(home, transport);
  const portal = await retrieve(register, transport);
  if (!key(decode(officialPage.match(/<title>([^<]+)<\/title>/i)?.[1] ?? "")).includes(key(department))) {
    throw new Error("authority_department_mismatch");
  }
  // Role-specific link plus the bounded visible heading/role, rather than any
  // personal name or contact elsewhere on either page.
  const profiles = [...officialPage.matchAll(/(<img\b[^>]*>)?\s*<h3\b[^>]*>\s*<a\b[^>]*href="\/en\/honble-minister-state-indcharge\/[^"]+"[^>]*>([^<]+)<\/a>\s*<\/h3>\s*<p\b[^>]*>([^<]+)<\/p>/gi)];
  if (profiles.length !== 1) throw new Error("authority_office_not_unique");
  const [, imageTag, nameHTML, roleHTML] = profiles[0];
  const name = decode(nameHTML);
  const role = decode(roleHTML);
  const corroborated = new Set<string>();
  for (const row of portal.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cols = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].slice(0, 4).map(col => decode(col[1]));
    if (key(cols[2] ?? "") === key(role) && key(cols[3] ?? "") === key(department)) {
      corroborated.add(key(cols[1] ?? ""));
    }
  }
  if (!name || name.length > 120 || !role || role.length > 120 || corroborated.size !== 1 || !corroborated.has(key(name))) {
    throw new Error("authority_sources_disagree");
  }
  const retrievedOn = now.toISOString().slice(0, 10);
  const sourced = (value: string, source: URL = home): OdishaAuthorityEvidence =>
    ({ value, evidence: { sourceUrl: source.href, retrievedOn } });
  const fields: OdishaAuthorityDiscovery["fields"] = {
    officeholder: sourced(name),
    designation: sourced(role, register),
    department: sourced(department),
    website: sourced(home.href)
  };
  const photoPath = imageTag?.match(/\bsrc="([^"]+)"/i)?.[1];
  const photoAlt = imageTag?.match(/\balt="([^"]+)"/i)?.[1];
  if (photoPath?.startsWith("/sites/default/files/") && photoAlt && key(decode(photoAlt)) === key(name)) {
    const photo = new URL(photoPath, home);
    if (photo.origin === home.origin) fields.photograph = sourced(photo.href);
  }
  const verifiedSources = [home.href, register.href];
  const contactLink = officialPage.match(/href="(\/en\/contact-us)"/i)?.[1];
  if (contactLink) {
    const page = new URL(contactLink, home);
    try {
      const contact = decode(await retrieve(page, transport));
      const office = contact.match(/Address:\s*(Fisheries & Animal Resources Development Department,[^<>]{1,220}?)\s+Phone:\s*\(0674\)\s*([2-9]\d{6})(?:,\s*\d{7})?\s+Fax:\s*[^<>]{1,55}?\s+Official Email:\s*([a-z0-9._-]+@(?:nic\.in|odisha\.gov\.in))\b/i);
      if (office) {
        fields.officeAddress = sourced(office[1], page);
        fields.phone = sourced("0674-" + office[2], page);
        fields.email = sourced(office[3], page);
        verifiedSources.push(page.href);
      }
    } catch { /* Do not infer institutional contacts from other page content. */ }
  }
  const objectiveLink = officialPage.match(/href="(\/en\/about-us\/objectivess)"/i)?.[1];
  if (objectiveLink) {
    const page = new URL(objectiveLink, home);
    try {
      const body = await retrieve(page, transport);
      const content = body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? "";
      const actions = new Set([...content.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
        .map(item => decode(item[1]).replace(/^[^\p{L}\p{N}]+/u, ""))
        .filter(line => line.length <= 220 && /\b(?:livestock|animal management|veterinary|animal health)\b/i.test(line)));
      const responsibilities = [...actions].slice(0, 2).join(" ");
      if (responsibilities) {
        fields.responsibilities = sourced(responsibilities, page);
        verifiedSources.push(page.href);
      }
    } catch { /* Optional responsibilities remain unpopulated when the source fails. */ }
  }
  return { institutionKey: "odisha-fard-minister", fields, verifiedSources };
}
