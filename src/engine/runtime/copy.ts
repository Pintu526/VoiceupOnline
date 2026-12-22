// Runtime chrome strings (application content comes from the application's own DNA locales).
import type { Locale } from "../ui/copy.ts";

const copy = {
  loading: ["Opening the application…", "ऐप खोला जा रहा है…", "ଆପ୍ ଖୋଲୁଛି…"],
  notFound: ["This application address does not exist.", "इस पते पर कोई ऐप नहीं है।", "ଏହି ଠିକଣାରେ କୌଣସି ଆପ୍ ନାହିଁ।"],
  unavailable: ["This application is temporarily unavailable.", "यह ऐप अभी उपलब्ध नहीं है।", "ଏହି ଆପ୍ ବର୍ତ୍ତମାନ ଉପଲବ୍ଧ ନାହିଁ।"],
  failed: ["The application could not be loaded. Try again.", "ऐप लोड नहीं हो सका। फिर कोशिश करें।", "ଆପ୍ ଲୋଡ୍ ହେଲା ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  retry: ["Try again", "फिर कोशिश करें", "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ"],
  notConfigured: ["Applications are not available in this environment.", "इस परिवेश में ऐप उपलब्ध नहीं हैं।", "ଏହି ପରିବେଶରେ ଆପ୍ ଉପଲବ୍ଧ ନାହିଁ।"],
  areas: ["Application areas", "ऐप के भाग", "ଆପ୍‌ର ଅଂଶ"],
  public: ["Home", "होम", "ମୂଳ ପୃଷ୍ଠା"],
  account: ["My account", "मेरा खाता", "ମୋ ଖାତା"],
  seller: ["Seller", "विक्रेता", "ବିକ୍ରେତା"],
  provider: ["Provider", "सेवा प्रदाता", "ସେବା ପ୍ରଦାତା"],
  admin: ["Administration", "प्रशासन", "ପ୍ରଶାସନ"],
  signIn: ["Sign in to continue.", "आगे बढ़ने के लिए साइन इन करें।", "ଆଗକୁ ବଢ଼ିବା ପାଇଁ ସାଇନ୍ ଇନ୍ କରନ୍ତୁ।"],
  signInLink: ["Sign in", "साइन इन करें", "ସାଇନ୍ ଇନ୍ କରନ୍ତୁ"],
  noAccess: ["Your account does not have access to this area.", "आपके खाते को इस भाग की पहुँच नहीं है।", "ଆପଣଙ୍କ ଖାତାର ଏହି ଅଂଶକୁ ପ୍ରବେଶ ନାହିଁ।"],
  roles: ["Your roles", "आपकी भूमिकाएँ", "ଆପଣଙ୍କ ଭୂମିକା"],
  noRoles: ["You are not a member of this application yet.", "आप अभी इस ऐप के सदस्य नहीं हैं।", "ଆପଣ ଏହି ଆପ୍‌ର ସଦସ୍ୟ ନୁହଁନ୍ତି।"],
  wholeApplication: ["whole application", "पूरा ऐप", "ସମ୍ପୂର୍ଣ୍ଣ ଆପ୍"],
  operationsPending: ["Selling and fulfilment tools for this area are not available yet. Nothing here takes orders or payments.", "इस भाग के बिक्री और पूर्ति उपकरण अभी उपलब्ध नहीं हैं। यहाँ कोई ऑर्डर या भुगतान नहीं होता।", "ଏହି ଅଂଶର ବିକ୍ରି ଓ ପୂରଣ ଉପକରଣ ଏପର୍ଯ୍ୟନ୍ତ ଉପଲବ୍ଧ ନାହିଁ। ଏଠାରେ କୌଣସି ଅର୍ଡର କିମ୍ବା ଦେୟ ହୁଏ ନାହିଁ।"],
  status: ["Status", "स्थिति", "ସ୍ଥିତି"],
  version: ["Active version", "सक्रिय संस्करण", "ସକ୍ରିୟ ସଂସ୍କରଣ"],
  members: ["Members", "सदस्य", "ସଦସ୍ୟ"],
  history: ["Release history", "रिलीज़ इतिहास", "ରିଲିଜ୍ ଇତିହାସ"],
  previewLabel: ["Preview application", "पूर्वावलोकन ऐप", "ପୂର୍ବଦର୍ଶନ ଆପ୍"],
  productionLabel: ["Certified application", "प्रमाणित ऐप", "ପ୍ରମାଣିତ ଆପ୍"],
  unavailableAction: ["Not available yet", "अभी उपलब्ध नहीं", "ଏପର୍ଯ୍ୟନ୍ତ ଉପଲବ୍ଧ ନାହିଁ"],
  pageMissing: ["This page does not exist in the application.", "यह पेज ऐप में नहीं है।", "ଏହି ପୃଷ୍ଠା ଆପ୍‌ରେ ନାହିଁ।"],
  rollback: ["Roll back", "पिछले संस्करण पर लौटें", "ପୂର୍ବ ସଂସ୍କରଣକୁ ଫେରନ୍ତୁ"],
  rollbackSafety: ["Rolling back changes only which configuration this application shows. Customer records, orders and payments are not changed or reversed.", "पिछले संस्करण पर लौटने से केवल ऐप का कॉन्फ़िगरेशन बदलता है। ग्राहक रिकॉर्ड, ऑर्डर और भुगतान न बदलते हैं, न उलटते हैं।", "ପୂର୍ବ ସଂସ୍କରଣକୁ ଫେରିଲେ କେବଳ ଆପ୍‌ର ବିନ୍ୟାସ ବଦଳେ। ଗ୍ରାହକ ରେକର୍ଡ, ଅର୍ଡର ଓ ଦେୟ ବଦଳେ ନାହିଁ କି ଓଲଟେ ନାହିଁ।"],
  rollbackTo: ["Roll back to", "इस पर लौटें", "ଏଥିକୁ ଫେରନ୍ତୁ"],
  rollbackReason: ["Reason (recorded in the history)", "कारण (इतिहास में दर्ज)", "କାରଣ (ଇତିହାସରେ ଲିପିବଦ୍ଧ)"],
  rollbackConfirm: ["Confirm roll back to", "लौटने की पुष्टि करें:", "ଫେରିବା ନିଶ୍ଚିତ କରନ୍ତୁ:"],
  rollbackRefused: ["The release checks refused this version; nothing changed.", "रिलीज़ जाँच ने यह संस्करण अस्वीकार किया; कुछ नहीं बदला।", "ରିଲିଜ୍ ଯାଞ୍ଚ ଏହି ସଂସ୍କରଣ ପ୍ରତ୍ୟାଖ୍ୟାନ କଲା; କିଛି ବଦଳିନାହିଁ।"],
  rollbackConflict: ["The active version changed meanwhile. Reload and review again.", "इस बीच सक्रिय संस्करण बदल गया। रीलोड करके फिर देखें।", "ଏହି ମଧ୍ୟରେ ସକ୍ରିୟ ସଂସ୍କରଣ ବଦଳିଛି। ରିଲୋଡ୍ କରି ପୁଣି ଦେଖନ୍ତୁ।"],
  impactUnavailable: ["The change details could not be loaded, so this version cannot be confirmed. Try again.", "बदलाव का विवरण लोड नहीं हो सका, इसलिए यह संस्करण पुष्ट नहीं हो सकता। फिर कोशिश करें।", "ପରିବର୍ତ୍ତନ ବିବରଣୀ ଲୋଡ୍ ହେଲା ନାହିଁ, ତେଣୁ ଏହି ସଂସ୍କରଣ ନିଶ୍ଚିତ ହୋଇପାରିବ ନାହିଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  impactBreaking: ["This version removes or replaces features the current version uses.", "यह संस्करण वर्तमान संस्करण की सुविधाएँ हटाता या बदलता है।", "ଏହି ସଂସ୍କରଣ ବର୍ତ୍ତମାନର ସୁବିଧା ହଟାଏ ବା ବଦଳାଏ।"],
  impactCompatible: ["This version is compatible with the current one.", "यह संस्करण वर्तमान से संगत है।", "ଏହି ସଂସ୍କରଣ ବର୍ତ୍ତମାନ ସହ ସୁସଙ୍ଗତ।"],
  removed: ["Removed", "हटाया गया", "ହଟାଯାଇଛି"],
  changed: ["Changed", "बदला गया", "ବଦଳାଯାଇଛି"],
  poweredBy: ["Made with VoiceUp Engine", "VoiceUp इंजन से बना", "VoiceUp ଇଞ୍ଜିନ୍‌ରେ ତିଆରି"]
} as const;

export type RuntimeKey = keyof typeof copy;
export function translateRuntime(locale: Locale | string): (key: RuntimeKey) => string {
  const index = locale === "hi" ? 1 : locale === "or" ? 2 : 0;
  return (key) => copy[key][index];
}
