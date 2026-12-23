// Isolated D2 release. No changes to the old pair or shared guard.
import { readFileSync, existsSync } from "node:fs";
import { sdk,cfg,env,check,network,liveHash,read,addr,server,send,save,root,policy,protector,fail } from "./d2-common.mjs";
const { TransactionBuilder, Keypair, Operation, Address, Networks, hash, xdr, rpc }=sdk;
const release=[
  ["kyroos_policy",76,policy,"608812314529ddecf1347b9605f87926d67ee3e297777cf95181bcbd94cc70c6"],
  ["kyroos_protector",77,protector,"6194d14cb4db8a8d7b5f9ff98d11e8e14b89a9ac14d4eaba59bd6e1db9a9270c"]
];
async function main(){
  check(["--check","--deploy"].includes(process.argv[2]),"explicit mode required");
  const apply=process.argv[2]==="--deploy";
  const deployer=Keypair.fromSecret(env.DEPLOYER_SECRET);
  const pub=deployer.publicKey();
  const admin=Keypair.fromSecret(env.D2_ADMIN_SECRET).publicKey();
  const keeper=Keypair.fromSecret(env.D2_KEEPER_SECRET).publicKey();
  check(pub===cfg.kyroos.keeperPublicKey && new Set([pub,admin,keeper,
    Keypair.fromSecret(env.TEST_USER_SECRET).publicKey(),Keypair.fromSecret(env.DEMO_USER_SECRET).publicKey()]).size===5,"role separation failed");
  await network();
  const minimum=BigInt(env.MIN_ACCOUNT_XLM_FLOOR||500)*10000000n;
  check(await read(cfg.tokens.xlmSac,"balance",addr(pub))>minimum+1100000000n,"deployer floor");
  const build=async op=>new TransactionBuilder(await server.getAccount(pub),{fee:"10000",networkPassphrase:Networks.TESTNET})
    .addOperation(op).setTimeout(90).build();
  const k=cfg.kyroos;
  const record={network:"Stellar Testnet",deployer:pub,admin,keeper,policy,protector,guard:k.dualOracleGuard,
    swapAdapter:k.swapAdapter,pool:cfg.blendV2.pool,wasm:{},transactions:{}};
  const submit=async(label,op,classic=false)=>{
    if(existsSync(root+"/"+label+".json")){
      const r=JSON.parse(readFileSync(root+"/"+label+".json"));
      check(r.status==="SUCCESS" && r.source===pub,"invalid prior receipt");
      const previous=TransactionBuilder.fromXDR(r.envelopeXdr,Networks.TESTNET);
      check(previous.hash().toString("hex")===r.hash && previous.toEnvelope().v1().tx().operations()[0].toXDR().equals(op.toXDR()),"existing operation differs");
      const prior=await server.getTransaction(r.hash);
      check(prior.status==="SUCCESS","prior transaction unavailable");
      record.transactions[label]=r.hash;
      return prior.returnValue?sdk.scValToNative(prior.returnValue):null;
    }
    const raw=await build(op);
    const tx=classic?raw:await server.prepareTransaction(raw);
    const result=await send(tx,deployer,label);
    record.transactions[label]=result.hash;
    return result.returnValue;
  };
  for(const [file,,id,expected] of release){
    const wasm=readFileSync("target/wasm32v1-none/release/"+file+".wasm");
    check(hash(wasm).toString("hex")===expected,"build mismatch "+file);
    const existing=await liveHash(id);
    check(!existing || (existing===expected && existsSync(root+"/deploy-"+file+".json")),"occupied address");
    const sim=await server.simulateTransaction(await build(Operation.uploadContractWasm({wasm})));
    check(rpc.Api.isSimulationSuccess(sim) && !rpc.Api.isSimulationRestore(sim) && BigInt(sim.minResourceFee)<250000000n,"upload preflight "+file);
    console.log(file,"verified, upload quote in stroops",sim.minResourceFee);
    record.wasm[file]=expected;
  }
  if(!apply) return;
  for(const [file,slot,id,expected] of release){
    const wasm=readFileSync("target/wasm32v1-none/release/"+file+".wasm");
    const wasmHash=await submit("upload-"+file,Operation.uploadContractWasm({wasm}));
    check(Buffer.from(wasmHash).toString("hex")===expected,"incorrect upload");
    const constructorArgs=slot===76?[addr(k.dualOracleGuard),addr(admin),
      xdr.ScVal.scvVec([addr(cfg.blendV2.pool)]),xdr.ScVal.scvVec([addr(k.swapAdapter)])]:[addr(policy),addr(k.dualOracleGuard)];
    const address=await submit("deploy-"+file,Operation.createCustomContract({
      address:new Address(pub),wasmHash,salt:Buffer.alloc(32,slot),constructorArgs}));
    check(address===id && await liveHash(id)===expected,"deployment mismatch");
  }
  check(await read(protector,"get_oracle_guard")===k.dualOracleGuard &&
    await read(policy,"is_pool_allowed",addr(cfg.blendV2.pool)) &&
    await read(policy,"is_adapter_allowed",addr(k.swapAdapter)),"release wiring");
  await submit("fund-keeper",Operation.createAccount({destination:keeper,startingBalance:"10"}),true);
  check((await server.getAccount(keeper)).accountId()===keeper,"keeper account");
  save("release",record);
  console.log("New pair and separate Testnet keeper verified.");
}
main().catch(fail);
