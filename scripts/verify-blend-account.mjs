// Real Testnet only. Prepares unsigned transactions using the same SDK as the app.
import { createRequire } from "node:module";
import { assertTestnetOnly,loadMergedEnv } from "./_testnet-safety.mjs";
import { getTestnetConfig,simulateRead,discoverDelegatedSmartAccount,fetchLiveTestnetSnapshot,formatFixed7,
  buildDepositAssetToSmartAccountXdr,buildDelegatedSmartAccountCallXdr,encodeBlendRequests,
  simulateProtectPermissionlessClient } from "../packages/sdk/dist/index.js";
import { collectConfiguredPersistentTargets, buildContractDataLedgerKey,
  DEFAULT_TTL_THRESHOLD_LEDGERS,DEFAULT_TTL_EXTEND_LEDGERS } from "../apps/keeper/dist/ttlJob.js";
const sdk = createRequire(new URL("../packages/sdk/package.json",import.meta.url))("@stellar/stellar-sdk");
const { Address, Keypair, rpc, TransactionBuilder, Operation, SorobanDataBuilder, nativeToScVal }=sdk;
const cfg=getTestnetConfig(),k=cfg.kyroos;
const server=new rpc.Server(cfg.sorobanRpc);
const base="http://127.0.0.1:8787/api/";
const val=a=>new Address(a).toScVal();
const log=(label,value)=>console.log(label,value);
const check=(ok,label)=>{ if(!ok)throw new Error("check: "+label) };
const safe=e=>e.message?.startsWith("check: ")?e.message:(e.message?.match(/Error\(\w+, #\d+\)|#\d{3,5}|[Rr]estore\w*|[Ii]nsufficient balance|[Tt]imeout/)?.[0]??"RPC or authorization unavailable");
const dry=s=>s.running===true && s.mode==="DRY_RUN" && s.executionEnabled===false && s.simulationMode===false;
const status=async()=> (await fetch(base+"status",{signal:AbortSignal.timeout(10000)})).json();
export async function inspect(){
  const env=loadMergedEnv(".");
  assertTestnetOnly({networkPassphrase:cfg.networkPassphrase,rpcUrl:cfg.sorobanRpc,env});
  check(env.KEEPER_EXECUTE==="false","explicit dry run required");
  check((await server.getNetwork()).passphrase===cfg.networkPassphrase,"RPC network identity");
  const owner=Keypair.fromSecret(env.DEMO_USER_SECRET).publicKey();
  const sa=await discoverDelegatedSmartAccount(owner);
  check(sa,"existing account required");
  const current=await status();
  check(dry(current),"running keeper must be Testnet dry run");
  const s=await fetchLiveTestnetSnapshot(sa,undefined,{simulationMode:false});
  const rule=s.policyState;
  check(rule && s.protectorRuleId===rule.ruleId && rule.enabled && !rule.paused &&
    rule.blendPool===cfg.blendV2.pool && rule.protector===k.kyroosProtector && rule.swapAdapter===k.swapAdapter &&
    rule.collateralAsset===cfg.tokens.xlmSac && rule.debtAsset===cfg.tokens.blendUsdc,"policy binding and asset IDs");
  const [poolAllowed,adapterAllowed]=await Promise.all([
    simulateRead(server,k.kyroosPolicy,"is_pool_allowed",[val(cfg.blendV2.pool)]),
    simulateRead(server,k.kyroosPolicy,"is_adapter_allowed",[val(k.swapAdapter)])
  ]);
  check(poolAllowed===true && adapterAllowed===true,"pool and adapter allowlists");
  log("Policy allowlists","Blend pool and adapter permitted");
  const watched=current.watchedAccounts.some(a=>a.smartAccount===sa);
  log("Testnet",{ledger:s.ledgerSequence,pool:s.poolStatus,guard:s.oracleStatus,spread:s.oracleSpreadBps,maxAge:s.oracleMaxAgeSecs,
    hf:s.hf7===null?null:formatFixed7(s.hf7,7),trigger:formatFixed7(rule.triggerHf7,7),debt:formatFixed7(s.debtUsdc7,7),
    collateral:formatFixed7(s.collateralXlm7,7),reserve:formatFixed7(s.walletUsdcBalance7,7),idleXLM:formatFixed7(s.walletXlmBalance7,7),
    watched,keeperSeconds:current.uptimeSecs,lastRoundMs:current.lastRoundMs});
  const own=[{smartAccount:sa,ruleId:rule.ruleId}];
  const targets=[...[["account",sa],...["kyroosPolicy","kyroosProtector","dualOracleGuard","swapAdapter","redstoneSep40Adapter"].map(label=>[label,k[label]])]
    .map(([label,contractId])=>({label,contractId})),
    ...collectConfiguredPersistentTargets(own).filter(t=>[k.kyroosPolicy,k.kyroosProtector].includes(t.contractId)&&!t.keyTag.includes("simulation"))];
  const keys=targets.map(t=>buildContractDataLedgerKey(t.contractId,t.storageKind??"instance",t.persistentKey));
  const result=await server.getLedgerEntries(...keys);
  const low=[],missing=[];
  for(const [i,key] of keys.entries()){
    const item=targets[i],label=item.keyTag?.split("(")[0]??item.label;
    const entry=result.entries.find(e=>e.key.toXDR().equals(key.toXDR()));
    if(!entry?.liveUntilLedgerSeq){ missing.push(label); continue; }
    const left=entry.liveUntilLedgerSeq-result.latestLedger;
    if(left<=DEFAULT_TTL_THRESHOLD_LEDGERS)low.push(key);
    log("TTL "+label,left);
  }
  log("Missing keys (absence alone does not prove archival)",missing);
  const common={ownerAddress:owner,smartAccountId:sa};
  const amount=100000n; // 0.01 token preview, never a reported balance
  const submit=(type,token)=>buildDelegatedSmartAccountCallXdr({...common,contractId:cfg.blendV2.pool,method:"submit",
    args:[val(sa),val(sa),val(sa),encodeBlendRequests([{address:token,amount7:amount,requestType:type}])]});
  const deposit=token=>buildDepositAssetToSmartAccountXdr({...common,assetContractId:token,amount7:amount});
  const withdraw=token=>buildDelegatedSmartAccountCallXdr({...common,contractId:token,method:"transfer",
    args:[val(sa),val(owner),nativeToScVal(amount,{type:"i128"})]});
  const extend=async()=>{
    check(low.length>0,"nothing to extend");
    const built=new TransactionBuilder(await server.getAccount(owner),{fee:sdk.BASE_FEE,networkPassphrase:cfg.networkPassphrase})
      .addOperation(Operation.extendFootprintTtl({extendTo:DEFAULT_TTL_EXTEND_LEDGERS}))
      .setSorobanData(new SorobanDataBuilder().setReadOnly(low).build()).setTimeout(90).build();
    const tx=await server.prepareTransaction(built);
    return {xdr:tx.toXDR(),estimatedFeeXlm7:BigInt(tx.fee)};
  };
  return {env,owner,sa,s,rule,low,missing,watched,submit,deposit,withdraw,extend,amount};
}
async function main(){
  const {env,sa,s,low,watched,submit,deposit,withdraw,extend,amount}=await inspect();
  const {xlmSac:x,blendUsdc:u}=cfg.tokens;
  const protect=await simulateProtectPermissionlessClient({smartAccount:sa});
  log("protect RPC",protect.healthy?"healthy #1205":protect.refused?"refused":protect.simulated?"preview available":safe(new Error(protect.error)));
  if(env.KEEPER_API_TOKEN){
    const res=await fetch(base+"protect",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+env.KEEPER_API_TOKEN},
      body:JSON.stringify({smartAccount:sa,dryRun:true})});
    log("keeper preview HTTP",res.status);
    if(res.ok)check(!(await res.json()).executed,"unexpected execution");
  }else log("keeper preview","operator token not configured");
  const cases=[["deposit XLM",()=>deposit(x)],["deposit USDC",()=>deposit(u)],["vault withdraw USDC",()=>withdraw(u)],
    ["repay via Blend or Vault",()=>submit(5,u)]];
  if(s.walletXlmBalance7>=amount)cases.push(["supply",()=>submit(2,x)],["vault withdraw XLM",()=>withdraw(x)]);
  else log("supply from smart account and vault XLM withdrawal","insufficient idle XLM");
  if(s.oracleStatus==="OK" && s.poolStatus===0 && s.hf7>=12500000n)
    cases.push(["borrow",()=>submit(4,u)],["withdraw collateral",()=>submit(3,x)]);
  else log("risk-increasing previews","blocked by guard, pool or health");
  if(low.length)cases.push(["TTL extension",extend]);
  for(const [name,build] of cases){
    try{
      const p=await build();
      const tx=TransactionBuilder.fromXDR(p.xdr,cfg.networkPassphrase);
      check(!tx.signatures.length && tx.operations.length===1,"unsigned single operation");
      log(name+" prepared, fee in stroops",String(p.estimatedFeeXlm7));
    }catch(e){log(name+" blocked",safe(e));process.exitCode=1;}
  }
  check(dry(await status()) && watched,"watched account in dry run");
}
if(process.argv[1]?.endsWith("verify-blend-account.mjs")) main().catch(e=>{log("Stopped",safe(e));process.exitCode=1});
