// Words of the administration page's own navigation: [English, Hindi, Odia]. Hindi and Odia need a native reader.
import type { Locale } from "../ui/copy";
const words = {
  sections: ["Sections", "अनुभाग", "ବିଭାଗ"], customers: ["Customers", "ग्राहक", "ଗ୍ରାହକ"], blueprints: ["Trades on offer", "उपलब्ध व्यापार", "ଉପଲବ୍ଧ ବ୍ୟବସାୟ"], plan: ["Engine plans", "Engine योजनाएँ", "Engine ଯୋଜନା"],
  billing: ["Billing", "बिलिंग", "ବିଲିଂ"], support: ["Support", "सहायता", "ସହାୟତା"], governance: ["Who may decide", "निर्णय के अधिकार", "ନିଷ୍ପତ୍ତିର ଅଧିକାର"], applications: ["Applications", "ऐप", "ଆପ୍"], registry: ["Building blocks", "घटक", "ଉପାଦାନ"],
  marketplaces: ["Marketplaces licensed", "लाइसेंस वाले बाज़ार", "ଲାଇସେନ୍ସପ୍ରାପ୍ତ ବଜାର"], waiting: ["Waiting for you", "आपकी प्रतीक्षा में", "ଆପଣଙ୍କ ଅପେକ୍ଷାରେ"], setupTitle: ["Customers cannot start yet", "ग्राहक अभी शुरू नहीं कर सकते", "ଗ୍ରାହକ ଏପର୍ଯ୍ୟନ୍ତ ଆରମ୍ଭ କରିପାରିବେ ନାହିଁ"],
  setupHelp: ["They see that VoiceUp is preparing, and can already write down their shop. Two things open it for everybody:", "उन्हें दिखता है कि VoiceUp तैयारी कर रहा है, और वे अपनी दुकान लिख सकते हैं। दो काम इसे सबके लिए खोलते हैं:", "ସେମାନେ ଦେଖନ୍ତି ଯେ VoiceUp ପ୍ରସ୍ତୁତି କରୁଛି, ଏବଂ ନିଜ ଦୋକାନ ଲେଖିପାରନ୍ତି। ଦୁଇଟି କାମ ଏହାକୁ ସମସ୍ତଙ୍କ ପାଇଁ ଖୋଲେ:"],
  setupTrade: ["Offer at least one trade", "कम से कम एक व्यवसाय उपलब्ध कराएँ", "ଅତି କମରେ ଗୋଟିଏ ବ୍ୟବସାୟ ଉପଲବ୍ଧ କରାନ୍ତୁ"], setupPlan: ["Publish an Engine plan with your price", "अपनी कीमत के साथ Engine योजना प्रकाशित करें", "ଆପଣଙ୍କ ଦାମ୍ ସହ Engine ଯୋଜନା ପ୍ରକାଶ କରନ୍ତୁ"], setupDone: ["Done", "हो गया", "ହୋଇଗଲା"], setupGo: ["Do it now", "अभी करें", "ଏବେ କରନ୍ତୁ"],
  noCustomers: ["No customer yet. Offer at least one trade and publish a plan, then a customer can start.", "अभी कोई ग्राहक नहीं। कम से कम एक व्यापार उपलब्ध कराएँ और योजना प्रकाशित करें, फिर ग्राहक शुरू कर सकता है।", "ଏପର୍ଯ୍ୟନ୍ତ ଗ୍ରାହକ ନାହାନ୍ତି। ଅତି କମରେ ଗୋଟିଏ ବ୍ୟବସାୟ ଉପଲବ୍ଧ କରନ୍ତୁ ଓ ଯୋଜନା ପ୍ରକାଶ କରନ୍ତୁ, ତାପରେ ଗ୍ରାହକ ଆରମ୍ଭ କରିପାରିବେ।"]
} as const;
export type AdminWord = keyof typeof words;
export const adminWord = (locale: Locale, key: AdminWord) => words[key][locale === "hi" ? 1 : locale === "or" ? 2 : 0];
