import { hasOwn } from "../validation.ts";
import type { Language } from "../../i18n/provider";

export type Locale = Language;
export const localeOptions: readonly [Locale, string][] = [["en", "English"], ["hi", "हिन्दी"], ["or", "ଓଡ଼ିଆ"]];

const labels = {
  overview: ["Introduction", "परिचय", "ପରିଚୟ"],
  teamPreview: ["Team directory", "टीम निर्देशिका", "ଦଳ ତାଲିକା"],
  ownerHeadline: ["Your application", "आपका ऐप", "ଆପଣଙ୍କ ଆପ୍"],
  ownerHelp: ["Explore this customer preview.", "ग्राहक पूर्वावलोकन देखें।", "ଗ୍ରାହକ ପୂର୍ବଦର୍ଶନ ଦେଖନ୍ତୁ।"],
  offerings: ["Services", "सेवाएँ", "ସେବା"],
  browseOfferings: ["Explore offerings", "उत्पाद और सेवाएँ देखें", "ଉତ୍ପାଦ ଓ ସେବା ଦେଖନ୍ତୁ"],
  servicePreview: ["Service catalogue", "सेवा सूची", "ସେବା ତାଲିକା"],
  hybridPreview: ["Products and services", "उत्पाद और सेवाएँ", "ଉତ୍ପାଦ ଓ ସେବା"],
  studio: ["Application studio", "ऐप्लिकेशन स्टूडियो", "ଆପ୍ଲିକେସନ୍ ଷ୍ଟୁଡିଓ"],
  studioHelp: ["Preview layouts and component settings before publishing.", "प्रकाशन से पहले लेआउट और घटक सेटिंग्स देखें।", "ପ୍ରକାଶନ ପୂର୍ବରୁ ଲେଆଉଟ ଓ କମ୍ପୋନେଣ୍ଟ ସେଟିଂ ଦେଖନ୍ତୁ।"],
  workspace: ["Workspace", "कार्यक्षेत्र", "କାର୍ଯ୍ୟକ୍ଷେତ୍ର"],
  applications: ["Applications", "ऐप्लिकेशन", "ଆପ୍ଲିକେସନ୍"],
  components: ["Components", "घटक", "କମ୍ପୋନେଣ୍ଟ"],
  canvas: ["Canvas", "कैनवस", "କାନଭାସ୍"],
  inspector: ["Inspector", "सेटिंग्स", "ସେଟିଂ"],
  skip: ["Skip to preview", "पूर्वावलोकन पर जाएँ", "ପୂର୍ବଦର୍ଶନକୁ ଯାଆନ୍ତୁ"],
  close: ["Close", "बंद करें", "ବନ୍ଦ କରନ୍ତୁ"],
  menu: ["Open workspace menu", "कार्यक्षेत्र मेनू खोलें", "କାର୍ଯ୍ୟକ୍ଷେତ୍ର ମେନୁ ଖୋଲନ୍ତୁ"],
  theme: ["Appearance", "रूप", "ଦୃଶ୍ୟରୂପ"],
  light: ["Light", "हल्का", "ହାଲୁକା"],
  dark: ["Dark", "गहरा", "ଗାଢ଼"],
  system: ["System", "सिस्टम", "ସିଷ୍ଟମ୍"],
  language: ["Language", "भाषा", "ଭାଷା"],
  commands: ["Commands", "कमांड", "ନିର୍ଦ୍ଦେଶ"],
  search: ["Search commands", "कमांड खोजें", "ନିର୍ଦ୍ଦେଶ ଖୋଜନ୍ତୁ"],
  noCommands: ["No matching commands.", "कोई कमांड नहीं मिला।", "ମେଳ ଖାଉଥିବା ନିର୍ଦ୍ଦେଶ ନାହିଁ।"],
  viewport: ["Preview size", "पूर्वावलोकन आकार", "ପୂର୍ବଦର୍ଶନ ଆକାର"],
  desktop: ["Desktop", "डेस्कटॉप", "ଡେସ୍କଟପ୍"],
  tablet: ["Tablet", "टैबलेट", "ଟାବଲେଟ୍"],
  mobile: ["Mobile", "मोबाइल", "ମୋବାଇଲ୍"],
  preview: ["Preview", "पूर्वावलोकन", "ପୂର୍ବଦର୍ଶନ"],
  store: ["Product catalogue", "उत्पाद सूची", "ଉତ୍ପାଦ ତାଲିକା"],
  school: ["Tutoring directory", "शिक्षक निर्देशिका", "ଶିକ୍ଷକ ତାଲିକା"],
  collection: ["Collection", "संग्रह", "ସଂଗ୍ରହ"],
  lessons: ["Lessons", "पाठ", "ପାଠ"],
  about: ["About", "परिचय", "ପରିଚୟ"],
  goudTitle: ["Small rituals, thoughtfully made.", "दैनिक परंपराओं के लिए सहेजकर बनाए उत्पाद।", "ଦୈନନ୍ଦିନ ପରମ୍ପରା ପାଇଁ ଯତ୍ନରେ ତିଆରି।"],
  goudHelp: ["Explore a sample collection for everyday rituals.", "रोज़मर्रा की परंपराओं के लिए नमूना संग्रह देखें।", "ଦୈନନ୍ଦିନ ପରମ୍ପରା ପାଇଁ ନମୁନା ସଂଗ୍ରହ ଦେଖନ୍ତୁ।"],
  topicTitle: ["Make time for learning.", "सीखने के लिए समय निकालें।", "ଶିକ୍ଷା ପାଇଁ ସମୟ ବାହାର କରନ୍ତୁ।"],
  topicHelp: ["Find a lesson by subject and learning goal.", "विषय और सीखने के लक्ष्य के अनुसार पाठ खोजें।", "ବିଷୟ ଓ ଶିକ୍ଷା ଲକ୍ଷ୍ୟ ଅନୁଯାୟୀ ପାଠ ଖୋଜନ୍ତୁ।"],
  browseProducts: ["Browse collection", "संग्रह देखें", "ସଂଗ୍ରହ ଦେଖନ୍ତୁ"],
  browseLessons: ["Browse lessons", "पाठ देखें", "ପାଠ ଦେଖନ୍ତୁ"],
  featured: ["Featured collection", "चुनिंदा संग्रह", "ବାଛିଥିବା ସଂଗ୍ରହ"],
  availableLessons: ["Sample lessons", "नमूना पाठ", "ନମୁନା ପାଠ"],
  incense: ["Herbal incense", "हर्बल धूप", "ଔଷଧୀୟ ଧୂପ"],
  lamp: ["Handmade lamp", "हाथ से बना दीपक", "ହାତ ତିଆରି ଦୀପ"],
  algebra: ["Algebra fundamentals", "बीजगणित की बुनियाद", "ବୀଜଗଣିତର ମୂଳଦୁଆ"],
  reading: ["Reading practice", "पढ़ने का अभ्यास", "ପଢ଼ିବା ଅଭ୍ୟାସ"],
  minutes: ["min", "मिनट", "ମିନିଟ୍"],
  catalogComponent: ["Catalogue", "सूची", "ତାଲିକା"],
  columns: ["Columns", "कॉलम", "ସ୍ତମ୍ଭ"],
  sampleTitles: ["Sample titles", "नमूना शीर्षक", "ନମୁନା ଶୀର୍ଷକ"],
  offerId: ["Offer ID", "ऑफ़र आईडी", "ଅଫର୍ ଆଇଡି"],
  booking: ["Booking action", "बुकिंग कार्रवाई", "ବୁକିଂ କାର୍ଯ୍ୟ"],
  request: ["Request a lesson", "पाठ का अनुरोध करें", "ପାଠ ପାଇଁ ଅନୁରୋଧ କରନ୍ତୁ"],
  blocked: ["Booking is disabled in this preview.", "इस पूर्वावलोकन में बुकिंग बंद है।", "ଏହି ପୂର୍ବଦର୍ଶନରେ ବୁକିଂ ବନ୍ଦ ଅଛି।"],
  sample: ["Sample data", "नमूना डेटा", "ନମୁନା ତଥ୍ୟ"],
  noSelection: ["Select a component to see its properties.", "घटक की सेटिंग्स देखने के लिए उसे चुनें।", "କମ୍ପୋନେଣ୍ଟ ସେଟିଂ ଦେଖିବା ପାଇଁ ଏହାକୁ ବାଛନ୍ତୁ।"],
  unavailable: ["This preview configuration is unavailable.", "यह पूर्वावलोकन कॉन्फ़िगरेशन उपलब्ध नहीं है।", "ଏହି ପୂର୍ବଦର୍ଶନ ବିନ୍ୟାସ ଉପଲବ୍ଧ ନାହିଁ।"],
  invalidTheme: ["The invalid theme was replaced by the inherited theme.", "अमान्य थीम की जगह मूल थीम लागू की गई।", "ଅବୈଧ ଥିମ୍ ସ୍ଥାନରେ ମୂଳ ଥିମ୍ ଲାଗୁ ହୋଇଛି।"],
  previewChanges: ["Changes apply only to this preview.", "परिवर्तन केवल इस पूर्वावलोकन पर लागू होते हैं।", "ପରିବର୍ତ୍ତନ କେବଳ ଏହି ପୂର୍ବଦର୍ଶନରେ ଲାଗୁ ହୁଏ।"],
  invalidValue: ["That value is outside the supported range.", "यह मान समर्थित सीमा से बाहर है।", "ଏହି ମୂଲ୍ୟ ସମର୍ଥିତ ସୀମା ବାହାରେ।"],
  directory: ["Resource directory", "संसाधन निर्देशिका", "ସମ୍ବଳ ତାଲିକା"],
  directoryTitle: ["Explore learning resources.", "सीखने के संसाधन देखें।", "ଶିକ୍ଷା ସମ୍ବଳ ଦେଖନ୍ତୁ।"],
  directoryHelp: ["Browse a sample library of learning resources.", "सीखने के संसाधनों का नमूना संग्रह देखें।", "ଶିକ୍ଷା ସମ୍ବଳର ନମୁନା ସଂଗ୍ରହ ଦେଖନ୍ତୁ।"],
  browseResources: ["Browse resources", "संसाधन देखें", "ସମ୍ବଳ ଦେଖନ୍ତୁ"],
  resources: ["Sample resources", "नमूना संसाधन", "ନମୁନା ସମ୍ବଳ"],
  itemLimit: ["Item limit", "आइटम की सीमा", "ବସ୍ତୁ ସୀମା"],
  marker: ["Item icon", "आइटम का चिह्न", "ବସ୍ତୁ ଚିହ୍ନ"],
  showSubtitle: ["Show subtitle", "उपशीर्षक दिखाएँ", "ଉପଶୀର୍ଷକ ଦେଖାନ୍ତୁ"],
  subtitle: ["Subtitle", "उपशीर्षक", "ଉପଶୀର୍ଷକ"],
  leaf: ["Leaf", "पत्ती", "ପତ୍ର"],
  lampIcon: ["Lamp", "दीपक", "ଦୀପ"],
  book: ["Book", "किताब", "ବହି"],
  readOnly: ["Read only", "केवल पढ़ने के लिए", "କେବଳ ପଢ଼ିବା ପାଇଁ"],
  on: ["On", "चालू", "ଚାଲୁ"],
  off: ["Off", "बंद", "ବନ୍ଦ"],
  unset: ["Not set", "सेट नहीं है", "ସେଟ୍ ହୋଇନାହିଁ"],
  clearValue: ["Clear value", "मान हटाएँ", "ମୂଲ୍ୟ ହଟାନ୍ତୁ"],
  undo: ["Undo", "पूर्ववत", "ପୂର୍ବବତ୍"],
  redo: ["Redo", "फिर करें", "ପୁଣି କରନ୍ତୁ"]
} as const;
export type CopyKey = keyof typeof labels;
export type Translate = (key: CopyKey) => string;

export function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "hi" || value === "or";
}

export function translate(locale: Locale): Translate {
  const column = locale === "en" ? 0 : locale === "hi" ? 1 : 2;
  return (key) => labels[key][column];
}

export function fieldLabel(key: string, t: Translate): string {
  return hasOwn(labels, key) ? t(key as CopyKey) : key;
}
