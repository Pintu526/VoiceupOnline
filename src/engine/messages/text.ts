// The words of a message that leaves VoiceUp, in the reader's language. Short, and never with an address, an amount or a code for anything but the code itself.
import { newsText } from "../saas/commerce/news.ts";

export type MessageLanguage = "en" | "hi" | "or";
export interface MessageWork { messageId: string; channel: "email" | "sms" | "whatsapp"; address: string; language: MessageLanguage; kind: string; noticeKind: string | null; title: string | null; code: string | null; marketplace: string; slug: string; template: string | null }
export interface MessageWords { subject: string; lines: string[]; link: string; stop: string; /** For approved texts: marketplace, what happened, about what, address of the page. */ values: string[] }
const words = {
  code: ["{c} is your code for messages from {m}. It works for 30 minutes. If you did not ask for it, do nothing.", "{c} आपका कोड है, {m} के संदेशों के लिए। यह 30 मिनट चलेगा। अगर आपने नहीं माँगा, तो कुछ न करें।", "{m} ର ବାର୍ତ୍ତା ପାଇଁ ଆପଣଙ୍କ କୋଡ୍ {c}। ଏହା 30 ମିନିଟ୍ ଚାଲିବ। ଆପଣ ମାଗି ନଥିଲେ କିଛି କରନ୍ତୁ ନାହିଁ।"],
  codeSubject: ["Your code for {m}", "{m} के लिए आपका कोड", "{m} ପାଇଁ ଆପଣଙ୍କ କୋଡ୍"], see: ["Open your account", "अपना खाता खोलें", "ଆପଣଙ୍କ ଖାତା ଖୋଲନ୍ତୁ"],
  stop: ["You asked for these messages. Stop them in your account under Messages.", "आपने ये संदेश माँगे हैं। इन्हें अपने खाते में संदेश के नीचे बंद करें।", "ଆପଣ ଏହି ବାର୍ତ୍ତା ମାଗିଛନ୍ତି। ଆପଣଙ୍କ ଖାତାରେ ବାର୍ତ୍ତା ତଳେ ବନ୍ଦ କରନ୍ତୁ।"]
} as const;
const at = { en: 0, hi: 1, or: 2 } as const;
/** Nothing a person typed can add a line, a link or a second message. */
const plain = (x: string, most: number) => x.replace(/[\p{Cc}\p{Cf}<>]+/gu, " ").replace(/\b(?:https?:\/\/|www\.)\S+/gi, "…").replace(/\s+/g, " ").trim().slice(0, most);
export function messageWords(w: MessageWork, origin: string): MessageWords {
  const i = at[w.language] ?? 0, m = plain(w.marketplace, 80), link = `${origin.replace(/\/$/, "")}/engine/${encodeURIComponent(w.slug)}/account`, put = (x: string) => x.replace("{m}", m).replace("{c}", w.code ?? "");
  if (w.kind === "code") return { subject: put(words.codeSubject[i]), lines: [put(words.code[i])], link: "", stop: "", values: [w.code ?? "", m] };
  const said = newsText(w.noticeKind ?? "", w.language), about = plain(w.title ?? "", 100);
  return { subject: `${m}: ${said}`, lines: [said, about, words.see[i]].filter(Boolean), link, stop: words.stop[i], values: [m, said, about || m, link] };
}
