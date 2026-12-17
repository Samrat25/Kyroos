import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes } from "node:crypto";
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

const NETWORKS_PATH = resolve(ROOT, "packages/math-vectors/networks.json");
const ENV_PATH = resolve(ROOT, ".env");
const WASM_DIR = resolve(ROOT, "target/wasm32v1-none/release");

function loadEnv() {
  const out = {};
  if (!existsSync(ENV_PATH)) return out;
  for (const line of readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return out;
}

function saveEnv(vars) {
  const lines = [
    "# Auto-generated local Stellar Testnet keys (gitignored - NEVER commit)",
    `DEPLOYER_SECRET=${vars.DEPLOYER_SECRET}`,
    `KEEPER_SECRET=${vars.KEEPER_SECRET}`,
    `TEST_USER_SECRET=${vars.TEST_USER_SECRET}`,
    `STELLAR_NETWORK=testnet`,
    `SOROBAN_RPC_PRIMARY=${vars.SOROBAN_RPC_PRIMARY}`,
    `SOROBAN_RPC_SECONDARY=${vars.SOROBAN_RPC_SECONDARY}`,
    `PORT=8787`,
    `KEEPER_EXECUTE=${vars.KEEPER_EXECUTE || "false"}`,
    `KEEPER_INTERVAL_MS=5000`,
    "",
  ];
  writeFileSync(ENV_PATH, lines.join("\n"), "utf8");
}

async function ensureFunded(server, horizonUrl, publicKey, label) {
  try {
    await server.getAccount(publicKey);
    console.log(`[fund] ${label} (${publicKey}) already funded.`);
    return;
  } catch {
    console.log(`[fund] Funding ${label} (${publicKey}) via Friendbot...`);
  }
  const resp = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Friendbot failed for ${publicKey}: ${resp.status} ${body}`);
  }
  // Check Horizon balance
  const acctRes = await fetch(`${horizonUrl}/accounts/${publicKey}`);
  if (!acctRes.ok) {
    throw new Error(`Horizon verify failed for ${publicKey}`);
  }
  console.log(`[fund] ${label} funded cleanly via Friendbot.`);
}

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
  const { hash } = await sendTx(server, kp, Operation.uploadContractWasm({ wasm }));
  console.log(`  -> uploaded tx: ${hash}`);
  return wasmHash;
}

async function deployContract(server, kp, label, wasmHash, constructorArgs = []) {
  const salt = randomBytes(32);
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
  const env = loadEnv();

  const deployerSecret = env.DEPLOYER_SECRET || process.env.DEPLOYER_SECRET || Keypair.random().secret();
  const keeperSecret = env.KEEPER_SECRET || process.env.KEEPER_SECRET || deployerSecret;
  const testUserSecret = env.TEST_USER_SECRET || process.env.TEST_USER_SECRET || Keypair.random().secret();

  const deployer = Keypair.fromSecret(deployerSecret);
  const keeper = Keypair.fromSecret(keeperSecret);
  const testUser = Keypair.fromSecret(testUserSecret);

  saveEnv({
    DEPLOYER_SECRET: deployerSecret,
    KEEPER_SECRET: keeperSecret,
    TEST_USER_SECRET: testUserSecret,
    SOROBAN_RPC_PRIMARY: t.sorobanRpc,
    SOROBAN_RPC_SECONDARY: "https://rpc-testnet.nodeswithaccuracy.com",
    KEEPER_EXECUTE: env.KEEPER_EXECUTE || "false",
  });

  const server = new rpc.Server(t.sorobanRpc);
  await ensureFunded(server, t.horizon, deployer.publicKey(), "DEPLOYER");
  if (keeper.publicKey() !== deployer.publicKey()) {
    await ensureFunded(server, t.horizon, keeper.publicKey(), "KEEPER");
  }
  await ensureFunded(server, t.horizon, testUser.publicKey(), "TEST_USER");

  const tokens = t.tokens;
  const wethId = "CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE";
  const wbtcId = "CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI";
  const onlyProtector = process.argv.includes("--protector-only") && Boolean(t.kyroos?.kyroosPolicy && t.kyroos?.dualOracleGuard);
  const guardAndProtector = process.argv.includes("--guard-and-protector") && Boolean(t.kyroos?.kyroosPolicy && t.kyroos?.redstoneSep40Adapter);
  const policyAndProtector = process.argv.includes("--policy-and-protector") && Boolean(t.kyroos?.dualOracleGuard);

  if (policyAndProtector) {
    const swapWasmHash = await uploadWasm(server, deployer, "swap_adapter.wasm");
    const swapDeploy = await deployContract(server, deployer, "SwapAdapter", swapWasmHash, [
      xdr.ScVal.scvU32(0),
      new Address(t.soroswap.router).toScVal(),
      new Address(t.kyroos.dualOracleGuard).toScVal(),
      nativeToScVal(500n, { type: "i128" }),
    ]);
    const policyWasmHash = await uploadWasm(server, deployer, "kyroos_policy.wasm");
    const policyDeploy = await deployContract(server, deployer, "KyroosPolicy", policyWasmHash, [
      new Address(t.kyroos.dualOracleGuard).toScVal(),
      new Address(deployer.publicKey()).toScVal(),
      xdr.ScVal.scvVec([new Address(t.blendV2.pool).toScVal()]),
      xdr.ScVal.scvVec([new Address(swapDeploy.contractId).toScVal()]),
    ]);
    const protectorWasmHash = await uploadWasm(server, deployer, "kyroos_protector.wasm");
    const protectorDeploy = await deployContract(server, deployer, "KyroosProtector", protectorWasmHash, [
      new Address(policyDeploy.contractId).toScVal(),
      new Address(t.kyroos.dualOracleGuard).toScVal(),
    ]);
    t.kyroos.swapAdapter = swapDeploy.contractId;
    t.kyroos.txHashes.swapAdapter = swapDeploy.txHash;
    t.kyroos.kyroosPolicy = policyDeploy.contractId;
    t.kyroos.txHashes.kyroosPolicy = policyDeploy.txHash;
    t.kyroos.kyroosProtector = protectorDeploy.contractId;
    t.kyroos.txHashes.kyroosProtector = protectorDeploy.txHash;
    t.kyroos.deployedAt = new Date().toISOString();
    writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
    console.log("[done] Updated swapAdapter, kyroosPolicy & kyroosProtector in packages/math-vectors/networks.json");
    return;
  }

  if (guardAndProtector) {
    const guardWasmHash = await uploadWasm(server, deployer, "dual_oracle_guard.wasm");
    const aliases = sortedScvMap([
      { key: new Address(tokens.xlmSac).toScVal(), val: sep40OtherAsset("XLM") },
      { key: new Address(tokens.blendUsdc).toScVal(), val: sep40OtherAsset("USDC") },
      { key: new Address(tokens.circleUsdc).toScVal(), val: sep40OtherAsset("USDC") },
      { key: new Address(wethId).toScVal(), val: sep40OtherAsset("ETH") },
      { key: new Address(wbtcId).toScVal(), val: sep40OtherAsset("BTC") },
    ]);
    const guardDeploy = await deployContract(server, deployer, "DualOracleGuard", guardWasmHash, [
      new Address(t.oracles.reflectorExternalCexDex).toScVal(),
      new Address(t.kyroos.redstoneSep40Adapter).toScVal(),
      xdr.ScVal.scvU64(xdr.Uint64.fromString("21600")),
      nativeToScVal(300n, { type: "i128" }),
      xdr.ScVal.scvU32(6),
      aliases,
    ]);
    const protectorWasmHash = await uploadWasm(server, deployer, "kyroos_protector.wasm");
    const protectorDeploy = await deployContract(server, deployer, "KyroosProtector", protectorWasmHash, [
      new Address(t.kyroos.kyroosPolicy).toScVal(),
      new Address(guardDeploy.contractId).toScVal(),
    ]);
    t.kyroos.dualOracleGuard = guardDeploy.contractId;
    t.kyroos.txHashes.dualOracleGuard = guardDeploy.txHash;
    t.kyroos.kyroosProtector = protectorDeploy.contractId;
    t.kyroos.txHashes.kyroosProtector = protectorDeploy.txHash;
    t.kyroos.deployedAt = new Date().toISOString();
    writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
    console.log("[done] Updated dualOracleGuard & kyroosProtector in packages/math-vectors/networks.json");
    return;
  }

  if (onlyProtector) {
    const protectorWasmHash = await uploadWasm(server, deployer, "kyroos_protector.wasm");
    const protectorDeploy = await deployContract(server, deployer, "KyroosProtector", protectorWasmHash, [
      new Address(t.kyroos.kyroosPolicy).toScVal(),
      new Address(t.kyroos.dualOracleGuard).toScVal(),
    ]);
    t.kyroos.kyroosProtector = protectorDeploy.contractId;
    t.kyroos.txHashes.kyroosProtector = protectorDeploy.txHash;
    t.kyroos.deployedAt = new Date().toISOString();
    writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
    console.log("[done] Updated kyroosProtector in packages/math-vectors/networks.json");
    return;
  }

  // 1. RedStoneSep40Adapter
  const rsWasmHash = await uploadWasm(server, deployer, "redstone_sep40_adapter.wasm");
  const rsFeeds = sortedScvMap([
    { key: new Address(tokens.xlmSac).toScVal(), val: xdr.ScVal.scvString("XLM") },
    { key: new Address(tokens.blendUsdc).toScVal(), val: xdr.ScVal.scvString("USDC") },
    { key: new Address(tokens.circleUsdc).toScVal(), val: xdr.ScVal.scvString("USDC") },
    { key: new Address(wethId).toScVal(), val: xdr.ScVal.scvString("ETH") },
    { key: new Address(wbtcId).toScVal(), val: xdr.ScVal.scvString("BTC") },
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
    { key: new Address(tokens.circleUsdc).toScVal(), val: sep40OtherAsset("USDC") },
    { key: new Address(wethId).toScVal(), val: sep40OtherAsset("ETH") },
    { key: new Address(wbtcId).toScVal(), val: sep40OtherAsset("BTC") },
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

  // Verify live dual-oracle price validation on-chain!
  console.log("[verify] Validating live XLM & Blend USDC prices via DualOracleGuard...");
  const xlmPrice = await simRead(server, guardDeploy.contractId, "validate_price", sep40StellarAsset(tokens.xlmSac));
  const usdcPrice = await simRead(server, guardDeploy.contractId, "validate_price", sep40StellarAsset(tokens.blendUsdc));
  console.log("[verify] Live DualOracleGuard XLM:", xlmPrice);
  console.log("[verify] Live DualOracleGuard USDC:", usdcPrice);

  networks.testnet.tokens.weth = wethId;
  networks.testnet.tokens.wbtc = wbtcId;
  networks.testnet.kyroos = {
    redstoneSep40Adapter: rsDeploy.contractId,
    dualOracleGuard: guardDeploy.contractId,
    swapAdapter: swapDeploy.contractId,
    kyroosPolicy: policyDeploy.contractId,
    kyroosProtector: protectorDeploy.contractId,
    keeperPublicKey: keeper.publicKey(),
    deployedAt: new Date().toISOString(),
    txHashes: {
      redstoneSep40Adapter: rsDeploy.txHash,
      dualOracleGuard: guardDeploy.txHash,
      swapAdapter: swapDeploy.txHash,
      kyroosPolicy: policyDeploy.txHash,
      kyroosProtector: protectorDeploy.txHash,
    },
  };
  writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
  console.log("[done] Pinned deployed Testnet IDs into packages/math-vectors/networks.json");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
