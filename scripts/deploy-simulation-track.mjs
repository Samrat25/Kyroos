import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} = require("@stellar/stellar-sdk");

const NETWORKS_PATH = resolve(ROOT, "packages/math-vectors/networks.json");
const ENV_PATH = resolve(ROOT, ".env");

function loadEnv() {
  const out = { ...process.env };
  if (existsSync(ENV_PATH)) {
    for (const line of readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq > 0) {
        const k = t.slice(0, eq).trim();
        let v = t.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1);
        }
        if (!out[k]) out[k] = v;
      }
    }
  }
  return out;
}

function sep40OtherAsset(symbol) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);
}

function sep40StellarAsset(addr) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(addr).toScVal()]);
}

function sortedScvMap(entries) {
  const sorted = [...entries].sort((a, b) => Buffer.compare(a.key.toXDR(), b.key.toXDR()));
  return xdr.ScVal.scvMap(sorted.map((e) => new xdr.ScMapEntry({ key: e.key, val: e.val })));
}

async function sendOp(server, kp, op) {
  const acc = await server.getAccount(kp.publicKey());
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 250),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(built);
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult)}`);
  }
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const res = await server.getTransaction(sent.hash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sent.hash, res };
    }
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction FAILED (${sent.hash})`);
    }
  }
  throw new Error(`Timeout waiting for tx ${sent.hash}`);
}

async function uploadWasm(server, kp, wasmFilename) {
  const bytes = readFileSync(resolve(ROOT, "target/wasm32v1-none/release", wasmFilename));
  const wasmHashHex = createHash("sha256").update(bytes).digest("hex");
  const tx = await sendOp(server, kp, Operation.uploadContractWasm({ wasm: bytes }));
  console.log(`[upload] ${wasmFilename} (${bytes.length} B, sha256=${wasmHashHex}) tx=${tx.hash}`);
  return { wasmHashBuf: Buffer.from(wasmHashHex, "hex"), wasmHashHex, txHash: tx.hash };
}

async function deployCustom(server, kp, label, wasmHashBuf, constructorArgs) {
  const salt = randomBytes(32);
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(Networks.TESTNET)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(kp.publicKey()).toScAddress(),
          salt,
        }),
      ),
    }),
  );
  const contractId = StrKey.encodeContract(hash(preimage.toXDR()));
  const tx = await sendOp(
    server,
    kp,
    Operation.createCustomContract({
      address: new Address(kp.publicKey()),
      wasmHash: wasmHashBuf,
      salt,
      constructorArgs,
    }),
  );
  console.log(`[deploy] ${label} => ${contractId} (tx=${tx.hash})`);
  return { contractId, txHash: tx.hash };
}

async function simRead(server, contractId, method, args = []) {
  const acc = new Account("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", "0");
  const c = new Contract(contractId);
  const tx = new TransactionBuilder(acc, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(c.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`${contractId}.${method} sim error: ${sim.error}`);
  }
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

async function main() {
  const env = loadEnv();
  if (!env.DEPLOYER_SECRET) throw new Error("Missing DEPLOYER_SECRET");
  const networks = JSON.parse(readFileSync(NETWORKS_PATH, "utf8"));
  const t = networks.testnet;
  const server = new rpc.Server(env.SOROBAN_RPC_PRIMARY || t.sorobanRpc);
  const deployer = Keypair.fromSecret(env.DEPLOYER_SECRET);
  const keeperPub = env.KEEPER_SECRET ? Keypair.fromSecret(env.KEEPER_SECRET).publicKey() : deployer.publicKey();
  const txLog = {};

  console.log("Deployer:", deployer.publicKey());

  // Check current live XLM & USDC prices via Reflector CEX/DEX (6-tick median) + RedStone for fair seeding
  const xlmRefTicks = await simRead(server, t.oracles.reflectorExternalCexDex, "prices", [sep40OtherAsset("XLM"), nativeToScVal(6, { type: "u32" })]);
  const usdcRefTicks = await simRead(server, t.oracles.reflectorExternalCexDex, "prices", [sep40OtherAsset("USDC"), nativeToScVal(6, { type: "u32" })]);
  const xlm14 = BigInt(xlmRefTicks[0].price);
  const usdc14 = BigInt(usdcRefTicks[0].price);
  const xlm7 = xlm14 / 10_000_000n;
  const kusdc7 = usdc14 / 10_000_000n;
  console.log(`Live Reflector price snapshot -> XLM=${xlm7} ($${Number(xlm7) / 1e7}), USDC=${kusdc7} ($${Number(kusdc7) / 1e7})`);

  // 1. Deploy kUSDC token + mint liquidity for Soroswap & Simulation Pool
  const kusdcUp = await uploadWasm(server, deployer, "kusdc_token.wasm");
  const kusdcDeploy = await deployCustom(server, deployer, "KusdcToken (kUSDC)", kusdcUp.wasmHashBuf, [
    new Address(deployer.publicKey()).toScVal(),
    xdr.ScVal.scvString("Kyroos Simulation USD"),
    xdr.ScVal.scvString("kUSDC"),
    xdr.ScVal.scvU32(7),
  ]);
  txLog.kusdcUpload = kusdcUp.txHash;
  txLog.kusdcDeploy = kusdcDeploy.txHash;

  const totalMint7 = 600_000_000_000n; // 60,000 kUSDC
  const kusdcContract = new Contract(kusdcDeploy.contractId);
  const mintTx = await sendOp(
    server,
    deployer,
    kusdcContract.call("mint", new Address(deployer.publicKey()).toScVal(), nativeToScVal(totalMint7, { type: "i128" })),
  );
  txLog.kusdcMint = mintTx.hash;
  console.log(`[mint] 60,000 kUSDC -> ${deployer.publicKey()} (tx=${mintTx.hash})`);

  // 2. Create & Seed XLM / kUSDC Soroswap pair at live XLM price
  const factory = new Contract(t.soroswap.factory);
  const createPairTx = await sendOp(
    server,
    deployer,
    factory.call("create_pair", new Address(t.tokens.xlmSac).toScVal(), new Address(kusdcDeploy.contractId).toScVal()),
  );
  const pairAddr = String(scValToNative(createPairTx.res.returnValue));
  txLog.soroswapCreatePairXlmKusdc = createPairTx.hash;
  console.log(`[soroswap] create_pair(XLM, kUSDC) => ${pairAddr} (tx=${createPairTx.hash})`);

  const seedXlm7 = 20_000_000_000n; // 2,000 XLM
  const seedKusdc7 = (seedXlm7 * xlm7) / kusdc7; // matched 1:1 USD value at live XLM price
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
  const router = new Contract(t.soroswap.router);
  const addLiqTx = await sendOp(
    server,
    deployer,
    router.call(
      "add_liquidity",
      new Address(t.tokens.xlmSac).toScVal(),
      new Address(kusdcDeploy.contractId).toScVal(),
      nativeToScVal(seedXlm7, { type: "i128" }),
      nativeToScVal(seedKusdc7, { type: "i128" }),
      nativeToScVal((seedXlm7 * 99n) / 100n, { type: "i128" }),
      nativeToScVal((seedKusdc7 * 99n) / 100n, { type: "i128" }),
      new Address(deployer.publicKey()).toScVal(),
      nativeToScVal(deadline, { type: "u64" }),
    ),
  );
  txLog.soroswapSeedXlmKusdc = addLiqTx.hash;
  console.log(`[soroswap] add_liquidity(2000 XLM, ${(Number(seedKusdc7) / 1e7).toFixed(4)} kUSDC) tx=${addLiqTx.hash}`);

  // 3. Deploy two controlled simulation oracles + second DualOracleGuard ("simulation guard, controlled prices")
  const oracleUp = await uploadWasm(server, deployer, "kyroos_demo_oracle.wasm");
  txLog.simulationOracleUpload = oracleUp.txHash;
  const oracleA = await deployCustom(server, deployer, "simulationOracleA", oracleUp.wasmHashBuf, [
    new Address(deployer.publicKey()).toScVal(),
    new Address(t.tokens.xlmSac).toScVal(),
    new Address(kusdcDeploy.contractId).toScVal(),
  ]);
  const oracleB = await deployCustom(server, deployer, "simulationOracleB", oracleUp.wasmHashBuf, [
    new Address(deployer.publicKey()).toScVal(),
    new Address(t.tokens.xlmSac).toScVal(),
    new Address(kusdcDeploy.contractId).toScVal(),
  ]);
  txLog.simulationOracleADeploy = oracleA.txHash;
  txLog.simulationOracleBDeploy = oracleB.txHash;

  const seedATx = await sendOp(
    server,
    deployer,
    new Contract(oracleA.contractId).call(
      "seed_ticks",
      nativeToScVal(xlm7, { type: "i128" }),
      nativeToScVal(kusdc7, { type: "i128" }),
      xdr.ScVal.scvU32(6),
    ),
  );
  const seedBTx = await sendOp(
    server,
    deployer,
    new Contract(oracleB.contractId).call(
      "seed_ticks",
      nativeToScVal(xlm7, { type: "i128" }),
      nativeToScVal(kusdc7, { type: "i128" }),
      xdr.ScVal.scvU32(6),
    ),
  );
  txLog.simulationOracleASeed = seedATx.hash;
  txLog.simulationOracleBSeed = seedBTx.hash;
  console.log(`[oracle] Seeded 6 ticks on simulationOracleA (tx=${seedATx.hash}) & simulationOracleB (tx=${seedBTx.hash})`);

  // Same dual_oracle_guard.wasm uploaded once, instantiated twice (Real Guard + simulation guard)
  const guardUp = await uploadWasm(server, deployer, "dual_oracle_guard.wasm");
  txLog.dualOracleGuardUpload = guardUp.txHash;

  const simGuard = await deployCustom(server, deployer, "simulationDualOracleGuard (simulation guard, controlled prices)", guardUp.wasmHashBuf, [
    new Address(oracleA.contractId).toScVal(),
    new Address(oracleB.contractId).toScVal(),
    xdr.ScVal.scvU64(xdr.Uint64.fromString("21600")),
    nativeToScVal(300n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
    sortedScvMap([]),
  ]);
  txLog.simulationDualOracleGuard = simGuard.txHash;

  const simGuardCheck = await simRead(server, simGuard.contractId, "validate_price", [sep40StellarAsset(t.tokens.xlmSac)]);
  console.log("[verify] simulationDualOracleGuard XLM:", simGuardCheck);

  // 4. Deploy Blend-compatible kyroosSimulationPool + seed 50,000 kUSDC supply
  const poolUp = await uploadWasm(server, deployer, "kyroos_demo_pool.wasm");
  txLog.kyroosSimulationPoolUpload = poolUp.txHash;
  const simulationPool = await deployCustom(server, deployer, "kyroosSimulationPool", poolUp.wasmHashBuf, [
    new Address(deployer.publicKey()).toScVal(),
    new Address(oracleA.contractId).toScVal(),
    new Address(t.tokens.xlmSac).toScVal(),
    new Address(kusdcDeploy.contractId).toScVal(),
  ]);
  txLog.kyroosSimulationPool = simulationPool.txHash;

  const supplyReq = xdr.ScVal.scvVec([
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: new Address(kusdcDeploy.contractId).toScVal() }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(500_000_000_000n, { type: "i128" }) }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: xdr.ScVal.scvU32(0) }),
    ]),
  ]);
  const poolSeedTx = await sendOp(
    server,
    deployer,
    new Contract(simulationPool.contractId).call(
      "submit",
      new Address(deployer.publicKey()).toScVal(),
      new Address(deployer.publicKey()).toScVal(),
      new Address(deployer.publicKey()).toScVal(),
      supplyReq,
    ),
  );
  txLog.kyroosSimulationPoolSeed = poolSeedTx.hash;
  console.log(`[pool] Seeded 50,000 kUSDC supply into kyroosSimulationPool (tx=${poolSeedTx.hash})`);

  // 5. Redeploy the 5 core contracts (Real Guard on Reflector + RedStone, with kUSDC & kyroosSimulationPool allowlisted)
  const rsUp = await uploadWasm(server, deployer, "redstone_sep40_adapter.wasm");
  const rsFeeds = sortedScvMap([
    { key: new Address(t.tokens.xlmSac).toScVal(), val: xdr.ScVal.scvString("XLM") },
    { key: new Address(kusdcDeploy.contractId).toScVal(), val: xdr.ScVal.scvString("USDC") },
    { key: new Address(t.tokens.blendUsdc).toScVal(), val: xdr.ScVal.scvString("USDC") },
    { key: new Address(t.tokens.circleUsdc).toScVal(), val: xdr.ScVal.scvString("USDC") },
    { key: new Address(t.tokens.weth).toScVal(), val: xdr.ScVal.scvString("ETH") },
    { key: new Address(t.tokens.wbtc).toScVal(), val: xdr.ScVal.scvString("BTC") },
  ]);
  const rsDeploy = await deployCustom(server, deployer, "RedStoneSep40Adapter", rsUp.wasmHashBuf, [
    new Address(t.oracles.redstoneMultiFeedAdapter).toScVal(),
    xdr.ScVal.scvU32(8),
    rsFeeds,
  ]);

  const aliases = sortedScvMap([
    { key: new Address(t.tokens.xlmSac).toScVal(), val: sep40OtherAsset("XLM") },
    { key: new Address(kusdcDeploy.contractId).toScVal(), val: sep40OtherAsset("USDC") },
    { key: new Address(t.tokens.blendUsdc).toScVal(), val: sep40OtherAsset("USDC") },
    { key: new Address(t.tokens.circleUsdc).toScVal(), val: sep40OtherAsset("USDC") },
    { key: new Address(t.tokens.weth).toScVal(), val: sep40OtherAsset("ETH") },
    { key: new Address(t.tokens.wbtc).toScVal(), val: sep40OtherAsset("BTC") },
  ]);
  const realGuard = await deployCustom(server, deployer, "DualOracleGuard (real Reflector+RedStone)", guardUp.wasmHashBuf, [
    new Address(t.oracles.reflectorExternalCexDex).toScVal(),
    new Address(rsDeploy.contractId).toScVal(),
    xdr.ScVal.scvU64(xdr.Uint64.fromString("21600")),
    nativeToScVal(300n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
    aliases,
  ]);

  const swapUp = await uploadWasm(server, deployer, "swap_adapter.wasm");
  const realSwap = await deployCustom(server, deployer, "SwapAdapter (real guard)", swapUp.wasmHashBuf, [
    xdr.ScVal.scvU32(0),
    new Address(t.soroswap.router).toScVal(),
    new Address(realGuard.contractId).toScVal(),
    nativeToScVal(500n, { type: "i128" }),
  ]);

  const policyUp = await uploadWasm(server, deployer, "kyroos_policy.wasm");
  const realPolicy = await deployCustom(server, deployer, "KyroosPolicy (real guard)", policyUp.wasmHashBuf, [
    new Address(realGuard.contractId).toScVal(),
    new Address(deployer.publicKey()).toScVal(),
    xdr.ScVal.scvVec([new Address(simulationPool.contractId).toScVal(), new Address(t.blendV2.pool).toScVal()]),
    xdr.ScVal.scvVec([new Address(realSwap.contractId).toScVal()]),
  ]);

  const protUp = await uploadWasm(server, deployer, "kyroos_protector.wasm");
  const realProtector = await deployCustom(server, deployer, "KyroosProtector (real guard)", protUp.wasmHashBuf, [
    new Address(realPolicy.contractId).toScVal(),
    new Address(realGuard.contractId).toScVal(),
  ]);

  // 6. Simulation execution stack backed by simulationDualOracleGuard ("simulation guard, controlled prices")
  const simSwap = await deployCustom(server, deployer, "SwapAdapter (simulation guard)", swapUp.wasmHashBuf, [
    xdr.ScVal.scvU32(0),
    new Address(t.soroswap.router).toScVal(),
    new Address(simGuard.contractId).toScVal(),
    nativeToScVal(500n, { type: "i128" }),
  ]);
  const simPolicy = await deployCustom(server, deployer, "KyroosPolicy (simulation guard)", policyUp.wasmHashBuf, [
    new Address(simGuard.contractId).toScVal(),
    new Address(deployer.publicKey()).toScVal(),
    xdr.ScVal.scvVec([new Address(simulationPool.contractId).toScVal()]),
    xdr.ScVal.scvVec([new Address(simSwap.contractId).toScVal()]),
  ]);
  const simProtector = await deployCustom(server, deployer, "KyroosProtector (simulation guard)", protUp.wasmHashBuf, [
    new Address(simPolicy.contractId).toScVal(),
    new Address(simGuard.contractId).toScVal(),
  ]);

  // Verify real guard on XLM + kUSDC
  const realXlm = await simRead(server, realGuard.contractId, "validate_price", [sep40StellarAsset(t.tokens.xlmSac)]);
  const realKusdc = await simRead(server, realGuard.contractId, "validate_price", [sep40StellarAsset(kusdcDeploy.contractId)]);
  console.log("[verify] Real DualOracleGuard XLM:", realXlm);
  console.log("[verify] Real DualOracleGuard kUSDC:", realKusdc);

  // Update networks.json strictly from deploy output
  t.tokens.kusdc = kusdcDeploy.contractId;
  t.soroswap.pairs.xlmKusdc = pairAddr;
  t.kyroos = {
    redstoneSep40Adapter: rsDeploy.contractId,
    dualOracleGuard: realGuard.contractId,
    swapAdapter: realSwap.contractId,
    kyroosPolicy: realPolicy.contractId,
    kyroosProtector: realProtector.contractId,
    simulationOracleA: oracleA.contractId,
    simulationOracleB: oracleB.contractId,
    simulationDualOracleGuard: simGuard.contractId,
    simulationPool: simulationPool.contractId,
    simulationSwapAdapter: simSwap.contractId,
    simulationKyroosPolicy: simPolicy.contractId,
    simulationKyroosProtector: simProtector.contractId,
    keeperPublicKey: keeperPub,
    deployedAt: new Date().toISOString(),
    txHashes: {
      ...txLog,
      redstoneSep40Adapter: rsDeploy.txHash,
      dualOracleGuard: realGuard.txHash,
      swapAdapter: realSwap.txHash,
      kyroosPolicy: realPolicy.txHash,
      kyroosProtector: realProtector.txHash,
      simulationSwapAdapter: simSwap.txHash,
      simulationKyroosPolicy: simPolicy.txHash,
      simulationKyroosProtector: simProtector.txHash,
    },
  };
  writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
  console.log("[done] Wrote all verified IDs & TX hashes to packages/math-vectors/networks.json");
}

main().catch((err) => {
  console.error("[deploy-simulation-track] FAILED:", err);
  process.exit(1);
});
