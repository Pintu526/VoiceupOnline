export type FcLanguage = "en" | "hi" | "or";

export interface FcTranslationPack {
  portalTitle: string;
  captureTab: string;
  uploadTab: string;
  manualTab: string;
  batchesTab: string;
  reviewTab: string;
  commandTab: string;
  quickCaptureCta: string;
  bulkUploadCta: string;
  syncAction: string;
  signOutAction: string;
  themeLight: string;
  themeDark: string;
  offlineDraftsBanner: string;
  recoverDraftsAction: string;
  captureHeading: string;
  uploadHeading: string;
  manualHeading: string;
  batchesHeading: string;
  reviewHeading: string;
  commandHeading: string;
  consentLabel: string;
  approveAction: string;
  bulkApproveAction: string;
  rejectAction: string;
  requeueAction: string;
  noRowsLoaded: string;
  loadingLabel: string;
  roleBoundaryNotice: string;
  askAiPlaceholder: string;
  askAiButton: string;
}

export const FC_TRANSLATIONS: Record<FcLanguage, FcTranslationPack> = {
  en: {
    portalTitle: "VoiceUp Field Collection",
    captureTab: "Capture",
    uploadTab: "Bulk Upload",
    manualTab: "Manual Entry",
    batchesTab: "Batches",
    reviewTab: "Review",
    commandTab: "Command & AI",
    quickCaptureCta: "Open Smart Camera",
    bulkUploadCta: "Upload Sheets / PDFs",
    syncAction: "Sync",
    signOutAction: "Sign Out",
    themeLight: "Light",
    themeDark: "Dark",
    offlineDraftsBanner: "Encrypted offline drafts ready to recover.",
    recoverDraftsAction: "Recover Drafts",
    captureHeading: "Continuous Smart Camera Capture",
    uploadHeading: "Bulk Image & Multi-Page PDF Ingestion",
    manualHeading: "Manual Transcription Fallback",
    batchesHeading: "Batches & Resumable Work",
    reviewHeading: "Evidence-Linked Exception Review",
    commandHeading: "Operations Command & AI Advisor",
    consentLabel: "Physical signature & paper consent verified on original sheet (no digital OTP fabricated).",
    approveAction: "Approve Record",
    bulkApproveAction: "Approve Selected",
    rejectAction: "Reject",
    requeueAction: "Save & Re-queue",
    noRowsLoaded: "No review rows loaded",
    loadingLabel: "Loading authorized field collection state...",
    roleBoundaryNotice: "Collectors capture and upload physical sheets; Reviewer, Coordinator, or Campaign Admin role is enforced server-side for approvals.",
    askAiPlaceholder: "Ask in English, हिन्दी, or ଓଡ଼ିଆ (e.g. How many signatures were processed today?)",
    askAiButton: "Ask Assistant"
  },
  hi: {
    portalTitle: "वॉइसअप फील्ड कलेक्शन",
    captureTab: "कैमरा कैप्चर",
    uploadTab: "बल्क अपलोड",
    manualTab: "मैनुअल प्रविष्टि",
    batchesTab: "बैच",
    reviewTab: "समीक्षा",
    commandTab: "कमांड और AI",
    quickCaptureCta: "स्मार्ट कैमरा खोलें",
    bulkUploadCta: "शीट / PDF अपलोड करें",
    syncAction: "सिंक",
    signOutAction: "साइन आउट",
    themeLight: "लाइट",
    themeDark: "डार्क",
    offlineDraftsBanner: "एन्क्रिप्टेड ऑफ़लाइन ड्राफ्ट रिकवरी के लिए तैयार हैं।",
    recoverDraftsAction: "ड्राफ्ट रिकवर करें",
    captureHeading: "निरंतर स्मार्ट कैमरा कैप्चर",
    uploadHeading: "बल्क इमेज और मल्टी-पेज PDF अपलोड",
    manualHeading: "मैनुअल ट्रांसक्रिप्शन",
    batchesHeading: "बैच और रुका हुआ कार्य पुनः आरंभ",
    reviewHeading: "साक्ष्य-आधारित अपवाद समीक्षा",
    commandHeading: "ऑपरेशंस कमांड और AI सलाहकार",
    consentLabel: "मूल कागज शीट पर हस्ताक्षर और सहमति सत्यापित है (कोई डिजिटल OTP निर्मित नहीं)।",
    approveAction: "स्वीकृत करें",
    bulkApproveAction: "चयनित स्वीकृत करें",
    rejectAction: "अस्वीकृत करें",
    requeueAction: "सहेजें और पुनः कतार में डालें",
    noRowsLoaded: "कोई समीक्षा पंक्ति लोड नहीं है",
    loadingLabel: "अधिकृत फील्ड कलेक्शन डेटा लोड हो रहा है...",
    roleBoundaryNotice: "कलेक्टर शीट कैप्चर और अपलोड करते हैं; अनुमोदन के लिए सर्वर-स्तरीय समीक्षक/समन्वयक अनुमति आवश्यक है।",
    askAiPlaceholder: "हिन्दी, English या ଓଡ଼ିଆ में पूछें (जैसे: आज कितने हस्ताक्षर प्रोसेस हुए?)",
    askAiButton: "सहायक से पूछें"
  },
  or: {
    portalTitle: "ଭଏସ୍‌ଅପ୍ ଫିଲ୍ଡ କଲେକ୍ସନ",
    captureTab: "କ୍ୟାମେରା କ୍ୟାପଚର",
    uploadTab: "ବଲ୍କ ଅପଲୋଡ୍",
    manualTab: "ମାନୁଆଲ୍ ଏଣ୍ଟ୍ରି",
    batchesTab: "ବ୍ୟାଚ୍",
    reviewTab: "ସମୀକ୍ଷା",
    commandTab: "କମାଣ୍ଡ ଓ AI",
    quickCaptureCta: "ସ୍ମାର୍ଟ କ୍ୟାମେରା ଖୋଲନ୍ତୁ",
    bulkUploadCta: "ସିଟ୍ / PDF ଅପଲୋଡ୍ କରନ୍ତୁ",
    syncAction: "ସିଙ୍କ୍",
    signOutAction: "ସାଇନ୍ ଆଉଟ୍",
    themeLight: "ଲାଇଟ୍",
    themeDark: "ଡାର୍କ",
    offlineDraftsBanner: "ଏନକ୍ରିପ୍ଟ ହୋଇଥିବା ଅଫଲାଇନ୍ ଡ୍ରାଫ୍ଟ ପୁନରୁଦ୍ଧାର ପାଇଁ ପ୍ରସ୍ତୁତ।",
    recoverDraftsAction: "ଡ୍ରାଫ୍ଟ ପୁନରୁଦ୍ଧାର",
    captureHeading: "ନିରନ୍ତର ସ୍ମାର୍ଟ କ୍ୟାମେରା କ୍ୟାପଚର",
    uploadHeading: "ବଲ୍କ ଇମେଜ୍ ଏବଂ ମଲ୍ଟି-ପେଜ୍ PDF ଅପଲୋଡ୍",
    manualHeading: "ମାନୁଆଲ୍ ଟ୍ରାନ୍ସକ୍ରିପସନ୍",
    batchesHeading: "ବ୍ୟାଚ୍ ଏବଂ ଅସମ୍ପୂର୍ଣ୍ଣ କାମ ପୁନଃଆରମ୍ଭ",
    reviewHeading: "ପ୍ରମାଣ-ଯୁକ୍ତ ବ୍ୟତିକ୍ରମ ସମୀକ୍ଷା",
    commandHeading: "ଅପରେସନ୍ କମାଣ୍ଡ ଓ AI ପରାମର୍ଶଦାତା",
    consentLabel: "ମୂଳ କାଗଜ ସିଟ୍‌ରେ ଦସ୍ତଖତ ଏବଂ ସମ୍ମତି ଯାଞ୍ଚ ହୋଇଛି (କୌଣସି ଡିଜିଟାଲ୍ OTP ତିଆରି ହୋଇନାହିଁ)।",
    approveAction: "ଅନୁମୋଦନ କରନ୍ତୁ",
    bulkApproveAction: "ଚୟନିତ ଅନୁମୋଦନ କରନ୍ତୁ",
    rejectAction: "ପ୍ରତ୍ୟାଖ୍ୟାନ କରନ୍ତୁ",
    requeueAction: "ସେଭ୍ କରି ପୁଣି କ୍ୟୁରେ ରଖନ୍ତୁ",
    noRowsLoaded: "କୌଣସି ସମୀକ୍ଷା ଧାଡ଼ି ଲୋଡ୍ ହୋଇନାହିଁ",
    loadingLabel: "ଅନୁମୋଦିତ ଫିଲ୍ଡ କଲେକ୍ସନ ତଥ୍ୟ ଲୋଡ୍ ହେଉଛି...",
    roleBoundaryNotice: "କଲେକ୍ଟର ସିଟ୍ କ୍ୟାପଚର ଏବଂ ଅପଲୋଡ୍ କରନ୍ତି; ଅନୁମୋଦନ ପାଇଁ ସର୍ଭର ସ୍ତରରେ ସମୀକ୍ଷକ/ସମନ୍ୱୟକାରୀ ଅନୁମତି ଆବଶ୍ୟକ।",
    askAiPlaceholder: "ଓଡ଼ିଆ, हिन्दी କିମ୍ବା English ରେ ପଚାରନ୍ତୁ (ଯଥା: ଆଜି କେତେ ଦସ୍ତଖତ ପ୍ରକ୍ରିୟାକରଣ ହୋଇଛି?)",
    askAiButton: "ସହାୟକଙ୍କୁ ପଚାରନ୍ତୁ"
  }
};

export function getFcTranslations(language: FcLanguage): FcTranslationPack {
  return FC_TRANSLATIONS[language] ?? FC_TRANSLATIONS.en;
}
