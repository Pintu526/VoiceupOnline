// Words of the workspace frame. Hindi and Odia need a native reader before release.
import type { Language } from "../i18n/provider";
const words = {
  run: ["Run the campaign", "अभियान चलाएँ", "ଅଭିଯାନ ଚଲାନ୍ତୁ"],
  people: ["People and messages", "लोग और संदेश", "ଲୋକ ଏବଂ ବାର୍ତ୍ତା"],
  account: ["Records and settings", "रिकॉर्ड और सेटिंग्स", "ରେକର୍ଡ ଏବଂ ସେଟିଂସ୍"],
  more: ["More", "और", "ଅଧିକ"],
  change: ["Change campaign", "अभियान बदलें", "ଅଭିଯାନ ବଦଳାନ୍ତୁ"],
  publicPage: ["Public page", "सार्वजनिक पेज", "ସାର୍ବଜନୀନ ପୃଷ୍ଠା"],
  authorities: ["Authorities", "प्राधिकारी", "କର୍ତ୍ତୃପକ୍ଷ"],
  close: ["Close", "बंद करें", "ବନ୍ଦ କରନ୍ତୁ"]
} as const;
export const shellWord = (language: Language, key: keyof typeof words) => words[key][language === "hi" ? 1 : language === "or" ? 2 : 0];
