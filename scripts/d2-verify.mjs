// Public data only. Recheck archived XDR independently of the deploy process.
import {readFileSync} from "node:fs";
import {sdk,check,network,observe,read,addr,server,cfg,root,liveHash,policy,protector,fail} from "./d2-common.mjs";
const { Networks,TransactionBuilder,scValToNative,xdr,hash }=sdk;
const release=JSON.parse(readFileSync(root+"/release.json"));
const pins=JSON.parse(readFileSync("packages/math-vectors/networks.json")).testnet.d2;
// RPC servers can emit different non-consensus diagnostic traces. Validate
// each against its own raw metadata and compare all consensus fields.
function consensus(r){
  const meta=xdr.TransactionMeta.fromXDR(r.resultMetaXdr,"base64");
  check(meta.switch()===4,"unexpected metadata version");
  const events=meta.value().diagnosticEvents().map(e=>e.toXDR("base64"));
  check(JSON.stringify(events)===JSON.stringify(r.diagnosticEventsXdr??[]),"detached diagnostics");
  meta.value().diagnosticEvents([]);
  return meta.toXDR("base64");
}
async function verify(){
  await network();
  check(new Set([release.deployer,release.keeper,release.admin]).size===3 &&
    release.policy===policy && release.protector===protector &&
    ["deployer","admin","keeper","policy","protector"].every(key=>release[key]===pins[key]),"roles and pins");
  for(const [name,h] of Object.entries(release.transactions)){
    const local=JSON.parse(readFileSync(root+"/"+name+".json"));
    const tx=TransactionBuilder.fromXDR(local.envelopeXdr,Networks.TESTNET);
    const reply=await fetch(cfg.sorobanRpc,{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({jsonrpc:"2.0",id:1,method:"getTransaction",params:{hash:h}})});
    const {result:r}=await reply.json();
    check(r?.status==="SUCCESS" && local.status===r.status && r.ledger===local.ledger &&
      tx.source===release.deployer && tx.hash().toString("hex")===h && pins.transactions[name]===h &&
      ["envelopeXdr","resultXdr"].every(k=>r[k]===local[k]) &&
      consensus(r)===consensus(local),"receipt mismatch "+name);
    const op=tx.operations[0];
    const file=name.split("-")[1];
    if(name.startsWith("upload-")){
      check(hash(op.func.wasm()).toString("hex")===release.wasm[file],"uploaded bytes");
    } else if(name.startsWith("deploy-")){
      const expected=file==="kyroos_policy"?policy:protector;
      const args=op.func.createContractV2().constructorArgs().map(a=>scValToNative(a));
      const wanted=expected===policy?[cfg.kyroos.dualOracleGuard,release.admin,[cfg.blendV2.pool],[cfg.kyroos.swapAdapter]]:[policy,cfg.kyroos.dualOracleGuard];
      check(JSON.stringify(args)===JSON.stringify(wanted) && await liveHash(expected)===release.wasm[file] &&
         scValToNative((await server.getTransaction(h)).returnValue)===expected,"constructor or Wasm");
    } else check(name==="fund-keeper" && op.destination===release.keeper && op.startingBalance==="10.0000000","funding");
    console.log(name,r.ledger,"verified",r.resultMetaXdr===local.resultMetaXdr?"identical":"RPC diagnostics differ");
  }
  check(await read(protector,"get_oracle_guard")===release.guard &&
    await read(policy,"is_pool_allowed",addr(cfg.blendV2.pool)) &&
    await read(policy,"is_adapter_allowed",addr(cfg.kyroos.swapAdapter)),"pinned market");
  await observe();
}
verify().catch(fail);
