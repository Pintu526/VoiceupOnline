// What a plan for sellers means for each seller: said to the owner before publishing, and to the seller afterwards. English, Hindi, Odia.
import type { Locale } from "../ui/copy";
import type { ManagedListing, Participant, Path, PlanInput, Right } from "./client";
import { planPrice } from "./length.ts";
import { formatNumber, pathKey, splitRights } from "./model.ts";

type Row = readonly [string, string, string];
export const termsCopy = {
  check: ["Before you publish this plan", "यह प्लान प्रकाशित करने से पहले", "ଏହି ପ୍ଲାନ୍ ପ୍ରକାଶ କରିବା ପୂର୍ବରୁ"],
  terms: ["{plan}: {price}, and {share}% of the goods in each completed order.", "{plan}: {price}, और हर पूरे ऑर्डर के सामान का {share}%।", "{plan}: {price}, ଏବଂ ପ୍ରତି ସମ୍ପୂର୍ଣ୍ଣ ଅର୍ଡରର ସାମଗ୍ରୀ ମୂଲ୍ୟର {share}%।"],
  base: ["The seller owes this to you. The percentage counts the goods after discounts. Delivery is not counted, and refunds are taken off.", "यह विक्रेता को आपको देना है। प्रतिशत छूट के बाद के सामान पर लगता है। डिलीवरी नहीं गिनी जाती और रिफ़ंड घटा दिया जाता है।", "ଏହା ବିକ୍ରେତା ଆପଣଙ୍କୁ ଦେବେ। ଶତକଡ଼ା ରିହାତି ପରର ସାମଗ୍ରୀ ମୂଲ୍ୟ ଉପରେ ଗଣାଯାଏ। ଡେଲିଭରି ଗଣାଯାଏ ନାହିଁ ଏବଂ ଫେରସ୍ତ ଟଙ୍କା ବାଦ୍ ଦିଆଯାଏ।"],
  example: ["Example: for goods of {goods}, the seller owes you {part}.", "उदाहरण: {goods} के सामान पर विक्रेता को आपको {part} देने हैं।", "ଉଦାହରଣ: {goods} ର ସାମଗ୍ରୀ ପାଇଁ ବିକ୍ରେତା ଆପଣଙ୍କୁ {part} ଦେବେ।"],
  nobody: ["Publishing charges nobody and hides nothing. A seller owes this only after you offer the plan and that seller accepts it.", "प्रकाशित करने से किसी से पैसा नहीं लिया जाता और कुछ नहीं छिपता। विक्रेता को यह तभी देना है जब आप प्लान की पेशकश करें और वह उसे स्वीकार करे।", "ପ୍ରକାଶ କଲେ କାହାଠାରୁ ଟଙ୍କା ନିଆଯାଏ ନାହିଁ ଏବଂ କିଛି ଲୁଚେ ନାହିଁ। ଆପଣ ପ୍ଲାନ୍ ପ୍ରସ୍ତାବ ଦେଲେ ଏବଂ ବିକ୍ରେତା ସ୍ୱୀକାର କଲେ ହିଁ ସେ ଏହା ଦେବେ।"],
  later: ["Sellers you approve after this need a plan from you before they can sell.", "इसके बाद मंज़ूर किए गए विक्रेताओं को बेचने से पहले आपसे प्लान चाहिए।", "ଏହା ପରେ ଅନୁମୋଦିତ ବିକ୍ରେତାଙ୍କୁ ବିକିବା ପୂର୍ବରୁ ଆପଣଙ୍କଠାରୁ ପ୍ଲାନ୍ ଦରକାର।"],
  who: ["What it means for each seller", "हर विक्रेता के लिए इसका मतलब", "ପ୍ରତ୍ୟେକ ବିକ୍ରେତାଙ୍କ ପାଇଁ ଏହାର ଅର୍ଥ"],
  stays: ["Sells without a plan and owes you no percentage. This stays so until the seller accepts a plan.", "बिना प्लान बेचते हैं और आपको कोई प्रतिशत नहीं देते। विक्रेता के प्लान स्वीकार करने तक ऐसा ही रहेगा।", "ବିନା ପ୍ଲାନ୍‌ରେ ବିକନ୍ତି ଏବଂ ଆପଣଙ୍କୁ କୌଣସି ଶତକଡ଼ା ଦିଅନ୍ତି ନାହିଁ। ବିକ୍ରେତା ପ୍ଲାନ୍ ସ୍ୱୀକାର କରିବା ପର୍ଯ୍ୟନ୍ତ ଏହିପରି ରହିବ।"],
  agreed: ["Has the plan {plan} ({price}, {share}%). It does not change.", "{plan} प्लान है ({price}, {share}%)। यह नहीं बदलता।", "{plan} ପ୍ଲାନ୍ ଅଛି ({price}, {share}%)। ଏହା ବଦଳେ ନାହିଁ।"],
  goods: ["Goods: {list}", "सामान: {list}", "ସାମଗ୍ରୀ: {list}"], more: ["{list} and {n} more", "{list} और {n} अन्य", "{list} ଏବଂ ଆଉ {n}ଟି"], noGoods: ["No goods published yet", "अभी कोई सामान प्रकाशित नहीं", "ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି ସାମଗ୍ରୀ ପ୍ରକାଶିତ ନୁହେଁ"],
  yes: ["Publish this plan", "यह प्लान प्रकाशित करें", "ଏହି ପ୍ଲାନ୍ ପ୍ରକାଶ କରନ୍ତୁ"], back: ["Go back", "वापस जाएँ", "ଫେରିଯାଆନ୍ତୁ"],
  help: ["Sell plans only if you want to charge people for selling here. Sellers who already sell keep selling without a plan until they accept one. Sellers who come later need a plan first. VoiceUp does not collect these payments.", "प्लान तभी बेचें जब आप यहाँ बेचने का शुल्क लेना चाहते हों। जो विक्रेता पहले से बेचते हैं, वे प्लान स्वीकार करने तक बिना प्लान बेचते रहेंगे। बाद में आने वालों को पहले प्लान चाहिए। VoiceUp ये भुगतान नहीं लेता।", "ଏଠାରେ ବିକିବା ପାଇଁ ଶୁଳ୍କ ନେବାକୁ ଚାହିଁଲେ ହିଁ ପ୍ଲାନ୍ ବିକନ୍ତୁ। ପୂର୍ବରୁ ବିକୁଥିବା ବିକ୍ରେତା ପ୍ଲାନ୍ ସ୍ୱୀକାର କରିବା ପର୍ଯ୍ୟନ୍ତ ବିନା ପ୍ଲାନ୍‌ରେ ବିକିବେ। ପରେ ଆସୁଥିବା ବିକ୍ରେତାଙ୍କୁ ପ୍ରଥମେ ପ୍ଲାନ୍ ଦରକାର। VoiceUp ଏହି ଦେୟ ସଂଗ୍ରହ କରେ ନାହିଁ।"],
  give: ["Once {name} accepts, {name} owes you {price}, and {share}% of the goods in each completed order, and may sell only the places and goods chosen here. Until then nothing changes.", "{name} के स्वीकार करने पर {name} को आपको {price} और हर पूरे ऑर्डर के सामान का {share}% देना है, और केवल यहाँ चुनी जगहों और चीज़ों में ही बिक्री होगी। तब तक कुछ नहीं बदलता।", "{name} ସ୍ୱୀକାର କଲେ {name} ଆପଣଙ୍କୁ {price} ଏବଂ ପ୍ରତି ସମ୍ପୂର୍ଣ୍ଣ ଅର୍ଡରର ସାମଗ୍ରୀ ମୂଲ୍ୟର {share}% ଦେବେ, ଏବଂ କେବଳ ଏଠାରେ ବଛା ସ୍ଥାନ ଓ ସାମଗ୍ରୀରେ ବିକିପାରିବେ। ସେପର୍ଯ୍ୟନ୍ତ କିଛି ବଦଳିବ ନାହିଁ।"],
  prefilled: ["Chosen below: where and what this seller sells today.", "नीचे चुना है: यह विक्रेता आज जहाँ और जो बेचते हैं।", "ତଳେ ବଛାଯାଇଛି: ଏହି ବିକ୍ରେତା ଆଜି ଯେଉଁଠି ଓ ଯାହା ବିକନ୍ତି।"],
  ownEarlier: ["You sell without a plan and owe the marketplace no percentage.", "आप बिना प्लान बेचते हैं और मार्केटप्लेस को कोई प्रतिशत नहीं देते।", "ଆପଣ ବିନା ପ୍ଲାନ୍‌ରେ ବିକନ୍ତି ଏବଂ ମାର୍କେଟପ୍ଲେସ୍‌କୁ କୌଣସି ଶତକଡ଼ା ଦିଅନ୍ତି ନାହିଁ।"],
  ownTerms: ["You owe the marketplace {price}, and {share}% of the goods in each completed order.", "आपको मार्केटप्लेस को {price} और हर पूरे ऑर्डर के सामान का {share}% देना है।", "ଆପଣ ମାର୍କେଟପ୍ଲେସ୍‌କୁ {price} ଏବଂ ପ୍ରତି ସମ୍ପୂର୍ଣ୍ଣ ଅର୍ଡରର ସାମଗ୍ରୀ ମୂଲ୍ୟର {share}% ଦେବେ।"],
  unseen: ["Buyers cannot see your goods", "ख़रीदार आपका सामान नहीं देख सकते", "କ୍ରେତା ଆପଣଙ୍କ ସାମଗ୍ରୀ ଦେଖିପାରୁ ନାହାଁନ୍ତି"], unseenSome: ["Buyers cannot see {n} of your {all} goods", "ख़रीदार आपके {all} में से {n} सामान नहीं देख सकते", "କ୍ରେତା ଆପଣଙ୍କ {all}ଟି ସାମଗ୍ରୀରୁ {n}ଟି ଦେଖିପାରୁ ନାହାଁନ୍ତି"],
  s_plan: ["This marketplace sells plans to its sellers, and you do not have one. Ask the marketplace owner for a plan. Your goods are kept.", "यह मार्केटप्लेस विक्रेताओं को प्लान बेचता है और आपके पास प्लान नहीं है। मालिक से प्लान माँगें। आपका सामान सुरक्षित है।", "ଏହି ମାର୍କେଟପ୍ଲେସ୍ ବିକ୍ରେତାଙ୍କୁ ପ୍ଲାନ୍ ବିକେ ଏବଂ ଆପଣଙ୍କ ପାଖରେ ପ୍ଲାନ୍ ନାହିଁ। ମାଲିକଙ୍କୁ ପ୍ଲାନ୍ ମାଗନ୍ତୁ। ଆପଣଙ୍କ ସାମଗ୍ରୀ ସୁରକ୍ଷିତ ଅଛି।"],
  s_licence: ["Your plan is not active now. Ask the marketplace owner to renew it. Your goods are kept.", "आपका प्लान अभी सक्रिय नहीं है। मालिक से उसे नवीनीकृत करने को कहें। आपका सामान सुरक्षित है।", "ଆପଣଙ୍କ ପ୍ଲାନ୍ ଏବେ ସକ୍ରିୟ ନାହିଁ। ମାଲିକଙ୍କୁ ଏହାକୁ ନବୀକରଣ କରିବାକୁ କୁହନ୍ତୁ। ଆପଣଙ୍କ ସାମଗ୍ରୀ ସୁରକ୍ଷିତ ଅଛି।"],
  s_paused: ["The marketplace owner has paused your selling.", "मार्केटप्लेस के मालिक ने आपकी बिक्री रोकी है।", "ମାର୍କେଟପ୍ଲେସ୍ ମାଲିକ ଆପଣଙ୍କ ବିକ୍ରି ବନ୍ଦ ରଖିଛନ୍ତି।"],
  s_area: ["These goods are outside the places or categories you may sell in. Your rights are listed under your plan.", "यह सामान उन जगहों या श्रेणियों से बाहर है जिनमें आप बेच सकते हैं। आपके अधिकार आपके प्लान में लिखे हैं।", "ଏହି ସାମଗ୍ରୀ ଆପଣ ବିକିପାରୁଥିବା ସ୍ଥାନ କିମ୍ବା ଶ୍ରେଣୀ ବାହାରେ। ଆପଣଙ୍କ ଅଧିକାର ଆପଣଙ୍କ ପ୍ଲାନ୍‌ରେ ଲେଖା ଅଛି।"],
  s_marketplace: ["The whole marketplace is closed to buyers now. Your goods are kept.", "पूरा मार्केटप्लेस अभी ख़रीदारों के लिए बंद है। आपका सामान सुरक्षित है।", "ସମଗ୍ର ମାର୍କେଟପ୍ଲେସ୍ ଏବେ କ୍ରେତାଙ୍କ ପାଇଁ ବନ୍ଦ ଅଛି। ଆପଣଙ୍କ ସାମଗ୍ରୀ ସୁରକ୍ଷିତ ଅଛି।"],
  o_plan: ["Cannot sell: no plan. Offer a plan to open.", "बेच नहीं सकते: प्लान नहीं। खोलने के लिए प्लान की पेशकश करें।", "ବିକିପାରିବେ ନାହିଁ: ପ୍ଲାନ୍ ନାହିଁ। ଖୋଲିବାକୁ ପ୍ଲାନ୍ ପ୍ରସ୍ତାବ ଦିଅନ୍ତୁ।"], o_licence: ["Cannot sell: the plan is not active. Renew it.", "बेच नहीं सकते: प्लान सक्रिय नहीं। नवीनीकृत करें।", "ବିକିପାରିବେ ନାହିଁ: ପ୍ଲାନ୍ ସକ୍ରିୟ ନୁହେଁ। ନବୀକରଣ କରନ୍ତୁ।"],
  o_paused: ["Paused by you", "आपने रोका है", "ଆପଣ ବନ୍ଦ ରଖିଛନ୍ତି"], o_area: ["{n} goods are outside this seller's rights and hidden.", "{n} सामान इस विक्रेता के अधिकारों से बाहर हैं और छिपे हैं।", "{n}ଟି ସାମଗ୍ରୀ ଏହି ବିକ୍ରେତାଙ୍କ ଅଧିକାର ବାହାରେ ଏବଂ ଲୁଚିଛି।"], o_marketplace: ["Your marketplace is closed now, so nobody can sell.", "आपका मार्केटप्लेस अभी बंद है, इसलिए कोई बेच नहीं सकता।", "ଆପଣଙ୍କ ମାର୍କେଟପ୍ଲେସ୍ ଏବେ ବନ୍ଦ, ତେଣୁ କେହି ବିକିପାରିବେ ନାହିଁ।"],
} as const satisfies Record<string, Row>;
export type TermsKey = keyof typeof termsCopy;
export type TermsTranslate = (key: TermsKey, words?: Record<string, string>) => string;
export const translateTerms = (locale: string): TermsTranslate => (key, words = {}) => termsCopy[key][locale === "hi" ? 1 : locale === "or" ? 2 : 0].replace(/\{(\w+)\}/g, (whole: string, k: string) => words[k] ?? whole);

export type Terms = Pick<PlanInput, "name" | "priceMinor" | "currency" | "interval" | "commissionBps"> & { permanent?: boolean; validDays?: number | null };
/** The words every sentence about a plan needs: its name, its price with the period, and the percentage. */
export function termsWords(plan: Terms, locale: Locale): { plan: string; price: string; share: string } {
  return { plan: plan.name, price: planPrice(plan, locale), share: formatNumber((plan.commissionBps ?? 0) / 100, locale) };
}
/** The published goods of a seller by name: three at most, then a number. */
export function goodsOf(rows: readonly ManagedListing[], membershipId: string, locale: Locale): string {
  const say = translateTerms(locale), titles = rows.filter((l) => l.membershipId === membershipId && l.status === "published").map((l) => l.title);
  if (!titles.length) return say("noGoods");
  const list = titles.slice(0, 3).join(", ");
  return say("goods", { list: titles.length > 3 ? say("more", { list, n: formatNumber(titles.length - 3, locale) }) : list });
}
/** Where and what a seller sells today, so that a plan starts with that and not with the whole marketplace. Undefined for a seller without goods. */
export function rightsToday(rows: readonly ManagedListing[], membershipId: string): { territories: Path[]; categories: Path[] } | undefined {
  const own = rows.filter((l) => l.membershipId === membershipId && l.status !== "rejected" && l.status !== "withdrawn");
  const widest = (paths: Path[]) => [...new Map(paths.map((p) => [pathKey(p), p])).values()].filter((p, _, all) => !all.some((q) => q !== p && q.length < p.length && q.every((part, i) => part === p[i])));
  return own.length ? { territories: widest(own.map((l) => l.territory)), categories: widest(own.map((l) => l.category)) } : undefined;
}
/** What the first form shows: the seller's own rights today, otherwise what the marketplace holds. */
export function startingRights(rows: readonly ManagedListing[], membershipId: string, market: readonly Right[]): { territories: Path[]; categories: Path[]; exclusive: false } {
  const own = rightsToday(rows, membershipId) ?? splitRights(market);
  return { territories: own?.territories ?? [], categories: own?.categories ?? [], exclusive: false };
}
/** One line for the owner about a seller without a running plan. */
export function ownerLine(p: Participant, locale: Locale): string | undefined {
  const say = translateTerms(locale);
  return p.why ? say(`o_${p.why}`, { n: formatNumber(p.unseen ?? 0, locale) }) : p.earlier ? say("stays") : undefined;
}
