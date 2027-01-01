import type { Locale } from "../../ui/copy";

const copy = {
  title: ["Platform owner lifecycle", "प्लेटफ़ॉर्म स्वामी जीवनचक्र", "ପ୍ଲାଟଫର୍ମ ମାଲିକ ଜୀବନଚକ୍ର"],
  intro: ["Authorized lifecycle controls for Engine businesses, installations, releases and domains.", "Engine कारोबार, इंस्टॉलेशन, रिलीज़ और डोमेन के लिए अधिकृत जीवनचक्र नियंत्रण।", "Engine ବ୍ୟବସାୟ, ଇନ୍‌ସ୍ଟଲେସନ୍, ରିଲିଜ୍ ଓ ଡୋମେନ୍ ପାଇଁ ଅଧିକୃତ ଜୀବନଚକ୍ର ନିୟନ୍ତ୍ରଣ।"],
  unavailable: ["This server contract is unavailable. No change was made.", "यह सर्वर अनुबंध उपलब्ध नहीं है। कोई बदलाव नहीं हुआ।", "ଏହି ସର୍ଭର ଚୁକ୍ତି ଉପଲବ୍ଧ ନୁହେଁ। କୌଣସି ପରିବର୍ତ୍ତନ ହୋଇନାହିଁ।"],
  denied: ["The signed-in account is not authorized for this lifecycle action.", "साइन-इन खाते के पास यह जीवनचक्र कार्रवाई नहीं है।", "ସାଇନ୍ ଇନ୍ ଖାତାର ଏହି ଜୀବନଚକ୍ର କାର୍ଯ୍ୟ ପାଇଁ ଅଧିକାର ନାହିଁ।"],
  reason: ["Reason", "कारण", "କାରଣ"],
  expected: ["Expected current status", "अपेक्षित वर्तमान स्थिति", "ଆଶା କରାଯାଉଥିବା ବର୍ତ୍ତମାନ ସ୍ଥିତି"],
  status: ["Status", "स्थिति", "ସ୍ଥିତି"],
  active: ["Active", "सक्रिय", "ସକ୍ରିୟ"],
  suspended: ["Suspended", "निलंबित", "ସ୍ଥଗିତ"],
  archived: ["Archived", "संग्रहित", "ସଂଗ୍ରହିତ"],
  suspend: ["Suspend", "निलंबित करें", "ସ୍ଥଗିତ କରନ୍ତୁ"],
  reactivate: ["Activate / reactivate", "सक्रिय / पुनः सक्रिय करें", "ସକ୍ରିୟ / ପୁନଃ ସକ୍ରିୟ କରନ୍ତୁ"],
  archive: ["Archive", "संग्रहित करें", "ସଂଗ୍ରହିତ କରନ୍ତୁ"],
  business: ["Business lifecycle", "कारोबार जीवनचक्र", "ବ୍ୟବସାୟ ଜୀବନଚକ୍ର"],
  businessHelp: ["Use the existing platform overview and business-status RPC. Activation and reactivation both set active.", "मौजूदा प्लेटफ़ॉर्म ओवरव्यू और कारोबार-स्थिति RPC का उपयोग करें। सक्रियण और पुनः सक्रियण दोनों active करते हैं।", "ବିଦ୍ୟମାନ ପ୍ଲାଟଫର୍ମ ସାରାଂଶ ଓ ବ୍ୟବସାୟ-ସ୍ଥିତି RPC ବ୍ୟବହାର କରନ୍ତୁ। ସକ୍ରିୟକରଣ ଓ ପୁନଃ ସକ୍ରିୟକରଣ ଉଭୟ active କରେ।"],
  loading: ["Loading…", "लोड हो रहा है…", "ଲୋଡ୍ ହେଉଛି…"],
  noBusinesses: ["No businesses returned.", "कोई कारोबार नहीं मिला।", "କୌଣସି ବ୍ୟବସାୟ ମିଳିଲା ନାହିଁ।"],
  installation: ["Installation lifecycle", "इंस्टॉलेशन जीवनचक्र", "ଇନ୍‌ସ୍ଟଲେସନ୍ ଜୀବନଚକ୍ର"],
  installationId: ["Installation ID", "इंस्टॉलेशन ID", "ଇନ୍‌ସ୍ଟଲେସନ୍ ID"],
  loadInstallation: ["Load installation", "इंस्टॉलेशन लोड करें", "ଇନ୍‌ସ୍ଟଲେସନ୍ ଲୋଡ୍ କରନ୍ତୁ"],
  changeStatus: ["Change status", "स्थिति बदलें", "ସ୍ଥିତି ବଦଳାନ୍ତୁ"],
  domain: ["Domain registration", "डोमेन पंजीकरण", "ଡୋମେନ୍ ପଞ୍ଜୀକରଣ"],
  hostname: ["Hostname", "होस्टनेम", "ହୋଷ୍ଟନେମ୍"],
  registerDomain: ["Register verified domain", "सत्यापित डोमेन पंजीकृत करें", "ଯାଞ୍ଚିତ ଡୋମେନ୍ ପଞ୍ଜୀକରଣ କରନ୍ତୁ"],
  domainVerified: ["The platform operation registered and verified this hostname.", "प्लेटफ़ॉर्म कार्रवाई ने इस होस्टनेम को पंजीकृत और सत्यापित किया।", "ପ୍ଲାଟଫର୍ମ କାର୍ଯ୍ୟ ଏହି ହୋଷ୍ଟନେମ୍ ପଞ୍ଜୀକରଣ ଓ ଯାଞ୍ଚ କଲା।"],
  domainHistoryUnavailable: ["Existing domain verification status is unavailable because no browser-readable domain list contract exists.", "मौजूदा डोमेन सत्यापन स्थिति उपलब्ध नहीं है क्योंकि कोई ब्राउज़र-पठनीय डोमेन सूची अनुबंध नहीं है।", "ବିଦ୍ୟମାନ ଡୋମେନ୍ ଯାଞ୍ଚ ସ୍ଥିତି ଉପଲବ୍ଧ ନୁହେଁ କାରଣ ବ୍ରାଉଜର୍-ପଠନୀୟ ଡୋମେନ୍ ତାଲିକା ଚୁକ୍ତି ନାହିଁ।"],
  release: ["Application release registration", "ऐप रिलीज़ पंजीकरण", "ଆପ୍ ରିଲିଜ୍ ପଞ୍ଜୀକରଣ"],
  kind: ["Contract kind", "अनुबंध प्रकार", "ଚୁକ୍ତି ପ୍ରକାର"],
  contractJson: ["Contract JSON", "अनुबंध JSON", "ଚୁକ୍ତି JSON"],
  registerRelease: ["Register release", "रिलीज़ पंजीकृत करें", "ରିଲିଜ୍ ପଞ୍ଜୀକରଣ କରନ୍ତୁ"],
  evidence: ["Certification evidence", "प्रमाणन साक्ष्य", "ସର୍ଟିଫିକେସନ୍ ପ୍ରମାଣ"],
  contractKey: ["Contract key", "अनुबंध कुंजी", "ଚୁକ୍ତି କୀ"],
  reportJson: ["Evidence report JSON", "साक्ष्य रिपोर्ट JSON", "ପ୍ରମାଣ ରିପୋର୍ଟ JSON"],
  submitEvidence: ["Submit evidence", "साक्ष्य जमा करें", "ପ୍ରମାଣ ଦାଖଲ କରନ୍ତୁ"],
  evidenceSha256: ["Evidence SHA-256", "साक्ष्य SHA-256", "ପ୍ରମାଣ SHA-256"],
  certify: ["Certify release", "रिलीज़ प्रमाणित करें", "ରିଲିଜ୍ ସର୍ଟିଫାଇ କରନ୍ତୁ"],
  statusHistory: ["Release certification status and history", "रिलीज़ प्रमाणन स्थिति और इतिहास", "ରିଲିଜ୍ ସର୍ଟିଫିକେସନ୍ ସ୍ଥିତି ଓ ଇତିହାସ"],
  statusHistoryUnavailable: ["Current server certification status and immutable history require a browser-readable registry/history contract. This UI does not fabricate them.", "वर्तमान सर्वर प्रमाणन स्थिति और अपरिवर्तनीय इतिहास के लिए ब्राउज़र-पठनीय रजिस्ट्री/इतिहास अनुबंध चाहिए। यह UI उन्हें काल्पनिक नहीं बनाता।", "ବର୍ତ୍ତମାନ ସର୍ଭର ସର୍ଟିଫିକେସନ୍ ସ୍ଥିତି ଓ ଅପରିବର୍ତ୍ତନୀୟ ଇତିହାସ ପାଇଁ ବ୍ରାଉଜର୍-ପଠନୀୟ ରେଜିଷ୍ଟ୍ରି/ଇତିହାସ ଚୁକ୍ତି ଦରକାର। ଏହି UI ତାହା କଳ୍ପନା କରେ ନାହିଁ।"],
  localHistory: ["Local action history", "स्थानीय कार्रवाई इतिहास", "ସ୍ଥାନୀୟ କାର୍ଯ୍ୟ ଇତିହାସ"],
  noHistory: ["No action recorded in this session.", "इस सत्र में कोई कार्रवाई दर्ज नहीं।", "ଏହି ସେସନରେ କୌଣସି କାର୍ଯ୍ୟ ରେକର୍ଡ ହୋଇନାହିଁ।"],
  readiness: ["Production promotion readiness", "उत्पादन प्रचार तत्परता", "ପ୍ରଡକସନ୍ ପ୍ରମୋସନ୍ ପ୍ରସ୍ତୁତି"],
  readinessHelp: ["Checklist only. Production promotion remains disabled.", "केवल जाँचसूची। उत्पादन प्रचार अक्षम रहता है।", "କେବଳ ଯାଞ୍ଚତାଲିକା। ପ୍ରଡକସନ୍ ପ୍ରମୋସନ୍ ଅକ୍ଷମ ରହେ।"],
  checks: ["Release registered", "Certification evidence submitted", "Human review certified", "Dependencies certified", "Domain verified", "Rollback and recovery reviewed"],
  checksHi: ["रिलीज़ पंजीकृत", "प्रमाणन साक्ष्य जमा", "मानव समीक्षा प्रमाणित", "निर्भरता प्रमाणित", "डोमेन सत्यापित", "रोलबैक और पुनर्प्राप्ति समीक्षा"],
  checksOr: ["ରିଲିଜ୍ ପଞ୍ଜୀକରଣ", "ସର୍ଟିଫିକେସନ୍ ପ୍ରମାଣ ଦାଖଲ", "ମାନବ ସମୀକ୍ଷା ସର୍ଟିଫାଇ", "ନିର୍ଭରଶୀଳତା ସର୍ଟିଫାଇ", "ଡୋମେନ୍ ଯାଞ୍ଚ", "ରୋଲବ୍ୟାକ୍ ଓ ପୁନରୁଦ୍ଧାର ସମୀକ୍ଷା"],
  productionDisabled: ["Production promotion is disabled in this UI.", "इस UI में उत्पादन प्रचार अक्षम है।", "ଏହି UI ରେ ପ୍ରଡକସନ୍ ପ୍ରମୋସନ୍ ଅକ୍ଷମ।"]
} as const;

export type LifecycleKey = keyof typeof copy;
export function lifecycleCopy(locale: Locale, key: LifecycleKey): string {
  const value = copy[key];
  if (key === "checks") return "";
  return value[locale === "hi" ? 1 : locale === "or" ? 2 : 0];
}
export function lifecycleCheck(locale: Locale, index: number): string {
  const values = locale === "hi" ? copy.checksHi : locale === "or" ? copy.checksOr : copy.checks;
  return values[index] ?? "";
}
