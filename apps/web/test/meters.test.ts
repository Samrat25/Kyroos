import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { LiveTestnetSnapshot } from "@kyroos/sdk";
import { ageSeconds, borrowMin, bufferCoverage, meterTicks, protectionState, reason, scenario } from "../src/components/health.ts";

function position() {
  const price = {pMin14:100000000000000n,pMax14:100000000000000n,refAgeSecs:2,secAgeSecs:4};
  return {
    protectorRuleId:1,oracleStatus:"OK",poolStatus:0,ledgerSequence:100,fetchedAt:1000,
    debtUsdc7:1000000000n,collateralXlm7:2000000000n,hf7:20000000n,walletUsdcBalance7:1000000000n,
    xlmPrice:price,usdcPrice:price,xlmReserve:{cFactor7:10000000n},usdcReserve:{lFactor7:10000000n},
    policyState:{enabled:true,paused:false,ruleId:1,triggerHf7:11500000n,targetHf7:13000000n,
      dailyCap:1000000000n,dailyRepaid:0n,maxRepayPerAction:1000000000n,lastActionLedger:0,maxCostBps:100n},
  } as unknown as LiveTestnetSnapshot;
}

test("meter ticks follow the enabled rule linked to this account",()=>{
  const s=position();
  assert.deepEqual(meterTicks(s,borrowMin()),[10000000n,11500000n,12500000n,13000000n]);
  s.protectorRuleId=2;
  assert.deepEqual(meterTicks(s,borrowMin()),[10000000n,12500000n]);
  assert.equal(scenario(s,4500),null);
});
test("stale prices hide projections, age with time, and halt the shield",()=>{
  const s=position();
  s.oracleStatus="HALT_STALE";
  assert.equal(ageSeconds(s,4100),7);
  assert.match(reason(s,4100)!,/7s old/);
  assert.equal(protectionState(s,true,true,true),"halt");
  assert.equal(scenario(s,4500),null);
  assert.equal(bufferCoverage(s),null);
});
test("a dry run or missing lifetime cannot signal protection",()=>{
  const s=position();
  assert.equal(protectionState(s,true,false,true),"halt");
  assert.equal(protectionState(s,true,true,false),"unavailable");
  assert.equal(protectionState(s,true,true,true),"protected");
});
test("one reserve repayment targets the signed HF only inside the trigger",()=>{
  const s=position();
  assert.equal(scenario(s,0)!.first,0n);
  const q=scenario(s,4500)!;
  assert.ok(q.first>0n && q.first<=s.walletUsdcBalance7);
  assert.equal(q.sold,0n);
  assert.ok(q.after!>=s.policyState!.targetHf7);
  assert.equal(bufferCoverage(s),4999);
  assert.equal(scenario(s,5000)!.after,null);
  assert.equal(scenario(s,10000),null);
});
test("exhausted daily allowance blocks projected rescue",()=>{
  const s=position();
  s.policyState!.dailyRepaid=s.policyState!.dailyCap;
  const q=scenario(s,4500)!;
  assert.equal(q.first,0n);
  assert.equal(q.after,null);
  assert.equal(q.blocked,"Repayment limit reached");
});

test("production modules cannot import fixtures, test modules or fake data packages",()=>{
  const paths=["src","../keeper/src","../../packages/sdk/src"];
  const imports=/(?:\bfrom\s*|\b(?:import|require)\s*(?:\(\s*)?)["']([^"']+)["']/g;
  const unsafe=/(?:^|[/._-])(?:__tests__|__mocks__|fixtures?|tests?|spec|faker|mocks?)(?:[/._-]|$)/i;
  for(const root of paths){
    for(const name of readdirSync(root,{recursive:true,encoding:"utf8"})){
      if(!/\.[cm]?[jt]sx?$/.test(name)||unsafe.test(name.replaceAll("\\","/")))continue;
      for(const [,dep] of readFileSync(resolve(root,name),"utf8").matchAll(imports)){
        assert.doesNotMatch(dep,unsafe,name+" imports "+dep);
      }
    }
  }
});
