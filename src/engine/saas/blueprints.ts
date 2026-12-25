// Industry blueprints: configuration only. Each is one published release of the shared runtime plus a starting category tree
// that a customer can change. Adding an industry means adding an entry here, or offering any published application.
import { prepareBlueprint, type BusinessDraft } from "../owner/drafts.ts";
import type { Blueprint } from "../contracts.ts";
import type { Category } from "./client.ts";

export interface IndustryBlueprint {
  key: string;
  industry: string;
  draft: Omit<BusinessDraft, "id">;
  categories: Category[];
}
type Row = readonly [path: string, en: string, hi: string, or: string];
const tree = (rows: readonly Row[]): Category[] => rows.map(([path, en, hi, or]) => ({ path: path.split("/"), labels: { en, hi, or } }));

export const industryBlueprints: readonly IndustryBlueprint[] = [
  { key: "home-decor", industry: "Home decor", draft: { name: "Home decor marketplace", idea: "Furniture, lighting, furnishings and handicrafts from independent sellers, with fitting and design services.", model: "hybrid", catalogue: true, bookings: false, offerings: ["Furniture", "Lighting", "Handicrafts"] },
    categories: tree([["furniture", "Furniture", "फ़र्नीचर", "ଆସବାବପତ୍ର"], ["furniture/sofas", "Sofas", "सोफ़ा", "ସୋଫା"], ["furniture/tables", "Tables", "मेज़", "ଟେବୁଲ୍"], ["furniture/beds", "Beds", "पलंग", "ଖଟ"], ["lighting", "Lighting", "लाइट", "ଆଲୋକ"], ["furnishings", "Furnishings", "पर्दे और कपड़े", "ପରଦା ଓ କପଡ଼ା"], ["handicrafts", "Handicrafts", "हस्तशिल्प", "ହସ୍ତଶିଳ୍ପ"], ["design-services", "Interior services", "इंटीरियर सेवाएँ", "ଇଣ୍ଟେରିଅର୍ ସେବା"]]) },
  { key: "natural-products", industry: "Panchagavya and natural products", draft: { name: "Natural products marketplace", idea: "Panchagavya and natural products from cow shelters, farmers and small makers.", model: "product", catalogue: true, bookings: false, offerings: ["Bilona ghee", "Havan samagri", "Vermicompost"] },
    categories: tree([["panchagavya", "Panchagavya", "पंचगव्य", "ପଞ୍ଚଗବ୍ୟ"], ["dairy", "Ghee and dairy", "घी और डेयरी", "ଘିଅ ଓ ଦୁଗ୍ଧଜାତ"], ["pooja", "Pooja and havan", "पूजा और हवन", "ପୂଜା ଓ ହବନ"], ["personal-care", "Personal care", "निजी देखभाल", "ବ୍ୟକ୍ତିଗତ ଯତ୍ନ"], ["farm", "Farm and garden", "खेती और बागवानी", "ଚାଷ ଓ ବଗିଚା"], ["home-care", "Home care", "घर की सफ़ाई", "ଘର ସଫେଇ"]]) },
  { key: "teachtoday", industry: "Education and tuition", draft: { name: "Tuition marketplace", idea: "Find the right teacher for the right topic, at home or online.", model: "service", catalogue: true, bookings: false, offerings: ["Mathematics", "Science", "Languages"] },
    categories: tree([["cbse", "CBSE", "CBSE", "CBSE"], ["cbse/mathematics", "Mathematics", "गणित", "ଗଣିତ"], ["cbse/science", "Science", "विज्ञान", "ବିଜ୍ଞାନ"], ["icse", "ICSE", "ICSE", "ICSE"], ["icse/mathematics", "Mathematics", "गणित", "ଗଣିତ"], ["icse/science", "Science", "विज्ञान", "ବିଜ୍ଞାନ"], ["odisha-board", "Odisha board", "ओडिशा बोर्ड", "ଓଡ଼ିଶା ବୋର୍ଡ"], ["odisha-board/mathematics", "Mathematics", "गणित", "ଗଣିତ"], ["odisha-board/science", "Science", "विज्ञान", "ବିଜ୍ଞାନ"], ["languages", "Languages", "भाषाएँ", "ଭାଷା"], ["music-and-arts", "Music and arts", "संगीत और कला", "ସଙ୍ଗୀତ ଓ କଳା"]]) },
  { key: "panditonline", industry: "Spiritual services", draft: { name: "Pandit services marketplace", idea: "Pandits for pujas, samskaras and consultations, at home or online, in the family's own language.", model: "service", catalogue: true, bookings: false, offerings: ["Griha pravesh", "Satyanarayan puja", "Vivah"] },
    categories: tree([["home-pujas", "Home pujas", "घर की पूजा", "ଘର ପୂଜା"], ["life-ceremonies", "Life ceremonies", "संस्कार", "ସଂସ୍କାର"], ["life-ceremonies/wedding", "Weddings", "विवाह", "ବିବାହ"], ["life-ceremonies/naming", "Naming ceremonies", "नामकरण", "ନାମକରଣ"], ["festivals", "Festival pujas", "त्योहार की पूजा", "ପର୍ବ ପୂଜା"], ["consultations", "Consultations", "परामर्श", "ପରାମର୍ଶ"], ["online", "Online pujas", "ऑनलाइन पूजा", "ଅନଲାଇନ୍ ପୂଜା"]]) },
  { key: "nursing-hub", industry: "Home nursing and care", draft: { name: "Home care marketplace", idea: "Home nursing, elderly care and recovery support from providers the operator has checked.", model: "service", catalogue: true, bookings: false, offerings: ["Home nursing", "Elderly care", "Recovery support"] },
    categories: tree([["nursing", "Home nursing", "घर पर नर्सिंग", "ଘରେ ନର୍ସିଂ"], ["elderly-care", "Elderly care", "बुज़ुर्गों की देखभाल", "ବୟସ୍କଙ୍କ ଯତ୍ନ"], ["mother-and-baby", "Mother and baby", "माँ और शिशु", "ମା' ଓ ଶିଶୁ"], ["recovery", "Recovery support", "ठीक होने में सहायता", "ଆରୋଗ୍ୟ ସହାୟତା"], ["equipment", "Equipment on hire", "किराए पर उपकरण", "ଭଡ଼ାରେ ଉପକରଣ"]]) },
  { key: "catering-hub", industry: "Catering and events", draft: { name: "Catering marketplace", idea: "Caterers and event services for weddings, offices and family functions.", model: "hybrid", catalogue: true, bookings: false, offerings: ["Wedding catering", "Office lunches", "Sweets"] },
    categories: tree([["weddings", "Weddings", "विवाह", "ବିବାହ"], ["corporate", "Corporate", "कॉर्पोरेट", "କର୍ପୋରେଟ୍"], ["family-functions", "Family functions", "पारिवारिक समारोह", "ପାରିବାରିକ ଉତ୍ସବ"], ["cuisine", "Cuisines", "व्यंजन", "ବ୍ୟଞ୍ଜନ"], ["cuisine/odia", "Odia", "ओड़िया", "ଓଡ଼ିଆ"], ["cuisine/north-indian", "North Indian", "उत्तर भारतीय", "ଉତ୍ତର ଭାରତୀୟ"], ["cuisine/south-indian", "South Indian", "दक्षिण भारतीय", "ଦକ୍ଷିଣ ଭାରତୀୟ"], ["sweets", "Sweets", "मिठाई", "ମିଠା"], ["event-services", "Event services", "समारोह सेवाएँ", "ଉତ୍ସବ ସେବା"]]) },
  // For any trade that has no entry of its own: the categories come from the owner's own words.
  { key: "any-goods", industry: "Any goods", draft: { name: "Goods marketplace", idea: "Goods of many sellers in one place, for any trade.", model: "product", catalogue: true, bookings: false, offerings: ["Goods"] }, categories: tree([["goods", "Goods", "सामान", "ସାମଗ୍ରୀ"]]) },
  { key: "any-services", industry: "Any services", draft: { name: "Services marketplace", idea: "Services of many providers in one place, for any trade.", model: "service", catalogue: true, bookings: false, offerings: ["Services"] }, categories: tree([["services", "Services", "सेवाएँ", "ସେବା"]]) },
  { key: "any-business", industry: "Any goods and services", draft: { name: "Marketplace", idea: "Goods and services of many people in one place, for any trade.", model: "hybrid", catalogue: true, bookings: false, offerings: ["Goods", "Services"] }, categories: tree([["goods", "Goods", "सामान", "ସାମଗ୍ରୀ"], ["services", "Services", "सेवाएँ", "ସେବା"]]) }
];
/** The three that fit any trade, by what is offered. */
export const anyTrade = { product: "any-goods", service: "any-services", both: "any-business" } as const;

/** The configuration that is published for an industry, in all three languages. */
export function blueprintConfiguration(b: IndustryBlueprint): Blueprint {
  const [base, ...others] = (["en", "hi", "or"] as const).map((locale) => prepareBlueprint({ ...b.draft, id: "00000000-0000-4000-8000-000000000000" }, locale));
  return { ...base, key: b.key, locales: Object.assign({}, base.locales, ...others.map((o) => o.locales)) };
}
