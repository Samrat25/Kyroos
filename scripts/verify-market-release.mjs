// Public Testnet RPC only. No transaction signing, submission or local signer.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { getTestnetConfig, fetchLiveTestnetSnapshot, fetchTokenBalances7 } from "../packages/sdk/dist/index.js";
import { assertTestnetOnly } from "./_testnet-safety.mjs";
const { Contract, rpc, scValToNative, xdr } = createRequire(new URL("../packages/sdk/package.json",import.meta.url))("@stellar/stellar-sdk");
const read = file => JSON.parse(readFileSync(new URL("../docs/"+file, import.meta.url)));
const cfg = getTestnetConfig();
assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: cfg.sorobanRpc });
const server = new rpc.Server(cfg.sorobanRpc);
assert.equal((await server.getNetwork()).passphrase,cfg.networkPassphrase);
const record = read("market-release.json");
const proof = read("market-stage1.json");
const release = [
  ["RedStoneSep40Adapter","redstone_sep40_adapter"],
  ["DualOracleGuard","dual_oracle_guard"],
  ["SwapAdapter","swap_adapter"],
  ["KyroosPolicy","kyroos_policy"],
  ["KyroosProtector","kyroos_protector"],
];
async function receipt(hash) {
  const tx = await server.getTransaction(hash);
  assert.equal(tx.status,"SUCCESS","Check Testnet retention or status for "+hash);
  return tx;
}
for (const [label, name] of release) {
  const id = record.addresses[label];
  const file = name+".wasm";
  assert.equal(id,cfg.kyroos[label==="RedStoneSep40Adapter" ? "redstoneSep40Adapter" : label[0].toLowerCase()+label.slice(1)]);
  assert.equal(id,proof.contracts[label]);
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract:new Contract(id).address().toScAddress(), key:xdr.ScVal.scvLedgerKeyContractInstance(),
    durability:xdr.ContractDataDurability.persistent(),
  }));
  const [upload,deploy,live] = await Promise.all([
    receipt(record.transactions[file]),receipt(record.transactions[label]),server.getLedgerEntries(key),
  ]);
  assert.equal(scValToNative(deploy.returnValue),id);
  assert.equal(Buffer.from(scValToNative(upload.returnValue)).toString("hex"),record.wasm[file]);
  assert.equal(live.entries[0].val.contractData().val().instance().executable().wasmHash().toString("hex"),record.wasm[file]);
  console.log(label,upload.ledger,deploy.ledger,"matches live Wasm");
}
assert.equal(proof.poolId,cfg.blendV2.pool);
let last=0;
for (const [name,item] of Object.entries({...proof.txs,...proof.cleanup.cleanupTxs})) {
  const tx = await receipt(item.hash);
  assert.ok(tx.ledger>=last);
  last=tx.ledger;
  if (name==="deploySmartAccount") assert.equal(scValToNative(tx.returnValue),proof.smartAccount);
  console.log(name,last,"SUCCESS");
}
const [position,balances]=await Promise.all([
  fetchLiveTestnetSnapshot(proof.smartAccount),fetchTokenBalances7(proof.smartAccount),
]);
assert.equal(position.debtUsdc7,0n);
assert.equal(position.collateralXlm7,0n);
assert.deepEqual(balances,{xlm7:0n,usdc7:0n});
console.log("Temporary account cleared at ledger",position.ledgerSequence);
