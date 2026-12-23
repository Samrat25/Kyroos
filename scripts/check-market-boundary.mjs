// Cross-platform source tripwire. Constructor pins and runtime checks are the enforcement.
import {readFileSync,readdirSync} from "node:fs";
import {join,relative} from "node:path";
const root = new URL("../", import.meta.url);
const cfg = JSON.parse(readFileSync(new URL("packages/math-vectors/networks.json", root))).testnet;
const bannedIds = [cfg.blendV2.mockOracle,cfg.tokens.kusdc,...Object.entries(cfg.kyroos)
  .filter(([k,v])=>/^simulation/.test(k) && typeof v==="string").map(([,v])=>v)];
const market = [cfg.d2.policy,cfg.d2.protector,cfg.blendV2.pool,cfg.tokens.xlmSac,cfg.tokens.blendUsdc,cfg.oracles.redstoneMultiFeedAdapter,
  cfg.oracles.reflectorExternalCexDex,...["kyroosPolicy","kyroosProtector","dualOracleGuard","swapAdapter","redstoneSep40Adapter"].map(k=>cfg.kyroos[k])];
if (new Set(market).size!==market.length || market.some(id=>!/^C[A-Z2-7]{55}$/.test(id)||bannedIds.includes(id)))
  throw new Error("Missing, duplicate or controlled market address");

const forbidden = /\b(?:set_prices?|seed_ticks|[a-z_]*mockOracle\w*|[a-z_]*simulationOracle\w*|simulation(?:DualOracleGuard|Kyroos\w+|SwapAdapter|Pool)|kUSDC|KEEPER_SYNC_\w*ORACLE|KEEPER_SIMULATION_MODE|pegPrice\w*|test_price|fixed_price|simulateCrashTrajectory|MockSep40Oracle)\b|\/api\/simulation[/-]|\.\/lab\.js/i;
const problems=[];
const suspicious = /(?:price|pRef|pSec)\w*\s*\?\?\s*\d|@kyroos\/sdk\/lab|\b(?:DEMO|SIMULATION)_ORACLE_ADMIN_SECRET\b/i;
function inspect(path) {
  let src=readFileSync(path,"utf8");
  if (path.endsWith(".rs")) src=src.replace(/#\[cfg\(test\)\]\s*mod tests\s*\{[\s\S]*$/,"");
  src.split(/\r?\n/).forEach((line,i)=>{
    if (forbidden.test(line)||suspicious.test(line)||bannedIds.some(id=>id&&line.includes(id))) problems.push(relative(".",path)+":"+(i+1));
  });
}
for (const crate of ["common","dual-oracle-guard","redstone-sep40-adapter","kyroos-policy","kyroos-protector","swap-adapter"]) {
  const dir="contracts/"+crate+"/src";
  for (const file of readdirSync(dir,{recursive:true})) if(file.endsWith(".rs")) inspect(join(dir,file));
}
for (const dir of ["apps/keeper/src","packages/sdk/src","apps/web/src"]) {
  for (const file of readdirSync(dir,{recursive:true})) {
    if (!/\.tsx?$/.test(file)||/mainnetShadow\.ts$/.test(file)) continue;
    if (dir==="packages/sdk/src" && file==="lab.ts") continue;
    if (dir==="apps/web/src" && /(?:CrashLab|CrashSimulator|PreWalletHook)\.tsx$/.test(file)) continue;
    inspect(join(dir,file));
  }
}
inspect("scripts/deploy-testnet.mjs");
for (const file of ["d2-common","d2-proof","d2-release","d2-verify"]) inspect("scripts/"+file+".mjs");
if (problems.length) throw new Error("Controlled-price reference at "+problems.join(", "));
console.log("Market boundary check passed");
