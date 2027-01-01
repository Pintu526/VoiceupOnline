// Words that were written straight into a screen in English, with their Hindi and Odia. The English text is the key, so a screen reads
// the same as before in English, and a phrase that is missing here is still shown rather than lost.
import type { Phrases } from "./phraseTables/type.ts";
import { figures } from "./phraseTables/figures.ts";
import { messages } from "./phraseTables/messages.ts";
import { letters } from "./phraseTables/letters.ts";
import { money } from "./phraseTables/money.ts";
import { people } from "./phraseTables/people.ts";
import { reports } from "./phraseTables/reports.ts";
import { settings } from "./phraseTables/settings.ts";
import { team } from "./phraseTables/team.ts";
import { places } from "./phraseTables/places.ts";
import { studio } from "./phraseTables/studio.ts";
import { ownPlaces } from "./phraseTables/ownPlaces.ts";
import { wide1 } from "./phraseTables/wide1.ts";
import { wide2 } from "./phraseTables/wide2.ts";
import { legal } from "./phraseTables/legal.ts";
import { account } from "./phraseTables/account.ts";
import { invitationWords } from "../organise/words.ts";
import { told } from "./phraseTables/told.ts";
import { start } from "./phraseTables/start.ts";
import { proof } from "./phraseTables/proof.ts";
import { movementWords } from "../movement/words.ts";
const phrases: Phrases = {
  ...letters, ...figures, ...studio, ...ownPlaces, ...wide1, ...wide2, ...told, ...legal, ...movementWords, ...invitationWords, ...account, ...messages, ...money, ...proof, ...people, ...reports, ...settings, ...team, ...places, ...start,
  "Find by name, phone or place": ["नाम, फ़ोन या जगह से खोजें", "ନାମ, ଫୋନ୍ କିମ୍ବା ସ୍ଥାନରେ ଖୋଜନ୍ତୁ"],
  "Responsible department": ["ज़िम्मेदार विभाग", "ଦାୟିତ୍ୱରେ ଥିବା ବିଭାଗ"],
  "Choose a template to map department": ["विभाग जोड़ने के लिए टेम्पलेट चुनें", "ବିଭାଗ ଯୋଡ଼ିବାକୁ ଟେମ୍ପଲେଟ୍ ବାଛନ୍ତୁ"],
  "You can still create a campaign draft here. Complete your workspace details later in SaaS admin.": ["आप यहाँ अभियान का मसौदा बना सकते हैं। कार्यक्षेत्र का विवरण बाद में SaaS प्रशासन में पूरा करें।", "ଆପଣ ଏଠାରେ ଅଭିଯାନର ଚିଠା ତିଆରି କରିପାରିବେ। କାର୍ଯ୍ୟକ୍ଷେତ୍ରର ବିବରଣୀ ପରେ SaaS ପ୍ରଶାସନରେ ପୂରଣ କରନ୍ତୁ।"],
  "Remove from favorites": ["पसंदीदा से हटाएँ", "ପସନ୍ଦରୁ ହଟାନ୍ତୁ"], "Add to favorites": ["पसंदीदा में जोड़ें", "ପସନ୍ଦରେ ଯୋଡ଼ନ୍ତୁ"],
  "Slug required": ["वेब पता चाहिए", "ୱେବ୍ ଠିକଣା ଆବଶ୍ୟକ"],
  "Campaign Admin access": ["अभियान प्रशासक की पहुँच", "ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପ୍ରବେଶ"],
  "Assigning...": ["सौंपा जा रहा है…", "ଦିଆଯାଉଛି…"], "Assign / Invite Campaign Admin": ["अभियान प्रशासक चुनें या बुलाएँ", "ଅଭିଯାନ ପ୍ରଶାସକ ବାଛନ୍ତୁ କିମ୍ବା ଡାକନ୍ତୁ"],
  "Assign an existing account or invite a new administrator. Existing credentials remain unchanged. New administrators must complete secure account verification before signing in.": ["किसी मौजूदा खाते को चुनें या नए प्रशासक को बुलाएँ। मौजूदा पासवर्ड नहीं बदलता। नए प्रशासक को साइन इन से पहले अपना खाता सत्यापित करना होगा।", "ଥିବା ଖାତା ବାଛନ୍ତୁ କିମ୍ବା ନୂଆ ପ୍ରଶାସକଙ୍କୁ ଡାକନ୍ତୁ। ଥିବା ପାସୱାର୍ଡ ବଦଳେ ନାହିଁ। ନୂଆ ପ୍ରଶାସକ ସାଇନ୍ ଇନ୍ ପୂର୍ବରୁ ନିଜ ଖାତା ଯାଞ୍ଚ କରିବେ।"],
  "Official canonical campaign location": ["अभियान का आधिकारिक स्थान", "ଅଭିଯାନର ସରକାରୀ ସ୍ଥାନ"],
  "Further restrict public signatures to the selected campaign geography for a local cause.": ["स्थानीय मुद्दे के लिए हस्ताक्षर केवल चुने हुए क्षेत्र तक सीमित करें।", "ସ୍ଥାନୀୟ ପ୍ରସଙ୍ଗ ପାଇଁ ଦସ୍ତଖତ କେବଳ ବଛା ଅଞ୍ଚଳ ପର୍ଯ୍ୟନ୍ତ ସୀମିତ କରନ୍ତୁ।"],
  "Recommendations are generated from the selected template and Location Governance. Select an uploaded authority when available, or use a recommendation as a routing hint.": ["सुझाव चुने हुए टेम्पलेट और स्थान के नियमों से बनते हैं। अपलोड किया हुआ प्राधिकारी हो तो उसे चुनें, नहीं तो सुझाव को संकेत की तरह लें।", "ବଛା ଟେମ୍ପଲେଟ୍ ଓ ସ୍ଥାନ ନିୟମରୁ ପରାମର୍ଶ ଆସେ। ଅପଲୋଡ୍ ହୋଇଥିବା କର୍ତ୍ତୃପକ୍ଷ ଥିଲେ ତାହା ବାଛନ୍ତୁ, ନଥିଲେ ପରାମର୍ଶକୁ ସୂଚନା ଭାବେ ନିଅନ୍ତୁ।"],
  "Add manually": ["ख़ुद जोड़ें", "ନିଜେ ଯୋଡ଼ନ୍ତୁ"], "Priority": ["प्राथमिकता", "ପ୍ରାଥମିକତା"], "Uploaded match found": ["अपलोड सूची में मिला", "ଅପଲୋଡ୍ ତାଲିକାରେ ମିଳିଲା"], "Directory profile": ["निर्देशिका से", "ନିର୍ଦ୍ଦେଶିକାରୁ"],
  "Accept": ["स्वीकार करें", "ଗ୍ରହଣ କରନ୍ତୁ"], "Remove secondary": ["दूसरे से हटाएँ", "ଦ୍ୱିତୀୟରୁ ହଟାନ୍ତୁ"], "Secondary": ["दूसरा", "ଦ୍ୱିତୀୟ"], "Remove CC": ["प्रतिलिपि हटाएँ", "ପ୍ରତିଲିପି ହଟାନ୍ତୁ"], "CC": ["प्रतिलिपि", "ପ୍ରତିଲିପି"],
  "No exact directory routing rule is defined yet. Use search below or add an authority manually.": ["इसके लिए अभी कोई सटीक नियम नहीं है। नीचे खोजें या प्राधिकारी ख़ुद जोड़ें।", "ଏଥିପାଇଁ ଏପର୍ଯ୍ୟନ୍ତ ସଠିକ୍ ନିୟମ ନାହିଁ। ତଳେ ଖୋଜନ୍ତୁ କିମ୍ବା କର୍ତ୍ତୃପକ୍ଷ ନିଜେ ଯୋଡ଼ନ୍ତୁ।"],
  "Choose a campaign template first to get automatic authority recommendations.": ["अपने-आप सुझाव पाने के लिए पहले अभियान का टेम्पलेट चुनें।", "ସ୍ୱୟଂଚାଳିତ ପରାମର୍ଶ ପାଇଁ ପ୍ରଥମେ ଅଭିଯାନ ଟେମ୍ପଲେଟ୍ ବାଛନ୍ତୁ।"],
  "Remove authority favorite": ["पसंदीदा प्राधिकारी से हटाएँ", "ପସନ୍ଦର କର୍ତ୍ତୃପକ୍ଷରୁ ହଟାନ୍ତୁ"], "Favorite authority": ["पसंदीदा प्राधिकारी बनाएँ", "ପସନ୍ଦର କର୍ତ୍ତୃପକ୍ଷ କରନ୍ତୁ"],
  "Email": ["ईमेल", "ଇମେଲ୍"], "Phone": ["फ़ोन", "ଫୋନ୍"], "Office address": ["कार्यालय का पता", "କାର୍ଯ୍ୟାଳୟ ଠିକଣା"], "Replace primary": ["मुख्य को बदलें", "ମୁଖ୍ୟକୁ ବଦଳାନ୍ତୁ"], "Loading authority directory...": ["प्राधिकारी सूची खुल रही है…", "କର୍ତ୍ତୃପକ୍ଷ ତାଲିକା ଖୋଲୁଛି…"], "Default authority routing": ["सामान्य प्राधिकारी", "ସାଧାରଣ କର୍ତ୍ତୃପକ୍ଷ"],
  "Choose location CSV": ["स्थान की CSV चुनें", "ସ୍ଥାନ CSV ବାଛନ୍ତୁ"], "No file selected": ["कोई फ़ाइल नहीं चुनी गई", "କୌଣସି ଫାଇଲ୍ ବଛାଯାଇନାହିଁ"], "Upload location CSV": ["स्थान की CSV अपलोड करें", "ସ୍ଥାନ CSV ଅପଲୋଡ୍ କରନ୍ତୁ"], "Choose authority CSV": ["प्राधिकारी की CSV चुनें", "କର୍ତ୍ତୃପକ୍ଷ CSV ବାଛନ୍ତୁ"], "Upload authority CSV": ["प्राधिकारी की CSV अपलोड करें", "କର୍ତ୍ତୃପକ୍ଷ CSV ଅପଲୋଡ୍ କରନ୍ତୁ"],
  "Location CSV: country,state,district,block,panchayat,pin/postalCode. Authority CSV: level,state,district,position,name,address,email,phone.": ["स्थान CSV के स्तंभ: country,state,district,block,panchayat,pin/postalCode. प्राधिकारी CSV के स्तंभ: level,state,district,position,name,address,email,phone.", "ସ୍ଥାନ CSV ର ସ୍ତମ୍ଭ: country,state,district,block,panchayat,pin/postalCode. କର୍ତ୍ତୃପକ୍ଷ CSV ର ସ୍ତମ୍ଭ: level,state,district,position,name,address,email,phone."],
  "Recommended size: 1600 x 900 px. Use a clear landscape image with important content near the selected focus point.": ["सुझाया आकार: 1600 x 900 px। साफ़, चौड़ी तस्वीर लें और ज़रूरी हिस्सा चुने हुए बिंदु के पास रखें।", "ପରାମର୍ଶିତ ଆକାର: 1600 x 900 px। ସ୍ପଷ୍ଟ, ଚଉଡ଼ା ଛବି ନିଅନ୍ତୁ ଓ ମୁଖ୍ୟ ଅଂଶ ବଛା ବିନ୍ଦୁ ପାଖରେ ରଖନ୍ତୁ।"],
  "Select the signer details that must be required. Unselected fields remain optional on the public form.": ["चुनें कि हस्ताक्षर करने वाले से क्या ज़रूर पूछना है। बाकी बातें फ़ॉर्म पर वैकल्पिक रहती हैं।", "ଦସ୍ତଖତକାରୀଙ୍କଠାରୁ କଣ ନିଶ୍ଚୟ ପଚାରିବେ ବାଛନ୍ତୁ। ଅନ୍ୟ ସବୁ ଫର୍ମରେ ଇଚ୍ଛାଧୀନ ରୁହେ।"],
  "Screen verification": ["स्क्रीन पर सत्यापन", "ସ୍କ୍ରିନରେ ଯାଞ୍ଚ"],
  "Screen verification does not verify mobile number ownership. Default: OFF. SMS verification is configured separately.": ["स्क्रीन पर सत्यापन से यह साबित नहीं होता कि मोबाइल नंबर उसी व्यक्ति का है। सामान्यतः बंद। SMS सत्यापन अलग से तय होता है।", "ସ୍କ୍ରିନ ଯାଞ୍ଚ ମୋବାଇଲ୍ ନମ୍ବର ସେହି ବ୍ୟକ୍ତିଙ୍କର ବୋଲି ପ୍ରମାଣ କରେ ନାହିଁ। ସାଧାରଣତଃ ବନ୍ଦ। SMS ଯାଞ୍ଚ ଅଲଗା ସ୍ଥିର ହୁଏ।"],
  "Requires a configured SMS provider. The existing on-screen verification remains unchanged while its development flag is enabled.": ["इसके लिए SMS सेवा जुड़ी होनी चाहिए। स्क्रीन पर सत्यापन जैसा है वैसा रहता है।", "ଏଥିପାଇଁ SMS ସେବା ଯୋଡ଼ା ଥିବା ଦରକାର। ସ୍କ୍ରିନ ଯାଞ୍ଚ ଯେମିତି ଅଛି ସେମିତି ରୁହେ।"],
  "Enable donation/support contribution option on public campaign page": ["अभियान के पेज पर सहयोग राशि का विकल्प दिखाएँ", "ଅଭିଯାନ ପୃଷ୍ଠାରେ ସହଯୋଗ ରାଶିର ବିକଳ୍ପ ଦେଖାନ୍ତୁ"],
  "Donation caption": ["सहयोग का शीर्षक", "ସହଯୋଗର ଶୀର୍ଷକ"], "Payment details": ["भुगतान का विवरण", "ଦେୟ ବିବରଣୀ"], "Bank account, Razorpay link, instructions, etc.": ["बैंक खाता, Razorpay लिंक, निर्देश आदि", "ବ୍ୟାଙ୍କ ଖାତା, Razorpay ଲିଙ୍କ୍, ନିର୍ଦ୍ଦେଶ ଇତ୍ୟାଦି"],
  "Allow one-time donation": ["एक बार का सहयोग लें", "ଥରେ ମାତ୍ର ସହଯୋଗ ନିଅନ୍ତୁ"], "Allow recurring donation pledge": ["नियमित सहयोग का वादा लें", "ନିୟମିତ ସହଯୋଗ ପ୍ରତିଶ୍ରୁତି ନିଅନ୍ତୁ"], "Upload UPI QR image": ["UPI QR की तस्वीर अपलोड करें", "UPI QR ଛବି ଅପଲୋଡ୍ କରନ୍ତୁ"],
  "Recommended banner size is 1600 x 900 px. Keep faces, roads, signs, or petition text near the selected focus point so mobile crops stay useful.": ["बैनर का सुझाया आकार 1600 x 900 px है। चेहरे, सड़क या ज़रूरी शब्द चुने हुए बिंदु के पास रखें ताकि फ़ोन पर वे न कटें।", "ବ୍ୟାନର ପାଇଁ ପରାମର୍ଶିତ ଆକାର 1600 x 900 px। ମୁହଁ, ରାସ୍ତା କିମ୍ବା ଜରୁରୀ ଶବ୍ଦ ବଛା ବିନ୍ଦୁ ପାଖରେ ରଖନ୍ତୁ, ଯେପରି ଫୋନରେ କଟିବ ନାହିଁ।"],
  "SaaS admin campaign controls": ["SaaS प्रशासक के नियंत्रण", "SaaS ପ୍ରଶାସକଙ୍କ ନିୟନ୍ତ୍ରଣ"], "Lock publishing for campaign admin": ["अभियान प्रशासक के लिए प्रकाशन रोकें", "ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପାଇଁ ପ୍ରକାଶନ ବନ୍ଦ ରଖନ୍ତୁ"],
  "Untitled campaign": ["बिना नाम का अभियान", "ନାମହୀନ ଅଭିଯାନ"], "Add a campaign summary before publishing.": ["प्रकाशित करने से पहले अभियान का सारांश लिखें।", "ପ୍ରକାଶ ପୂର୍ବରୁ ଅଭିଯାନର ସାରାଂଶ ଲେଖନ୍ତୁ।"], "Add a campaign slug to generate links.": ["लिंक बनाने के लिए वेब पता लिखें।", "ଲିଙ୍କ୍ ପାଇଁ ୱେବ୍ ଠିକଣା ଲେଖନ୍ତୁ।"], "Campaign QR": ["अभियान का QR", "ଅଭିଯାନର QR"],
  "Lock target signatures for campaign admin": ["हस्ताक्षर का लक्ष्य अभियान प्रशासक के लिए बंद रखें", "ଦସ୍ତଖତ ଲକ୍ଷ୍ୟ ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପାଇଁ ବନ୍ଦ ରଖନ୍ତୁ"], "Lock campaign start/end dates for campaign admin": ["अभियान की तारीखें अभियान प्रशासक के लिए बंद रखें", "ଅଭିଯାନ ତାରିଖ ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପାଇଁ ବନ୍ଦ ରଖନ୍ତୁ"], "Lock authority settings for campaign admin": ["प्राधिकारी की सेटिंग अभियान प्रशासक के लिए बंद रखें", "କର୍ତ୍ତୃପକ୍ଷ ସେଟିଂ ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପାଇଁ ବନ୍ଦ ରଖନ୍ତୁ"], "Lock donation settings for campaign admin": ["सहयोग की सेटिंग अभियान प्रशासक के लिए बंद रखें", "ସହଯୋଗ ସେଟିଂ ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପାଇଁ ବନ୍ଦ ରଖନ୍ତୁ"], "Lock required signer fields for campaign admin": ["ज़रूरी जानकारी की सूची अभियान प्रशासक के लिए बंद रखें", "ଆବଶ୍ୟକ ତଥ୍ୟ ତାଲିକା ଅଭିଯାନ ପ୍ରଶାସକଙ୍କ ପାଇଁ ବନ୍ଦ ରଖନ୍ତୁ"],
  "Campaign signer limit": ["हस्ताक्षर की सीमा", "ଦସ୍ତଖତ ସୀମା"], "Campaign scan limit": ["स्कैन की सीमा", "ସ୍କାନ୍ ସୀମା"],
  "Complete or remove the existing New Authority entry before adding another.": ["दूसरा जोड़ने से पहले मौजूदा नई प्रविष्टि पूरी करें या हटाएँ।", "ଆଉ ଗୋଟିଏ ଯୋଡ଼ିବା ପୂର୍ବରୁ ଥିବା ନୂଆ ପ୍ରବିଷ୍ଟି ପୂରଣ କରନ୍ତୁ କିମ୍ବା ହଟାନ୍ତୁ।"],
  "No jurisdiction selected": ["कोई अधिकार क्षेत्र नहीं चुना गया", "କୌଣସି ଅଧିକାର କ୍ଷେତ୍ର ବଛାଯାଇନାହିଁ"], "Close jurisdiction picker": ["अधिकार क्षेत्र की सूची बंद करें", "ଅଧିକାର କ୍ଷେତ୍ର ତାଲିକା ବନ୍ଦ କରନ୍ତୁ"], "Select official jurisdiction": ["आधिकारिक अधिकार क्षेत्र चुनें", "ସରକାରୀ ଅଧିକାର କ୍ଷେତ୍ର ବାଛନ୍ତୁ"], "Remove authority": ["प्राधिकारी हटाएँ", "କର୍ତ୍ତୃପକ୍ଷ ହଟାନ୍ତୁ"], "Official authority jurisdiction": ["प्राधिकारी का आधिकारिक क्षेत्र", "କର୍ତ୍ତୃପକ୍ଷଙ୍କ ସରକାରୀ କ୍ଷେତ୍ର"], "Changes are not applied until you select Apply jurisdiction.": ["“अधिकार क्षेत्र लागू करें” चुनने तक बदलाव लागू नहीं होते।", "“ଅଧିକାର କ୍ଷେତ୍ର ଲାଗୁ କରନ୍ତୁ” ବାଛିବା ପର୍ଯ୍ୟନ୍ତ ପରିବର୍ତ୍ତନ ଲାଗୁ ହୁଏ ନାହିଁ।"], "Apply jurisdiction": ["अधिकार क्षेत्र लागू करें", "ଅଧିକାର କ୍ଷେତ୍ର ଲାଗୁ କରନ୍ତୁ"], "Cancel": ["रद्द करें", "ବାତିଲ୍ କରନ୍ତୁ"],
  "Authority name": ["प्राधिकारी का नाम", "କର୍ତ୍ତୃପକ୍ଷଙ୍କ ନାମ"], "Department": ["विभाग", "ବିଭାଗ"], "Position": ["पद", "ପଦବୀ"], "Address": ["पता", "ଠିକଣା"], "Level": ["स्तर", "ସ୍ତର"]
};
/** The phrase in the reader's language; the English itself where there is no translation yet. */
export const phrase = (language: string, english: string): string => {
  const pair = phrases[english]; return !pair ? english : language === "hi" ? pair[0] : language === "or" ? pair[1] : pair[2] ?? english;
};
export const knownPhrases = Object.keys(phrases);
/** For shared parts that know no language of their own: the language the page is set to. */
export const here = (english: string): string => phrase(typeof document === "undefined" ? "en" : document.documentElement.lang, english);

const patterns = Object.keys(told).filter((words) => words.includes("{}")).map((words) => ({ words, match: new RegExp(`^${words.split("{}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`) }));
/** For a message the program put together: the whole sentence, or a known pattern with its names and numbers filled in again. */
export const tell = (message: string): string => {
  if (!message) return message;
  if (phrases[message]) return here(message);
  for (const { words, match } of patterns) { const found = match.exec(message); if (found) { let at = 0; return here(words).replace(/\{\}/g, () => found[at += 1] ?? ""); } }
  return message;
};
