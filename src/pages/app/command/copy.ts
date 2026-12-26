// Words of the campaign's opening view. Hindi and Odia need a native reader before release.
import type { Language } from "../../../i18n/provider";
const words = {
  signatures: ["{n} signatures", "{n} हस्ताक्षर", "{n} ସ୍ୱାକ୍ଷର"],
  ofGoal: ["verified, of {n}", "सत्यापित, लक्ष्य {n}", "ଯାଞ୍ଚିତ, ଲକ୍ଷ୍ୟ {n}"],
  all: ["{n} signatures in all, {w} waiting for a check", "कुल {n} हस्ताक्षर, {w} की जाँच बाकी", "ମୋଟ {n} ଦସ୍ତଖତ, {w} ଯାଞ୍ଚ ବାକି"],
  met: ["The goal has been met.", "लक्ष्य पूरा हो गया है।", "ଲକ୍ଷ୍ୟ ପୂରଣ ହୋଇଛି।"],
  early: ["Forecast: at this pace you reach the goal on {d}, {n} days before the campaign ends.", "अनुमान: इस गति से आप {d} को लक्ष्य पूरा करेंगे, अभियान समाप्त होने से {n} दिन पहले।", "ଆକଳନ: ଏହି ଗତିରେ ଆପଣ {d} ରେ ଲକ୍ଷ୍ୟ ପୂରଣ କରିବେ, ଅଭିଯାନ ଶେଷ ହେବାର {n} ଦିନ ପୂର୍ବରୁ।"],
  late: ["Forecast: at this pace you finish with {n}. You need {r} a day to reach the goal.", "अनुमान: इस गति से अंत तक {n} हस्ताक्षर होंगे। लक्ष्य के लिए हर दिन {r} चाहिए।", "ଆକଳନ: ଏହି ଗତିରେ ଶେଷ ସୁଦ୍ଧା {n} ହେବ। ଲକ୍ଷ୍ୟ ପାଇଁ ଦିନକୁ {r} ଆବଶ୍ୟକ।"],
  tooEarly: ["A forecast appears after the first seven days.", "पहले सात दिनों के बाद अनुमान दिखेगा।", "ପ୍ରଥମ ସାତ ଦିନ ପରେ ଆକଳନ ଦେଖାଯିବ।"],
  noGoal: ["Set a goal and dates to see whether the campaign is on pace.", "गति देखने के लिए लक्ष्य और तिथियाँ तय करें।", "ଗତି ଜାଣିବା ପାଇଁ ଲକ୍ଷ୍ୟ ଏବଂ ତାରିଖ ସ୍ଥିର କରନ୍ତୁ।"],
  ended: ["The campaign dates have passed.", "अभियान की तिथियाँ बीत चुकी हैं।", "ଅଭିଯାନର ତାରିଖ ଶେଷ ହୋଇସାରିଛି।"],
  actual: ["Verified", "सत्यापित", "ଯାଞ୍ଚିତ"],
  needed: ["Even pace to the goal", "लक्ष्य तक समान गति", "ଲକ୍ଷ୍ୟ ପର୍ଯ୍ୟନ୍ତ ସମାନ ଗତି"],
  today: ["Today", "आज", "ଆଜି"],
  goal: ["Goal", "लक्ष्य", "ଲକ୍ଷ୍ୟ"],
  chart: ["Signatures day by day against the goal", "लक्ष्य के मुकाबले दिन-प्रतिदिन हस्ताक्षर", "ଲକ୍ଷ୍ୟ ତୁଳନାରେ ଦିନକୁ ଦିନ ସ୍ୱାକ୍ଷର"],
  attention: ["Needs you now", "अभी आपका ध्यान चाहिए", "ଏବେ ଆପଣଙ୍କ ଧ୍ୟାନ ଦରକାର"],
  clear: ["Nothing is waiting for you.", "आपके लिए कुछ लंबित नहीं है।", "ଆପଣଙ୍କ ପାଇଁ କିଛି ବାକି ନାହିଁ।"],
  first: ["First", "सबसे पहले", "ପ୍ରଥମେ"], soon: ["Soon", "जल्द", "ଶୀଘ୍ର"], later: ["Later", "बाद में", "ପରେ"],
  places: ["Where people are signing", "लोग कहाँ से हस्ताक्षर कर रहे हैं", "ଲୋକେ କେଉଁଠାରୁ ସ୍ୱାକ୍ଷର କରୁଛନ୍ତି"],
  placesNote: ["By the district each person gave", "हर व्यक्ति के बताए ज़िले के अनुसार", "ପ୍ରତ୍ୟେକଙ୍କ ଦେଇଥିବା ଜିଲ୍ଲା ଅନୁସାରେ"],
  noPlaces: ["No district has been given in this period.", "इस अवधि में कोई ज़िला नहीं बताया गया।", "ଏହି ଅବଧିରେ କୌଣସି ଜିଲ୍ଲା ଦିଆଯାଇନାହିଁ।"],
  others: ["{n} more districts", "{n} और ज़िले", "ଆଉ {n} ଜିଲ୍ଲା"],
  how: ["How they signed", "उन्होंने कैसे हस्ताक्षर किए", "ସେମାନେ କିପରି ସ୍ୱାକ୍ଷର କଲେ"],
  online: ["Online", "ऑनलाइन", "ଅନଲାଇନ୍"], field: ["Field team", "फ़ील्ड टीम", "କ୍ଷେତ୍ର ଦଳ"], scan: ["Paper sheets", "कागज़ी सूची", "କାଗଜ ତାଲିକା"],
  parts: ["The campaign, part by part", "अभियान, भाग दर भाग", "ଅଭିଯାନ, ଭାଗ ଭାଗ କରି"],
  part: ["Part", "भाग", "ଭାଗ"], now: ["Where it stands", "अभी की स्थिति", "ବର୍ତ୍ତମାନର ସ୍ଥିତି"],
  open: ["Open", "खोलें", "ଖୋଲନ୍ତୁ"], figures: ["All figures", "सभी आँकड़े", "ସମସ୍ତ ତଥ୍ୟ"],
  notHere: ["Not available in this workspace", "इस कार्यक्षेत्र में उपलब्ध नहीं", "ଏହି କାର୍ଯ୍ୟକ୍ଷେତ୍ରରେ ଉପଲବ୍ଧ ନାହିଁ"],
  map: ["Map", "मानचित्र", "ମାନଚିତ୍ର"], day: ["{n} signatures a day over the last 7 days", "पिछले 7 दिनों में {n} हस्ताक्षर प्रतिदिन", "ଗତ 7 ଦିନରେ ଦିନକୁ {n} ଦସ୍ତଖତ"],
  left: ["{n} days left", "{n} दिन बाकी", "{n} ଦିନ ବାକି"]
} as const;
export type CommandWord = keyof typeof words;
export const commandWord = (language: Language, key: CommandWord, values: Record<string, string | number> = {}) =>
  Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), words[key][language === "hi" ? 1 : language === "or" ? 2 : 0] as string);
