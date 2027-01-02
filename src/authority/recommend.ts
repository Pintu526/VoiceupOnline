// Which office can do what about a campaign. Built on the kept register and its subject words (suggestOffices); no AI takes part, and
// nothing is chosen here. Every recommendation says why, so that the organiser can disagree with it.
import type { CampaignSubject } from "../contracts/authority.ts";
import { findOffice, officesOfState, suggestOffices, type OfficialOffice } from "../businessOs/officialOffices/officialOffices.ts";

export const authorityParts = ["decision", "policy", "implementing", "supporting", "escalation", "copy"] as const;
export type AuthorityPart = typeof authorityParts[number];
export interface AuthorityRecommendation { office: OfficialOffice; part: AuthorityPart; because: string[] }

export const partWords: Record<AuthorityPart, Record<"en" | "hi" | "or", { title: string; why: string }>> = {
  decision: {
    en: { title: "Can decide", why: "Heads the office that can take or propose this decision." },
    hi: { title: "निर्णय ले सकते हैं", why: "उस कार्यालय के प्रमुख जो यह निर्णय ले या प्रस्तावित कर सकता है।" },
    or: { title: "ନିଷ୍ପତ୍ତି ନେଇପାରିବେ", why: "ଯେଉଁ କାର୍ଯ୍ୟାଳୟ ଏହି ନିଷ୍ପତ୍ତି ନେଇ ବା ପ୍ରସ୍ତାବ ଦେଇପାରିବ, ତାହାର ମୁଖ୍ୟ।" }
  },
  policy: {
    en: { title: "Law and policy", why: "Responsible for the policy, or for drafting and taking a Bill forward." },
    hi: { title: "कानून और नीति", why: "नीति के लिए, या विधेयक बनाने और आगे बढ़ाने के लिए ज़िम्मेदार।" },
    or: { title: "ଆଇନ ଓ ନୀତି", why: "ନୀତି ପାଇଁ, କିମ୍ବା ବିଧେୟକ ପ୍ରସ୍ତୁତି ଓ ଆଗକୁ ନେବା ପାଇଁ ଦାୟୀ।" }
  },
  implementing: {
    en: { title: "Carries it out", why: "Runs the department or district administration that would carry it out." },
    hi: { title: "लागू करेंगे", why: "उस विभाग या ज़िला प्रशासन को चलाते हैं जो इसे लागू करेगा।" },
    or: { title: "କାର୍ଯ୍ୟକାରୀ କରିବେ", why: "ଯେଉଁ ବିଭାଗ ବା ଜିଲ୍ଲା ପ୍ରଶାସନ ଏହାକୁ କାର୍ଯ୍ୟକାରୀ କରିବ, ତାହାର ପରିଚାଳକ।" }
  },
  supporting: {
    en: { title: "Also concerned", why: "A related subject belongs to this department." },
    hi: { title: "इनसे भी जुड़ा है", why: "इससे जुड़ा एक विषय इस विभाग के पास है।" },
    or: { title: "ଏମାନଙ୍କ ସହ ମଧ୍ୟ ଜଡ଼ିତ", why: "ଏହା ସହ ଜଡ଼ିତ ଏକ ବିଷୟ ଏହି ବିଭାଗ ଅଧୀନରେ ଅଛି।" }
  },
  escalation: {
    en: { title: "If nobody answers", why: "Coordinates the departments. Useful when the first office does not reply." },
    hi: { title: "उत्तर न मिलने पर", why: "विभागों का समन्वय करते हैं। पहला कार्यालय उत्तर न दे तो उपयोगी।" },
    or: { title: "ଉତ୍ତର ନ ମିଳିଲେ", why: "ବିଭାଗଗୁଡ଼ିକର ସମନ୍ୱୟ କରନ୍ତି। ପ୍ରଥମ କାର୍ଯ୍ୟାଳୟ ଉତ୍ତର ନ ଦେଲେ ଉପଯୋଗୀ।" }
  },
  copy: {
    en: { title: "For information (copy)", why: "A Bill passed by the Assembly goes to the Governor for assent. A copy informs the office." },
    hi: { title: "सूचना के लिए (प्रतिलिपि)", why: "विधानसभा से पारित विधेयक राज्यपाल की स्वीकृति के लिए जाता है। प्रतिलिपि से कार्यालय को सूचना मिलती है।" },
    or: { title: "ସୂଚନା ପାଇଁ (ପ୍ରତିଲିପି)", why: "ବିଧାନସଭାରେ ଗୃହୀତ ବିଧେୟକ ରାଜ୍ୟପାଳଙ୍କ ସମ୍ମତି ପାଇଁ ଯାଏ। ପ୍ରତିଲିପିରୁ କାର୍ଯ୍ୟାଳୟ ସୂଚନା ପାଏ।" }
  }
};

const aboutLaw = /(?:^|[^\p{L}\p{M}])(?:law|act|bill|legislation|legislative|ordinance|ଆଇନ|ବିଧେୟକ|कानून|क़ानून|विधेयक)(?=$|[^\p{L}\p{M}])/iu;
const wholeState = ["od-chief-minister"], coordinators = ["od-chief-secretary"], assent = ["od-governor"];
const isLawOffice = (office: OfficialOffice) => /^law department|parliamentary affairs/i.test(office.department);
const isMinister = (office: OfficialOffice) => office.id.endsWith("-minister");

export function recommendAuthorities(campaign: CampaignSubject, limit = 12): AuthorityRecommendation[] {
  const text = [campaign.title, campaign.description, campaign.appealContent].filter(Boolean).join(" ");
  const matches = suggestOffices(campaign), law = aboutLaw.test(text.normalize("NFKC"));
  if (!matches.length) return [];
  const whole = matches.some(match => wholeState.includes(match.office.id)) && !campaign.district;
  // The department with the strongest match leads. The others are only concerned. A local matter starts with the district administration.
  // A subject named in the title counts more than one that only the description mentions.
  const inTitle = new Map(suggestOffices({ title: campaign.title, description: "", appealContent: "", state: campaign.state, district: "" }).map(match => [match.office.id, match.score]));
  const weight = (match: typeof matches[number]) => match.score + 2 * (inTitle.get(match.office.id) ?? 0);
  const lead = matches.filter(({ office }) => !office.district && !isLawOffice(office) && !wholeState.includes(office.id) && !coordinators.includes(office.id))
    .sort((a, b) => weight(b) - weight(a))[0]?.office.department;
  const out: AuthorityRecommendation[] = [];
  const add = (office: OfficialOffice | undefined, part: AuthorityPart, because: string[]) => {
    if (office && !out.some(item => item.office.id === office.id)) out.push({ office, part, because });
  };
  for (const { office, because } of matches) {
    if (wholeState.includes(office.id)) { add(office, whole ? "decision" : "escalation", because); continue; }
    if (coordinators.includes(office.id)) { add(office, "escalation", because); continue; }
    if (office.district) { add(office, "decision", because); continue; }
    if (isLawOffice(office)) { add(office, law ? "policy" : "supporting", because); continue; }
    if (office.department !== lead || campaign.district) { add(office, "supporting", because); continue; }
    add(office, isMinister(office) ? whole ? "policy" : "decision" : "implementing", because);
  }
  // A department may publish only a secretary. Then that office is the one to ask.
  if (!whole && !out.some(item => item.part === "decision")) { const first = out.find(item => item.part === "implementing"); if (first) first.part = "decision"; }
  const state = matches[0].office.district ? [] : officesOfState(campaign.state);
  const first = out.find(item => item.part === "decision")?.because ?? [];
  for (const id of coordinators) add(state.find(office => office.id === id), "escalation", first);
  if (law) for (const id of assent) add(state.find(office => office.id === id), "copy", []);
  // Related departments go first when the list is too long; the leading ones stay.
  const room = Math.max(0, limit - out.filter(item => item.part !== "supporting").length);
  let related = 0;
  return out.filter(item => item.part !== "supporting" || ++related <= room)
    .sort((a, b) => authorityParts.indexOf(a.part) - authorityParts.indexOf(b.part));
}

/** What "take this selection" would choose: one main office, the responsible ones beside it, the rest as copies. */
export function recommendedSelection(items: readonly AuthorityRecommendation[]): { main: string; also: string[]; cc: string[]; implementing: string[]; later: string[] } {
  const of = (...parts: AuthorityPart[]) => items.filter(item => parts.includes(item.part)).map(item => item.office.id);
  const [main = "", ...rest] = of("decision");
  return { main, also: [...rest, ...of("policy", "implementing")], cc: of("copy"), implementing: of("implementing").filter(id => id !== main), later: of("escalation") };
}

export const isRegisteredOffice = (id: string) => Boolean(findOffice(id));
