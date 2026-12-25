// Text of the "describe your business" helper: English, Hindi, Odia.
import type { Locale } from "../../ui/copy.ts";
import type { NeedKey, NeedState, QuestionKey } from "./interpret.ts";

const copy = {
  title: ["Describe your business", "अपने कारोबार के बारे में लिखें", "ଆପଣଙ୍କ ବ୍ୟବସାୟ ବିଷୟରେ ଲେଖନ୍ତୁ"],
  help: ["Write what you want in your own words, in English, Hindi or Odia. You can change everything afterwards.", "अपने शब्दों में लिखें कि आपको क्या चाहिए, अंग्रेज़ी, हिंदी या ओड़िया में। बाद में सब बदल सकते हैं।", "ଆପଣ କଣ ଚାହାଁନ୍ତି ନିଜ ଭାଷାରେ ଲେଖନ୍ତୁ, ଇଂରାଜୀ, ହିନ୍ଦୀ କିମ୍ବା ଓଡ଼ିଆରେ। ପରେ ସବୁ ବଦଳାଇ ପାରିବେ।"],
  example: ["A marketplace called Utkal Decor for furniture and curtains in Odisha, with fitting services. 5% commission, ₹999 a month, 14 days free.", "ओडिशा में फ़र्नीचर और पर्दे का मार्केटप्लेस, फिटिंग सेवा के साथ। 5% कमीशन, ₹999 हर महीने, 14 दिन मुफ़्त।", "ଓଡ଼ିଶାରେ ଆସବାବପତ୍ର ଓ ପରଦାର ମାର୍କେଟପ୍ଲେସ୍, ଫିଟିଂ ସେବା ସହ। 5% କମିସନ, ₹999 ପ୍ରତି ମାସ, 14 ଦିନ ମାଗଣା।"],
  fill: ["Fill in the form", "फ़ॉर्म भरें", "ଫର୍ମ ଭରନ୍ତୁ"],
  rules: ["Fixed rules on this device read your words. This is not AI and nothing was sent anywhere.", "आपके शब्द इसी डिवाइस पर तय नियमों से पढ़े गए। यह AI नहीं है और कुछ भी कहीं नहीं भेजा गया।", "ଏହି ଡିଭାଇସରେ ନିର୍ଦ୍ଧାରିତ ନିୟମ ଆପଣଙ୍କ ଶବ୍ଦ ପଢ଼ିଲା। ଏହା AI ନୁହେଁ ଏବଂ କିଛି କେଉଁଠାକୁ ପଠାଯାଇ ନାହିଁ।"],
  understood: ["What was understood", "क्या समझा गया", "କଣ ବୁଝାଗଲା"],
  nothing: ["Nothing could be read from this. Name what is sold or done, and where.", "इससे कुछ समझ नहीं आया। लिखें कि क्या बिकता है या क्या सेवा है, और कहाँ।", "ଏଥିରୁ କିଛି ବୁଝି ହେଲା ନାହିଁ। କଣ ବିକ୍ରି ହୁଏ ବା କି ସେବା, ଏବଂ କେଉଁଠି ଲେଖନ୍ତୁ।"],
  industry: ["Industry", "उद्योग", "ଶିଳ୍ପ"], name: ["Name", "नाम", "ନାମ"], area: ["Area", "क्षेत्र", "ଅଞ୍ଚଳ"], categories: ["Categories", "श्रेणियाँ", "ବର୍ଗ"],
  offers: ["Offers", "क्या मिलेगा", "କଣ ମିଳିବ"], product: ["Products", "उत्पाद", "ଉତ୍ପାଦ"], service: ["Services", "सेवाएँ", "ସେବା"],
  commission: ["Commission", "कमीशन", "କମିସନ"], price: ["Price", "कीमत", "ମୂଲ୍ୟ"], month: ["a month", "प्रति महीना", "ପ୍ରତି ମାସ"], year: ["a year", "प्रति वर्ष", "ପ୍ରତି ବର୍ଷ"], trial: ["Free days", "मुफ़्त दिन", "ମାଗଣା ଦିନ"],
  from: ["from “{words}”", "“{words}” से", "“{words}” ରୁ"],
  planLater: ["The commission, price and free days will be waiting in your first plan.", "कमीशन, कीमत और मुफ़्त दिन आपके पहले प्लान में भरे मिलेंगे।", "କମିସନ, ମୂଲ୍ୟ ଓ ମାଗଣା ଦିନ ଆପଣଙ୍କ ପ୍ରଥମ ପ୍ଲାନରେ ଭରା ଥିବ।"],
  alternatives: ["It could also be", "यह भी हो सकता है", "ଏହା ମଧ୍ୟ ହୋଇପାରେ"],
  asked: ["What you asked for", "आपने क्या माँगा", "ଆପଣ କଣ ମାଗିଲେ"], unwanted: ["You do not want", "आपको नहीं चाहिए", "ଆପଣ ଚାହାଁନ୍ତି ନାହିଁ"],
  ready: ["Included", "शामिल है", "ଅନ୍ତର୍ଭୁକ୍ତ"], external: ["Needs an account with another company", "दूसरी कंपनी में खाता चाहिए", "ଅନ୍ୟ କମ୍ପାନୀରେ ଖାତା ଦରକାର"], missing: ["Not available yet", "अभी उपलब्ध नहीं", "ଏପର୍ଯ୍ୟନ୍ତ ଉପଲବ୍ଧ ନୁହେଁ"],
  questions: ["Still to decide", "अभी तय करना है", "ଏବେ ସ୍ଥିର କରିବାକୁ ବାକି"],
  qIndustry: ["Which industry is it?", "यह कौन-सा उद्योग है?", "ଏହା କେଉଁ ଶିଳ୍ପ?"], qOffering: ["Products, services or both?", "उत्पाद, सेवाएँ या दोनों?", "ଉତ୍ପାଦ, ସେବା ନା ଦୁଇଟି?"], qArea: ["Where will it run?", "यह कहाँ चलेगा?", "ଏହା କେଉଁଠି ଚାଲିବ?"], qIncome: ["How will you earn: a commission, a monthly price or both?", "कमाई कैसे होगी: कमीशन, मासिक कीमत या दोनों?", "ଆୟ କିପରି ହେବ: କମିସନ, ମାସିକ ମୂଲ୍ୟ ନା ଦୁଇଟି?"],
  booking: ["Booking a time", "समय की बुकिंग", "ସମୟ ବୁକିଂ"], delivery: ["Delivery", "डिलीवरी", "ଡେଲିଭରି"], quotations: ["Quotations", "कोटेशन", "କୋଟେସନ"], coupons: ["Coupons", "कूपन", "କୁପନ"], reviews: ["Reviews", "समीक्षाएँ", "ସମୀକ୍ଷା"], returns: ["Returns", "वापसी", "ଫେରସ୍ତ"], messages: ["Messages", "संदेश", "ବାର୍ତ୍ତା"], invoices: ["Invoices", "इनवॉइस", "ଇନଭଏସ"], sellerPlans: ["Plans for sellers", "विक्रेताओं के प्लान", "ବିକ୍ରେତାଙ୍କ ପ୍ଲାନ"],
  onlinePayment: ["Payment online", "ऑनलाइन भुगतान", "ଅନଲାଇନ୍ ପେମେଣ୍ଟ"], whatsapp: ["WhatsApp and SMS", "WhatsApp और SMS", "WhatsApp ଓ SMS"], identityChecks: ["Identity checks", "पहचान की जाँच", "ପରିଚୟ ଯାଞ୍ଚ"], ownDomain: ["Your own web address", "अपना वेब पता", "ନିଜ ୱେବ୍ ଠିକଣା"], tracking: ["Live tracking", "लाइव ट्रैकिंग", "ଲାଇଭ୍ ଟ୍ରାକିଂ"], video: ["Video calls", "वीडियो कॉल", "ଭିଡିଓ କଲ୍"], mobileApp: ["App store app", "ऐप स्टोर का ऐप", "ଆପ୍ ଷ୍ଟୋର୍ ଆପ୍"]
} as const satisfies Record<string, readonly [string, string, string]> & Record<NeedKey | NeedState, readonly [string, string, string]>;
export type DescribeKey = keyof typeof copy;
export const describeCopy: Readonly<Record<DescribeKey, readonly [string, string, string]>> = copy;
export const questionText: Record<QuestionKey, DescribeKey> = { industry: "qIndustry", offering: "qOffering", area: "qArea", income: "qIncome" };
export const translateDescribe = (locale: Locale) => (key: DescribeKey, words: Record<string, string> = {}) => copy[key][{ en: 0, hi: 1, or: 2 }[locale]].replace(/\{(\w+)\}/g, (_, k: string) => words[k] ?? "");
