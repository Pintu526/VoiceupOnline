// Presentation strings for the UX layer. Routes, access checks and data are unchanged.
// Hindi and Odia strings need native-speaker review before release.
export type CivicInkLanguage = "en" | "hi" | "or";

const copy = {
  skip: ["Skip to content", "मुख्य सामग्री पर जाएँ", "ମୁଖ୍ୟ ବିଷୟବସ୍ତୁକୁ ଯାଆନ୍ତୁ"],
  supporterSignIn: ["Supporter account", "समर्थक खाता", "ସମର୍ଥକ ଖାତା"],
  playCarousel: ["Resume slideshow", "स्लाइडशो फिर चलाएँ", "ସ୍ଲାଇଡ୍‌ଶୋ ପୁଣି ଚଲାନ୍ତୁ"],
  pauseCarousel: ["Pause slideshow", "स्लाइडशो रोकें", "ସ୍ଲାଇଡ୍‌ଶୋ ବିରତ କରନ୍ତୁ"],
  campaignNameError: ["Enter a campaign name.", "अभियान का नाम दर्ज करें।", "ଅଭିଯାନର ନାମ ଲେଖନ୍ତୁ।"],
  campaignGoalError: ["Enter the campaign goal.", "अभियान का लक्ष्य दर्ज करें।", "ଅଭିଯାନର ଲକ୍ଷ୍ୟ ଲେଖନ୍ତୁ।"],
  businessNameError: ["Enter your name or your organisation’s name.", "अपना या अपने संगठन का नाम दर्ज करें।", "ନିଜ ନାମ କିମ୍ବା ସଂଗଠନର ନାମ ଲେଖନ୍ତୁ।"],
  mobileNumberError: ["Enter a valid mobile number.", "मान्य मोबाइल नंबर दर्ज करें।", "ଏକ ବୈଧ ମୋବାଇଲ୍ ନମ୍ବର ଲେଖନ୍ତୁ।"],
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
