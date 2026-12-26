import type { ScanReviewItem } from "../../types";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";
import type { DeskAccess, DeskReason } from "../../fieldCollection/deskAccess";
import "./fieldDesk.css";

const words = {
  title: ["Rows to check", "जाँच के लिए पंक्तियाँ", "ଯାଞ୍ଚ ପାଇଁ ଧାଡ଼ି"],
  one: ["1 row is waiting to be checked", "1 पंक्ति जाँच की प्रतीक्षा में है", "1ଟି ଧାଡ଼ି ଯାଞ୍ଚ ପାଇଁ ବାକି ଅଛି"],
  many: ["{n} rows are waiting to be checked", "{n} पंक्तियाँ जाँच की प्रतीक्षा में हैं", "{n}ଟି ଧାଡ଼ି ଯାଞ୍ଚ ପାଇଁ ବାକି ଅଛି"],
  none: ["Every row has been checked", "हर पंक्ति की जाँच हो चुकी है", "ପ୍ରତ୍ୟେକ ଧାଡ଼ି ଯାଞ୍ଚ ହୋଇସାରିଛି"],
  noneHelp: ["Photograph the next sheet to continue.", "आगे बढ़ने के लिए अगली सूची की फ़ोटो लें।", "ଆଗକୁ ବଢ଼ିବା ପାଇଁ ପରବର୍ତ୍ତୀ ତାଲିକାର ଫଟୋ ନିଅନ୍ତୁ।"],
  check: ["Check the next row", "अगली पंक्ति जाँचें", "ପରବର୍ତ୍ତୀ ଧାଡ଼ି ଯାଞ୍ଚ କରନ୍ତୁ"], add: ["Add another sheet", "एक और सूची जोड़ें", "ଆଉ ଗୋଟିଏ ତାଲିକା ଯୋଡ଼ନ୍ତୁ"],
  noName: ["Name not read", "नाम पढ़ा नहीं गया", "ନାମ ପଢ଼ାଯାଇନାହିଁ"], phone: ["Phone missing", "फ़ोन नहीं है", "ଫୋନ୍ ନାହିଁ"], duplicate: ["May be a duplicate", "दोहरा हो सकता है", "ଦୁଇଥର ହୋଇପାରେ"], consent: ["Consent not marked", "सहमति दर्ज नहीं", "ସମ୍ମତି ଚିହ୍ନିତ ନୁହେଁ"], clean: ["Nothing missing", "कुछ नहीं छूटा", "କିଛି ଛାଡ଼ି ନାହିଁ"],
  more: ["and {n} more", "और {n}", "ଏବଂ ଆଉ {n}"]
} as const;
type Word = keyof typeof words;
const SHOWN = 40;

export function useDeskWords() {
  const { language } = useTranslation();
  return (key: Word, n?: number) => (words[key][language === "hi" ? 1 : language === "or" ? 2 : 0] as string).replace("{n}", n === undefined ? "" : n.toLocaleString(language === "en" ? "en-IN" : language));
}

/** What the reviewer has to do now, in one sentence with one button. */
export function FieldDeskTask({ waiting, onCheck, onAdd }: { waiting: number; onCheck: () => void; onAdd: () => void }) {
  const w = useDeskWords();
  return <div className="fd-task"><div><h2>{waiting === 0 ? w("none") : waiting === 1 ? w("one") : w("many", waiting)}</h2>{waiting === 0 && <p>{w("noneHelp")}</p>}</div>
    <div>{waiting > 0 && <button type="button" className="primary-button" onClick={onCheck}>{w("check")}</button>}<button type="button" className="secondary-button" onClick={onAdd}>{w("add")}</button></div></div>;
}

/** The waiting rows, grouped by the sheet they were read from. Choosing one opens it for checking. */
export function FieldQueue({ items, selectedId, duplicates, onSelect }: { items: readonly ScanReviewItem[]; selectedId?: string; duplicates: ReadonlySet<string>; onSelect: (index: number) => void }) {
  const w = useDeskWords(); if (!items.length) return null;
  const shown = items.slice(0, SHOWN); let sheet = "";
  return <nav className="fd-queue" aria-label={w("title")}><h3>{w("title")} <span>{items.length}</span></h3><ul>{shown.map((item, index) => {
    const heading = item.fileName !== sheet ? item.fileName : ""; sheet = item.fileName;
    const problem: Word = !item.parsedSigner.name.trim() ? "noName" : !item.parsedSigner.phone.trim() ? "phone" : duplicates.has(item.id) ? "duplicate" : !item.paperConsentRecorded ? "consent" : "clean";
    return <li key={item.id}>{heading && <small className="fd-sheet">{heading}</small>}<button type="button" aria-current={item.id === selectedId ? "true" : undefined} onClick={() => onSelect(index)}>
      <strong>{item.parsedSigner.name.trim() || w("noName")}</strong><span data-problem={problem !== "clean" || undefined}>{w(problem)}</span></button></li>;
  })}</ul>{items.length > SHOWN && <p>{w("more", items.length - SHOWN)}</p>}</nav>;
}

const why: Record<Exclude<DeskReason, "work">, readonly [title: string, help: string]> = {
  checking: ["Checking what you may do here…", "This takes a moment."],
  offline_copy: ["You can look, but not add or approve", "This copy has no connection to the VoiceUp server. Photos could not be stored safely and nobody could be confirmed, so the camera, uploads and approvals are off."],
  no_storage: ["Photos cannot be stored yet", "The private store for sheets is not switched on. A workspace administrator does this in Settings, under connections. Until then the camera, uploads and approvals are off."],
  sign_in: ["Sign in to work on the sheets", "Your sign-in has ended. Nothing you saved is lost."],
  no_task: ["You can look, but not add or approve", "Only a field officer, the administrator of this campaign or a workspace administrator may add and approve sheets. Ask a workspace administrator to give you this task."],
  ended: ["Your task here has ended", "Your assignment to this campaign is no longer active. Ask a workspace administrator if you should go on."],
  plan: ["Your plan does not cover this now", "Field collection or its secure uploads are not part of the present plan, or the plan has ended. A workspace administrator can change it in Settings."],
  area_only: ["You can look at the sheets of your area", "Adding and approving sheets is done by a field officer or an administrator. Tell them if a row is wrong."]
};
/** In place of the buttons when the person may not add or approve: why, and who can change it. */
export function DeskNotice({ access }: { access: DeskAccess }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  if (access.reason === "work") return null;
  const [title, help] = why[access.reason];
  return <div className="fd-task" role="status" data-reason={access.reason}><div><h2>{say(title)}</h2><p>{say(help)}</p></div>
    <div>{access.reason === "sign_in" && <a className="primary-button" href="/login">{say("Sign in")}</a>}</div></div>;
}
