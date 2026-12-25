// What went wrong when it was not a refusal: no connection, a service that is down or busy, an Engine that was never set up at this
// address, or a sign-in that has run out. Refusals keep their own codes (EN4xx) and are never touched here.
export type Fault = "no_connection" | "service_down" | "service_busy" | "engine_not_set_up" | "signed_out";
interface Raw { code?: unknown; message?: unknown; status?: unknown }

/** The kind of a failed call, or undefined where the answer is a refusal or something unknown. */
export function faultOf(error: unknown, online = true): Fault | undefined {
  const e = (error ?? {}) as Raw, code = typeof e.code === "string" ? e.code : "", message = typeof e.message === "string" ? e.message : "";
  if (/^EN\d{3}$/.test(code)) return undefined;
  if (code === "PGRST301" || code === "PGRST302" || code === "PGRST303" || /\bjwt expired\b/i.test(message)) return "signed_out";
  if (code === "PGRST202" || code === "PGRST205" || code === "PGRST106" || code === "42883" || code === "42P01" || code === "3F000") return "engine_not_set_up";
  if (code === "57014" || code === "53300" || code === "PGRST003") return "service_busy";
  if (/^PGRST00[0-2]$/.test(code) || code.startsWith("08") || code === "57P01" || code === "57P03") return "service_down";
  if (!code && /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message)) return online ? "service_down" : "no_connection";
  if (!code && typeof e.status === "number" && e.status >= 502 && e.status <= 504) return "service_down";
  return undefined;
}
/** The same error with a stable code, so every screen can say what happened. Everything else passes unchanged. */
export function plainFault<T>(error: T, online = true): T | { code: string; message: Fault } {
  const fault = error && faultOf(error, online);
  return fault ? { code: fault === "signed_out" ? "EN401" : "EN503", message: fault } : error;
}

type Words = readonly [en: string, hi: string, or: string];
const words: Record<Fault, Words> = {
  no_connection: ["You are not connected to the internet. What you wrote is still here. Connect and try again.", "आप इंटरनेट से जुड़े नहीं हैं। आपका लिखा यहीं है। जुड़कर फिर कोशिश करें।", "ଆପଣ ଇଣ୍ଟରନେଟ୍ ସହ ଯୋଡ଼ି ନାହାନ୍ତି। ଆପଣଙ୍କ ଲେଖା ଏଠାରେ ଅଛି। ଯୋଡ଼ି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  service_down: ["VoiceUp cannot be reached at the moment. What you wrote is still here. Try again in a minute.", "अभी VoiceUp तक नहीं पहुँचा जा सका। आपका लिखा यहीं है। एक मिनट में फिर कोशिश करें।", "ବର୍ତ୍ତମାନ VoiceUp ପର୍ଯ୍ୟନ୍ତ ପହଞ୍ଚି ହେଲା ନାହିଁ। ଆପଣଙ୍କ ଲେଖା ଏଠାରେ ଅଛି। ଏକ ମିନିଟ୍ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  service_busy: ["VoiceUp is busy and did not answer in time. Try again in a minute.", "VoiceUp अभी व्यस्त है और समय पर जवाब नहीं दे सका। एक मिनट में फिर कोशिश करें।", "VoiceUp ବ୍ୟସ୍ତ ଅଛି ଓ ସମୟରେ ଉତ୍ତର ଦେଇପାରିଲା ନାହିଁ। ଏକ ମିନିଟ୍ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  engine_not_set_up: ["VoiceUp Engine is not set up at this address yet, so this cannot be done here.", "इस पते पर VoiceUp Engine अभी तैयार नहीं है, इसलिए यह यहाँ नहीं हो सकता।", "ଏହି ଠିକଣାରେ VoiceUp Engine ଏପର୍ଯ୍ୟନ୍ତ ପ୍ରସ୍ତୁତ ହୋଇନାହିଁ, ତେଣୁ ଏହା ଏଠାରେ ହୋଇପାରିବ ନାହିଁ।"],
  signed_out: ["Your sign-in has run out. Sign in again; you come back to this page.", "आपका साइन इन समाप्त हो गया है। फिर साइन इन करें; आप इसी पेज पर लौटेंगे।", "ଆପଣଙ୍କ ସାଇନ୍ ଇନ୍ ସମୟ ସରିଛି। ପୁଣି ସାଇନ୍ ଇନ୍ କରନ୍ତୁ; ଆପଣ ଏହି ପୃଷ୍ଠାକୁ ଫେରିବେ।"]
};
const pageLanguage = () => typeof document === "undefined" ? "en" : document.documentElement.lang;
/** The sentence for a fault, or undefined for every other code. */
export const faultSentence = (code: string, locale: string = pageLanguage()): string | undefined => words[code as Fault]?.[locale === "hi" ? 1 : locale === "or" ? 2 : 0];
