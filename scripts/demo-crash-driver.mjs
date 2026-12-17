import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
      if (attempt < 4 && (msg.includes("fetch failed") || msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT") || msg.includes("502") || msg.includes("503"))) {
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
        fee: String(Number(BASE_FEE) * 250),
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(new Contract(contractId).call(method, ...args))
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
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < 3 && (msg.includes("fetch failed") || msg.includes("ECONNRESET") || msg.includes("ETIMEDOUT"))) {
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
      cfg.kyroos.demoDualOracleGuard,
      "validate_price",
      [sep40StellarAsset(cfg.tokens.xlmSac)],
      cfg.kyroos.keeperPublicKey || "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    guardPMin14 = BigInt(vp.p_min_14);
    guardPriceUsd = Number(guardPMin14) / 1e14;
  } catch (err) {
    console.warn(`[warn] DemoDualOracleGuard currently unavailable/halted: ${err.message}`);
  }

  console.log("=== Soroswap XLM/kUSDC Pair State ===");
  console.log(`Pair: ${amm.pairId}`);
  console.log(`Reserves: ${(Number(amm.resXlm7) / 1e7).toFixed(2)} XLM / ${(Number(amm.resKusdc7) / 1e7).toFixed(4)} kUSDC`);
  console.log(`AMM Marginal Spot: $${amm.spotUsd.toFixed(6)} / XLM`);
  if (guardPriceUsd !== null) {
    console.log(`DemoDualOracleGuard p_min: $${guardPriceUsd.toFixed(6)} / XLM (raw14=${guardPMin14})`);
  }

  const path = [
    Address.fromString(cfg.tokens.xlmSac).toScVal(),
    Address.fromString(cfg.tokens.kusdc).toScVal(),
  ];
  const sizes = [25, 50, 100, 200, 400, 800, 1600];
  const rows = [];
  for (const xlmAmt of sizes) {
    const inStroops = BigInt(xlmAmt) * 10_000_000n;
    const out = await simRead(
      server,
      cfg.soroswap.router,
      "router_get_amounts_out",
      [nativeToScVal(inStroops, { type: "i128" }), nativeToScVal(path, { type: "vec" })],
      cfg.kyroos.keeperPublicKey || "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    const outStroops = BigInt(out[1]);
    const effPrice = Number(outStroops) / Number(inStroops);
    const ammImpactBps = Math.round(((amm.spotUsd - effPrice) / amm.spotUsd) * 10_000);
    const oracleCostBps =
      guardPriceUsd && guardPriceUsd > 0
        ? Math.round(((guardPriceUsd - effPrice) / guardPriceUsd) * 10_000)
        : null;
    rows.push({
      xlmIn: xlmAmt,
      kusdcOut: (Number(outStroops) / 1e7).toFixed(4),
      effPriceUsd: effPrice.toFixed(6),
      ammImpactBps,
      oracleCostBps,
      fits200Bps: (oracleCostBps ?? ammImpactBps) <= 200,
      fits500Bps: (oracleCostBps ?? ammImpactBps) <= 500,
    });
  }
  console.table(rows);
  return { amm, guardPriceUsd, rows };
}

async function seedLiquidity(server, deployer, cfg, xlmAmount) {
  const amm = await readAmmState(server, cfg);
  const addXlm7 = BigInt(Math.round(xlmAmount * 1e7));
  const addKusdc7 = (addXlm7 * amm.resKusdc7) / amm.resXlm7;
  console.log(`Minting ${(Number(addKusdc7) / 1e7).toFixed(4)} kUSDC & adding ${xlmAmount} XLM LP to ${amm.pairId}...`);
  const mintTx = await sendCall(server, deployer, cfg.tokens.kusdc, "mint", [
    new Address(deployer.publicKey()).toScVal(),
    nativeToScVal(addKusdc7 + 10_000_000n, { type: "i128" }),
  ]);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
  const addTx = await sendCall(server, deployer, cfg.soroswap.router, "add_liquidity", [
    new Address(cfg.tokens.xlmSac).toScVal(),
    new Address(cfg.tokens.kusdc).toScVal(),
    nativeToScVal(addXlm7, { type: "i128" }),
    nativeToScVal(addKusdc7, { type: "i128" }),
    nativeToScVal((addXlm7 * 98n) / 100n, { type: "i128" }),
    nativeToScVal((addKusdc7 * 98n) / 100n, { type: "i128" }),
    new Address(deployer.publicKey()).toScVal(),
    nativeToScVal(deadline, { type: "u64" }),
  ]);
  console.log(`Seeded LP: mintTx=${mintTx.hash}, addLiquidityTx=${addTx.hash}`);
  return { mintTx: mintTx.hash, addLiquidityTx: addTx.hash };
}

async function swapAmmToTargetPrice(server, deployer, cfg, targetUsd) {
  const amm = await readAmmState(server, cfg);
  const k = Number(amm.resXlm7) * Number(amm.resKusdc7);
  const feeMult = 0.997;

  if (targetUsd < amm.spotUsd * 0.995) {
    // Sell XLM -> kUSDC to lower XLM/kUSDC AMM spot price
    const targetResXlm = Math.sqrt(k / targetUsd);
    const deltaXlm7 = BigInt(Math.ceil((targetResXlm - Number(amm.resXlm7)) / feeMult));
    if (deltaXlm7 <= 0n) return null;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const path = nativeToScVal(
      [Address.fromString(cfg.tokens.xlmSac).toScVal(), Address.fromString(cfg.tokens.kusdc).toScVal()],
      { type: "vec" },
    );
    const tx = await sendCall(server, deployer, cfg.soroswap.router, "swap_exact_tokens_for_tokens", [
      nativeToScVal(deltaXlm7, { type: "i128" }),
      nativeToScVal(1n, { type: "i128" }),
      path,
      new Address(deployer.publicKey()).toScVal(),
      nativeToScVal(deadline, { type: "u64" }),
    ]);
    const after = await readAmmState(server, cfg);
    console.log(
      `[amm] Sold ${(Number(deltaXlm7) / 1e7).toFixed(2)} XLM -> kUSDC | AMM spot $${amm.spotUsd.toFixed(5)} -> $${after.spotUsd.toFixed(5)} | tx=${tx.hash}`,
    );
    return tx.hash;
  }

  if (targetUsd > amm.spotUsd * 1.005) {
    // Sell kUSDC -> XLM to raise XLM/kUSDC AMM spot price
    const targetResKusdc = Math.sqrt(k * targetUsd);
    const deltaKusdc7 = BigInt(Math.ceil((targetResKusdc - Number(amm.resKusdc7)) / feeMult));
    if (deltaKusdc7 <= 0n) return null;
    await sendCall(server, deployer, cfg.tokens.kusdc, "mint", [
      new Address(deployer.publicKey()).toScVal(),
      nativeToScVal(deltaKusdc7 + 10_000_000n, { type: "i128" }),
    ]);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const path = nativeToScVal(
      [Address.fromString(cfg.tokens.kusdc).toScVal(), Address.fromString(cfg.tokens.xlmSac).toScVal()],
      { type: "vec" },
    );
    const tx = await sendCall(server, deployer, cfg.soroswap.router, "swap_exact_tokens_for_tokens", [
      nativeToScVal(deltaKusdc7, { type: "i128" }),
      nativeToScVal(1n, { type: "i128" }),
      path,
      new Address(deployer.publicKey()).toScVal(),
      nativeToScVal(deadline, { type: "u64" }),
    ]);
    const after = await readAmmState(server, cfg);
    console.log(
      `[amm] Sold ${(Number(deltaKusdc7) / 1e7).toFixed(4)} kUSDC -> XLM | AMM spot $${amm.spotUsd.toFixed(5)} -> $${after.spotUsd.toFixed(5)} | tx=${tx.hash}`,
    );
    return tx.hash;
  }

  console.log(`[amm] Spot $${amm.spotUsd.toFixed(5)} already within 0.5% of target $${targetUsd.toFixed(5)}`);
  return null;
}

async function runGradualCrash(server, deployer, cfg, targetUsd, steps = 4) {
  const lpA = await simRead(
    server,
    cfg.kyroos.demoOracleA,
    "lastprice",
    [sep40StellarAsset(cfg.tokens.xlmSac)],
    deployer.publicKey(),
  );
  const startUsd = Number(lpA.price) / 1e7;
  console.log(`[gradual] Stepping DemoOracleA + DemoOracleB + XLM/kUSDC AMM from $${startUsd.toFixed(5)} -> $${targetUsd.toFixed(5)} over ${steps} steps...`);
  console.log("[gradual] Note: Ensure KEEPER_SYNC_DEMO_ORACLE is false/paused so keeper sync does not overwrite crash prices.");

  const txs = [];
  for (let i = 1; i <= steps; i++) {
    const pUsd = startUsd + ((targetUsd - startUsd) * i) / steps;
    const p7 = BigInt(Math.round(pUsd * 1e7));
    const txA = await sendCall(server, deployer, cfg.kyroos.demoOracleA, "set_prices", [
      nativeToScVal(p7, { type: "i128" }),
      nativeToScVal(10_000_000n, { type: "i128" }),
    ]);
    const txB = await sendCall(server, deployer, cfg.kyroos.demoOracleB, "set_prices", [
      nativeToScVal(p7, { type: "i128" }),
      nativeToScVal(10_000_000n, { type: "i128" }),
    ]);
    const txSwap = await swapAmmToTargetPrice(server, deployer, cfg, pUsd);
    txs.push({ step: i, priceUsd: pUsd.toFixed(5), txA: txA.hash, txB: txB.hash, txSwap });
    console.log(`[gradual] step ${i}/${steps} $${pUsd.toFixed(5)} -> oracleA=${txA.hash} oracleB=${txB.hash}`);
  }

  // Settle trimmed 6-tick TWAP on DemoOracleA & DemoOracleB at targetUsd so guard TWAP aligns with AMM spot
  const final7 = BigInt(Math.round(targetUsd * 1e7));
  const settleA = await sendCall(server, deployer, cfg.kyroos.demoOracleA, "seed_ticks", [
    nativeToScVal(final7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const settleB = await sendCall(server, deployer, cfg.kyroos.demoOracleB, "seed_ticks", [
    nativeToScVal(final7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const vp = await simRead(
    server,
    cfg.kyroos.demoDualOracleGuard,
    "validate_price",
    [sep40StellarAsset(cfg.tokens.xlmSac)],
    deployer.publicKey(),
  );
  console.log(`[gradual] Settled 6-tick TWAP: oracleA=${settleA.hash}, oracleB=${settleB.hash}, guard_p_min_14=${vp.p_min_14}`);
  return { txs, settleA: settleA.hash, settleB: settleB.hash, guard: vp };
}

async function runSuddenCrash(server, deployer, cfg, dropPct = 0.35) {
  const lpA = await simRead(
    server,
    cfg.kyroos.demoOracleA,
    "lastprice",
    [sep40StellarAsset(cfg.tokens.xlmSac)],
    deployer.publicKey(),
  );
  const baseUsd = Number(lpA.price) / 1e7;
  const shockedUsd = baseUsd * (1 - dropPct);
  const shocked7 = BigInt(Math.round(shockedUsd * 1e7));
  // Shock ONLY DemoOracleB (spot drops suddenly while DemoOracleA TWAP lags) -> forces #1105 OracleDivergence
  const txB = await sendCall(server, deployer, cfg.kyroos.demoOracleB, "set_prices", [
    nativeToScVal(shocked7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
  ]);
  let haltedError = null;
  try {
    await simRead(
      server,
      cfg.kyroos.demoDualOracleGuard,
      "validate_price",
      [sep40StellarAsset(cfg.tokens.xlmSac)],
      deployer.publicKey(),
    );
  } catch (err) {
    haltedError = err.message;
  }
  console.log(`[sudden] DemoOracleA=$${baseUsd.toFixed(5)} vs DemoOracleB=$${shockedUsd.toFixed(5)} (tx=${txB.hash})`);
  console.log(`[sudden] DemoDualOracleGuard response: ${haltedError}`);
  if (!haltedError || !haltedError.includes("#1105")) {
    throw new Error(`Expected DemoDualOracleGuard #1105 OracleDivergence, got: ${haltedError}`);
  }
  return { txB: txB.hash, baseUsd, shockedUsd, haltedError };
}

async function resetDemo(server, deployer, cfg, resetUsd) {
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
  const txA = await sendCall(server, deployer, cfg.kyroos.demoOracleA, "seed_ticks", [
    nativeToScVal(p7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const txB = await sendCall(server, deployer, cfg.kyroos.demoOracleB, "seed_ticks", [
    nativeToScVal(p7, { type: "i128" }),
    nativeToScVal(10_000_000n, { type: "i128" }),
    xdr.ScVal.scvU32(6),
  ]);
  const txSwap = await swapAmmToTargetPrice(server, deployer, cfg, targetUsd);
  console.log(`[reset] Restored DemoOracleA=${txA.hash}, DemoOracleB=${txB.hash} to $${targetUsd.toFixed(5)}, ammSwap=${txSwap}`);
  return { txA: txA.hash, txB: txB.hash, txSwap, targetUsd };
}

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return fallback;
}

async function main() {
  const env = loadEnv();
  const networks = JSON.parse(readFileSync(NETWORKS_PATH, "utf8"));
  const cfg = networks.testnet;
  const server = new rpc.Server(cfg.sorobanRpc);

  if (process.argv.includes("--simulate-swaps")) {
    await simulateSwaps(server, cfg);
    return;
  }

  if (!env.DEPLOYER_SECRET) {
    throw new Error("DEPLOYER_SECRET is required in .env for signing demo oracle/AMM writes");
  }
  const deployer = Keypair.fromSecret(env.DEPLOYER_SECRET);

  const seedArg = getArg("--seed-liquidity");
  if (seedArg) {
    await seedLiquidity(server, deployer, cfg, Number(seedArg));
    return;
  }

  if (process.argv.includes("--reset")) {
    const px = getArg("--price-xlm");
    await resetDemo(server, deployer, cfg, px ? Number(px) : null);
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
  console.log("  node scripts/demo-crash-driver.mjs --simulate-swaps");
  console.log("  node scripts/demo-crash-driver.mjs --seed-liquidity <xlmAmount>");
  console.log("  node scripts/demo-crash-driver.mjs --mode gradual --target-xlm <priceUsd> [--steps 4]");
  console.log("  node scripts/demo-crash-driver.mjs --mode sudden [--drop-pct 0.35]");
  console.log("  node scripts/demo-crash-driver.mjs --reset [--price-xlm <priceUsd>]");
}

main().catch((err) => {
  console.error("[demo-crash-driver] FAILED:", err);
  process.exit(1);
});
