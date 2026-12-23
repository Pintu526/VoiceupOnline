// Presentation strings for the UX layer. Routes, access checks and data are unchanged.
// Hindi and Odia strings need native-speaker review before release.
export type CivicInkLanguage = "en" | "hi" | "or";

const copy = {
  skip: ["Skip to content", "मुख्य सामग्री पर जाएँ", "ମୁଖ୍ୟ ବିଷୟବସ୍ତୁକୁ ଯାଆନ୍ତୁ"],
  accountSignIn: ["VoiceUp account", "VoiceUp खाता", "VoiceUp ଖାତା"],
  pageNotFound: ["Page not found. You are now on the VoiceUp homepage.", "पृष्ठ नहीं मिला। आप अब VoiceUp के मुखपृष्ठ पर हैं।", "ପୃଷ୍ଠା ମିଳିଲା ନାହିଁ। ଆପଣ ବର୍ତ୍ତମାନ VoiceUp ମୁଖ୍ୟ ପୃଷ୍ଠାରେ ଅଛନ୍ତି।"],
  applicationNotFound: ["Application not found", "अनुप्रयोग नहीं मिला", "ଆପ୍ଲିକେସନ୍ ମିଳିଲା ନାହିଁ"],
  products: ["Products", "उत्पाद", "ଉତ୍ପାଦ"],
  plannedApplications: ["See planned applications and their availability.", "नियोजित ऐप और उनकी उपलब्धता देखें।", "ଯୋଜନାବଦ୍ଧ ଆପ୍ ଓ ସେଗୁଡ଼ିକର ଉପଲବ୍ଧତା ଦେଖନ୍ତୁ।"],
  playCarousel: ["Resume slideshow", "स्लाइडशो फिर चलाएँ", "ସ୍ଲାଇଡ୍‌ଶୋ ପୁଣି ଚଲାନ୍ତୁ"],
  pauseCarousel: ["Pause slideshow", "स्लाइडशो रोकें", "ସ୍ଲାଇଡ୍‌ଶୋ ବିରତ କରନ୍ତୁ"],
  campaignNameError: ["Enter a campaign name.", "अभियान का नाम दर्ज करें।", "ଅଭିଯାନର ନାମ ଲେଖନ୍ତୁ।"],
  campaignGoalError: ["Enter the campaign goal.", "अभियान का लक्ष्य दर्ज करें।", "ଅଭିଯାନର ଲକ୍ଷ୍ୟ ଲେଖନ୍ତୁ।"],
  businessNameError: ["Enter your name or your organisation’s name.", "अपना या अपने संगठन का नाम दर्ज करें।", "ନିଜ ନାମ କିମ୍ବା ସଂଗଠନର ନାମ ଲେଖନ୍ତୁ।"],
  mobileNumberError: ["Enter a valid mobile number.", "मान्य मोबाइल नंबर दर्ज करें।", "ଏକ ବୈଧ ମୋବାଇଲ୍ ନମ୍ବର ଲେଖନ୍ତୁ।"],
  loadingPolicy: ["Loading verification settings…", "सत्यापन सेटिंग्स लोड हो रही हैं…", "ଯାଞ୍ଚ ସେଟିଂସ୍ ଲୋଡ୍ ହେଉଛି…"],
  noVerificationChannel: ["Registration is temporarily unavailable. No verification channel is operational.", "पंजीकरण अस्थायी रूप से अनुपलब्ध है। कोई सत्यापन चैनल चालू नहीं है।", "ପଞ୍ଜୀକରଣ ଅସ୍ଥାୟୀ ଭାବରେ ଉପଲବ୍ଧ ନାହିଁ। କୌଣସି ଯାଞ୍ଚ ଚ୍ୟାନେଲ୍ ଚାଲୁ ନାହିଁ।"],
  chooseChannel: ["Choose verification channel", "सत्यापन माध्यम चुनें", "ଯାଞ୍ଚ ମାଧ୍ୟମ ବାଛନ୍ତୁ"],
  mobileOptional: ["Mobile number (optional)", "मोबाइल नंबर (वैकल्पिक)", "ମୋବାଇଲ୍ ନମ୍ବର (ବୈକଳ୍ପିକ)"],
  mobileRequired: ["Mobile number (required)", "मोबाइल नंबर (आवश्यक)", "ମୋବାଇଲ୍ ନମ୍ବର (ଆବଶ୍ୟକ)"],
  mobilePlaceholder: ["Country code and mobile number", "देश कोड और मोबाइल नंबर", "ଦେଶ କୋଡ୍ ଏବଂ ମୋବାଇଲ୍ ନମ୍ବର"],
  emailRequired: ["Email address (required)", "ईमेल पता (आवश्यक)", "ଇମେଲ୍ ଠିକଣା (ଆବଶ୍ୟକ)"],
  verifyEmailContinue: ["Verify email & continue", "ईमेल सत्यापित करें और आगे बढ़ें", "ଇମେଲ୍ ଯାଞ୍ଚ କରି ଆଗକୁ ବଢ଼ନ୍ତୁ"],
  verifyEmail: ["Verify account email", "खाते का ईमेल सत्यापित करें", "ଖାତା ଇମେଲ୍ ଯାଞ୍ଚ କରନ୍ତୁ"],
  verifyMobile: ["Verify mobile", "मोबाइल सत्यापित करें", "ମୋବାଇଲ୍ ଯାଞ୍ଚ କରନ୍ତୁ"],
  verifyWhatsapp: ["Verify WhatsApp", "WhatsApp सत्यापित करें", "WhatsApp ଯାଞ୍ଚ କରନ୍ତୁ"],
  verifyEmailHint: ["Verify your email to securely create or recover your campaign workspace.", "अपना अभियान कार्यक्षेत्र सुरक्षित रूप से बनाने या पुनः प्राप्त करने के लिए ईमेल सत्यापित करें।", "ଆପଣଙ୍କ ଅଭିଯାନ କାର୍ଯ୍ୟକ୍ଷେତ୍ର ସୁରକ୍ଷିତ ଭାବରେ ତିଆରି କିମ୍ବା ପୁନରୁଦ୍ଧାର କରିବାକୁ ଇମେଲ୍ ଯାଞ୍ଚ କରନ୍ତୁ।"],
  codeRequested: ["Code requested. Check your email and enter the 8-digit code below.", "कोड भेज दिया गया है। अपना ईमेल जांचें और नीचे 8 अंकों का कोड दर्ज करें।", "କୋଡ୍ ପଠାଯାଇଛି। ଆପଣଙ୍କ ଇମେଲ୍ ଦେଖନ୍ତୁ ଏବଂ ତଳେ 8 ଅଙ୍କର କୋଡ୍ ଲେଖନ୍ତୁ।"],
  requestEmailCode: ["Select Send code to request your 8-digit email verification code.", "8 अंकों का ईमेल सत्यापन कोड पाने के लिए कोड भेजें चुनें।", "8 ଅଙ୍କର ଇମେଲ୍ ଯାଞ୍ଚ କୋଡ୍ ପାଇଁ କୋଡ୍ ପଠାନ୍ତୁ ବାଛନ୍ତୁ।"],
  emailError: ["Enter a valid email to verify your account.", "खाता सत्यापित करने के लिए मान्य ईमेल दर्ज करें।", "ଖାତା ଯାଞ୍ଚ କରିବାକୁ ଏକ ବୈଧ ଇମେଲ୍ ଲେଖନ୍ତୁ।"]
} as const;

const shown = ["{n} capabilities shown", "{n} क्षमताएँ दिखाई गई हैं", "{n} ସାମର୍ଥ୍ୟ ଦେଖାଯାଉଛି"] as const;
const languageIndex = { en: 0, hi: 1, or: 2 } as const;

export function civicInkText(language: CivicInkLanguage, key: keyof typeof copy): string {
  return copy[key][languageIndex[language]];
}

export function civicInkCount(language: CivicInkLanguage, count: number): string {
  return shown[languageIndex[language]].replace("{n}", String(count));
}
