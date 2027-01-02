// Words of the engagement screens, kept with the feature. The English text is the key. What is missing here is looked up in the shared tables.
import { phrase } from "../i18n/phrases.ts";

export const engagementRows: Record<string, readonly [hi: string, or: string]> = {
  // several offices, constituencies, printing
  "planned": ["पहले से तय", "ପୂର୍ବରୁ ସ୍ଥିର"], "Write the same letter to": ["यही पत्र इन्हें भी लिखें", "ଏହି ପତ୍ର ଏମାନଙ୍କୁ ମଧ୍ୟ ଲେଖନ୍ତୁ"],
  "Each office gets a letter of its own, with its own approval, reference and history.": ["हर कार्यालय का अपना पत्र होगा, अपनी स्वीकृति, संदर्भ संख्या और इतिहास के साथ।", "ପ୍ରତ୍ୟେକ କାର୍ଯ୍ୟାଳୟର ନିଜସ୍ୱ ପତ୍ର ରହିବ, ନିଜ ଅନୁମୋଦନ, ସନ୍ଦର୍ଭ ସଂଖ୍ୟା ଓ ଇତିହାସ ସହ।"],
  "Save a draft for each office": ["हर कार्यालय के लिए मसौदा सहेजें", "ପ୍ରତ୍ୟେକ କାର୍ଯ୍ୟାଳୟ ପାଇଁ ଚିଠା ସଞ୍ଚୟ କରନ୍ତୁ"], "Draft kept": ["मसौदा रखा गया", "ଚିଠା ରଖାଯାଇଛି"],
  "A letter with this subject is there already": ["इस विषय का पत्र पहले से है", "ଏହି ବିଷୟର ପତ୍ର ପୂର୍ବରୁ ଅଛି"], "Not kept": ["नहीं रखा गया", "ରଖାଯାଇନାହିଁ"],
  "Read and approve them in the history": ["इन्हें इतिहास में पढ़ें और स्वीकृत करें", "ଏଗୁଡ଼ିକୁ ଇତିହାସରେ ପଢ଼ି ଅନୁମୋଦନ କରନ୍ତୁ"],
  "By Assembly constituency": ["विधानसभा क्षेत्र के अनुसार", "ବିଧାନସଭା ନିର୍ବାଚନ ମଣ୍ଡଳୀ ଅନୁସାରେ"], "Constituency": ["निर्वाचन क्षेत्र", "ନିର୍ବାଚନ ମଣ୍ଡଳୀ"], "Representative": ["प्रतिनिधि", "ପ୍ରତିନିଧି"],
  "Write to these representatives": ["इन प्रतिनिधियों को लिखें", "ଏହି ପ୍ରତିନିଧିମାନଙ୍କୁ ଲେଖନ୍ତୁ"], "The constituency of these signatures is not settled:": ["इन हस्ताक्षरों का निर्वाचन क्षेत्र तय नहीं है:", "ଏହି ଦସ୍ତଖତଗୁଡ଼ିକର ନିର୍ବାଚନ ମଣ୍ଡଳୀ ସ୍ଥିର ନୁହେଁ:"], "possible": ["संभव", "ସମ୍ଭାବ୍ୟ"],
  "Letters of single supporters": ["अकेले समर्थकों के पत्र", "ଏକକ ସମର୍ଥକଙ୍କ ପତ୍ର"], "prepared by supporters themselves": ["समर्थकों ने स्वयं तैयार किए", "ସମର୍ଥକମାନେ ନିଜେ ପ୍ରସ୍ତୁତ କରିଛନ୍ତି"], "handed in, as they reported": ["उनके बताए अनुसार सौंपे गए", "ସେମାନଙ୍କ କହିବା ଅନୁସାରେ ଦିଆଯାଇଛି"],
  "A supporter who prepares a letter of their own agreed to hand it in themselves. VoiceUp does not show their letters here.": ["जो समर्थक अपना पत्र तैयार करते हैं, उन्होंने उसे स्वयं सौंपने की सहमति दी है। VoiceUp उनके पत्र यहाँ नहीं दिखाता।", "ଯେଉଁ ସମର୍ଥକ ନିଜ ପତ୍ର ପ୍ରସ୍ତୁତ କରନ୍ତି, ସେ ତାହା ନିଜେ ଦେବାକୁ ସମ୍ମତି ଦେଇଛନ୍ତି। VoiceUp ସେମାନଙ୍କ ପତ୍ର ଏଠାରେ ଦେଖାଏ ନାହିଁ।"],
  "Print the list": ["सूची प्रिंट करें", "ତାଲିକା ପ୍ରିଣ୍ଟ କରନ୍ତୁ"], "Print with what happened": ["घटनाक्रम के साथ प्रिंट करें", "ଘଟଣାକ୍ରମ ସହ ପ୍ରିଣ୍ଟ କରନ୍ତୁ"], "Communication with authorities": ["प्राधिकारियों से पत्राचार", "କର୍ତ୍ତୃପକ୍ଷଙ୍କ ସହ ପତ୍ରାଳାପ"], "letters": ["पत्र", "ପତ୍ର"],
  "Recorded by the people who run this campaign. A day of sending is no proof of delivery.": ["यह अभियान चलाने वालों ने दर्ज किया है। भेजने की तिथि पहुँचने का प्रमाण नहीं है।", "ଏହା ଅଭିଯାନ ଚଳାଉଥିବା ଲୋକେ ଲେଖିଛନ୍ତି। ପଠାଇବା ତାରିଖ ପହଞ୍ଚିବାର ପ୍ରମାଣ ନୁହେଁ।"],
  // where a letter stands
  "Draft": ["मसौदा", "ଚିଠା"], "Waiting for approval": ["स्वीकृति की प्रतीक्षा", "ଅନୁମୋଦନ ଅପେକ୍ଷାରେ"], "Approved, not sent": ["स्वीकृत, भेजा नहीं गया", "ଅନୁମୋଦିତ, ପଠାଯାଇନାହିଁ"],
  "Waiting to be sent": ["भेजे जाने की प्रतीक्षा", "ପଠାଯିବା ଅପେକ୍ଷାରେ"], "Handed to the message service": ["संदेश सेवा को सौंपा गया", "ସନ୍ଦେଶ ସେବାକୁ ଦିଆଯାଇଛି"], "Delivered, confirmed": ["पहुँचा, पुष्टि हुई", "ପହଞ୍ଚିଛି, ନିଶ୍ଚିତ"],
  "Did not go through": ["नहीं पहुँचा", "ପହଞ୍ଚିଲା ନାହିଁ"], "Handed in, recorded by hand": ["सौंपा गया, हाथ से दर्ज", "ଦାଖଲ ହୋଇଛି, ହାତରେ ଲିପିବଦ୍ଧ"], "Receipt confirmed by the office": ["कार्यालय ने प्राप्ति की पुष्टि की", "କାର୍ଯ୍ୟାଳୟ ପ୍ରାପ୍ତି ନିଶ୍ଚିତ କରିଛି"],
  "Answer received": ["उत्तर मिला", "ଉତ୍ତର ମିଳିଛି"], "Follow-up due": ["फिर पूछने का समय", "ପୁଣି ପଚାରିବା ସମୟ"], "Taken to a higher office": ["ऊपर के कार्यालय तक ले जाया गया", "ଉପର କାର୍ଯ୍ୟାଳୟକୁ ନିଆଯାଇଛି"],
  "Closed": ["बंद", "ବନ୍ଦ"], "Withdrawn": ["वापस लिया गया", "ପ୍ରତ୍ୟାହୃତ"],
  // steps
  "Ask for approval": ["स्वीकृति माँगें", "ଅନୁମୋଦନ ମାଗନ୍ତୁ"], "Send back to the writer": ["लिखने वाले को लौटाएँ", "ଲେଖକଙ୍କୁ ଫେରାନ୍ତୁ"], "Record the office's receipt": ["कार्यालय की प्राप्ति दर्ज करें", "କାର୍ଯ୍ୟାଳୟର ପ୍ରାପ୍ତି ଲେଖନ୍ତୁ"],
  "Record a reference number": ["संदर्भ संख्या दर्ज करें", "ସନ୍ଦର୍ଭ ସଂଖ୍ୟା ଲେଖନ୍ତୁ"], "Take it to a higher office": ["ऊपर के कार्यालय तक ले जाएँ", "ଉପର କାର୍ଯ୍ୟାଳୟକୁ ନିଅନ୍ତୁ"], "Close this letter": ["यह पत्र बंद करें", "ଏହି ପତ୍ର ବନ୍ଦ କରନ୍ତୁ"],
  "Open it again": ["फिर खोलें", "ପୁଣି ଖୋଲନ୍ତୁ"], "Add evidence": ["प्रमाण जोड़ें", "ପ୍ରମାଣ ଯୋଡ଼ନ୍ତୁ"], "Choose who looks after it": ["चुनें कि इसे कौन देखेगा", "ଏହାକୁ କିଏ ଦେଖିବେ ବାଛନ୍ତୁ"],
  "Receipt given on": ["प्राप्ति की तिथि", "ପ୍ରାପ୍ତି ତାରିଖ"], "Diary, docket or portal number": ["डायरी, डॉकेट या पोर्टल संख्या", "ଡାଏରୀ, ଡକେଟ୍ କିମ୍ବା ପୋର୍ଟାଲ୍ ସଂଖ୍ୟା"], "Document of this campaign": ["इस अभियान का दस्तावेज़", "ଏହି ଅଭିଯାନର ଦଲିଲ"],
  "None": ["कोई नहीं", "କିଛି ନାହିଁ"], "Or the web address where the original is kept": ["या वह वेब पता जहाँ मूल रखा है", "କିମ୍ବା ମୂଳ ଦଲିଲ ଥିବା ୱେବ୍ ଠିକଣା"],
  "A receipt needs a number or a piece of evidence. Without one, VoiceUp does not show that the office received it.": ["प्राप्ति के लिए संख्या या प्रमाण चाहिए। इसके बिना VoiceUp यह नहीं दिखाता कि कार्यालय को पत्र मिला।", "ପ୍ରାପ୍ତି ପାଇଁ ସଂଖ୍ୟା କିମ୍ବା ପ୍ରମାଣ ଆବଶ୍ୟକ। ତାହା ବିନା VoiceUp କାର୍ଯ୍ୟାଳୟ ପାଇଛି ବୋଲି ଦେଖାଏ ନାହିଁ।"],
  "Documents of a campaign can be public. Do not add a page with somebody's private details there.": ["अभियान के दस्तावेज़ सार्वजनिक हो सकते हैं। किसी के निजी विवरण वाला पृष्ठ वहाँ न जोड़ें।", "ଅଭିଯାନର ଦଲିଲ ସର୍ବସାଧାରଣ ହୋଇପାରେ। କାହାର ବ୍ୟକ୍ତିଗତ ବିବରଣୀ ଥିବା ପୃଷ୍ଠା ସେଠାରେ ଯୋଡ଼ନ୍ତୁ ନାହିଁ।"],
  "Higher office": ["ऊपर का कार्यालय", "ଉପର କାର୍ଯ୍ୟାଳୟ"], "Choose an office": ["कार्यालय चुनें", "କାର୍ଯ୍ୟାଳୟ ବାଛନ୍ତୁ"], "Day": ["तिथि", "ତାରିଖ"], "Result": ["परिणाम", "ଫଳାଫଳ"], "Reason or note": ["कारण या टिप्पणी", "କାରଣ କିମ୍ବା ଟିପ୍ପଣୀ"], "Note (optional)": ["टिप्पणी (वैकल्पिक)", "ଟିପ୍ପଣୀ (ଇଚ୍ଛାଧୀନ)"],
  "Accepted": ["स्वीकार हुआ", "ଗୃହୀତ"], "Partly accepted": ["आंशिक रूप से स्वीकार", "ଆଂଶିକ ଗୃହୀତ"], "Refused": ["अस्वीकार", "ଅଗ୍ରାହ୍ୟ"], "No answer": ["कोई उत्तर नहीं", "କୌଣସି ଉତ୍ତର ନାହିଁ"], "Something else": ["कुछ और", "ଅନ୍ୟ କିଛି"],
  "Save": ["सहेजें", "ସଞ୍ଚୟ କରନ୍ତୁ"], "Write to the higher office": ["ऊपर के कार्यालय को लिखें", "ଉପର କାର୍ଯ୍ୟାଳୟକୁ ଲେଖନ୍ତୁ"], "Nobody yet": ["अभी कोई नहीं", "ଏପର୍ଯ୍ୟନ୍ତ କେହି ନାହିଁ"], "You": ["आप", "ଆପଣ"], "Looked after by": ["कौन देख रहा है", "କିଏ ଦେଖୁଛନ୍ତି"], "Reference": ["संदर्भ", "ସନ୍ଦର୍ଭ"],
  "Evidence": ["प्रमाण", "ପ୍ରମାଣ"], "Summary for": ["सारांश", "ସାରାଂଶ"], "Only letters I look after": ["केवल वे पत्र जिन्हें मैं देखता/देखती हूँ", "କେବଳ ମୁଁ ଦେଖୁଥିବା ପତ୍ର"],
  // what happened
  "Approval asked for": ["स्वीकृति माँगी गई", "ଅନୁମୋଦନ ମଗାଯାଇଛି"], "Sent back to the writer": ["लिखने वाले को लौटाया गया", "ଲେଖକଙ୍କୁ ଫେରାଯାଇଛି"], "Reference number recorded": ["संदर्भ संख्या दर्ज हुई", "ସନ୍ଦର୍ଭ ସଂଖ୍ୟା ଲେଖାଯାଇଛି"],
  "Opened again": ["फिर खोला गया", "ପୁଣି ଖୋଲାଯାଇଛି"], "Responsibility given": ["ज़िम्मेदारी दी गई", "ଦାୟିତ୍ୱ ଦିଆଯାଇଛି"], "Evidence added": ["प्रमाण जोड़ा गया", "ପ୍ରମାଣ ଯୋଡ଼ାଯାଇଛି"], "Begun as a summary": ["सारांश के रूप में शुरू", "ସାରାଂଶ ଭାବେ ଆରମ୍ଭ"],
  // overview
  "Overview": ["सारांश दृश्य", "ସାମଗ୍ରିକ ଦୃଶ୍ୟ"], "Contact with authorities": ["प्राधिकारियों से संपर्क", "କର୍ତ୍ତୃପକ୍ଷଙ୍କ ସହ ସମ୍ପର୍କର ସ୍ଥିତି"], "The overview could not be opened": ["सारांश दृश्य नहीं खुल सका", "ସାମଗ୍ରିକ ଦୃଶ୍ୟ ଖୋଲିପାରିଲା ନାହିଁ"],
  "VoiceUp sends nothing to an authority by itself. Every number here comes from what people recorded.": ["VoiceUp किसी प्राधिकारी को अपने-आप कुछ नहीं भेजता। यहाँ हर संख्या लोगों द्वारा दर्ज की गई जानकारी से आती है।", "VoiceUp କୌଣସି କର୍ତ୍ତୃପକ୍ଷଙ୍କୁ ନିଜେ କିଛି ପଠାଏ ନାହିଁ। ଏଠାର ପ୍ରତ୍ୟେକ ସଂଖ୍ୟା ଲୋକମାନେ ଲେଖିଥିବା ସୂଚନାରୁ ଆସେ।"],
  "Offices": ["कार्यालय", "କାର୍ଯ୍ୟାଳୟ"], "Office": ["कार्यालय", "କାର୍ଯ୍ୟାଳୟ"], "Letters": ["पत्र", "ପତ୍ର"], "Handed in": ["सौंपे गए", "ଦାଖଲ"], "Receipts": ["प्राप्तियाँ", "ପ୍ରାପ୍ତି"], "Answers": ["उत्तर", "ଉତ୍ତର"], "Last contact": ["अंतिम संपर्क", "ଶେଷ ଯୋଗାଯୋଗ"],
  "What comes next": ["आगे क्या", "ପରବର୍ତ୍ତୀ କାର୍ଯ୍ୟ"], "No follow-up is planned.": ["आगे की कोई कार्रवाई तय नहीं है।", "କୌଣସି ପରବର୍ତ୍ତୀ କାର୍ଯ୍ୟ ସ୍ଥିର ହୋଇନାହିଁ।"], "overdue": ["समय बीत गया", "ସମୟ ଅତିକ୍ରାନ୍ତ"],
  "A summary is due": ["सारांश देने का समय है", "ସାରାଂଶ ଦେବା ସମୟ ହୋଇଛି"], "signatures reached": ["हस्ताक्षर पूरे हुए", "ଦସ୍ତଖତ ପୂରଣ ହୋଇଛି"], "Planned for": ["तय तिथि", "ସ୍ଥିର ତାରିଖ"], "Write the summary": ["सारांश लिखें", "ସାରାଂଶ ଲେଖନ୍ତୁ"],
  "Signatures for a summary": ["सारांश के लिए हस्ताक्षर", "ସାରାଂଶ ପାଇଁ ଦସ୍ତଖତ"], "checked signatures": ["जाँचे गए हस्ताक्षर", "ଯାଞ୍ଚିତ ଦସ୍ତଖତ"], "waiting to be checked": ["जाँच की प्रतीक्षा में", "ଯାଞ୍ଚ ଅପେକ୍ଷାରେ"],
  "Names and contacts of supporters are never part of a summary. Districts with fewer than ten signatures are not named.": ["सारांश में समर्थकों के नाम और संपर्क कभी नहीं होते। दस से कम हस्ताक्षर वाले ज़िलों के नाम नहीं दिए जाते।", "ସାରାଂଶରେ ସମର୍ଥକଙ୍କ ନାମ ଓ ଯୋଗାଯୋଗ କେବେ ନଥାଏ। ଦଶରୁ କମ୍ ଦସ୍ତଖତ ଥିବା ଜିଲ୍ଲାର ନାମ ଦିଆଯାଏ ନାହିଁ।"],
  "By district": ["ज़िले के अनुसार", "ଜିଲ୍ଲା ଅନୁସାରେ"], "District": ["ज़िला", "ଜିଲ୍ଲା"], "Signatures": ["हस्ताक्षर", "ଦସ୍ତଖତ"], "District office": ["ज़िला कार्यालय", "ଜିଲ୍ଲା କାର୍ଯ୍ୟାଳୟ"], "Add it under Campaigns, Authorities first": ["पहले अभियान, प्राधिकारी में जोड़ें", "ପ୍ରଥମେ ଅଭିଯାନ, କର୍ତ୍ତୃପକ୍ଷରେ ଯୋଡ଼ନ୍ତୁ"], "Not held": ["उपलब्ध नहीं", "ଉପଲବ୍ଧ ନାହିଁ"], "Write": ["लिखें", "ଲେଖନ୍ତୁ"],
  // rules
  "How this campaign writes to authorities": ["यह अभियान प्राधिकारियों को कैसे लिखता है", "ଏହି ଅଭିଯାନ କର୍ତ୍ତୃପକ୍ଷଙ୍କୁ କିପରି ଲେଖେ"], "These rules remind and limit. They never send anything.": ["ये नियम याद दिलाते हैं और सीमा तय करते हैं। ये कुछ नहीं भेजते।", "ଏହି ନିୟମ ମନେପକାଏ ଓ ସୀମା ସ୍ଥିର କରେ। ଏହା କିଛି ପଠାଏ ନାହିଁ।"],
  "When to write": ["कब लिखें", "କେବେ ଲେଖିବେ"], "When somebody decides to": ["जब कोई तय करे", "ଯେବେ କେହି ସ୍ଥିର କରିବେ"], "One combined, approved submission": ["एक संयुक्त, स्वीकृत प्रस्तुति", "ଗୋଟିଏ ମିଳିତ, ଅନୁମୋଦିତ ଦାଖଲ"], "A summary at certain numbers of signatures": ["तय हस्ताक्षर संख्या पर सारांश", "ନିର୍ଦ୍ଦିଷ୍ଟ ଦସ୍ତଖତ ସଂଖ୍ୟାରେ ସାରାଂଶ"], "A summary at regular times": ["नियमित समय पर सारांश", "ନିୟମିତ ସମୟରେ ସାରାଂଶ"],
  "Numbers of signatures, separated by spaces": ["हस्ताक्षर संख्याएँ, बीच में खाली जगह", "ଦସ୍ତଖତ ସଂଖ୍ୟା, ମଝିରେ ଖାଲି ସ୍ଥାନ"], "Every how many days": ["कितने दिन पर", "କେତେ ଦିନରେ ଥରେ"], "Starting on": ["शुरू की तिथि", "ଆରମ୍ଭ ତାରିଖ"],
  "A second person must approve each letter": ["हर पत्र को दूसरा व्यक्ति स्वीकृत करे", "ପ୍ରତ୍ୟେକ ପତ୍ର ଦ୍ୱିତୀୟ ବ୍ୟକ୍ତି ଅନୁମୋଦନ କରିବେ"], "Show signatures by district with the district office": ["ज़िले के अनुसार हस्ताक्षर और ज़िला कार्यालय दिखाएँ", "ଜିଲ୍ଲା ଅନୁସାରେ ଦସ୍ତଖତ ଓ ଜିଲ୍ଲା କାର୍ଯ୍ୟାଳୟ ଦେଖାନ୍ତୁ"],
  "Allow letters of single supporters who agreed": ["सहमति देने वाले अलग-अलग समर्थकों के पत्र होने दें", "ସମ୍ମତି ଦେଇଥିବା ପୃଥକ ସମର୍ଥକଙ୍କ ପତ୍ର ଅନୁମତି ଦିଅନ୍ତୁ"], "Days between two letters to the same office": ["एक ही कार्यालय को दो पत्रों के बीच के दिन", "ଗୋଟିଏ କାର୍ଯ୍ୟାଳୟକୁ ଦୁଇ ପତ୍ର ମଧ୍ୟରେ ଦିନ"], "Save rules": ["नियम सहेजें", "ନିୟମ ସଞ୍ଚୟ କରନ୍ତୁ"], "The rules are saved.": ["नियम सहेजे गए।", "ନିୟମ ସଞ୍ଚୟ ହୋଇଛି।"],
  // letter
  "Add the signature summary": ["हस्ताक्षर सारांश जोड़ें", "ଦସ୍ତଖତ ସାରାଂଶ ଯୋଡ଼ନ୍ତୁ"], "The summary was added at the end of the letter. Read it before you go on.": ["सारांश पत्र के अंत में जोड़ा गया। आगे बढ़ने से पहले उसे पढ़ें।", "ସାରାଂଶ ପତ୍ର ଶେଷରେ ଯୋଡ଼ାଯାଇଛି। ଆଗକୁ ଯିବା ପୂର୍ବରୁ ପଢ଼ନ୍ତୁ।"],
  "Print or save as PDF": ["प्रिंट करें या PDF सहेजें", "ପ୍ରିଣ୍ଟ କରନ୍ତୁ କିମ୍ବା PDF ସଞ୍ଚୟ କରନ୍ତୁ"], "Somebody else can approve it now from the history.": ["अब कोई दूसरा व्यक्ति इसे इतिहास से स्वीकृत कर सकता है।", "ଏବେ ଅନ୍ୟ କେହି ଇତିହାସରୁ ଏହାକୁ ଅନୁମୋଦନ କରିପାରିବେ।"],
  "Letters to these offices": ["इन कार्यालयों को पत्र", "ଏହି କାର୍ଯ୍ୟାଳୟକୁ ପତ୍ର"], "Open letters": ["पत्र खोलें", "ପତ୍ର ଖୋଲନ୍ତୁ"], "Prepare a letter": ["पत्र तैयार करें", "ପତ୍ର ପ୍ରସ୍ତୁତ କରନ୍ତୁ"], "Your drafts": ["आपके मसौदे", "ଆପଣଙ୍କ ଚିଠା"], "Save the campaign first. Letters use the offices that are saved with it.": ["पहले अभियान सहेजें। पत्र उसके साथ सहेजे गए कार्यालयों का उपयोग करते हैं।", "ପ୍ରଥମେ ଅଭିଯାନ ସଞ୍ଚୟ କରନ୍ତୁ। ପତ୍ର ସେଥିରେ ସଞ୍ଚିତ କାର୍ଯ୍ୟାଳୟ ବ୍ୟବହାର କରେ।"], "Close": ["बंद करें", "ବନ୍ଦ କରନ୍ତୁ"],
  // refusals
  "This letter is closed. Open it again first.": ["यह पत्र बंद है। पहले इसे फिर खोलें।", "ଏହି ପତ୍ର ବନ୍ଦ ଅଛି। ପ୍ରଥମେ ପୁଣି ଖୋଲନ୍ତୁ।"], "In this campaign a second person approves each letter. Ask for approval.": ["इस अभियान में हर पत्र दूसरा व्यक्ति स्वीकृत करता है। स्वीकृति माँगें।", "ଏହି ଅଭିଯାନରେ ପ୍ରତ୍ୟେକ ପତ୍ର ଦ୍ୱିତୀୟ ବ୍ୟକ୍ତି ଅନୁମୋଦନ କରନ୍ତି। ଅନୁମୋଦନ ମାଗନ୍ତୁ।"],
  "This office was written to recently. The campaign's rules ask for more days in between.": ["इस कार्यालय को हाल ही में लिखा गया था। अभियान के नियम बीच में और दिन माँगते हैं।", "ଏହି କାର୍ଯ୍ୟାଳୟକୁ ନିକଟରେ ଲେଖାଯାଇଥିଲା। ଅଭିଯାନ ନିୟମ ମଝିରେ ଅଧିକ ଦିନ ଚାହେଁ।"], "This campaign does not allow letters of single supporters.": ["यह अभियान अलग-अलग समर्थकों के पत्र की अनुमति नहीं देता।", "ଏହି ଅଭିଯାନ ପୃଥକ ସମର୍ଥକଙ୍କ ପତ୍ର ଅନୁମତି ଦିଏ ନାହିଁ।"],
  "Add the office's number, a document or a secure web address.": ["कार्यालय की संख्या, दस्तावेज़ या सुरक्षित वेब पता जोड़ें।", "କାର୍ଯ୍ୟାଳୟର ସଂଖ୍ୟା, ଦଲିଲ କିମ୍ବା ସୁରକ୍ଷିତ ୱେବ୍ ଠିକଣା ଯୋଡ଼ନ୍ତୁ।"], "The web address must begin with https://.": ["वेब पता https:// से शुरू होना चाहिए।", "ୱେବ୍ ଠିକଣା https:// ରୁ ଆରମ୍ଭ ହେବା ଆବଶ୍ୟକ।"], "Twenty pieces of evidence are kept already.": ["बीस प्रमाण पहले से रखे हैं।", "କୋଡ଼ିଏଟି ପ୍ରମାଣ ଆଗରୁ ରଖାଯାଇଛି।"],
  "This person may not open the history of this campaign.": ["यह व्यक्ति इस अभियान का इतिहास नहीं खोल सकता।", "ଏହି ବ୍ୟକ୍ତି ଏହି ଅଭିଯାନର ଇତିହାସ ଖୋଲିପାରିବେ ନାହିଁ।"], "This summary was begun already, or it is not due.": ["यह सारांश पहले ही शुरू हो चुका है, या अभी देय नहीं है।", "ଏହି ସାରାଂଶ ଆଗରୁ ଆରମ୍ଭ ହୋଇଛି, କିମ୍ବା ଏବେ ଦେୟ ନୁହେଁ।"],
  "These rules do not fit together. Check the numbers and dates.": ["ये नियम आपस में मेल नहीं खाते। संख्याएँ और तिथियाँ जाँचें।", "ଏହି ନିୟମ ପରସ୍ପର ମେଳ ଖାଉନାହିଁ। ସଂଖ୍ୟା ଓ ତାରିଖ ଯାଞ୍ଚ କରନ୍ତୁ।"], "Somebody changed the rules in the meantime. They were opened again.": ["इस बीच किसी ने नियम बदल दिए। उन्हें फिर खोला गया है।", "ଇତିମଧ୍ୟରେ କେହି ନିୟମ ବଦଳାଇଛନ୍ତି। ତାହା ପୁଣି ଖୋଲାଯାଇଛି।"],
  "Your organisation has locked the authority settings.": ["आपके संगठन ने प्राधिकारी सेटिंग बंद रखी है।", "ଆପଣଙ୍କ ସଂଗଠନ କର୍ତ୍ତୃପକ୍ଷ ସେଟିଂ ବନ୍ଦ ରଖିଛି।"], "Only an administrator of the workspace can allow letters of single supporters.": ["केवल कार्यक्षेत्र का प्रशासक अलग-अलग समर्थकों के पत्र की अनुमति दे सकता है।", "କେବଳ କାର୍ଯ୍ୟକ୍ଷେତ୍ରର ପ୍ରଶାସକ ପୃଥକ ସମର୍ଥକଙ୍କ ପତ୍ର ଅନୁମତି ଦେଇପାରିବେ।"]
};
export function engagementPhrase(language: string, english: string): string {
  const row = engagementRows[english];
  return row && language === "hi" ? row[0] : row && language === "or" ? row[1] : row ? english : phrase(language, english);
}

export const communicationStages = ["draft", "awaiting_approval", "approved", "queued", "sent", "delivered", "failed", "manually_submitted", "acknowledged", "response_received", "follow_up_due", "escalated", "closed", "withdrawn"] as const;
export type CommunicationStage = typeof communicationStages[number];
export const stageWords: Record<CommunicationStage, [string, "plain" | "ok" | "wait" | "bad" | "brand"]> = {
  draft: ["Draft", "plain"], awaiting_approval: ["Waiting for approval", "wait"], approved: ["Approved, not sent", "wait"], queued: ["Waiting to be sent", "wait"], sent: ["Handed to the message service", "wait"],
  delivered: ["Delivered, confirmed", "ok"], failed: ["Did not go through", "bad"], manually_submitted: ["Handed in, recorded by hand", "brand"], acknowledged: ["Receipt confirmed by the office", "ok"], response_received: ["Answer received", "ok"],
  follow_up_due: ["Follow-up due", "wait"], escalated: ["Taken to a higher office", "brand"], closed: ["Closed", "plain"], withdrawn: ["Withdrawn", "plain"]
};
export const outcomes = [["accepted", "Accepted"], ["partly_accepted", "Partly accepted"], ["rejected", "Refused"], ["no_answer", "No answer"], ["other", "Something else"]] as const;
export const engagementEvents: Record<string, string> = {
  approval_requested: "Approval asked for", approval_declined: "Sent back to the writer", acknowledged: "Receipt confirmed by the office", reference_recorded: "Reference number recorded", escalated: "Taken to a higher office",
  closed: "Closed", reopened: "Opened again", assigned: "Responsibility given", evidence_added: "Evidence added", summary_linked: "Begun as a summary"
};

/** The counted signatures as a paragraph for a letter. Numbers and districts only. */
export interface SignatureSummary { verified: number; waiting: number; districts: { name: string; count: number }[]; districtsNotNamed: number; on: string }
export function signatureSummaryText(summary: SignatureSummary, locale: "en" | "hi" | "or"): string {
  const n = (value: number) => value.toLocaleString(`${locale}-IN`), day = new Date(`${summary.on}T00:00:00+05:30`).toLocaleDateString(`${locale}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" });
  const places = summary.districts.map(({ name, count }) => `${name} ${n(count)}`).join(", ");
  const [first, by, rest] = {
    en: [`By ${day}, ${n(summary.verified)} people had signed this petition and their signatures had been checked.`, "By district", `Districts with fewer than ten signatures, not named here: ${n(summary.districtsNotNamed)}.`],
    hi: [`${day} तक ${n(summary.verified)} लोगों ने इस याचिका पर हस्ताक्षर किए और उनकी जाँच हुई।`, "ज़िले के अनुसार", `दस से कम हस्ताक्षर वाले ज़िले, जिनके नाम यहाँ नहीं हैं: ${n(summary.districtsNotNamed)}।`],
    or: [`${day} ସୁଦ୍ଧା ${n(summary.verified)} ଜଣ ଏହି ଆବେଦନରେ ଦସ୍ତଖତ କରିଛନ୍ତି ଓ ତାହା ଯାଞ୍ଚ ହୋଇଛି।`, "ଜିଲ୍ଲା ଅନୁସାରେ", `ଦଶରୁ କମ୍ ଦସ୍ତଖତ ଥିବା ଜିଲ୍ଲା, ଯାହାର ନାମ ଏଠାରେ ନାହିଁ: ${n(summary.districtsNotNamed)}।`]
  }[locale];
  return [first, places && `${by}: ${places}.`, places && summary.districtsNotNamed > 0 && rest].filter(Boolean).join(" ");
}
