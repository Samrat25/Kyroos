import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertTestnetOnly, loadMergedEnv } from "./_testnet-safety.mjs";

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
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} = require("@stellar/stellar-sdk");

const NETWORKS_PATH = resolve(ROOT, "packages/math-vectors/networks.json");

function sep40StellarAsset(addr) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(addr).toScVal()]);
}

async function simRead(server, contractId, method, args = [], sourcePub) {
  let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const dummyAcc = new Account(sourcePub, "0");
      const tx = new TransactionBuilder(dummyAcc, {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(new Contract(contractId).call(method, ...args))
        .setTimeout(30)
        .build();
      const res = await server.simulateTransaction(tx);
      if (!rpc.Api.isSimulationSuccess(res)) {
        throw new Error(`${method} sim failed: ${res.error}`);
      }
      return scValToNative(res.result.retval);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (
        attempt < 4 &&
        (msg.includes("fetch failed") ||
          msg.includes("ECONNRESET") ||
          msg.includes("ETIMEDOUT") ||
          msg.includes("502") ||
          msg.includes("503"))
      ) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function sendCall(server, kp, contractId, method, args = []) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const acc = await server.getAccount(kp.publicKey());
      const built = new TransactionBuilder(acc, {
        fee: String(Number(BASE_FEE) * 400),
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(new Contract(contractId).call(method, ...args))
        .setTimeout(90)
        .build();
      const prepared = await server.prepareTransaction(built);
      prepared.sign(kp);
      const sent = await server.sendTransaction(prepared);
      if (sent.status === "ERROR") {
        throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult)}`);
      }
      for (let i = 0; i < 60; i++) {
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
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        attempt < 3 &&
        (msg.includes("fetch failed") ||
          msg.includes("ECONNRESET") ||
          msg.includes("ETIMEDOUT") ||
          msg.includes("Timeout waiting for tx") ||
          msg.includes("TRY_AGAIN_LATER") ||
          msg.includes("tx_bad_seq"))
      ) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }
      throw err;
    }
  }
}

async function readAmmState(server, cfg) {
  const pairId = cfg.soroswap.pairs.xlmKusdc;
  const simSource = cfg.kyroos.keeperPublicKey || "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const [token0, token1, reserves] = await Promise.all([
    simRead(server, pairId, "token_0", [], simSource),
    simRead(server, pairId, "token_1", [], simSource),
    simRead(server, pairId, "get_reserves", [], simSource),
  ]);
  const r0 = BigInt(reserves[0]);
  const r1 = BigInt(reserves[1]);
  const xlmIsToken0 = String(token0) === cfg.tokens.xlmSac;
  const resXlm7 = xlmIsToken0 ? r0 : r1;
  const resKusdc7 = xlmIsToken0 ? r1 : r0;
  const spotUsd = Number(resKusdc7) / Number(resXlm7);
  return { pairId, token0: String(token0), token1: String(token1), resXlm7, resKusdc7, spotUsd };
}

async function simulateSwaps(server, cfg) {
  const amm = await readAmmState(server, cfg);
  let guardPriceUsd = null;
  let guardPMin14 = null;
  try {
    const vp = await simRead(
      server,
      cfg.kyroos.simulationDualOracleGuard,
      "validate_price",
      [sep40StellarAsset(cfg.tokens.xlmSac)],
      cfg.kyroos.keeperPublicKey || "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    guardPMin14 = BigInt(vp.p_min_14);
    guardPriceUsd = Number(guardPMin14) / 1e14;
  } catch (err) {
    console.warn(`[warn] SimulationDualOracleGuard currently unavailable/halted: ${err.message}`);
  }

  console.log("=== Soroswap XLM/kUSDC Pair State ===");
  console.log(`Pair: ${amm.pairId}`);
  console.log(
    `Reserves: ${(Number(amm.resXlm7) / 1e7).toFixed(2)} XLM / ${(Number(amm.resKusdc7) / 1e7).toFixed(4)} kUSDC`,
  );
  console.log(`AMM Marginal Spot: $${amm.spotUsd.toFixed(6)} / XLM`);
  if (guardPriceUsd !== null) {
    console.log(`SimulationDualOracleGuard p_min: $${guardPriceUsd.toFixed(6)} / XLM (raw14=${guardPMin14})`);
  }

  const path = [Address.fromString(cfg.tokens.xlmSac).toScVal(), Address.fromString(cfg.tokens.kusdc).toScVal()];
  const sizes = [25, 50, 100, 200, 400, 800, 1600];
  const rows = [];
  for (const xlmAmt of sizes) {
    const inStroops = BigInt(xlmAmt) * 10_000_000n;
    const out = await simRead(
      server,
      cfg.soroswap.router,
      "router_get_amounts_out",
      [nativeToScVal(inStroops, { type: "i128" }), xdr.ScVal.scvVec(path)],
      cfg.kyroos.keeperPublicKey || "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    const out7 = BigInt(out[1]);
    const effUsd = Number(out7) / Number(inStroops);
    const vsSpotBps = Math.round(((amm.spotUsd - effUsd) / amm.spotUsd) * 10_000);
    const vsGuardBps = guardPriceUsd ? Math.round(((guardPriceUsd - effUsd) / guardPriceUsd) * 10_000) : null;
    rows.push({
      xlmIn: xlmAmt,
      kusdcOut: (Number(out7) / 1e7).toFixed(4),
      effectiveUsd: `$${effUsd.toFixed(5)}`,
      ammImpactBps: vsSpotBps,
      guardSpreadBps: vsGuardBps,
    });
  }
  console.table(rows);
  return { amm, guardPriceUsd, rows };
}

async function seedLiquidity(server, deployer, cfg, addXlm) {
  const amm = await readAmmState(server, cfg);
  const addXlm7 = BigInt(Math.round(addXlm * 1e7));
  const addKusdc7 = (addXlm7 * amm.resKusdc7) / amm.resXlm7 + 1_000_000n;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
  const res = await sendCall(server, deployer, cfg.soroswap.router, "add_liquidity", [
    Address.fromString(cfg.tokens.xlmSac).toScVal(),
    Address.fromString(cfg.tokens.kusdc).toScVal(),
    nativeToScVal(addXlm7, { type: "i128" }),
    nativeToScVal(addKusdc7, { type: "i128" }),
    nativeToScVal((addXlm7 * 95n) / 100n, { type: "i128" }),
    nativeToScVal((addKusdc7 * 95n) / 100n, { type: "i128" }),
    Address.fromString(deployer.publicKey()).toScVal(),
    nativeToScVal(deadline, { type: "u64" }),
  ]);
  console.log(`[seed] Added ${addXlm} XLM liquidity to pair (tx=${res.hash})`);
  return await simulateSwaps(server, cfg);
}

async function swapAmmToTargetPrice(server, deployer, cfg, targetUsd) {
  const amm = await readAmmState(server, cfg);
  const Rx = Number(amm.resXlm7) / 1e7;
  const Ry = Number(amm.resKusdc7) / 1e7;
  const k = Rx * Ry;
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);

  if (Math.abs(amm.spotUsd - targetUsd) / targetUsd < 0.008) {
    return null;
  }

  if (targetUsd < amm.spotUsd) {
    const newRx = Math.sqrt(k / targetUsd);
    const dx = Math.max(1, Math.min((newRx - Rx) / 0.997, 8000));
    const dx7 = BigInt(Math.round(dx * 1e7));
    const tx = await sendCall(server, deployer, cfg.soroswap.router, "swap_exact_tokens_for_tokens", [
      nativeToScVal(dx7, { type: "i128" }),
      nativeToScVal(1n, { type: "i128" }),
      xdr.ScVal.scvVec([
        Address.fromString(cfg.tokens.xlmSac).toScVal(),
        Address.fromString(cfg.tokens.kusdc).toScVal(),
      ]),
      Address.fromString(deployer.publicKey()).toScVal(),
      nativeToScVal(deadline, { type: "u64" }),
    ]);
    return tx.hash;
  } else {
    const newRy = Math.sqrt(k * targetUsd);
    const dy = Math.max(0.5, Math.min((newRy - Ry) / 0.997, 1000));
    const dy7 = BigInt(Math.round(dy * 1e7));
    const tx = await sendCall(server, deployer, cfg.soroswap.router, "swap_exact_tokens_for_tokens", [
      nativeToScVal(dy7, { type: "i128" }),
      nativeToScVal(1n, { type: "i128" }),
      xdr.ScVal.scvVec([
        Address.fromString(cfg.tokens.kusdc).toScVal(),
        Address.fromString(cfg.tokens.xlmSac).toScVal(),
      ]),
      Address.fromString(deployer.publicKey()).toScVal(),
      nativeToScVal(deadline, { type: "u64" }),
    ]);
    return tx.hash;
  }
}

async function runGradualCrash(server, deployer, cfg, targetUsd, steps = 4) {
  const lpA = await simRead(
    server,
    cfg.kyroos.simulationOracleA,
    "lastprice",
    [sep40StellarAsset(cfg.tokens.xlmSac)],
    deployer.publicKey(),
  );
  const startUsd = Number(lpA.price) / 1e7;
  console.log(
    `[gradual] Stepping SimOracleA + SimOracleB + XLM/kUSDC AMM from $${startUsd.toFixed(5)} -> $${targetUsd.toFixed(5)} over ${steps} steps...`,
  );
  console.log(
    "[gradual] Note: Ensure KEEPER_SYNC_SIMULATION_ORACLE is false/paused so keeper sync does not overwrite crash prices.",
  );

  const txs = [];
  for (let i = 1; i <= steps; i++) {
    const pUsd = startUsd + ((targetUsd - startUsd) * i) / steps;
    const p7 = BigInt(Math.round(pUsd * 1e7));
    const txA = await sendCall(server, deployer, cfg.kyroos.simulationOracleA, "set_prices", [
      nativeToScVal(p7, { type: "i128" }),
      nativeToScVal(10_000_000n, { type: "i128" }),
    ]);
    const txB = await sendCall(server, deployer, cfg.kyroos.simulationOracleB, "set_prices", [
      nativeToScVal(p7, { type: "i128" }),
      nativeToScVal(10_000_000n, { type: "i128" }),
    ]);
    const txSwap = await swapAmmToTargetPrice(server, deployer, cfg, pUsd);
    txs.push({ step: i, priceUsd: pUsd.toFixed(5), txA: txA.hash, txB: txB.hash, txSwap });
    console.log(`[gradual] step ${i}/${steps} $${pUsd.toFixed(5)} -> oracleA=${txA.hash} oracleB=${txB.hash}`);
  }

  const final7 = BigInt(Math.round(targetUsd * 1e7));
  const settleA = await sendCall(server, deployer, cfg.kyroos.simulationOracleA, "seed_ticks", [
    nativeToScVal(final7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const settleB = await sendCall(server, deployer, cfg.kyroos.simulationOracleB, "seed_ticks", [
    nativeToScVal(final7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const vp = await simRead(
    server,
    cfg.kyroos.simulationDualOracleGuard,
    "validate_price",
    [sep40StellarAsset(cfg.tokens.xlmSac)],
    deployer.publicKey(),
  );
  console.log(
    `[gradual] Settled 6-tick TWAP: oracleA=${settleA.hash}, oracleB=${settleB.hash}, guard_p_min_14=${vp.p_min_14}`,
  );
  return { txs, settleA: settleA.hash, settleB: settleB.hash, guard: vp };
}

async function runSuddenCrash(server, deployer, cfg, dropPct = 0.35) {
  const lpA = await simRead(
    server,
    cfg.kyroos.simulationOracleA,
    "lastprice",
    [sep40StellarAsset(cfg.tokens.xlmSac)],
    deployer.publicKey(),
  );
  const baseUsd = Number(lpA.price) / 1e7;
  const shockedUsd = baseUsd * (1 - dropPct);
  const shocked7 = BigInt(Math.round(shockedUsd * 1e7));
  const txB = await sendCall(server, deployer, cfg.kyroos.simulationOracleB, "set_prices", [
    nativeToScVal(shocked7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
  ]);
  let haltedError = null;
  try {
    await simRead(
      server,
      cfg.kyroos.simulationDualOracleGuard,
      "validate_price",
      [sep40StellarAsset(cfg.tokens.xlmSac)],
      deployer.publicKey(),
    );
  } catch (err) {
    haltedError = err.message;
  }
  console.log(`[sudden] SimOracleA=$${baseUsd.toFixed(5)} vs SimOracleB=$${shockedUsd.toFixed(5)} (tx=${txB.hash})`);
  console.log(`[sudden] SimulationDualOracleGuard response: ${haltedError}`);
  if (!haltedError || !haltedError.includes("#1105")) {
    throw new Error(`Expected SimulationDualOracleGuard #1105 OracleDivergence, got: ${haltedError}`);
  }
  return { txB: txB.hash, baseUsd, shockedUsd, haltedError };
}

async function resetSimulation(server, deployer, cfg, resetUsd) {
  let targetUsd = resetUsd;
  if (!targetUsd) {
    const vp = await simRead(
      server,
      cfg.kyroos.dualOracleGuard,
      "validate_price",
      [sep40StellarAsset(cfg.tokens.xlmSac)],
      deployer.publicKey(),
    );
    targetUsd = Number(BigInt(vp.p_min_14)) / 1e14;
  }
  const p7 = BigInt(Math.round(targetUsd * 1e7));
  const txA = await sendCall(server, deployer, cfg.kyroos.simulationOracleA, "seed_ticks", [
    nativeToScVal(p7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const txB = await sendCall(server, deployer, cfg.kyroos.simulationOracleB, "seed_ticks", [
    nativeToScVal(p7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const txSwap = await swapAmmToTargetPrice(server, deployer, cfg, targetUsd);
  console.log(
    `[reset] Restored SimOracleA=${txA.hash}, SimOracleB=${txB.hash} to $${targetUsd.toFixed(5)}, ammSwap=${txSwap}`,
  );
  return { txA: txA.hash, txB: txB.hash, txSwap, targetUsd };
}

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
}

async function main() {
  const env = loadMergedEnv(ROOT);
  const networks = JSON.parse(readFileSync(NETWORKS_PATH, "utf8"));
  const cfg = networks.testnet;
  assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: cfg.sorobanRpc, env });
  const server = new rpc.Server(cfg.sorobanRpc);

  if (process.argv.includes("--simulate-swaps")) {
    await simulateSwaps(server, cfg);
    return;
  }

  if (!env.DEPLOYER_SECRET) {
    throw new Error("DEPLOYER_SECRET is required in .env for signing simulation oracle/AMM writes");
  }
  const deployer = Keypair.fromSecret(env.DEPLOYER_SECRET);

  const seedArg = getArg("--seed-liquidity");
  if (seedArg) {
    await seedLiquidity(server, deployer, cfg, Number(seedArg));
    return;
  }

  if (process.argv.includes("--reset")) {
    const px = getArg("--price-xlm");
    await resetSimulation(server, deployer, cfg, px ? Number(px) : null);
    return;
  }

  const mode = getArg("--mode");
  if (mode === "gradual") {
    const target = Number(getArg("--target-xlm", "0.095"));
    const steps = Number(getArg("--steps", "4"));
    await runGradualCrash(server, deployer, cfg, target, steps);
    return;
  }
  if (mode === "sudden") {
    const dropPct = Number(getArg("--drop-pct", "0.35"));
    await runSuddenCrash(server, deployer, cfg, dropPct);
    return;
  }

  console.log("Usage:");
  console.log("  node scripts/crash-lab-driver.mjs --simulate-swaps");
  console.log("  node scripts/crash-lab-driver.mjs --seed-liquidity <xlmAmount>");
  console.log("  node scripts/crash-lab-driver.mjs --mode gradual --target-xlm <priceUsd> [--steps 4]");
  console.log("  node scripts/crash-lab-driver.mjs --mode sudden [--drop-pct 0.35]");
  console.log("  node scripts/crash-lab-driver.mjs --reset [--price-xlm <priceUsd>]");
}

main().catch((err) => {
  console.error("[crash-lab-driver] FAILED:", err);
  process.exit(1);
});
