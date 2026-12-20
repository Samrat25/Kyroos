import { useState } from "react";
import { Activity, ChartPie, Check, CircleHelp, Copy, ExternalLink, LayoutDashboard, LogOut, Menu, Moon, Radio, Settings2, Shield, Sun, Vault, Wallet } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "./ui/sheet";
import { panels } from "./panels";
import { AppNavigation, type NavView } from "./AppSidebar";
import { useDesk } from "./Desk";
import { stellarExpertAccountUrl, type ActiveSession } from "@/wallet";
import type { Locale } from "@/i18n";

interface Props {
  view: NavView;
  onLocaleChange: (loc: Locale) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  session: ActiveSession;
  busyMsg: string | null;
  copiedId: string | null;
  onCopy: (id: string) => void;
  onFriendbotTopup: () => void;
  onDisconnect: () => void;
}

export function TopBar({view, onLocaleChange, theme, onToggleTheme, session, busyMsg,
  copiedId, onCopy, onFriendbotTopup, onDisconnect}: Props) {
  const { t, locale, c, go, connect, words } = useDesk();
  const [open, setOpen] = useState(false);
  const [menu,setMenu]=useState(false);
  const labels=panels[locale];
  const themeLabel = theme === "dark" ? t.themeLight : t.themeDark;
  const navTabs = [
    ["overview", LayoutDashboard, labels.overview],
    ["lend", ChartPie, labels.lend],
    ["guard", Shield, labels.guard],
    ["vault", Vault, labels.vault],
    ["oracle", Radio, labels.oracle],
    ["setup", CircleHelp, c.setup],
  ] as const;
  const activeNav = view === "portfolio" ? "overview" : view;
  return <header className="dash-bar">
    <div className="flex items-center gap-3">
      <button className="md:hidden" aria-label={labels.menu} onClick={()=>setMenu(true)}><Menu size={22}/></button>
      <a className="dash-brand" href="/" aria-label={c.home}>
        <img width="28" height="28" src="/kyroos.svg" alt="" />
        Kyroos
      </a>
    </div>
    <nav className="dash-nav" aria-label={labels.menu}>
      {navTabs.map(([id, Icon, label]) => (
        <button
          key={id}
          type="button"
          data-view={id}
          aria-current={activeNav === id ? "page" : undefined}
          onClick={() => go(id)}
        >
          <Icon size={18} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
    <Sheet open={menu} onOpenChange={setMenu}>
      <SheetContent side="left" className="meter-drawer">
        <SheetHeader className="sr-only"><SheetTitle>Kyroos</SheetTitle><SheetDescription>{labels.menu}</SheetDescription></SheetHeader>
        <AppNavigation view={view} close={()=>setMenu(false)}/>
      </SheetContent>
    </Sheet>
    <div className="dash-utils">
      <span className="dash-net" title={t.testnetBadge}>Testnet</span>
      <button className="dash-settings" aria-label={words.settings} onClick={() => setOpen(true)}><Settings2 size={19}/></button>
      {(session || view !== "setup") && <button disabled={!!busyMsg} className="dash-pill" onClick={session ? () => setOpen(true) : connect}>
        <Wallet size={16}/>{session ? session.address.slice(0,4) + "…" + session.address.slice(-4) : words.connect}
      </button>}
    </div>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="dash-dialog">
        <DialogHeader><DialogTitle>{words.settings}</DialogTitle></DialogHeader>
        {session && <div className="dash-line">
          <a className="dash-link" target="_blank" rel="noreferrer" href={stellarExpertAccountUrl(session.address)}>
            {session.address.slice(0,8)}…{session.address.slice(-6)}<ExternalLink size={15}/>
          </a>
          <button className="dash-link" aria-label="Copy address" onClick={() => onCopy(session.address)}>
            {copiedId === session.address ? <Check size={16}/> : <Copy size={16}/>}
          </button>
        </div>}
        <label className="dash-line">{c.lang}
          <select value={locale} onChange={e=>onLocaleChange(e.target.value as Locale)}>
            <option value="en">English</option><option value="bn">বাংলা</option><option value="hi">हिन्दी</option>
          </select>
        </label>
        <button className="dash-line" onClick={onToggleTheme}>{themeLabel}{theme === "dark" ? <Sun size={18}/> : <Moon size={18}/>}</button>
        <button className="dash-line" onClick={()=>{setOpen(false); go("diagnostics");}}>{t.tabDiagnostics}<Activity size={18}/></button>
        {session?.kind === "smart-account" && <button disabled={!!busyMsg} className="dash-line" onClick={()=>{setOpen(false); onFriendbotTopup();}}>Request Testnet XLM from Friendbot</button>}
        {session && <button className="dash-line" onClick={()=>{setOpen(false); onDisconnect();}}>{words.disconnect}<LogOut size={18}/></button>}
      </DialogContent>
    </Dialog>
  </header>;
}
