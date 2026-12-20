import { createContext, useContext, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, ChevronDown } from "lucide-react";
import type { Locale, TranslationDict } from "@/i18n";
import { journeyCopy } from "./journeyCopy";
import { panels } from "./panels";
import type { NavView } from "./AppSidebar";
import type { setupState } from "./setupState";

const dictionary = {
  en: {
    timing:"Timing", limits:"Limits", early:"Earlier", balanced:"Balanced", late:"Later",
    when:"When should Kavach act?", howMuch:"How much can Kavach use?", setLimits:"Set spending limits",
    choose:"A lower health factor means more risk. Choose when to start repaying and the health factor to aim for.",
    maxima:"Set the most you’ll allow for one repayment and across a day. The daily limit must cover at least one repayment.",
    once:"Per repayment", day:"Per day", cost:"Cost cap (basis points)", wait:"Wait between actions (ledgers)",
    ledger:"100 basis points equals 1%. A ledger is one update of the Stellar network.",
    quick:"Quick actions", reserveHelp:"How your reserve works", balances:"Vault balances",
    supplyHint:"Supply XLM to Blend. It stays in the pool as collateral for your loan.",
    borrowHint:"Borrowed USDC goes to your smart account. Borrowing increases your debt.",
    repayHint:"Use USDC in your smart account to reduce your Blend debt now.",
    withdrawHint:"Move collateral back to your smart account. Withdrawing reduces your loan’s safety margin.",
    depositHint:"Move Blend USDC from your wallet to your smart account. Only this account’s balance counts as a reserve.",
    setup:"Setup", connect:"Connect", settings:"Settings", disconnect:"Disconnect", review:"Review", amount:"Amount",
    supply:"Supply", borrow:"Borrow", repay:"Repay", withdraw:"Withdraw", deposit:"Deposit", collateral:"Collateral", position:"Your position",
    portfolio:"See what you’ve supplied, what you owe and how your loan is protected.",
    lend:"Supply XLM as collateral to borrow USDC on Blend. You can repay or withdraw here.",
    vault:"Set aside USDC in your smart account so Kavach can repay your loan when risk rises.",
    guard:"Choose when Kavach can act and how much of your reserve it can use.",
    oracle:"Compare the prices used by Kyroos with the Blend Testnet pool.",
    diagnostics:"Check the network connection, keeper and price feeds." },
  bn: {
    timing:"সময়", limits:"সীমা", early:"আগে", balanced:"মাঝামাঝি", late:"পরে",
    when:"কাভাচ কখন কাজ করবে?", howMuch:"কাভাচ কতটা ব্যবহার করতে পারবে?", setLimits:"খরচের সীমা ঠিক করুন",
    choose:"হেলথ ফ্যাক্টর কমলে ঝুঁকি বাড়ে। কখন পরিশোধ শুরু হবে ও কতটা সুরক্ষা চান তা ঠিক করুন।",
    maxima:"একবারে এবং দিনে সর্বোচ্চ কত পরিশোধ করা যাবে তা ঠিক করুন। দৈনিক সীমা একবারের সীমার চেয়ে কম হতে পারবে না।",
    once:"প্রতি পরিশোধে", day:"প্রতি দিন", cost:"খরচের সীমা (বেসিস পয়েন্ট)", wait:"বিরতি (লেজার)",
    ledger:"১০০ বেসিস পয়েন্ট মানে ১%। একটি লেজার হল Stellar নেটওয়ার্কের একটি আপডেট।",
    quick:"দ্রুত কাজ", reserveHelp:"রিজার্ভ যেভাবে কাজ করে", balances:"ভল্টের ব্যালেন্স",
    supplyHint:"Blend-এ XLM জমা দিন। এটি আপনার ঋণের জামানত হিসেবে থাকবে।",
    borrowHint:"ধার নেওয়া USDC আপনার স্মার্ট অ্যাকাউন্টে যাবে। এতে আপনার ঋণ বাড়বে।",
    repayHint:"স্মার্ট অ্যাকাউন্টের USDC দিয়ে আপনার Blend ঋণ কমান।",
    withdrawHint:"জামানত স্মার্ট অ্যাকাউন্টে ফেরত নিন। এতে ঋণের ঝুঁকি বাড়বে।",
    depositHint:"ওয়ালেট থেকে স্মার্ট অ্যাকাউন্টে Blend USDC পাঠান। শুধু সেই অ্যাকাউন্টের টাকাই রিজার্ভ হিসেবে গণ্য হবে।",
    setup:"সেটআপ", connect:"যুক্ত করুন", settings:"সেটিংস", disconnect:"সংযোগ বিচ্ছিন্ন করুন", review:"পর্যালোচনা", amount:"পরিমাণ",
    supply:"জমা", borrow:"ঋণ", repay:"পরিশোধ", withdraw:"তুলুন", deposit:"জমা", collateral:"জামানত", position:"আপনার অবস্থান",
    portfolio:"আপনার জামানত, ঋণ ও সুরক্ষার অবস্থা দেখুন।",
    lend:"Blend থেকে USDC ঋণ নিতে XLM জামানত রাখুন। এখানেই ঋণ পরিশোধ বা জামানত তোলা যাবে।",
    vault:"ঝুঁকি বাড়লে ঋণ শোধ করতে আপনার স্মার্ট অ্যাকাউন্টে USDC রাখুন।",
    guard:"কখন এবং কতটা USDC কাভাচ ব্যবহার করতে পারবে তা ঠিক করুন।",
    oracle:"Kyroos ও Blend টেস্টনেটের দাম তুলনা করুন।", diagnostics:"নেটওয়ার্ক, কিপার এবং মূল্য দেখুন।" },
  hi: {
    timing:"समय", limits:"सीमाएँ", early:"पहले", balanced:"संतुलित", late:"बाद में",
    when:"कवच कब काम करे?", howMuch:"कवच कितना खर्च कर सकता है?", setLimits:"खर्च की सीमा तय करें",
    choose:"हेल्थ फ़ैक्टर कम होने पर जोखिम बढ़ता है। तय करें कि भुगतान कब शुरू हो और लक्ष्य क्या हो।",
    maxima:"एक बार और पूरे दिन के भुगतान की सीमा तय करें। दैनिक सीमा एक भुगतान की सीमा से कम नहीं हो सकती।",
    once:"प्रति भुगतान", day:"प्रति दिन", cost:"लागत सीमा (बेसिस पॉइंट)", wait:"भुगतान के बीच अंतर (लेजर)",
    ledger:"100 बेसिस पॉइंट का मतलब 1% है। लेजर Stellar नेटवर्क का एक अपडेट है।",
    quick:"त्वरित विकल्प", reserveHelp:"रिज़र्व कैसे काम करता है", balances:"वॉल्ट की शेष राशि",
    supplyHint:"Blend में XLM जमा करें। यह आपके ऋण के लिए गिरवी रहेगा।",
    borrowHint:"उधार लिया गया USDC आपके स्मार्ट खाते में जाएगा। इससे आपका कर्ज़ बढ़ेगा।",
    repayHint:"स्मार्ट खाते के USDC से अपना Blend ऋण कम करें।",
    withdrawHint:"गिरवी रखा XLM अपने स्मार्ट खाते में वापस लें। इससे ऋण का जोखिम बढ़ेगा।",
    depositHint:"वॉलेट से अपने स्मार्ट खाते में Blend USDC भेजें। केवल इसी खाते का बैलेंस रिज़र्व माना जाता है।",
    setup:"सेटअप", connect:"जोड़ें", settings:"सेटिंग्स", disconnect:"डिस्कनेक्ट करें", review:"समीक्षा", amount:"राशि",
    supply:"जमा करें", borrow:"ऋण लें", repay:"चुकाएँ", withdraw:"निकालें", deposit:"जमा करें", collateral:"गिरवी राशि", position:"आपकी स्थिति",
    portfolio:"अपनी गिरवी राशि, बकाया ऋण और सुरक्षा की स्थिति देखें।",
    lend:"Blend पर USDC उधार लेने के लिए XLM गिरवी रखें। यहीं से कर्ज चुकाएँ या XLM निकालें।",
    vault:"जोखिम बढ़ने पर ऋण चुकाने के लिए अपने स्मार्ट खाते में USDC रखें।",
    guard:"तय करें कि कवच कब और कितनी राशि खर्च कर सकता है।",
    oracle:"Kyroos और Blend टेस्टनेट की कीमतों की तुलना करें।", diagnostics:"नेटवर्क, कीपर और कीमतें जाँचें।" },
};
export const Desk = createContext<{
  locale: Locale; t: TranslationDict; connect: () => void; go: (v:NavView)=>void;
  state: ReturnType<typeof setupState>; connected: boolean;
} | null>(null);
export function useDesk() {
  const ctx = useContext(Desk);
  if (!ctx) throw new Error("Missing dashboard context");
  return {...ctx, words:dictionary[ctx.locale], c:journeyCopy[ctx.locale]};
}

export function PageTitle({view}: {view: NavView}) {
  const {locale, words, go, c} = useDesk();
  const labels = panels[locale];
  const title = view === "setup" ? c.setup : labels[view === "portfolio" ? "overview" : view];
  const subtitle =
    view === "overview" || view === "portfolio" || view === "activity"
      ? words.portfolio
      : words[view];
  return (
    <section className="dash-banner">
      <div className="dash-art" aria-hidden="true" />
      <div className="dash-intro">
        <button type="button" className="dash-kicker" onClick={() => go("setup")}>
          <span>0{["setup", "lend", "vault", "guard"].indexOf(view) + 1 || 1}</span>
          {c.setup}
          <ArrowUpRight size={14} />
        </button>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
    </section>
  );
}

export function Token({symbol}: {symbol:"XLM"|"USDC"}) {
  return <span className="dash-token"><svg aria-hidden="true" width="25" height="25" viewBox="0 0 32 32">
    {symbol === "XLM" ? <>
      <circle cx="16" cy="16" r="16" fill="#f5f5f6"/>
      <path d="M7.5 17a8.6 8.6 0 0 1 15.3-6.3M24.5 15a8.6 8.6 0 0 1-15.3 6.3M5 18.5 27 8M5 24l22-10.5" fill="none" stroke="#121215" strokeWidth="2"/>
    </> : <>
      <circle cx="16" cy="16" r="16" fill="#2775ca"/>
      <path d="M12 6a10.8 10.8 0 0 0 0 20m8-20a10.8 10.8 0 0 1 0 20M20 13c-.8-4-8-3.4-8 .1 0 4.1 8 1.5 8 5.8 0 3.6-7.1 4-8 .1M16 8v3m0 10v3" fill="none" stroke="white" strokeWidth="1.8"/>
    </>}
  </svg>{symbol}</span>;
}

export function AmountField({id, value, set, symbol}: {id:string; value:string; set:(v:string)=>void; symbol:"XLM"|"USDC"}) {
  const {words} = useDesk();
  return <label className="dash-amount" htmlFor={id}><span>{words.amount}</span>
    <span><input id={id} placeholder="0.00" autoComplete="off" inputMode="decimal" maxLength={40} value={value}
       onChange={e=>set(e.target.value)} aria-label={words.amount+" ("+symbol+")"}/><Token symbol={symbol}/></span>
  </label>;
}

export function Row({label, children}: {label:string; children:ReactNode}) {
  return <div className="dash-line"><span>{label}</span><strong>{children}</strong></div>;
}

export function More({title, children}: {title:string;children:ReactNode}) {
  return <details className="dash-more"><summary>{title}<ChevronDown size={16}/></summary><div>{children}</div></details>;
}

export function Review({label, issue, run}: {label:string; issue?:string | null; run:()=>void}) {
  const {connected, connect, c, words} = useDesk();
  return <>
    {issue && <p className="dash-warning" role="alert">{issue}</p>}
    <button className="dash-pill dash-submit" disabled={connected && !!issue} onClick={connected ? run : connect}>
      {connected ? words.review+" · "+label : c.connect}<ArrowRight size={18}/>
    </button>
  </>;
}

export function NextStep({view}: {view: NavView}) {
  const {state, go, connected, c, t} = useDesk();
  const next = (["setup","lend","vault","guard"] as const)[state.step]!;
  if (!connected) return null;
  if (state.waiting) return <p className="dash-note">{c.read}</p>;
  const title = state.step === 3 && state.signed ? c.check : c.guide[state.step]![0];
  if (view === next && !state.signed) return null;
  return <button className="dash-forward" onClick={()=>go(view === next ? "portfolio" : next)}>
    <span>{view === next ? t.tabPortfolio : title}</span><ArrowRight size={17}/>
  </button>;
}
