// Samples the existing local keeper, without loading keys or recording account identifiers.
import {mkdirSync,appendFileSync,writeFileSync} from "node:fs";
import {setTimeout as delay} from "node:timers/promises";
import {getTestnetConfig} from "../packages/sdk/dist/index.js";
import {assertTestnetOnly} from "./_testnet-safety.mjs";

const cfg=getTestnetConfig();
assertTestnetOnly({networkPassphrase:cfg.networkPassphrase,rpcUrl:cfg.sorobanRpc});
const folder="docs/runs/keeper-observation-"+new Date().toISOString().replace(/[:.]/g,"-");
mkdirSync(folder,{recursive:true});
const start=Date.now(),duration=24*3600000;
let previous=0,uptime=0,lastAdvance=start,lastSample=start,issues=0,samples=0;
console.log("Observation",folder);
do {
  const now=Date.now();
  const sample={time:new Date(now).toISOString(),elapsedSeconds:Math.floor((now-start)/1000)};
  let stop=false;
  try {
    const r=await fetch("http://127.0.0.1:8787/api/status",{signal:AbortSignal.timeout(10000),redirect:"error"});
    if(!r.ok)throw Error();
    const s=await r.json();
    if(!s.running || s.mode!=="DRY_RUN" || s.executionEnabled!==false || s.simulationMode!==false ||
       s.contracts?.kyroosProtector!==cfg.kyroos.kyroosProtector || !Number.isSafeInteger(s.latestLedger)){
      sample.issue="keeper stopped or outside expected mode";stop=true;
    }else{
      if(s.uptimeSecs<uptime || s.latestLedger<previous)sample.issue="restart or ledger regression";
      if(s.latestLedger>previous)lastAdvance=now;
      if(now-lastAdvance>180000)sample.issue="ledger did not advance for three minutes";
      if(now-lastSample>120000)sample.issue="observation gap";
      previous=s.latestLedger;uptime=s.uptimeSecs;
      Object.assign(sample,{ledger:previous,uptime,watched:s.watchedCount,roundMs:s.lastRoundMs,
        priceStatus:s.xlmPrice?.status??"UNAVAILABLE",recentErrors:s.recentErrors?.length,mode:s.mode});
    }
  }catch{sample.issue="keeper unreachable";}
  lastSample=now;
  if(sample.issue)issues++;
  samples++;
  appendFileSync(folder+"/samples.jsonl",JSON.stringify(sample)+"\n");
  const state=stop?"stopped":now-start>=duration?(issues?"finished with gaps":"finished"):"in progress";
  writeFileSync(folder+"/summary.json",JSON.stringify({start:new Date(start).toISOString(),state,samples,issues,last:sample},null,2));
  if(samples===1 || state!=="in progress")console.log(state,samples,issues,sample.ledger);
  if(state!=="in progress")break;
  await delay(Math.min(60000,Math.max(0,start+duration-Date.now())));
}while(true);
if(issues)process.exitCode=1;
