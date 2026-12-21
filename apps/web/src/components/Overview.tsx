import { useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, Copy, ExternalLink, Shield, ShieldAlert, Wallet } from "lucide-react";
import { formatFixed7, type LiveTestnetSnapshot as Snap, type OnChainKyroosEvent as Event } from "@kyroos/sdk";
import { stellarExpertAccountUrl, stellarExpertTxUrl, type ActiveSession, getActiveSmartAccountAddress } from "../wallet";
import { Skeleton } from "./ui/skeleton";
import { Card } from "./ui/card";
import { useDesk, More, Row } from "./Desk";
import { panels } from "./panels";
import { borrowMin, bufferCoverage, liquidation, matchingRule, meterTicks, protectionState, reason, scenario, ttlThreshold } from "./health";
import { exactAmount } from "./amount";
import { funding, lifetime, loadCycles, type Cycle, type Funding } from "./accountReads";
import type { NavView } from "./AppSidebar";

type Data={session:ActiveSession; s:Snap|null; events:Event[]; cycles:Cycle[]|null; ttl:number|null; wallet:Funding|null;
  online:boolean; mode:string; live:boolean; loading:boolean; now:number; eventError:boolean};
export function useAccountReads(session:ActiveSession,rule:number|null,base:string,realKeeper:boolean) {
  const sa=getActiveSmartAccountAddress(session),owner=session?.kind==="external"?session.address:null;
  const [reads,set]=useState<{key:string;ttl:number|null;wallet:Funding|null;cycles:Cycle[]|null}|null>(null);
  const key=[owner,sa,rule,realKeeper].join("/");
  useEffect(()=>{
    let active=true;
    let pending=false;
    const refresh=async()=>{
      if(pending)return;
      pending=true;
      const [ttl,wallet,cycles]=await Promise.all([
        sa?lifetime(sa,rule).catch(()=>null):null,owner?funding(owner).catch(()=>null):null,
        sa&&realKeeper?loadCycles(base,sa).catch(()=>null):null]);
      pending=false;
      if(active)set({key,ttl,wallet,cycles});
    };
    void refresh();
    const id=setInterval(refresh,15000);
    return ()=>{active=false;clearInterval(id)};
  },[sa,rule,owner,key,base,realKeeper]);
  return reads?.key===key?{ttl:reads.ttl,wallet:reads.wallet,cycles:reads.cycles}:{ttl:null,wallet:null,cycles:null};
}
function useCopy(){const desk=useDesk(); return {...desk,n:panels[desk.locale]};}
const money=(x:bigint)=>formatFixed7(x,7);
const hf=(x:bigint)=>formatFixed7(x,2);
const cap=borrowMin(import.meta.env.VITE_MIN_BORROW_HF);
const pos=(p:number,r=140)=>[170-r*Math.cos(p*Math.PI),166-r*Math.sin(p*Math.PI)];
function arc(a:number,b:number){
  return "M"+pos(a).join(",")+" A140,140 0 0 1 "+pos(b).join(",");
}
export function HealthGauge({s,now,loading,session,projected}:{s:Snap|null;now:number;loading:boolean;session:ActiveSession;projected?:bigint}) {
  const {n,t,connect,c,go}=useCopy();
  const stale=s?.oracleStatus==="HALT_STALE";
  const raw=s && s.debtUsdc7>0n && (s.oracleStatus==="OK"||stale)?s.hf7:null;
  const value=projected??raw;
  const ticks=meterTicks(s,cap);
  const rule=matchingRule(s);
  const max=(ticks.at(-1)??cap)+cap-liquidation;
  const scale=(v:bigint)=>{const x=Number(v)/1e7, top=Number(max)/1e7;
    return x<=1?Math.max(0,x*.2):x<=top ? .2+.65*(x-1)/(top-1) : .85+.15*(1-top/x);};
  const p=value===null?0:scale(value);
  const points=[0,...ticks.map(scale),1];
  const zone=stale?reason(s,now):value===null?(!session?n.empty:!s?t.unavailable:!s.debtUsdc7?n.noDebt:reason(s,now)):
    value<=liquidation?"Liquidation threshold":rule&&!rule.paused&&value<=rule.triggerHf7?"At or below trigger":
    value<cap?"Below borrow minimum":rule&&!rule.paused&&value>=rule.targetHf7?"Above target":"Above borrow minimum";
  const canShow=value!==null && !stale;
  const headline=value!==null?hf(value):s && !s.debtUsdc7?n.noDebt:t.unavailable;
  if(loading && session)return <Skeleton className="h-64 rounded-2xl"/>;
  return <div className={"gauge"+(canShow?"":" muted")} data-testid="gauge" data-state={stale?"stale":value===null?"missing":"valid"}>
    <div className="dial" role="img" aria-label={n.health+" "+headline+" · "+zone}>
      <svg viewBox="0 0 340 181" aria-hidden="true">
        {points.slice(1).map((x,i)=><path key={i} d={arc(points[i]!,x)} stroke={canShow?(i===0?"var(--danger)":i===1?"var(--amber)":"var(--ice)"):"var(--muted-foreground)"} opacity={canShow?1:.34} strokeWidth="10" fill="none"/>)}
        {Array.from({length:61},(_,i)=><line key={i} x1="170" x2="170" y1="42" y2={i%5?46:51} stroke="currentColor" opacity=".32" transform={"rotate("+(i*3-90)+" 170 166)"}/>)}
        {ticks.map((tick,i)=><g key={String(tick)} transform={"rotate("+(scale(tick)*180-90)+" 170 166)"}>
          <path d="M170 16v20" stroke="var(--card)" strokeWidth="4"/><path d="M170 16v20" stroke="currentColor" strokeWidth="1.5"/>
        </g>)}
        {value!==null && <g className="needle" style={{transform:"rotate("+((p-.5)*180)+"deg)"}}>
          <path d="M170 9 176 25 170 77 164 25Z" fill="currentColor" stroke="var(--card)" strokeWidth="2"/>
        </g>}
      </svg>
      <div className="dial-center"><strong className={value===null?"g-empty":""} data-truth="hf">{headline}</strong>
        <span>{projected!==undefined?"Policy simulation":n.health}</span></div>
    </div>
    <div className="zone">{zone}</div>
    <div className="meter-labels">
      <span>{t.liquidationLabel} <b>1.00</b></span>
      {rule&&!rule.paused&&<span>{t.triggerLabel} <b>{exactAmount(rule.triggerHf7)}</b></span>}
      <span>{n.limits} <b>{exactAmount(cap)}</b></span>
      {rule&&!rule.paused&&<span>{t.targetLabel} <b>{exactAmount(rule.targetHf7)}</b></span>}
    </div>
    {!session?<button className="dash-pill" onClick={connect}>{c.connect}<ArrowRight size={16}/></button>:
      s&&!s.debtUsdc7?<button className="dash-link" onClick={()=>go("lend")}>{n.lend} →</button>:null}
  </div>;
}
export function ProtectionShield({s,live,ttl,session,mode,now,loading}:Data){
  const {n,t,go,c}=useCopy();
  const rule=matchingRule(s);
  const status=protectionState(s,!!session,live,ttl!==null && ttl>ttlThreshold);
  const warning=reason(s,now);
  const text=!session?n.empty:!s?n.wait:rule?.paused?c.resume:warning??(!rule?n.why:!live?mode:status==="protected"?n.why:"Check loan, pool and storage readiness.");
  return <Card className="meter-card shield-card">
    <div className="meter-title">{n.guard}<button className="dash-link" onClick={()=>go("guard")} aria-label={n.guard}><ArrowUpRight size={18}/></button></div>
    {loading && session?<Skeleton className="h-20"/>:<>
      <div className="shield-state">{status==="halt"?<ShieldAlert/>:<Shield/>}<strong>{status==="unavailable"?t.unavailable:n[status]}</strong></div>
      <p className="dash-note">{text}</p>
      {s?.debtUsdc7 && s.hf7!==null && s.oracleStatus==="OK"?<Row label={n.health}>{hf(s.hf7)}</Row>:null}
      {rule && <Row label={t.triggerLabel+" → "+t.targetLabel}>{exactAmount(rule.triggerHf7)} → {exactAmount(rule.targetHf7)}</Row>}
      <button className="dash-forward" onClick={()=>go(session?(warning?"oracle":"guard"):"setup")}>
        {session?(warning?n.oracle:rule?c.review:c.guide[3]![0]):c.setup}<ArrowRight size={16}/>
      </button>
    </>}
  </Card>;
}
export function ReadinessRing({s,ttl,online,session}:Data){
  const {n,go,t}=useCopy();
  const r=matchingRule(s),sa=getActiveSmartAccountAddress(session);
  const checks:[boolean,string,NavView][]=[
    [s?.oracleStatus==="OK",n.check,"oracle"],[!!sa&&!!s&&s.walletUsdcBalance7>0n,n.fund,"vault"],
    [!!r&&!r.paused,n.rule,"guard"],[online,n.keeper,"diagnostics"],[ttl!==null&&ttl>ttlThreshold,n.ttl,"diagnostics"]];
  const count=checks.filter(x=>x[0]).length;
  return <Card className="meter-card">
    <div className="meter-title">{n.readiness}</div>
    <div className="readiness">
      <div className="ring" role="img" aria-label={n.readiness+" "+count+" / 5"} style={{background:"conic-gradient(var(--ice) "+count*20+"%,var(--muted) 0)"}}><strong>{count}<small> / 5</small></strong></div>
      <div>{checks.map(([ok,label,v])=><button key={label} onClick={()=>go(!session&&v!=="oracle"&&v!=="diagnostics"?"setup":v)}>
        <i data-ok={ok}>{ok?<Check size={12}/>:null}</i>{label}<ArrowUpRight size={14}/></button>)}</div>
    </div>
    <p className="dash-note">{n.ttl} · {ttl===null?t.unavailable:ttl+" ledgers"}{s?.oracleStatus==="OK"&&s.debtUsdc7>0n&&s.hf7!==null?" · HF "+hf(s.hf7):""}</p>
  </Card>;
}
function AddressLine({address,title}:{address:string;title:string}){
  const [ok,set]=useState(false);
  return <div className="address-line"><span>{title}</span><a href={stellarExpertAccountUrl(address)} target="_blank" rel="noreferrer" title={address}>
    {address.slice(0,6)}…{address.slice(-5)} <ExternalLink size={13}/></a>
    <button aria-label={"Copy "+title} onClick={async()=>{await navigator.clipboard.writeText(address);set(true);setTimeout(()=>set(false),1300);}}>{ok?<Check size={14}/>:<Copy size={14}/>}</button></div>;
}
export function WalletCard({s,session,wallet,loading}:Data){
  const {n,go,t,connect,c}=useCopy();
  const sa=getActiveSmartAccountAddress(session);
  return <Card className="meter-card">
    <div className="meter-title">{n.wallet}<button className="dash-link" aria-label={n.vault} onClick={()=>go("vault")}><ArrowUpRight size={18}/></button></div>
    {!session?<><p className="dash-note">{c.guide[0]![1]}</p><button className="dash-link" onClick={connect}><Wallet size={16}/>{c.connect}</button></>:<>
      {session.kind==="external"&&<AddressLine address={session.address} title={n.wallet}/>}
      {sa && <AddressLine address={sa} title="Smart account"/>}
      {loading?<Skeleton className="h-20"/>:<div className="wallet-pair">
        <div><span>{sa?n.fund:"Wallet USDC"}</span><strong data-truth="usdc">{s?money(s.walletUsdcBalance7):"—"}</strong></div>
        <div><span>{sa?"Idle XLM":"Wallet XLM"}</span><strong data-truth="xlm">{s?money(s.walletXlmBalance7):"—"}</strong></div>
      </div>}
      {session.kind==="external"&&<More title="Wallet balances & fees">
        {wallet?<><Row label="XLM">{money(wallet.xlm)}</Row><Row label="Blend USDC">{wallet.usdc===null?t.unavailable:money(wallet.usdc)}</Row>
          <Row label="USDC trustline">{wallet.trust?"Present":"Missing"}</Row><Row label="Minimum XLM">{money(wallet.minimum)}</Row>
          <Row label="XLM above reserve">{money(wallet.headroom)}</Row></>:<p>{t.unavailable} · Horizon</p>}
      </More>}
    </>}
  </Card>;
}
export function ActionTimeline({data,latest=false}:{data:Data;latest?:boolean}){
  const {n,go,c}=useCopy();
  const sa=getActiveSmartAccountAddress(data.session);
  const actions=[
    ...data.events.filter(e=>sa&&e.smartAccount===sa).map(e=>({ledger:e.ledger,kind:e.kind,body:e.detail,tx:e.txHash,before:e.hfBefore7,after:e.hfAfter7})),
    ...(data.cycles??[]).filter(e=>e.smartAccount===sa).map(e=>({ledger:e.ledger,kind:"Keeper check",body:"Did not act · "+(e.reason==="Healthy"?"Loan above the trigger":e.reason==="GuardUnavailable"?"Price check unavailable":e.reason),tx:"",before:undefined,after:undefined}))
  ].sort((a,b)=>b.ledger-a.ledger);
  return <Card className="meter-card timeline">
    <div className="meter-title">{latest?n.latest:n.activity}{latest&&<button className="dash-link" onClick={()=>go("activity")}>{n.all}<ArrowRight size={16}/></button>}</div>
    {!sa?<button className="dash-link" onClick={()=>go("setup")}>{c.setup} →</button>:actions.length?actions.slice(0,latest?1:30).map((a,i)=>
      <article key={i}><div><strong>{a.kind}</strong><small>Ledger {a.ledger}</small></div>
        <p>{a.body}</p>{a.tx&&<><p>HF {a.before!==undefined?hf(a.before):"—"} → {a.after!==undefined?hf(a.after):"—"} · Cost unavailable</p>
        <a href={stellarExpertTxUrl(a.tx)} target="_blank" rel="noreferrer">Stellar Expert ↗</a></>}</article>)
        :<p className="dash-note">{data.loading?"Loading…":"No matching entries in the current window."}</p>}
    {sa && (data.eventError || data.cycles===null) && <p className="dash-note">{data.eventError?"Contract event history unavailable. ":""}{data.cycles===null?"Keeper history unavailable.":""}</p>}
  </Card>;
}
export function OraclePills({s,now}:Pick<Data,"s"|"now">){
  const {t}=useCopy();
  return <div className="oracle-pills">{(["xlmPrice","usdcPrice"] as const).map((k,i)=><span key={k}>
    {i?"USDC":"XLM"} · <b data-truth={k}>{s?.oracleStatus==="OK" && s[k].pMin14 ? "$"+(Number(s[k].pMin14)/1e14).toFixed(6):t.unavailable}</b>
  </span>)}<span>{reason(s,now)??"Oracle prices"}</span></div>;
}
export function BufferCoverage({s}:{s:Snap}){
  const {n,t}=useCopy();
  const bps=bufferCoverage(s);
  return <div><Row label={n.coverage}>{bps===null?t.unavailable:(bps/100).toFixed(2)+"% drop"}</Row>
    {bps!==null&&<div className="cover-bar"><i style={{width:bps/100+"%"}}/></div>}</div>;
}
export function DropSimulator({data}:{data:Data}){
  const {n,t,go}=useCopy();
  const [drop,set]=useState(0);
  const s=data.s;
  const q=s?scenario(s,drop*100):null;
  const r=matchingRule(s);
  return <Card className="meter-card">
    <div className="meter-title">{n.sim}</div>
    <p className="dash-note">Policy simulation, not a prediction. One repayment at your signed cost ceiling. Actual swap cost and liquidity are unavailable.</p>
    <div className="dash-grid">
      <HealthGauge {...data} projected={q?.before}/>
      <div>
        <label className="drop-control">XLM −{drop}%<input type="range" min={0} max={99} step={1} value={drop} disabled={!q} onChange={e=>set(Number(e.target.value))}/></label>
        {q&&r?<><Row label="Stage 1 · USDC needed from reserve">{money(q.first)}</Row>
          <Row label="Stage 2 · XLM to sell">{q.blocked?t.unavailable:money(q.sold)}</Row>
          <Row label="Stage 2 · USDC out">{q.blocked?t.unavailable:money(q.second)}</Row>
          <Row label="Cost ceiling">{String(r.maxCostBps)} bps</Row>
          <Row label="Resulting HF">{q.after===null?t.unavailable:hf(q.after)}</Row>
          {q.blocked&&<p className="dash-warning">{q.blocked}</p>}</>:<button className="dash-link" onClick={()=>go(s?.oracleStatus==="OK"?"guard":"oracle")}>{reason(s,data.now)??"An active rule and loan are required"} →</button>}
        {s&&<BufferCoverage s={s}/>}
        <More title="Unprotected liquidation penalty">Unavailable. Debt liquidated × pool penalty rate. Neither the liquidated amount nor a verified pool rate is available.</More>
      </div>
    </div>
  </Card>;
}
export function Overview({data}:{data:Data}){
  const {n,go}=useCopy();
  return <div className="overview-grid">
    <Card className="meter-card health-card"><div className="meter-title">{n.health}<button className="dash-link" onClick={()=>go("portfolio")}>{n.lend} <ArrowUpRight size={15}/></button></div>
      <HealthGauge {...data}/></Card>
    <ProtectionShield {...data}/><WalletCard {...data}/><ReadinessRing {...data}/><ActionTimeline data={data} latest/>
  </div>;
}
