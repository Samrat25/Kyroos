// Dedicated, isolated Testnet evidence account. No fund, loan, keeper or oracle operations.
import {appendFileSync,existsSync,readFileSync} from "node:fs";
import {createPrivateKey,createPublicKey,generateKeyPairSync,randomBytes} from "node:crypto";
import {sdk,cfg,env,network,latestLedger,server,check,addr,liveHash,policy,protector,read,send,root,save,fail} from "./d2-common.mjs";
import {makeVirtualWebAuthnPasskey,callWithVirtualPasskey} from "./verify-real-pool-stage1.mjs";
import {buildWebAuthnKeyData,encodeSignerExternal,encodeKyroosAccountParams,readRuleStatus} from "../packages/sdk/dist/index.js";
const {Keypair,Address,TransactionBuilder,Networks,Operation,xdr,hash}=sdk;
const mode=process.argv[2];
const sponsor=Keypair.fromSecret(env.TEST_USER_SECRET);
const release=JSON.parse(readFileSync(root+"/release.json"));
const owner=()=>{
  if(!env.D3_OWNER_PKCS8 && !env.D3_OWNER_CREDENTIAL && mode==="--create"){
    check(!existsSync(root+"/d3-account.json") && !existsSync("tmp/d2-d3-account.pending"),"already created");
    const {privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
    env.D3_OWNER_PKCS8=privateKey.export({type:"pkcs8",format:"der"}).toString("base64");
    env.D3_OWNER_CREDENTIAL=randomBytes(32).toString("base64");
    appendFileSync(".env","\nD3_OWNER_PKCS8="+env.D3_OWNER_PKCS8+"\nD3_OWNER_CREDENTIAL="+env.D3_OWNER_CREDENTIAL+"\n");
  }
  const privateKey=createPrivateKey({key:Buffer.from(env.D3_OWNER_PKCS8,"base64"),format:"der",type:"pkcs8"});
  return makeVirtualWebAuthnPasskey({privateKey,publicKey:createPublicKey(privateKey),rawCredId:Buffer.from(env.D3_OWNER_CREDENTIAL,"base64")});
};
const bounded=(tx,k,label)=>{
  check(BigInt(tx.fee)<=50000000n && k.publicKey()===sponsor.publicKey(),"sponsor or fee limit");
  return send(tx,k,label);
};
async function run(){
  check(["--create","--sign-export","--status"].includes(mode),"explicit mode required");
  await network();
  check(await liveHash(protector)===release.wasm.kyroos_protector && await liveHash(policy)===release.wasm.kyroos_policy &&
    await read(protector,"get_oracle_guard")===cfg.kyroos.dualOracleGuard,"D2 pair");
  check(await read(cfg.tokens.xlmSac,"balance",addr(sponsor.publicKey()))>BigInt(env.MIN_ACCOUNT_XLM_FLOOR||500)*10000000n+100000000n,"fee floor");
  const passkey=owner();
  if(mode==="--create"){
    const signer=encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier,buildWebAuthnKeyData(passkey.pubKey65,passkey.credentialId));
    const op=Operation.createCustomContract({address:new Address(sponsor.publicKey()),
      wasmHash:Buffer.from(cfg.ozSmartAccountV080.wasmHash,"hex"),salt:hash(Buffer.from(passkey.rawCredId)),
      constructorArgs:[xdr.ScVal.scvVec([signer]),xdr.ScVal.scvMap([])]});
    const tx=new TransactionBuilder(await server.getAccount(sponsor.publicKey()),{fee:"40000",networkPassphrase:Networks.TESTNET})
      .addOperation(op).setTimeout(60).build();
    const result=await bounded(await server.prepareTransaction(tx),sponsor,"d3-account");
    const account=result.returnValue;
    check(typeof account==="string" && await liveHash(account)===cfg.ozSmartAccountV080.wasmHash,"account verification");
    save("d3-identity",{account,hash:result.hash,ledger:result.ledger});
    console.log(account);return;
  }
  const {account,hash:id}=JSON.parse(readFileSync(root+"/d3-identity.json"));
  const created=await server.getTransaction(id);
  check(created.status==="SUCCESS" && sdk.scValToNative(created.returnValue)===account &&
    await liveHash(account)===cfg.ozSmartAccountV080.wasmHash,"account mismatch");
  const a=addr(account);
  const params=encodeKyroosAccountParams({protector,blendPool:cfg.blendV2.pool,swapAdapter:cfg.kyroos.swapAdapter,
    collateralAsset:cfg.tokens.xlmSac,debtAsset:cfg.tokens.blendUsdc,triggerHf7:11500000n,targetHf7:13000000n,
    maxCostBps:200n,maxRepayPerAction:100000000n,dailyCap:200000000n,cooldownLedgers:12,minUsdcBalance:50000000n,reserveOnly:true});
  if(mode==="--sign-export"){
    const intent=JSON.parse(readFileSync("tmp/d3-owner-review.json"));
    check(intent.account===account && intent.protector===protector && intent.method==="activate_policy" &&
      intent.network===Networks.TESTNET && intent.params===params.toXDR("base64"),"reviewed rule mismatch");
    check(await read(protector,"get_protector_rule",a)==null && await read(cfg.tokens.xlmSac,"balance",a)===0n &&
      await read(cfg.tokens.blendUsdc,"balance",a)===0n,"expected isolated empty account");
    await callWithVirtualPasskey(server,sponsor,cfg,account,passkey,protector,"activate_policy",[a,params],
      (tx,k)=>bounded(tx,k,"d3-sign-rule"));
  }
  const ruleId=await read(protector,"get_protector_rule",a);
  check(Number.isInteger(ruleId),"rule missing");
  const state=await read(policy,"get_policy_state",a,xdr.ScVal.scvU32(ruleId));
  check(state.params.min_usdc_balance===50000000n && state.params.reserve_only===true,"signed rule mismatch");
  const result=await readRuleStatus(account);
  const ledger=await latestLedger();
  check(result.spendable7===0n && ledger.sequence>0,"unexpected reserve");
  save("d3-status",{account,ruleId,policy,protector,state,result,ledger:ledger.sequence,observed:new Date(Number(ledger.closeTime)*1000).toISOString()});
  console.log("rule_status",result);
}
run().catch(fail);
