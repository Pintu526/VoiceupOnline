import type { OperationsAdvisorReport } from "./operationsAdvisor.ts";
import type { FieldCollectionActorAuthorization } from "./types.ts";

export type AssistantLanguage = "en" | "hi" | "or";

export type OperationalIntent =
  | "processed_today"
  | "largest_district_backlog"
  | "urgent_batches"
  | "estimated_completion_time"
  | "failed_and_duplicates"
  | "overall_status"
  | "unsupported";

export interface OperationalAssistantReply {
  intent: OperationalIntent;
  language: AssistantLanguage;
  answer: string;
  factsUsed: string[];
  dataProvenance: "measured_and_estimated" | "measured_only" | "unavailable";
}

/**
 * Detect multilingual intent across English, Hindi (Devanagari), and Odia queries.
 */
export function detectOperationalQueryIntent(query: string): {
  intent: OperationalIntent;
  language: AssistantLanguage;
} {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  const language: AssistantLanguage = /[\u0B00-\u0B7F]/.test(trimmed)
    ? "or"
    : /[\u0900-\u097F]/.test(trimmed)
      ? "hi"
      : "en";

  if (/(today|आज|ଆଜି|processed|प्रोसेस|ପ୍ରକ୍ରିୟାକରଣ|how many signatures|कितने हस्ताक्षर|କେତେ ଦସ୍ତଖତ)/i.test(lower)) {
    return { intent: "processed_today", language };
  }
  if (/(district|जिला|जिले|ଜିଲ୍ଲା|backlog|लंबित|ବାକି|largest|सबसे अधिक|ସର୍ବାଧିକ)/i.test(lower)) {
    return { intent: "largest_district_backlog", language };
  }
  if (/(urgent|तत्काल|ତୁରନ୍ତ|batch|बैच|ବ୍ୟାଚ୍|priority)/i.test(lower)) {
    return { intent: "urgent_batches", language };
  }
  if (/(how long|eta|remaining|time|कितना समय|कब तक|केତେ ସମୟ|ବାକି)/i.test(lower)) {
    return { intent: "estimated_completion_time", language };
  }
  if (/(fail|error|duplicate|विफल|डुप्लिकेट|ବିଫଳ|ନକଲ)/i.test(lower)) {
    return { intent: "failed_and_duplicates", language };
  }
  if (/(status|summary|progress|स्थिति|सारांश|ସ୍ଥିତି|ସାରାଂଶ)/i.test(lower)) {
    return { intent: "overall_status", language };
  }
  return { intent: "unsupported", language };
}

/**
 * C10: Natural Language Operations Assistant.
 * Uses deterministic multilingual intent mapping over strictly authorized campaign data.
 * Never fabricates statistics or leaks cross-campaign records.
 */
export function answerOperationalQuestion(
  query: string,
  authorization: FieldCollectionActorAuthorization | null,
  report: OperationsAdvisorReport,
  preferredLanguage?: AssistantLanguage
): OperationalAssistantReply {
  const detected = detectOperationalQueryIntent(query);
  const lang = preferredLanguage ?? detected.language;

  if (!authorization?.authorized) {
    const denied = {
      en: "Access denied: an active campaign operational assignment is required before querying campaign data.",
      hi: "पहुँच अस्वीकृत: अभियान डेटा देखने के लिए सक्रिय फील्ड कलेक्शन भूमिका आवश्यक है।",
      or: "ପ୍ରବେଶ ଅନୁମତି ନାହିଁ: ଅଭିଯାନ ତଥ୍ୟ ଦେଖିବା ପାଇଁ ସକ୍ରିୟ ଫିଲ୍ଡ କଲେକ୍ସନ ଭୂମିକା ଆବଶ୍ୟକ।"
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: denied[lang],
      factsUsed: [],
      dataProvenance: "unavailable"
    };
  }

  const m = report.measured;
  const est = report.calculatedEstimates;

  if (detected.intent === "processed_today") {
    const answers = {
      en: `[Measured] Today's processed rows in your authorized scope: ${m.todayProcessedRows}. Total approved participation: ${m.approvedParticipation} out of ${m.totalRowsDetected} detected rows.`,
      hi: `[मापा गया] आपके अधिकृत क्षेत्र में आज प्रोसेस हुई पंक्तियाँ: ${m.todayProcessedRows}। कुल स्वीकृत भागीदारी: ${m.totalRowsDetected} में से ${m.approvedParticipation}।`,
      or: `[ମାପ ହୋଇଥିବା] ଆପଣଙ୍କ ଅନୁମୋଦିତ କ୍ଷେତ୍ରରେ ଆଜି ପ୍ରକ୍ରିୟାକରଣ ହୋଇଥିବା ଧାଡ଼ି: ${m.todayProcessedRows}। ମୋଟ ${m.totalRowsDetected} ଧାଡ଼ିରୁ ${m.approvedParticipation} ଅନୁମୋଦିତ।`
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: answers[lang],
      factsUsed: [`todayProcessedRows=${m.todayProcessedRows}`, `approved=${m.approvedParticipation}`],
      dataProvenance: "measured_only"
    };
  }

  if (detected.intent === "largest_district_backlog") {
    const top = report.districtBacklog[0];
    if (!top) {
      const none = {
        en: "[Measured] No district backlog is currently present in your loaded authorized review queue (0 pending rows).",
        hi: "[मापा गया] वर्तमान लोड की गई समीक्षा कतार में किसी भी जिले में लंबित बैकलॉग नहीं है (0 लंबित पंक्तियाँ)।",
        or: "[ମାପ ହୋଇଥିବା] ବର୍ତ୍ତମାନ ଲୋଡ୍ ହୋଇଥିବା ସମୀକ୍ଷା କ୍ୟୁରେ କୌଣସି ଜିଲ୍ଲାରେ ବାକି ନାହିଁ (0 ବାକି ଧାଡ଼ି)।"
      };
      return {
        intent: detected.intent,
        language: lang,
        answer: none[lang],
        factsUsed: ["pendingReviewRows=0"],
        dataProvenance: "measured_only"
      };
    }
    const answers = {
      en: `[Measured] Largest pending district backlog: ${top.district} with ${top.pendingCount} pending row(s) in the loaded queue.`,
      hi: `[मापा गया] सबसे बड़ा लंबित जिला बैकलॉग: ${top.district} (${top.pendingCount} लंबित पंक्तियाँ)।`,
      or: `[ମାପ ହୋଇଥିବା] ସର୍ବାଧିକ ବାକି ଥିବା ଜିଲ୍ଲା: ${top.district} (${top.pendingCount} ବାକି ଧାଡ଼ି)।`
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: answers[lang],
      factsUsed: [`topDistrict=${top.district}`, `pendingCount=${top.pendingCount}`],
      dataProvenance: "measured_only"
    };
  }

  if (detected.intent === "urgent_batches") {
    if (!report.urgentBatchIds.length) {
      const none = {
        en: "[Measured] No urgent batches with failures or pending review backlog are flagged right now.",
        hi: "[मापा गया] अभी कोई तत्काल समीक्षा या विफलता वाला बैच चिह्नित नहीं है।",
        or: "[ମାପ ହୋଇଥିବା] ବର୍ତ୍ତମାନ କୌଣସି ତୁରନ୍ତ ସମୀକ୍ଷା କିମ୍ବା ବିଫଳ ବ୍ୟାଚ୍ ଚିହ୍ନିତ ହୋଇନାହିଁ।"
      };
      return {
        intent: detected.intent,
        language: lang,
        answer: none[lang],
        factsUsed: ["urgentBatches=0"],
        dataProvenance: "measured_only"
      };
    }
    const list = report.urgentBatchIds.map((id) => id.slice(0, 8)).join(", ");
    const answers = {
      en: `[Measured] Urgent batch(es) needing review or recovery: ${list} (${m.pendingReviewRows} pending row(s), ${m.failedJobsCount} failed job(s)).`,
      hi: `[मापा गया] तत्काल समीक्षा/रिकवरी वाले बैच: ${list} (${m.pendingReviewRows} लंबित पंक्तियाँ, ${m.failedJobsCount} विफल कार्य)।`,
      or: `[ମାପ ହୋଇଥିବା] ତୁରନ୍ତ ସମୀକ୍ଷା ଆବଶ୍ୟକ ବ୍ୟାଚ୍: ${list} (${m.pendingReviewRows} ବାକି ଧାଡ଼ି, ${m.failedJobsCount} ବିଫଳ କାମ)।`
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: answers[lang],
      factsUsed: [`urgentBatches=${list}`],
      dataProvenance: "measured_only"
    };
  }

  if (detected.intent === "estimated_completion_time") {
    const answers = {
      en: `[Calculated Estimate] ${est.etaStatusLabel}. Measured remaining backlog: ${m.pendingReviewRows} review row(s) and ${m.activeQueueDepth} queued OCR job(s).`,
      hi: `[गणना किया गया अनुमान] ${est.estimatedRemainingHours !== null ? `लगभग ${est.estimatedRemainingHours} घंटे` : "अनुमान उपलब्ध नहीं (पर्याप्त पूर्ण इतिहास नहीं)"}। शेष लंबित: ${m.pendingReviewRows} समीक्षा पंक्तियाँ, ${m.activeQueueDepth} कतारबद्ध कार्य।`,
      or: `[ଗଣନା କରାଯାଇଥିବା ଆକଳନ] ${est.estimatedRemainingHours !== null ? `ପ୍ରାୟ ${est.estimatedRemainingHours} ଘଣ୍ଟା` : "ଆକଳନ ଉପଲବ୍ଧ ନାହିଁ (ପର୍ଯ୍ୟାପ୍ତ ସମ୍ପୂର୍ଣ୍ଣ ତଥ୍ୟ ନାହିଁ)"}। ବାକି: ${m.pendingReviewRows} ସମୀକ୍ଷା ଧାଡ଼ି, ${m.activeQueueDepth} କ୍ୟୁ କାମ।`
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: answers[lang],
      factsUsed: [`eta=${est.etaStatusLabel}`, `pendingReviewRows=${m.pendingReviewRows}`],
      dataProvenance: est.estimatedRemainingHours !== null ? "measured_and_estimated" : "unavailable"
    };
  }

  if (detected.intent === "failed_and_duplicates") {
    const answers = {
      en: `[Measured] Failed jobs: ${m.failedJobsCount}, Rejected rows: ${m.rejectedRows}, Blocked duplicates: ${m.duplicateBlockedCount}.`,
      hi: `[मापा गया] विफल कार्य: ${m.failedJobsCount}, अस्वीकृत पंक्तियाँ: ${m.rejectedRows}, अवरुद्ध डुप्लिकेट: ${m.duplicateBlockedCount}।`,
      or: `[ମାପ ହୋଇଥିବା] ବିଫଳ କାମ: ${m.failedJobsCount}, ପ୍ରତ୍ୟାଖ୍ୟାନ ଧାଡ଼ି: ${m.rejectedRows}, ଅବରୋଧିତ ନକଲ: ${m.duplicateBlockedCount}।`
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: answers[lang],
      factsUsed: [`failedJobs=${m.failedJobsCount}`, `duplicates=${m.duplicateBlockedCount}`],
      dataProvenance: "measured_only"
    };
  }

  if (detected.intent === "overall_status") {
    const answers = {
      en: `[Measured] Sheets: ${m.processedSheets}/${m.totalSheetsReceived} processed · Rows: ${m.approvedParticipation} approved, ${m.pendingReviewRows} pending review, ${m.rejectedRows} rejected. [Estimate] Bottleneck: ${est.bottleneckStage}.`,
      hi: `[मापा गया] शीट: ${m.processedSheets}/${m.totalSheetsReceived} प्रोसेस · पंक्तियाँ: ${m.approvedParticipation} स्वीकृत, ${m.pendingReviewRows} लंबित, ${m.rejectedRows} अस्वीकृत।`,
      or: `[ମାପ ହୋଇଥିବା] ସିଟ୍: ${m.processedSheets}/${m.totalSheetsReceived} ପ୍ରକ୍ରିୟାକରଣ · ଧାଡ଼ି: ${m.approvedParticipation} ଅନୁମୋଦିତ, ${m.pendingReviewRows} ବାକି, ${m.rejectedRows} ପ୍ରତ୍ୟାଖ୍ୟାନ।`
    };
    return {
      intent: detected.intent,
      language: lang,
      answer: answers[lang],
      factsUsed: [`sheets=${m.processedSheets}/${m.totalSheetsReceived}`, `approved=${m.approvedParticipation}`],
      dataProvenance: "measured_and_estimated"
    };
  }

  const fallback = {
    en: "Ask about today's processed signatures, largest district backlog, urgent batches, estimated completion time, or failed/duplicate counts.",
    hi: "आप आज प्रोसेस हुए हस्ताक्षर, जिले के बैकलॉग, तत्काल बैच, शेष समय, या विफल/डुप्लिकेट संख्या के बारे में पूछ सकते हैं।",
    or: "ଆଜି ପ୍ରକ୍ରିୟାକରଣ ହୋଇଥିବା ଦସ୍ତଖତ, ଜିଲ୍ଲା ବାକି, ତୁରନ୍ତ ବ୍ୟାଚ୍, ବାକି ସମୟ, କିମ୍ବା ବିଫଳ/ନକଲ ସଂଖ୍ୟା ବିଷୟରେ ପଚାରନ୍ତୁ।"
  };
  return {
    intent: "unsupported",
    language: lang,
    answer: fallback[lang],
    factsUsed: [],
    dataProvenance: "unavailable"
  };
}
