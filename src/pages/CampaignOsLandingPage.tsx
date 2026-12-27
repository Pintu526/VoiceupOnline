import { Moon, Sun } from "lucide-react";
import { useState } from "react";
import {
  campaignReadinessLabels,
  campaignShowcaseModules,
  campaignShowcaseTracks,
  type CampaignReadinessStatus,
  type CampaignShowcaseModule,
  type CampaignShowcaseTrack
} from "../campaignShowcaseCatalog";
import { campaignCapabilityAssessments } from "../campaignCompletion";
import { GOUDHAN_CAMPAIGN_SLUG } from "../config/goudhanProduction";
import { campaignPathHere } from "../utils/links";
import { useTranslation } from "../i18n";
import { phrase } from "../i18n/phrases";
import { civicInkCount } from "./civicInkCopy";
import { StatusText } from "../design/kit";
import { SiteFooter, SiteHeader } from "./site/SiteFrame";
import "./site/campaignos.css";

const pillarDestinations: Partial<Record<CampaignShowcaseTrack, string>> = {
  organize: "/app?tab=coordinators",
  plan: "/app?tab=campaigns",
  act: "/app?tab=public",
  prove: "/app?tab=reports",
  grow: "/app?tab=growth"
};

const availability: Record<CampaignReadinessStatus, { label: string; className: string }> = {
  completed: { label: "Operational", className: "operational" },
  pendingFinalReview: { label: "Development", className: "development" },
  inProgress: { label: "Development", className: "development" },
  notStarted: { label: "Planned", className: "planned" },
  blocked: { label: "Planned", className: "planned" }
};

const supplementalCapabilities: ReadonlyArray<CampaignShowcaseModule> = [
  {
    id: "command-center-overview",
    track: "businessOs",
    title: { en: "Campaign Command Center & overview", hi: "अभियान कमांड सेंटर और अवलोकन", or: "ଅଭିଯାନ କମାଣ୍ଡ ସେଣ୍ଟର୍ ଏବଂ ସାରାଂଶ" },
    description: { en: "Movement health, risk, action priorities and campaign operating context in one workspace view.", hi: "एक कार्यक्षेत्र दृश्य में अभियान स्वास्थ्य, जोखिम, कार्य प्राथमिकताएँ और संचालन संदर्भ।", or: "ଗୋଟିଏ କାର୍ଯ୍ୟକ୍ଷେତ୍ର ଦୃଶ୍ୟରେ ଅଭିଯାନ ସ୍ୱାସ୍ଥ୍ୟ, ବିପଦ, କାର୍ଯ୍ୟ ପ୍ରାଥମିକତା ଏବଂ ପରିଚାଳନା ପ୍ରସଙ୍ଗ।" },
    status: "pendingFinalReview",
    tab: "command"
  },
  {
    id: "participation-certificates",
    track: "prove",
    title: { en: "Participation certificates & designer", hi: "भागीदारी प्रमाणपत्र और डिज़ाइनर", or: "ଅଂଶଗ୍ରହଣ ପ୍ରମାଣପତ୍ର ଏବଂ ଡିଜାଇନର୍" },
    description: { en: "Campaign certificate configuration, preview, issuance, supporter access and public verification foundations.", hi: "अभियान प्रमाणपत्र कॉन्फ़िगरेशन, पूर्वावलोकन, जारी करना, समर्थक पहुँच और सार्वजनिक सत्यापन आधार।", or: "ଅଭିଯାନ ପ୍ରମାଣପତ୍ର ବିନ୍ୟାସ, ପୂର୍ବଦର୍ଶନ, ପ୍ରଦାନ, ସମର୍ଥକ ପ୍ରବେଶ ଏବଂ ସାର୍ବଜନୀନ ଯାଞ୍ଚ ଭିତ୍ତିଭୂମି।" },
    status: "pendingFinalReview",
    tab: "campaigns"
  },
  {
    id: "merchant-partner-foundations",
    track: "grow",
    title: { en: "Merchant & partner reward foundations", hi: "व्यापारी और भागीदार पुरस्कार आधार", or: "ବ୍ୟବସାୟୀ ଏବଂ ସହଭାଗୀ ପୁରସ୍କାର ଭିତ୍ତିଭୂମି" },
    description: { en: "Growth configuration, merchant records, reward catalogs and redemption service foundations under development.", hi: "विकासाधीन ग्रोथ कॉन्फ़िगरेशन, व्यापारी रिकॉर्ड, पुरस्कार कैटलॉग और रिडेम्पशन सेवा आधार।", or: "ବିକାଶାଧୀନ ଗ୍ରୋଥ୍ ବିନ୍ୟାସ, ବ୍ୟବସାୟୀ ରେକର୍ଡ, ପୁରସ୍କାର କ୍ୟାଟାଲଗ୍ ଏବଂ ରିଡେମ୍ପସନ୍ ସେବା ଭିତ୍ତିଭୂମି।" },
    status: "inProgress",
    tab: "growth"
  }
];


// Localized presentation copy only; routes, access checks and campaign data are unchanged.
const campaignOsUiCopy = {
  "For the VoiceUp platform owner only.": { hi: "केवल VoiceUp प्लेटफ़ॉर्म स्वामी के लिए।", or: "କେବଳ VoiceUp ପ୍ଲାଟଫର୍ମ ମାଲିକଙ୍କ ପାଇଁ।" },
  "Manage one campaign that you have been given.": { hi: "आपको सौंपा गया एक अभियान सँभालें।", or: "ଆପଣଙ୍କୁ ଦିଆଯାଇଥିବା ଗୋଟିଏ ଅଭିଯାନ ପରିଚାଳନା କରନ୍ତୁ।" },
  "Set up a new campaign with step-by-step help.": { hi: "चरण-दर-चरण मदद से नया अभियान बनाएँ।", or: "ସୋପାନ ଅନୁସାରେ ସହାୟତା ସହ ନୂଆ ଅଭିଯାନ ଗଢ଼ନ୍ତୁ।" },
  "See your signatures, certificates and preferences.": { hi: "अपने हस्ताक्षर, प्रमाणपत्र और पसंद देखें।", or: "ନିଜ ସ୍ୱାକ୍ଷର, ପ୍ରମାଣପତ୍ର ଏବଂ ପସନ୍ଦ ଦେଖନ୍ତୁ।" },
  "Read a campaign, sign it and share it.": { hi: "अभियान पढ़ें, हस्ताक्षर करें और साझा करें।", or: "ଅଭିଯାନ ପଢ଼ନ୍ତୁ, ସ୍ୱାକ୍ଷର କରନ୍ତୁ ଏବଂ ସେୟାର କରନ୍ତୁ।" },
  "Take your cause from one voice to a signed petition.": { hi: "एक आवाज़ से हस्ताक्षरित याचिका तक अपनी बात पहुँचाएँ।", or: "ଗୋଟିଏ ସ୍ୱରରୁ ସ୍ୱାକ୍ଷରିତ ଆବେଦନ ପର୍ଯ୍ୟନ୍ତ ନିଜ କଥା ପହଞ୍ଚାନ୍ତୁ।" },
  "Publish a petition, bring in paper signatures from the field, organise coordinators by area and see every day whether you will reach the goal.": { hi: "याचिका प्रकाशित करें, फ़ील्ड से कागज़ी हस्ताक्षर जोड़ें, क्षेत्र के अनुसार समन्वयक संगठित करें और हर दिन देखें कि लक्ष्य पूरा होगा या नहीं।", or: "ଆବେଦନ ପ୍ରକାଶ କରନ୍ତୁ, କ୍ଷେତ୍ରରୁ କାଗଜ ସ୍ୱାକ୍ଷର ଯୋଡ଼ନ୍ତୁ, ଅଞ୍ଚଳ ଅନୁସାରେ ସଂଯୋଜକ ସଂଗଠିତ କରନ୍ତୁ ଏବଂ ଲକ୍ଷ୍ୟ ପୂରଣ ହେବ କି ନାହିଁ ପ୍ରତିଦିନ ଦେଖନ୍ତୁ।" },
  "Start a campaign": { hi: "अभियान शुरू करें", or: "ଅଭିଯାନ ଆରମ୍ଭ କରନ୍ତୁ" },
  "See a live campaign": { hi: "चालू अभियान देखें", or: "ଚାଲୁ ଅଭିଯାନ ଦେଖନ୍ତୁ" },
  "How it works": { hi: "यह कैसे काम करता है", or: "ଏହା କିପରି କାମ କରେ" },
  "What it can do": { hi: "यह क्या कर सकता है", or: "ଏହା କ'ଣ କରିପାରେ" },
  "Way in": { hi: "प्रवेश", or: "ପ୍ରବେଶ" },
  "Try the sheet. Type a name and sign.": { hi: "सूची आज़माएँ। नाम लिखें और हस्ताक्षर करें।", or: "ତାଲିକା ପରଖନ୍ତୁ। ନାମ ଲେଖି ସ୍ୱାକ୍ଷର କରନ୍ତୁ।" },
  "Your name": { hi: "आपका नाम", or: "ଆପଣଙ୍କ ନାମ" },
  "Sign": { hi: "हस्ताक्षर करें", or: "ସ୍ୱାକ୍ଷର କରନ୍ତୁ" },
  "signatures": { hi: "हस्ताक्षर", or: "ସ୍ୱାକ୍ଷର" },
  "Sample sheet with invented names. Nothing you type is saved or sent.": { hi: "काल्पनिक नामों वाली नमूना सूची। आप जो लिखते हैं वह सहेजा या भेजा नहीं जाता।", or: "କାଳ୍ପନିକ ନାମ ଥିବା ନମୁନା ତାଲିକା। ଆପଣ ଯାହା ଲେଖନ୍ତି ତାହା ସଞ୍ଚିତ ବା ପଠାଯାଏ ନାହିଁ।" },
  "To the Transport Department": { hi: "परिवहन विभाग की सेवा में", or: "ପରିବହନ ବିଭାଗଙ୍କୁ" },
  "Safer roads for every school": { hi: "हर स्कूल के लिए सुरक्षित सड़कें", or: "ପ୍ରତ୍ୟେକ ବିଦ୍ୟାଳୟ ପାଇଁ ସୁରକ୍ଷିତ ରାସ୍ତା" },
  "A campaign in six parts": { hi: "छह भागों में अभियान", or: "ଛଅ ଭାଗରେ ଅଭିଯାନ" },
  "Most campaigns go through them in this order. Each part is a place in the workspace.": { hi: "ज़्यादातर अभियान इसी क्रम में चलते हैं। हर भाग कार्यक्षेत्र में एक स्थान है।", or: "ଅଧିକାଂଶ ଅଭିଯାନ ଏହି କ୍ରମରେ ଚାଲେ। ପ୍ରତ୍ୟେକ ଭାଗ କାର୍ଯ୍ୟକ୍ଷେତ୍ରରେ ଏକ ସ୍ଥାନ।" },
  "Open in the workspace": { hi: "कार्यक्षेत्र में खोलें", or: "କାର୍ଯ୍ୟକ୍ଷେତ୍ରରେ ଖୋଲନ୍ତୁ" },
  "Know by breakfast whether you are on pace": { hi: "सुबह ही जान लें कि गति ठीक है या नहीं", or: "ସକାଳୁ ଜାଣନ୍ତୁ ଗତି ଠିକ୍ ଅଛି କି ନାହିଁ" },
  "The Command Center compares today's count with the pace you need, names the day you will reach the goal, and lists what is waiting for you.": { hi: "कमांड सेंटर आज की गिनती की तुलना ज़रूरी गति से करता है, लक्ष्य पूरा होने का दिन बताता है और आपके लंबित काम दिखाता है।", or: "କମାଣ୍ଡ ସେଣ୍ଟର ଆଜିର ଗଣନାକୁ ଆବଶ୍ୟକ ଗତି ସହ ତୁଳନା କରେ, ଲକ୍ଷ୍ୟ ପୂରଣ ହେବାର ଦିନ କହେ ଏବଂ ବାକି କାମ ଦେଖାଏ।" },
  "Anyone can sign, on any phone": { hi: "कोई भी, किसी भी फ़ोन पर हस्ताक्षर कर सकता है", or: "ଯେକେହି, ଯେକୌଣସି ଫୋନରେ ସ୍ୱାକ୍ଷର କରିପାରିବେ" },
  "Six short steps in English, Hindi or Odia. The signer's name appears on the letter as they type it, and the authority it goes to is named at the top.": { hi: "अंग्रेज़ी, हिन्दी या ओड़िआ में छह छोटे चरण। नाम लिखते ही वह पत्र पर दिखता है, और पत्र किसे जाएगा यह ऊपर लिखा होता है।", or: "ଇଂରାଜୀ, ହିନ୍ଦୀ ବା ଓଡ଼ିଆରେ ଛଅଟି ଛୋଟ ସୋପାନ। ନାମ ଲେଖିବା ମାତ୍ରେ ତାହା ପତ୍ରରେ ଦେଖାଯାଏ, ଏବଂ ପତ୍ର କାହାକୁ ଯିବ ତାହା ଉପରେ ଲେଖାଥାଏ।" },
  "Campaign catalogue and customer workspaces, for authorised VoiceUp staff.": { hi: "अभियान सूची और ग्राहक कार्यक्षेत्र, अधिकृत VoiceUp कर्मचारियों के लिए।", or: "ଅଭିଯାନ ତାଲିକା ଓ ଗ୍ରାହକ କାର୍ଯ୍ୟକ୍ଷେତ୍ର, ଅନୁମୋଦିତ VoiceUp କର୍ମଚାରୀଙ୍କ ପାଇଁ।" },
  "Status of every part": { hi: "हर भाग की स्थिति", or: "ପ୍ରତ୍ୟେକ ଭାଗର ସ୍ଥିତି" },
  "What works today, what is being built and what is only planned.": { hi: "आज क्या काम करता है, क्या बन रहा है और क्या केवल नियोजित है।", or: "ଆଜି କ'ଣ କାମ କରେ, କ'ଣ ତିଆରି ହେଉଛି ଏବଂ କ'ଣ କେବଳ ଯୋଜନାରେ ଅଛି।" },
  "Show all": { hi: "सभी दिखाएँ", or: "ସମସ୍ତ ଦେଖାନ୍ତୁ" },
  "Choose your way in": { hi: "अपना प्रवेश चुनें", or: "ନିଜ ପ୍ରବେଶ ବାଛନ୍ତୁ" },
  "Everyone comes in by their own door, and sees only what is theirs.": { hi: "हर व्यक्ति अपने प्रवेश से आता है और केवल अपना ही देखता है।", or: "ପ୍ରତ୍ୟେକେ ନିଜ ପ୍ରବେଶ ଦେଇ ଆସନ୍ତି ଏବଂ କେବଳ ନିଜର ଦେଖନ୍ତି।" },
  "by VoiceUp Business OS": { hi: "VoiceUp Business OS द्वारा", or: "VoiceUp Business OS ଦ୍ୱାରା" },
  "CampaignOS sections": { hi: "CampaignOS अनुभाग", or: "CampaignOS ବିଭାଗ" },
  "Operating model": { hi: "संचालन मॉडल", or: "ପରିଚାଳନା ମଡେଲ୍" },
  "Capabilities": { hi: "क्षमताएँ", or: "ସାମର୍ଥ୍ୟ" },
  "Access": { hi: "पहुँच", or: "ପ୍ରବେଶ" },
  "— From an Idea to a Movement.": { hi: "— विचार से जनआंदोलन तक।", or: "— ଚିନ୍ତାଧାରାରୁ ଜନଆନ୍ଦୋଳନ ପର୍ଯ୍ୟନ୍ତ।" },
  "Plan, launch, mobilize and prove public campaigns from one governed command system—connecting teams, supporters, field evidence, communications and growth.": { hi: "एक नियंत्रित कमांड प्रणाली से सार्वजनिक अभियानों की योजना बनाएँ, शुरू करें, लोगों को जोड़ें और परिणाम प्रमाणित करें—टीम, समर्थक, क्षेत्रीय साक्ष्य, संचार और विकास को साथ लाएँ।", or: "ଗୋଟିଏ ସୁପରିଚାଳିତ କମାଣ୍ଡ ପ୍ରଣାଳୀରୁ ଜନଅଭିଯାନ ଯୋଜନା, ଆରମ୍ଭ, ଲୋକଙ୍କ ସଂଗଠନ ଓ ପ୍ରମାଣୀକରଣ କରନ୍ତୁ—ଦଳ, ସମର୍ଥକ, କ୍ଷେତ୍ର ପ୍ରମାଣ, ଯୋଗାଯୋଗ ଓ ଅଭିବୃଦ୍ଧିକୁ ଯୋଡ଼ନ୍ତୁ।" },
  "Explore Campaigns": { hi: "अभियान देखें", or: "ଅଭିଯାନ ଦେଖନ୍ତୁ" },
  "Create Campaign": { hi: "अभियान बनाएँ", or: "ଅଭିଯାନ ସୃଷ୍ଟି କରନ୍ତୁ" },
  "Supporter Account": { hi: "समर्थक खाता", or: "ସମର୍ଥକ ଖାତା" },
  "Campaign Admin": { hi: "अभियान प्रशासक", or: "ଅଭିଯାନ ପ୍ରଶାସକ" },
  "Protected workspaces retain their existing identity, role, plan and campaign-scope checks.": { hi: "सुरक्षित कार्यक्षेत्रों में पहचान, भूमिका, योजना और अभियान-सीमा की मौजूदा जाँच बनी रहती है।", or: "ସୁରକ୍ଷିତ କାର୍ଯ୍ୟକ୍ଷେତ୍ରରେ ପରିଚୟ, ଭୂମିକା, ଯୋଜନା ଓ ଅଭିଯାନ ସୀମାର ବର୍ତ୍ତମାନ ଯାଞ୍ଚ ଅପରିବର୍ତ୍ତିତ ରହେ।" },
  "CampaignOS command system illustration": { hi: "CampaignOS कमांड प्रणाली का चित्र", or: "CampaignOS କମାଣ୍ଡ ପ୍ରଣାଳୀ ଚିତ୍ର" },
  "CAMPAIGN COMMAND CENTER": { hi: "अभियान कमांड सेंटर", or: "ଅଭିଯାନ କମାଣ୍ଡ ସେଣ୍ଟର୍" },
  "One campaign.": { hi: "एक अभियान।", or: "ଗୋଟିଏ ଅଭିଯାନ।" },
  "One operating picture.": { hi: "एक समग्र संचालन दृश्य।", or: "ଗୋଟିଏ ସମନ୍ୱିତ ପରିଚାଳନା ଦୃଶ୍ୟ।" },
  "People": { hi: "लोग", or: "ଲୋକ" },
  "Evidence": { hi: "साक्ष्य", or: "ପ୍ରମାଣ" },
  "Action": { hi: "कार्रवाई", or: "କାର୍ଯ୍ୟ" },
  "Growth": { hi: "विकास", or: "ଅଭିବୃଦ୍ଧି" },
  "THE OPERATING MODEL": { hi: "संचालन मॉडल", or: "ପରିଚାଳନା ମଡେଲ୍" },
  "Every stage of movement building, connected.": { hi: "जनआंदोलन निर्माण का हर चरण आपस में जुड़ा है।", or: "ଜନଆନ୍ଦୋଳନ ଗଠନର ପ୍ରତ୍ୟେକ ପର୍ଯ୍ୟାୟ ସଂଯୁକ୍ତ।" },
  "The six-pillar model reflects modules already present in the CampaignOS workspace and clearly distinguishes protected or planned areas.": { hi: "छह-स्तंभीय मॉडल CampaignOS में पहले से मौजूद मॉड्यूल दिखाता है और सुरक्षित तथा नियोजित क्षेत्रों को स्पष्ट रूप से अलग करता है।", or: "ଛଅଟି ସ୍ତମ୍ଭର ମଡେଲ୍ CampaignOS ରେ ଥିବା ମଡ୍ୟୁଲ୍‌ଗୁଡ଼ିକୁ ଦର୍ଶାଏ ଏବଂ ସୁରକ୍ଷିତ ଓ ଯୋଜନାଧୀନ କ୍ଷେତ୍ରକୁ ସ୍ପଷ୍ଟ ଭାବେ ପୃଥକ କରେ।" },
  "Open protected module": { hi: "सुरक्षित मॉड्यूल खोलें", or: "ସୁରକ୍ଷିତ ମଡ୍ୟୁଲ୍ ଖୋଲନ୍ତୁ" },
  "Planned workflows": { hi: "नियोजित कार्यप्रवाह", or: "ଯୋଜନାଧୀନ କାର୍ଯ୍ୟପ୍ରବାହ" },
  "EVIDENCE-BASED DIRECTORY": { hi: "साक्ष्य-आधारित निर्देशिका", or: "ପ୍ରମାଣ-ଆଧାରିତ ନିର୍ଦ୍ଦେଶିକା" },
  "The real Command Center capability map.": { hi: "कमांड सेंटर की वास्तविक क्षमताओं का मानचित्र।", or: "କମାଣ୍ଡ ସେଣ୍ଟର୍‌ର ବାସ୍ତବ ସାମର୍ଥ୍ୟ ମାନଚିତ୍ର।" },
  "Filter capabilities by operating pillar": { hi: "संचालन स्तंभ के अनुसार क्षमताएँ छाँटें", or: "ପରିଚାଳନା ସ୍ତମ୍ଭ ଅନୁସାରେ ସାମର୍ଥ୍ୟ ଛାଣନ୍ତୁ" },
  "All capabilities": { hi: "सभी क्षमताएँ", or: "ସମସ୍ତ ସାମର୍ଥ୍ୟ" },
  "Operational": { hi: "संचालित", or: "କାର୍ଯ୍ୟକ୍ଷମ" },
  "Development": { hi: "विकासाधीन", or: "ବିକାଶାଧୀନ" },
  "Planned": { hi: "नियोजित", or: "ଯୋଜନାଧୀନ" },
  "Open public campaign": { hi: "सार्वजनिक अभियान खोलें", or: "ସାର୍ବଜନୀନ ଅଭିଯାନ ଖୋଲନ୍ତୁ" },
  "Enter protected workspace": { hi: "सुरक्षित कार्यक्षेत्र में जाएँ", or: "ସୁରକ୍ଷିତ କାର୍ଯ୍ୟକ୍ଷେତ୍ରକୁ ଯାଆନ୍ତୁ" },
  "No live entry until available": { hi: "उपलब्ध होने तक प्रवेश नहीं", or: "ଉପଲବ୍ଧ ହେବା ପର୍ଯ୍ୟନ୍ତ ପ୍ରବେଶ ନାହିଁ" },
  "ROLE-BASED ENTRY": { hi: "भूमिका-आधारित प्रवेश", or: "ଭୂମିକା-ଆଧାରିତ ପ୍ରବେଶ" },
  "The right door for every participant.": { hi: "हर प्रतिभागी के लिए सही प्रवेश मार्ग।", or: "ପ୍ରତ୍ୟେକ ଅଂଶଗ୍ରହଣକାରୀଙ୍କ ପାଇଁ ଉପଯୁକ୍ତ ପ୍ରବେଶ ପଥ।" },
  "Each entry uses an existing route and keeps Campaign Admin access separate from VoiceUp Platform administration.": { hi: "हर प्रवेश मौजूदा मार्ग का उपयोग करता है और अभियान प्रशासन को VoiceUp प्लेटफ़ॉर्म प्रशासन से अलग रखता है।", or: "ପ୍ରତ୍ୟେକ ପ୍ରବେଶ ବର୍ତ୍ତମାନର ପଥ ବ୍ୟବହାର କରେ ଏବଂ ଅଭିଯାନ ପ୍ରଶାସନକୁ VoiceUp ପ୍ଲାଟଫର୍ମ ପ୍ରଶାସନରୁ ପୃଥକ ରଖେ।" },
  "Public visitor": { hi: "सार्वजनिक आगंतुक", or: "ସାର୍ବଜନୀନ ପରିଦର୍ଶକ" },
  "Explore the live public campaign journey.": { hi: "सक्रिय सार्वजनिक अभियान प्रक्रिया देखें।", or: "ସକ୍ରିୟ ସାର୍ବଜନୀନ ଅଭିଯାନ ପ୍ରକ୍ରିୟା ଦେଖନ୍ତୁ।" },
  "Supporter": { hi: "समर्थक", or: "ସମର୍ଥକ" },
  "Sign in and open owner-scoped supporter access.": { hi: "साइन इन करके अपने समर्थक खाते तक पहुँचें।", or: "ସାଇନ୍ ଇନ୍ କରି ନିଜ ସମର୍ଥକ ଖାତାକୁ ପ୍ରବେଶ କରନ୍ତୁ।" },
  "Campaign creator": { hi: "अभियान निर्माता", or: "ଅଭିଯାନ ସୃଷ୍ଟିକର୍ତ୍ତା" },
  "Start the existing guided campaign onboarding.": { hi: "मौजूदा निर्देशित अभियान पंजीकरण शुरू करें।", or: "ବର୍ତ୍ତମାନର ନିର୍ଦ୍ଦେଶିତ ଅଭିଯାନ ପଞ୍ଜୀକରଣ ଆରମ୍ଭ କରନ୍ତୁ।" },
  "Choose a campaign and enter its campaign-scoped admin route.": { hi: "अभियान चुनकर उसके निर्धारित प्रशासनिक मार्ग पर जाएँ।", or: "ଅଭିଯାନ ବାଛି ତାହାର ନିର୍ଦ୍ଦିଷ୍ଟ ପ୍ରଶାସନିକ ପଥକୁ ଯାଆନ୍ତୁ।" },
  "VoiceUp Platform Admin": { hi: "VoiceUp प्लेटफ़ॉर्म प्रशासक", or: "VoiceUp ପ୍ଲାଟଫର୍ମ ପ୍ରଶାସକ" },
  "Platform-owner administration only—not Campaign Admin.": { hi: "केवल प्लेटफ़ॉर्म स्वामी का प्रशासन—अभियान प्रशासन नहीं।", or: "କେବଳ ପ୍ଲାଟଫର୍ମ ମାଲିକଙ୍କ ପ୍ରଶାସନ—ଅଭିଯାନ ପ୍ରଶାସନ ନୁହେଁ।" },
  "Continue": { hi: "आगे बढ़ें", or: "ଆଗକୁ ବଢ଼ନ୍ତୁ" },
  "Administration boundary": { hi: "प्रशासनिक सीमा", or: "ପ୍ରଶାସନିକ ସୀମା" },
  " remains exclusively the VoiceUp Platform Admin gate. Campaign administrators use campaign-specific ": { hi: " केवल VoiceUp प्लेटफ़ॉर्म प्रशासक के लिए है। अभियान प्रशासक अभियान-विशिष्ट ", or: " କେବଳ VoiceUp ପ୍ଲାଟଫର୍ମ ପ୍ରଶାସକଙ୍କ ପାଇଁ। ଅଭିଯାନ ପ୍ରଶାସକମାନେ ଅଭିଯାନ-ନିର୍ଦ୍ଦିଷ୍ଟ " },
  " routes reached through the Campaign Admin gateway.": { hi: " मार्गों का उपयोग करते हैं, जो अभियान प्रशासन प्रवेश से खुलते हैं।", or: " ପଥ ବ୍ୟବହାର କରନ୍ତି, ଯାହା ଅଭିଯାନ ପ୍ରଶାସନ ପ୍ରବେଶ ଦ୍ୱାରା ଖୋଲାଯାଏ।" },
  "CampaignOS · Governed campaigns from idea to movement": { hi: "CampaignOS · विचार से जनआंदोलन तक सुव्यवस्थित अभियान", or: "CampaignOS · ଚିନ୍ତାଧାରାରୁ ଜନଆନ୍ଦୋଳନ ପର୍ଯ୍ୟନ୍ତ ସୁପରିଚାଳିତ ଅଭିଯାନ" }
} as const;

function campaignOsText(language: "en" | "hi" | "or", english: keyof typeof campaignOsUiCopy): string {
  return language === "en" ? english : campaignOsUiCopy[english][language];
}

function moduleHref(moduleId: string, tab?: string, action?: string) {
  if (moduleId === "gsaa-public-campaign") return campaignPathHere(GOUDHAN_CAMPAIGN_SLUG);
  if (moduleId === "supporter-dashboard") return "/account";
  if (action === "aiCopilot") return "/app?tab=campaigns";
  return tab ? `/app?tab=${tab}` : "";
}

/** The petition sheet itself is the opening: a visitor can sign it, so the product explains itself. */
function SignatureSheet({ language }: { language: "en" | "hi" | "or" }) {
  const w = (key: keyof typeof campaignOsUiCopy) => campaignOsText(language, key);
  const [name, setName] = useState(""); const [added, setAdded] = useState<string[]>([]);
  const names = [...sampleNames[language], ...added]; const shown = names.slice(-6);
  return <form className="co-sheet" onSubmit={event => { event.preventDefault(); const next = name.trim().slice(0, 40); if (next) { setAdded(list => [...list, next]); setName(""); } }}>
    <p className="co-to">{w("To the Transport Department")}</p>
    <h2>{w("Safer roads for every school")}</h2>
    <ol start={SAMPLE_BEFORE + names.length - shown.length + 1}>{shown.map((person, i) => { const own = names.length - shown.length + i >= sampleNames[language].length; return <li key={names.length - shown.length + i} data-own={own || undefined}><span>{SAMPLE_BEFORE + names.length - shown.length + i + 1}</span>{person}</li>; })}</ol>
    <p className="co-count" aria-live="polite"><strong>{(SAMPLE_BEFORE + names.length).toLocaleString(language === "en" ? "en-IN" : language)}</strong> {w("signatures")}</p>
    <label htmlFor="co-name">{w("Try the sheet. Type a name and sign.")}</label>
    <div><input id="co-name" value={name} maxLength={40} autoComplete="off" placeholder={w("Your name")} onChange={event => setName(event.target.value)} /><button type="submit">{w("Sign")}</button></div>
    <small>{w("Sample sheet with invented names. Nothing you type is saved or sent.")}</small>
  </form>;
}
const SAMPLE_BEFORE = 654;
const sampleNames = {
  en: ["Anita Sample", "Ravi Example", "Farida Specimen", "Joseph Demo", "Sasmita Sample"],
  hi: ["अनीता नमूना", "रवि उदाहरण", "फ़रीदा नमूना", "जोसेफ़ उदाहरण", "सस्मिता नमूना"],
  or: ["ଅନୀତା ନମୁନା", "ରବି ଉଦାହରଣ", "ଫରିଦା ନମୁନା", "ଯୋସେଫ୍ ଉଦାହରଣ", "ସସ୍ମିତା ନମୁନା"]
};
const FIRST_ROWS = 8;
const partName = (title: string) => /^[A-Z]+$/.test(title) ? title === "ORGANIZE" ? "Organise" : title[0] + title.slice(1).toLowerCase() : title === "BUSINESS OS" ? "Business OS" : title;
const order = { operational: 0, development: 1, planned: 2 } as Record<string, number>;

export function CampaignOsLandingPage({ theme, onToggleTheme }: { theme?: "light" | "dark"; onToggleTheme?: () => void } = {}) {
  const { language, t } = useTranslation();
  const w = (key: keyof typeof campaignOsUiCopy) => campaignOsText(language, key);
  const [activeTrack, setActiveTrack] = useState<CampaignShowcaseTrack | "all">("all");
  const [all, setAll] = useState(false);
  const pillars = campaignShowcaseTracks.filter((track) => track.id !== "businessOs");
  const capabilityModules = [...campaignShowcaseModules, ...supplementalCapabilities];
  const assessmentById = new Map(campaignCapabilityAssessments.map((assessment) => [assessment.id, assessment]));
  const rank = (module: CampaignShowcaseModule) => order[availability[assessmentById.get(module.id)?.actualStatus ?? module.status].className];
  const visibleModules = (activeTrack === "all" ? capabilityModules : capabilityModules.filter((module) => module.track === activeTrack)).slice().sort((a, b) => rank(a) - rank(b));
  const rows = all || activeTrack !== "all" ? visibleModules : visibleModules.slice(0, FIRST_ROWS);
  const doors = [
    [w("Public visitor"), w("Read a campaign, sign it and share it."), campaignPathHere(GOUDHAN_CAMPAIGN_SLUG)],
    [w("Supporter"), w("See your signatures, certificates and preferences."), "/account"],
    [w("Campaign creator"), w("Set up a new campaign with step-by-step help."), "/campaignOS/create"],
    [w("Campaign Admin"), w("Manage one campaign that you have been given."), "/applications/campaign/act"],
    [language === "hi" ? "CampaignOS \u092A\u094D\u0930\u0936\u093E\u0938\u0915" : language === "or" ? "CampaignOS \u0B2A\u0B4D\u0B30\u0B36\u0B3E\u0B38\u0B15" : "CampaignOS Admin", w("Campaign catalogue and customer workspaces, for authorised VoiceUp staff."), "/campaignOS/admin"],
    [w("VoiceUp Platform Admin"), w("For the VoiceUp platform owner only."), "/admin"]
  ];

  return (
    <div className="st-page co-page" data-product="campaign">
      <SiteHeader product="campaign" name="CampaignOS" home="/campaignOS"
        links={<><a href="#operating-model">{w("How it works")}</a><a href="#capabilities">{w("What it can do")}</a><a href="#roles">{w("Way in")}</a><a href="/campaignOS/campaigns">{phrase(language, "All campaigns")}</a><a href="/">VoiceUp</a></>}
        account={<>{onToggleTheme && (
          <button className="civic-theme-toggle co-theme" type="button" onClick={onToggleTheme} aria-label={t("landing.nav.toggleTheme")}>
            {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
        )}<a className="st-button" href="/login">{t("landing.signIn.title")}</a></>} />
      <main id="main" tabIndex={-1}>
        <section className="co-hero"><div>
          <h1>{w("Take your cause from one voice to a signed petition.")}</h1>
          <p>{w("Publish a petition, bring in paper signatures from the field, organise coordinators by area and see every day whether you will reach the goal.")}</p>
          <p className="st-actions"><a className="st-button" href="/campaignOS/create">{w("Start a campaign")}</a><a className="st-more" href={campaignPathHere(GOUDHAN_CAMPAIGN_SLUG)}>{w("See a live campaign")}</a></p>
        </div><SignatureSheet language={language} /></section>

        <section className="st-wrap co-parts" id="operating-model">
          <div><h2>{w("A campaign in six parts")}</h2><p>{w("Most campaigns go through them in this order. Each part is a place in the workspace.")}</p></div>
          <ol>{pillars.map((pillar, index) => {
            const destination = pillarDestinations[pillar.id];
            return <li key={pillar.id}><span aria-hidden="true">{index + 1}</span><div><h3>{partName(pillar.title[language])}</h3><p>{pillar.description[language]}</p></div>
              {destination ? <a className="st-more" href={destination} aria-label={`${w("Open in the workspace")}: ${partName(pillar.title[language])}`}>{w("Open in the workspace")}</a> : <StatusText>{w("Planned workflows")}</StatusText>}</li>;
          })}</ol>
        </section>

        <section className="co-show"><figure className="co-show-wide"><img src="/site/command.webp" alt="" width="1200" height="750" loading="lazy" /><figcaption><h2>{w("Know by breakfast whether you are on pace")}</h2><p>{w("The Command Center compares today's count with the pace you need, names the day you will reach the goal, and lists what is waiting for you.")}</p></figcaption></figure>
          <figure className="co-show-phone"><img src="/site/petition-phone.webp" alt="" width="390" height="780" loading="lazy" /><figcaption><h2>{w("Anyone can sign, on any phone")}</h2><p>{w("Six short steps in English, Hindi or Odia. The signer's name appears on the letter as they type it, and the authority it goes to is named at the top.")}</p></figcaption></figure></section>

        <section className="st-wrap co-capabilities" id="capabilities">
          <div className="co-heading"><h2>{w("Status of every part")}</h2><p>{w("What works today, what is being built and what is only planned.")}</p></div>
          <div className="co-filters" role="group" aria-label={w("Filter capabilities by operating pillar")}>
            <button type="button" aria-pressed={activeTrack === "all"} onClick={() => setActiveTrack("all")}>{w("All capabilities")} <span>{capabilityModules.length}</span></button>
            {campaignShowcaseTracks.map((track) => <button key={track.id} type="button" aria-pressed={activeTrack === track.id} onClick={() => setActiveTrack(track.id)}>{partName(track.title[language])} <span>{capabilityModules.filter((module) => module.track === track.id).length}</span></button>)}
          </div>
          <p className="civic-sr-only" role="status">{civicInkCount(language, visibleModules.length)}</p>
          <ul>{rows.map((module) => {
            const actualStatus = assessmentById.get(module.id)?.actualStatus ?? module.status;
            const status = availability[actualStatus];
            const href = actualStatus === "notStarted" || actualStatus === "blocked" ? "" : moduleHref(module.id, module.tab, module.action);
            return <li key={module.id}>
              <div><h3>{href ? <a href={href}>{module.title[language]}</a> : module.title[language]}</h3><p>{module.description[language]}</p>{module.blockedReason && <p className="co-blocked">{module.blockedReason[language]}</p>}</div>
              <span className="co-track">{partName(campaignShowcaseTracks.find((track) => track.id === module.track)?.title[language] ?? "")}</span>
              <span title={campaignReadinessLabels[actualStatus][language]}><StatusText tone={status.className === "operational" ? "ok" : status.className === "development" ? "wait" : "plain"}>{campaignOsText(language, status.label as "Operational" | "Development" | "Planned")}</StatusText></span>
            </li>;
          })}</ul>
          {rows.length < visibleModules.length && <button type="button" className="st-more" onClick={() => setAll(true)}>{w("Show all")} ({visibleModules.length})</button>}
        </section>

        <section className="co-doors" id="roles"><div className="st-wrap">
          <div><h2>{w("Choose your way in")}</h2><p>{w("Everyone comes in by their own door, and sees only what is theirs.")}</p></div>
          <ul>{doors.map(([title, description, href]) => <li key={href}><a href={href}><strong>{title}</strong><span>{description}</span></a></li>)}</ul>
        </div></section>
      </main>
      <SiteFooter />
    </div>
  );
}
