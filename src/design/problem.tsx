import type { ReactNode } from "react";
import { useTranslation } from "../i18n";

/** Why a screen could not get its records. Each kind has its own sentence and its own next step; "try again" is offered only where it can help. */
export type ProblemKind = "denied" | "no_server" | "signed_out" | "no_connection" | "service_down" | "service_busy" | "not_set_up" | "unknown";
export function problemOf(error: unknown, online = typeof navigator === "undefined" || navigator.onLine !== false): ProblemKind {
  const text = (error instanceof Error ? error.message : typeof error === "string" ? error : "").toLowerCase();
  if (/jwt expired|session.{0,12}expired|not.authenticated|auth session missing/.test(text)) return "signed_out";
  if (/access_denied|access_required|permission denied|not_authorized|forbidden|row-level security/.test(text)) return "denied";
  if (/backend_unavailable|workspace_unavailable|not configured|supabase is not/.test(text)) return "no_server";
  if (/could not find the function|does not exist|schema cache/.test(text)) return "not_set_up";
  if (/statement timeout|too many connections|timed? ?out/.test(text)) return "service_busy";
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/.test(text)) return online ? "service_down" : "no_connection";
  return "unknown";
}
type Words = readonly [en: string, hi: string, or: string];
const why: Record<ProblemKind, Words> = {
  denied: ["Your role in this workspace does not include it. Ask the person who runs the workspace to give you access.", "इस कार्यक्षेत्र में आपकी भूमिका में यह शामिल नहीं है। कार्यक्षेत्र चलाने वाले से पहुँच देने को कहें।", "ଏହି କାର୍ଯ୍ୟକ୍ଷେତ୍ରରେ ଆପଣଙ୍କ ଭୂମିକାରେ ଏହା ନାହିଁ। ପ୍ରବେଶ ଦେବାକୁ କାର୍ଯ୍ୟକ୍ଷେତ୍ର ଚଲାଉଥିବା ବ୍ୟକ୍ତିଙ୍କୁ କୁହନ୍ତୁ।"],
  no_server: ["This workspace is kept on this device only, and these records are kept on VoiceUp's server. Sign in to your online workspace to use them.", "यह कार्यक्षेत्र केवल इसी उपकरण पर है, और ये रिकॉर्ड VoiceUp के सर्वर पर रहते हैं। इनके लिए अपने ऑनलाइन कार्यक्षेत्र में साइन इन करें।", "ଏହି କାର୍ଯ୍ୟକ୍ଷେତ୍ର କେବଳ ଏହି ଡିଭାଇସରେ ଅଛି, ଆଉ ଏହି ରେକର୍ଡ VoiceUp ସର୍ଭରରେ ରହେ। ଏଥିପାଇଁ ଆପଣଙ୍କ ଅନଲାଇନ୍ କାର୍ଯ୍ୟକ୍ଷେତ୍ରରେ ସାଇନ୍ ଇନ୍ କରନ୍ତୁ।"],
  signed_out: ["Your sign-in has run out. Sign in again to go on.", "आपका साइन इन समाप्त हो गया है। आगे बढ़ने के लिए फिर साइन इन करें।", "ଆପଣଙ୍କ ସାଇନ୍ ଇନ୍ ସମୟ ସରିଛି। ଆଗକୁ ବଢ଼ିବାକୁ ପୁଣି ସାଇନ୍ ଇନ୍ କରନ୍ତୁ।"],
  no_connection: ["You are not connected to the internet. Connect, then try again.", "आप इंटरनेट से जुड़े नहीं हैं। जुड़कर फिर कोशिश करें।", "ଆପଣ ଇଣ୍ଟରନେଟ୍ ସହ ଯୋଡ଼ି ନାହାନ୍ତି। ଯୋଡ଼ି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  service_down: ["VoiceUp cannot be reached at the moment. Your records are safe. Try again in a minute.", "अभी VoiceUp तक नहीं पहुँचा जा सका। आपके रिकॉर्ड सुरक्षित हैं। एक मिनट में फिर कोशिश करें।", "ବର୍ତ୍ତମାନ VoiceUp ପର୍ଯ୍ୟନ୍ତ ପହଞ୍ଚି ହେଲା ନାହିଁ। ଆପଣଙ୍କ ରେକର୍ଡ ସୁରକ୍ଷିତ ଅଛି। ଏକ ମିନିଟ୍ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  service_busy: ["VoiceUp is busy and did not answer in time. Try again in a minute.", "VoiceUp अभी व्यस्त है और समय पर जवाब नहीं दे सका। एक मिनट में फिर कोशिश करें।", "VoiceUp ବ୍ୟସ୍ତ ଅଛି ଓ ସମୟରେ ଉତ୍ତର ଦେଇପାରିଲା ନାହିଁ। ଏକ ମିନିଟ୍ ପରେ ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"],
  not_set_up: ["This part is not switched on at this address yet. VoiceUp has to switch it on. The rest of your campaign works as usual.", "यह हिस्सा इस पते पर अभी चालू नहीं है। इसे VoiceUp को चालू करना है। आपके अभियान का बाकी काम पहले जैसा चलता रहेगा।", "ଏହି ଅଂଶ ଏହି ଠିକଣାରେ ଏପର୍ଯ୍ୟନ୍ତ ଚାଲୁ ହୋଇନାହିଁ। ଏହାକୁ VoiceUp ଚାଲୁ କରିବାକୁ ହେବ। ଆପଣଙ୍କ ଅଭିଯାନର ଅନ୍ୟ କାମ ଆଗ ପରି ଚାଲିବ।"],
  unknown: ["VoiceUp answered with an error we do not recognise. Try again; if it stays, send VoiceUp this page's name and the time.", "VoiceUp से ऐसी त्रुटि आई जिसे हम नहीं पहचानते। फिर कोशिश करें; न सुधरे तो VoiceUp को इस पेज का नाम और समय भेजें।", "VoiceUp ରୁ ଏମିତି ତ୍ରୁଟି ଆସିଲା ଯାହା ଆମେ ଚିହ୍ନିପାରୁନାହୁଁ। ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ; ନ ସୁଧୁରିଲେ ଏହି ପୃଷ୍ଠାର ନାମ ଓ ସମୟ VoiceUp କୁ ପଠାନ୍ତୁ।"]
};
const again: Words = ["Try again", "फिर कोशिश करें", "ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ"], signIn: Words = ["Sign in", "साइन इन करें", "ସାଇନ୍ ଇନ୍ କରନ୍ତୁ"];
const helps: readonly ProblemKind[] = ["no_connection", "service_down", "service_busy", "unknown"];
export const problemSentence = (kind: ProblemKind, language: string) => why[kind][language === "hi" ? 1 : language === "or" ? 2 : 0];

/** The page section shown in place of records that could not be opened. */
export function Problem({ kind, title, onRetry, children }: { kind: ProblemKind; title: string; onRetry?: () => unknown; children?: ReactNode }) {
  const { language } = useTranslation(), at = language === "hi" ? 1 : language === "or" ? 2 : 0;
  return <section className="v-problem" role="alert" data-kind={kind}>
    <h2>{title}</h2><p>{why[kind][at]}</p>
    <div className="v-problem-ways">
      {onRetry && helps.includes(kind) && <button type="button" className="primary-button" onClick={() => void onRetry()}>{again[at]}</button>}
      {(kind === "signed_out" || kind === "no_server") && <a className="primary-button" href="/login">{signIn[at]}</a>}
      {children}
    </div>
  </section>;
}
/** An empty place that says what goes here and how to begin. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="v-empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}
