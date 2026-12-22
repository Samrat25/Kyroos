import { assertTestnetOnly, loadMergedEnv } from "./_testnet-safety.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} = require("@stellar/stellar-sdk");

// Bound the Testnet release to 25 XLM per operation (10 operations).
const MAX_TESTNET_FEE = 250_000_000n;
const NETWORKS_PATH = resolve(ROOT, "packages/math-vectors/networks.json");
const WASM_DIR = resolve(ROOT, "target/wasm32v1-none/release");

const recordPath = resolve(ROOT, "tmp/market-release.json");
const record = { wasm: {}, transactions: {}, addresses: {} };
const recordStep = () => writeFileSync(recordPath, JSON.stringify(record,null,2)+"\n");
const slots = {
  RedStoneSep40Adapter:71, DualOracleGuard:72, SwapAdapter:73, KyroosPolicy:74, KyroosProtector:75,
};

async function sendTx(server, kp, op, timeoutSecs = 45) {
  const acc = await server.getAccount(kp.publicKey());
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(timeoutSecs)
    .build();

  const prepared = await server.prepareTransaction(built);
  if (BigInt(prepared.fee) > MAX_TESTNET_FEE) throw new Error("Unusually high upload or deployment fee");
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction ERROR (${sent.hash}): ${JSON.stringify(sent.errorResult)}`);
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const res = await server.getTransaction(sent.hash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sent.hash, res };
    }
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction FAILED (${sent.hash}): ${JSON.stringify(res.resultXdr)}`);
    }
  }
  throw new Error(`Transaction timed out (${sent.hash})`);
}

async function uploadWasm(server, kp, fileName) {
  const wasm = readFileSync(resolve(WASM_DIR, fileName));
  const wasmHash = createHash("sha256").update(wasm).digest();
  console.log(`[upload] ${fileName} (${wasm.length} B, sha256=${wasmHash.toString("hex").slice(0, 12)}...)`);
  const { hash, res } = await sendTx(server, kp, Operation.uploadContractWasm({ wasm }));
  if (!Buffer.from(scValToNative(res.returnValue)).equals(wasmHash)) throw new Error("Unexpected Wasm receipt");
  record.wasm[fileName] = wasmHash.toString("hex");
  record.transactions[fileName] = hash;
  recordStep();
  console.log(`  -> uploaded tx: ${hash}`);
  return wasmHash;
}

async function deployContract(server, kp, label, wasmHash, constructorArgs = []) {
  if (!slots[label]) throw new Error("Unknown release contract");
  const salt = Buffer.alloc(32,slots[label]);
  console.log(`[deploy] Creating ${label}...`);
  const op = Operation.createCustomContract({
    address: new Address(kp.publicKey()),
    wasmHash,
    salt,
    constructorArgs,
  });
  const { hash, res } = await sendTx(server, kp, op);
  const contractId = scValToNative(res.returnValue);
  console.log(`  -> ${label} deployed: ${contractId} (tx=${hash})`);
  record.transactions[label] = hash;
  record.addresses[label] = contractId;
  recordStep();
  return { contractId, txHash: hash };
}

function sortedScvMap(entries) {
  const sorted = [...entries].sort((a, b) => Buffer.compare(a.key.toXDR(), b.key.toXDR()));
  return xdr.ScVal.scvMap(sorted.map((e) => new xdr.ScMapEntry({ key: e.key, val: e.val })));
}

function sep40OtherAsset(symbol) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);
}

function sep40StellarAsset(addr) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(addr).toScVal()]);
}

async function simRead(server, contractId, method, ...args) {
  const tx = new TransactionBuilder(
    await server.getAccount("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF").catch(() => ({
      accountId: () => "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      sequenceNumber: () => "0",
      incrementSequenceNumber: () => {},
    })),
    { fee: BASE_FEE, networkPassphrase: Networks.TESTNET },
  )
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`${method} sim failed: ${sim.error ?? "unknown"}`);
  }
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

async function main() {
  const networks = JSON.parse(readFileSync(NETWORKS_PATH, "utf8"));
  const t = networks.testnet;
  const {tokens} = t;
  const env = loadMergedEnv(ROOT);
  assertTestnetOnly({networkPassphrase:t.networkPassphrase, rpcUrl:t.sorobanRpc,env});
  if (t.sorobanRpc !== "https://soroban-testnet.stellar.org" || env.KEEPER_EXECUTE !== "false")
    throw new Error("Expected pinned Testnet and disabled keeper");
  const deployer = Keypair.fromSecret(env.DEPLOYER_SECRET);
  if (deployer.publicKey() !== t.kyroos.keeperPublicKey) throw new Error("Release publisher mismatch");
  const server = new rpc.Server(t.sorobanRpc);
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error("Wrong network");
  const allowedMethods = {
    redstone_sep40_adapter:"assets base decimals lastprice price prices resolution",
    dual_oracle_guard:"get_aliases get_config validate_price",
    swap_adapter:"get_config swap_exact_in",
    kyroos_policy:"abort_execution begin_execution commit_execution enforce execute_adapter execute_pool get_canonical_params get_policy_state install is_adapter_allowed is_pool_allowed is_rule_bound propose_adapter propose_pool set_execution_oracle_bounds set_paused uninstall update_params",
    kyroos_protector:"activate_policy get_oracle_guard get_protector_rule protect",
  };
  let affordable = true;
  await server.getAccount(deployer.publicKey());
  for (const file of ["redstone_sep40_adapter","dual_oracle_guard","swap_adapter","kyroos_policy","kyroos_protector"]) {
    const wasm = readFileSync(resolve(WASM_DIR,file + ".wasm"));
    const exports = WebAssembly.Module.exports(new WebAssembly.Module(wasm));
    const allowed = new Set(["memory","_","__constructor",...allowedMethods[file].split(" ")]);
    if (exports.length !== allowed.size || exports.some(x => !allowed.has(x.name))) throw new Error("Unexpected Wasm interface");
    const tx = new TransactionBuilder(await server.getAccount(deployer.publicKey()),
      {fee:"10000",networkPassphrase:Networks.TESTNET}).addOperation(Operation.uploadContractWasm({wasm})).setTimeout(45).build();
    const quote = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(quote) || quote.restorePreamble) throw new Error("Upload preflight unavailable");
    console.log("Unsigned fee",file,quote.latestLedger,quote.minResourceFee,"stroops");
    if (BigInt(quote.minResourceFee)+10000n>MAX_TESTNET_FEE) affordable=false;
    console.log(file, createHash("sha256").update(wasm).digest("hex"));
  }
  console.log("All upload quotes within 25 XLM per operation:", affordable);
  if (!process.argv.includes("--publish-testnet")) return;
  if (!affordable) throw new Error("Upload cost outside Testnet release budget");

  mkdirSync(resolve(ROOT,"tmp"),{recursive:true});
  // 1. RedStoneSep40Adapter
  const rsWasmHash = await uploadWasm(server, deployer, "redstone_sep40_adapter.wasm");
  const rsFeeds = sortedScvMap([
    { key: new Address(tokens.xlmSac).toScVal(), val: xdr.ScVal.scvString("XLM") },
    { key: new Address(tokens.blendUsdc).toScVal(), val: xdr.ScVal.scvString("USDC") },
  ]);
  const rsDeploy = await deployContract(server, deployer, "RedStoneSep40Adapter", rsWasmHash, [
    new Address(t.oracles.redstoneMultiFeedAdapter).toScVal(),
    xdr.ScVal.scvU32(8),
    rsFeeds,
  ]);

  // 2. DualOracleGuard
  const guardWasmHash = await uploadWasm(server, deployer, "dual_oracle_guard.wasm");
  const aliases = sortedScvMap([
    { key: new Address(tokens.xlmSac).toScVal(), val: sep40OtherAsset("XLM") },
    { key: new Address(tokens.blendUsdc).toScVal(), val: sep40OtherAsset("USDC") },
  ]);
  const guardDeploy = await deployContract(server, deployer, "DualOracleGuard", guardWasmHash, [
    new Address(t.oracles.reflectorExternalCexDex).toScVal(),
    new Address(rsDeploy.contractId).toScVal(),
    xdr.ScVal.scvU64(xdr.Uint64.fromString("21600")),
    nativeToScVal(300n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
    aliases,
  ]);

  // 3. SwapAdapter (SwapBackend::SoroswapRouterDirect = 0u32)
  const swapWasmHash = await uploadWasm(server, deployer, "swap_adapter.wasm");
  const swapDeploy = await deployContract(server, deployer, "SwapAdapter", swapWasmHash, [
    xdr.ScVal.scvU32(0),
    new Address(t.soroswap.router).toScVal(),
    new Address(guardDeploy.contractId).toScVal(),
    nativeToScVal(500n, { type: "i128" }),
  ]);

  // 4. KyroosPolicy
  const policyWasmHash = await uploadWasm(server, deployer, "kyroos_policy.wasm");
  const policyDeploy = await deployContract(server, deployer, "KyroosPolicy", policyWasmHash, [
    new Address(guardDeploy.contractId).toScVal(),
    new Address(deployer.publicKey()).toScVal(),
    xdr.ScVal.scvVec([new Address(t.blendV2.pool).toScVal()]),
    xdr.ScVal.scvVec([new Address(swapDeploy.contractId).toScVal()]),
  ]);

  // 5. KyroosProtector
  const protectorWasmHash = await uploadWasm(server, deployer, "kyroos_protector.wasm");
  const protectorDeploy = await deployContract(server, deployer, "KyroosProtector", protectorWasmHash, [
    new Address(policyDeploy.contractId).toScVal(),
    new Address(guardDeploy.contractId).toScVal(),
  ]);

  const wired = await simRead(server,protectorDeploy.contractId,"get_oracle_guard");
  const sources = await simRead(server,guardDeploy.contractId,"get_config");
  if (wired!==guardDeploy.contractId || sources.reflector!==t.oracles.reflectorExternalCexDex ||
    sources.secondary!==rsDeploy.contractId || sources.min_ticks!==6)
    throw new Error("Unexpected release topology");

  const keys = ["redstoneSep40Adapter","dualOracleGuard","swapAdapter","kyroosPolicy","kyroosProtector"];
  const deployed = [rsDeploy,guardDeploy,swapDeploy,policyDeploy,protectorDeploy];
  for (const [index,key] of keys.entries()) {
    t.kyroos[key] = deployed[index].contractId;
    t.kyroos.txHashes[key] = deployed[index].txHash;
    const upload = Object.keys(record.wasm)[index];
    t.kyroos.txHashes[key+"Upload"] = record.transactions[upload];
  }
  t.kyroos.deployedAt = new Date().toISOString();
  writeFileSync(NETWORKS_PATH,JSON.stringify(networks,null,2)+"\n");
  writeFileSync(resolve(ROOT,"docs/market-release.json"),JSON.stringify(record,null,2)+"\n");
  console.log("Checked market deployment and updated Testnet registry");
}

main().catch(e => {
  const reason = String(e.message).split("\n")[0];
  console.error("Release halted",reason.replace(/S[A-Z2-7]{55}/g,"[redacted]").slice(0,180));
  process.exitCode=1;
});
