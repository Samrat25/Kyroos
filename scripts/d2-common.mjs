import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { assertTestnetOnly, loadMergedEnv } from "./_testnet-safety.mjs";
import { getTestnetConfig, encodeSep40StellarAsset } from "../packages/sdk/dist/index.js";
export const sdk = createRequire(new URL("../packages/sdk/package.json", import.meta.url))("@stellar/stellar-sdk");
const { Account, Contract, TransactionBuilder, rpc, scValToNative, xdr, Address, hash, StrKey, Networks } = sdk;
export const cfg = getTestnetConfig();
export const env = loadMergedEnv(process.cwd());
export function check(ok, reason) { if (!ok) throw new Error("D2: " + reason); }
assertTestnetOnly({networkPassphrase:cfg.networkPassphrase, rpcUrl:cfg.sorobanRpc, env});
check(cfg.sorobanRpc === "https://soroban-testnet.stellar.org" && cfg.networkPassphrase===Networks.TESTNET &&
  env.KEEPER_EXECUTE==="false" && !Object.entries(env).some(([k,v])=>/^KEEPER_SYNC_.*ORACLE$/.test(k) && /^(true|1)$/i.test(v)), "Testnet safety settings required");
export const server = new rpc.Server(cfg.sorobanRpc);
export const root = "docs/d2";
export const addr = id=>new Address(id).toScVal();
export const wait = n=>new Promise(r=>setTimeout(r,n));
export const json = data=>JSON.stringify(data,(_,x)=>typeof x==="bigint"?String(x):x,2)+"\n";
export function save(name,data) {
  const body=json(data);
  check(!/\bS[A-Z2-7]{55}\b|PRIVATE KEY/.test(body),"private material rejected");
  mkdirSync(root,{recursive:true});
  writeFileSync(root+"/"+name+".json",body);
}
export function predicted(slot) {
  const contractIdPreimage=xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({address:new Address(cfg.kyroos.keeperPublicKey).toScAddress(),salt:Buffer.alloc(32,slot)}));
  const pre=xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId:hash(Buffer.from(Networks.TESTNET)),contractIdPreimage}));
  return StrKey.encodeContract(hash(pre.toXDR()));
}
export const policy=predicted(76), protector=predicted(77);
export async function liveHash(id){
  const key=xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract:new Contract(id).address().toScAddress(),key:xdr.ScVal.scvLedgerKeyContractInstance(),
    durability:xdr.ContractDataDurability.persistent()}));
  const {entries}=await server.getLedgerEntries(key);
  return entries[0]?.val.contractData().val().instance().executable().wasmHash().toString("hex");
}
export async function network(){
  check((await server.getNetwork()).passphrase===Networks.TESTNET,"RPC network mismatch");
  const release=JSON.parse(readFileSync("docs/market-release.json","utf8"));
  await Promise.all([["redstoneSep40Adapter","redstone_sep40_adapter"],["dualOracleGuard","dual_oracle_guard"],
      ["swapAdapter","swap_adapter"],["kyroosPolicy","kyroos_policy"],["kyroosProtector","kyroos_protector"]]
    .map(async([name,file],i)=>{
      check(predicted(71+i)===cfg.kyroos[name] && await liveHash(predicted(71+i))===release.wasm[file+".wasm"],"original contract invalid "+name);
    }));
}
export async function read(id,method,...args){
  const tx=new TransactionBuilder(new Account(cfg.kyroos.keeperPublicKey,"0"),{fee:"100",networkPassphrase:Networks.TESTNET})
    .addOperation(new Contract(id).call(method,...args)).setTimeout(30).build();
  const sim=await server.simulateTransaction(tx);
  if(!rpc.Api.isSimulationSuccess(sim)||!sim.result||rpc.Api.isSimulationRestore(sim))
    throw new Error("D2: "+method+" rejected "+(sim.error?.match(/#\d+/)?.[0]??"unavailable"));
  return scValToNative(sim.result.retval);
}
// Read only the sequence and close time. SDK 16.3 cannot decode this network's header extension.
export async function latestLedger(){
  const reply=await fetch(cfg.sorobanRpc,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getLatestLedger",params:{}})});
  const {result:l}=await reply.json();
  check(Number.isSafeInteger(l?.sequence) && Number(l.closeTime)>0,"missing ledger or timestamp");
  return {sequence:l.sequence,closeTime:l.closeTime};
}
export async function observe(){
  const {kyroos:k,tokens:t}=cfg;
  const [latest,pool,guard]=await Promise.all([latestLedger(),read(cfg.blendV2.pool,"get_config"),read(k.dualOracleGuard,"get_config")]);
  check(guard.reflector===cfg.oracles.reflectorExternalCexDex && guard.secondary===k.redstoneSep40Adapter &&
    guard.min_ticks===6 && BigInt(guard.max_age_secs)===21600n && BigInt(guard.max_dev_bps)===300n,"unverified feeds or limits");
  const out={ledger:latest.sequence,time:new Date(Number(latest.closeTime)*1000).toISOString(),pool:cfg.blendV2.pool,
    poolStatus:pool.status,poolInternalOracle:pool.oracle,guardId:k.dualOracleGuard,guard};
  for (const [name,id] of [["XLM",t.xlmSac],["USDC",t.blendUsdc]]){
    const asset=encodeSep40StellarAsset(id);
    const [validated,history,reflector]=await Promise.all([
      read(k.dualOracleGuard,"validate_price",asset).catch(e=>({halt:e.message.match(/#\d+/)?.[0]??"unavailable"})),
      read(k.redstoneSep40Adapter,"prices",asset,xdr.ScVal.scvU32(6)),
      read(guard.reflector,"prices",xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"),xdr.ScVal.scvSymbol(name)]),xdr.ScVal.scvU32(6))]);
    out[name]={validated,redstone:history,reflector};
  }
  out.ready=pool.status===0 && [out.XLM,out.USDC].every(s=>s.validated?.p_min_14>0n && s.validated.p_max_14>0n);
  save("feeds-"+latest.sequence,out);
  console.log("Ledger",latest.sequence,out.time,"pool",pool.status,"XLM",out.XLM.validated.halt??"OK","USDC",out.USDC.validated.halt??"OK");
  return out;
}
export async function archive(hashHex,label){
  check(/^[0-9a-f]{64}$/.test(hashHex),"invalid hash");
  const raw=await fetch(cfg.sorobanRpc,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getTransaction",params:{hash:hashHex}})});
  const {result:r}=await raw.json();
  check(r?.envelopeXdr && r.resultXdr && r.resultMetaXdr && ["SUCCESS","FAILED"].includes(r.status),"incomplete receipt "+hashHex);
  const tx=TransactionBuilder.fromXDR(r.envelopeXdr,Networks.TESTNET);
  check(tx.hash().toString("hex")===hashHex,"transaction hash mismatch");
  const meta=xdr.TransactionMeta.fromXDR(r.resultMetaXdr,"base64");
  const events=meta.value().sorobanMeta?.()?.diagnosticEvents?.()??meta.value().diagnosticEvents?.()??[];
  const receipt={label,hash:hashHex,source:tx.source,status:r.status,ledger:r.ledger,createdAt:r.createdAt,
    url:"https://stellar.expert/explorer/testnet/tx/"+hashHex,envelopeXdr:r.envelopeXdr,resultXdr:r.resultXdr,
    resultMetaXdr:r.resultMetaXdr,diagnosticEventsXdr:r.diagnosticEventsXdr??events.map(e=>e.toXDR("base64"))};
  save(label,receipt);
  return receipt;
}
export async function send(tx,key,label,expected="SUCCESS"){
  check(tx.source===key.publicKey() && tx.networkPassphrase===Networks.TESTNET && BigInt(tx.fee)<=250000000n,"transaction bounds");
  check(!existsSync(root+"/"+label+".json") && !existsSync("tmp/d2-"+label+".pending"),"already submitted "+label);
  tx.sign(key);
  const id=tx.hash().toString("hex");
  writeFileSync("tmp/d2-"+label+".pending",id,{flag:"wx"});
  const sent=await server.sendTransaction(tx);
  check(sent.hash===id && ["PENDING","DUPLICATE"].includes(sent.status),"submission "+label+" "+sent.status+" "+id);
  for(let n=0;n<40;n++){
    await wait(1800);
    const res=await server.getTransaction(id);
    if(res.status==="NOT_FOUND") continue;
    console.log(label,res.status,res.ledger,id);
    const receipt=await archive(id,label);
    check(res.status===expected && receipt.status===expected,"unexpected result "+label);
    return {hash:id,ledger:res.ledger,returnValue:res.returnValue?scValToNative(res.returnValue):undefined,receipt};
  }
  throw new Error("D2: unresolved "+id);
}
export function fail(e){
  const message=String(e.message).split("\n")[0];
  console.error(message.startsWith("D2:")?message.replace(/S[A-Z2-7]{55}/g,"[redacted]"):"D2 stopped safely at "+e.name+" "+(e.stack?.split("\n").find(l=>l.includes("d2-"))?.match(/d2-[\w.-]+:\d+/)?.[0]??"RPC or configuration"));
  process.exitCode=1;
}
