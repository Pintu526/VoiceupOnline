import { ArrowRight } from "lucide-react";
import { ProductMark } from "../design/kit";
import { useTranslation } from "../i18n";
import { SiteHeader } from "./site/SiteFrame";
import "./site/adminPortal.css";

type Words = readonly [string, string, string];
const copy = {
  title: ["VoiceUp administration", "VoiceUp प्रशासन", "VoiceUp ପ୍ରଶାସନ"],
  help: ["Choose what to look after. Each part checks your role again before it opens.", "चुनें कि क्या सँभालना है। हर भाग खुलने से पहले आपकी भूमिका फिर जाँचता है।", "କଣ ପରିଚାଳନା କରିବେ ବାଛନ୍ତୁ। ପ୍ରତ୍ୟେକ ଅଂଶ ଖୋଲିବା ପୂର୍ବରୁ ଆପଣଙ୍କ ଭୂମିକା ପୁଣି ଯାଞ୍ଚ କରେ।"],
  signOut: ["Sign out", "साइन आउट", "ସାଇନ୍ ଆଉଟ୍"],
  campaign: ["Campaigns, customer workspaces and the rules they follow.", "अभियान, ग्राहक कार्यक्षेत्र और उनके नियम।", "ଅଭିଯାନ, ଗ୍ରାହକ କାର୍ଯ୍ୟକ୍ଷେତ୍ର ଓ ସେମାନଙ୍କ ନିୟମ।"],
  openCampaign: ["Open CampaignOS administration", "CampaignOS प्रशासन खोलें", "CampaignOS ପ୍ରଶାସନ ଖୋଲନ୍ତୁ"],
  engine: ["SaaS customers, the trades on offer, plans, billing and support.", "SaaS ग्राहक, उपलब्ध व्यवसाय, योजनाएँ, बिलिंग और सहायता।", "SaaS ଗ୍ରାହକ, ଉପଲବ୍ଧ ବ୍ୟବସାୟ, ଯୋଜନା, ବିଲିଂ ଓ ସହାୟତା।"],
  openEngine: ["Open Engine administration", "Engine प्रशासन खोलें", "Engine ପ୍ରଶାସନ ଖୋଲନ୍ତୁ"],
  engineNote: ["Opens for people with an Engine platform role. If Engine is not set up on this address, it says so.", "Engine प्लेटफ़ॉर्म भूमिका वाले लोगों के लिए खुलता है। यदि इस पते पर Engine तैयार नहीं है, तो वह बताता है।", "Engine ପ୍ଲାଟଫର୍ମ ଭୂମିକା ଥିବା ଲୋକଙ୍କ ପାଇଁ ଖୋଲେ। ଏହି ଠିକଣାରେ Engine ପ୍ରସ୍ତୁତ ନଥିଲେ, ତାହା ଜଣାଏ।"],
  platform: ["Platform settings", "प्लेटफ़ॉर्म सेटिंग", "ପ୍ଲାଟଫର୍ମ ସେଟିଂ"],
  platformHelp: ["Subscriptions, connected services, sign-in codes and location rules shared by the products.", "सदस्यताएँ, जुड़ी सेवाएँ, साइन-इन कोड और स्थान के नियम, जो सभी उत्पाद साझा करते हैं।", "ସବସ୍କ୍ରିପସନ୍, ସଂଯୁକ୍ତ ସେବା, ସାଇନ୍-ଇନ୍ କୋଡ୍ ଓ ସ୍ଥାନ ନିୟମ, ଯାହା ସବୁ ଉତ୍ପାଦ ବ୍ୟବହାର କରନ୍ତି।"],
  openPlatform: ["Open platform settings", "प्लेटफ़ॉर्म सेटिंग खोलें", "ପ୍ଲାଟଫର୍ମ ସେଟିଂ ଖୋଲନ୍ତୁ"]
} as const satisfies Record<string, Words>;

/** Where a platform owner chooses which product to administer. It opens addresses; every one of them enforces its own permissions. */
export function AdminPortalPage({ onSignOut }: { onSignOut: () => void }) {
  const { language } = useTranslation(); const w = (key: keyof typeof copy) => copy[key][language === "hi" ? 1 : language === "or" ? 2 : 0];
  const rows = [
    { key: "campaign", mark: <ProductMark product="campaign" size={44} />, name: "CampaignOS", help: w("campaign"), note: "", href: "/campaignOS/admin", action: w("openCampaign") },
    { key: "engine", mark: <ProductMark product="engine" size={44} />, name: "VoiceUp Engine", help: w("engine"), note: w("engineNote"), href: "/engine/admin", action: w("openEngine") },
    { key: "os", mark: <ProductMark size={44} />, name: w("platform"), help: w("platformHelp"), note: "", href: "/admin?tab=saas", action: w("openPlatform") }
  ] as const;
  return <div className="st-page ap-page" data-product="os">
    <SiteHeader links={null} account={<button type="button" className="ap-out" onClick={onSignOut}>{w("signOut")}</button>} />
    <main id="main"><h1>{w("title")}</h1><p className="ap-help">{w("help")}</p>
      <ul>{rows.map(row => <li key={row.key} data-product={row.key}>{row.mark}<div><h2>{row.name}</h2><p>{row.help}</p>{row.note && <small>{row.note}</small>}</div><a href={row.href}>{row.action}<ArrowRight size={18} aria-hidden="true" /></a></li>)}</ul>
    </main>
  </div>;
}
