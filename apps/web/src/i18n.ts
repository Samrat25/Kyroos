export type Locale = "en" | "hi" | "bn";

export interface TranslationDict {
  brand: string;
  subtitle: string;
  testnetBadge: string;
  disclaimer: string;
  tabDashboard: string;
  tabSimulator: string;
  tabWizard: string;
  tabActivity: string;
  tabRegistry: string;
  healthMeterTitle: string;
  oracleBarTitle: string;
  costSafetyTitle: string;
  triggerLabel: string;
  targetLabel: string;
  liquidationLabel: string;
  bandOk: string;
  bandHalted: string;
  simTitle: string;
  wizardTitle: string;
  signPasskey: string;
  feedTitle: string;
}

export const TRANSLATIONS: Record<Locale, TranslationDict> = {
  en: {
    brand: "Kyroos Finance",
    subtitle: "Non-Custodial Automated Liquidation Protection for Stellar Blend V2",
    testnetBadge: "STELLAR TESTNET",
    disclaimer:
      "Non-custodial OpenZeppelin Smart Account v0.8.0 policy execution. Testnet MVP only. Educational VDA figures are informational and not tax or financial advice.",
    tabDashboard: "Risk Dashboard",
    tabSimulator: "Crash Simulator",
    tabWizard: "Policy Wizard",
    tabActivity: "Keeper Feed",
    tabRegistry: "Testnet Registry",
    healthMeterTitle: "Pool-Wide Health Factor",
    oracleBarTitle: "Dual Oracle Guard (Reflector vs RedStone)",
    costSafetyTitle: "Reserve-First Cost of Safety",
    triggerLabel: "Trigger HF",
    targetLabel: "Target HF",
    liquidationLabel: "Liquidation Floor",
    bandOk: "BAND OK",
    bandHalted: "FAIL-CLOSED HALT",
    simTitle: "Nov–Dec 2026 XLM Crash Replay ($0.1536 → $0.1040 → $0.1200)",
    wizardTitle: "Configure Smart Account v0.8.0 Policy",
    signPasskey: "Authorize with WebAuthn Passkey (v0.8.0)",
    feedTitle: "5-Second Open Keeper Telemetry",
  },
  hi: {
    brand: "किरूस फाइनेंस (Kyroos)",
    subtitle: "स्टेलर ब्लेंड V2 के लिए नॉन-कस्टोडियल ऑटोमेटेड लिक्विडेशन प्रोटेक्शन",
    testnetBadge: "स्टेलर टेस्टनेट",
    disclaimer:
      "नॉन-कस्टोडियल स्मार्ट अकाउंट v0.8.0 पॉलिसी निष्पादन। केवल टेस्टनेट MVP। शैक्षिक VDA जानकारी कर या वित्तीय सलाह नहीं है।",
    tabDashboard: "जोखिम डैशबोर्ड",
    tabSimulator: "क्रैश सिम्युलेटर",
    tabWizard: "पॉलिसी विज़ार्ड",
    tabActivity: "कीपर फ़ीड",
    tabRegistry: "टेस्टनेट रजिस्ट्री",
    healthMeterTitle: "पूल हेल्थ फैक्टर",
    oracleBarTitle: "डुअल ऑरेकल गार्ड (Reflector बनाम RedStone)",
    costSafetyTitle: "रिज़र्व-फर्स्ट सुरक्षा लागत",
    triggerLabel: "ट्रिगर HF",
    targetLabel: "लक्ष्य HF",
    liquidationLabel: "लिक्विडेशन सीमा",
    bandOk: "बैंड सुरक्षित",
    bandHalted: "फेल-क्लोज़्ड रोक",
    simTitle: "नवंबर–दिसंबर 2026 XLM क्रैश रीप्ले ($0.1536 → $0.1040 → $0.1200)",
    wizardTitle: "स्मार्ट अकाउंट v0.8.0 पॉलिसी सेट करें",
    signPasskey: "WebAuthn पासकी से अधिकृत करें (v0.8.0)",
    feedTitle: "5-सेकंड ओपन कीपर टेलीमेट्री",
  },
  bn: {
    brand: "কাইরুস ফাইন্যান্স (Kyroos)",
    subtitle: "স্টেলার ব্লেন্ড V2-এর জন্য নন-কাস্টোডিয়াল অটোমেটেড লিকুইডেশন সুরক্ষা",
    testnetBadge: "স্টেলার টেস্টনেট",
    disclaimer:
      "নন-কাস্টোডিয়াল স্মার্ট অ্যাকাউন্ট v0.8.0 পলিসি। শুধুমাত্র টেস্টনেট MVP। শিক্ষামূলক VDA তথ্য কর বা আর্থিক পরামর্শ নয়।",
    tabDashboard: "ঝুঁকি ড্যাশবোর্ড",
    tabSimulator: "ক্র্যাশ সিমুলেটর",
    tabWizard: "পলিসি উইজার্ড",
    tabActivity: "কিপার ফিড",
    tabRegistry: "টেস্টনেট রেজিস্ট্রি",
    healthMeterTitle: "পুল হেলথ ফ্যাক্টর",
    oracleBarTitle: "ডুয়াল ওরাকল গার্ড (Reflector বনাম RedStone)",
    costSafetyTitle: "রিজার্ভ-ফার্স্ট সুরক্ষা ব্যয়",
    triggerLabel: "ট্রিগার HF",
    targetLabel: "টার্গেট HF",
    liquidationLabel: "লিকুইডেশন সীমা",
    bandOk: "ব্যান্ড নিরাপদ",
    bandHalted: "ফেইল-ক্লোজড স্থগিত",
    simTitle: "নভেম্বর–ডিসেম্বর ২০২৬ XLM ক্র্যাশ রিপ্লে ($0.1536 → $0.1040 → $0.1200)",
    wizardTitle: "স্মার্ট অ্যাকাউন্ট v0.8.0 পলিসি কনফিগার করুন",
    signPasskey: "WebAuthn পাসকি দিয়ে অনুমোদন করুন (v0.8.0)",
    feedTitle: "৫-সেকেন্ড ওপেন কিপার টেলিমেট্রি",
  },
};
