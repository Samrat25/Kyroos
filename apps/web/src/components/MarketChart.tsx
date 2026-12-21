import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowUpRight, ChartLine } from "lucide-react";
import type { LiveTestnetSnapshot, OracleHistorySnapshot } from "@kyroos/sdk";
import { TokenIcon, useDesk } from "./Desk";

type Props = {
  history: OracleHistorySnapshot | null;
  market: LiveTestnetSnapshot | null;
  loading: boolean;
};
const time=(s:number)=>new Date(s*1000).toISOString().slice(11,16);
const dollars=(n:number)=>"$"+n.toFixed(6);
const copy={
  en:["Oracle price","Recent high","Recent low","Last tick","Price history","Historical data only","Waiting for price history"],
  bn:["ওরাকল মূল্য","সর্বোচ্চ","সর্বনিম্ন","শেষ আপডেট","মূল্যের ইতিহাস","শুধু আগের তথ্য","দাম আসছে"],
  hi:["ओरेकल मूल्य","उच्चतम","न्यूनतम","अंतिम अपडेट","मूल्य इतिहास","केवल पुराना डेटा","मूल्य की प्रतीक्षा"],
};
export function MarketChart({history,market,loading}:Props) {
  const {t,go,locale}=useDesk();
  const words=copy[locale];
  const [asset,setAsset]=useState<"XLM"|"USDC">("XLM");
  const [secondary,setSecondary]=useState(false);
  const report=history?.assets[asset];
  const ticks=(secondary?report?.secondaryTicks:report?.primaryTicks)??[];
  const points=ticks.filter(p=>p.tsSecs>0 && p.price14>0n)
    .map(p=>({ts:p.tsSecs,price:Number(p.price14)/1e14})).sort((a,b)=>a.ts-b.ts);
  const values=points.map(p=>p.price);
  const prices=asset==="XLM"?market?.xlmPrice:market?.usdcPrice;
  const ok=market?.oracleStatus==="OK" && report?.status==="OK";
  const guard=ok && prices?.pMin14?dollars(Number(prices.pMin14)/1e14):t.unavailable;
  const latest=points.at(-1);
  const crossesDay=latest && Math.floor(latest.ts/86400)!==Math.floor(points[0]!.ts/86400);
  const tick=(v:number)=>crossesDay?new Date(v*1000).toISOString().slice(5,16).replace("T"," "):time(v);
  const high=Math.max(...values),low=Math.min(...values);
  const gap=latest?Math.max((high-low)/6,0.000001):0;
  return <section className="market-chart" aria-label={words[4]}>
    <div className="market-strip">
      <div className="market-pair"><span className="pair-marks" aria-hidden="true"><TokenIcon symbol="XLM" size={31}/><TokenIcon symbol="USDC" size={31}/></span><div><b>XLM / USDC</b><small>Blend V2</small></div></div>
      <div><small>{asset} · {words[0]}</small><b>{guard}</b></div>
      <div><small>{words[1]}</small><b>{latest?dollars(high):"—"}</b></div>
      <div><small>{words[2]}</small><b>{latest?dollars(low):"—"}</b></div>
      <div><small>{words[3]}</small><b>{latest?tick(latest.ts)+" UTC":"—"}</b></div>
    </div>
    <div className="market-tools">
      <div role="group" aria-label={words[4]}>
        {(["XLM","USDC"] as const).map(name=><button key={name} onClick={()=>setAsset(name)} aria-pressed={asset===name}>{name}</button>)}
      </div>
      <div role="group" aria-label={t.tabOracle}>
        <button onClick={()=>setSecondary(false)} aria-pressed={!secondary}>Reflector</button>
        <button onClick={()=>setSecondary(true)} aria-pressed={secondary}>RedStone</button>
      </div>
      <button className="market-link" onClick={()=>go("oracle")}>{t.tabOracle}<ArrowUpRight size={14}/></button>
    </div>
    <div className="market-plot">
      <div className="market-legend"><ChartLine size={16}/>{asset} / USD · {secondary?"RedStone":"Reflector"} · UTC
        {!ok&&!loading&&<span>{words[5]} · {market?.oracleStatus!=="OK"?market?.oracleStatus??t.unavailable:report?.status??t.unavailable}</span>}
      </div>
      {points.length>1?<ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{top:16,right:6,bottom:4,left:23}}>
          <defs><linearGradient id="price-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--ice)" stopOpacity=".27"/>
            <stop offset="100%" stopColor="var(--ice)" stopOpacity=".005"/>
          </linearGradient></defs>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 5"/>
          <XAxis dataKey="ts" type="number" domain={["dataMin","dataMax"]} ticks={points.map(p=>p.ts)}
            tickFormatter={tick} minTickGap={25} padding={{left:22,right:20}} tickMargin={8} axisLine={false} tickLine={false} fontSize={11} stroke="var(--muted-foreground)"/>
          <YAxis orientation="right" width={78} domain={[low-gap,high+gap]} tickFormatter={v=>Number(v).toFixed(6)}
            tickCount={6} axisLine={false} tickLine={false} fontSize={11} stroke="var(--muted-foreground)"/>
          <Tooltip labelFormatter={v=>tick(Number(v))+" UTC"} formatter={v=>[dollars(Number(v)),asset]}
            contentStyle={{background:"var(--card)",border:"1px solid var(--border)",borderRadius:8,fontSize:13}}/>
          <Area type="linear" dataKey="price" stroke="var(--ice)" fill="url(#price-fill)" strokeWidth={2.25}
            isAnimationActive={false} dot={{r:3,strokeWidth:2,fill:"var(--card)"}} activeDot={{r:5}}/>
        </AreaChart>
      </ResponsiveContainer>:<div className="market-empty">{loading?words[6]:latest?dollars(latest.price)+" · "+time(latest.ts)+" UTC":t.unavailable}</div>}
    </div>
  </section>;
}
