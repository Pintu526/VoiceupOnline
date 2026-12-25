// The shop front as it will open, redrawn from the form. It is a picture of the plan, not the shop: nothing on it can be pressed.
import type { Locale } from "../../ui/copy";
import { formatMoney } from "../model";

const words = {
  title: ["Your shop, as it will open", "आपकी दुकान, जैसी खुलेगी", "ଆପଣଙ୍କ ଦୋକାନ, ଯେପରି ଖୋଲିବ"], name: ["Name of your marketplace", "आपके बाज़ार का नाम", "ଆପଣଙ୍କ ବଜାରର ନାମ"],
  search: ["Search", "खोजें", "ଖୋଜନ୍ତୁ"], sample: ["Goods appear here after your sellers add them", "विक्रेता जोड़ेंगे तो सामान यहाँ दिखेगा", "ବିକ୍ରେତା ଯୋଡ଼ିଲେ ସାମଗ୍ରୀ ଏଠାରେ ଦେଖାଯିବ"],
  earn: ["Each marketplace you license pays you {m} a month", "हर लाइसेंस वाला बाज़ार आपको {m} प्रति माह देगा", "ପ୍ରତ୍ୟେକ ଲାଇସେନ୍ସପ୍ରାପ୍ତ ବଜାର ଆପଣଙ୍କୁ ମାସକୁ {m} ଦେବ"]
} as const;

export function ShopPreview({ name, slug, color, categories, picture, priceMinor, locale }: { name: string; slug: string; color: string; categories: readonly string[]; picture?: string; priceMinor?: number; locale: Locale }) {
  const w = (key: keyof typeof words) => words[key][locale === "hi" ? 1 : locale === "or" ? 2 : 0];
  return <aside className="sp" aria-label={w("title")} style={{ ["--sp" as string]: /^#[0-9a-f]{6}$/i.test(color) ? color : "#0b6650" }}>
    <h3>{w("title")}</h3>
    <div className="sp-page"><p className="sp-address">/engine/{slug || "…"}</p>
      <div className="sp-head"><b data-empty={!name || undefined}>{name || w("name")}</b><i>{w("search")}</i></div>
      {picture ? <img src={picture} alt="" /> : <div className="sp-band" />}
      <ul className="sp-kinds">{categories.slice(0, 6).map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="sp-goods" aria-hidden="true"><span /><span /><span /></div><small>{w("sample")}</small>
    </div>
    {priceMinor !== undefined && priceMinor > 0 && <p className="sp-earn">{w("earn").replace("{m}", formatMoney(priceMinor, "INR", locale))}</p>}
  </aside>;
}
