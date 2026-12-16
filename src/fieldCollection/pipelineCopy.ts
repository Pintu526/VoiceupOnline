export type PipelineLanguage = "en" | "hi" | "or";
const en = {
  title: "Pipeline, teams and geography",
  refresh: "Refresh",
  backlog: "Open backlog", parked: "Incomplete (parked)", noGeo: "No geography", over7: "Older than 7 days",
  age: "Backlog age", under1: "Under 1 day", d13: "1-3 days", d37: "3-7 days",
  throughput: "Daily throughput (IST)", captured: "Captured", approved: "Approved", rejected: "Rejected",
  geography: "By geography", open: "Open", total: "Total",
  conversion: "Paper to participant", approvedRows: "Approved records", withSupporter: "Linked to a participant record", grants: "Activation links issued", claimed: "Accounts activated",
  resolveGeo: "Resolve geography from canonical Organise areas", resolveGeoHelp: "Matches state and district exactly. Unknown or ambiguous values are never guessed.",
  resolved: "Resolved", unresolved: "Unresolved", ambiguous: "Ambiguous", scanned: "Scanned",
  teams: "Digitization teams", level: "Level", national: "National", state: "State", district: "District", regional: "Regional / local",
  role: "Role", userId: "Member sign-in ID", path: "Area (e.g. India / Odisha / Khordha)", target: "Daily target", save: "Save team member",
  workload: "Open in scope", leases: "Claimed now", reviewed7: "Reviewed (7 days)",
  none: "Nothing to show yet.", error: "Could not complete that.", saved: "Saved.",
  e_outside: "That area is outside the area you manage.", e_self: "You cannot change your own assignment.", e_user: "No sign-in found for that ID.", e_forbidden: "You do not have permission for this.", e_path: "Reviewers and coordinators need an area.",
  batches: "Batches and reconciliation", reported: "Reported", actual: "Actual", sheets: "Sheets", rows: "Rows", noBatches: "No batches in your area yet.",
  assign: "Assign / reassign", reviewerId: "Reviewer sign-in ID", collectorId: "Collector sign-in ID", clearReviewer: "Remove reviewer assignment", apply: "Apply", assigned: "Assignment saved.", released: "claims released",
  d_sheet_count_mismatch: "Sheet count differs from the batch total", d_row_count_mismatch: "Row count differs from the batch total", d_approved_count_mismatch: "Approved count differs",
  d_sheets_without_rows: "Sheets processed but with no rows", d_expected_row_count_mismatch: "Rows differ from the expected row count", d_ocr_failed_sheets: "Sheets whose OCR failed",
  e_assignee: "That person is not an eligible active team member for this area.", e_invalid: "Choose a reviewer or collector (not both reviewer and clear).", e_lease: "Another reviewer has claimed this record."
};
const hi: typeof en = {
  title: "पाइपलाइन, टीमें और भूगोल",
  refresh: "रीफ्रेश",
  backlog: "खुला बैकलॉग", parked: "अधूरे (रोके गए)", noGeo: "भूगोल नहीं", over7: "7 दिन से पुराने",
  age: "बैकलॉग की आयु", under1: "1 दिन से कम", d13: "1-3 दिन", d37: "3-7 दिन",
  throughput: "दैनिक कार्य (IST)", captured: "दर्ज", approved: "स्वीकृत", rejected: "अस्वीकृत",
  geography: "भूगोल के अनुसार", open: "खुले", total: "कुल",
  conversion: "कागज से प्रतिभागी तक", approvedRows: "स्वीकृत रिकॉर्ड", withSupporter: "प्रतिभागी रिकॉर्ड से जुड़े", grants: "सक्रियण लिंक जारी", claimed: "सक्रिय खाते",
  resolveGeo: "कैनोनिकल ऑर्गनाइज़ क्षेत्रों से भूगोल तय करें", resolveGeoHelp: "राज्य और जिला ठीक-ठीक मिलाए जाते हैं। अज्ञात या अस्पष्ट मान का अनुमान नहीं लगाया जाता।",
  resolved: "तय", unresolved: "अनिर्धारित", ambiguous: "अस्पष्ट", scanned: "जाँचे गए",
  teams: "डिजिटाइज़ेशन टीमें", level: "स्तर", national: "राष्ट्रीय", state: "राज्य", district: "जिला", regional: "क्षेत्रीय / स्थानीय",
  role: "भूमिका", userId: "सदस्य साइन-इन आईडी", path: "क्षेत्र (जैसे India / Odisha / Khordha)", target: "दैनिक लक्ष्य", save: "टीम सदस्य सहेजें",
  workload: "क्षेत्र में खुले", leases: "अभी लिए गए", reviewed7: "समीक्षित (7 दिन)",
  none: "अभी दिखाने को कुछ नहीं।", error: "यह पूरा नहीं हो सका।", saved: "सहेजा गया।",
  e_outside: "यह क्षेत्र आपके प्रबंधित क्षेत्र से बाहर है।", e_self: "आप अपनी नियुक्ति नहीं बदल सकते।", e_user: "इस आईडी का कोई साइन-इन नहीं मिला।", e_forbidden: "आपको इसकी अनुमति नहीं है।", e_path: "समीक्षक और समन्वयक के लिए क्षेत्र आवश्यक है।",
  batches: "बैच और मिलान", reported: "दर्ज", actual: "वास्तविक", sheets: "शीट", rows: "पंक्तियाँ", noBatches: "आपके क्षेत्र में अभी कोई बैच नहीं।",
  assign: "सौंपें / पुनः सौंपें", reviewerId: "समीक्षक साइन-इन आईडी", collectorId: "संग्रहकर्ता साइन-इन आईडी", clearReviewer: "समीक्षक नियुक्ति हटाएँ", apply: "लागू करें", assigned: "नियुक्ति सहेजी गई।", released: "दावे मुक्त",
  d_sheet_count_mismatch: "शीट संख्या बैच कुल से भिन्न है", d_row_count_mismatch: "पंक्ति संख्या बैच कुल से भिन्न है", d_approved_count_mismatch: "स्वीकृत संख्या भिन्न है",
  d_sheets_without_rows: "प्रसंस्कृत शीट जिनमें पंक्तियाँ नहीं", d_expected_row_count_mismatch: "पंक्तियाँ अपेक्षित संख्या से भिन्न", d_ocr_failed_sheets: "जिन शीट का OCR विफल रहा",
  e_assignee: "यह व्यक्ति इस क्षेत्र के लिए पात्र सक्रिय टीम सदस्य नहीं है।", e_invalid: "समीक्षक या संग्रहकर्ता चुनें।", e_lease: "यह रिकॉर्ड किसी अन्य समीक्षक ने ले रखा है।"
};
const or: typeof en = {
  title: "ପାଇପଲାଇନ୍, ଦଳ ଓ ଭୌଗୋଳିକ ସ୍ଥାନ",
  refresh: "ରିଫ୍ରେସ୍",
  backlog: "ଖୋଲା ବ୍ୟାକଲଗ୍", parked: "ଅସମ୍ପୂର୍ଣ୍ଣ (ରଖାଯାଇଛି)", noGeo: "ଭୌଗୋଳିକ ସ୍ଥାନ ନାହିଁ", over7: "୭ ଦିନରୁ ପୁରୁଣା",
  age: "ବ୍ୟାକଲଗ୍ ବୟସ", under1: "୧ ଦିନରୁ କମ୍", d13: "୧-୩ ଦିନ", d37: "୩-୭ ଦିନ",
  throughput: "ଦୈନିକ କାର୍ଯ୍ୟ (IST)", captured: "ସଂଗୃହୀତ", approved: "ଅନୁମୋଦିତ", rejected: "ପ୍ରତ୍ୟାଖ୍ୟାତ",
  geography: "ଭୌଗୋଳିକ ଅନୁସାରେ", open: "ଖୋଲା", total: "ମୋଟ",
  conversion: "କାଗଜରୁ ଅଂଶଗ୍ରହଣକାରୀ", approvedRows: "ଅନୁମୋଦିତ ରେକର୍ଡ", withSupporter: "ଅଂଶଗ୍ରହଣକାରୀ ରେକର୍ଡ ସହ ଯୋଡ଼ା", grants: "ସକ୍ରିୟକରଣ ଲିଙ୍କ୍ ଜାରି", claimed: "ସକ୍ରିୟ ଖାତା",
  resolveGeo: "କାନୋନିକାଲ୍ ଅର୍ଗାନାଇଜ୍ କ୍ଷେତ୍ରରୁ ଭୌଗୋଳିକ ସ୍ଥାନ ନିର୍ଣ୍ଣୟ", resolveGeoHelp: "ରାଜ୍ୟ ଓ ଜିଲ୍ଲା ଠିକ୍ ମେଳ ହୁଏ। ଅଜଣା କିମ୍ବା ଅସ୍ପଷ୍ଟ ମୂଲ୍ୟର ଅନୁମାନ କରାଯାଏ ନାହିଁ।",
  resolved: "ନିର୍ଣ୍ଣୟ", unresolved: "ଅନିର୍ଣ୍ଣୀତ", ambiguous: "ଅସ୍ପଷ୍ଟ", scanned: "ଯାଞ୍ଚ",
  teams: "ଡିଜିଟାଇଜେସନ୍ ଦଳ", level: "ସ୍ତର", national: "ଜାତୀୟ", state: "ରାଜ୍ୟ", district: "ଜିଲ୍ଲା", regional: "ଆଞ୍ଚଳିକ / ସ୍ଥାନୀୟ",
  role: "ଭୂମିକା", userId: "ସଦସ୍ୟ ସାଇନ୍-ଇନ୍ ଆଇଡି", path: "କ୍ଷେତ୍ର (ଯଥା India / Odisha / Khordha)", target: "ଦୈନିକ ଲକ୍ଷ୍ୟ", save: "ଦଳ ସଦସ୍ୟ ସଞ୍ଚୟ",
  workload: "କ୍ଷେତ୍ରରେ ଖୋଲା", leases: "ବର୍ତ୍ତମାନ ନିଆଯାଇଛି", reviewed7: "ସମୀକ୍ଷିତ (୭ ଦିନ)",
  none: "ଦେଖାଇବାକୁ କିଛି ନାହିଁ।", error: "ଏହା ସମ୍ପୂର୍ଣ୍ଣ ହୋଇପାରିଲା ନାହିଁ।", saved: "ସଞ୍ଚିତ।",
  e_outside: "ଏହି କ୍ଷେତ୍ର ଆପଣଙ୍କ ପରିଚାଳିତ କ୍ଷେତ୍ର ବାହାରେ।", e_self: "ଆପଣ ନିଜର ନିଯୁକ୍ତି ବଦଳାଇପାରିବେ ନାହିଁ।", e_user: "ଏହି ଆଇଡି ପାଇଁ ସାଇନ୍-ଇନ୍ ମିଳିଲା ନାହିଁ।", e_forbidden: "ଏଥିପାଇଁ ଆପଣଙ୍କ ଅନୁମତି ନାହିଁ।", e_path: "ସମୀକ୍ଷକ ଓ ସମନ୍ୱୟକାରୀଙ୍କ ପାଇଁ କ୍ଷେତ୍ର ଆବଶ୍ୟକ।",
  batches: "ବ୍ୟାଚ୍ ଓ ମିଳନ", reported: "ଦର୍ଜ", actual: "ପ୍ରକୃତ", sheets: "ସିଟ୍", rows: " a ଧାଡ଼ି", noBatches: "ଆପଣଙ୍କ କ୍ଷେତ୍ରରେ ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି ବ୍ୟାଚ୍ ନାହିଁ।",
  assign: "ଦାୟିତ୍ୱ ଦିଅନ୍ତୁ / ପୁନଃ ଦିଅନ୍ତୁ", reviewerId: "ସମୀକ୍ଷକ ସାଇନ୍-ଇନ୍ ଆଇଡି", collectorId: "ସଂଗ୍ରହକାରୀ ସାଇନ୍-ଇନ୍ ଆଇଡି", clearReviewer: "ସମୀକ୍ଷକ ଦାୟିତ୍ୱ ହଟାନ୍ତୁ", apply: "ଲାଗୁ କରନ୍ତୁ", assigned: "ଦାୟିତ୍ୱ ସଞ୍ଚିତ।", released: "ଦାବି ମୁକ୍ତ",
  d_sheet_count_mismatch: "ସିଟ୍ ସଂଖ୍ୟା ବ୍ୟାଚ୍ ମୋଟଠାରୁ ଭିନ୍ନ", d_row_count_mismatch: "ଧାଡ଼ି ସଂଖ୍ୟା ବ୍ୟାଚ୍ ମୋଟଠାରୁ ଭିନ୍ନ", d_approved_count_mismatch: "ଅନୁମୋଦିତ ସଂଖ୍ୟା ଭିନ୍ନ",
  d_sheets_without_rows: "ପ୍ରକ୍ରିୟାକୃତ ସିଟ୍ ଯେଉଁଥିରେ ଧାଡ଼ି ନାହିଁ", d_expected_row_count_mismatch: "ଧାଡ଼ି ଆଶା କରାଯାଇଥିବା ସଂଖ୍ୟାଠାରୁ ଭିନ୍ନ", d_ocr_failed_sheets: "ଯେଉଁ ସିଟ୍ର OCR ବିଫଳ",
  e_assignee: "ଏହି ବ୍ୟକ୍ତି ଏହି କ୍ଷେତ୍ର ପାଇଁ ଯୋଗ୍ୟ ସକ୍ରିୟ ଦଳ ସଦସ୍ୟ ନୁହନ୍ତି।", e_invalid: "ସମୀକ୍ଷକ କିମ୍ବା ସଂଗ୍ରହକାରୀ ବାଛନ୍ତୁ।", e_lease: "ଏହି ରେକର୍ଡ ଅନ୍ୟ ସମୀକ୍ଷକ ନେଇଛନ୍ତି।"
};
export const pipelineCopy = { en, hi, or } satisfies Record<PipelineLanguage, typeof en>;
export type PipelineCopy = typeof en;
export function pipelineErrorText(code: string, t: PipelineCopy): string {
  if (code === "fc_team_outside_jurisdiction") return t.e_outside;
  if (code === "fc_team_self_change_forbidden") return t.e_self;
  if (code === "fc_team_user_not_found") return t.e_user;
  if (code === "fc_team_jurisdiction_required") return t.e_path;
  if (code === "fc_assignee_not_eligible") return t.e_assignee;
  if (code === "fc_assignment_invalid") return t.e_invalid;
  if (code === "fc_row_leased_by_another") return t.e_lease;
  if (code === "fc_cross_jurisdiction_assignment_forbidden") return t.e_outside;
  if (/forbidden/.test(code)) return t.e_forbidden;
  return t.error;
}
