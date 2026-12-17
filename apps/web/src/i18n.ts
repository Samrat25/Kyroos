export type Locale = "en" | "bn" | "hi";

export interface TranslationDict {
  brand: string;
  subtitle: string;
  testnetBadge: string;
  custodyBadge: string;
  disclaimer: string;
  tabShield: string;
  tabPosition: string;
  tabPortfolio: string;
  tabArmRule: string;
  tabCrashLab: string;
  tabRegistry: string;
  tabActivity: string;
  safetyScoreTitle: string;
  healthFactorSub: string;
  emergencyBuffer: string;
  dropToRescue: string;
  dropToLiquidation: string;
  liqPriceLabel: string;
  daysToLiqLabel: string;
  whatIfDropLabel: string;
  riskBandLabel: string;
  oracleBarTitle: string;
  costSafetyTitle: string;
  costPerActionLabel: string;
  triggerLabel: string;
  targetLabel: string;
  liquidationLabel: string;
  bandOk: string;
  bandHalted: string;
  simTitle: string;
  wizardTitle: string;
  signPasskey: string;
  feedTitle: string;
  launchAppLabel: string;
  exportPortfolioCsv: string;
  exportVdaCsv: string;
  simulateCrashLabel: string;
}

export const TRANSLATIONS: Record<Locale, TranslationDict> = {
  en: {
    brand: "Kyroos Finance",
    subtitle: "Non-Custodial Automated Liquidation Shield for Stellar Blend V2",
    testnetBadge: "STELLAR TESTNET",
    custodyBadge: "Your Wallet, Your Cash",
    disclaimer:
      "Non-custodial OpenZeppelin Smart Account v0.8.0 policy execution. Reduces liquidation risk automatically; extreme oracle freezes or thin-pool gaps may refuse swaps. Testnet MVP. Reserve-First prioritizes idle USDC debt repayment before collateral swaps — educational Schedule VDA CSV export is not tax or financial advice.",
    tabShield: "Shield",
    tabPosition: "Position & Buffer",
    tabPortfolio: "Portfolio & CSV",
    tabArmRule: "Arm Rule",
    tabCrashLab: "Crash Lab",
    tabRegistry: "Contract Registry",
    tabActivity: "Activity",
    safetyScoreTitle: "Safety Score",
    healthFactorSub: "Health Factor",
    emergencyBuffer: "Emergency Cash Buffer",
    dropToRescue: "Drop to Rescue",
    dropToLiquidation: "Drop to Liquidation",
    liqPriceLabel: "Liquidation Price",
    daysToLiqLabel: "Days to Liq (Est.)",
    whatIfDropLabel: "What-If XLM Price Drop",
    riskBandLabel: "Risk Band",
    oracleBarTitle: "Dual-Oracle Trust Strip",
    costSafetyTitle: "Honest Cost of Safety",
    costPerActionLabel: "Cost / Repay per Action",
    triggerLabel: "Trigger",
    targetLabel: "Target",
    liquidationLabel: "Liquidation",
    bandOk: "BAND OK",
    bandHalted: "FAIL-CLOSED HALT",
    simTitle: "Nov–Dec 2026 XLM Crash Replay ($0.1536 → $0.1040 → $0.1200)",
    wizardTitle: "Arm Your Shield",
    signPasskey: "Authorize Passkey (v0.8.0)",
    feedTitle: "Live Keeper & On-Chain Rescue Timeline",
    launchAppLabel: "Launch App",
    exportPortfolioCsv: "Export Portfolio CSV",
    exportVdaCsv: "Export Schedule VDA CSV",
    simulateCrashLabel: "Simulate Crash",
  },
  bn: {
    brand: "কাইরুস ফাইন্যান্স (Kyroos)",
    subtitle: "স্টেলার ব্লেন্ড V2-এর জন্য নন-কাস্টোডিয়াল লিকুইডেশন শিল্ড",
    testnetBadge: "স্টেলার টেস্টনেট",
    custodyBadge: "আপনার ওয়ালেট, আপনার অর্থ",
    disclaimer:
      "নন-কাস্টোডিয়াল OpenZeppelin স্মার্ট অ্যাকাউন্ট v0.8.0। স্বয়ংক্রিয়ভাবে লিকুইডেশন ঝুঁকি কমায়; শুধুমাত্র টেস্টনেট। শিক্ষামূলক VDA তথ্য কর বা আর্থিক পরামর্শ নয়।",
    tabShield: "শিল্ড",
    tabPosition: "পজিশন ও বাফার",
    tabPortfolio: "পোর্টফোলিও ও CSV",
    tabArmRule: "নিয়ম সেট",
    tabCrashLab: "ক্র্যাশ ল্যাব",
    tabRegistry: "কন্ট্রাক্ট রেজিস্ট্রি",
    tabActivity: "কার্যক্রম",
    safetyScoreTitle: "সেফটি স্কোর",
    healthFactorSub: "Health Factor",
    emergencyBuffer: "জরুরি ক্যাশ বাফার",
    dropToRescue: "রেসকিউ পর্যন্ত পতন",
    dropToLiquidation: "লিকুইডেশন পর্যন্ত পতন",
    liqPriceLabel: "লিকুইডেশন মূল্য",
    daysToLiqLabel: "লিকুইডেশন পর্যন্ত দিন",
    whatIfDropLabel: "সম্ভাব্য XLM মূল্য পতন",
    riskBandLabel: "ঝুঁকি স্তর",
    oracleBarTitle: "ডুয়াল-ওরাকল ট্রাস্ট স্ট্রিপ",
    costSafetyTitle: "নিরাপত্তার স্বচ্ছ হিসাব",
    costPerActionLabel: "প্রতি অ্যাকশনে খরচ",
    triggerLabel: "ট্রিগার",
    targetLabel: "টার্গেট",
    liquidationLabel: "লিকুইডেশন",
    bandOk: "ব্যান্ড নিরাপদ",
    bandHalted: "ফেইল-ক্লোজড স্থগিত",
    simTitle: "নভেম্বর–ডিসেম্বর ২০২৬ XLM ক্র্যাশ রিপ্লে ($0.1536 → $0.1040 → $0.1200)",
    wizardTitle: "আপনার শিল্ড সক্রিয় করুন",
    signPasskey: "পাসকি দিয়ে অনুমোদন (v0.8.0)",
    feedTitle: "লাইভ কিপার ও অন-চেইন রেসকিউ টাইমলাইন",
    launchAppLabel: "অ্যাপ চালু করুন",
    exportPortfolioCsv: "পোর্টফোলিও CSV ডাউনলোড",
    exportVdaCsv: "VDA CSV ডাউনলোড",
    simulateCrashLabel: "ক্র্যাশ সিমুলেট করুন",
  },
  hi: {
    brand: "किरूस फाइनेंस (Kyroos)",
    subtitle: "स्टेलर ब्लेंड V2 के लिए नॉन-कस्टोडियल लिक्विडेशन शील्ड",
    testnetBadge: "स्टेलर टेस्टनेट",
    custodyBadge: "आपका वॉलेट, आपका कैश",
    disclaimer:
      "नॉन-कस्टोडियल OpenZeppelin स्मार्ट अकाउंट v0.8.0। स्वचालित रूप से लिक्विडेशन जोखिम कम करता है; केवल टेस्टनेट। शैक्षिक VDA जानकारी कर या वित्तीय सलाह नहीं है।",
    tabShield: "शील्ड",
    tabPosition: "पोज़िशन और बफ़र",
    tabPortfolio: "पोर्टफोलियो और CSV",
    tabArmRule: "रूल सेट",
    tabCrashLab: "क्रैश लैब",
    tabRegistry: "कॉन्ट्रैक्ट रजिस्ट्री",
    tabActivity: "गतिविधि",
    safetyScoreTitle: "सेफ्टी स्कोर",
    healthFactorSub: "Health Factor",
    emergencyBuffer: "इमरजेंसी कैश बफर",
    dropToRescue: "रेस्क्यू तक गिरावट",
    dropToLiquidation: "लिक्विडेशन तक गिरावट",
    liqPriceLabel: "लिक्विडेशन मूल्य",
    daysToLiqLabel: "लिक्विडेशन तक दिन",
    whatIfDropLabel: "संभावित XLM मूल्य गिरावट",
    riskBandLabel: "जोखिम बैंड",
    oracleBarTitle: "डुअल-ऑरेकल ट्रस्ट स्ट्रिप",
    costSafetyTitle: "सुरक्षा की स्पष्ट लागत",
    costPerActionLabel: "प्रति एक्शन लागत",
    triggerLabel: "ट्रिगर",
    targetLabel: "लक्ष्य",
    liquidationLabel: "लिक्विडेशन",
    bandOk: "बैंड सुरक्षित",
    bandHalted: "फेल-क्लोज़्ड रोक",
    simTitle: "नवंबर–दिसंबर 2026 XLM क्रैश रीप्ले ($0.1536 → $0.1040 → $0.1200)",
    wizardTitle: "अपनी शील्ड सक्रिय करें",
    signPasskey: "पासकी से अधिकृत करें (v0.8.0)",
    feedTitle: "लाइव कीपर और ऑन-चेन रेस्क्यू टाइमलाइन",
    launchAppLabel: "ऐप लॉन्च करें",
    exportPortfolioCsv: "पोर्टफोलियो CSV डाउनलोड",
    exportVdaCsv: "VDA CSV डाउनलोड",
    simulateCrashLabel: "क्रैश सिम्युलेट करें",
  },
};
