// Public receipt verification, independent of local secrets or saved run state.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { assertTestnetOnly } from "./_testnet-safety.mjs";
import { getTestnetConfig, formatFixed7 } from "../packages/sdk/dist/index.js";

const { rpc, Address, TransactionBuilder, scValToNative } =
  createRequire(new URL("../packages/sdk/package.json",import.meta.url))("@stellar/stellar-sdk");
const cfg=getTestnetConfig();
const hashes=[
  "41a75ca8d817160b78ca7ebe4323bc1009392ab9aa777a0640454702f8c55728",
  "bfcb0a81a2cbf146f68e2cc540530f4173832c459686cd4b33cb2a8d08b0cf25",
  "9ef6acfeb6366c5a24e212e21aa7fb7dd633712caffcdebf50aa03c710bc5e06",
  "a4bcee73ce4bf25674a8134fd3f96acdc38b44ffffef98deac9f15a29b235a48",
  "6a0b8f6eaa4de039c04ead901f780d671324be9b2aa4555294caae62f19ce855",
  "0e851990572bec1293d0139f4fd8c5b0badb06ca3a229b39a8c93094c9049844",
  "f90b2e331926a2140c805d347dcf4f711ea704eb16bbfca18782eda8b3278df4"
];
const unit=100000n;

async function verify(){
  assertTestnetOnly({networkPassphrase:cfg.networkPassphrase,rpcUrl:cfg.sorobanRpc});
  const rpcServer=new rpc.Server(cfg.sorobanRpc);
  assert.equal((await rpcServer.getNetwork()).passphrase,cfg.networkPassphrase);
  let owner,account,ledger=0,fee=0n;
  for(const [index,hash] of hashes.entries()){
    const receipt=await rpcServer.getTransaction(hash);
    assert.equal(receipt.status,"SUCCESS");
    const tx=TransactionBuilder.fromXDR(receipt.envelopeXdr.toXDR("base64"),cfg.networkPassphrase);
    assert.equal(tx.hash().toString("hex"),hash);
    assert.ok(receipt.ledger>ledger);
    ledger=receipt.ledger;
    fee+=BigInt(receipt.resultXdr.feeCharged().toString());
    owner??=tx.source;
    assert.equal(tx.source,owner);
    assert.equal(tx.operations.length,1);
    const op=tx.operations[0];
    assert.equal(op.source,undefined);
    if(index===0){
      assert.equal(op.type,"extendFootprintTtl");
      assert.equal(op.extendTo,518400);
      const footprint=receipt.envelopeXdr.v1().tx().ext().sorobanData().resources().footprint();
      assert.equal(footprint.readOnly().length,1);
      const entry=footprint.readOnly()[0].contractData();
      assert.equal(entry.key().switch().name,"scvLedgerKeyContractInstance");
      account=Address.fromScAddress(entry.contract()).toString();
    }else{
      const call=op.func.invokeContract();
      const target=Address.fromScAddress(call.contractAddress()).toString();
      const args=call.args().map(a=>scValToNative(a));
      if(index<=5){
        const inbound=index%2===1;
        assert.equal(target,index<=2?cfg.tokens.xlmSac:cfg.tokens.blendUsdc);
        assert.equal(call.functionName().toString(),"transfer");
        assert.deepEqual(args,inbound?[owner,account,unit]:[account,owner,unit]);
      }else{
        assert.equal(target,cfg.blendV2.pool);
        assert.equal(call.functionName().toString(),"submit");
        assert.deepEqual(args.slice(0,3),[account,account,account]);
        assert.equal(args[3].length,1);
        const request=args[3][0];
        assert.equal(request.address,cfg.tokens.blendUsdc);
        assert.equal(request.request_type,5);
        assert.equal(request.amount,unit);
      }
    }
    console.log("Verified",ledger,hash);
  }
  console.log("Network fees",formatFixed7(fee,7),"XLM");
}

verify().catch(e=>{
  console.error("Receipt check failed. Check Testnet history retention and transaction fields.",e.name,
    e.stack?.match(/verify-blend-transfers\.mjs:\d+/)?.[0]);
  process.exitCode=1;
});
