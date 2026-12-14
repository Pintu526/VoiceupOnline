import type { DocumentLanguagePack } from "./types.ts";

export const englishDocumentLanguagePack: DocumentLanguagePack = {
  code: "en",
  labels: {
    name: ["name", "full name", "applicant", "beneficiary", "person", "supporter"],
    mobile: ["mobile", "mobile number", "phone", "phone number", "contact", "contact number", "tel"],
    village: ["village", "village name", "gram", "gram panchayat", "panchayat", "ward", "locality", "address"],
    district: ["district", "dist", "district name", "city"],
    state: ["state", "state name"]
  },
  labelCorrections: {
    narne: "name",
    nane: "name",
    nanne: "name",
    moblle: "mobile",
    rnobile: "mobile",
    mobilc: "mobile",
    ph0ne: "phone",
    vilage: "village",
    villagc: "village",
    viilage: "village",
    distrlct: "district",
    distnct: "district",
    districf: "district",
    statc: "state",
    sfate: "state"
  }
};

export const hindiDocumentLanguagePack: DocumentLanguagePack = {
  code: "hi",
  labels: {
    name: ["नाम", "पूरा नाम", "आवेदक", "समर्थक", "व्यक्ति"],
    mobile: ["मोबाइल", "मोबाइल नंबर", "फ़ोन", "फोन", "संपर्क", "दूरभाष"],
    village: ["गाँव", "गांव", "ग्राम", "ग्राम पंचायत", "पंचायत", "वार्ड", "पता"],
    district: ["जिला", "जनपद", "शहर"],
    state: ["राज्य", "प्रदेश"]
  },
  labelCorrections: {
    "मोबाईल": "मोबाइल",
    "जिला़": "जिला",
    "गावं": "गांव"
  }
};

export const odiaDocumentLanguagePack: DocumentLanguagePack = {
  code: "or",
  labels: {
    name: ["ନାମ", "ପୂର୍ଣ୍ଣ ନାମ", "ଆବେଦନକାରୀ", "ସମର୍ଥକ"],
    mobile: ["ମୋବାଇଲ୍", "ମୋବାଇଲ", "ଫୋନ୍", "ଯୋଗାଯୋଗ"],
    village: ["ଗାଁ", "ଗ୍ରାମ", "ଗ୍ରାମ ପଞ୍ଚାୟତ", "ପଞ୍ଚାୟତ", "ୱାର୍ଡ", "ଠିକଣା"],
    district: ["ଜିଲ୍ଲା", "ସହର"],
    state: ["ରାଜ୍ୟ"]
  },
  labelCorrections: {
    "ମୋବାଇଲ ନମ୍ବର": "ମୋବାଇଲ୍",
    "ଜିଲା": "ଜିଲ୍ଲା"
  }
};

export type DocumentLanguageCode = "en" | "hi" | "or";

export const defaultDocumentLanguagePacks: readonly DocumentLanguagePack[] = [
  englishDocumentLanguagePack,
  hindiDocumentLanguagePack,
  odiaDocumentLanguagePack
];

export function createDocumentLanguageRegistry(
  extensions: Partial<Record<"hi" | "or", DocumentLanguagePack>> = {}
): Partial<Record<DocumentLanguageCode, DocumentLanguagePack>> {
  return {
    en: englishDocumentLanguagePack,
    hi: hindiDocumentLanguagePack,
    or: odiaDocumentLanguagePack,
    ...extensions
  };
}
