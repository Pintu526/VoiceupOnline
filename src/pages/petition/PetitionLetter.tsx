import type { Language } from "../../i18n/provider";
import "./petition.css";

const words = {
  to: ["To", "सेवा में", "ପ୍ରାପ୍ତେଷୁ"],
  signed: ["Signed by {n} people so far", "अब तक {n} लोगों ने हस्ताक्षर किए", "ଏପର୍ଯ୍ୟନ୍ତ {n} ଜଣ ସ୍ୱାକ୍ଷର କରିଛନ୍ତି"],
  next: ["and you", "और आप", "ଏବଂ ଆପଣ"],
  yourName: ["Your name goes here", "यहाँ आपका नाम आएगा", "ଏଠାରେ ଆପଣଙ୍କ ନାମ ରହିବ"],
  of: ["{a} of {b} signatures", "{b} में से {a} हस्ताक्षर", "{b} ମଧ୍ୟରୁ {a} ସ୍ୱାକ୍ଷର"],
  more: ["{n} more to reach the goal", "लक्ष्य के लिए {n} और चाहिए", "ଲକ୍ଷ୍ୟ ପାଇଁ ଆଉ {n} ଦରକାର"],
  reached: ["The goal has been reached. Every new name still counts.", "लक्ष्य पूरा हो गया। हर नया नाम अब भी मायने रखता है।", "ଲକ୍ଷ୍ୟ ପୂରଣ ହୋଇଛି। ପ୍ରତ୍ୟେକ ନୂଆ ନାମ ଏବେ ବି ମୂଲ୍ୟବାନ।"],
  where: ["Where do you live?", "आप कहाँ रहते हैं?", "ଆପଣ କେଉଁଠାରେ ରହନ୍ତି?"],
  whereHelp: ["The petition is counted by area. Your area is needed to add your name.", "याचिका की गिनती क्षेत्र के अनुसार होती है। नाम जोड़ने के लिए आपका क्षेत्र ज़रूरी है।", "ଆବେଦନର ଗଣନା ଅଞ୍ଚଳ ଅନୁସାରେ ହୁଏ। ନାମ ଯୋଡ଼ିବା ପାଇଁ ଆପଣଙ୍କ ଅଞ୍ଚଳ ଆବଶ୍ୟକ।"],
  made: ["Start your own petition with CampaignOS", "CampaignOS से अपनी याचिका शुरू करें", "CampaignOS ସହିତ ନିଜ ଆବେଦନ ଆରମ୍ଭ କରନ୍ତୁ"]
} as const;
export const petitionWord = (language: Language, key: "where" | "whereHelp" | "made") => words[key][language === "hi" ? 1 : language === "or" ? 2 : 0];
const word = (language: Language, key: keyof typeof words, values: Record<string, string> = {}) =>
  Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), words[key][language === "hi" ? 1 : language === "or" ? 2 : 0] as string);
const count = (language: Language, value: number) => value.toLocaleString(language === "en" ? "en-IN" : language);

export function PetitionProgress({ language, verified, goal }: { language: Language; verified: number; goal: number }) {
  const left = Math.max(0, goal - verified);
  return <div className="pt-progress">
    <strong>{word(language, "of", { a: count(language, verified), b: count(language, goal) })}</strong>
    <progress max={Math.max(goal, 1)} value={Math.min(verified, goal)} aria-label={word(language, "of", { a: count(language, verified), b: count(language, goal) })} />
    <span>{left ? word(language, "more", { n: count(language, left) }) : word(language, "reached")}</span>
  </div>;
}

/** The petition itself, set as the letter that will be delivered. The empty line fills with the reader's name as they type it. */
export function PetitionLetter({ language, recipient, title, body, verified, name, organization }: {
  language: Language; recipient: string; title: string; body: string; verified: number; name: string; organization: string;
}) {
  const typed = name.trim().slice(0, 60);
  return <article className="pt-letter" aria-label={title}>
    {recipient && <p className="pt-to"><span>{word(language, "to")}</span> {recipient}</p>}
    {body.split(/\n{2,}/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
    <div className="pt-lines">
      <p>{organization}</p>
      <p>{word(language, "signed", { n: count(language, verified) })}</p>
      <p data-you data-filled={typed ? true : undefined}><span>{word(language, "next")}</span> <a href="#public-sign-form">{typed || word(language, "yourName")}</a></p>
    </div>
  </article>;
}
