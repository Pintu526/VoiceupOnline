
export type GoalLanguage = "en" | "hi" | "or";

const englishSmall = [
  "zero","one","two","three","four","five","six","seven",
  "eight","nine","ten","eleven","twelve","thirteen",
  "fourteen","fifteen","sixteen","seventeen","eighteen",
  "nineteen"
];

const englishTens = [
  "","","twenty","thirty","forty","fifty",
  "sixty","seventy","eighty","ninety"
];

const hindi = [
  "शून्य एक दो तीन चार पाँच छह सात आठ नौ",
  "दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस",
  "बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस",
  "तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस",
  "चालीस इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास",
  "पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ",
  "साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर",
  "सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उनासी",
  "अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी",
  "नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे"
].join(" ").split(" ");

const odia = [
  "ଶୂନ୍ୟ ଏକ ଦୁଇ ତିନି ଚାରି ପାଞ୍ଚ ଛଅ ସାତ ଆଠ ନଅ",
  "ଦଶ ଏଗାର ବାର ତେର ଚଉଦ ପନ୍ଦର ଷୋହଳ ସତର ଅଠର ଉଣେଇଶି",
  "କୋଡ଼ିଏ ଏକୋଇଶି ବାଇଶି ତେଇଶି ଚବିଶି ପଚିଶି ଛବିଶି ସତେଇଶି ଅଠେଇଶି ଅଣତିରିଶି",
  "ତିରିଶ ଏକତିରିଶି ବତିଶି ତେତିଶି ଚଉତିରିଶି ପଞ୍ଚତିରିଶି ଛତିଶି ସଇଁତିରିଶି ଅଠତିରିଶି ଅଣଚାଳିଶି",
  "ଚାଳିଶ ଏକଚାଳିଶି ବୟାଳିଶି ତେୟାଳିଶି ଚଉରାଳିଶି ପଞ୍ଚଚାଳିଶି ଛୟାଳିଶି ସତଚାଳିଶି ଅଠଚାଳିଶି ଅଣଚାଶ",
  "ପଚାଶ ଏକାବନ ବାଉନ ତେପନ ଚଉବନ ପଞ୍ଚାବନ ଛପନ ସତାବନ ଅଠାବନ ଅଣଷଠି",
  "ଷାଠିଏ ଏକଷଠି ବାଷଠି ତେଷଠି ଚଉଷଠି ପଞ୍ଚଷଠି ଛଅଷଠି ସତଷଠି ଅଠଷଠି ଅଣସ୍ତରି",
  "ସତୁରି ଏକସ୍ତରି ବାସ୍ତରି ତେସ୍ତରି ଚଉସ୍ତରି ପଞ୍ଚସ୍ତରି ଛଅସ୍ତରି ସତସ୍ତରି ଅଠସ୍ତରି ଅଣାଅଶୀ",
  "ଅଶୀ ଏକାଅଶୀ ବୟାଅଶୀ ତେୟାଅଶୀ ଚଉରାଅଶୀ ପଞ୍ଚାଅଶୀ ଛୟାଅଶୀ ସତାଅଶୀ ଅଠାଅଶୀ ଅଣାନବେ",
  "ନବେ ଏକାନବେ ବୟାନବେ ତେୟାନବେ ଚଉରାନବେ ପଞ୍ଚାନବେ ଛୟାନବେ ସତାନବେ ଅଠାନବେ ଅନେଶୋତ"
].join(" ").split(" ");

const scales = [
  [10000000, {en:"crore",hi:"करोड़",or:"କୋଟି"}],
  [100000, {en:"lakh",hi:"लाख",or:"ଲକ୍ଷ"}],
  [1000, {en:"thousand",hi:"हज़ार",or:"ହଜାର"}],
  [100, {en:"hundred",hi:"सौ",or:"ଶହ"}]
] as const;

function spell(n: number, lang: GoalLanguage): string {
  if (n < 100) {
    if (lang === "hi") return hindi[n];
    if (lang === "or") return odia[n];

    if (n < 20) return englishSmall[n];

    return englishTens[Math.floor(n / 10)] +
      (n % 10 ? "-" + englishSmall[n % 10] : "");
  }

  for (const [size, names] of scales) {
    if (n >= size) {
      const remainder = n % size;

      return spell(Math.floor(n / size), lang) +
        " " + names[lang] +
        (remainder ? " " + spell(remainder, lang) : "");
    }
  }

  return "";
}

export function formatGoalNumberWords(
  value: unknown,
  language: string
): string | null {
  if (
    typeof value !== "number" &&
    typeof value !== "string"
  ) return null;

  if (
    typeof value === "string" &&
    !/^\d+$/.test(value.trim())
  ) return null;

  const n = Number(value);

  if (!Number.isSafeInteger(n) || n < 0) return null;

  const lang: GoalLanguage =
    language === "hi" || language === "or"
      ? language : "en";

  let words = spell(n, lang);

  if (lang === "en") {
    words = words.charAt(0).toUpperCase() + words.slice(1);
  }

  return new Intl.NumberFormat("en-IN").format(n) +
    " — " + words;
}
