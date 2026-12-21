import { useEffect, useRef, useState } from "react";
import { ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, Globe2, LockKeyhole, Menu, Moon, Plus, Radio, Sun, Vault, X } from "lucide-react";
import type { Locale, TranslationDict } from "@/i18n";
import type { NavView } from "./AppSidebar";
import { journeyCopy } from "./journeyCopy";
import "./landing.css";
import { OrbitHero } from "./OrbitHero";

const docs = ["https://docs.blend.capital/users/lending-borrowing/borrowing", "https://developers.stellar.org/docs"];
const links = {
  en: ["Home", "About us", "Contact", "Launch App", "Get in touch", "Questions about Kyroos? Email the team. Never send a secret key or a recovery phrase."],
  bn: ["হোম","আমাদের সম্পর্কে","যোগাযোগ","অ্যাপ খুলুন","যোগাযোগ করুন","আমাদের ইমেল করুন। গোপন কী বা রিকভারি ফ্রেজ পাঠাবেন না।"],
  hi: ["होम","हमारे बारे में","संपर्क","ऐप खोलें","संपर्क करें","हमें ईमेल करें। निजी कुंजी या रिकवरी वाक्यांश कभी न भेजें।"],
};
const icons = [LockKeyhole, Radio, Vault];

interface Props {
  t: TranslationDict;
  locale: Locale;
  onLocaleChange: (loc: Locale) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onLaunchApp: (view?: NavView) => void;
}


function OrbitEmblem(){
  return <svg className="ky-emblem" viewBox="0 0 320 180" aria-hidden="true">
    <defs>
      <linearGradient id="orbit-line" x1="0" x2=".95" y1="0" y2=".25">
        <stop stopColor="#9564fb" stopOpacity=".5"/><stop offset=".5" stopColor="#faedff"/>
        <stop offset="1" stopColor="#f29cf1" stopOpacity=".65"/>
      </linearGradient>
      <clipPath id="orbit-core"><circle cx="160" cy="90" r="46"/></clipPath>
    </defs>
    <g className="ky-emblem-spin">
      {Array.from({length:15},(_,i)=><ellipse key={i} cx="160" cy="90" rx={124-i*2} ry={40+i*.7}
        transform={`rotate(${-24+i*2.4} 160 90)`} fill="none" stroke="url(#orbit-line)" strokeWidth=".8" opacity={i%7===0?.94:.42}/>)}
      <circle cx="160" cy="90" r="63" stroke="#9ebaff" strokeOpacity=".65" strokeDasharray="1 5" fill="none"/>
    </g>
    <image href="/kyroos-k.png" x="114" y="44" width="92" height="92" clipPath="url(#orbit-core)"/>
    <circle cx="160" cy="90" r="46" fill="none" stroke="#f3d7ff" strokeWidth="1.2"/>
    <g transform="rotate(-24 160 90)">
      <path d="M36 90a124 40 0 0 0 248 0" fill="none" stroke="url(#orbit-line)" strokeWidth="1.5"/>
      <circle cx="262" cy="113" r="3" fill="white"/>
    </g>
  </svg>;
}

export function LandingPage({ t, locale, onLocaleChange, theme, onToggleTheme, onLaunchApp }: Props) {
  const copy = journeyCopy[locale];
  const [menu, setMenu] = useState(false);
  const [resources, setResources] = useState(false);
  const [step, setStep] = useState(0);
  const header = useRef<HTMLElement>(null);
  const docsButton = useRef<HTMLButtonElement>(null);
  const hamburger = useRef<HTMLButtonElement>(null);

  const close = () => { setMenu(false); setResources(false); };
  useEffect(() => {
    if (!resources && !menu) return;
    const outside = (e: Event) => { if (!header.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (resources) { setResources(false); docsButton.current?.focus(); }
      else { close(); hamburger.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [resources, menu]);

  const launch = () => onLaunchApp("lend");
  const nav = links[locale];
  return (
    <div className="ky-home" id="top" lang={locale}>
      <header className="ky-header" ref={header}>
        <a className="ky-brand" href="#top" onClick={close} aria-label={copy.home}>
          <img src="/kyroos-k.png" width="32" height="32" alt="" />Kyroos
        </a>
        <nav id="ky-nav" aria-label={copy.menu} className={menu ? "ky-nav is-open" : "ky-nav"}>
          {["top","about","contact"].map((id,i)=><a key={id} href={"#"+id} onClick={close}>{nav[i]}</a>)}
          <div className="ky-resources">
            <button type="button" ref={docsButton} onClick={() => setResources(!resources)} aria-expanded={resources} aria-controls="ky-docs">
              {copy.nav[3]}<ChevronDown size={15} />
            </button>
            <div hidden={!resources} id="ky-docs">
              {docs.map((url, i) => <a key={url} href={url} target="_blank" rel="noreferrer" onClick={close}>
                {copy.resources[i]}<ArrowUpRight size={16} />
              </a>)}
            </div>
          </div>
          <div className="ky-mobile-tools">
            <button onClick={onToggleTheme}>{theme === "dark" ? <Sun size={16}/> : <Moon size={16}/>}{theme === "dark" ? t.themeLight : t.themeDark}</button>
            <select aria-label={copy.lang} value={locale} onChange={e => onLocaleChange(e.target.value as Locale)}>
              <option value="en">English</option><option value="hi">हिन्दी</option><option value="bn">বাংলা</option>
            </select>
          </div>
        </nav>
        <div className="ky-actions">
          <span className="ky-net"><i />Testnet</span>
          <button className="ky-pill ky-start" onClick={launch}>{nav[3]}<ArrowUpRight size={17}/></button>
          <button ref={hamburger} aria-label={copy.menu} aria-expanded={menu} aria-controls="ky-nav" className="ky-menu" onClick={() => menu ? close() : setMenu(true)}>
            {menu ? <X/> : <Menu/>}
          </button>
        </div>
      </header>
      <main>
        <div className="ky-scene">
        <section className="ky-hero" aria-labelledby="ky-title">
          <div className="ky-feature">
            <div className="ky-caption">
              <h1 id="ky-title">{copy.hero[0]}<br/><span>{copy.hero[1]}</span></h1>
            </div>
            <OrbitHero locale={locale}/>
          </div>
          <aside className="ky-rail">
            <div className="ky-invite">
              <span>BLEND V2 &nbsp; / &nbsp; STELLAR TESTNET</span>
              <OrbitEmblem/>
              <p>{copy.intro}</p>
              <button className="ky-pill" onClick={launch}>{nav[3]}<ArrowRight size={20}/></button>
            </div>
            <div className="ky-chapters">
              <h2>{copy.nav[0]}</h2>
              {copy.guide.map(([label],index)=><a key={label} href="#about" onClick={()=>setStep(index)}>
                <span>0{index+1}</span>{label}<ArrowUpRight size={15}/>
              </a>)}
            </div>
          </aside>
        </section>
        </div>
        <section className="ky-section ky-tour" id="about">
          <div>
            <p className="ky-caption-label">{nav[1]}</p>
            <h2>{copy.nav[0]}</h2>
            <p className="ky-body">{copy.detail}</p>
            <button className="ky-text-link" onClick={()=>onLaunchApp("setup")}>{copy.setup} <ArrowRight size={18}/></button>
          </div>
          <div className="ky-steps">
            {copy.guide.map(([title, body], i) => (
              <div key={i} className={step === i ? "ky-step current" : "ky-step"}>
                <button aria-expanded={step === i} aria-controls={"detail-" + i} onClick={() => setStep(step === i ? -1 : i)}>
                  <span>0{i+1}</span>{title}<Plus size={21}/>
                </button>
                <p hidden={step !== i} id={"detail-" + i}>{body}</p>
              </div>
            ))}
          </div>
        </section>
        <section className="ky-section" id="protection">
          <p className="ky-caption-label">{copy.nav[1]}</p>
          <h2>{copy.protection}</h2>
          <div className="ky-rules">
            {icons.map((Icon,i) => <article key={i}>
              <Icon strokeWidth={1.4} size={30}/><h3>{copy.rules[i]![0]}</h3><p>{copy.rules[i]![1]}</p>
            </article>)}
          </div>
        </section>
        <section className="ky-section ky-tour" id="faq">
          <h2>{copy.nav[2]}</h2>
          <div>{copy.faq.map(([q,a], i) => <details key={i}><summary>{q}<Plus size={20}/></summary><p>{a}</p></details>)}</div>
        </section>
        <section className="ky-section ky-tour" id="contact">
          <h2>{nav[4]}</h2>
          <div><p className="ky-body">{nav[5]}</p>
            <a href="mailto:samratnatta993@gmail.com" className="ky-text-link">samratnatta993@gmail.com <ArrowUpRight size={17}/></a>
          </div>
        </section>
      </main>
      <footer className="ky-footer">
        <span>Kyroos Finance · Stellar Testnet</span>
        <div>
          <label><Globe2 size={16}/><select value={locale} aria-label={copy.lang} onChange={e => onLocaleChange(e.target.value as Locale)}>
            <option value="en">English</option><option value="bn">বাংলা</option><option value="hi">हिन्दी</option>
          </select></label>
          <button onClick={onToggleTheme} aria-label={theme === "dark" ? t.themeLight : t.themeDark}>{theme === "dark" ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <a href="#top" aria-label={copy.home}><ArrowUp size={20}/></a>
        </div>
      </footer>
    </div>
  );
}
