// Hindi and Odia names of Indian states, added to the shared geography's English ones so a description in any of the three is understood.
import type { Territory } from "../client.ts";
import type { Place } from "./interpret.ts";
const names: Record<string, string> = {
  odisha: "orissa|ओडिशा|उड़ीसा|ଓଡ଼ିଶା", bihar: "बिहार|ବିହାର", jharkhand: "झारखंड|ଝାଡ଼ଖଣ୍ଡ", chhattisgarh: "छत्तीसगढ़|ଛତିଶଗଡ଼", "west-bengal": "पश्चिम बंगाल|ପଶ୍ଚିମବଙ୍ଗ",
  "uttar-pradesh": "उत्तर प्रदेश|ଉତ୍ତର ପ୍ରଦେଶ", "madhya-pradesh": "मध्य प्रदेश|ମଧ୍ୟ ପ୍ରଦେଶ", maharashtra: "महाराष्ट्र|ମହାରାଷ୍ଟ୍ର", gujarat: "गुजरात|ଗୁଜରାଟ", rajasthan: "राजस्थान|ରାଜସ୍ଥାନ",
  "andhra-pradesh": "आंध्र प्रदेश|ଆନ୍ଧ୍ର ପ୍ରଦେଶ", telangana: "तेलंगाना|ତେଲେଙ୍ଗାନା", karnataka: "कर्नाटक|କର୍ଣ୍ଣାଟକ", "tamil-nadu": "तमिलनाडु|ତାମିଲନାଡ଼ୁ", kerala: "केरल|କେରଳ",
  punjab: "पंजाब|ପଞ୍ଜାବ", haryana: "हरियाणा|ହରିୟାଣା", delhi: "new delhi|दिल्ली|ଦିଲ୍ଲୀ", assam: "असम|ଆସାମ", uttarakhand: "उत्तराखंड|ଉତ୍ତରାଖଣ୍ଡ", "himachal-pradesh": "हिमाचल प्रदेश|ହିମାଚଳ ପ୍ରଦେଶ", goa: "गोवा|ଗୋଆ"
};
export const statePlaces = (states: readonly Pick<Territory, "id" | "name">[]): Place[] => states.map((s) => ({ id: s.id, names: [s.name, ...(names[s.id.replace(/^in-(?:state|ut)-/, "")] ?? "").split("|").filter(Boolean)] }));
