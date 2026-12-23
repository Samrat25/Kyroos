import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { previewAction, stopReasons } from "../dist/index.js";

const lines = readFileSync(new URL("../../math-vectors/rule-status.csv", import.meta.url),"utf8").trim().split(/\r?\n/);
const fields = lines.shift()!.split(",");
const cases = lines.map(line => Object.fromEntries(line.split(",").map((v,i) => [fields[i],v])));
const token = (n:string) => BigInt(n)*10000000n;
const loan = {
  collateralShares7:token("160000"), debtShares7:token("14000"), walletUsdcBalance7:token("3000"),
  bRate12:1020000000000n,dRate12:1050000000000n,cFactor7:7500000n,lFactor7:9500000n,ledgerSequence:1000,
  oracleStatus:"OK",guard:{xlm14:13800000000000n,usdc14:100000000000000n},
  poolComparison:{xlm14:42000000000000n,usdc14:100000000000000n}
} as const;
const rule = {
  minUsdcBalance:0n,reserveOnly:true,maxRepayPerAction:token("300"),dailyCap:token("600"),
  dailyRepaid:0n,windowStartLedger:1000,lastActionLedger:0,cooldownLedgers:12,triggerHf7:11500000n,enabled:true,paused:false
};
test("D3 matrix contains three rows per action and all stop reasons",()=>{
  assert.equal(cases.length,12);
  for (const action of ["supply","borrow","repay","withdraw"]) assert.equal(cases.filter(c=>c.action===action).length,3);
  assert.deepEqual(new Set(cases.map(c=>c.reason)), new Set(stopReasons));
});
for(const c of cases) test("D3 "+c.action+" "+c.amount+" "+c.reason,()=>{
  const status = {valid:"OK",stale:"HALT_STALE",divergent:"HALT_DIVERGENCE"}[c.prices];
  const result=previewAction({...loan,oracleStatus:status}, {...rule,
    minUsdcBalance:token(c.minimum),maxRepayPerAction:token(c.action_cap),dailyCap:token(c.daily_cap),
    dailyRepaid:token(c.used),paused:c.paused==="1",lastActionLedger:c.cooldown==="1"?999:0},c.action,token(c.amount));
  assert.deepEqual(result,{
    collateralXlm7:BigInt(c.collateral7),debtUsdc7:BigInt(c.debt7),walletUsdcBalance7:BigInt(c.wallet7),
    spendable7:token(c.spendable),reason:c.reason,guardHf7:c.guard_hf7?BigInt(c.guard_hf7):null,poolHf7:BigInt(c.pool_hf7)
  });
});
test("pool comparison never reaches guard health, reason or budget",()=>{
  const a=previewAction(loan,rule,"borrow",1n);
  const b=previewAction({...loan,poolComparison:null},rule,"borrow",1n);
  assert.deepEqual({...a,poolHf7:null},b);
  const blocked=previewAction({...loan,guard:null},rule,"borrow",1n);
  assert.equal(blocked.guardHf7,null);
  assert.equal(blocked.reason,"PriceUnavailable");
  assert.ok(blocked.poolHf7);
  assert.equal(previewAction(loan,null,"borrow",1n).reason,null);
});
test("daily reset and cooldown boundaries are inclusive",()=>{
  const state={...rule,lastActionLedger:18268,dailyRepaid:rule.dailyCap};
  assert.equal(previewAction({...loan,ledgerSequence:18279},state,"borrow",1n).reason,"Cooldown");
  assert.equal(previewAction({...loan,ledgerSequence:18280},state,"borrow",1n).reason,"Ready");
});
test("empty loans, overpayments, minimum settings and rounding",()=>{
  const row=previewAction({...loan,walletUsdcBalance7:token("14700")},rule,"repay",token("14700"));
  assert.equal(row.guardHf7,null);
  assert.equal(row.reason,"Healthy");
  assert.throws(()=>previewAction(loan,rule,"repay",token("3001")));
  assert.throws(()=>previewAction(loan,rule,"withdraw",token("163201")));
  assert.throws(()=>previewAction(loan,{...rule,reserveOnly:false,minUsdcBalance:1n},"supply",1n));
  assert.equal(previewAction(loan,rule,"borrow",1n).debtUsdc7,token("14700")+2n);
});
