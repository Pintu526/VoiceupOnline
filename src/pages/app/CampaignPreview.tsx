import type { AuthorityRule, Campaign } from "../../types";
import { useTranslation } from "../../i18n/useTranslation";
import { formatAuthorityDisplay, getAppealAuthority } from "../../utils/authority";
import "./campaignStudio.css";

const words = {
  title: ["What people will see", "लोग क्या देखेंगे", "ଲୋକେ କ'ଣ ଦେଖିବେ"],
  name: ["Your campaign title", "आपके अभियान का शीर्षक", "ଆପଣଙ୍କ ଅଭିଯାନର ଶୀର୍ଷକ"],
  summary: ["One sentence that says what should change.", "एक वाक्य जो बताए कि क्या बदलना चाहिए।", "କ'ଣ ବଦଳିବା ଉଚିତ୍ ତାହା କହୁଥିବା ଗୋଟିଏ ବାକ୍ୟ।"],
  letter: ["Your appeal to the authority appears here as you write it.", "आप जो अपील लिखेंगे वह यहाँ दिखेगी।", "ଆପଣ ଲେଖୁଥିବା ନିବେଦନ ଏଠାରେ ଦେଖାଯିବ।"],
  to: ["To", "सेवा में", "ପ୍ରାପ୍ତେଷୁ"], goal: ["Goal {n} signatures", "लक्ष्य {n} हस्ताक्षर", "ଲକ୍ଷ୍ୟ {n} ସ୍ୱାକ୍ଷର"], sign: ["Sign this campaign", "इस अभियान पर हस्ताक्षर करें", "ଏହି ଅଭିଯାନରେ ସ୍ୱାକ୍ଷର କରନ୍ତୁ"],
  note: ["A picture of the page. People see it only after you publish.", "पेज का नमूना। प्रकाशित करने के बाद ही लोग इसे देखेंगे।", "ପୃଷ୍ଠାର ନମୁନା। ପ୍ରକାଶ କରିବା ପରେ ହିଁ ଲୋକେ ଏହା ଦେଖିବେ।"]
} as const;

/** The public page in small, redrawn from the draft on every key press. It shows; it does not act. */
export function CampaignPreview({ draft, authorities }: { draft: Campaign; authorities: AuthorityRule[] }) {
  const { language } = useTranslation(); const w = (key: keyof typeof words) => words[key][language === "hi" ? 1 : language === "or" ? 2 : 0];
  const authority = getAppealAuthority(draft, authorities); const to = authority ? formatAuthorityDisplay(authority) : "";
  const goal = (draft.goal || 0).toLocaleString(language === "en" ? "en-IN" : language);
  return <aside className="cw-preview" aria-label={w("title")}>
    <h4>{w("title")}</h4>
    <div className="cw-page">
      {draft.heroImage && <img src={draft.heroImage} alt="" style={{ objectPosition: draft.heroImagePosition }} />}
      <strong className="cw-name" data-empty={!draft.title || undefined}>{draft.title || w("name")}</strong>
      <p data-empty={!draft.description || undefined}>{draft.description || w("summary")}</p>
      <div className="cw-sign"><span>{w("goal").replace("{n}", goal)}</span><i /><b>{w("sign")}</b></div>
      <div className="cw-letter">{to && <p><span>{w("to")}</span> {to}</p>}<p data-empty={!draft.appealContent || undefined}>{draft.appealContent || w("letter")}</p></div>
    </div>
    <small>{w("note")}</small>
  </aside>;
}
