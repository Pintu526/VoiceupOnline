/**
 * C09-Antigravity isolated local test fixture:
 * "Declare Gau Mata as Rajya Mata of Odisha" — Gomata Seva Forum
 *
 * Strictly local and deterministic. Never writes to hosted environments,
 * never sends real OTPs or external communications, never uses real citizen PII.
 */

export const C09_GAUMATA_FIXTURE = Object.freeze({
  campaignName: "Declare Gau Mata as Rajya Mata of Odisha",
  campaignGoal:
    "A respectful statewide citizen petition by Gomata Seva Forum urging the Government of Odisha to enact legislation formally declaring Gau Mata as Rajya Mata of Odisha, strengthening gaushala support, protecting indigenous cattle breeds, and upholding cultural and ecological heritage across all 30 districts and 314 blocks.",
  organizationName: "Gomata Seva Forum",
  country: "India",
  state: "Odisha",
  proposedSlug: "odisha",
  supporterGoal: 1000000, // 10,00,000 (Ten lakh)
  activeParticipantGoals: Object.freeze([10000, 100000]), // 10,000 and 1,00,000
  trialLimits: Object.freeze({
    maxSignersAllowed: 100,
    maxScansAllowed: 10,
    messagesAllowed: 0
  }),
  testEmail: "gaumata-fixture@example.invalid",
  testMobile: "+919000000001",
  expectedWords: Object.freeze({
    1000000: {
      en: "10,00,000 — Ten lakh",
      hi: "10,00,000 — दस लाख",
      or: "10,00,000 — ଦଶ ଲକ୍ଷ"
    },
    100000: {
      en: "1,00,000 — One lakh",
      hi: "1,00,000 — एक लाख",
      or: "1,00,000 — ଏକ ଲକ୍ଷ"
    },
    10000: {
      en: "10,000 — Ten thousand",
      hi: "10,000 — दस हज़ार",
      or: "10,000 — ଦଶ ହଜାର"
    }
  }),
  expectedOdishaPrimaryOffices: Object.freeze([
    "od-chief-minister",
    "od-chief-secretary",
    "od-parliamentary-affairs-secretary",
    "od-fisheries-animal-resources-development-secretary",
    "od-law-secretary"
  ]),
  ambiguousBlocks: Object.freeze([
    { district: "Khordha", block: "Khordha", expectedMinCandidates: 2 },
    { district: "Cuttack", block: "Cuttack Sadar", expectedMinCandidates: 2 }
  ]),
  singleConstituencyBlocks: Object.freeze([
    { district: "Puri", block: "Pipili" }
  ]),
  documents: Object.freeze([
    { name: "Odisha_Gau_Mata_Appeal_EN.pdf", language: "en", maxBytes: 2 * 1024 * 1024 },
    { name: "Odisha_Gau_Mata_Appeal_HI.pdf", language: "hi", maxBytes: 2 * 1024 * 1024 },
    { name: "Odisha_Gau_Mata_Appeal_OR.pdf", language: "or", maxBytes: 2 * 1024 * 1024 }
  ]),
  samplePaperSigners: Object.freeze([
    {
      reviewItemId: "c09-paper-row-1",
      name: "Sample Supporter One",
      phone: "+919000001001",
      village: "Pipili",
      district: "Puri",
      state: "Odisha",
      collectorName: "Fixture Collector A",
      paperConsentRecorded: true
    },
    {
      reviewItemId: "c09-paper-row-2",
      name: "Sample Supporter Two",
      phone: "+919000001002",
      village: "Balakati",
      district: "Khordha",
      state: "Odisha",
      collectorName: "Fixture Collector A",
      paperConsentRecorded: true
    },
    {
      reviewItemId: "c09-paper-row-3",
      name: "Sample Supporter Duplicate Phone",
      phone: "9000001001",
      village: "Pipili",
      district: "Puri",
      state: "Odisha",
      collectorName: "Fixture Collector A",
      paperConsentRecorded: true
    }
  ])
});

export const C09_VIEWPORTS = Object.freeze([
  { width: 320, height: 568, group: "mobile" },
  { width: 360, height: 740, group: "mobile" },
  { width: 375, height: 667, group: "mobile" },
  { width: 390, height: 844, group: "mobile" },
  { width: 412, height: 915, group: "mobile" },
  { width: 480, height: 800, group: "mobile" },
  { width: 768, height: 1024, group: "tablet" },
  { width: 1024, height: 768, group: "tablet-landscape" },
  { width: 1280, height: 720, group: "desktop" },
  { width: 1440, height: 900, group: "desktop" },
  { width: 1920, height: 1080, group: "desktop" }
]);

export const C09_LOCALES = Object.freeze(["en", "hi", "or"]);
