export const publicProfileFields = ["assemblyProfile", "facebook", "x", "instagram", "linkedin", "youtube",
  "professionalWebsite", "officialEmail", "officeTelephone", "constituentMobile", "whatsapp"] as const;
export type PublicProfileField = typeof publicProfileFields[number];
export type ProfileStatus = "institutional" | "verifiedIndividual" | "unconfirmed" | "conflicting" | "notFound" | "sourceUnavailable" | "notAttempted";
export interface PublicProfileCheck {
  source: "officialDirectory" | "openDirectory" | "parliamentContacts" | "platformSearch";
  outcome: "notAttempted" | "sourceUnavailable" | "notFound" | "candidateFound" | "supported";
  url?: string;
  checkedOn?: string;
}
export interface PublicProfileEvidence {
  url: string;
  retrievedOn: string;
  basis: "officialRecord" | "officialCrossLink" | "publicDirectory";
}
export interface PublicProfileFinding {
  status: ProfileStatus;
  confidence: "high" | "limited" | "none";
  values: string[];
  evidence: PublicProfileEvidence[];
  checks?: PublicProfileCheck[];
}
export interface PublicOfficeholderProfile {
  name: string;
  jurisdiction: string;
  constituency?: string;
  district?: { name: string; evidence: PublicProfileEvidence };
  role: string;
  department: string;
  names: Partial<Record<"en" | "hi" | "or", string[]>>;
  identityEvidence: PublicProfileEvidence[];
  fields: Partial<Record<PublicProfileField, PublicProfileFinding>>;
  gaps: ("assemblyUnavailable" | "publicDirectoryUnavailable")[];
}
type ReadSource = (url: URL, kind: "html" | "json") => Promise<string>;
type LooseRecord = Record<string, any>;
const council = new URL("https://assembly.odisha.gov.in/CouncilOfMinister.aspx");
const wikidata = "https://www.wikidata.org";
const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ")
  .replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
const token = (name: string) => name.normalize("NFKC").toLowerCase().replace(/^(?:shri|sri)\.?\s+/, "")
  .replace(/ck/g, "k").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
const seatKey = (value: string) => token(value.replace(/\b(?:vidhan sabha|assembly|constituency)\b/gi, ""));
const bounded = (value: unknown, max = 160): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const qid = (value: unknown): value is string => typeof value === "string" && /^Q[1-9]\d{0,11}$/.test(value);

const social = {
  facebook: { property: "P2013", origin: "https://www.facebook.com", prefix: "" },
  x: { property: "P2002", origin: "https://x.com", prefix: "" },
  instagram: { property: "P2003", origin: "https://www.instagram.com", prefix: "" },
  linkedin: { property: "P6634", origin: "https://www.linkedin.com", prefix: "in/" },
  youtube: { property: "P2397", origin: "https://www.youtube.com", prefix: "channel/" }
} as const;
export type SocialField = keyof typeof social;
export const socialProfileFields = Object.keys(social) as SocialField[];

export function publicProfileUrl(raw: string, field: SocialField | "professionalWebsite"): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port || raw.length > 256) return null;
    if (field === "professionalWebsite") {
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(url.hostname) || /\.(?:local|localhost|internal|invalid)$/i.test(url.hostname)
        || /(?:^|\.)(?:facebook\.com|twitter\.com|x\.com|instagram\.com|linkedin\.com|youtube\.com)$/i.test(url.hostname)) return null;
      return url.origin + url.pathname.replace(/\/$/, "");
    }
    const { origin, prefix } = social[field];
    const hostname = url.hostname.replace(/^www\./, "");
    if (hostname !== new URL(origin).hostname.replace(/^www\./, "") && (field !== "x" || hostname !== "twitter.com")) return null;
    const path = url.pathname.replace(/^\//, "").replace(/\/$/, "");
    if (field === "youtube" && /^@[a-z\d][a-z\d_.-]{1,79}$/i.test(path)) return origin + "/" + path.toLowerCase();
    if (!path.startsWith(prefix)) return null;
    const handle = path.slice(prefix.length);
    if (field === "youtube" ? !/^UC[A-Za-z0-9_-]{22}$/.test(handle) : !/^[a-z\d][a-z\d_.-]{1,79}$/i.test(handle)) return null;
    if (/^(?:share|sharer\.php|intent|home|about|login|watch|explore|reels?|search|help|settings|profile\.php)$/i.test(handle)) return null;
    return origin + "/" + prefix + (field === "youtube" ? handle : handle.toLowerCase());
  } catch { return null; }
}

export function resolvePublicProfileFinding(
  field: PublicProfileField,
  entries: ReadonlyArray<readonly [string, PublicProfileEvidence[]]>,
  checks: PublicProfileCheck[]
): PublicProfileFinding {
  const grouped = new Map<string, PublicProfileEvidence[]>();
  for (const [value, sources] of entries) {
    if (!value.trim()) continue;
    const previous = grouped.get(value) ?? [];
    const bySource = new Map([...previous, ...sources].map(item => [item.url + "|" + item.basis, item]));
    grouped.set(value, [...bySource.values()]);
  }
  const candidates = [...grouped.entries()];
  const official = candidates.filter(([, sources]) => sources.some(item => item.basis !== "publicDirectory"));
  const selected = official.length ? official : candidates;
  const status: ProfileStatus = selected.length > 1 ? "conflicting" : selected.length === 1
    ? !official.length ? "unconfirmed" : field === "assemblyProfile" || field === "officeTelephone" ? "institutional" : "verifiedIndividual"
    : checks.some(check => check.outcome === "sourceUnavailable") ? "sourceUnavailable"
      : checks.some(check => check.outcome !== "notAttempted") ? "notFound" : "notAttempted";
  return {
    status, confidence: status === "institutional" || status === "verifiedIndividual" ? "high" : status === "unconfirmed" ? "limited" : "none",
    values: selected.map(([value]) => value), evidence: selected.flatMap(([, sources]) => sources), checks
  };
}

function api(parameters: Record<string, string>): URL {
  return new URL("/w/api.php?" + new URLSearchParams({ format: "json", maxlag: "5", ...parameters }), wikidata);
}

async function wikiJson(url: URL, read: ReadSource) {
  const data = JSON.parse(await read(url, "json"));
  if (data?.error) throw new Error("public_directory_unavailable");
  return data as LooseRecord;
}

function namesFor(entity: LooseRecord) {
  const names: PublicOfficeholderProfile["names"] = {};
  for (const language of ["en", "hi", "or"] as const) {
    const aliases = Array.isArray(entity.aliases?.[language]) ? entity.aliases[language].slice(0, 8) : [];
    names[language] = [...new Set([entity.labels?.[language]?.value, ...aliases.map((item: LooseRecord) => item?.value),
      entity.sitelinks?.[language + "wiki"]?.title].filter(item => bounded(item)))];
  }
  return names;
}

function claims(entity: LooseRecord, property: string): LooseRecord[] {
  return Array.isArray(entity.claims?.[property]) ? entity.claims[property].slice(0, 20).filter((item: LooseRecord) => item?.rank !== "deprecated") : [];
}

export async function discoverPublicOfficeholderProfile(
  input: { name: string; role: string; department: string; departmentSource: string; departmentPhone?: { value: string; sourceUrl: string } },
  read: ReadSource, now: Date, requested?: PublicProfileField
): Promise<PublicOfficeholderProfile> {
  const retrievedOn = now.toISOString().slice(0, 10);
  const evidence = (url: string, basis: PublicProfileEvidence["basis"] = "officialRecord"): PublicProfileEvidence => ({ url, retrievedOn, basis });
  const target = (field: PublicProfileField) => !requested || requested === field;
  const result: PublicOfficeholderProfile = {
    name: input.name, jurisdiction: "in-state-odisha", role: input.role, department: input.department,
    names: { en: [input.name] }, identityEvidence: [evidence(input.departmentSource)], fields: {}, gaps: []
  };
  const candidates = new Map<PublicProfileField, Map<string, PublicProfileEvidence[]>>();
  function add(field: PublicProfileField, value: string, source: PublicProfileEvidence) {
    if (!target(field) || !value) return;
    const entries = candidates.get(field) ?? new Map<string, PublicProfileEvidence[]>();
    const history = entries.get(value) ?? [];
    if (!history.some(item => item.url === source.url && item.basis === source.basis)) history.push(source);
    entries.set(value, history);
    candidates.set(field, entries);
  }
  if (input.departmentPhone) add("officeTelephone", input.departmentPhone.value, evidence(input.departmentPhone.sourceUrl));
  let memberUrl: URL | undefined;
  let officialIdentityNoMatch = false;
  let queriedOpenDirectory = false;
  let openDirectorySucceeded = false;
  try {
    const listing = await read(council, "html");
    const matches = [...listing.matchAll(/<h4[^>]*>([^<]{1,180})<\/h4>([\s\S]{0,850}?)<a\b[^>]*href=['"](Details\.aspx\?page=CouncilOfMinister\/[^'"&<>]{1,160}\.HTML)['"]/gi)]
      .filter(([, name, body]) => token(plain(name)) === token(input.name)
        && /fisheries\s*&\s*animal resources development/i.test(plain(body)) && /Continuing/i.test(plain(body)));
    if (matches.length !== 1) throw new Error("assembly_identity_unconfirmed");
    const url = new URL(matches[0][3], council);
    const page = await read(url, "html");
    const heading = [...page.matchAll(/<h2[^>]*>([^<]{1,180})<\/h2>/gi)]
      .find(match => token(plain(match[1])) === token(input.name));
    const seat = plain(page.match(/<h4[^>]*>\s*Legislative Assembly Constituency\s*<\/h4>\s*<p[^>]*>([^<]{1,100})<\/p>/i)?.[1] ?? "");
    const offices = page.match(/<h4[^>]*>\s*Office Held\s*<\/h4>\s*<table\b[^>]*>([\s\S]*?)<\/table>/i)?.[1] ?? "";
    if (!heading || !seat ||
      ![...offices.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].some(([, row]) =>
        /minister of state.*fisheries\s*&\s*animal resources development.*continuing/i.test(plain(row)))) {
      throw new Error("assembly_identity_unconfirmed");
    }
    memberUrl = url;
    result.constituency = seat;
    result.identityEvidence.push(evidence(council.href), evidence(url.href));
    add("assemblyProfile", url.href, evidence(url.href));
    const emailSection = page.match(/<h4[^>]*>\s*(?:Official )?Email\s*<\/h4>\s*<p[^>]*>([\s\S]{1,320}?)<\/p>/i)?.[1] ?? "";
    const email = plain(emailSection).replace(/\s*\((?:at)\)\s*/gi, "@").replace(/\s*\((?:dot)\)\s*/gi, ".").toLowerCase();
    if (/^[a-z0-9._-]+@(?:[a-z0-9-]+\.)*(?:gov|nic)\.in$/.test(email)) add("officialEmail", email, evidence(url.href));
    // Only explicit official constituent-service labels count. A public page's
    // generic "Mobile No", residential address and personal section are ignored.
    for (const match of page.matchAll(/<h4[^>]*>\s*(?:Official\s+)?Constituent(?:\s+Services)?\s+(Mobile|WhatsApp)\s*:?\s*<\/h4>\s*<p[^>]*>([\s\S]{1,160}?)<\/p>/gi)) {
      const number = plain(match[2]).replace(/[ ()-]/g, "");
      if (/^(?:\+91)?[6-9]\d{9}$/.test(number)) add(match[1].toLowerCase() === "mobile" ? "constituentMobile" : "whatsapp",
        number.startsWith("+") ? number : "+91" + number, evidence(url.href));
    }
    // Restrict links to the matched member card, never global site banners/share links.
    const card = page.slice((heading.index ?? 0) + heading[0].length)
      .match(/^([\s\S]{0,9000}?)<h4[^>]*>\s*Personal Information\s*<\/h4>/i)?.[1] ?? "";
    for (const [, href, label] of card.matchAll(/<a\b[^>]*href=['"](https:\/\/[^'"<>]{1,256})['"][^>]*>([\s\S]{0,160}?)<\/a>/gi)) {
      const title = plain(label).toLowerCase();
      const field = socialProfileFields.find(platform => title === `official ${platform} profile` || title === `official ${platform} page`
        || (platform === "x" && title === "official twitter profile") || (platform === "youtube" && title === "official youtube channel"));
      const kind = field ?? (title === "official professional website" ? "professionalWebsite" : undefined);
      const value = kind && publicProfileUrl(href, kind);
      if (kind && value) add(kind, value, evidence(url.href, "officialCrossLink"));
    }
  } catch (error) {
    officialIdentityNoMatch = error instanceof Error && error.message === "assembly_identity_unconfirmed";
    if (!officialIdentityNoMatch) result.gaps.push("assemblyUnavailable");
  }

  if (result.constituency && /^[a-z][a-z .-]{0,79}$/i.test(result.constituency)) {
    const url = new URL("/MemberofAssembly.aspx?" + new URLSearchParams({
      filterType: "constituency", filterValue: result.constituency
    }), council);
    try {
      const directory = await read(url, "html");
      const districts = [...new Set([...directory.matchAll(/<a\b[^>]*href=['"]MemberofAssembly\.aspx\?filterType=constituency[^'"]*['"][^>]*>([^<]{1,175})<\/a>/gi)]
        .map(match => plain(match[1]).match(/^(.+?)\s*-\s*\(\s*([\p{L} .-]+?)\s*,\s*Odisha\s*\)$/iu))
        .filter(match => match && seatKey(match[1]) === seatKey(result.constituency ?? ""))
        .map(match => match![2].trim()))];
      if (districts.length === 1) result.district = { name: districts[0], evidence: evidence(url.href) };
    } catch { /* District is optional and never inferred from a home address. */ }
  }

  // Public APIs only. Community data contributes candidates rather than
  // verification. It must match the official name, legislature and seat.
  if (memberUrl && (!requested || socialProfileFields.includes(requested as SocialField) || requested === "professionalWebsite")) {
    queriedOpenDirectory = true;
    try {
      const search = await wikiJson(api({ action: "wbsearchentities", search: input.name.replace(/^(?:Shri|Sri)\s+/i, ""), language: "en", limit: "5" }), read);
      const ids = [...new Set<string>((Array.isArray(search.search) ? search.search : []).slice(0, 5).map((hit: LooseRecord) => hit.id).filter(qid))];
      if (ids.length) {
        const entities = (await wikiJson(api({ action: "wbgetentities", ids: ids.join("|"), props: "labels|aliases|claims|sitelinks",
          languages: "en|hi|or", sitefilter: "enwiki|hiwiki|orwiki" }), read)).entities ?? {};
        const matches = ids.map(id => ({ id, entity: entities[id] ?? {} })).flatMap(({ id, entity }) => {
          if (!(namesFor(entity).en ?? []).some(name => token(name) === token(input.name))) return [];
          const positions = claims(entity, "P39").filter(position => !position.qualifiers?.P582?.length);
          const idsForPosition = positions.flatMap(position => [position.mainsnak?.datavalue?.value?.id,
            ...(position.qualifiers?.P768 ?? []).slice(0, 4).map((item: LooseRecord) => item?.datavalue?.value?.id)]);
          return [{ id, entity, positions, idsForPosition }];
        });
        const entityIds = [...new Set<string>(matches.flatMap(item => item.idsForPosition).filter(qid))].slice(0, 20);
        const labels = entityIds.length ? (await wikiJson(api({ action: "wbgetentities", ids: entityIds.join("|"), props: "labels", languages: "en" }), read)).entities ?? {} : {};
        const nameOf = (id: string) => labels[id]?.labels?.en?.value ?? "";
        const verifiedIdentities = matches.filter(item => item.positions.some(position =>
          /odisha legislative assembly/i.test(nameOf(position.mainsnak?.datavalue?.value?.id)) &&
          (position.qualifiers?.P768 ?? []).slice(0, 4).some((part: LooseRecord) =>
            Boolean(result.constituency) && seatKey(nameOf(part?.datavalue?.value?.id)) === seatKey(result.constituency ?? ""))));
        for (const { id, entity } of verifiedIdentities) {
          const source = evidence(wikidata + "/wiki/" + id, "publicDirectory");
          if (verifiedIdentities.length === 1) {
            const names = namesFor(entity);
            result.names = { ...names, en: [...new Set([input.name, ...(names.en ?? [])])] };
            result.identityEvidence.push(source);
          }
          for (const field of socialProfileFields) {
            const entry = social[field];
            for (const claim of claims(entity, entry.property)) {
              const value = claim.mainsnak?.datavalue?.value;
              const url = bounded(value, 80) && /^[a-z\d_.-]+$/i.test(value) && publicProfileUrl(entry.origin + "/" + entry.prefix + value, field);
              if (url) add(field, url, source);
            }
          }
          for (const claim of claims(entity, "P856")) {
            const value = claim.mainsnak?.datavalue?.value;
            const url = bounded(value, 256) && publicProfileUrl(value, "professionalWebsite");
            if (url) add("professionalWebsite", url, source);
          }
        }
      }
      openDirectorySucceeded = true;
    } catch { result.gaps.push("publicDirectoryUnavailable"); }
  }

  for (const field of publicProfileFields.filter(target)) {
    const entries = [...(candidates.get(field)?.entries() ?? [])];
    const supported = entries.some(([, sources]) => sources.some(item => item.basis !== "publicDirectory"));
    const openCandidate = entries.some(([, sources]) => sources.some(item => item.basis === "publicDirectory"));
    const checks: PublicProfileCheck[] = [{
      source: "officialDirectory", url: memberUrl?.href ?? council.href, checkedOn: retrievedOn,
      outcome: supported ? "supported" : memberUrl || officialIdentityNoMatch ? "notFound" : "sourceUnavailable"
    }];
    if (socialProfileFields.includes(field as SocialField) || field === "professionalWebsite") {
      checks.push({
        source: "openDirectory", url: wikidata + "/wiki/Wikidata:Main_Page",
        ...(queriedOpenDirectory ? { checkedOn: retrievedOn } : {}),
        outcome: openCandidate ? "candidateFound" : !queriedOpenDirectory ? "notAttempted" : openDirectorySucceeded ? "notFound" : "sourceUnavailable"
      });
      checks.push({ source: "platformSearch", outcome: "notAttempted" });
    }
    result.fields[field] = resolvePublicProfileFinding(field, entries, checks);
  }
  return result;
}
