/**
 * Hindi and Hinglish (Hindi in Latin letters) vocabulary for the assistant's
 * classifier and router.
 *
 * Clients write "kya mujhe SIP band kar dena chahiye?" or "मार्केट गिर रहा है,
 * डर लग रहा है", and the English-only rules read both as GENERAL / simple.
 * That mis-tiers exactly the questions that matter most (advice, fear), so each
 * rule set here mirrors one in queryClassifier.ts / router.ts.
 *
 * Spelling is not standardised (chahiye / chahiyae / chaiye), so entries are
 * stems and short phrases matched as substrings of the lower-cased message.
 * Devanagari entries are matched the same way (no word boundaries exist there).
 * Entries are deliberately specific: a stem that also occurs in common English
 * words ("kar" in "car", "ghar" in "gharana") is left out.
 */

const t = <T extends string>(...a: T[]): readonly T[] => a;

/** Substring lists, one per classifier intent. */
export const HINGLISH_KEYWORDS = {
  whatIf: t('to kya hoga', 'toh kya hoga', 'kya hoga agar', 'maan lo', 'man lo main', 'to kitna ho jayega', 'तो क्या होगा', 'क्या होगा अगर', 'मान लो'),
  xirr: t('kitna return', 'return kitna', 'kitna fayda', 'fayda kitna', 'kitni kamai', 'रिटर्न कितना', 'कितना रिटर्न', 'कितना मुनाफा'),
  tax: t('tax kitna', 'kitna tax', 'tax bachana', 'tax bachane', 'tax lagega', 'kar lagega', 'kar bachat', 'टैक्स', 'कर कितना', 'कर बचत'),
  insurance: t('bima', 'beema', 'premium bharna', 'nominee', 'mediclaim', 'बीमा', 'पॉलिसी', 'प्रीमियम'),
  debt: t('karz', 'karja', 'loan chukana', 'loan prepay', 'emi kitni', 'कर्ज', 'कर्जा', 'लोन', 'ईएमआई'),
  benchmark: t('nifty se', 'market se behtar', 'market ko beat', 'बाजार से बेहतर', 'निफ्टी'),
  allocation: t('zyada paisa', 'kitna paisa lagaya', 'kitna hissa', 'ek hi jagah', 'एक ही जगह', 'कितना हिस्सा'),
  goal: t('retirement', 'ritayarment', 'ritaayrment', 'retire hona', 'bachon ki padhai', 'bacchon ki padhai', 'bachchon ki padhai', 'shaadi ke liye', 'ghar kharid', 'kitne saal mein', 'kab tak', 'रिटायरमेंट', 'बच्चों की पढ़ाई', 'शादी के लिए', 'घर खरीद', 'कितने साल'),
  netWorth: t('meri net worth', 'kul sampatti', 'kul paisa', 'meri sampatti', 'कुल संपत्ति', 'नेट वर्थ'),
  rebalance: t('portfolio badal', 'fund badal', 'switch kar', 'badalna chahiye', 'पोर्टफोलियो बदल', 'फंड बदल'),
  health: t('portfolio kaisa', 'kaisa chal raha', 'kaisa perform', 'mera portfolio', 'पोर्टफोलियो कैसा', 'कैसा चल रहा'),
  holding: t('mere shares', 'mere holdings', 'mere funds', 'mere mutual fund', 'मेरे शेयर', 'मेरे फंड', 'मेरी होल्डिंग'),
} as const;

/** Asks what to do: a recommendation, so never answered by the cheapest model. */
export const HINGLISH_ADVICE_RE =
  /(?:chahiye|chaiye|chahiyae|karun\b|karoon|kar dun|kar du\b|karna chahiye|lena chahiye|lun\b|lu\b.*\bkya|bechna|bech dun|bech du\b|beche|nikal lun|nikaal lun|nikalna chahiye|band kar|rok dun|kharidun|kharidu\b|kharidna|kaunsa fund|kaun sa fund|kaunsa mutual|kaun sa mutual|kitna lagana|kitna invest|kitna paisa lagau|sahi rahega|theek rahega|thik rahega|sahi hai kya|achha rahega|accha rahega|kya karun|kya karna|mujhe kya|मुझे क्या|चाहिए|खरीदूं|खरीदूँ|बेचूं|बेचूँ|निकाल लूं|बंद कर|कौन सा फंड|कौनसा फंड|कितना लगाना|क्या करूं|क्या करना|सही रहेगा|ठीक रहेगा)/i;

/** Fear, loss, stress. */
export const HINGLISH_EMOTION_RE =
  /(?:dar lag|darr lag|dar raha|ghabra|ghabrah|chinta|tension|pareshan|parishan|nuksan|nuksaan|gir raha|gir gaya|gir gayi|girawat|giravat|crash ho|doob|dub gaya|dub gayi|paisa doob|panic|regret|pachta|डर|घबरा|चिंता|टेंशन|परेशान|नुकसान|गिर रहा|गिर गया|गिरावट|डूब)/i;

/** Asks for a market view or a prediction: needs a careful refusal. */
export const HINGLISH_FORECAST_RE =
  /(?:badhega|badhegi|girega|giregi|upar jayega|upar jaayega|niche jayega|neeche jayega|crash hoga|crash hogi|recover hoga|recover hogi|kya market|market kab|kab tak badh|kab tak gir|double hoga|double hogi|target price|बढ़ेगा|बढ़ेगी|गिरेगा|गिरेगी|ऊपर जाएगा|नीचे जाएगा|क्रैश होगा|रिकवर होगा|कब तक बढ़|कब तक गिर)/i;

/** Retirement, goals, multi-step planning. */
export const HINGLISH_PLANNING_RE =
  /(?:retirement|ritayarment|retire|passive income|corpus|bachon ki padhai|bacchon ki padhai|bachchon ki padhai|shaadi ke liye|ghar kharid|kitne saal|kab tak|kitna chahiye hoga|goal|swp|pension|रिटायरमेंट|पेंशन|कॉर्पस|बच्चों की पढ़ाई|शादी के लिए|घर खरीद|कितने साल|कब तक)/i;

/** Turns on an exact rule, rate or limit. */
export const HINGLISH_RULE_RE =
  /(?:tax kitna|kitna tax|kar lagega|tax lagega|kitna kar|sebi|irdai|rbi|section|niyam|rule kya|limit kya|kitni limit|kab tak bharna|last date|टैक्स|कर कितना|कर लगेगा|नियम|कितनी सीमा|आखिरी तारीख)/i;

/** A plain "what is / explain" question, so a small model may answer it. */
export const HINGLISH_DEFINITION_RE =
  /^(?:.{0,30}?)(?:kya hota hai|kya hai|kya hoti hai|kya hote hain|matlab kya|samjhao|samjhaiye|samjha do|fark kya|antar kya|difference kya|कैसे काम करता|क्या होता है|क्या है|क्या होती है|मतलब क्या|समझाओ|समझाइए|फर्क क्या|अंतर क्या)/i;

/** True if any list entry occurs in the (lower-cased) text. */
export const hasHinglish = (text: string, list: readonly string[]): boolean => list.some((k) => text.includes(k));
