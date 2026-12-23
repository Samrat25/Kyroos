// Testnet proof only. No price writers, simulated markets or arbitrary targets.
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { sdk, cfg, env, check, server, network, observe, read, liveHash, latestLedger, addr,
  send, wait, save, root, policy, protector, fail } from "./d2-common.mjs";
import { makeVirtualWebAuthnPasskey, callWithVirtualPasskey, cleanupSmartAccount, sendTokenTransfer } from "./verify-real-pool-stage1.mjs";
import { buildWebAuthnKeyData, encodeSignerExternal, encodeAuthPayloadV08, encodeProtectParams, encodeBlendRequests,
  encodeKyroosAccountParams, fetchLiveTestnetSnapshot, computeHealthFactor7 } from "../packages/sdk/dist/index.js";
import { readSpendCaps,enforceRunCapsAndFloor } from "./_testnet-safety.mjs";
const { Address, Contract, Operation, Keypair, TransactionBuilder, Networks, hash, scValToNative, rpc, xdr }=sdk;
const release=JSON.parse(readFileSync(root+"/release.json"));
const {xlmSac:xlm,blendUsdc:usdc}=cfg.tokens;
const pool=cfg.blendV2.pool, swap=cfg.kyroos.swapAdapter;
const unit=10_000_000n,trigger=13_500_000n,target=16_500_000n,cooldown=12;
const submitFor=label=>(tx,key)=>send(tx,key,label);
const key=name=>Keypair.fromSecret(env[name]);
const sponsor=key("TEST_USER_SECRET"), dustHelper=key("DEMO_USER_SECRET"), keeper=key("D2_KEEPER_SECRET");
const build=async(k,op,sd,fee="40000")=>new TransactionBuilder(await server.getAccount(k.publicKey()),{
  fee,networkPassphrase:Networks.TESTNET,...(sd?{sorobanData:sd}:{})}).addOperation(op).setTimeout(60).build();

async function checkRelease(){
  await network();
  check(keeper.publicKey()===release.keeper && release.deployer===key("DEPLOYER_SECRET").publicKey() &&
    key("D2_ADMIN_SECRET").publicKey()===release.admin &&
    new Set([release.keeper,release.admin,release.deployer,sponsor.publicKey(),dustHelper.publicKey()]).size===5,"roles");
  check(policy===release.policy && protector===release.protector && pool===release.pool && swap===release.swapAdapter &&
    await liveHash(policy)===release.wasm.kyroos_policy && await liveHash(protector)===release.wasm.kyroos_protector &&
    await read(protector,"get_oracle_guard")===cfg.kyroos.dualOracleGuard,"D2 release");
}
function ownerKey(){
  // Keep recovery possible if the terminal closes mid-run. No secret enters the evidence directory.
  if(!env.D2_OWNER_PKCS8 && !env.D2_OWNER_CREDENTIAL){
    check(!existsSync(root+"/position.json") && !existsSync("tmp/d2-account.pending"),"owner missing for existing run");
    const {privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
    env.D2_OWNER_PKCS8=privateKey.export({format:"der",type:"pkcs8"}).toString("base64");
    env.D2_OWNER_CREDENTIAL=randomBytes(32).toString("base64");
    appendFileSync(".env","\nD2_OWNER_PKCS8="+env.D2_OWNER_PKCS8+"\nD2_OWNER_CREDENTIAL="+env.D2_OWNER_CREDENTIAL+"\n");
  }
  const privateKey=createPrivateKey({key:Buffer.from(env.D2_OWNER_PKCS8,"base64"),format:"der",type:"pkcs8"});
  return makeVirtualWebAuthnPasskey({privateKey,publicKey:createPublicKey(privateKey),rawCredId:Buffer.from(env.D2_OWNER_CREDENTIAL,"base64")});
}
async function status(sa){return read(protector,"rule_status",addr(sa))}
async function snapshot(sa){
  const s=await fetchLiveTestnetSnapshot(sa);
  check(s.poolStatus===0 && s.oracleStatus==="OK" && s.hf7>0n && s.hf7<trigger,"guard, pool or trigger");
  const raw=await read(pool,"get_positions",addr(sa));
  return {ledger:s.ledgerSequence,health:s.hf7,debt:s.debtUsdc7,reserve:s.walletUsdcBalance7,
    collateralShares:raw.collateral[s.xlmReserve.index],xlm:s.xlmPrice.pMin14,usdc:s.usdcPrice.pMax14};
}
async function cooldownOver(ledger){
  for(let i=0;i<45;i++){
    if((await latestLedger()).sequence>=ledger+cooldown) return;
    await wait(3000);
  }
  throw new Error("D2: cooldown timeout");
}
// Create distinct, never-submitted allowed calls for the two rejection footprints.
// Authentication uses only the installed zero-signer rules, never the borrower key.
async function prepare(sa,ruleId,amount){
  const args=encodeProtectParams({actionId32:randomBytes(32),contextRuleId:ruleId,maxRounds:1,estCostBps:50n,
    swapDeadline:BigInt((await latestLedger()).closeTime)+480n});
  const op=new Contract(protector).call("protect",addr(sa),args);
  const initial=await server.simulateTransaction(await build(keeper,op));
  check(rpc.Api.isSimulationSuccess(initial) && !rpc.Api.isSimulationRestore(initial) && initial.result?.auth?.length,
    "protect footprint "+(initial.error?.match(/#\d+/)?.[0]??"missing"));
  const ids=new Map([[protector,ruleId],[pool,ruleId+1],[usdc,ruleId+4]]);
  const auth=initial.result.auth.map(entry=>{
    const c=entry.credentials().address();
    check(Address.fromScAddress(c.address()).toString()===sa,"unexpected authorizer");
    const rules=[];
    function visit(inv){
      const fn=inv.function().contractFn();
      const id=Address.fromScAddress(fn.contractAddress()).toString();
      check(ids.has(id) && fn.functionName().toString()===(id===protector?"protect":id===pool?"submit":"transfer"),"non-repayment context");
      rules.push(ids.get(id));
      inv.subInvocations().forEach(visit);
    }
    visit(entry.rootInvocation());
    c.signatureExpirationLedger(initial.latestLedger+120);
    c.signature(encodeAuthPayloadV08(rules,[]));
    return entry;
  });
  const patched=Operation.invokeHostFunction({func:op.func,auth});
  const raw=await build(keeper,patched);
  const result=await server.simulateTransaction(raw);
  check(rpc.Api.isSimulationSuccess(result) && !rpc.Api.isSimulationRestore(result) && result.result?.retval,
    "permissionless preflight "+(result.error?.match(/#\d+/)?.[0]??"failed"));
  const v=scValToNative(result.result.retval);
  check(v.stage1_repaid===amount && v.stage2_swapped_col===0n && v.stage2_repaid===0n &&
    v.hf_after_7<trigger && v.hf_after_7>v.hf_before_7 && v.partial,"preflight outcome");
  const ready=rpc.assembleTransaction(raw,result).build();
  const data=ready.toEnvelope().v1().tx().ext().sorobanData();
  check(data.resources().instructions()<=400000000 && BigInt(ready.fee)<10000000n,"keeper resources");
  return {op:patched,data,fee:ready.fee,ledger:result.latestLedger,expected:v};
}
function errors(receipt){
  const codes=new Set();
  function visit(v){
    if(v.switch().name==="scvError" && v.error().switch().name==="sceContract") codes.add(v.error().contractCode());
    if(v.switch().name==="scvVec") v.vec()?.forEach(visit);
  }
  for(const d of receipt.diagnosticEventsXdr){
    const event=xdr.DiagnosticEvent.fromXDR(d,"base64").event().body().v0();
    event.topics().forEach(visit);
    visit(event.data());
  }
  return [...codes];
}
async function execute(plan,label,code){
  const tx=await build(keeper,plan.op,plan.data,plan.fee);
  check((await latestLedger()).sequence-plan.ledger<90,"expired footprint");
  if(code){
    const sim=await server.simulateTransaction(tx);
    check(rpc.Api.isSimulationError(sim),"expected refusal before signing");
  }
  check(process.env.KEEPER_EXECUTE==="true","keeper disabled");
  const res=await send(tx,keeper,label,code?"FAILED":"SUCCESS");
  if(code){
    const diagnostics=errors(res.receipt);
    save(label+"-diagnostic",{hash:res.hash,diagnostics,allowedAt:plan.ledger,allowed:plan.expected});
    check(diagnostics.includes(code),"missing diagnostic "+code);
  }
  return res;
}
async function run(){
  const mode=process.argv[2];
  check(["--check","--run","--cleanup"].includes(mode),"explicit mode required");
  await checkRelease();
  if(mode==="--cleanup"){
    const position=JSON.parse(readFileSync(root+"/position.json"));
    check(position.ownerCredential===ownerKey().credentialId,"owner credential mismatch");
    const cleanup=await cleanupSmartAccount({server,cfg,sponsor,dustHelper,saId:position.sa,passkey:ownerKey(),submitFor});
    save("closed",cleanup);
    return;
  }
  const prices=await observe();
  if(!prices.ready) {
    console.log("HALTED before opening a loan. Both guard calls must pass.");
    process.exitCode=2;
    return;
  }
  const s=await fetchLiveTestnetSnapshot(null);
  check(s.poolStatus===0 && s.oracleStatus==="OK" && s.xlmPrice.pMin14>0n && s.usdcPrice.pMax14>0n,"market unavailable");
  const collateral=250n*unit;
  const debt=collateral*s.xlmPrice.pMin14*s.xlmReserve.cFactor7*s.usdcReserve.lFactor7/
    (s.usdcPrice.pMax14*11900000n*unit);
  const hf=computeHealthFactor7(collateral,s.xlmPrice.pMin14,s.xlmReserve.cFactor7,debt,s.usdcPrice.pMax14,s.usdcReserve.lFactor7);
  check(hf>11000000n && hf<12500000n && debt>unit && debt<=25n*unit,"borrow window");
  const balance=await read(xlm,"balance",addr(sponsor.publicKey()));
  enforceRunCapsAndFloor({xlmFundAmt:250,usdcBorrowAmt:Number((debt+unit-1n)/unit),
    sponsorXlmBalance:Number(balance/unit)-25,caps:readSpendCaps(env)});
  check(await read(usdc,"balance",addr(dustHelper.publicKey()))>unit &&
    await read(xlm,"balance",addr(keeper.publicKey()))>5n*unit,"fee or cleanup reserve");
  if(mode==="--check") return;
  check(!existsSync(root+"/position.json") && !existsSync("tmp/d2-account.pending"),"run already started");
  const passkey=ownerKey();
  const signer=encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier,
    buildWebAuthnKeyData(passkey.pubKey65,passkey.credentialId));
  const op=Operation.createCustomContract({address:new Address(sponsor.publicKey()),
    wasmHash:Buffer.from(cfg.ozSmartAccountV080.wasmHash,"hex"),salt:hash(Buffer.from(passkey.rawCredId)),
    constructorArgs:[xdr.ScVal.scvVec([signer]),xdr.ScVal.scvMap([])]});
  const account=await send(await server.prepareTransaction(await build(sponsor,op)),sponsor,"account");
  const sa=account.returnValue;
  check(typeof sa==="string" && sa.startsWith("C"),"account creation");
  const proof={sa,pool,policy,protector,keeper:keeper.publicKey(),sponsor:sponsor.publicKey(),
    ownerCredential:passkey.credentialId,collateral,debt,trigger,target,cooldown,steps:[]};
  const record=(name,data)=>{proof.steps.push({name,...data});save("position",proof)};
  const owner=(label,contract,method,args)=>callWithVirtualPasskey(server,sponsor,cfg,sa,passkey,contract,method,args,submitFor(label));
  const fund=(k,asset,amount,label)=>sendTokenTransfer(server,cfg,k,asset,k.publicKey(),sa,amount,submitFor(label));
  const a=addr(sa);
  record("account",{hash:account.hash});
  try {
    await fund(sponsor,xlm,collateral,"fund-borrower");
    check((await observe()).ready,"feeds halted before borrowing");
    await owner("supply-borrow",pool,"submit",[a,a,a,encodeBlendRequests([
      {address:xlm,amount7:collateral,requestType:2},{address:usdc,amount7:debt,requestType:4}])]);
    const before=await snapshot(sa);
    check(before.reserve===debt && before.collateralShares>0n,"borrower balances");
    const payment=debt/25n;
    const first=debt-payment,second=first-payment;
    const params=minUsdcBalance=>encodeKyroosAccountParams({protector,blendPool:pool,swapAdapter:swap,
      collateralAsset:xlm,debtAsset:usdc,triggerHf7:trigger,targetHf7:target,maxCostBps:200n,
      maxRepayPerAction:debt,dailyCap:debt,cooldownLedgers:cooldown,minUsdcBalance,reserveOnly:true});
    const active=await owner("sign-rule",protector,"activate_policy",[a,params(first)]);
    const id=active.returnValue;
    check(Number.isInteger(id),"missing rule id");
    record("signed",{hash:active.hash,id,first,second,before});
    async function assertState(reason,room){
      const v=await status(sa);
      check(v.reason?.[0]===reason && v.spendable_7===room,"unexpected rule state "+v.reason?.[0]);
    }
    async function pay(label,floor){
      await assertState("Ready",payment);
      const result=await execute(await prepare(sa,id,payment),label);
      const r=result.returnValue;
      const after=await snapshot(sa);
      record(label,{hash:result.hash,result:r,after});
      check(r.stage1_repaid===payment && r.stage2_swapped_col===0n && r.stage2_repaid===0n &&
        r.hf_before_7<r.hf_after_7 && r.hf_after_7<trigger && r.partial &&
        after.reserve===floor && after.collateralShares===before.collateralShares,"repayment conditions");
      await cooldownOver(result.ledger);
    }
    async function reject(plan,label,code){
      const prior=await snapshot(sa);
      const rejected=await execute(plan,label,code);
      const after=await snapshot(sa);
      record(label,{hash:rejected.hash,code,prior,after});
      check(after.reserve===prior.reserve && after.collateralShares===prior.collateralShares,"unexpected movement");
    }
    process.env.KEEPER_EXECUTE="true";
    const floorPlan=await prepare(sa,id,payment);
    await pay("first-payment",first);
    await assertState("Minimum",0n);
    await reject(floorPlan,"floor-rejection",1212);
    const changed=await owner("lower-minimum",policy,"update_params",[a,xdr.ScVal.scvU32(id),params(second)]);
    record("lowered",{hash:changed.hash});
    await pay("second-payment",second);
    // Advance a small part of the existing interest buffer so only pause prevents repayment.
    const interest=50000n;
    await fund(dustHelper,usdc,interest,"prefund-interest");
    await assertState("Ready",interest);
    const pausedPlan=await prepare(sa,id,interest);
    const pause=await owner("pause",policy,"set_paused",[a,xdr.ScVal.scvBool(true)]);
    record("paused",{hash:pause.hash});
    await assertState("Paused",interest);
    await reject(pausedPlan,"pause-rejection",1002);
  } finally {
    process.env.KEEPER_EXECUTE="false";
    const cleanup=await cleanupSmartAccount({server,cfg,sponsor,dustHelper,saId:sa,passkey,submitFor});
    save("closed",cleanup);
  }
}
run().catch(fail).finally(()=>{process.env.KEEPER_EXECUTE="false";console.log("KEEPER_EXECUTE=false")});
