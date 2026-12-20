import { computeHealthFactor7, computeStage1Repay, computeStage2Swap, type LiveTestnetSnapshot } from "@kyroos/sdk";
import { parseFixed7 } from "./amount.ts";

export const liquidation = 10_000_000n;
const min = (...xs:bigint[])=>xs.reduce((a,b)=>a<b?a:b);
export const ttlThreshold = 15*17_280; // apps/keeper/src/ttlJob.ts
export function borrowMin(value?:string) {
  const x=parseFixed7(value??"");
  return x>=10_500_000n && x<=20_000_000n ? x : 12_500_000n;
}
export function matchingRule(s:LiveTestnetSnapshot|null) {
  const r=s?.policyState;
  return r && r.enabled && r.ruleId===s?.protectorRuleId ? r : null;
}
export function meterTicks(s:LiveTestnetSnapshot|null, cap:bigint) {
  const r=matchingRule(s);
  return [...new Set([liquidation, cap, ...(r && !r.paused ? [r.triggerHf7,r.targetHf7] : [])])].sort((a,b)=>a<b?-1:a>b?1:0);
}
export function ageSeconds(s:LiveTestnetSnapshot,now:number) {
  const ages=[s.xlmPrice,s.usdcPrice].flatMap(p=>[p.refAgeSecs,p.secAgeSecs]).filter((a):a is number=>a!==null);
  return ages.length ? Math.max(...ages)+Math.max(0,Math.floor((now-s.fetchedAt)/1000)) : null;
}
export function reason(s:LiveTestnetSnapshot|null,now:number) {
  if(!s) return "Waiting for Stellar Testnet";
  if(s.oracleStatus==="HALT_DIVERGENCE") return "Price gap "+(s.oracleSpreadBps??"unavailable")+" bps · limit "+s.oracleMaxDevBps+" bps";
  if(s.oracleStatus==="HALT_STALE") {
    const age=ageSeconds(s,now);
    return "Stale price"+(age===null?"":" · "+age+"s old");
  }
  if(s.oracleStatus!=="OK") return "Price verification unavailable";
  return null;
}
export function protectionState(s:LiveTestnetSnapshot|null,connected:boolean,keeperLive:boolean,ttlOK:boolean) {
  if(!connected || !s) return "unavailable";
  const r=matchingRule(s);
  if(!r) return s.protectorRuleId!==null ? "unavailable" : "unarmed";
  if(r.paused || s.oracleStatus!=="OK" || !keeperLive) return "halt";
  if(!ttlOK || !s.debtUsdc7 || s.hf7===null || s.hf7<=liquidation || s.poolStatus!==0) return "unavailable";
  return "protected";
}
// One policy-limited pass. The signed cost ceiling is a stress assumption, never a live quote.
export function scenario(s:LiveTestnetSnapshot,dropBps:number) {
  const r=matchingRule(s);
  if(!r || r.paused || s.oracleStatus!=="OK" || !s.debtUsdc7 || !s.xlmPrice.pMin14 || !s.usdcPrice.pMax14 ||
    !Number.isInteger(dropBps)||dropBps<0||dropBps>=10000) return null;
  const col=s.collateralXlm7,debt=s.debtUsdc7;
  const px=s.xlmPrice.pMin14*BigInt(10000-dropBps)/10000n,usd=s.usdcPrice.pMax14;
  const cf=s.xlmReserve.cFactor7,lf=s.usdcReserve.lFactor7;
  if(px<=0n||usd<=0n||cf<=0n||lf<=0n||r.targetHf7<=0n)return null;
  const health=(c:bigint,d:bigint)=>computeHealthFactor7(c,px,cf,d,usd,lf);
  const before=health(col,debt);
  const budget=min(r.maxRepayPerAction,r.dailyCap-r.dailyRepaid,debt);
  const required=before<=r.triggerHf7 ? computeStage1Repay(col,px,cf,debt,usd,lf,r.targetHf7,debt):0n;
  const first=min(required,s.walletUsdcBalance7,budget>0n?budget:0n);
  const needsSwap=required>first;
  let sold=0n,second=0n;
  let blocked=before<=liquidation ? "Liquidation threshold reached" :
    s.poolStatus!==0 ? "Pool restrictions require a contract preview" :
    required>0n && r.lastActionLedger>0 && s.ledgerSequence<r.lastActionLedger+r.cooldownLedgers ? "Cooldown" :
    needsSwap && budget<=first ? "Repayment limit reached" : "";
  if(needsSwap && !blocked){
    try{
      const plan=computeStage2Swap(col,px,cf,debt-first,usd,lf,r.targetHf7,r.maxCostBps,r.maxCostBps);
      if(plan.sellColU>=col || plan.expectedOutU>budget-first || plan.expectedOutU<=0n) blocked="Outside collateral or repayment limits";
      else {sold=plan.sellColU; second=plan.expectedOutU;}
    }catch{blocked="No feasible swap at the signed cost limit";}
  }
  return {before,first,second,sold,needsSwap,blocked,after:blocked?null:health(col-sold,debt-first-second)};
}
export function bufferCoverage(s:LiveTestnetSnapshot) {
  if(!scenario(s,0)) return null;
  let lo=-1,hi=10000;
  while(hi-lo>1) {
    const mid=Math.floor((hi+lo)/2), q=scenario(s,mid);
    if(!q || q.needsSwap || q.blocked)hi=mid; else lo=mid;
  }
  return Math.max(lo,0);
}
