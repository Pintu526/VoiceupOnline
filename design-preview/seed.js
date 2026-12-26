/* Synthetic demonstration records for the design preview. Nothing here is a real person, organisation or campaign result. */
const PREFIX = "voiceup-world-class-campaigns-v4";
export const SLUG = "safer-roads-for-every-school";
let s = 20261225;
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const pick = list => list[Math.floor(rnd() * list.length)];
const DAY = 86400000;
const PLACES = [
  ["Odisha", "Khordha", ["Bhubaneswar", "Jatni", "Begunia"], 9], ["Odisha", "Cuttack", ["Cuttack Sadar", "Choudwar", "Banki"], 6],
  ["Odisha", "Puri", ["Puri Sadar", "Pipili", "Nimapada"], 4], ["Odisha", "Ganjam", ["Chhatrapur", "Hinjilicut"], 4],
  ["Odisha", "Sambalpur", ["Kuchinda", "Rengali"], 2], ["Odisha", "Balasore", ["Remuna", "Soro"], 2],
  ["Odisha", "Koraput", ["Jeypore", "Semiliguda"], 1], ["West Bengal", "Howrah", ["Domjur"], 1], ["Chhattisgarh", "Raipur", ["Abhanpur"], 1]
];
const WEIGHTED = PLACES.flatMap(p => Array(p[3]).fill(p));
const FIRST = ["Anita", "Ravi", "Sasmita", "Prakash", "Lopa", "Bikash", "Meera", "Sanjay", "Itishree", "Manoj", "Farida", "Joseph", "Kavita", "Debu", "Nandini", "Arun", "Rehana", "Tapan", "Sujata", "Gopal"];
const LAST = ["Sample", "Demo", "Example", "Testcase", "Specimen"];
const COMMENTS = ["The crossing outside our school has no signal.", "My daughter walks this road every day.", "Please paint the zebra lines before the rains.", "", "", "", "Speed breakers are needed near the gate."];
const iso = ms => new Date(ms).toISOString();
const text = {
  en: { title: "Safer roads for every school", description: "Marked crossings, speed breakers and a traffic volunteer outside every school gate before the next term begins.",
    appealContent: "Every morning children cross busy roads to reach school. We ask the Transport Department to paint crossings, build speed breakers and post a trained volunteer at each school gate during opening and closing hours.\n\nThe work is small, the cost is known and the danger is daily. Add your name and we will carry this petition to the Department with a full list of the roads that need attention." },
  hi: { title: "हर स्कूल के लिए सुरक्षित सड़कें", description: "अगले सत्र से पहले हर स्कूल के गेट पर ज़ेब्रा क्रॉसिंग, स्पीड ब्रेकर और एक यातायात स्वयंसेवक।",
    appealContent: "हर सुबह बच्चे व्यस्त सड़कें पार करके स्कूल पहुँचते हैं। हम परिवहन विभाग से अनुरोध करते हैं कि हर स्कूल के पास क्रॉसिंग बनाई जाए, स्पीड ब्रेकर लगाए जाएँ और स्कूल खुलने तथा बंद होने के समय प्रशिक्षित स्वयंसेवक तैनात हों।" },
  or: { title: "ପ୍ରତ୍ୟେକ ବିଦ୍ୟାଳୟ ପାଇଁ ସୁରକ୍ଷିତ ରାସ୍ତା", description: "ଆଗାମୀ ଅଧ୍ୟୟନ ବର୍ଷ ପୂର୍ବରୁ ପ୍ରତି ବିଦ୍ୟାଳୟ ଫାଟକ ସାମ୍ନାରେ ଜେବ୍ରା କ୍ରସିଂ, ସ୍ପିଡ୍ ବ୍ରେକର ଏବଂ ଜଣେ ଟ୍ରାଫିକ୍ ସ୍ୱେଚ୍ଛାସେବୀ।",
    appealContent: "ପ୍ରତିଦିନ ସକାଳେ ପିଲାମାନେ ବ୍ୟସ୍ତ ରାସ୍ତା ପାର ହୋଇ ବିଦ୍ୟାଳୟ ଯାଆନ୍ତି। ଆମେ ପରିବହନ ବିଭାଗକୁ ଅନୁରୋଧ କରୁଛୁ ଯେ ପ୍ରତି ବିଦ୍ୟାଳୟ ନିକଟରେ କ୍ରସିଂ ଅଙ୍କନ କରାଯାଉ, ସ୍ପିଡ୍ ବ୍ରେକର ନିର୍ମାଣ ହେଉ ଏବଂ ତାଲିମପ୍ରାପ୍ତ ସ୍ୱେଚ୍ଛାସେବୀ ନିଯୁକ୍ତ ହୁଅନ୍ତୁ।" }
};
export function records(now = Date.now()) {
  s = 20261225;
  const org = {
    id: "org-design-preview", name: "Safe Streets Forum (sample)", plan: "Enterprise", subscriptionStatus: "Active", trialEndsAt: "",
    monthlySignatureLimit: 500000, monthlyScanLimit: 50000, monthlyMessageLimit: 250000, bonusSignatureCredits: 0, bonusScanCredits: 0, bonusMessageCredits: 0,
    customBranding: true, customDomain: "", ownerEmail: "owner@voiceup.local", billingEmail: "owner@voiceup.local", seats: 25, paymentReference: "",
    billingCadence: "enterprise_quote", campaignDurationDays: 0, supporterCountEstimate: 25000,
    enabledFeatureKeys: ["basic_templates", "advanced_templates", "public_signing", "basic_reports", "advanced_reports", "ai_copilot", "authority_intelligence", "field_collection", "communication_hub", "growth_engine", "movement_crm", "command_center", "bulk_import", "custom_branding", "multi_organization", "roles", "integrations", "custom_limits"],
    prepaidWalletEnabled: false, prepaidWalletMode: "online_payment", signaturePriceInr: 0, signatureWalletBalanceInr: 0, signaturePinPrefix: "SAMPLE"
  };
  const campaign = (id, slug, t, extra) => ({
    id, slug, title: t.title, category: "Transport", description: t.description, appealContent: t.appealContent,
    authorityTargetLevel: "state", authoritySelectionMode: "admin_enforced", selectedAuthorityId: "auth-1", geographyMode: "india_detailed", campaignScope: "state", country: "India",
    donationEnabled: false, donationLockedBySaas: false, donationCaption: "", donationUpiId: "", donationQrImage: "", donationPaymentDetails: "", donationAllowOneTime: false, donationAllowRecurring: false,
    state: "Odisha", district: "", block: "", panchayat: "", location: "Odisha", postalCode: "",
    startDate: iso(now - 46 * DAY).slice(0, 10), endDate: iso(now + 74 * DAY).slice(0, 10), goal: 1000, status: "Published",
    consentText: "I agree that my name and location may be shown to the Transport Department as part of this petition.",
    requiredFields: ["name", "phone", "state", "district"], requiredFieldsLockedBySaas: false, authorityLockedBySaas: false, publishingLockedBySaas: false, goalLockedBySaas: false, datesLockedBySaas: false,
    maxSignersAllowed: 0, maxScansAllowed: 0, shareUrl: `${location.origin}/c/${slug}`, adminUrl: `${location.origin}/admin/${slug}`, adminEmail: "campaign@voiceup.local", adminPasscode: "",
    adminProvisioningStatus: "provisioned", qrLabel: "Scan to sign", heroImage: "", heroImagePosition: "center center", heroImageZoom: 100, campaignVideoUrl: "",
    socialShareText: "I signed for safer roads outside every school.", thankYouMessage: "Thank you. Your signature has been added.", participantUpdateMessage: "{{campaign}} now has {{verified}} verified supporters.",
    signerLocationRestrictionLevel: "none", ...extra
  });
  const campaigns = [
    campaign("cmp-roads", SLUG, text.en, { localizedContent: { hi: text.hi, or: text.or } }),
    campaign("cmp-water", "clean-water-in-every-ward", { title: "Clean water in every ward", description: "Weekly water testing with results posted in public at each ward office.", appealContent: "Test the water every week and show the result where everyone can read it." }, { category: "Health", goal: 500, startDate: iso(now - 20 * DAY).slice(0, 10) }),
    campaign("cmp-library", "evening-library-hours", { title: "Evening library hours", description: "Keep the district library open until 9 pm for students who work in the day.", appealContent: "Students who work in the day need the library in the evening." }, { category: "Education", goal: 300, status: "Draft", startDate: iso(now + 6 * DAY).slice(0, 10) })
  ];
  const signers = [];
  const agreement = (source, i, supporterId, campaignId, recordedAt) => i % 17 === 0 ? { noOngoingCommunications: true }
    : source === "online" ? { consents: { campaignCommunication: { granted: i % 5 < 3, recordedAt, version: "sample", captureSource: "public_web", campaignId, supporterId } } }
    : { paperConsentRecorded: true, smsConsent: i % 3 === 0, whatsappConsent: i % 3 !== 1 };
  const add = (campaignId, count, days) => {
    for (let i = 0; i < count; i += 1) {
      const [state, district, blocks] = pick(WEIGHTED);
      const source = rnd() < 0.62 ? "online" : rnd() < 0.7 ? "field" : "scan";
      const roll = rnd();
      const status = roll < 0.88 ? "verified" : roll < 0.96 ? "pending" : "duplicate";
      const age = Math.pow(rnd(), 1.35) * days;
      const name = `${pick(FIRST)} ${pick(LAST)}`;
      const id = `${campaignId}-${String(i + 1).padStart(4, "0")}`;
      signers.push({
        id, campaignId, name, email: `person${signers.length + 1}@example.invalid`, phone: `90000${String(10000 + signers.length)}`, whatsappNumber: "", telegramHandle: "",
        otpVerified: status === "verified", verificationMethod: source === "online" ? "screen_otp" : "direct", selectedAuthorityId: "auth-1", selectedAuthorityName: "Transport Department (sample)",
        country: "India", state, district, block: pick(blocks), panchayat: "", address: "", postalCode: "", comment: pick(COMMENTS), source, status, signedAt: iso(now - age * DAY - 60000),
        referralCode: `S${1000 + signers.length}`, consentAccepted: true, ...agreement(source, i, id, campaignId, iso(now - age * DAY - 60000)), collectorName: source === "field" ? pick(["Field team A", "Field team B", "Field team C"]) : undefined
      });
    }
  };
  add("cmp-roads", 742, 45); add("cmp-water", 188, 19);
  const authorities = [["auth-1", "Transport Department (sample)", "Transport", "Secretary", "state", "Transport"], ["auth-2", "District Collector, Khordha (sample)", "District administration", "Collector", "district", "Any"], ["auth-3", "School and Mass Education (sample)", "Education", "Director", "state", "Education"]]
    .map(([id, name, department, position, level, category]) => ({ id, name, department, position, level, state: "Odisha", district: level === "district" ? "Khordha" : "", address: "Sample address", phone: "", category, locationKeyword: "", postalPrefix: "", email: `${id}@example.invalid`, submissionMethod: "Email", confidence: 90 }));
  const scanItems = Array.from({ length: 9 }, (_, i) => {
    const signer = { ...signers[i * 7], name: `${FIRST[i]} ${LAST[i % 5]}`, phone: i === 4 ? "" : i === 2 ? signers[14].phone : `91000${20000 + i}`, address: i % 2 ? "Sample village" : "" };
    return { id: `scan-${i + 1}`, campaignId: "cmp-roads", fileName: `sample-sheet-${1 + Math.floor(i / 3)}.jpg`, extractedText: `${signer.name}, ${signer.district}`, parsedSigner: signer, status: i < 6 ? "Needs review" : "Approved", createdAt: iso(now - (i + 1) * 3600000), sourceBatchId: `batch-${1 + Math.floor(i / 3)}`, collectorName: "Field team A", paperConsentRecorded: i % 4 !== 3 };
  });
  const auditLogs = [["campaign.published", "Published Safer roads for every school", 45], ["scan.batch_completed", "Reviewed sample sheet 1: 3 rows", 2], ["campaign.saved", "Updated the consent text", 1.2], ["campaign.created", "Created Evening library hours", 0.4], ["scan.approved", "Approved 3 paper signatures", 0.1]]
    .map(([action, description, days], i) => ({ id: `log-${i}`, action, actor: "owner@voiceup.local", campaignId: "cmp-roads", description, createdAt: iso(now - days * DAY) }));
  return { campaigns, signers, authorities, organization: org, "scan-items": scanItems, "audit-logs": auditLogs };
}
export function seed(now) {
  const data = records(now);
  for (const [suffix, value] of Object.entries(data)) {
    localStorage.setItem(`${PREFIX}-${suffix}::anonymous::local-preview`, JSON.stringify(value));
    for (const campaign of data.campaigns) sessionStorage.setItem(`${PREFIX}-${suffix}::public_campaign::${campaign.slug}`, JSON.stringify(value));
    for (const campaign of data.campaigns) sessionStorage.setItem(`${PREFIX}-${suffix}::campaign_admin::${campaign.slug}`, JSON.stringify(value));
  }
  sessionStorage.setItem("voiceup-platform-admin-session-v1", "owner@voiceup.local");
}
