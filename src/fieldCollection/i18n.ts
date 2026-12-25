export type FcLanguage = "en" | "hi" | "or";

export interface FcTranslationPack {
  saveDocuments: string;
  extractSignatures: string;
  extractStored: string;
  storageFailed: string;
  extractionFailed: string;
  extractionAdmitted: string;
  extractionExisting: string;
  extractionDeferred: string;
  savedWithoutOcr: string;
  incompleteUpload: string;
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
  smsConsentLabel: string;
  whatsappConsentLabel: string;
  noCommunicationsLabel: string;
  collectorAttestedTitle: string;
  collectorAttestedSummary: string;
  collectorNoteLabel: string;
  applyCollectorAttestation: string;
  attestationNotAuthoritative: string;
  yes: string;
  parkAction: string;
  parkReasonLabel: string;
  resumeAction: string;
  incompleteView: string;
  claimNext: string;
  releaseClaims: string;
  showFullQueue: string;
  claimedHint: string;
  reasonMissingName: string;
  reasonMissingMobile: string;
  reasonInvalidMobile: string;
  reasonIllegible: string;
  reasonMissingGeography: string;
  reasonOther: string;
  no: string;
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
    saveDocuments: "Upload & Save Documents",
    extractSignatures: "Upload & Extract Signatures",
    extractStored: "Extract signatures",
    storageFailed: "Storage confirmation failed. Please retry.",
    extractionFailed: "Could not request extraction.",
    extractionAdmitted: "Extraction admitted for processing.",
    extractionExisting: "This document has already entered extraction; check its processing status.",
    extractionDeferred: "Document saved; extraction deferred. Retry after {seconds} seconds.",
    savedWithoutOcr: "Documents saved without OCR.",
    incompleteUpload: "Batch incomplete. Uploaded {uploaded} of {total} sheets. Check {failed} issues, including {duplicates} blocked duplicates, before approval.",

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
    smsConsentLabel: "Participant ticked SMS consent on the paper sheet.",
    whatsappConsentLabel: "Participant ticked WhatsApp consent on the paper sheet.",
    noCommunicationsLabel: "Participant declined all ongoing communications on the paper sheet.",
    collectorAttestedTitle: "Collector attested:",
    collectorAttestedSummary: "Paper consent {paper}; SMS {sms}; WhatsApp {whatsapp}; declined all communications {none}.",
    collectorNoteLabel: "Collector note",
    applyCollectorAttestation: "Copy collector attestation into my confirmation",
    attestationNotAuthoritative: "This is the collector's statement only. Check the original sheet; your confirmation decides.",
    yes: "Yes",
    parkAction: "Park as incomplete (keep evidence)",
    parkReasonLabel: "Why is it incomplete?",
    resumeAction: "Resume (back to review queue)",
    incompleteView: "Incomplete records",
    claimNext: "Claim my next batch",
    releaseClaims: "Release my claims",
    showFullQueue: "Show full queue",
    claimedHint: "Showing only the rows you claimed. Others cannot receive them while your claim is active.",
    reasonMissingName: "Name missing",
    reasonMissingMobile: "Mobile number missing",
    reasonInvalidMobile: "Mobile number invalid",
    reasonIllegible: "Illegible",
    reasonMissingGeography: "Area missing",
    reasonOther: "Other",
    no: "No",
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
    saveDocuments: "दस्तावेज़ अपलोड कर सहेजें",
    extractSignatures: "दस्तावेज़ अपलोड कर हस्ताक्षर निकालें",
    extractStored: "हस्ताक्षर निकालें",
    storageFailed: "स्टोरेज की पुष्टि नहीं हो सकी। कृपया पुनः प्रयास करें।",
    extractionFailed: "हस्ताक्षर निकालने का अनुरोध नहीं हो सका।",
    extractionAdmitted: "हस्ताक्षर निष्कर्षण के लिए स्वीकार किया गया।",
    extractionExisting: "यह दस्तावेज़ पहले ही निष्कर्षण में जा चुका है; इसकी प्रोसेसिंग स्थिति देखें।",
    extractionDeferred: "दस्तावेज़ सहेजा गया; निष्कर्षण स्थगित है। {seconds} सेकंड बाद पुनः प्रयास करें।",
    savedWithoutOcr: "दस्तावेज़ OCR के बिना सहेजे गए।",
    incompleteUpload: "बैच अधूरा है। {total} में से {uploaded} पन्ने अपलोड हुए। स्वीकृति से पहले {failed} समस्याएँ जाँचें, जिनमें {duplicates} रोके गए डुप्लिकेट शामिल हैं।",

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
    smsConsentLabel: "प्रतिभागी ने कागज शीट पर SMS की सहमति दी है।",
    whatsappConsentLabel: "प्रतिभागी ने कागज शीट पर WhatsApp की सहमति दी है।",
    noCommunicationsLabel: "प्रतिभागी ने कागज शीट पर सभी आगामी संदेशों से मना किया है।",
    collectorAttestedTitle: "संग्राहक का प्रमाणन:",
    collectorAttestedSummary: "कागज सहमति {paper}; SMS {sms}; WhatsApp {whatsapp}; सभी संचार अस्वीकार {none}।",
    collectorNoteLabel: "संग्राहक का नोट",
    applyCollectorAttestation: "संग्राहक का प्रमाणन मेरी पुष्टि में कॉपी करें",
    attestationNotAuthoritative: "यह केवल संग्राहक का कथन है। मूल शीट देखें; अंतिम निर्णय आपकी पुष्टि का है।",
    yes: "हाँ",
    parkAction: "अधूरा रखें (साक्ष्य सुरक्षित)",
    parkReasonLabel: "यह अधूरा क्यों है?",
    resumeAction: "फिर शुरू करें (समीक्षा कतार में वापस)",
    incompleteView: "अधूरे रिकॉर्ड",
    claimNext: "मेरा अगला बैच लें",
    releaseClaims: "मेरे दावे छोड़ें",
    showFullQueue: "पूरी कतार दिखाएँ",
    claimedHint: "केवल वे पंक्तियाँ जो आपने ली हैं। आपका दावा सक्रिय रहने तक वे किसी और को नहीं मिलेंगी।",
    reasonMissingName: "नाम नहीं है",
    reasonMissingMobile: "मोबाइल नंबर नहीं है",
    reasonInvalidMobile: "मोबाइल नंबर अमान्य",
    reasonIllegible: "पढ़ने योग्य नहीं",
    reasonMissingGeography: "क्षेत्र नहीं है",
    reasonOther: "अन्य",
    no: "नहीं",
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
    saveDocuments: "ଦସ୍ତାବିଜ୍ ଅପଲୋଡ୍ କରି ସାଇତନ୍ତୁ",
    extractSignatures: "ଦସ୍ତାବିଜ୍ ଅପଲୋଡ୍ କରି ହସ୍ତାକ୍ଷର ବାହାର କରନ୍ତୁ",
    extractStored: "ହସ୍ତାକ୍ଷର ବାହାର କରନ୍ତୁ",
    storageFailed: "ଷ୍ଟୋରେଜ୍ ନିଶ୍ଚିତ ହୋଇପାରିଲା ନାହିଁ। ଦୟାକରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।",
    extractionFailed: "ହସ୍ତାକ୍ଷର ବାହାର କରିବା ଅନୁରୋଧ ହୋଇପାରିଲା ନାହିଁ।",
    extractionAdmitted: "ହସ୍ତାକ୍ଷର ନିଷ୍କାସନ ପାଇଁ ଗ୍ରହଣ କରାଗଲା।",
    extractionExisting: "ଏହି ଦସ୍ତାବିଜ୍ ପୂର୍ବରୁ ନିଷ୍କାସନକୁ ଯାଇଛି; ଏହାର ପ୍ରକ୍ରିୟା ସ୍ଥିତି ଦେଖନ୍ତୁ।",
    extractionDeferred: "ଦସ୍ତାବିଜ୍ ସାଇତାଗଲା; ନିଷ୍କାସନ ସ୍ଥଗିତ ଅଛି। {seconds} ସେକେଣ୍ଡ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।",
    savedWithoutOcr: "ଦସ୍ତାବିଜ୍ OCR ବିନା ସାଇତାଗଲା।",
    incompleteUpload: "ବ୍ୟାଚ୍ ଅସମ୍ପୂର୍ଣ୍ଣ। {total}ରୁ {uploaded} ପୃଷ୍ଠା ଅପଲୋଡ୍ ହେଲା। ଅନୁମୋଦନ ପୂର୍ବରୁ ଅଟକାଯାଇଥିବା {duplicates} ନକଲ ସମେତ {failed}ଟି ସମସ୍ୟା ଯାଞ୍ଚ କରନ୍ତୁ।",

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
    smsConsentLabel: "ଅଂଶଗ୍ରହଣକାରୀ କାଗଜ ସିଟ୍‌ରେ SMS ସମ୍ମତି ଦେଇଛନ୍ତି।",
    whatsappConsentLabel: "ଅଂଶଗ୍ରହଣକାରୀ କାଗଜ ସିଟ୍‌ରେ WhatsApp ସମ୍ମତି ଦେଇଛନ୍ତି।",
    noCommunicationsLabel: "ଅଂଶଗ୍ରହଣକାରୀ କାଗଜ ସିଟ୍‌ରେ ସମସ୍ତ ଭବିଷ୍ୟତ ବାର୍ତ୍ତା ପ୍ରତ୍ୟାଖ୍ୟାନ କରିଛନ୍ତି।",
    collectorAttestedTitle: "ସଂଗ୍ରହକାରୀଙ୍କ ପ୍ରମାଣ:",
    collectorAttestedSummary: "କାଗଜ ସମ୍ମତି {paper}; SMS {sms}; WhatsApp {whatsapp}; ସମସ୍ତ ଯୋଗାଯୋଗ ଅସ୍ୱୀକାର {none}।",
    collectorNoteLabel: "ସଂଗ୍ରହକାରୀଙ୍କ ଟିପ୍ପଣୀ",
    applyCollectorAttestation: "ସଂଗ୍ରହକାରୀଙ୍କ ପ୍ରମାଣକୁ ମୋ ନିଶ୍ଚିତକରଣରେ ନକଲ କରନ୍ତୁ",
    attestationNotAuthoritative: "ଏହା କେବଳ ସଂଗ୍ରହକାରୀଙ୍କ ବିବୃତ୍ତି। ମୂଳ ସିଟ୍ ଦେଖନ୍ତୁ; ଆପଣଙ୍କ ନିଶ୍ଚିତକରଣ ଚୂଡ଼ାନ୍ତ।",
    yes: "ହଁ",
    parkAction: "ଅସମ୍ପୂର୍ଣ୍ଣ ଭାବେ ରଖନ୍ତୁ (ପ୍ରମାଣ ସୁରକ୍ଷିତ)",
    parkReasonLabel: "ଏହା କାହିଁକି ଅସମ୍ପୂର୍ଣ୍ଣ?",
    resumeAction: "ପୁନଃ ଆରମ୍ଭ (ସମୀକ୍ଷା ଧାଡ଼ିକୁ ଫେରାନ୍ତୁ)",
    incompleteView: "ଅସମ୍ପୂର୍ଣ୍ଣ ରେକର୍ଡ",
    claimNext: "ମୋର ପରବର୍ତ୍ତୀ ବ୍ୟାଚ୍ ନିଅନ୍ତୁ",
    releaseClaims: "ମୋ ଦାବି ଛାଡ଼ନ୍ତୁ",
    showFullQueue: "ସମ୍ପୂର୍ଣ୍ଣ ଧାଡ଼ି ଦେଖାନ୍ତୁ",
    claimedHint: "କେବଳ ଆପଣ ନେଇଥିବା ଧାଡ଼ି। ଆପଣଙ୍କ ଦାବି ସକ୍ରିୟ ଥିବା ପର୍ଯ୍ୟନ୍ତ ଅନ୍ୟ କେହି ପାଇବେ ନାହିଁ।",
    reasonMissingName: "ନାମ ନାହିଁ",
    reasonMissingMobile: "ମୋବାଇଲ୍ ନମ୍ବର ନାହିଁ",
    reasonInvalidMobile: "ମୋବାଇଲ୍ ନମ୍ବର ଅବୈଧ",
    reasonIllegible: "ପଢ଼ିହେଉନାହିଁ",
    reasonMissingGeography: "କ୍ଷେତ୍ର ନାହିଁ",
    reasonOther: "ଅନ୍ୟ",
    no: "ନାହିଁ",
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
