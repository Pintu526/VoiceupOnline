// How long a plan runs: month by month, year by year, a fixed number of days, or free without an end. English, Hindi, Odia.
import type { Locale } from "../ui/copy";
import type { Plan } from "./client";
import { formatMoney, formatNumber } from "./model.ts";

type Row = readonly [string, string, string];
export const lengthCopy = {
  length: ["How long it runs", "कितने समय चलता है", "କେତେ ଦିନ ଚାଲେ"], month: ["Month by month", "हर महीने", "ମାସକୁ ମାସ"], year: ["Year by year", "हर साल", "ବର୍ଷକୁ ବର୍ଷ"],
  days: ["A fixed number of days, for a promotion", "तय दिनों के लिए, प्रमोशन के लिए", "ନିର୍ଦ୍ଦିଷ୍ଟ ଦିନ ପାଇଁ, ପ୍ରମୋସନ ପାଇଁ"], forever: ["Free, without an end date", "मुफ़्त, बिना अंतिम तारीख़", "ମାଗଣା, ଶେଷ ତାରିଖ ବିନା"], number: ["Number of days (1 to 1095)", "दिनों की संख्या (1 से 1095)", "ଦିନ ସଂଖ୍ୟା (1 ରୁ 1095)"],
  h_month: ["It runs one month and has to be renewed, also when the price is 0.", "यह एक महीना चलता है और इसे नवीनीकृत करना होता है, कीमत 0 होने पर भी।", "ଏହା ଏକ ମାସ ଚାଲେ ଏବଂ ଏହାକୁ ନବୀକରଣ କରିବାକୁ ହୁଏ, ମୂଲ୍ୟ 0 ହେଲେ ମଧ୍ୟ।"], h_year: ["It runs one year and has to be renewed, also when the price is 0.", "यह एक साल चलता है और इसे नवीनीकृत करना होता है, कीमत 0 होने पर भी।", "ଏହା ଏକ ବର୍ଷ ଚାଲେ ଏବଂ ଏହାକୁ ନବୀକରଣ କରିବାକୁ ହୁଏ, ମୂଲ୍ୟ 0 ହେଲେ ମଧ୍ୟ।"],
  h_days: ["It is charged once, ends after these days and does not go on by itself.", "इसका शुल्क एक बार लगता है, यह इतने दिन बाद ख़त्म होता है और अपने आप आगे नहीं बढ़ता।", "ଏହାର ଶୁଳ୍କ ଥରେ ଲାଗେ, ଏତିକି ଦିନ ପରେ ଏହା ଶେଷ ହୁଏ ଏବଂ ନିଜେ ଆଗକୁ ବଢ଼େ ନାହିଁ।"], h_forever: ["It costs nothing and never runs out. A percentage of sales still counts, if you set one. You can stop offering it at any time; those who have it keep it.", "इसका कोई शुल्क नहीं और यह कभी ख़त्म नहीं होता। बिक्री का प्रतिशत, अगर आप रखें, फिर भी लगता है। आप इसे देना कभी भी बंद कर सकते हैं; जिनके पास है, उनके पास रहता है।", "ଏହାର କୌଣସି ଶୁଳ୍କ ନାହିଁ ଏବଂ ଏହା କେବେ ଶେଷ ହୁଏ ନାହିଁ। ବିକ୍ରିର ଶତକଡ଼ା, ଯଦି ଆପଣ ରଖନ୍ତି, ତଥାପି ଲାଗେ। ଆପଣ ଏହାକୁ ଦେବା ଯେକୌଣସି ସମୟରେ ବନ୍ଦ କରିପାରିବେ; ଯାହାଙ୍କ ପାଖରେ ଅଛି, ସେମାନଙ୍କ ପାଖରେ ରହିବ।"],
  p_forever: ["Free, no end date", "मुफ़्त, कोई अंतिम तारीख़ नहीं", "ମାଗଣା, କୌଣସି ଶେଷ ତାରିଖ ନାହିଁ"], p_days: ["{m} for {n} days", "{n} दिन के लिए {m}", "{n} ଦିନ ପାଇଁ {m}"], p_month: ["{m} a month", "{m} प्रति माह", "ମାସକୁ {m}"], p_year: ["{m} a year", "{m} प्रति वर्ष", "ବର୍ଷକୁ {m}"], p_once: ["{m} once", "{m} एक बार", "{m} ଥରେ"], noEnd: ["No end date", "कोई अंतिम तारीख़ नहीं", "କୌଣସି ଶେଷ ତାରିଖ ନାହିଁ"],
} as const satisfies Record<string, Row>;
export type LengthKey = keyof typeof lengthCopy;
export const translateLength = (locale: string) => (key: LengthKey, words: Record<string, string> = {}): string => lengthCopy[key][locale === "hi" ? 1 : locale === "or" ? 2 : 0].replace(/\{(\w+)\}/g, (whole: string, k: string) => words[k] ?? whole);

export type Length = "month" | "year" | "days" | "forever";
export type Priced = Pick<Plan, "currency" | "interval"> & { priceMinor: number; permanent?: boolean; validDays?: number | null };
export const lengthOf = (plan: Pick<Priced, "interval" | "permanent" | "validDays">): Length | "once" => plan.permanent ? "forever" : plan.validDays ? "days" : plan.interval;
/** The price with its time, in one phrase: "₹999 a month", "₹0 for 45 days", "Free, no end date". */
export const planPrice = (plan: Priced, locale: Locale): string => translateLength(locale)(`p_${lengthOf(plan)}`, { m: formatMoney(plan.priceMinor, plan.currency, locale), n: formatNumber(plan.validDays ?? 0, locale) });
/** Whether an agreement is renewed. A plan without an end and a plan that was paid once are not. */
export const renews = (plan: Pick<Priced, "interval" | "permanent" | "validDays">): boolean => !["forever", "once"].includes(lengthOf(plan));
