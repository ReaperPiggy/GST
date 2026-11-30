// lexicon.js — Hinglish / Hindi vocabulary for the voice parser.
//
// Chrome's hi-IN recogniser returns a mix of Devanagari and Roman script
// ("शर्मा ट्रेडर्स को 50 पाइप 360 रुपए each"). Every Devanagari word is first
// mapped to a canonical Roman spelling (DEV_WORDS, or rule-based
// transliteration as a fallback), so the rest of the parser only deals with
// Roman Hinglish.

import { devKey } from './script.js';

const nfc = (s) => s.normalize('NFC');
const words = (s) => s.trim().split(/\s+/);

// ---------------------------------------------------------------------------
// Numbers. [value, roman spellings, devanagari spellings]. The first Roman
// spelling is the canonical one that Devanagari words are mapped to.
const NUMBER_TABLE = [
  [0, 'zero|shunya|sifar', 'शून्य|सिफ़र'],
  [1, 'ek', 'एक'], [2, 'do', 'दो'], [3, 'teen|tiin', 'तीन'], [4, 'char|chaar', 'चार'],
  [5, 'paanch|panch', 'पांच|पाँच|पाच'], [6, 'chhah|chhe|chheh|chhai|cheh', 'छह|छः|छे|छै'],
  [7, 'saat', 'सात'], [8, 'aath|aat', 'आठ'], [9, 'nau|nao', 'नौ'], [10, 'das|dus|dass', 'दस'],
  [11, 'gyarah|gyara|gyaarah', 'ग्यारह'], [12, 'barah|baarah|baara', 'बारह'], [13, 'terah', 'तेरह'],
  [14, 'chaudah|chauda|chodah', 'चौदह'], [15, 'pandrah|pandra|pandhra', 'पंद्रह|पन्द्रह'],
  [16, 'solah|sola', 'सोलह'], [17, 'satrah|satra|sattrah', 'सत्रह'],
  [18, 'atharah|athara|attharah|athaarah|atthara', 'अठारह'], [19, 'unnis|unees|unnees|unis', 'उन्नीस'],
  [20, 'bees|bis', 'बीस'], [21, 'ikkis|ikkees|ekkis', 'इक्कीस'], [22, 'bais|baees|baais|baaees', 'बाईस'],
  [23, 'teis|teees|teyis', 'तेईस'], [24, 'chaubis|chaubees|chobis', 'चौबीस'],
  [25, 'pachis|pachees|pachchis|pachchees|pacchis', 'पच्चीस'], [26, 'chhabbis|chhabbees|chabbis', 'छब्बीस'],
  [27, 'sattais|sattaees|satais', 'सत्ताईस'], [28, 'atthais|athais|atthaees|athaees', 'अट्ठाईस|अठाईस'],
  [29, 'untis|untees|unatis', 'उनतीस'], [30, 'tees|tis', 'तीस'], [31, 'iktis|ikattis|iktees|ikattees', 'इकतीस|इकत्तीस'],
  [32, 'battis|battees|batis', 'बत्तीस'], [33, 'taintis|tetis|taintees|tentis', 'तैंतीस|तेतीस'],
  [34, 'chautis|chauntis|chautees|chontis', 'चौंतीस|चौतीस'], [35, 'paintis|paintees|pentis', 'पैंतीस'],
  [36, 'chhattis|chhattees|chattis', 'छत्तीस'], [37, 'saintis|saintees|sentis', 'सैंतीस'],
  [38, 'adtis|artis|adtees|adhtis', 'अड़तीस'], [39, 'untalis|untalees|unchalis', 'उनतालीस'],
  [40, 'chalis|chaalis|chalees|chaalees', 'चालीस'], [41, 'iktalis|iktalees|ektalis', 'इकतालीस'],
  [42, 'bayalis|bayalees|biyalis', 'बयालीस'], [43, 'taintalis|tetalis|taintalees', 'तैंतालीस'],
  [44, 'chavalis|chawalis|chauvalis', 'चवालीस|चौवालीस'], [45, 'paintalis|paintalees|pentalis', 'पैंतालीस'],
  [46, 'chhiyalis|chhiyalees|chhiyaalis', 'छियालीस'], [47, 'saintalis|saintalees', 'सैंतालीस'],
  [48, 'adtalis|artalis|adtalees', 'अड़तालीस'], [49, 'unchas|unchaas', 'उनचास'],
  [50, 'pachaas|pachas|pachchas', 'पचास'], [51, 'ikyavan|ikyawan|ikyaavan', 'इक्यावन'],
  [52, 'bavan|baawan|bawan|baavan', 'बावन'], [53, 'tirpan|trepan|tirepan', 'तिरपन'],
  [54, 'chauvan|chauwan|chouvan', 'चौवन'], [55, 'pachpan', 'पचपन'], [56, 'chhappan|chappan', 'छप्पन'],
  [57, 'sattavan|sattawan', 'सत्तावन'], [58, 'atthavan|athawan|atthawan', 'अट्ठावन'],
  [59, 'unsath|unsaath', 'उनसठ'], [60, 'saath|sath', 'साठ'], [61, 'iksath|iksaath', 'इकसठ'],
  [62, 'basath|baasath', 'बासठ'], [63, 'tirsath|tirsaath', 'तिरसठ'], [64, 'chausath|chaunsath', 'चौंसठ'],
  [65, 'painsath|pensath', 'पैंसठ'], [66, 'chhiyasath|chhiyaasath', 'छियासठ'],
  [67, 'sadsath|sarsath', 'सड़सठ|सरसठ'], [68, 'adsath|arsath', 'अड़सठ'], [69, 'unhattar', 'उनहत्तर'],
  [70, 'sattar', 'सत्तर'], [71, 'ikhattar|ikahattar', 'इकहत्तर'], [72, 'bahattar|behattar', 'बहत्तर'],
  [73, 'tihattar', 'तिहत्तर'], [74, 'chauhattar', 'चौहत्तर'], [75, 'pachhattar|pachattar', 'पचहत्तर'],
  [76, 'chhihattar|chihattar', 'छिहत्तर'], [77, 'sathattar|satahattar', 'सतहत्तर'],
  [78, 'athhattar|athattar', 'अठहत्तर'], [79, 'unasi|unyasi', 'उन्यासी|उनासी'], [80, 'assi|assee', 'अस्सी'],
  [81, 'ikyasi|ikyaasi', 'इक्यासी'], [82, 'bayasi|biyasi', 'बयासी'], [83, 'tirasi|tiraasi', 'तिरासी'],
  [84, 'chaurasi|chauraasi', 'चौरासी'], [85, 'pachasi|pachaasi', 'पचासी'], [86, 'chhiyasi|chhiyaasi', 'छियासी'],
  [87, 'sattasi|sattaasi', 'सत्तासी'], [88, 'atthasi|athasi', 'अट्ठासी'], [89, 'navasi|nawasi', 'नवासी'],
  [90, 'nabbe|nabbey', 'नब्बे'], [91, 'ikyanve|ikyanave', 'इक्यानवे'], [92, 'banve|baanve', 'बानवे'],
  [93, 'tiranve|tiraanve', 'तिरानवे'], [94, 'chauranve|chouranve', 'चौरानवे'], [95, 'pachanve|pachaanve', 'पचानवे'],
  [96, 'chhiyanve|chhiyaanve', 'छियानवे'], [97, 'sattanve|sattaanve', 'सत्तानवे'],
  [98, 'atthanve|athanve', 'अट्ठानवे'], [99, 'ninyanve|ninyanave', 'निन्यानवे'],
  // fractional "units"
  [1.5, 'dedh|derh', 'डेढ़|डेढ'], [2.5, 'dhai|dhaai|adhai', 'ढाई|अढ़ाई'], [0.5, 'aadha|adha|half', 'आधा'],
];

const ENGLISH_UNITS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen';
const ENGLISH_TENS = 'twenty thirty forty fifty sixty seventy eighty ninety';

export const NUM_WORDS = new Map();
export const DEV_WORDS = new Map();

for (const [value, roman, dev] of NUMBER_TABLE) {
  const romans = roman.split('|');
  romans.forEach((w) => NUM_WORDS.set(w, value));
  dev.split('|').forEach((w) => DEV_WORDS.set(nfc(w), romans[0]));
}
words(ENGLISH_UNITS).forEach((w, i) => NUM_WORDS.set(w, i));
words(ENGLISH_TENS).forEach((w, i) => NUM_WORDS.set(w, (i + 2) * 10));

export const MULTIPLIERS = new Map([
  ['sau', 100], ['hundred', 100],
  ['hazaar', 1000], ['hazar', 1000], ['hajar', 1000], ['hajaar', 1000], ['hazzar', 1000], ['thousand', 1000],
  ['lakh', 1e5], ['laakh', 1e5], ['lac', 1e5], ['lakhs', 1e5],
  ['crore', 1e7], ['karod', 1e7], ['karor', 1e7],
]);

// "saade teen sau" = 350, "sava do sau" = 225, "paune teen sau" = 275
export const FRACTIONS = new Map([
  ['saade', 0.5], ['sade', 0.5], ['saadhe', 0.5], ['sadhe', 0.5], ['saare', 0.5],
  ['sava', 0.25], ['sawa', 0.25], ['savaa', 0.25],
  ['paune', -0.25], ['pone', -0.25], ['paun', -0.25],
]);

// ---------------------------------------------------------------------------
// Keywords (Roman). Devanagari forms reach these through DEV_WORDS.
const KEYWORD_TABLE = {
  RS: 'rs rupaye rupaiye rupay rupaya rupees rupee rupiya rupiye rupe rupya inr rupaiya ruppe ruppee rupaye',
  PCT: 'percent pratishat percentage parsent persent pct takka fisadi pratisat',
  GST: 'gst tax taxes',
  IGST: 'igst',
  EACH: 'each eech ich prati pratyek per',
  AND: 'aur and plus tatha',
  KO: 'ko',
  FORA: 'for',
  RATE: 'rate rete bhav bhaav price prize daam keemat kimat mulya at',
  QTY: 'quantity qty kwantiti quantiti kwantity matra maatra sankhya ginti',
  CUSTOMER: 'customer kastamar costumer grahak party naam name',
  ITEM: 'item saman samaan maal product cheez',
  STATE: 'state rajya',
  YES: 'confirm conform haan han haa yes ok okay done bilkul theek thik sahi',
  NO: 'cancel radd nahi nahin mat',
};
export const KEYWORDS = new Map();
for (const [kw, list] of Object.entries(KEYWORD_TABLE)) words(list).forEach((w) => KEYWORDS.set(w, kw));

const UNIT_TABLE = {
  pcs: 'piece pieces pcs pc peace nag nos',
  kg: 'kg kgs kilo kilos kilogram',
  g: 'gram grams gm',
  bag: 'bag bags bori boriya katta katte',
  box: 'box boxes peti petiyan dabba dabbe carton cartons',
  ltr: 'litre liter litres liters ltr',
  mtr: 'meter metre meters metres mtr',
  ft: 'feet foot ft',
  dozen: 'dozen darjan',
  pkt: 'packet packets pkt pack',
  bundle: 'bundle bundles bandal',
  roll: 'roll rolls',
  coil: 'coil coils',
  ton: 'ton tons tonne',
  qtl: 'quintal quintals kuntal kwintal',
  set: 'set sets',
  pair: 'pair pairs jodi',
};
export const UNITS = new Map();
for (const [unit, list] of Object.entries(UNIT_TABLE)) words(list).forEach((w) => UNITS.set(w, unit));
export const UNIT_LABELS = Object.keys(UNIT_TABLE);

export const SIZE_WORDS = new Set(words('inch inches mm sut soot'));

// Udhaar (credit) words, as they come out of transliteration: उधार / ઉધાર / ਉਧਾਰ / ଉଧାର → udhar,
// बाकी / বাকি / బాకీ / ಬಾಕಿ → baki, ബാക്കി → bakki, பாக்கி → pakki, கடன் / കടം → katan, అప్పు → appu.
export const DUE_WORDS = new Set(words(`
  udhar udhaar udhari udhaari baki baaki baqi bakki baakki pakki katan kadan appu credit unpaid pending due dues
`));

// "I have to pay" verbs (the shop owes a supplier), as transliterated: देने / देना, चुकाना, भरना;
// দিতে (bn), द्यायचे / देणे (mr), આપવાના / ચૂકવવાના (gu), ਦੇਣੇ (pa), கொடுக்கணும் (ta), ఇవ్వాలి / కట్టాలి (te),
// ಕೊಡಬೇಕು (kn), കൊടുക്കണം (ml), ଦେବାକୁ (or).
export const OWE_WORDS = new Set(words(`
  dena dene deni chukana chukane chukani bharna bharne lautana lotana dite dyayche dyayache apvana chookavvana
  kotukkanum kotukk ivvali kattali kodbeku kodbekagide kotukkanan kotukkanunt debaku
`));

// Words that never form part of an item or a customer name.
export const FILLERS = new Set([...OWE_WORDS, ...words(`
  bill banao bana banado banaiye banaye banana invoice naya nayi order please plz pls ji bhai bhaiya
  sir madam hai hain tha the ka ki ke se pe par me mein main wala wale wali waale vala vale lagao laga
  lagana lagega lagaye lagaiye lage lagake dena dijiye dedo kar karo kare karein karna kijiye kijie karke
  kardo kardena lagado banado likhdo rakhdo badaldo daldo total jodo jod add a an of to is are sab sabhi
  lo lijiye likho likh hisaab hisab with only sirf bas aaj abhi hello hi uh um hmm acha accha achha
  matlab yaani yani diya chahiye chaiye denge bhejo bhej liye lie badal badlo change ye yeh isko usko
  de den dein kal hua hui hue from was were many this that rakho rakh rakhna rakhiye cash nakad naqad baad later
`), ...DUE_WORDS]);

// Words that suggest a leading phrase is a business / customer name.
export const BUSINESS_WORDS = new Set(words(`
  traders trader trading enterprises enterprise stores store general kirana hardware sanitary
  electricals electrical builders construction constructions brothers bros sons company co agency
  agencies mart suppliers supplier distributors shop dukaan center centre house point world industries
  ji bhai seth sahab saheb
`));

// ---------------------------------------------------------------------------
// Multi-word phrases, rewritten before classification (Roman, lower case).
export const PHRASES = [
  // verbs: "quantity 60 kar do" must not turn "do" into the number 2
  ['kar do', ''], ['kar de', ''], ['kar dena', ''], ['kar dijiye', ''], ['kar dijie', ''], ['kar den', ''],
  ['kar dein', ''], ['kar dijiyega', ''], ['de do', ''], ['laga do', ''], ['laga dena', ''], ['bana do', ''],
  ['likh do', ''], ['rakh do', ''], ['badal do', ''], ['daal do', ''], ['dal do', ''], ['jod do', ''],
  ['change kar', ''], ['kar lo', ''],
  // "each"
  ['har ek', 'each'], ['har piece', 'each'], ['per piece', 'each'], ['per pc', 'each'], ['per pcs', 'each'],
  ['per nag', 'each'], ['ek ka', 'each'],
  // customer markers: "<name> ke liye", "<name> ke naam", "<name> ka bill"
  ['ke naam se', '__forb'], ['ke naam pe', '__forb'], ['ke naam par', '__forb'], ['ke naam ka', '__forb'],
  ['ke liye', '__forb'], ['ke lie', '__forb'], ['keliye', '__forb'], ['ke naam', '__forb'], ['ke name', '__forb'],
  ['ka bill', '__forb'],
  ['ke saath', ''], ['ke sath', ''],
  // rate markers
  ['ke rate se', 'rate'], ['ke rate par', 'rate'], ['ke rate pe', 'rate'], ['ke bhav se', 'rate'],
  ['ke bhav', 'rate'], ['ke hisaab se', 'rate'], ['ke hisab se', 'rate'], ['ke daam par', 'rate'],
  ['ka rate', 'rate'], ['ki rate', 'rate'], ['ka bhav', 'rate'], ['ka daam', 'rate'],
  // spelled-out GST
  ['i g s t', 'igst'], ['g s t', 'gst'], ['g st', 'gst'], ['ji es ti', 'gst'], ['jee es tee', 'gst'],
  ['per cent', 'percent'],
  ['bina gst', '__nogst'], ['no gst', '__nogst'], ['gst nahi', '__nogst'], ['gst nahin', '__nogst'],
  ['without gst', '__nogst'], ['gst free', '__nogst'], ['bina tax', '__nogst'], ['tax free', '__nogst'],
  // "ek bill banao" must not create a quantity of 1
  ['ek bill', 'bill'], ['ek naya', 'naya'], ['ek order', 'order'], ['ek invoice', 'invoice'],
  // re-record
  ['wapas suno', '__rerecord'], ['vapas suno', '__rerecord'], ['dobara suno', '__rerecord'],
  ['phir se', '__rerecord'], ['fir se', '__rerecord'], ['re record', '__rerecord'], ['wapas', '__rerecord'],
  ['vapas', '__rerecord'], ['dobara', '__rerecord'], ['dubara', '__rerecord'], ['rerecord', '__rerecord'],
  ['start over', '__rerecord'], ['start again', '__rerecord'], ['record again', '__rerecord'],
  ['say again', '__rerecord'], ['try again', '__rerecord'], ['listen again', '__rerecord'],
  // inter-state supply hints
  ['inter state', '__inter'], ['interstate', '__inter'], ['out of state', '__inter'], ['bahar ka', '__inter'],
  ['bahar ke', '__inter'], ['dusre state', '__inter'], ['dusre rajya', '__inter'], ['other state', '__inter'],
  // sizes
  ['half inch', '0.5 inch'], ['aadha inch', '0.5 inch'], ['adha inch', '0.5 inch'],
];

// ---------------------------------------------------------------------------
// GST state list with GSTIN state codes and spoken aliases.
export const STATES = [
  ['Jammu & Kashmir', '01', 'jammu kashmir|jammu and kashmir|jammu|kashmir'],
  ['Himachal Pradesh', '02', 'himachal pradesh|himachal'],
  ['Punjab', '03', 'punjab|panjab'],
  ['Chandigarh', '04', 'chandigarh'],
  ['Uttarakhand', '05', 'uttarakhand|uttaranchal'],
  ['Haryana', '06', 'haryana|hariyana'],
  ['Delhi', '07', 'delhi|dilli|new delhi'],
  ['Rajasthan', '08', 'rajasthan'],
  ['Uttar Pradesh', '09', 'uttar pradesh|up|u p'],
  ['Bihar', '10', 'bihar'],
  ['Sikkim', '11', 'sikkim'],
  ['Arunachal Pradesh', '12', 'arunachal pradesh|arunachal'],
  ['Nagaland', '13', 'nagaland'],
  ['Manipur', '14', 'manipur'],
  ['Mizoram', '15', 'mizoram'],
  ['Tripura', '16', 'tripura'],
  ['Meghalaya', '17', 'meghalaya'],
  ['Assam', '18', 'assam'],
  ['West Bengal', '19', 'west bengal|paschim bengal|bengal|bangal'],
  ['Jharkhand', '20', 'jharkhand'],
  ['Odisha', '21', 'odisha|orissa'],
  ['Chhattisgarh', '22', 'chhattisgarh|chattisgarh'],
  ['Madhya Pradesh', '23', 'madhya pradesh|mp|m p'],
  ['Gujarat', '24', 'gujarat|gujrat'],
  ['Dadra & Nagar Haveli and Daman & Diu', '26', 'daman|diu|dadra|silvassa'],
  ['Maharashtra', '27', 'maharashtra|maharastra'],
  ['Karnataka', '29', 'karnataka'],
  ['Goa', '30', 'goa'],
  ['Lakshadweep', '31', 'lakshadweep'],
  ['Kerala', '32', 'kerala|kerla'],
  ['Tamil Nadu', '33', 'tamil nadu|tamilnadu'],
  ['Puducherry', '34', 'puducherry|pondicherry'],
  ['Andaman & Nicobar', '35', 'andaman'],
  ['Telangana', '36', 'telangana'],
  ['Andhra Pradesh', '37', 'andhra pradesh|andhra'],
  ['Ladakh', '38', 'ladakh'],
];
export const STATE_NAMES = STATES.map((s) => s[0]);
export const STATE_CODE = Object.fromEntries(STATES.map(([n, c]) => [n, c]));
for (const [name, , aliases] of STATES) {
  for (const a of aliases.split('|')) PHRASES.push([a, `__state:${name}`]);
}
// longest phrase first so "uttar pradesh" wins over "up"-style short aliases
PHRASES.sort((a, b) => b[0].split(' ').length - a[0].split(' ').length);

// ---------------------------------------------------------------------------
// Devanagari → Roman dictionary (keywords, fillers, business words, common
// surnames, items, states). Unknown words fall back to transliteration.
const DEV_TABLE = `
रुपये:rupaye रुपए:rupaye रुपया:rupaye रूपए:rupaye रूपये:rupaye रुपयों:rupaye रुपैया:rupaye रु:rs
प्रतिशत:percent परसेंट:percent पर्सेंट:percent फीसदी:percent फ़ीसदी:percent टका:percent
जीएसटी:gst जी.एस.टी:gst टैक्स:tax आईजीएसटी:igst ईच:each इच:each प्रति:per प्रत्येक:each हर:har
और:aur को:ko लिए:liye लिये:liye नाम:naam रेट:rate भाव:bhav दाम:daam कीमत:keemat मूल्य:mulya
मात्रा:quantity क्वांटिटी:quantity क्वानटिटी:quantity संख्या:quantity ग्राहक:customer कस्टमर:customer
पार्टी:party आइटम:item सामान:saman माल:maal चीज़:cheez चीज:cheez राज्य:state स्टेट:state
हाँ:haan हां:haan ठीक:theek कन्फर्म:confirm सही:sahi ओके:ok कैंसल:cancel रद्द:radd नहीं:nahi नही:nahi मत:mat
बिना:bina बाहर:bahar दूसरे:dusre वापस:wapas सुनो:suno दोबारा:dobara फिर:phir से:se के:ke का:ka की:ki
है:hai हैं:hain में:mein पे:pe पर:par वाले:wale वाला:wala वाली:wali लगाओ:lagao लगाना:lagana लगा:laga
लगेगा:lagega बिल:bill बनाओ:banao बना:bana बनाइए:banaiye नया:naya जी:ji भाई:bhai कर:kar करो:karo
करदो:kardo दे:de दीजिए:dijiye दीजिये:dijiye दें:den डाल:daal बदल:badal बदलो:badlo रख:rakh लिख:likh
जोड़:jod जोड़ो:jodo साथ:with इस:is हफ्ते:hafte हफ़्ते:hafte हफ्ता:hafta हफ़्ता:hafta सप्ताह:hafte
कितने:kitne कितना:kitna कितनी:kitni बिके:bike बिका:bika बिकी:biki बिक्री:bikri बेचे:beche बेचा:becha
सबसे:sabse ज्यादा:zyada ज़्यादा:zyada जादा:zyada आज:aaj कल:kal सेल:sale कुल:total टोटल:total
महीने:mahine महीना:mahina कौन:kaun कौनसा:kaunsa सा:sa क्या:kya हुई:hui हुआ:hua हुए:hue कमाई:kamai
हिसाब:hisaab सौ:sau हज़ार:hazaar हजार:hazaar लाख:lakh करोड़:crore करोड:crore साढ़े:saade साढे:saade
सवा:sava पौने:paune
पीस:piece नग:nag किलो:kilo केजी:kg ग्राम:gram बोरी:bori बैग:bag कट्टा:katta कट्टे:katta पेटी:peti
डिब्बा:dabba डिब्बे:dabba कार्टन:carton बॉक्स:box लीटर:litre मीटर:meter फुट:feet फीट:feet
दर्जन:dozen पैकेट:packet बंडल:bundle रोल:roll कॉइल:coil टन:ton कुंटल:quintal क्विंटल:quintal सेट:set
जोड़ी:jodi जोडी:jodi इंच:inch सूत:sut
ट्रेडर्स:traders ट्रेडर:trader ट्रेडिंग:trading एंटरप्राइजेज:enterprises एंटरप्राइज़ेज़:enterprises
इंटरप्राइजेज:enterprises एंटरप्राइज:enterprise स्टोर्स:stores स्टोर:store जनरल:general किराना:kirana
हार्डवेयर:hardware सेनेटरी:sanitary सैनिटरी:sanitary इलेक्ट्रिकल्स:electricals इलेक्ट्रिकल:electrical
बिल्डर्स:builders कंस्ट्रक्शन:construction कंस्ट्रक्शंस:constructions ब्रदर्स:brothers एंड:and
संस:sons सन्स:sons कंपनी:company एजेंसी:agency एजेंसीज:agencies मार्ट:mart सप्लायर्स:suppliers
डिस्ट्रीब्यूटर्स:distributors शॉप:shop दुकान:dukaan सेंटर:center हाउस:house पॉइंट:point वर्ल्ड:world
न्यू:new इंडिया:india इंडस्ट्रीज:industries
शर्मा:sharma वर्मा:verma गुप्ता:gupta अग्रवाल:agarwal अगरवाल:agarwal सिंह:singh पटेल:patel खान:khan
यादव:yadav मेहता:mehta जैन:jain रेड्डी:reddy कुमार:kumar शाह:shah जोशी:joshi मिश्रा:mishra
तिवारी:tiwari चौधरी:chaudhary बंसल:bansal गोयल:goyal मित्तल:mittal सेठ:seth लाल:lal चंद:chand राम:ram
श्री:shri कपूर:kapoor मल्होत्रा:malhotra अरोड़ा:arora पांडे:pandey पाण्डेय:pandey दुबे:dubey शुक्ला:shukla
त्रिपाठी:tripathi ठाकुर:thakur राठौर:rathore चौहान:chauhan गर्ग:garg सक्सेना:saxena श्रीवास्तव:srivastava
बाबू:babu राजू:raju रमेश:ramesh सुरेश:suresh महेश:mahesh राजेश:rajesh मुकेश:mukesh दिनेश:dinesh
अनिल:anil सुनील:sunil विजय:vijay अजय:ajay संजय:sanjay राहुल:rahul अमित:amit गणेश:ganesh
लक्ष्मी:laxmi बालाजी:balaji साई:sai कृष्णा:krishna शिव:shiv दुर्गा:durga ओम:om जय:jai गुरु:guru
पाइप:pipe पाइप्स:pipes पीवीसी:pvc सीमेंट:cement एल्बो:elbow एलबो:elbow टेप:tape टेफ्लॉन:teflon
वाल्व:valve बॉल:ball पेंट:paint वॉल:wall वायर:wire तार:taar केबल:cable बल्ब:bulb स्विच:switch
नल:nal टोंटी:tonti सरिया:sariya ईंट:eent रेत:sand चीनी:cheeni शक्कर:shakkar चावल:chawal आटा:atta
दाल:dal तेल:tel साबुन:sabun नमक:namak घी:ghee मैदा:maida बिस्कुट:biscuit चाय:chai पत्ती:patti
गुड़:gud बेसन:besan सूजी:suji मसाला:masala हल्दी:haldi मिर्च:mirch मिर्ची:mirchi धनिया:dhaniya
जीरा:jeera कील:keel पेंच:pech नट:nut बोल्ट:bolt टाइल्स:tiles टाइल:tile ग्लास:glass प्लाई:ply
शीट:sheet टिन:tin ब्रश:brush पुट्टी:putty सॉकेट:socket होल्डर:holder पंखा:pankha ट्यूब:tube
लाइट:light बैटरी:battery दूध:doodh दही:dahi पनीर:paneer अंडे:ande ब्रेड:bread नारियल:nariyal
बादाम:badam काजू:kaju
महाराष्ट्र:maharashtra गुजरात:gujarat दिल्ली:delhi राजस्थान:rajasthan उत्तर:uttar प्रदेश:pradesh
मध्य:madhya पंजाब:punjab हरियाणा:haryana बिहार:bihar कर्नाटक:karnataka तमिलनाडु:tamilnadu
तमिल:tamil नाडु:nadu केरल:kerala तेलंगाना:telangana आंध्र:andhra पश्चिम:paschim बंगाल:bengal
ओडिशा:odisha उड़ीसा:orissa असम:assam झारखंड:jharkhand झारखण्ड:jharkhand छत्तीसगढ़:chhattisgarh
उत्तराखंड:uttarakhand उत्तराखण्ड:uttarakhand हिमाचल:himachal गोवा:goa जम्मू:jammu कश्मीर:kashmir
चंडीगढ़:chandigarh सिक्किम:sikkim अरुणाचल:arunachal नागालैंड:nagaland मणिपुर:manipur मिजोरम:mizoram
मिज़ोरम:mizoram त्रिपुरा:tripura मेघालय:meghalaya पुडुचेरी:puducherry लद्दाख:ladakh यूपी:up एमपी:mp
दमन:daman
`;
for (const pair of words(DEV_TABLE)) {
  const i = pair.lastIndexOf(':');
  DEV_WORDS.set(nfc(pair.slice(0, i)), pair.slice(i + 1));
}

// ---------------------------------------------------------------------------
// Regional billing words, written in each language's own script. They are
// mapped onto Devanagari (script.js) and added to the same dictionary, so the
// parser understands e.g. Tamil "ரூபாய்" or Gujarati "રૂપિયા" as rupees.
// An empty value means "ignore this word" (e.g. Bengali counters টা/টি).
const REGIONAL = {
  bn: `টাকা:rupaye রুপি:rupaye জিএসটি:gst প্রতিটি:each প্রতিটা:each আর:aur এবং:aur পরিমাণ:quantity দাম:rate
    হ্যাঁ:haan ঠিক:theek বাতিল:cancel আবার:wapas ক্রেতা:customer নাম:naam কত:kitne কতগুলো:kitne সপ্তাহে:hafte
    সপ্তাহ:hafte বিক্রি:sale আজ:aaj সবচেয়ে:sabse বেশি:zyada হল:hua এই:this টা: টি: খানা: কেজি:kilo বস্তা:bori
    চিনি:cheeni পাইপ:pipe ট্রেডার্স:traders হার্ডওয়্যার:hardware শতাংশ:percent`,
  mr: `आणि:aur प्रत्येकी:each किती:kitne विकले:bike विक्री:sale आठवड्यात:hafte आठवडा:hafte दर:rate हो:haan
    पुन्हा:wapas नाव:naam या:this झाली:hui साखर:sugar टक्के:percent सर्वात:sabse जास्त:zyada`,
  gu: `રૂપિયા:rupaye જીએસટી:gst દરેક:each અને:aur જથ્થો:quantity ભાવ:rate હા:haan બરાબર:theek રદ:cancel
    ફરીથી:wapas ગ્રાહક:customer નામ:naam કેટલા:kitne કેટલી:kitni કેટલું:kitna વેચાયા:bike વેચાણ:sale આજે:aaj
    અઠવાડિયે:hafte સૌથી:sabse વધુ:zyada આ:this થયું:hua ખાંડ:sugar પાઇપ:pipe ટ્રેડર્સ:traders કિલો:kilo ટકા:percent`,
  pa: `ਰੁਪਏ:rupaye ਜੀਐਸਟੀ:gst ਹਰੇਕ:each ਅਤੇ:aur ਨੂੰ:ko ਮਾਤਰਾ:quantity ਰੇਟ:rate ਹਾਂ:haan ਠੀਕ:theek ਰੱਦ:cancel
    ਦੁਬਾਰਾ:wapas ਗਾਹਕ:customer ਨਾਮ:naam ਕਿੰਨੇ:kitne ਕਿੰਨੀ:kitni ਕਿੰਨਾ:kitna ਵਿਕੇ:bike ਵਿਕਰੀ:sale ਅੱਜ:aaj
    ਹਫ਼ਤੇ:hafte ਇਸ:is ਦੀ:ki ਹੋਈ:hui ਸਭ:sabse ਵੱਧ:zyada ਖੰਡ:sugar ਪਾਈਪ:pipe ਟ੍ਰੇਡਰਜ਼:traders ਟਰੇਡਰਜ਼:traders
    ਸ਼ਰਮਾ:sharma ਕਿਲੋ:kilo ਪ੍ਰਤੀਸ਼ਤ:percent`,
  ta: `ரூபாய்:rupaye ரூ:rs ஜிஎஸ்டி:gst ஒவ்வொன்றும்:each ஒன்றுக்கு:each தலா:each மற்றும்:aur அளவு:quantity
    விலை:rate சரி:haan ஆமாம்:haan ரத்து:cancel மீண்டும்:wapas வாடிக்கையாளர்:customer பெயர்:naam எத்தனை:kitne
    எவ்வளவு:kitna விற்றது:bike விற்பனை:sale இன்று:aaj வாரம்:hafte இந்த:this அதிகம்:zyada கிலோ:kilo
    சர்க்கரை:sugar பைப்:pipe டிரேடர்ஸ்:traders ஷர்மா:sharma சதவீதம்:percent`,
  te: `రూపాయలు:rupaye రూపాయి:rupaye జీఎస్టీ:gst ఒక్కొక్కటి:each మరియు:aur పరిమాణం:quantity ధర:rate సరే:haan
    అవును:haan రద్దు:cancel మళ్ళీ:wapas కస్టమర్:customer పేరు:naam ఎన్ని:kitne ఎంత:kitna అమ్ముడయ్యాయి:bike
    అమ్మకాలు:sale ఈరోజు:aaj వారం:hafte ఈ:this ఎక్కువ:zyada కిలో:kilo చక్కెర:sugar పైపులు:pipe పైపు:pipe
    ట్రేడర్స్:traders శర్మ:sharma శాతం:percent`,
  kn: `ರೂಪಾಯಿ:rupaye ಜಿಎಸ್‌ಟಿ:gst ಪ್ರತಿ:each ಮತ್ತು:aur ಪ್ರಮಾಣ:quantity ಬೆಲೆ:rate ಸರಿ:haan ಹೌದು:haan ರದ್ದು:cancel
    ಮತ್ತೆ:wapas ಗ್ರಾಹಕ:customer ಹೆಸರು:naam ಎಷ್ಟು:kitne ಮಾರಾಟವಾಯಿತು:bike ಮಾರಾಟ:sale ಇಂದು:aaj ವಾರ:hafte ಈ:this
    ಹೆಚ್ಚು:zyada ಕಿಲೋ:kilo ಸಕ್ಕರೆ:sugar ಪೈಪ್:pipe ಟ್ರೇಡರ್ಸ್:traders ಶರ್ಮಾ:sharma ಶೇಕಡಾ:percent`,
  ml: `രൂപ:rupaye ജിഎസ്ടി:gst ഓരോന്നിനും:each പിന്നെ:aur എണ്ണം:quantity വില:rate ശരി:haan അതെ:haan
    റദ്ദാക്കുക:cancel വേണ്ട:cancel വീണ്ടും:wapas പേര്:naam എത്ര:kitne വിറ്റു:bike വിൽപ്പന:sale ഇന്ന്:aaj
    ആഴ്ച:hafte ഈ:this ഏറ്റവും:sabse കിലോ:kilo പഞ്ചസാര:sugar പൈപ്പ്:pipe ട്രേഡേഴ്സ്:traders ശർമ്മ:sharma
    ശതമാനം:percent`,
  or: `ଟଙ୍କା:rupaye ଜିଏସଟି:gst ପ୍ରତି:each ଏବଂ:aur ଆଉ:aur ପରିମାଣ:quantity ଦର:rate ହଁ:haan ଠିକ୍:theek ବାତିଲ୍:cancel
    ବାତିଲ:cancel ପୁଣି:wapas ଗ୍ରାହକ:customer ନାମ:naam କେତେ:kitne ବିକ୍ରି:sale ଆଜି:aaj ସପ୍ତାହରେ:hafte ସପ୍ତାହ:hafte
    ଏହି:this ହେଲା:hua ସବୁଠାରୁ:sabse କିଲୋ:kilo ଚିନି:cheeni ପାଇପ:pipe ଟ୍ରେଡର୍ସ:traders ଶର୍ମା:sharma ପ୍ରତିଶତ:percent`,
};
for (const list of Object.values(REGIONAL)) {
  for (const pair of words(list)) {
    const i = pair.lastIndexOf(':');
    const key = devKey(pair.slice(0, i));
    if (!DEV_WORDS.has(key)) DEV_WORDS.set(key, pair.slice(i + 1));
  }
}

// Case endings that mean "to / for" (the customer marker) in agglutinative
// languages, in their Devanagari-mapped form: Tamil "டிரேடர்ஸுக்கு" → "…ुक्कु".
// Only stripped from the word right before a number.
export const SUFFIXES = {
  bn: ['के'],
  mr: ['ला', 'ना'],
  gu: ['ने'],
  ta: ['वुक्कु', 'ुक्कु', 'क्कु', 'कु'],
  te: ['कि', 'कु'],
  kn: ['क्कॆ', 'गॆ'],
  ml: ['िन्', 'क्क्', 'न्'],
  or: ['ङ्कु', 'कु'],
};

// ---------------------------------------------------------------------------
// Item display names. Hinglish item words → clean invoice names.
export const ITEM_ALIASES = {
  pipe: 'Pipe', paip: 'Pipe', paaip: 'Pipe', pvc: 'PVC', cpvc: 'CPVC', upvc: 'UPVC', gi: 'GI',
  cement: 'Cement', siment: 'Cement', seement: 'Cement', elbow: 'Elbow', elbo: 'Elbow', albo: 'Elbow',
  tape: 'Tape', teflon: 'Teflon', valve: 'Valve', valv: 'Valve', paint: 'Paint', pent: 'Paint',
  wire: 'Wire', vayar: 'Wire', taar: 'Wire', cable: 'Cable', kebal: 'Cable', bulb: 'Bulb', balb: 'Bulb',
  switch: 'Switch', nal: 'Tap', tonti: 'Tap', tap: 'Tap', sariya: 'Sariya', saria: 'Sariya', eent: 'Brick',
  sand: 'Sand', cheeni: 'Sugar', chini: 'Sugar', shakkar: 'Sugar', sugar: 'Sugar', chawal: 'Rice',
  chaval: 'Rice', rice: 'Rice', aata: 'Atta', atta: 'Atta', dal: 'Dal', daal: 'Dal', tel: 'Oil', oil: 'Oil',
  sabun: 'Soap', saabun: 'Soap', soap: 'Soap', namak: 'Salt', salt: 'Salt', ghee: 'Ghee', ghi: 'Ghee',
  maida: 'Maida', biscuit: 'Biscuit', biskut: 'Biscuit', chai: 'Tea', tea: 'Tea', gud: 'Jaggery',
  besan: 'Besan', suji: 'Suji', sooji: 'Suji', keel: 'Nail', nail: 'Nail', pech: 'Screw', screw: 'Screw',
  nut: 'Nut', bolt: 'Bolt', pankha: 'Fan', doodh: 'Milk', ande: 'Eggs', kaju: 'Kaju', badam: 'Badam',
  // regional spellings (after transliteration)
  paeep: 'Pipe', paipu: 'Pipe', paipp: 'Pipe', sakhar: 'Sugar', khand: 'Sugar', charkkarai: 'Sugar',
  chakker: 'Sugar', sakkare: 'Sugar', panchasar: 'Sugar', siment: 'Cement', simend: 'Cement',
};

// HSN codes for common items (looked up by the last word of the item name).
export const HSN = {
  pipe: '3917', elbow: '3917', tee: '3917', cement: '2523', tape: '3919', valve: '8481', tap: '8481',
  paint: '3209', wire: '8544', cable: '8544', bulb: '8539', switch: '8536', sariya: '7214', rod: '7214',
  brick: '6901', sand: '2505', sugar: '1701', rice: '1006', atta: '1101', maida: '1101', dal: '0713',
  oil: '1512', soap: '3401', salt: '2501', ghee: '0405', biscuit: '1905', tea: '0902', jaggery: '1701',
  besan: '1106', nail: '7317', screw: '7318', nut: '7318', bolt: '7318', fan: '8414', milk: '0401',
  tile: '6907', glass: '7005', putty: '3214', brush: '9603', battery: '8506', socket: '8536',
};

export const GST_SLABS = [0, 5, 12, 18, 28, 40];
