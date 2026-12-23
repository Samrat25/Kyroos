import { assessHistory } from "./oracle-history.mjs";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { assertTestnetOnly, loadMergedEnv } from "./_testnet-safety.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const {
  Address,
  Account,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} = require("@stellar/stellar-sdk");

const NETWORKS = JSON.parse(readFileSync(resolve(ROOT, "packages/math-vectors/networks.json"), "utf8"));
const cfg = NETWORKS.testnet;
const RPC_URL = process.env.SOROBAN_RPC_PRIMARY || cfg.sorobanRpc;
const HORIZON_URL = cfg.horizon;
const DUMMY_PUBLIC = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

function encodeStellarAsset(assetId) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), Address.fromString(assetId).toScVal()]);
}

function encodeOtherAsset(symbol) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);
}

function normalizePrice14(rawPrice, decimals) {
  const p = BigInt(rawPrice);
  if (p <= 0n) return 0n;
  const d = Number(decimals);
  if (d === 14) return p;
  if (d < 14) return p * 10n ** BigInt(14 - d);
  return p / 10n ** BigInt(d - 14);
}

function normalizeTimestampSecs(rawTs) {
  const t = BigInt(rawTs);
  if (t <= 0n) return 0;
  return t > 10_000_000_000n ? Number(t / 1000n) : Number(t);
}

function formatUsd14(p14) {
  const whole = p14 / 100_000_000_000_000n;
  const frac = (p14 % 100_000_000_000_000n).toString().padStart(14, "0").slice(0, 6);
  return `$${whole}.${frac}`;
}

function spreadBps(a14, b14) {
  if (a14 <= 0n || b14 <= 0n) return null;
  const min = a14 < b14 ? a14 : b14;
  const max = a14 > b14 ? a14 : b14;
  return Number(((max - min) * 10_000n) / min);
}

async function simRead(server, contractId, method, args = []) {
  const dummy = Keypair.fromPublicKey(DUMMY_PUBLIC);
  const acc = new Account(dummy.publicKey(), "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(acc, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    return { ok: false, error: sim.error || "simulation failed" };
  }
  return {
    ok: true,
    value: sim.result?.retval ? scValToNative(sim.result.retval) : null,
  };
}

async function getLedgerNowSecs() {
  try {
    const res = await fetch(`${HORIZON_URL}/ledgers?order=desc&limit=1`);
    if (res.ok) {
      const json = await res.json();
      const rec = json?._embedded?.records?.[0];
      if (rec?.closed_at) {
        return {
          ledgerSeq: rec.sequence,
          nowSecs: Math.floor(Date.parse(rec.closed_at) / 1000),
          closedAt: rec.closed_at,
        };
      }
    }
  } catch {
    // fallback to wall clock below
  }
  return {
    ledgerSeq: null,
    nowSecs: Math.floor(Date.now() / 1000),
    closedAt: new Date().toISOString(),
  };
}

async function inspectAsset(server, nowSecs, symbol, assetId) {
  console.log(`\n==================== ${symbol} (${assetId}) ====================`);

  const poolOracleId = cfg.blendV2.mockOracle;
  const poolOracleLabel = "Blend MockOracle (shared)";

  const [
    refDec,
    refLastOther,
    refLastStellar,
    refPricesOther,
    rsRawSpot,
    rsRawHist,
    rsRawDec,
    rsAdapterDec,
    rsAdapterLast,
    rsAdapterPrices,
    guardValidate,
    blendMockDec,
    blendMockLastStellar,
    blendMockLastOther,
  ] = await Promise.all([
    simRead(server, cfg.oracles.reflectorExternalCexDex, "decimals", []),
    simRead(server, cfg.oracles.reflectorExternalCexDex, "lastprice", [encodeOtherAsset(symbol)]),
    simRead(server, cfg.oracles.reflectorExternalCexDex, "lastprice", [encodeStellarAsset(assetId)]),
    simRead(server, cfg.oracles.reflectorExternalCexDex, "prices", [encodeOtherAsset(symbol), nativeToScVal(6, { type: "u32" })]),
    simRead(server, cfg.oracles.redstoneMultiFeedAdapter, "read_price_data_for_feed", [nativeToScVal(symbol, { type: "string" })]),
    simRead(server, cfg.oracles.redstoneMultiFeedAdapter, "read_price_history", [nativeToScVal(symbol, { type: "string" }), nativeToScVal(6, { type: "u32" })]),
    simRead(server, cfg.oracles.redstoneMultiFeedAdapter, "decimals", []),
    simRead(server, cfg.kyroos.redstoneSep40Adapter, "decimals", []),
    simRead(server, cfg.kyroos.redstoneSep40Adapter, "lastprice", [encodeStellarAsset(assetId)]),
    simRead(server, cfg.kyroos.redstoneSep40Adapter, "prices", [encodeStellarAsset(assetId), nativeToScVal(6, { type: "u32" })]),
    simRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [encodeStellarAsset(assetId)]),
    simRead(server, poolOracleId, "decimals", []),
    simRead(server, poolOracleId, "lastprice", [encodeStellarAsset(assetId)]),
    simRead(server, poolOracleId, "lastprice", [encodeOtherAsset(symbol)]),
  ]);

  const reflectorDecimals = refDec.ok && refDec.value != null ? Number(refDec.value) : null;
  const rsRawDecimals = rsRawDec.ok && rsRawDec.value != null ? Number(rsRawDec.value) : cfg.oracles.redstoneSourceDecimals;
  const rsAdapterDecimals = rsAdapterDec.ok && rsAdapterDec.value != null ? Number(rsAdapterDec.value) : null;
  const blendDecimals = blendMockDec.ok && blendMockDec.value != null ? Number(blendMockDec.value) : null;

  let refSpot14 = null;
  let refTs = null;
  if (refLastOther.ok && refLastOther.value) {
    const raw = BigInt(refLastOther.value.price);
    refTs = normalizeTimestampSecs(refLastOther.value.timestamp);
    refSpot14 = reflectorDecimals !== null ? normalizePrice14(raw, reflectorDecimals) : null;
    console.log(
      `[Reflector lastprice(Other("${symbol}"))] raw=${raw} decimals=${reflectorDecimals} ts=${refLastOther.value.timestamp} (${refTs}s, age=${nowSecs - refTs}s) -> 14dec=${refSpot14} (${refSpot14 ? formatUsd14(refSpot14) : "n/a"})`,
    );
  } else {
    console.log(`[Reflector lastprice(Other("${symbol}"))] UNAVAILABLE: ${refLastOther.error || "null"}`);
  }

  console.log(
    `[Reflector lastprice(Stellar)] ${refLastStellar.ok && refLastStellar.value ? `price=${refLastStellar.value.price} ts=${refLastStellar.value.timestamp}` : `null/err (${refLastStellar.error || "null"})`}`,
  );

  if (refPricesOther.ok && Array.isArray(refPricesOther.value)) {
    const items = refPricesOther.value.map((p) => ({
      price: String(p.price),
      ts: normalizeTimestampSecs(p.timestamp),
      ageSecs: nowSecs - normalizeTimestampSecs(p.timestamp),
    }));
    console.log(`[Reflector prices(Other("${symbol}"), 6)] count=${items.length}:`, JSON.stringify(items));
  } else {
    console.log(`[Reflector prices(Other("${symbol}"), 6)] UNAVAILABLE: ${refPricesOther.error || "null"}`);
  }

  let rsRaw14 = null;
  let rsRawTs = null;
  if (rsRawSpot.ok && rsRawSpot.value) {
    const raw = BigInt(rsRawSpot.value.price);
    rsRawTs = normalizeTimestampSecs(rsRawSpot.value.package_timestamp);
    rsRaw14 = normalizePrice14(raw, rsRawDecimals);
    console.log(
      `[RedStone MultiFeed read_price_data_for_feed("${symbol}")] raw=${raw} decimals=${rsRawDecimals} (on-chain decimals()=${rsRawDec.ok ? rsRawDec.value : "absent"}) pkg_ts=${rsRawSpot.value.package_timestamp} (${rsRawTs}s, age=${nowSecs - rsRawTs}s) write_ts=${rsRawSpot.value.write_timestamp} -> 14dec=${rsRaw14} (${formatUsd14(rsRaw14)})`,
    );
  } else {
    console.log(`[RedStone MultiFeed read_price_data_for_feed("${symbol}")] UNAVAILABLE: ${rsRawSpot.error || "null"}`);
  }

  if (rsRawHist.ok && Array.isArray(rsRawHist.value)) {
    const items = rsRawHist.value.map((p) => ({
      price: String(p.price),
      pkgTsSecs: normalizeTimestampSecs(p.package_timestamp),
      writeTsSecs: normalizeTimestampSecs(p.write_timestamp),
      ageSecs: nowSecs - normalizeTimestampSecs(p.package_timestamp),
    }));
    console.log(`[RedStone MultiFeed read_price_history("${symbol}", 6)] count=${items.length}:`, JSON.stringify(items));
  } else {
    console.log(`[RedStone MultiFeed read_price_history("${symbol}", 6)] UNAVAILABLE/ERR: ${rsRawHist.error || "null"}`);
  }

  let rsAdapter14 = null;
  if (rsAdapterLast.ok && rsAdapterLast.value) {
    const raw = BigInt(rsAdapterLast.value.price);
    const ts = normalizeTimestampSecs(rsAdapterLast.value.timestamp);
    rsAdapter14 = rsAdapterDecimals !== null ? normalizePrice14(raw, rsAdapterDecimals) : null;
    console.log(
      `[RedStone SEP-40 Adapter lastprice(Stellar)] raw=${raw} decimals=${rsAdapterDecimals} ts=${ts}s (age=${nowSecs - ts}s) -> 14dec=${rsAdapter14} (${rsAdapter14 ? formatUsd14(rsAdapter14) : "n/a"})`,
    );
  } else {
    console.log(`[RedStone SEP-40 Adapter lastprice(Stellar)] UNAVAILABLE: ${rsAdapterLast.error || "null"}`);
  }

  console.log(
    `[RedStone SEP-40 Adapter prices(Stellar, 6)] ${rsAdapterPrices.ok && Array.isArray(rsAdapterPrices.value) ? `count=${rsAdapterPrices.value.length}` : `null/err (${rsAdapterPrices.error || "null"})`}`,
  );

  if (refSpot14 && rsRaw14) {
    console.log(`[Spot Spread Reflector vs RedStone] ${spreadBps(refSpot14, rsRaw14)} bps`);
  } else {
    console.log("[Spot Spread Reflector vs RedStone] unavailable (missing feed)");
  }

  if (guardValidate.ok && guardValidate.value) {
    const gv = guardValidate.value;
    const pRef14 = BigInt(gv.p_ref_14);
    const pSec14 = BigInt(gv.p_sec_14);
    console.log(
      `[DualOracleGuard validate_price] OK p_ref_14=${pRef14} (${formatUsd14(pRef14)}) ts_ref=${gv.ts_ref} (age=${nowSecs - Number(gv.ts_ref)}s) | p_sec_14=${pSec14} (${formatUsd14(pSec14)}) ts_sec=${gv.ts_sec} (age=${nowSecs - Number(gv.ts_sec)}s) | spread=${spreadBps(pRef14, pSec14)} bps`,
    );
  } else {
    console.log(`[DualOracleGuard validate_price] REJECTED/ERR: ${guardValidate.error}`);
  }

  const blendRes = blendMockLastStellar.ok && blendMockLastStellar.value
    ? { keyType: "Stellar", ...blendMockLastStellar.value }
    : blendMockLastOther.ok && blendMockLastOther.value
      ? { keyType: "Other", ...blendMockLastOther.value }
      : null;
  if (blendRes) {
    const raw = BigInt(blendRes.price);
    const ts = normalizeTimestampSecs(blendRes.timestamp);
    const b14 = blendDecimals !== null ? normalizePrice14(raw, blendDecimals) : null;
    console.log(
      `[${poolOracleLabel} lastprice(${blendRes.keyType})] raw=${raw} decimals=${blendDecimals} ts=${ts}s (age=${nowSecs - ts}s) -> 14dec=${b14} (${b14 ? formatUsd14(b14) : "n/a"})`,
    );
    if (b14 && guardValidate.ok && guardValidate.value?.p_min_14) {
      console.log(
        `[Spread ${poolOracleLabel} vs DualOracleGuard p_min_14] ${spreadBps(b14, BigInt(guardValidate.value.p_min_14))} bps`,
      );
    }
    if (b14 && rsRaw14) {
      console.log(`[Spread ${poolOracleLabel} vs RedStone] ${spreadBps(b14, rsRaw14)} bps`);
    }
  } else {
    console.log(`[${poolOracleLabel}] UNAVAILABLE (${blendMockLastStellar.error || "null"})`);
  }
}

// Published Stellar feed IDs. The proxy has a different heartbeat than the two guard sources.
const proxyIds = {
  XLM: "017be2f55a000332000000000000000000000000000000000000000000000000",
  USDC: "01a80ff216000332000000000000000000000000000000000000000000000000",
};

async function candidates(server) {
  const {normalizePrice, normalizeTimestamp} = await import("../packages/sdk/dist/index.js");
  const o = cfg.oracles;
  const read = async (id, method, ...args) => {
    const res = await simRead(server, id, method, args);
    return res.ok ? res.value : null;
  };
  for (const [symbol, id] of Object.entries(proxyIds)) {
    const other = encodeOtherAsset(symbol);
    const stellar = encodeStellarAsset(symbol==="XLM" ? cfg.tokens.xlmSac : cfg.tokens.blendUsdc);
    const proxy = precision => read(o.chainlinkProxy, "latest_round",
      xdr.ScVal.scvBytes(Buffer.from(id,"hex")), xdr.ScVal.scvU32(precision));
    const [ref, dec, red, round, check, pyth, sdex, fx] = await Promise.all([
      read(o.reflectorExternalCexDex,"lastprice", other), read(o.reflectorExternalCexDex,"decimals"),
      read(o.redstoneMultiFeedAdapter,"read_price_data_for_feed", xdr.ScVal.scvString(symbol)),
      proxy(18), proxy(8), read(o.pyth,"lastprice", other),
      read(o.reflectorSdex,"lastprice",stellar),read(o.reflectorFx,"lastprice",other)
    ]);
    const {nowSecs,ledgerSeq} = await getLedgerNowSecs();
    const show = (raw, decimals, ts) => raw && ts && decimals != null ? {
      raw, decimals, ts, age:nowSecs-normalizeTimestamp(ts), p:normalizePrice(raw,decimals)
    } : null;
    const r = show(ref?.price,dec,ref?.timestamp);
    const s = show(red?.price,o.redstoneSourceDecimals,red?.package_timestamp);
    const c = show(round?.answer,18,round?.timestamp);
    console.log(JSON.stringify({symbol, ledgerSeq,nowSecs,reflector:r,redstone:s,chainlink:c,round8:check,
      bpsRefRed:r&&s&&spreadBps(r.p,s.p),bpsChainRef:c&&r&&spreadBps(c.p,r.p),
      bpsChainRed:c&&s&&spreadBps(c.p,s.p),pythSep40:pyth,sdex,fx},(_,v)=>typeof v==="bigint"?String(v):v));
  }
}

// Read-only supplemental check. Never a price input for an execution.
async function historyReview(server) {
  const { normalizePrice, normalizeTimestamp } = await import("../packages/sdk/dist/index.js");
  const { latestLedger, liveHash, save, observe } = await import("./d2-common.mjs");
  if (RPC_URL !== cfg.sorobanRpc || (await server.getNetwork()).passphrase !== Networks.TESTNET)
    throw new Error("Expected the pinned Testnet endpoint");
  const o = cfg.oracles;
  const providers = {};
  for (const key of ["bandTestnet","diaTestnet","pyth","chainlinkProxy"]) {
    const id = o[key];
    const wasm = await liveHash(id);
    const methods = wasm ? (await server.getContractMethods(id, Networks.TESTNET)).map(m => m.name) : [];
    providers[key] = { id, wasm: wasm ?? null, methods };
    console.log(key, wasm ? methods.join(",") : "no active instance");
  }
  const sample = await observe();
  const guard = sample.guard;
  const limit = Number(guard.max_age_secs);
  const depth = guard.min_ticks;
  const evidence = { guardSample: sample.ledger, limit, depth, providers, assets: {} };
  const query = async (id, method, ...args) => {
    const result = await simRead(server, id, method, args);
    return result.ok ? result.value : null;
  };
  const refDecimals = await query(o.reflectorExternalCexDex, "decimals");
  const adapterDecimals = await query(cfg.kyroos.redstoneSep40Adapter, "decimals");
  if (refDecimals == null || adapterDecimals == null) throw new Error("Unavailable scale");
  for (const [symbol, id] of Object.entries(proxyIds)) {
    const feed = xdr.ScVal.scvBytes(Buffer.from(id, "hex"));
    const latest = d => query(o.chainlinkProxy,"latest_round",feed,xdr.ScVal.scvU32(d));
    const [spot, cross, red, fx, sdex, pyth] = await Promise.all([
      latest(18), latest(8),
      query(o.redstoneMultiFeedAdapter,"read_price_data_for_feed",xdr.ScVal.scvString(symbol)),
      query(o.reflectorFx,"lastprice",encodeOtherAsset(symbol)),
      query(o.reflectorSdex,"lastprice",encodeStellarAsset(symbol==="XLM" ? cfg.tokens.xlmSac : cfg.tokens.blendUsdc)),
      query(o.pyth,"lastprice",encodeOtherAsset(symbol))
    ]);
    const rounds = [];
    if (spot?.round_id >= BigInt(depth)) {
      for (let i=0;i<depth;i++) {
        const n = BigInt(spot.round_id)-BigInt(i);
        const round = await query(o.chainlinkProxy,"get_round",feed,nativeToScVal(n,{type:"u64"}),xdr.ScVal.scvU32(18));
        rounds.push(round && BigInt(round.round_id)===n ? round : null);
      }
    }
    const ledger = await latestLedger();
    const now = Number(ledger.closeTime);
    function quote(raw, decimals, ts) {
      if (!raw || raw<=0 || !ts || ts<=0) return null;
      const age = now-normalizeTimestamp(ts);
      return {raw, decimals, ts, age, p14:normalizePrice(raw,decimals), fresh:age>=0 && age<=limit};
    }
    const history = records => assessHistory(records, now, depth, limit);
    const reflector = history(sample[symbol].reflector.map(t=>quote(t.price,refDecimals,t.timestamp)));
    const redstone = history(sample[symbol].redstone.map(t=>quote(t.price,adapterDecimals,t.timestamp)));
    const chainlink = history(rounds.map(t=>quote(t?.answer,18,t?.timestamp)));
    const a = reflector.records.reduce((a,b)=>!b || (a && a.age<b.age) ? a : b,null);
    const b = quote(red?.price,o.redstoneSourceDecimals,red?.package_timestamp);
    const c = quote(spot?.answer,18,spot?.timestamp);
    const scaleChecked = Boolean(c && cross && cross.timestamp===spot.timestamp &&
      cross.round_id===spot.round_id && BigInt(cross.answer)===BigInt(spot.answer)/10000000000n);
    evidence.assets[symbol] = {ledger:ledger.sequence, now, reflector, redstone, chainlink, feedId:id,
      redstoneSpot:b, chainlinkSpot:c, round:spot?.round_id, cross, scaleChecked,
      chainlinkVsRefBps: c && a && spreadBps(c.p14,a.p14), chainlinkVsRedBps: c && b && spreadBps(c.p14,b.p14),
      redVsRefBps:b && a && spreadBps(b.p14,a.p14), pyth, fx, sdex};
    console.log(symbol, ledger.sequence, "fresh readings", reflector.fresh, redstone.fresh, chainlink.fresh,
      "Chainlink age",c?.age,"scale",scaleChecked);
  }
  save("oracle-review-"+sample.ledger,evidence);
}

async function main() {
  const env = loadMergedEnv(ROOT);
  assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: RPC_URL, env });
  const { ledgerSeq, nowSecs, closedAt } = await getLedgerNowSecs();
  console.log(`Kyroos Testnet Oracle Diagnostics`);
  console.log(`Latest Ledger: ${ledgerSeq ?? "unknown"} (${closedAt}, nowSecs=${nowSecs})`);
  console.log(`DualOracleGuard: ${cfg.kyroos.dualOracleGuard}`);
  console.log(`Reflector CEX/DEX: ${cfg.oracles.reflectorExternalCexDex}`);
  console.log(`RedStone MultiFeed: ${cfg.oracles.redstoneMultiFeedAdapter}`);
  console.log(`RedStone SEP-40 Adapter: ${cfg.kyroos.redstoneSep40Adapter}`);
  console.log(`Blend MockOracle (shared): ${cfg.blendV2.mockOracle}`);

  const server = new rpc.Server(RPC_URL);
  if (process.argv.includes("--history")) return historyReview(server);
  if (process.argv.includes("--candidates")) return candidates(server);
  const guardCfg = await simRead(server, cfg.kyroos.dualOracleGuard, "get_config", []);
  console.log(`DualOracleGuard.get_config():`, guardCfg.ok ? JSON.stringify(guardCfg.value, (_, v) => (typeof v === "bigint" ? v.toString() : v)) : guardCfg.error);

  await inspectAsset(server, nowSecs, "XLM", cfg.tokens.xlmSac);
  await inspectAsset(server, nowSecs, "USDC", cfg.tokens.blendUsdc);
}

main().catch(() => {
  console.error("check-oracles failed. Check the Testnet RPC and contract availability.");
  process.exitCode = 1;
});
