import { here } from "../i18n/phrases";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { VoiceupAccessManifest, SupporterOwnershipAccess } from "../accountAccess";
import { useTranslation } from "../i18n/useTranslation";
import { getSupporterAuthClient } from "../supporterAuth.ts";

/**
 * Optional profile completion for participants whose paper (or digital) participation is linked to their account.
 * - Ownership is resolved on the server from the signed-in account; no supporter id is ever sent.
 * - Original paper data is shown read-only. What the participant types is stored separately as their own input.
 * - No reward, points, prize, sharing or referral is attached to completing this form.
 */

type Lang = "en" | "hi" | "or";
type Fields = { preferredLanguage: string; state: string; district: string; block: string; village: string };
type Consents = { sms: boolean; whatsapp: boolean; email: boolean };
interface ProfileState {
  linked: boolean;
  original: Partial<Fields> & { name?: string };
  submitted: Partial<Fields> & { consents?: Partial<Consents> };
  missing: string[];
  completeness: number;
  version: number;
}
interface RpcClient { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>; }

const COPY: Record<Lang, Record<string, string>> = {
  en: {
    title: "Complete your participation profile",
    help: "Optional. Your original paper details stay unchanged; what you add here is saved separately as your own input.",
    original: "Recorded from your paper form",
    language: "Preferred language", state: "State", district: "District", block: "Block", village: "Village / Panchayat / Ward",
    contact: "How may we contact you about your account and certificate?",
    sms: "SMS", whatsapp: "WhatsApp", email: "Email",
    withdrawHint: "Unticking a channel stops that channel immediately.",
    save: "Save details", saving: "Saving...", saved: "Saved. Thank you.", conflict: "Your profile changed in another session. Reloaded; please review and save again.",
    failed: "We could not save right now. Nothing was lost; please try again.", loading: "Loading your profile...",
    complete: "complete", select: "Select"
  },
  hi: {
    title: "अपनी भागीदारी प्रोफ़ाइल पूरी करें",
    help: "वैकल्पिक। आपकी मूल कागज़ी जानकारी अपरिवर्तित रहती है; यहाँ जो जोड़ेंगे वह आपके अपने इनपुट के रूप में अलग सहेजा जाता है।",
    original: "आपके कागज़ी फ़ॉर्म से दर्ज",
    language: "पसंदीदा भाषा", state: "राज्य", district: "ज़िला", block: "ब्लॉक", village: "गाँव / पंचायत / वार्ड",
    contact: "आपके खाते और प्रमाणपत्र के बारे में हम आपसे कैसे संपर्क करें?",
    sms: "एसएमएस", whatsapp: "व्हाट्सऐप", email: "ईमेल",
    withdrawHint: "किसी माध्यम का चयन हटाने पर वह माध्यम तुरंत बंद हो जाता है।",
    save: "विवरण सहेजें", saving: "सहेजा जा रहा है...", saved: "सहेज लिया गया। धन्यवाद।", conflict: "आपकी प्रोफ़ाइल किसी अन्य सत्र में बदली है। दोबारा लोड की गई; कृपया देखकर फिर सहेजें।",
    failed: "अभी सहेजा नहीं जा सका। कुछ खोया नहीं है; कृपया पुनः प्रयास करें।", loading: "आपकी प्रोफ़ाइल लोड हो रही है...",
    complete: "पूर्ण", select: "चुनें"
  },
  or: {
    title: "ଆପଣଙ୍କ ଅଂଶଗ୍ରହଣ ପ୍ରୋଫାଇଲ ସମ୍ପୂର୍ଣ୍ଣ କରନ୍ତୁ",
    help: "ଐଚ୍ଛିକ। ଆପଣଙ୍କ ମୂଳ କାଗଜ ବିବରଣୀ ଅପରିବର୍ତ୍ତିତ ରହେ; ଏଠାରେ ଯାହା ଯୋଡ଼ିବେ ତାହା ଆପଣଙ୍କ ନିଜ ଇନପୁଟ୍ ଭାବେ ଅଲଗା ସଂରକ୍ଷିତ ହୁଏ।",
    original: "ଆପଣଙ୍କ କାଗଜ ଫର୍ମରୁ ରେକର୍ଡ",
    language: "ପସନ୍ଦର ଭାଷା", state: "ରାଜ୍ୟ", district: "ଜିଲ୍ଲା", block: "ବ୍ଲକ", village: "ଗାଁ / ପଞ୍ଚାୟତ / ୱାର୍ଡ",
    contact: "ଆପଣଙ୍କ ଖାତା ଓ ପ୍ରମାଣପତ୍ର ବିଷୟରେ ଆମେ କିପରି ଯୋଗାଯୋଗ କରିବୁ?",
    sms: "ଏସଏମଏସ", whatsapp: "ହ୍ୱାଟସଆପ୍", email: "ଇମେଲ୍",
    withdrawHint: "ଏକ ମାଧ୍ୟମ ଅଣଚୟନ କଲେ ତାହା ତୁରନ୍ତ ବନ୍ଦ ହୁଏ।",
    save: "ବିବରଣୀ ସଂରକ୍ଷଣ କରନ୍ତୁ", saving: "ସଂରକ୍ଷଣ ହେଉଛି...", saved: "ସଂରକ୍ଷିତ ହେଲା। ଧନ୍ୟବାଦ।", conflict: "ଆପଣଙ୍କ ପ୍ରୋଫାଇଲ ଅନ୍ୟ ସେସନରେ ବଦଳିଛି। ପୁଣି ଲୋଡ୍ ହେଲା; ଦୟାକରି ଦେଖି ପୁଣି ସଂରକ୍ଷଣ କରନ୍ତୁ।",
    failed: "ଏବେ ସଂରକ୍ଷଣ ହୋଇପାରିଲା ନାହିଁ। କିଛି ହଜିନାହିଁ; ଦୟାକରି ପୁଣି ଚେଷ୍ଟା କରନ୍ତୁ।", loading: "ଆପଣଙ୍କ ପ୍ରୋଫାଇଲ ଲୋଡ୍ ହେଉଛି...",
    complete: "ସମ୍ପୂର୍ଣ୍ଣ", select: "ବାଛନ୍ତୁ"
  }
};

const EMPTY_FIELDS: Fields = { preferredLanguage: "", state: "", district: "", block: "", village: "" };

function parseProfile(data: unknown): ProfileState | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.linked !== true) return null;
  return {
    linked: true,
    original: (d.original ?? {}) as ProfileState["original"],
    submitted: (d.submitted ?? {}) as ProfileState["submitted"],
    missing: Array.isArray(d.missing) ? (d.missing as string[]) : [],
    completeness: Number(d.completeness ?? 0),
    version: Number(d.version ?? 0)
  };
}

function ProfileCard({ ownership, lang }: { ownership: SupporterOwnershipAccess; lang: Lang }) {
  const copy = COPY[lang];
  const client = useMemo(() => getSupporterAuthClient() as unknown as RpcClient, []);
  const [profile, setProfile] = useState<ProfileState | null | undefined>(undefined);
  const [fields, setFields] = useState<Fields>(EMPTY_FIELDS);
  const [consents, setConsents] = useState<Consents>({ sms: false, whatsapp: false, email: false });
  const [state, setState] = useState<"idle" | "saving" | "saved" | "conflict" | "failed">("idle");

  const load = useCallback(async () => {
    const res = await client.rpc("voiceup_get_my_participation_profile", { p_workspace_id: ownership.workspaceId, p_campaign_id: ownership.campaignId });
    if (res.error) { setProfile(null); return; }
    const parsed = parseProfile(res.data);
    setProfile(parsed);
    if (parsed) {
      setFields({ ...EMPTY_FIELDS, ...parsed.original, ...parsed.submitted } as Fields);
      setConsents({ sms: parsed.submitted.consents?.sms ?? false, whatsapp: parsed.submitted.consents?.whatsapp ?? false, email: parsed.submitted.consents?.email ?? false });
    }
  }, [client, ownership.workspaceId, ownership.campaignId]);

  useEffect(() => { void load(); }, [load]);

  if (profile === undefined) return <p role="status">{copy.loading}</p>;
  if (!profile) return null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!profile) return;
    setState("saving");
    const payload: Record<string, unknown> = { consents };
    for (const key of Object.keys(EMPTY_FIELDS) as Array<keyof Fields>) if (fields[key].trim()) payload[key] = fields[key].trim();
    const res = await client.rpc("voiceup_save_my_participation_profile", {
      p_workspace_id: ownership.workspaceId, p_campaign_id: ownership.campaignId, p_profile: payload, p_expected_version: profile.version
    });
    const out = res.data as { saved?: boolean; code?: string } | null;
    if (res.error || !out) { setState("failed"); return; }
    if (out.saved) { setState("saved"); await load(); return; }
    if (out.code === "version_conflict") { setState("conflict"); await load(); return; }
    setState("failed");
  }

  const input = { width: "100%", minHeight: 44, boxSizing: "border-box" as const };
  const text = (key: keyof Fields, label: string) => (
    <label key={key} style={{ display: "block" }}>{label}
      <input value={fields[key]} maxLength={120} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} style={input} />
    </label>
  );

  return (
    <form onSubmit={(e) => void save(e)} className="account-state-card" style={{ display: "grid", gap: "0.75rem" }} aria-labelledby={`pp-${ownership.supporterId}`}>
      <h2 id={`pp-${ownership.supporterId}`}>{copy.title}</h2>
      <p>{ownership.campaignTitle} · {profile.completeness}% {copy.complete}</p>
      <p>{copy.help}</p>
      <progress max={100} value={profile.completeness} aria-label={`${profile.completeness}% ${copy.complete}`} />
      {profile.original.name && <p><small>{copy.original}: <strong>{profile.original.name}</strong></small></p>}
      <label style={{ display: "block" }}>{copy.language}
        <select value={fields.preferredLanguage} onChange={(e) => setFields({ ...fields, preferredLanguage: e.target.value })} style={input}>
          <option value="">{copy.select}</option>
          <option value="en">English</option><option value="hi">हिन्दी</option><option value="or">ଓଡ଼ିଆ</option>
        </select>
      </label>
      {text("state", copy.state)}{text("district", copy.district)}{text("block", copy.block)}{text("village", copy.village)}
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend>{copy.contact}</legend>
        {(["sms", "whatsapp", "email"] as const).map((ch) => (
          <label key={ch} style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minHeight: 44, marginRight: "1rem" }}>
            <input type="checkbox" checked={consents[ch]} onChange={(e) => setConsents({ ...consents, [ch]: e.target.checked })} /> {copy[ch]}
          </label>
        ))}
        <small style={{ display: "block" }}>{copy.withdrawHint}</small>
      </fieldset>
      <button type="submit" className="primary-button" style={{ minHeight: 44 }} disabled={state === "saving"}>{state === "saving" ? copy.saving : copy.save}</button>
      <div role="status" aria-live="polite">
        {state === "saved" && copy.saved}{state === "conflict" && copy.conflict}{state === "failed" && copy.failed}
      </div>
    </form>
  );
}

export function ParticipantProfileCompletion({ manifest }: { manifest: VoiceupAccessManifest }) {
  const { language } = useTranslation();
  const lang: Lang = language === "hi" || language === "or" ? language : "en";
  if (!manifest.supporterOwnerships.length) return null;
  return (
    <section aria-label={here("Participation profile")} style={{ display: "grid", gap: "1rem" }}>
      {manifest.supporterOwnerships.map((o) => <ProfileCard key={`${o.workspaceId}:${o.campaignId}:${o.supporterId}`} ownership={o} lang={lang} />)}
    </section>
  );
}
