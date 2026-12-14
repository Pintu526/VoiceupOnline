import { readLimitedAuthorityText } from "./boundedAuthorityResponse.ts";
import {
  publicProfileFields, publicProfileUrl, resolvePublicProfileFinding, socialProfileFields,
  type PublicOfficeholderProfile, type PublicProfileEvidence, type PublicProfileField, type SocialField
} from "./publicOfficeholderProfiles.ts";

const origin = "https://members-api.parliament.uk";
const normal = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[\s.]+/g, "");

interface CommonsMember {
  id?: number;
  nameDisplayAs?: string;
  latestHouseMembership?: { house?: number; membershipFrom?: string; membershipFromId?: number; membershipEndDate?: string | null; membershipStatus?: { statusIsActive?: boolean } };
}
interface PublishedContact { type?: string; email?: string; phone?: string; website?: string; isWebAddress?: boolean; line1?: string }

export async function discoverUkParliamentOfficeholderProfiles(
  identity: { name: string; constituency: string; constituencyId: number },
  transport = fetch,
  now = new Date(),
  requested?: PublicProfileField
): Promise<PublicOfficeholderProfile> {
  if (!identity.name.trim() || identity.name.length > 120 || !identity.constituency.trim() || identity.constituency.length > 150
      || !Number.isSafeInteger(identity.constituencyId) || identity.constituencyId < 1) {
    throw new Error("parliament_scope_invalid");
  }
  const get = async (path: string, parameters?: URLSearchParams) => {
    const url = new URL(path, origin);
    if (parameters) url.search = parameters.toString();
    const response = await transport(url, {
      redirect: "error", signal: AbortSignal.timeout(6500),
      headers: { Accept: "application/json", "User-Agent": "VoiceUpAuthorityDiscovery/1.0 (+https://voiceup.live/)" }
    });
    if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes("application/json")
      || (response.url && new URL(response.url).href !== url.href)) throw new Error("parliament_source_unavailable");
    return { url: url.href, payload: JSON.parse(await readLimitedAuthorityText(response, 400_000)) };
  };
  const { url: searchUrl, payload: listing } = await get("/api/Members/Search",
    new URLSearchParams({ Name: identity.name, House: "1", IsCurrentMember: "true", Take: "20" }));
  if (!Array.isArray(listing?.items)) throw new Error("parliament_source_unavailable");
  const matches = listing.items.slice(0, 20).map((item: { value?: CommonsMember }) => item?.value).filter((member: CommonsMember | undefined) => {
    const term = member?.latestHouseMembership;
    return typeof member?.nameDisplayAs === "string" && normal(member.nameDisplayAs) === normal(identity.name)
      && term?.house === 1 && term.membershipFromId === identity.constituencyId
      && typeof term.membershipFrom === "string" && normal(term.membershipFrom) === normal(identity.constituency)
      && term.membershipEndDate === null && term.membershipStatus?.statusIsActive === true;
  }) as CommonsMember[];
  if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id) || (matches[0].id ?? 0) <= 0) {
    throw new Error("parliament_identity_unconfirmed");
  }
  const member = matches[0];
  const memberPage = `https://members.parliament.uk/member/${member.id}/contact`;
  const evidence = (url: string, basis: PublicProfileEvidence["basis"]): PublicProfileEvidence =>
    ({ url, retrievedOn: now.toISOString().slice(0, 10), basis });
  const fields: PublicOfficeholderProfile["fields"] = {};
  const result: PublicOfficeholderProfile = {
    name: member.nameDisplayAs!, role: "Member of Parliament", department: "House of Commons",
    constituency: member.latestHouseMembership!.membershipFrom,
    jurisdiction: "uk-parliament-constituency:" + identity.constituencyId,
    names: { en: [member.nameDisplayAs!] }, identityEvidence: [evidence(searchUrl, "officialRecord")],
    fields, gaps: []
  };
  let contacts: PublishedContact[] = [];
  let contactResponseAvailable = false;
  if (requested !== "assemblyProfile") {
    try {
      const { payload } = await get(`/api/Members/${member.id}/Contact`);
      if (!Array.isArray(payload?.value)) throw new Error("parliament_source_unavailable");
      contacts = payload.value.slice(0, 50);
      contactResponseAvailable = true;
    } catch { result.gaps.push("assemblyUnavailable"); }
  }
  for (const field of publicProfileFields.filter(item => !requested || item === requested)) {
    const entries: [string, PublicProfileEvidence[]][] = [];
    const add = (value: string | undefined | null, basis: PublicProfileEvidence["basis"] = "officialRecord") => {
      if (value) entries.push([value, [evidence(memberPage, basis)]]);
    };
    if (field === "assemblyProfile") entries.push([memberPage, [evidence(searchUrl, "officialRecord")]]);
    for (const contact of contacts) {
      if (!contact || typeof contact.type !== "string") continue;
      if (field === "officialEmail" && contact.type === "Parliamentary office" && typeof contact.email === "string"
          && /^[a-z0-9._-]+@parliament\.uk$/i.test(contact.email)) {
        add(contact.email.toLowerCase());
      }
      if (field === "officeTelephone" && contact.type === "Parliamentary office") {
        const phone = typeof contact.phone === "string" ? contact.phone.replace(/[ ()-]/g, "") : "";
        if (phone && /^(?:0[1-3]\d{8,9}|\+44[1-3]\d{8,9})$/.test(phone)) add(phone);
      }
      const web = typeof contact.website === "string" ? contact.website
        : contact.isWebAddress === true && typeof contact.line1 === "string" ? contact.line1 : undefined;
      if (field === "professionalWebsite" && contact.type === "Website" && web) {
        const secure = publicProfileUrl(web, "professionalWebsite");
        if (secure) add(secure, "officialCrossLink");
        // An HTTP-only listing stays a candidate. No domain is fetched or
        // reported as a verified HTTPS profile by changing its scheme.
        else if (web.startsWith("http://") && publicProfileUrl(web.replace(/^http:/, "https:"), "professionalWebsite")) {
          add(web, "publicDirectory");
        }
      }
      const type = contact.type.toLowerCase();
      if (socialProfileFields.includes(field as SocialField) && web
          && (type === field || (field === "x" && ["twitter", "x/twitter", "x (twitter)"].includes(type)))) {
        add(publicProfileUrl(web, field as SocialField), "officialCrossLink");
      }
      // A generic office phone never becomes a constituent mobile or WhatsApp.
      if ((field === "constituentMobile" && type === "official constituent mobile")
        || (field === "whatsapp" && type === "official constituent whatsapp")) {
        const phone = typeof contact.phone === "string" ? contact.phone.replace(/[ ()-]/g, "") : "";
        if (phone && /^\+447\d{9}$/.test(phone)) add(phone);
      }
    }
    fields[field] = resolvePublicProfileFinding(field, entries, [{
      source: "parliamentContacts", url: field === "assemblyProfile" ? searchUrl : memberPage, checkedOn: now.toISOString().slice(0, 10),
      outcome: entries.some(([, sources]) => sources.some(item => item.basis !== "publicDirectory")) ? "supported"
        : entries.length ? "candidateFound" : contactResponseAvailable ? "notFound" : "sourceUnavailable"
    }]);
  }
  return result;
}
