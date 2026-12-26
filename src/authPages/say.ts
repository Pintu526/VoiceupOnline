// The two small pages behind links in e-mails stand outside the application, so they carry their own words: [English, Hindi, Odia].
// Hindi and Odia need a native reader.
const words = {
  checkMail: ["Checking your link…", "आपका लिंक जाँचा जा रहा है…", "ଆପଣଙ୍କ ଲିଙ୍କ୍ ଯାଞ୍ଚ ହେଉଛି…"], checkHelp: ["This takes a moment.", "इसमें एक क्षण लगेगा।", "ଏଥିରେ ଅଳ୍ପ ସମୟ ଲାଗିବ।"],
  confirmed: ["Your e-mail address is confirmed", "आपका ईमेल पता पक्का हो गया", "ଆପଣଙ୍କ ଇମେଲ୍ ଠିକଣା ନିଶ୍ଚିତ ହେଲା"], confirmedHelp: ["You can sign in now.", "अब आप साइन इन कर सकते हैं।", "ଏବେ ଆପଣ ସାଇନ୍ ଇନ୍ କରିପାରିବେ।"], signIn: ["Sign in", "साइन इन करें", "ସାଇନ୍ ଇନ୍ କରନ୍ତୁ"],
  linkOver: ["This link does not work any more", "यह लिंक अब काम नहीं करता", "ଏହି ଲିଙ୍କ୍ ଆଉ କାମ କରୁନାହିଁ"], confirmOver: ["It was used already or is too old. Go to sign-in: if your address is not confirmed yet, you can have a new e-mail sent there.", "यह पहले इस्तेमाल हो चुका है या बहुत पुराना है। साइन इन पर जाएँ: पता पक्का न हो तो वहाँ से नया ईमेल मँगा सकते हैं।", "ଏହା ଆଗରୁ ବ୍ୟବହାର ହୋଇଛି କିମ୍ବା ବହୁତ ପୁରୁଣା। ସାଇନ୍ ଇନ୍‌କୁ ଯାଆନ୍ତୁ: ଠିକଣା ନିଶ୍ଚିତ ହୋଇନଥିଲେ ସେଠାରୁ ନୂଆ ଇମେଲ୍ ମଗାଇପାରିବେ।"],
  resetOver: ["It was used already or is too old. Your password was not changed. Go to sign-in and choose “Forgot password” for a new e-mail.", "यह पहले इस्तेमाल हो चुका है या बहुत पुराना है। आपका पासवर्ड नहीं बदला। साइन इन पर जाकर “पासवर्ड भूल गए” चुनें, नया ईमेल आएगा।", "ଏହା ଆଗରୁ ବ୍ୟବହାର ହୋଇଛି କିମ୍ବା ବହୁତ ପୁରୁଣା। ଆପଣଙ୍କ ପାସୱାର୍ଡ ବଦଳିନାହିଁ। ସାଇନ୍ ଇନ୍‌କୁ ଯାଇ “ପାସୱାର୍ଡ ଭୁଲିଗଲେ” ବାଛନ୍ତୁ, ନୂଆ ଇମେଲ୍ ଆସିବ।"], toSignIn: ["Go to sign-in", "साइन इन पर जाएँ", "ସାଇନ୍ ଇନ୍‌କୁ ଯାଆନ୍ତୁ"],
  useCode: ["Use the code from the e-mail", "ईमेल में आया कोड इस्तेमाल करें", "ଇମେଲ୍‌ର କୋଡ୍ ବ୍ୟବହାର କରନ୍ତୁ"], useCodeHelp: ["A new password is set with the code in the e-mail, not with this page. Go to sign-in, choose “Forgot password” and write the code there.", "नया पासवर्ड इस पन्ने से नहीं, ईमेल में आए कोड से बनता है। साइन इन पर जाएँ, “पासवर्ड भूल गए” चुनें और कोड लिखें।", "ନୂଆ ପାସୱାର୍ଡ ଏହି ପୃଷ୍ଠାରୁ ନୁହେଁ, ଇମେଲ୍‌ର କୋଡ୍ ଦ୍ୱାରା ତିଆରି ହୁଏ। ସାଇନ୍ ଇନ୍‌କୁ ଯାଆନ୍ତୁ, “ପାସୱାର୍ଡ ଭୁଲିଗଲେ” ବାଛନ୍ତୁ ଓ କୋଡ୍ ଲେଖନ୍ତୁ।"],
  choose: ["Choose a new password", "नया पासवर्ड चुनें", "ନୂଆ ପାସୱାର୍ଡ ବାଛନ୍ତୁ"], password: ["New password", "नया पासवर्ड", "ନୂଆ ପାସୱାର୍ଡ"], again: ["The same password again", "वही पासवर्ड फिर से", "ସେହି ପାସୱାର୍ଡ ପୁଣି ଥରେ"], length: ["At least 12 characters.", "कम से कम 12 अक्षर।", "ଅତି କମରେ 12 ଅକ୍ଷର।"], save: ["Save the password", "पासवर्ड सहेजें", "ପାସୱାର୍ଡ ସଞ୍ଚୟ କରନ୍ତୁ"], saving: ["Saving…", "सहेजा जा रहा है…", "ସଞ୍ଚୟ ହେଉଛି…"],
  differ: ["The two passwords are not the same.", "दोनों पासवर्ड एक जैसे नहीं हैं।", "ଦୁଇଟି ପାସୱାର୍ଡ ସମାନ ନୁହେଁ।"], failed: ["The password was not saved. Go to sign-in, choose “Forgot password” and try with a new e-mail.", "पासवर्ड सहेजा नहीं गया। साइन इन पर जाएँ, “पासवर्ड भूल गए” चुनें और नए ईमेल से कोशिश करें।", "ପାସୱାର୍ଡ ସଞ୍ଚୟ ହେଲା ନାହିଁ। ସାଇନ୍ ଇନ୍‌କୁ ଯାଆନ୍ତୁ, “ପାସୱାର୍ଡ ଭୁଲିଗଲେ” ବାଛନ୍ତୁ ଓ ନୂଆ ଇମେଲ୍‌ରେ ଚେଷ୍ଟା କରନ୍ତୁ।"], done: ["Your new password is saved", "आपका नया पासवर्ड सहेजा गया", "ଆପଣଙ୍କ ନୂଆ ପାସୱାର୍ଡ ସଞ୍ଚୟ ହେଲା"], doneHelp: ["Sign in with it now.", "अब इसी से साइन इन करें।", "ଏବେ ଏଥିରେ ସାଇନ୍ ଇନ୍ କରନ୍ତୁ।"],
} as const;
export type PageWord = keyof typeof words;
const key = "voiceup-language", known = ["en", "hi", "or"];
let language = "en";
export const say = (word: PageWord): string => words[word][known.indexOf(language)] ?? words[word][0];
function show() {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll<HTMLElement>("[data-say]")) element.textContent = say(element.dataset.say as PageWord);
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-language]")) button.setAttribute("aria-pressed", String(button.dataset.language === language));
}
/** The language chosen in VoiceUp, or else the one of the device. */
export function speak(): void {
  let chosen: string | null = null; try { chosen = localStorage.getItem(key); } catch { /* not kept here */ }
  language = [chosen, navigator.language?.slice(0, 2)].find((value) => value && known.includes(value)) ?? "en"; show();
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-language]")) button.addEventListener("click", () => { language = button.dataset.language ?? "en"; try { localStorage.setItem(key, language); } catch { /* only for now */ } show(); });
}
