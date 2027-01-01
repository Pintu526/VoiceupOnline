import { useEffect, useRef, useState } from "react";
import {
  campaignAiFailure, guestAiSender, hasCloudflareTextProvider, improveCampaignBrief, type CampaignAiFailure
} from "../ai/campaignTextProvider";
import type { AiLanguage } from "../ai/types";

const languages: Record<"en" | "hi" | "or", AiLanguage> = { en: "English", hi: "Hindi", or: "Odia" };
const copy = {
  en: {
    ask: "Improve title and goal with AI", busy: "Writing…", use: "Use this text", keep: "Keep my text", needTitle: "Enter a campaign name first.",
    note: "Sends the campaign name, goal and location to Cloudflare AI. Check the result before using it.", heading: "AI suggestion",
    QUOTA: "Today's free AI allowance is used up. Use a template or write it yourself.",
    UNAVAILABLE: "AI writing did not answer. Use a template, write it yourself, or try again."
  },
  hi: {
    ask: "एआई से शीर्षक और उद्देश्य सुधारें", busy: "लिखा जा रहा है…", use: "यह पाठ अपनाएँ", keep: "मेरा पाठ रखें", needTitle: "पहले अभियान का नाम लिखें।",
    note: "अभियान का नाम, उद्देश्य और स्थान Cloudflare AI को भेजे जाते हैं। उपयोग से पहले परिणाम जाँचें।", heading: "एआई का सुझाव",
    QUOTA: "आज की मुफ़्त एआई सीमा पूरी हो गई। टेम्पलेट चुनें या स्वयं लिखें।",
    UNAVAILABLE: "एआई लेखन से उत्तर नहीं मिला। टेम्पलेट चुनें, स्वयं लिखें या फिर प्रयास करें।"
  },
  or: {
    ask: "ଏଆଇ ଦ୍ୱାରା ଶୀର୍ଷକ ଓ ଉଦ୍ଦେଶ୍ୟ ଉନ୍ନତ କରନ୍ତୁ", busy: "ଲେଖାଯାଉଛି…", use: "ଏହି ଲେଖା ବ୍ୟବହାର କରନ୍ତୁ", keep: "ମୋ ଲେଖା ରଖନ୍ତୁ", needTitle: "ପ୍ରଥମେ ଅଭିଯାନର ନାମ ଲେଖନ୍ତୁ।",
    note: "ଅଭିଯାନର ନାମ, ଉଦ୍ଦେଶ୍ୟ ଓ ସ୍ଥାନ Cloudflare AI କୁ ପଠାଯାଏ। ବ୍ୟବହାର ପୂର୍ବରୁ ଫଳାଫଳ ଯାଞ୍ଚ କରନ୍ତୁ।", heading: "ଏଆଇର ପରାମର୍ଶ",
    QUOTA: "ଆଜିର ମାଗଣା ଏଆଇ ସୀମା ଶେଷ ହୋଇଛି। ନମୁନା ବାଛନ୍ତୁ କିମ୍ବା ନିଜେ ଲେଖନ୍ତୁ।",
    UNAVAILABLE: "ଏଆଇ ଲେଖାରୁ ଉତ୍ତର ମିଳିଲା ନାହିଁ। ନମୁନା ବାଛନ୍ତୁ, ନିଜେ ଲେଖନ୍ତୁ କିମ୍ବା ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।"
  }
};

/** Offered only where real generation exists. Nothing changes until the suggestion is chosen. */
export function TrialAiBrief({ language, title, goal, location, apply }: {
  language: keyof typeof copy; title: string; goal: string; location: string;
  apply: (values: { campaignName: string; campaignGoal: string }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [suggestion, setSuggestion] = useState<{ title: string; goal: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const l = copy[language];
  useEffect(() => {
    setSuggestion(null);
    setMessage("");
    setBusy(false);
    return () => { request.current?.abort(); request.current = null; };
  }, [title, goal, location, language]);
  if (!hasCloudflareTextProvider()) return null;

  async function ask() {
    if (request.current) return;
    if (!title.trim()) { setMessage(l.needTitle); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const next = await improveCampaignBrief({ title, goal, location }, languages[language], guestAiSender, controller.signal);
      if (request.current === controller) setSuggestion(next);
    } catch (error) {
      const failure: CampaignAiFailure = campaignAiFailure(error);
      if (request.current === controller) setMessage(failure === "QUOTA" ? l.QUOTA : l.UNAVAILABLE);
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  }

  return <section className="form-stack" aria-busy={busy}>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void ask()}>{busy ? l.busy : l.ask}</button>
    <small>{l.note}</small>
    {message && <p role="alert">{message}</p>}
    {suggestion && <div role="status">
      <small>{l.heading}</small>
      <p><strong>{suggestion.title}</strong></p>
      <p>{suggestion.goal}</p>
      <div className="button-row">
        <button type="button" className="primary-button" onClick={() => apply({ campaignName: suggestion.title, campaignGoal: suggestion.goal })}>{l.use}</button>
        <button type="button" className="secondary-button" onClick={() => setSuggestion(null)}>{l.keep}</button>
      </div>
    </div>}
  </section>;
}
