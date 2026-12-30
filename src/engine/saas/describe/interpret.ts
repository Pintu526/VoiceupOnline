// Reads a business description in English, Hindi or Odia and proposes settings for the form. These are fixed rules, not AI:
// the same words always give the same proposal, nothing leaves the device, and every proposal says which words it came from.
// It only ever proposes allowlisted values; the person still checks the form and presses the button.
import type { Category } from "../client.ts";
import { anyTrade } from "../blueprints.ts";
import { countries, parseMoney, pathKey } from "../model.ts";

export interface Found<T> { value: T; because: string }
export type NeedState = "ready" | "external" | "missing";
export const questionKeys = ["industry", "offering", "area", "income"] as const;
export type QuestionKey = typeof questionKeys[number];
export interface PriceFact { minor: number; currency: string; interval: "month" | "year" }
export interface Proposal {
  source: "rules" | "assistant";
  blueprint?: Found<string>;
  /** Other industries that fit nearly as well, best first. */
  alternatives: string[];
  name?: Found<string>;
  offers: Found<"product" | "service">[];
  categories: Found<string>[];
  /** What is offered in the owner's own words, for a trade that has no ready categories. */
  own: Found<string>[];
  places: Found<string>[];
  commissionBps?: Found<number>;
  price?: Found<PriceFact>;
  trialDays?: Found<number>;
  needs: Found<NeedKey>[];
  /** Things the description says it does not want. */
  unwanted: Found<NeedKey>[];
  questions: QuestionKey[];
}
export interface Place { id: string; names: readonly string[] }
export interface DescribeContext { blueprints: readonly { blueprint: string; industry: string; categories: readonly Category[] }[]; places: readonly Place[] }
export const descriptionLimit = 2000;

/** What people ask for, and whether this Engine has it. "external" needs an account with another company; "missing" does not exist yet. */
export const needs = {
  booking: ["ready", "booking|bookings|appointment|appointments|time slot|calendar|schedule|बुकिंग|समय तय|अपॉइंटमेंट|ବୁକିଂ"],
  delivery: ["ready", "delivery|deliver|delivers|shipping|ship|courier|डिलीवरी|पहुँचा|ଡେଲିଭରି|ପହଞ୍ଚା"],
  quotations: ["ready", "quotation|quotations|quote|quotes|bids|bidding|tender|rfq|कोटेशन|बोली|କୋଟେସନ|ଦରପତ୍ର"],
  coupons: ["ready", "coupon|coupons|discount code|promo code|कूपन|छूट|କୁପନ|ରିହାତି"],
  reviews: ["ready", "review|reviews|rating|ratings|समीक्षा|रेटिंग|ସମୀକ୍ଷା|ରେଟିଂ"],
  returns: ["ready", "return|returns|refund|refunds|वापसी|रिफ़ंड|रिफंड|ଫେରସ୍ତ"],
  messages: ["ready", "chat|messaging|message|messages|संदेश|चैट|ବାର୍ତ୍ତା|ଚାଟ୍"],
  invoices: ["ready", "invoice|invoices|gst bill|gst|tax invoice|बिल|चालान|इनवॉइस|ବିଲ୍|ଇନଭଏସ"],
  sellerPlans: ["ready", "seller plan|seller plans|seller subscription|seller subscriptions|charge sellers|विक्रेता प्लान|ବିକ୍ରେତା ପ୍ଲାନ"],
  onlinePayment: ["external", "online payment|online payments|payment gateway|upi|card payment|card payments|razorpay|stripe|ऑनलाइन भुगतान|यूपीआई|ଅନଲାଇନ୍ ପେମେଣ୍ଟ|ୟୁପିଆଇ"],
  whatsapp: ["external", "whatsapp|sms|text message|text messages|व्हाट्सएप|एसएमएस|ହ୍ୱାଟସଆପ|ଏସଏମଏସ"],
  identityChecks: ["external", "kyc|background check|background checks|police verification|aadhaar verification|केवाईसी|पुलिस सत्यापन|କେୱାଇସି"],
  ownDomain: ["external", "own domain|custom domain|own website address|अपना डोमेन|ନିଜ ଡୋମେନ"],
  tracking: ["missing", "live tracking|track delivery|track the delivery|gps|लाइव ट्रैकिंग|ଲାଇଭ ଟ୍ରାକିଂ"],
  video: ["missing", "video call|video calls|video class|video classes|live class|live classes|वीडियो कॉल|लाइव क्लास|ଭିଡିଓ କଲ|ଲାଇଭ କ୍ଲାସ"],
  mobileApp: ["missing", "android app|iphone app|ios app|play store|app store|एंड्रॉइड ऐप|ଆଣ୍ଡ୍ରଏଡ ଆପ"]
} as const satisfies Record<string, readonly [NeedState, string]>;
export type NeedKey = keyof typeof needs;
export const needKeys = Object.keys(needs) as NeedKey[];

const industryWords: Record<string, string> = {
  "home-decor": "home decor|decor|furniture|sofa|sofas|curtain|curtains|lamp|lamps|interior|interiors|handicraft|handicrafts|furnishing|carpenter|carpenters|फ़र्नीचर|फर्नीचर|सजावट|पर्दे|हस्तशिल्प|ଆସବାବ|ସାଜସଜ୍ଜା|ହସ୍ତଶିଳ୍ପ",
  "natural-products": "panchagavya|ghee|cow|cows|gaushala|gau|cow dung|vermicompost|havan|organic|natural products|पंचगव्य|घी|गाय|गौशाला|गोबर|हवन|जैविक|ପଞ୍ଚଗବ୍ୟ|ଘିଅ|ଗାଈ|ଗୋଶାଳା|ହବନ|ଜୈବିକ",
  teachtoday: "tuition|tutor|tutors|teacher|teachers|teaching|coaching|student|students|school|classes|lessons|cbse|icse|ट्यूशन|शिक्षक|पढ़ाई|छात्र|कोचिंग|ଟ୍ୟୁସନ|ଶିକ୍ଷକ|ପାଠପଢ଼ା|ଛାତ୍ର",
  panditonline: "pandit|pandits|puja|pujas|pooja|priest|priests|wedding ceremony|temple|astrology|पंडित|पूजा|संस्कार|पुजारी|ପଣ୍ଡିତ|ପୂଜା|ପୂଜକ|ସଂସ୍କାର",
  "nursing-hub": "nurse|nurses|nursing|elderly care|caregiver|caregivers|patient|patients|home care|physiotherapy|नर्स|नर्सिंग|मरीज़|बुज़ुर्ग|देखभाल|ନର୍ସ|ରୋଗୀ|ବୟସ୍କ",
  "catering-hub": "catering|caterer|caterers|food|cook|cooks|chef|chefs|banquet|tiffin|sweets|event|events|कैटरिंग|खाना|रसोइया|मिठाई|दावत|କ୍ୟାଟରିଂ|ଖାଦ୍ୟ|ରୋଷେଇ|ମିଠା|ଭୋଜି"
};
const general = new Set<string>(Object.values(anyTrade));
const offeringWords = {
  product: "sell|sells|selling|product|products|goods|shop|shops|store|stores|makers|बेच|उत्पाद|सामान|दुकान|ବିକ୍ରି|ଉତ୍ପାଦ|ସାମଗ୍ରୀ|ଦୋକାନ",
  service: "service|services|hire|book|repair|repairs|fitting|fitters|installation|consultation|visits|grooming|catering|cleaning|plumber|electrician|carpenter|painter|mechanic|driver|cleaner|cook|gardener|tailor|beautician|photographer|musician|lawyer|therapist|सेवा|मरम्मत|ସେବା|ମରାମତି"
} as const;

type Word = { text: string; from: number; to: number };
const indicDigits: Record<string, number> = { "०": 0x0966, "୦": 0x0b66 };
/** Same length as the input, so positions still point at the person's own words. */
function normal(text: string): string {
  return [...text].map((c) => { const p = c.codePointAt(0)!; for (const zero of Object.values(indicDigits)) if (p >= zero && p < zero + 10) return String(p - zero); const low = c.toLowerCase(); return low.length === c.length ? low : c; }).join("");
}
const wordsOf = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
const latin = (s: string) => /^[a-z0-9]+$/.test(s);
/** Latin words must match whole, singular or plural; Hindi and Odia words may carry an ending. */
const same = (word: string, term: string) => word === term || (latin(term) ? word === `${term}s` || (term.length > 3 && word === `${term}es`) : word.startsWith(term) && word.length <= term.length + 5);
const before = new Set(["no", "without", "not", "never", "dont", "बिना", "ବିନା"]), after = new Set(["नहीं", "ନାହିଁ", "ନୁହେଁ"]), breaks = /[.!?;,\n।]|\bbut\b/;

interface Hit { because: string; negative: boolean; from: number; to: number }
function finder(original: string) {
  const text = normal(original), list = wordsOf(text);
  const cut = (a: number, b: number) => breaks.test(text.slice(a, b));
  return {
    text,
    find(terms: string): Hit[] {
      const hits: Hit[] = [];
      for (const term of terms.split("|")) {
        const parts = wordsOf(normal(term)).map((w) => w.text);
        for (let i = 0; i + parts.length <= list.length; i += 1) if (parts.every((p, n) => same(list[i + n].text, p))) {
          const from = list[i].from, end = i + parts.length - 1, to = list[end].to;
          const said = list.slice(Math.max(0, i - 3), i).some((w) => (before.has(w.text) || (w.text === "don" && text[w.to] === "'") || (w.text === "don" && text[w.to] === "’")) && !cut(w.to, from));
          const denied = list.slice(end + 1, end + 4).some((w) => after.has(w.text) && !cut(to, w.from));
          hits.push({ because: original.slice(from, to), negative: said || denied, from, to });
        }
      }
      return hits.sort((a, b) => a.from - b.from);
    }
  };
}

const quoted = /["“«]([^"”»\n]{2,60})["”»]/u;
const called = /(?:\b(?:called|named|name is|name it)|(?<![\p{L}\p{M}])नाम(?: है)?|(?<![\p{L}\p{M}])ନାମ)[\s:]+([^.,;!?।\n]{2,60})/iu;
const stop = /\s(?:for|in|where|that|which|with|to|and it|selling|है|होगा|ହେବ)\s.*$|\s(?:है|होगा|ହେବ)$/iu;
function nameIn(original: string): Found<string> | undefined {
  const q = quoted.exec(original), c = called.exec(original);
  const starts = /^\s*(\p{Lu}[^.,;!?।\n]{1,40}?)(?:\s+is\s+(?:a|an|the|our|my)|\s+(?:sells|rents|offers|connects|helps|lets|brings)|:)\s/u.exec(original);
  const value = (q?.[1] ?? c?.[1] ?? (starts && !/^(?:this|that|it|there|here|my|our|the|we|i|a|an|who|he|she)\b/i.test(starts[1]) ? starts[1] : undefined))?.replace(stop, "").trim();
  return value && value.length >= 2 ? { value, because: value } : undefined;
}

function commissionIn(original: string, text: string): Found<number> | undefined {
  const word = "(?:commission|cut|कमीशन|କମିସନ|କମିଶନ)", number = "(?<![\\d.+−-])(?<!\\d,)(\\d{1,3}(?:\\.\\d{1,2})?)\\s*(?:%|percent|per cent|प्रतिशत|ପ୍ରତିଶତ)";
  const m = new RegExp(`${number}[^.!?।%\\n\\d]{0,30}?${word}|${word}[^.!?।\\n\\d]{0,30}?${number}`, "u").exec(text);
  const value = Number(m?.[1] ?? m?.[2]);
  return m && value <= 100 ? { value: Math.round(value * 100), because: original.slice(m.index, m.index + m[0].length) } : undefined;
}
const money: Record<string, string> = { "₹": "INR", rs: "INR", "rs.": "INR", inr: "INR", rupees: "INR", rupee: "INR", "रुपये": "INR", "रुपए": "INR", "ଟଙ୍କା": "INR", usd: "USD", dollars: "USD", "€": "EUR", eur: "EUR", euros: "EUR", "£": "GBP", gbp: "GBP" };
function priceIn(original: string, text: string): Found<PriceFact> | undefined {
  const signs = "₹|rs\\.?|inr|usd|€|eur|£|gbp", words = "rupees?|रुपये|रुपए|ଟଙ୍କା|dollars|euros";
  const m = new RegExp(`(?:(${signs})\\s*(\\d[\\d,]*(?:\\.\\d+)?)|(?<![\\d.,])(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${words}))\\s*(?:/|per|a|every|each|प्रति|हर|ପ୍ରତି)\\s*(month|year|महीने|महीना|माह|साल|वर्ष|ମାସ|ବର୍ଷ)`, "u").exec(text);
  if (!m) return;
  const currency = money[m[1] ?? m[4]], minor = currency && parseMoney(m[2] ?? m[3], currency);
  return currency && minor !== undefined ? { value: { minor: minor as number, currency, interval: /^(?:year|साल|वर्ष|ବର୍ଷ)/u.test(m[5]) ? "year" : "month" }, because: original.slice(m.index, m.index + m[0].length) } : undefined;
}
function trialIn(original: string, text: string): Found<number> | undefined {
  const m = /(?<![\d.+−-])(?<!\d,)(\d{1,3})[\s-]*(?:days?|दिन|ଦିନ)[\s-]*(?:free|trial|मुफ़्त|मुफ्त|फ्री|ମାଗଣା)/u.exec(text);
  return m && Number(m[1]) <= 365 ? { value: Number(m[1]), because: original.slice(m.index, m.index + m[0].length) } : undefined;
}

/** "a marketplace for sarees, shawls and stoles from weavers in Odisha": the list between "for" and where or from whom. */
const listStart = /\b(?:marketplace|market|shop|store|platform|website|app|place)(?:\s+(?:called|named)\s+\S+(?:\s\S+)?)?\s+(?:for|of|that sells?|(?:to|for) (?:buy|sell|rent|hire|book|find)(?:ing)?|to rent|for renting|for hiring|selling|where [^.,;\n]{0,40}? (?:buy|sell|book|find|hire))\s+|\bconnects?\s+[^.,;\n]{0,40}?\s?with\s+|\b(?:we sell|i sell|sells?|selling|rents out|we offer|offers?|offering|buy and sell)\s+/iu, listEnd = /\s(?:from|in|by|at|with|made|across|to|where|near|around|for|through|directly|online)\s|[.;!?\n।]/iu;
const localList = /^(?:.*?[।.\n])?\s*(?:[^,।.\n]{0,40}?(?:में|ରେ|से|ରୁ)\s+)?([^।.\n]+?)\s*(?:का|के|की|के लिए|ର|ପାଇଁ|ପାଇଁ ଏକ)\s+(?:एक\s+|ଏକ\s+)?(?:मार्केटप्लेस|बाज़ार|बाजार|दुकान|ମାର୍କେଟପ୍ଲେସ|ବଜାର|ଦୋକାନ)/u;
const plainServices = /^([^.,;!?।\n]{3,80}?)\s+(?:services?|works?)(?:\s|$)/iu;
const small = /^(?:and|or|the|a|an|all kinds of|all|other|more|etc|और|या|ଓ|ଏବଂ|କିମ୍ବା)\s+/iu;
export function listIn(original: string): Found<string>[] {
  const m = listStart.exec(original), rest = m ? original.slice(m.index + m[0].length) : undefined, cut = rest && listEnd.exec(rest), said = rest !== undefined ? rest.slice(0, cut ? cut.index : 200) : localList.exec(original)?.[1] ?? plainServices.exec(original)?.[1]; if (!said) return [];
  const out: Found<string>[] = []; for (const part of said.split(/\s*[,&/]\s*|\s+(?:and|as well as|plus|और|तथा|व|ଓ|ଏବଂ)\s+/iu)) { const because = part.trim(); let x = because; while (small.test(x)) x = x.replace(small, ""); x = x.trim(); if (x.length < 2 || x.length > 40 || x.split(/\s+/).length > 5 || out.some((y) => y.value.toLowerCase() === x.toLowerCase())) continue; out.push({ value: x.charAt(0).toUpperCase() + x.slice(1), because }); if (out.length === 12) break; }
  return out;
}

const countryPlaces: Place[] = countries.map((id) => ({ id, names: ["en", "hi", "or"].flatMap((l) => { try { return [new Intl.DisplayNames([l], { type: "region" }).of(id.toUpperCase()) ?? ""]; } catch { return []; } }).filter((n) => n.length > 3) }));

export function interpretBusiness(description: string, context: DescribeContext): Proposal {
  const original = description.slice(0, descriptionLimit).normalize("NFC"), look = finder(original);
  const wanted = (terms: string) => look.find(terms).filter((h) => !h.negative);
  const scores = context.blueprints.map((b) => {
    const categories = b.categories.flatMap((c) => { const hit = wanted(Object.values(c.labels).join("|"))[0]; return hit ? [{ value: pathKey(c.path), because: hit.because }] : []; });
    const own = wanted([industryWords[b.blueprint] ?? "", b.industry].filter(Boolean).join("|"));
    return { b, categories, words: [...own.map((h) => h.because), ...categories.map((c) => c.because)], because: own[0]?.because ?? categories[0]?.because, score: new Set(own.map((h) => h.because.toLowerCase())).size * 2 + categories.length };
  }).filter((s) => s.score > 0).sort((x, y) => y.score - x.score);
  const found = scores.filter((s) => !general.has(s.b.blueprint)), [best, next] = found, listed = listIn(original);
  // An industry is not taken for one thing out of a list: "clay lamps, brass bowls, baskets and wall art" is not home decor because of the lamps.
  const inList = listed.map((x) => x.because.toLowerCase()), only = best && listed.length > 1 && best.words.every((w) => inList.some((x) => x.includes(w.toLowerCase()))) && inList.filter((x) => best.words.some((w) => x.includes(w.toLowerCase()))).length * 2 < listed.length;
  const clear = best && !only && best.score > (next?.score ?? 0);
  const offers = (["product", "service"] as const).flatMap((value) => { const hit = wanted(offeringWords[value]).find((h) => !/^books$/i.test(h.because)); // Books are goods; to book is a service.
    return hit ? [{ value, because: hit.because }] : []; });
  const placed = (places: readonly Place[]) => places.flatMap((p) => { const hit = wanted(p.names.join("|"))[0]; return hit ? [{ value: p.id, because: hit.because }] : []; });
  const local = placed(context.places), places = local.length ? local : placed(countryPlaces);
  const asked = needKeys.map((value) => ({ value, hits: look.find(needs[value][1]) })).filter((n) => n.hits.length);
  const commissionBps = commissionIn(original, look.text), price = priceIn(original, look.text), trialDays = trialIn(original, look.text), name = nameIn(original);
  // No industry of its own: the general one that fits what is offered, with the owner's own words as categories.
  const own = clear || best && !only ? [] : listed, asService = wanted(offeringWords.service).filter((h) => !/^books$/i.test(h.because)).map((h) => h.because.toLowerCase()), served = own.filter((x) => asService.some((w) => x.because.toLowerCase().includes(w))).length;
  // Dog food, toys, grooming and vet visits: some of the list are things and some are services.
  const kind = offers.length === 2 || served > 0 && served < own.length ? anyTrade.both : offers[0]?.value === "service" ? anyTrade.service : anyTrade.product, open = own.length > 0 && context.blueprints.some((b) => b.blueprint === kind) ? kind : undefined;
  return {
    source: "rules",
    ...(clear ? { blueprint: { value: best.b.blueprint, because: best.because! } } : open ? { blueprint: { value: open, because: own.map((x) => x.because).join(", ") } } : {}), own: open ? own : [],
    alternatives: found.slice(clear ? 1 : 0, 4).map((s) => s.b.blueprint),
    ...(name ? { name } : {}), offers, categories: clear ? best.categories : [], places,
    ...(commissionBps ? { commissionBps } : {}), ...(price ? { price } : {}), ...(trialDays ? { trialDays } : {}),
    needs: asked.filter((n) => n.hits.some((h) => !h.negative)).map((n) => ({ value: n.value, because: n.hits.find((h) => !h.negative)!.because })),
    unwanted: asked.filter((n) => n.hits.every((h) => h.negative)).map((n) => ({ value: n.value, because: n.hits[0].because })),
    questions: questionKeys.filter((q) => q === "industry" ? !clear && !open : q === "offering" ? !offers.length && !open : q === "area" ? !places.length : !commissionBps && !price)
  };
}

export interface ProposalChange { field: string; before: string | null; after: string | null }
/** What would change between two proposals or two versions of one, field by field. */
export function compareProposals(before: Proposal, after: Proposal): ProposalChange[] {
  const flat = (p: Proposal): Record<string, string> => Object.fromEntries(Object.entries(p).flatMap(([k, v]): [string, string][] => {
    if (k === "source" || k === "alternatives" || k === "questions") return [];
    if (Array.isArray(v)) return (v as Found<string>[]).map((x) => [`${k}.${x.value}`, x.value]);
    return [[k, JSON.stringify((v as Found<unknown>).value)]];
  }));
  const a = flat(before), b = flat(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((field) => ({ field, before: a[field] ?? null, after: b[field] ?? null }));
}
