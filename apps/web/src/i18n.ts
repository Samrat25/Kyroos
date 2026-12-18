export type Locale = "en" | "bn" | "hi";

export interface TranslationDict {
  brand: string;
  subtitle: string;
  testnetBadge: string;
  custodyBadge: string;
  disclaimer: string;
  // 5-section navigation
  tabOracle: string;
  tabPortfolio: string;
  tabVault: string;
  tabGuard: string;
  tabLend: string;
  tabDiagnostics: string;
  // Shared & metric labels
  themeLight: string;
  themeDark: string;
  unavailable: string;
  skewedOracleLabel: string;
  controlledPricesLabel: string;
  realBlendPoolLabel: string;
  simulationPoolLabel: string;
  // Vault & Custody labels
  vaultOwnerStatement: string;
  yieldNotEnabledLine: string;
  xlmReserveUnusedLabel: string;
  repayFromVault: string;
  depositLabel: string;
  withdrawLabel: string;
  // Guard & Fee labels
  feeTodoLabel: string;
  keeperCostCapNote: string;
  estPenaltyAvoidedLabel: string;
  signOnceArmLabel: string;
  wizardTitle: string;
  signPasskey: string;
  feedTitle: string;
  // Oracle & Risk labels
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
  launchAppLabel: string;
  exportPortfolioCsv: string;
  exportVdaCsv: string;
  simulateCrashLabel: string;
  pnlLabel: string;
  borrowRateLabel: string;
}

export const TRANSLATIONS: Record<Locale, TranslationDict> = {
  en: {
    brand: "Kyroos Finance",
    subtitle: "Non-Custodial Automated Liquidation Shield for Stellar Blend V2",
    testnetBadge: "STELLAR TESTNET",
    custodyBadge: "Your Account, Your Control",
    disclaimer:
      "Non-custodial OpenZeppelin Smart Account v0.8.0 policy execution on Stellar Testnet. Keepers can only reduce risk within signed caps; extreme oracle halts or thin pools may refuse swaps. Reserve-First prioritizes idle stablecoins before collateral swaps — CSV exports are informational, not tax or financial advice.",
    tabOracle: "Oracle",
    tabPortfolio: "Portfolio",
    tabVault: "Vault",
    tabGuard: "Guard",
    tabLend: "Lend & Borrow",
    tabDiagnostics: "Diagnostics",
    themeLight: "Light",
    themeDark: "Dark",
    unavailable: "Unavailable",
    skewedOracleLabel: "skewed",
    controlledPricesLabel: "controlled prices",
    realBlendPoolLabel: "Real Blend Pool (Testnet)",
    simulationPoolLabel: "Testnet simulation pool",
    vaultOwnerStatement:
      "This is your own OpenZeppelin Smart Account. Keepers can only execute bounded risk reduction and cannot withdraw your assets.",
    yieldNotEnabledLine: "Yield on idle buffer: not enabled (possible future partner integration)",
    xlmReserveUnusedLabel: "reserve (not yet used by Kyroos)",
    repayFromVault: "Repay from vault",
    depositLabel: "Deposit",
    withdrawLabel: "Withdraw",
    feeTodoLabel: "fee: TODO (owner decides)",
    keeperCostCapNote: "Keeper cost is charged within the cost cap.",
    estPenaltyAvoidedLabel: "Estimated penalty avoided",
    signOnceArmLabel: "Arm Protection (Sign Once)",
    wizardTitle: "Arm Protection",
    signPasskey: "Authorize Passkey (v0.8.0)",
    feedTitle: "Keeper & On-Chain Action Log",
    safetyScoreTitle: "Health Factor",
    healthFactorSub: "Health Factor",
    emergencyBuffer: "Stable Buffer",
    dropToRescue: "Drop to Rescue",
    dropToLiquidation: "Drop to Liquidation",
    liqPriceLabel: "Liquidation Price",
    daysToLiqLabel: "Days to Liq",
    whatIfDropLabel: "What-If XLM Price Drop",
    riskBandLabel: "Risk Band",
    oracleBarTitle: "Dual-Oracle & Pool Feeds",
    costSafetyTitle: "Protection Caps & Fees",
    costPerActionLabel: "Cost / Repay per Action",
    triggerLabel: "Trigger",
    targetLabel: "Target",
    liquidationLabel: "Liquidation",
    bandOk: "OK",
    bandHalted: "HALTED",
    simTitle: "Crash Replay Scenarios (B, C, D, E, G)",
    launchAppLabel: "Launch App",
    exportPortfolioCsv: "Export Portfolio CSV",
    exportVdaCsv: "Export VDA CSV",
    simulateCrashLabel: "Simulate Crash",
    pnlLabel: "PnL",
    borrowRateLabel: "Borrow Rate",
  },
  bn: {
    brand: "কাইরুস ফাইন্যান্স (Kyroos)",
    subtitle: "স্টেলার ব্লেন্ড V2-এর জন্য নন-কাস্টোডিয়াল লিকুইডেশন শিল্ড",
    testnetBadge: "স্টেলার টেস্টনেট",
    custodyBadge: "আপনার অ্যাকাউন্ট, আপনার নিয়ন্ত্রণ",
    disclaimer:
      "নন-কাস্টোডিয়াল OpenZeppelin স্মার্ট অ্যাকাউন্ট v0.8.0 (টেস্টনেট)। কিপার শুধুমাত্র স্বাক্ষরিত সীমার মধ্যে ঝুঁকি কমাতে পারে; আপনার অর্থ তুলতে পারে না। CSV তথ্য কর বা আর্থিক পরামর্শ নয়।",
    tabOracle: "ওরাকল",
    tabPortfolio: "পোর্টফোলিও",
    tabVault: "ভল্ট",
    tabGuard: "গার্ড",
    tabLend: "ধার ও জমা",
    tabDiagnostics: "ডায়াগনস্টিকস",
    themeLight: "লাইট",
    themeDark: "ডার্ক",
    unavailable: "পাওয়া যায়নি",
    skewedOracleLabel: "বিকৃত (skewed)",
    controlledPricesLabel: "নিয়ন্ত্রিত মূল্য",
    realBlendPoolLabel: "আসল ব্লেন্ড পুল (টেস্টনেট)",
    simulationPoolLabel: "টেস্টনেট সিমুলেশন পুল",
    vaultOwnerStatement:
      "এটি আপনার নিজস্ব স্মার্ট অ্যাকাউন্ট। কিপার শুধুমাত্র ঝুঁকি কমাতে পারে এবং আপনার তহবিল উত্তোলন করতে পারে না।",
    yieldNotEnabledLine: "অলস বাফারে ইল্ড: সক্রিয় নয় (ভবিষ্যতে পার্টনার ইন্টিগ্রেশন সম্ভব)",
    xlmReserveUnusedLabel: "রিজার্ভ (কাইরুস দ্বারা এখনও ব্যবহৃত নয়)",
    repayFromVault: "ভল্ট থেকে পরিশোধ",
    depositLabel: "জমা দিন",
    withdrawLabel: "উত্তোলন",
    feeTodoLabel: "ফি: TODO (মালিক নির্ধারণ করবেন)",
    keeperCostCapNote: "কিপার খরচ আপনার কস্ট ক্যাপের মধ্যেই সীমাবদ্ধ।",
    estPenaltyAvoidedLabel: "সম্ভাব্য এড়ানো জরিমানা",
    signOnceArmLabel: "সুরক্ষা চালু করুন (একবার স্বাক্ষর)",
    wizardTitle: "সুরক্ষা সক্রিয় করুন",
    signPasskey: "পাসকি অনুমোদন (v0.8.0)",
    feedTitle: "কিপার ও অন-চেইন অ্যাকশন লগ",
    safetyScoreTitle: "হেলথ ফ্যাক্টর",
    healthFactorSub: "Health Factor",
    emergencyBuffer: "স্টেবল বাফার",
    dropToRescue: "রেসকিউ পর্যন্ত পতন",
    dropToLiquidation: "লিকুইডেশন পর্যন্ত পতন",
    liqPriceLabel: "লিকুইডেশন মূল্য",
    daysToLiqLabel: "লিকুইডেশন পর্যন্ত দিন",
    whatIfDropLabel: "সম্ভাব্য XLM মূল্য পতন",
    riskBandLabel: "ঝুঁকি স্তর",
    oracleBarTitle: "ডুয়াল-ওরাকল ও পুল ফিড",
    costSafetyTitle: "সুরক্ষা সীমা ও ফি",
    costPerActionLabel: "প্রতি অ্যাকশনে খরচ",
    triggerLabel: "ট্রিগার",
    targetLabel: "টার্গেট",
    liquidationLabel: "লিকুইডেশন",
    bandOk: "ঠিক আছে",
    bandHalted: "স্থগিত",
    simTitle: "ক্র্যাশ রিপ্লে দৃশ্যপট (B, C, D, E, G)",
    launchAppLabel: "অ্যাপ চালু করুন",
    exportPortfolioCsv: "পোর্টফোলিও CSV",
    exportVdaCsv: "VDA CSV",
    simulateCrashLabel: "ক্র্যাশ সিমুলেট করুন",
    pnlLabel: "লাভ/ক্ষতি (PnL)",
    borrowRateLabel: "ধারের হার",
  },
  hi: {
    brand: "किरूस फाइनेंस (Kyroos)",
    subtitle: "स्टेलर ब्लेंड V2 के लिए नॉन-कस्टोडियल लिक्विडेशन शील्ड",
    testnetBadge: "स्टेलर टेस्टनेट",
    custodyBadge: "आपका खाता, आपका नियंत्रण",
    disclaimer:
      "नॉन-कस्टोडियल OpenZeppelin स्मार्ट अकाउंट v0.8.0 (टेस्टनेट)। कीपर केवल हस्ताक्षरित सीमा के भीतर जोखिम कम कर सकता है; आपकी संपत्ति नहीं निकाल सकता। CSV निर्यात कर या वित्तीय सलाह नहीं है।",
    tabOracle: "ऑरेकल",
    tabPortfolio: "पोर्टफोलियो",
    tabVault: "वॉल्ट",
    tabGuard: "गार्ड",
    tabLend: "लेंड और बॉरो",
    tabDiagnostics: "डायग्नोस्टिक्स",
    themeLight: "लाइट",
    themeDark: "डार्क",
    unavailable: "अनुपलब्ध",
    skewedOracleLabel: "विषम (skewed)",
    controlledPricesLabel: "नियंत्रित मूल्य",
    realBlendPoolLabel: "असली ब्लेंड पूल (टेस्टनेट)",
    simulationPoolLabel: "टेस्टनेट सिमुलेशन पूल",
    vaultOwnerStatement:
      "यह आपका अपना स्मार्ट अकाउंट है। कीपर केवल जोखिम कम कर सकता है और आपकी संपत्ति नहीं निकाल सकता।",
    yieldNotEnabledLine: "निष्क्रिय बफ़र पर यील्ड: सक्षम नहीं (भविष्य में पार्टनर एकीकरण संभव)",
    xlmReserveUnusedLabel: "रिज़र्व (अभी Kyroos द्वारा उपयोग नहीं)",
    repayFromVault: "वॉल्ट से चुकाएं",
    depositLabel: "जमा करें",
    withdrawLabel: "निकालें",
    feeTodoLabel: "शुल्क: TODO (मालिक तय करेंगे)",
    keeperCostCapNote: "कीपर लागत आपकी कॉस्ट कैप के भीतर ही ली जाती है।",
    estPenaltyAvoidedLabel: "बचाया गया अनुमानित जुर्माना",
    signOnceArmLabel: "सुरक्षा चालू करें (एक बार साइन)",
    wizardTitle: "सुरक्षा सक्रिय करें",
    signPasskey: "पासकी से अधिकृत करें (v0.8.0)",
    feedTitle: "कीपर और ऑन-चेन एक्शन लॉग",
    safetyScoreTitle: "हेल्थ फैक्टर",
    healthFactorSub: "Health Factor",
    emergencyBuffer: "स्टेबल बफ़र",
    dropToRescue: "रेस्क्यू तक गिरावट",
    dropToLiquidation: "लिक्विडेशन तक गिरावट",
    liqPriceLabel: "लिक्विडेशन मूल्य",
    daysToLiqLabel: "लिक्विडेशन तक दिन",
    whatIfDropLabel: "संभावित XLM मूल्य गिरावट",
    riskBandLabel: "जोखिम बैंड",
    oracleBarTitle: "डुअल-ऑरेकल और पूल फ़ीड",
    costSafetyTitle: "सुरक्षा सीमा और शुल्क",
    costPerActionLabel: "प्रति एक्शन लागत",
    triggerLabel: "ट्रिगर",
    targetLabel: "लक्ष्य",
    liquidationLabel: "लिक्विडेशन",
    bandOk: "सही",
    bandHalted: "रोक",
    simTitle: "क्रैश रीप्ले परिदृश्य (B, C, D, E, G)",
    launchAppLabel: "ऐप लॉन्च करें",
    exportPortfolioCsv: "पोर्टफोलियो CSV",
    exportVdaCsv: "VDA CSV",
    simulateCrashLabel: "क्रैश सिम्युलेट करें",
    pnlLabel: "लाभ/हानि (PnL)",
    borrowRateLabel: "उधार दर",
  },
};
