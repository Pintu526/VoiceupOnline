// Hindi and Odia names for places and posts that lists keep under their English name. Only what is shown changes: the value that is
// saved, compared and sent to the server stays the English one.
type Names = Readonly<Record<string, readonly [hi: string, or: string]>>;
const states: Names = {
  "Andhra Pradesh": ["आंध्र प्रदेश", "ଆନ୍ଧ୍ର ପ୍ରଦେଶ"], "Arunachal Pradesh": ["अरुणाचल प्रदेश", "ଅରୁଣାଚଳ ପ୍ରଦେଶ"], "Assam": ["असम", "ଆସାମ"], "Bihar": ["बिहार", "ବିହାର"],
  "Chhattisgarh": ["छत्तीसगढ़", "ଛତିଶଗଡ଼"], "Goa": ["गोवा", "ଗୋଆ"], "Gujarat": ["गुजरात", "ଗୁଜରାଟ"], "Haryana": ["हरियाणा", "ହରିୟାଣା"],
  "Himachal Pradesh": ["हिमाचल प्रदेश", "ହିମାଚଳ ପ୍ରଦେଶ"], "Jharkhand": ["झारखंड", "ଝାଡ଼ଖଣ୍ଡ"], "Karnataka": ["कर्नाटक", "କର୍ଣ୍ଣାଟକ"], "Kerala": ["केरल", "କେରଳ"],
  "Madhya Pradesh": ["मध्य प्रदेश", "ମଧ୍ୟ ପ୍ରଦେଶ"], "Maharashtra": ["महाराष्ट्र", "ମହାରାଷ୍ଟ୍ର"], "Manipur": ["मणिपुर", "ମଣିପୁର"], "Meghalaya": ["मेघालय", "ମେଘାଳୟ"],
  "Mizoram": ["मिज़ोरम", "ମିଜୋରାମ"], "Nagaland": ["नागालैंड", "ନାଗାଲାଣ୍ଡ"], "Odisha": ["ओडिशा", "ଓଡ଼ିଶା"], "Punjab": ["पंजाब", "ପଞ୍ଜାବ"],
  "Rajasthan": ["राजस्थान", "ରାଜସ୍ଥାନ"], "Sikkim": ["सिक्किम", "ସିକ୍କିମ"], "Tamil Nadu": ["तमिलनाडु", "ତାମିଲନାଡୁ"], "Telangana": ["तेलंगाना", "ତେଲେଙ୍ଗାନା"],
  "Tripura": ["त्रिपुरा", "ତ୍ରିପୁରା"], "Uttar Pradesh": ["उत्तर प्रदेश", "ଉତ୍ତର ପ୍ରଦେଶ"], "Uttarakhand": ["उत्तराखंड", "ଉତ୍ତରାଖଣ୍ଡ"], "West Bengal": ["पश्चिम बंगाल", "ପଶ୍ଚିମବଙ୍ଗ"],
  "Andaman and Nicobar Islands": ["अंडमान और निकोबार द्वीप समूह", "ଆଣ୍ଡାମାନ ଓ ନିକୋବର ଦ୍ୱୀପପୁଞ୍ଜ"], "Chandigarh": ["चंडीगढ़", "ଚଣ୍ଡୀଗଡ଼"],
  "Dadra and Nagar Haveli and Daman and Diu": ["दादरा और नगर हवेली और दमन और दीव", "ଦାଦ୍ରା ଓ ନଗର ହାବେଳୀ ଏବଂ ଦମନ ଓ ଦିଉ"], "Delhi": ["दिल्ली", "ଦିଲ୍ଲୀ"],
  "Jammu and Kashmir": ["जम्मू और कश्मीर", "ଜମ୍ମୁ ଓ କାଶ୍ମୀର"], "Ladakh": ["लद्दाख", "ଲଦାଖ"], "Lakshadweep": ["लक्षद्वीप", "ଲାକ୍ଷାଦ୍ୱୀପ"], "Puducherry": ["पुदुचेरी", "ପୁଡୁଚେରୀ"]
};
const posts: Names = {
  "President": ["राष्ट्रपति", "ରାଷ୍ଟ୍ରପତି"], "Vice President": ["उपराष्ट्रपति", "ଉପରାଷ୍ଟ୍ରପତି"], "Prime Minister": ["प्रधानमंत्री", "ପ୍ରଧାନମନ୍ତ୍ରୀ"],
  "Cabinet Minister": ["कैबिनेट मंत्री", "କ୍ୟାବିନେଟ୍ ମନ୍ତ୍ରୀ"], "Minister of State": ["राज्य मंत्री", "ରାଷ୍ଟ୍ର ମନ୍ତ୍ରୀ"], "Secretary": ["सचिव", "ସଚିବ"], "Governor": ["राज्यपाल", "ରାଜ୍ୟପାଳ"],
  "Chief Minister": ["मुख्यमंत्री", "ମୁଖ୍ୟମନ୍ତ୍ରୀ"], "Chief Secretary": ["मुख्य सचिव", "ମୁଖ୍ୟ ଶାସନ ସଚିବ"]
};
const places: Names = {
  "President Secretariat": ["राष्ट्रपति सचिवालय", "ରାଷ୍ଟ୍ରପତି ସଚିବାଳୟ"], "Council of Ministers": ["मंत्रिपरिषद", "ମନ୍ତ୍ରୀ ପରିଷଦ"], "Department Secretariat": ["विभाग सचिवालय", "ବିଭାଗୀୟ ସଚିବାଳୟ"], "Vice President Secretariat": ["उपराष्ट्रपति सचिवालय", "ଉପରାଷ୍ଟ୍ରପତି ସଚିବାଳୟ"], "Prime Minister Office": ["प्रधानमंत्री कार्यालय", "ପ୍ରଧାନମନ୍ତ୍ରୀ କାର୍ଯ୍ୟାଳୟ"],
  "Raj Bhavan": ["राजभवन", "ରାଜଭବନ"], "Chief Minister Office": ["मुख्यमंत्री कार्यालय", "ମୁଖ୍ୟମନ୍ତ୍ରୀଙ୍କ କାର୍ଯ୍ୟାଳୟ"], "State Secretariat": ["राज्य सचिवालय", "ରାଜ୍ୟ ସଚିବାଳୟ"]
};
const read = (table: Names) => (language: string, name: string) => language === "hi" ? table[name]?.[0] ?? name : language === "or" ? table[name]?.[1] ?? name : name;
export const stateName = read(states);
export const postName = read(posts);
export const officePlaceName = read(places);
