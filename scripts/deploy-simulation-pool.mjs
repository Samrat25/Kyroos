import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { syncTestnetSimulationOracle } from "../packages/sdk/dist/index.js";

/**
 * Kyroos Finance Ã¢â‚¬â€ Blend Testnet simulation pool Setup (SIMULATION ENVIRONMENT ONLY)
 *
 * Kyroos is a non-custodial protection layer, NOT a lender or liquidity provider.
 * This script deploys/maintains an isolated Blend V2 simulation pool on Stellar Testnet
 * via Blend's PoolFactory purely for live Testnet demonstrations:
 *   - Deploys a simulation pool via `networks.testnet.blendV2.factory` (XLM + USDC reserves)
 *   - Syncs `networks.testnet.blendV2.mockOracle` with live DualOracleGuard prices
 *   - Seeds simulation USDC liquidity from `.env` (`DEPLOYER_SECRET`, `SIMULATION_POOL_USDC_SEED`)
 *
 * Usage:
 *   node scripts/deploy-simulation-pool.mjs [--deploy | --sync-only]
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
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
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        const k = trimmed.slice(0, eq).trim();
        if (!out[k]) out[k] = trimmed.slice(eq + 1).trim();
      }
    }
  }
  return out;
}

async function sendTx(server, kp, op) {
  const acc = await server.getAccount(kp.publicKey());
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(45)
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
      throw new Error(`Transaction FAILED (${sent.hash})`);
    }
  }
  throw new Error(`Timeout waiting for tx ${sent.hash}`);
}

function buildReserveMetadata(index, cFactor7, lFactor7) {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("c_factor"), val: xdr.ScVal.scvU32(cFactor7) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("decimals"), val: xdr.ScVal.scvU32(7) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("enabled"), val: xdr.ScVal.scvBool(true) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("index"), val: xdr.ScVal.scvU32(index) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("l_factor"), val: xdr.ScVal.scvU32(lFactor7) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("max_util"), val: xdr.ScVal.scvU32(9_500_000) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("r_base"), val: xdr.ScVal.scvU32(100_000) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("r_one"), val: xdr.ScVal.scvU32(400_000) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("r_three"), val: xdr.ScVal.scvU32(1_500_000) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("r_two"), val: xdr.ScVal.scvU32(600_000) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("reactivity"), val: xdr.ScVal.scvU32(20) }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("supply_cap"),
      val: nativeToScVal(1_000_000_000_000_000n, { type: "i128" }),
    }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("util"), val: xdr.ScVal.scvU32(8_000_000) }),
  ]);
}

function encodeSupplyRequest(assetId, amount7) {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: Address.fromString(assetId).toScVal() }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("amount"),
        val: nativeToScVal(amount7, { type: "i128" }),
      }),
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: xdr.ScVal.scvU32(0) }),
    ]),
  ]);
}

async function main() {
  const env = loadEnv();
  const deployMode = process.argv.includes("--deploy");
  const syncOnly = process.argv.includes("--sync-only") || !deployMode;
  const oracleFlagIdx = process.argv.indexOf("--oracle");
  const oracleArg = oracleFlagIdx >= 0 ? process.argv[oracleFlagIdx + 1] : undefined;

  if (!env.DEPLOYER_SECRET) {
    throw new Error("Missing DEPLOYER_SECRET in .env / environment (Testnet simulation admin required)");
  }
  const networks = JSON.parse(readFileSync(NETWORKS_PATH, "utf8"));
  const t = networks.testnet;
  const rpcUrl = env.SOROBAN_RPC_PRIMARY || t.sorobanRpc;
  const server = new rpc.Server(rpcUrl);
  const adminKp = Keypair.fromSecret(env.DEPLOYER_SECRET);
  let targetPoolId = t.blendV2.pool;
  let simulationOracleId = oracleArg || env.SIMULATION_ORACLE_ID || t.kyroos.simulationOracleA;

  if (deployMode) {
    if (!simulationOracleId) {
      throw new Error("Provide --oracle <SIMULATION_ORACLE_ID> or set kyroos.simulationOracleA before --deploy (shared mockOracle is disallowed)");
    }
    if (simulationOracleId === t.blendV2.mockOracle) {
      throw new Error(`Refusing to bind shared Blend mockOracle (${t.blendV2.mockOracle}) to a new simulation pool`);
    }
    console.log(`[simulation-pool] Deploying isolated Testnet simulation pool via Blend PoolFactory using simulationOracle=${simulationOracleId}...`);
    const factory = new Contract(t.blendV2.factory);
    const salt = randomBytes(32);
    const deployTx = await sendTx(
      server,
      adminKp,
      factory.call(
        "deploy",
        new Address(adminKp.publicKey()).toScVal(),
        xdr.ScVal.scvString("Kyroos Testnet Simulation Pool"),
        xdr.ScVal.scvBytes(salt),
        new Address(simulationOracleId).toScVal(),
        xdr.ScVal.scvU32(2_000_000),
        xdr.ScVal.scvU32(4),
        nativeToScVal(50_000_000n, { type: "i128" }),
      ),
    );
    const poolAddrVal = deployTx.res.returnValue;
    targetPoolId = String(scValToNative(poolAddrVal));
    console.log(`[simulation-pool] Deployed Testnet simulation pool: ${targetPoolId} (tx=${deployTx.hash})`);

    const pool = new Contract(targetPoolId);
    console.log("[simulation-pool] Configuring XLM (c=0.75, l=0.85) + USDC (c=0.90, l=0.95) reserves...");
    const qXlm = await sendTx(
      server,
      adminKp,
      pool.call("queue_set_reserve", new Address(t.tokens.xlmSac).toScVal(), buildReserveMetadata(0, 7_500_000, 8_500_000)),
    );
    console.log(`[simulation-pool] queue_set_reserve(XLM) tx=${qXlm.hash}`);
    const sXlm = await sendTx(server, adminKp, pool.call("set_reserve", new Address(t.tokens.xlmSac).toScVal()));
    console.log(`[simulation-pool] set_reserve(XLM) tx=${sXlm.hash}`);

    const qUsdc = await sendTx(
      server,
      adminKp,
      pool.call("queue_set_reserve", new Address(t.tokens.blendUsdc).toScVal(), buildReserveMetadata(1, 9_000_000, 9_500_000)),
    );
    console.log(`[simulation-pool] queue_set_reserve(USDC) tx=${qUsdc.hash}`);
    const sUsdc = await sendTx(server, adminKp, pool.call("set_reserve", new Address(t.tokens.blendUsdc).toScVal()));
    console.log(`[simulation-pool] set_reserve(USDC) tx=${sUsdc.hash}`);
    const st = await sendTx(server, adminKp, pool.call("set_status", xdr.ScVal.scvU32(0)));
    console.log(`[simulation-pool] set_status(0) tx=${st.hash}`);

    t.kyroos.simulationOracleA = simulationOracleId;
    t.blendV2.pool = targetPoolId;
    writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
    console.log("[simulation-pool] Pool is ACTIVE; recorded simulationOracle + pool ID in packages/math-vectors/networks.json");
  }

  if (syncOnly || deployMode) {
    console.log("[simulation-pool] Syncing Testnet simulation oracle (Kyroos-controlled) to DualOracleGuard validate_price (p_min_14)...");
    const synced = await syncTestnetSimulationOracle({
      signerKeypair: adminKp,
      simulationOracleId,
      rpcUrlOverride: rpcUrl,
    });
    console.log("[simulation-pool] Simulation oracle sync result:", synced);
  }

  const usdcSeedRaw = env.SIMULATION_POOL_USDC_SEED ? BigInt(env.SIMULATION_POOL_USDC_SEED) : 0n;
  if (usdcSeedRaw > 0n) {
    const seedKp = env.TEST_USER_SECRET ? Keypair.fromSecret(env.TEST_USER_SECRET) : adminKp;
    const pool = new Contract(targetPoolId);
    const signerAddr = new Address(seedKp.publicKey()).toScVal();
    const res = await sendTx(
      server,
      seedKp,
      pool.call("submit", signerAddr, signerAddr, signerAddr, encodeSupplyRequest(t.tokens.blendUsdc, usdcSeedRaw)),
    );
    console.log(`[simulation-pool] Seeded ${usdcSeedRaw}stroops Blend USDC into Testnet simulation pool (tx=${res.hash})`);
  } else {
    console.log("[simulation-pool] SIMULATION_POOL_USDC_SEED not set/0; skipping USDC supply seed.");
  }
}

main().catch((err) => {
  console.error("[simulation-pool] failed:", err);
  process.exit(1);
});
