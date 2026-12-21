import { Activity, ArrowUpRight, ChartPie, CircleHelp, LayoutDashboard, Radio, Shield, SlidersHorizontal, Vault } from "lucide-react";
import { useDesk } from "./Desk";
import { panels } from "./panels";

export type NavView = "oracle" | "portfolio" | "vault" | "guard" | "lend" | "diagnostics" | "setup" | "overview" | "activity";

export function AppNavigation({view,close}: {view: NavView;close?:()=>void}) {
  const {go,c,locale,t}=useDesk();
  const names=panels[locale];
  const items = [
    ["lend",ChartPie],["overview",LayoutDashboard],["vault",Vault],["guard",Shield],
    ["oracle",Radio],["activity",Activity],["diagnostics",SlidersHorizontal],
  ] as const;
  const active=view==="portfolio"?"lend":view;
  const select=(v:NavView)=>{close?.();go(v);};
  return <nav className="side-list" aria-label="Kyroos">
    <a className="dash-brand" href="/" aria-label={c.home}><img width="30" height="30" src="/kyroos-k.png" alt=""/>Kyroos</a>
    {items.map(([id,Icon])=><button key={id} title={names[id]} data-view={id} aria-current={active===id?"page":undefined} onClick={()=>select(id)}><Icon size={19}/>{id==="lend"?t.tabLend:names[id]}</button>)}
    <div className="side-end">
      <button title={c.setup} aria-current={view==="setup"?"page":undefined} onClick={()=>select("setup")}><CircleHelp size={18}/>{c.setup}</button>
      <a href="/#contact">{names.contact}<ArrowUpRight size={16}/></a>
    </div>
  </nav>;
}
