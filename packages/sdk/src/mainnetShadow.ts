import {
  Address,
  Contract,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import networks from "../../math-vectors/networks.json" with { type: "json" };
import {
  SCALAR_12,
  SCALAR_7,
  computeHealthFactor7,
  computeStage1Repay,
  computeStage2Swap,
  normalizePrice,
  normalizeTimestamp,
} from "./math.js";

export const DEFAULT_MAINNET_RPC = "https://mainnet.sorobanrpc.com";
const READONLY_SOURCE_G = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";

export interface MainnetConfig {
  networkPassphrase: string;
  ozSmartAccountV080: {
    wasmHash: string;
    webauthnVerifier: string;
    ed25519Verifier: string;
  };
  blendV2_1: {
    fixedPool: string;
    cometV1_1: string;
  };
  oracles: {
    reflectorExternalCexDex: string;
    redstoneSep40: string;
  };
  soroswap: {
    aggregatorV3: string;
    treasury: string;
  };
}

export interface MainnetPoolVerification {
  poolId: string;
  poolExists: boolean;
  poolName: string | null;
  poolStatus: number | null;
  poolOracle: string | null;
  maxPositions: number | null;
  reserves: string[];
  cometId: string;
  cometExists: boolean;
  cometSymbol: string | null;
  cometTotalSupply7: bigint | null;
}

export interface MainnetOracleStatus {
  reflectorId: string;
  reflectorXlm14: bigint | null;
  reflectorUsdc14: bigint | null;
  reflectorTsSecs: number | null;
  redstoneId: string;
  redstoneValidStrkey: boolean;
  redstoneStatus: "OK" | "UNVERIFIED_INVALID_STRKEY" | "UNAVAILABLE";
  poolOracleId: string | null;
  poolOracleXlm14: bigint | null;
  dualOracleReadyForExec: boolean;
}

export type ShadowWouldHaveDone =
  | "WATCH"
  | "WARN"
  | "HALT_ORACLE_UNAVAILABLE"
  | "HALT_POOL_FROZEN"
  | "STAGE1_RESERVE_ONLY"
  | "STAGE2_MODE_B"
  | "POOL_ON_ICE_MODE_B_READY";

export interface MainnetShadowAccountDecision {
  account: string;
  collateralAssetsCount: number;
  debtAssetsCount: number;
  collateralXlm7: bigint;
  debtUsdc7: bigint;
  hf7: bigint | null;
  poolStatus: number | null;
  oracleReady: boolean;
  wouldHaveDone: ShadowWouldHaveDone;
  stage1RepayUsdc7: bigint;
  stage2SellXlm7: bigint;
  reason: string;
  readOnly: true;
  signed: false;
  submitted: false;
}

export interface MainnetShadowReport {
  network: "mainnet";
  readOnly: true;
  signingDisabled: true;
  rpcUrl: string;
  latestLedger: number;
  protocolVersion: number | null;
  pool: MainnetPoolVerification;
  oracles: MainnetOracleStatus;
  accounts: MainnetShadowAccountDecision[];
}

export function getMainnetConfig(): MainnetConfig {
  return networks.mainnet as unknown as MainnetConfig;
}

async function rpcJsonCall<T>(rpcUrl: string, method: string, params: unknown): Promise<T> {
  const resp = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!resp.ok) {
    throw new Error(`Mainnet RPC HTTP ${resp.status}`);
  }
  const payload = (await resp.json()) as { result?: T; error?: { message?: string } };
  if (payload.error || payload.result === undefined) {
    throw new Error(payload.error?.message ?? `Mainnet RPC error for ${method}`);
  }
  return payload.result;
}

async function simulateReadOnlyContractCall(
  rpcUrl: string,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid contract strkey: ${contractId}`);
  }
  // Minimal zero-sequence stub account strictly for read-only simulateTransaction
  const stubAccount = {
    accountId: () => READONLY_SOURCE_G,
    sequenceNumber: () => "0",
    incrementSequenceNumber: () => {},
  };
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(stubAccount as never, {
    fee: "100",
    networkPassphrase: MAINNET_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await rpcJsonCall<{ error?: string; results?: Array<{ xdr?: string }> }>(
    rpcUrl,
    "simulateTransaction",
    { transaction: tx.toXDR() },
  );
  if (sim.error || !sim.results?.[0]?.xdr) {
    throw new Error(sim.error ?? `Empty simulation result for ${contractId}.${method}`);
  }
  return scValToNative(xdr.ScVal.fromXDR(sim.results[0].xdr, "base64"));
}

export function evaluateMainnetShadowDecision(params: {
  account: string;
  poolStatus: number | null;
  oracleReady: boolean;
  collateralXlm7: bigint;
  debtUsdc7: bigint;
  xlmPrice14: bigint | null;
  usdcPrice14: bigint | null;
  cFactor7: bigint;
  lFactor7: bigint;
  triggerHf7?: bigint;
  targetHf7?: bigint;
  idleUsdcReserve7?: bigint;
  maxCostBps?: bigint;
  estCostBps?: bigint;
  collateralAssetsCount?: number;
  debtAssetsCount?: number;
}): MainnetShadowAccountDecision {
  const triggerHf7 = params.triggerHf7 ?? 11_500_000n;
  const targetHf7 = params.targetHf7 ?? 13_000_000n;
  const idleUsdc7 = params.idleUsdcReserve7 ?? 0n;
  const maxCostBps = params.maxCostBps ?? 200n;
  const estCostBps = params.estCostBps ?? 50n;

  const hasValidPrices =
    params.xlmPrice14 !== null &&
    params.usdcPrice14 !== null &&
    params.xlmPrice14 > 0n &&
    params.usdcPrice14 > 0n;

  const hf7 =
    params.debtUsdc7 > 0n && hasValidPrices
      ? computeHealthFactor7(
          params.collateralXlm7,
          params.xlmPrice14!,
          params.cFactor7,
          params.debtUsdc7,
          params.usdcPrice14!,
          params.lFactor7,
        )
      : null;

  if (params.poolStatus === null || params.poolStatus > 3) {
    return {
      account: params.account,
      collateralAssetsCount: params.collateralAssetsCount ?? (params.collateralXlm7 > 0n ? 1 : 0),
      debtAssetsCount: params.debtAssetsCount ?? (params.debtUsdc7 > 0n ? 1 : 0),
      collateralXlm7: params.collateralXlm7,
      debtUsdc7: params.debtUsdc7,
      hf7,
      poolStatus: params.poolStatus,
      oracleReady: params.oracleReady,
      wouldHaveDone: "HALT_POOL_FROZEN",
      stage1RepayUsdc7: 0n,
      stage2SellXlm7: 0n,
      reason: `Pool status unavailable or unsupported (${String(params.poolStatus)})`,
      readOnly: true,
      signed: false,
      submitted: false,
    };
  }

  if (!params.oracleReady || !hasValidPrices) {
    return {
      account: params.account,
      collateralAssetsCount: params.collateralAssetsCount ?? (params.collateralXlm7 > 0n ? 1 : 0),
      debtAssetsCount: params.debtAssetsCount ?? (params.debtUsdc7 > 0n ? 1 : 0),
      collateralXlm7: params.collateralXlm7,
      debtUsdc7: params.debtUsdc7,
      hf7,
      poolStatus: params.poolStatus,
      oracleReady: params.oracleReady,
      wouldHaveDone: "HALT_ORACLE_UNAVAILABLE",
      stage1RepayUsdc7: 0n,
      stage2SellXlm7: 0n,
      reason: "Dual-oracle gate unavailable or unverified on Mainnet — shadow mode halts without acting",
      readOnly: true,
      signed: false,
      submitted: false,
    };
  }

  if (hf7 === null || hf7 > triggerHf7 + 600_000n) {
    return {
      account: params.account,
      collateralAssetsCount: params.collateralAssetsCount ?? (params.collateralXlm7 > 0n ? 1 : 0),
      debtAssetsCount: params.debtAssetsCount ?? (params.debtUsdc7 > 0n ? 1 : 0),
      collateralXlm7: params.collateralXlm7,
      debtUsdc7: params.debtUsdc7,
      hf7,
      poolStatus: params.poolStatus,
      oracleReady: params.oracleReady,
      wouldHaveDone: "WATCH",
      stage1RepayUsdc7: 0n,
      stage2SellXlm7: 0n,
      reason: hf7 === null ? "No debt position" : "HF above warning threshold",
      readOnly: true,
      signed: false,
      submitted: false,
    };
  }

  if (hf7 > triggerHf7) {
    return {
      account: params.account,
      collateralAssetsCount: params.collateralAssetsCount ?? (params.collateralXlm7 > 0n ? 1 : 0),
      debtAssetsCount: params.debtAssetsCount ?? (params.debtUsdc7 > 0n ? 1 : 0),
      collateralXlm7: params.collateralXlm7,
      debtUsdc7: params.debtUsdc7,
      hf7,
      poolStatus: params.poolStatus,
      oracleReady: params.oracleReady,
      wouldHaveDone: "WARN",
      stage1RepayUsdc7: 0n,
      stage2SellXlm7: 0n,
      reason: "HF inside early warning band",
      readOnly: true,
      signed: false,
      submitted: false,
    };
  }

  const stage1 = computeStage1Repay(
    params.collateralXlm7,
    params.xlmPrice14!,
    params.cFactor7,
    params.debtUsdc7,
    params.usdcPrice14!,
    params.lFactor7,
    targetHf7,
    idleUsdc7,
  );
  if (stage1 > 0n) {
    return {
      account: params.account,
      collateralAssetsCount: params.collateralAssetsCount ?? (params.collateralXlm7 > 0n ? 1 : 0),
      debtAssetsCount: params.debtAssetsCount ?? (params.debtUsdc7 > 0n ? 1 : 0),
      collateralXlm7: params.collateralXlm7,
      debtUsdc7: params.debtUsdc7,
      hf7,
      poolStatus: params.poolStatus,
      oracleReady: params.oracleReady,
      wouldHaveDone: "STAGE1_RESERVE_ONLY",
      stage1RepayUsdc7: stage1,
      stage2SellXlm7: 0n,
      reason: "Would repay debt using Reserve-First idle USDC (zero DEX swap)",
      readOnly: true,
      signed: false,
      submitted: false,
    };
  }

  const stage2 =
    estCostBps <= maxCostBps
      ? computeStage2Swap(
          params.collateralXlm7,
          params.xlmPrice14!,
          params.cFactor7,
          params.debtUsdc7,
          params.usdcPrice14!,
          params.lFactor7,
          targetHf7,
          estCostBps,
          maxCostBps,
        ).sellColU
      : 0n;

  const poolOnIce = params.poolStatus === 2 || params.poolStatus === 3;
  return {
    account: params.account,
    collateralAssetsCount: params.collateralAssetsCount ?? (params.collateralXlm7 > 0n ? 1 : 0),
    debtAssetsCount: params.debtAssetsCount ?? (params.debtUsdc7 > 0n ? 1 : 0),
    collateralXlm7: params.collateralXlm7,
    debtUsdc7: params.debtUsdc7,
    hf7,
    poolStatus: params.poolStatus,
    oracleReady: params.oracleReady,
    wouldHaveDone: poolOnIce ? "POOL_ON_ICE_MODE_B_READY" : "STAGE2_MODE_B",
    stage1RepayUsdc7: 0n,
    stage2SellXlm7: stage2,
    reason: poolOnIce
      ? `Blend pool status=${params.poolStatus} (On Ice): flash_loan blocked, Stage 2 Mode B unwind still applicable`
      : "Would unwind via Stage 2 Mode B iterative swap-and-repay",
    readOnly: true,
    signed: false,
    submitted: false,
  };
}

function toBigInt(val: unknown): bigint {
  if (typeof val === "bigint") return val;
  if (typeof val === "number") return BigInt(Math.trunc(val));
  if (typeof val === "string" && /^-?\d+$/.test(val)) return BigInt(val);
  return 0n;
}

export async function runMainnetReadOnlyShadowCheck(options?: {
  rpcUrl?: string;
  watchAccounts?: string[];
}): Promise<MainnetShadowReport> {
  const rpcUrl = options?.rpcUrl ?? DEFAULT_MAINNET_RPC;
  const cfg = getMainnetConfig();
  const latest = await rpcJsonCall<{ sequence: number; protocolVersion?: number }>(
    rpcUrl,
    "getLatestLedger",
    {},
  );

  const ledgerKeys: string[] = [];
  if (StrKey.isValidContract(cfg.blendV2_1.fixedPool)) {
    ledgerKeys.push(
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: Address.fromString(cfg.blendV2_1.fixedPool).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent(),
        }),
      ).toXDR("base64"),
    );
  }
  if (StrKey.isValidContract(cfg.blendV2_1.cometV1_1)) {
    ledgerKeys.push(
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: Address.fromString(cfg.blendV2_1.cometV1_1).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent(),
        }),
      ).toXDR("base64"),
    );
  }

  const entriesRes =
    ledgerKeys.length > 0
      ? await rpcJsonCall<{ entries?: Array<{ xdr: string }> }>(rpcUrl, "getLedgerEntries", {
          keys: ledgerKeys,
        })
      : { entries: [] };

  let poolExists = false;
  let poolName: string | null = null;
  let poolStatus: number | null = null;
  let poolOracle: string | null = null;
  let maxPositions: number | null = null;
  let cometExists = false;
  let cometSymbol: string | null = null;

  for (const entry of entriesRes.entries ?? []) {
    const cd = xdr.LedgerEntryData.fromXDR(entry.xdr, "base64").contractData();
    const addr = Address.fromScAddress(cd.contract()).toString();
    const inst = cd.val().instance();
    if (addr === cfg.blendV2_1.fixedPool) {
      poolExists = true;
      for (const kv of inst.storage() ?? []) {
        const keyStr = (() => {
          try {
            return String(scValToNative(kv.key()));
          } catch {
            return "";
          }
        })();
        if (keyStr === "Name") poolName = String(scValToNative(kv.val()));
        if (keyStr === "Config") {
          const pc = scValToNative(kv.val()) as Record<string, unknown>;
          poolStatus = Number(pc.status ?? null);
          poolOracle = pc.oracle ? String(pc.oracle) : null;
          maxPositions = pc.max_positions !== undefined ? Number(pc.max_positions) : null;
        }
      }
    } else if (addr === cfg.blendV2_1.cometV1_1) {
      cometExists = true;
      for (const kv of inst.storage() ?? []) {
        const keyStr = (() => {
          try {
            return String(scValToNative(kv.key()));
          } catch {
            return "";
          }
        })();
        if (keyStr === "METADATA") {
          const meta = scValToNative(kv.val()) as Record<string, unknown>;
          cometSymbol = meta.symbol ? String(meta.symbol) : null;
        }
      }
    }
  }

  let reserves: string[] = [];
  if (poolExists) {
    const list = await simulateReadOnlyContractCall(rpcUrl, cfg.blendV2_1.fixedPool, "get_reserve_list")
      .catch(() => []);
    if (Array.isArray(list)) reserves = list.map(String);
  }

  let cometTotalSupply7: bigint | null = null;
  if (cometExists) {
    const supply = await simulateReadOnlyContractCall(rpcUrl, cfg.blendV2_1.cometV1_1, "get_total_supply")
      .catch(() => null);
    if (supply !== null) cometTotalSupply7 = toBigInt(supply);
  }

  // Read Reflector CEX/DEX (verified) and validate RedStone strkey without throwing or guessing
  const encodeOther = (sym: string) =>
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(sym)]);

  let reflectorXlm14: bigint | null = null;
  let reflectorUsdc14: bigint | null = null;
  let reflectorTsSecs: number | null = null;
  if (StrKey.isValidContract(cfg.oracles.reflectorExternalCexDex)) {
    const [refDec, refXlm, refUsdc] = await Promise.all([
      simulateReadOnlyContractCall(rpcUrl, cfg.oracles.reflectorExternalCexDex, "decimals").catch(() => null),
      simulateReadOnlyContractCall(rpcUrl, cfg.oracles.reflectorExternalCexDex, "lastprice", [
        encodeOther("XLM"),
      ]).catch(() => null),
      simulateReadOnlyContractCall(rpcUrl, cfg.oracles.reflectorExternalCexDex, "lastprice", [
        encodeOther("USDC"),
      ]).catch(() => null),
    ]);
    const dec = refDec !== null ? Number(refDec) : null;
    if (dec !== null && refXlm && typeof refXlm === "object") {
      const r = refXlm as { price?: unknown; timestamp?: unknown };
      if (r.price !== undefined && r.timestamp !== undefined) {
        reflectorXlm14 = normalizePrice(toBigInt(r.price), dec);
        reflectorTsSecs = normalizeTimestamp(toBigInt(r.timestamp));
      }
    }
    if (dec !== null && refUsdc && typeof refUsdc === "object") {
      const r = refUsdc as { price?: unknown };
      if (r.price !== undefined) reflectorUsdc14 = normalizePrice(toBigInt(r.price), dec);
    }
  }

  const redstoneValidStrkey = StrKey.isValidContract(cfg.oracles.redstoneSep40);
  let redstoneStatus: MainnetOracleStatus["redstoneStatus"] = redstoneValidStrkey
    ? "UNAVAILABLE"
    : "UNVERIFIED_INVALID_STRKEY";
  if (redstoneValidStrkey && reserves[0]) {
    const secRead = await simulateReadOnlyContractCall(rpcUrl, cfg.oracles.redstoneSep40, "lastprice", [
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), Address.fromString(reserves[0]).toScVal()]),
    ]).catch(() => null);
    if (secRead) redstoneStatus = "OK";
  }

  let poolOracleXlm14: bigint | null = null;
  if (poolOracle && StrKey.isValidContract(poolOracle) && reserves[0]) {
    const [poDec, poXlm] = await Promise.all([
      simulateReadOnlyContractCall(rpcUrl, poolOracle, "decimals").catch(() => null),
      simulateReadOnlyContractCall(rpcUrl, poolOracle, "lastprice", [
        xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), Address.fromString(reserves[0]).toScVal()]),
      ]).catch(() => null),
    ]);
    const dec = poDec !== null ? Number(poDec) : null;
    if (dec !== null && poXlm && typeof poXlm === "object") {
      const r = poXlm as { price?: unknown };
      if (r.price !== undefined) poolOracleXlm14 = normalizePrice(toBigInt(r.price), dec);
    }
  }

  const dualOracleReadyForExec =
    reflectorXlm14 !== null && reflectorUsdc14 !== null && redstoneStatus === "OK";

  const reserve0Asset = reserves[0] ?? null;
  const reserve1Asset = reserves[1] ?? null;
  const [r0Raw, r1Raw] =
    poolExists && reserve0Asset && reserve1Asset
      ? await Promise.all([
          simulateReadOnlyContractCall(rpcUrl, cfg.blendV2_1.fixedPool, "get_reserve", [
            nativeToScVal(Address.fromString(reserve0Asset)),
          ]).catch(() => null),
          simulateReadOnlyContractCall(rpcUrl, cfg.blendV2_1.fixedPool, "get_reserve", [
            nativeToScVal(Address.fromString(reserve1Asset)),
          ]).catch(() => null),
        ])
      : [null, null];

  const extractReserve = (raw: unknown) => {
    const obj = (raw ?? {}) as {
      config?: { c_factor?: unknown; l_factor?: unknown };
      data?: { b_rate?: unknown; d_rate?: unknown };
    };
    return {
      cFactor7: toBigInt(obj.config?.c_factor ?? 7_500_000n),
      lFactor7: toBigInt(obj.config?.l_factor ?? 9_500_000n),
      bRate12: toBigInt(obj.data?.b_rate ?? SCALAR_12),
      dRate12: toBigInt(obj.data?.d_rate ?? SCALAR_12),
    };
  };
  const r0 = extractReserve(r0Raw);
  const r1 = extractReserve(r1Raw);

  const accounts: MainnetShadowAccountDecision[] = [];
  for (const acct of options?.watchAccounts ?? []) {
    if (!StrKey.isValidEd25519PublicKey(acct) && !StrKey.isValidContract(acct)) continue;
    const pos = poolExists
      ? ((await simulateReadOnlyContractCall(rpcUrl, cfg.blendV2_1.fixedPool, "get_positions", [
          nativeToScVal(Address.fromString(acct)),
        ]).catch(() => null)) as {
          collateral?: Map<unknown, unknown> | Record<string, unknown>;
          liabilities?: Map<unknown, unknown> | Record<string, unknown>;
        } | null)
      : null;

    const readMapEntry = (m: unknown, idx: number): bigint => {
      if (!m) return 0n;
      if (m instanceof Map) return toBigInt(m.get(idx) ?? m.get(String(idx)) ?? 0n);
      const rec = m as Record<string, unknown>;
      return toBigInt(rec[String(idx)] ?? 0n);
    };
    const countMapKeys = (m: unknown): number => {
      if (!m) return 0;
      if (m instanceof Map) return m.size;
      return Object.keys(m as Record<string, unknown>).length;
    };

    const bTokens0 = readMapEntry(pos?.collateral, 0);
    const dTokens1 = readMapEntry(pos?.liabilities, 1);
    const col0Underlying = (bTokens0 * r0.bRate12) / SCALAR_12;
    const debt1Underlying = (dTokens1 * r1.dRate12) / SCALAR_12;
    const xlmPrice14 = reflectorXlm14 ?? poolOracleXlm14;
    const usdcPrice14 = reflectorUsdc14 ?? 100_000_000_000_000n;

    accounts.push(
      evaluateMainnetShadowDecision({
        account: acct,
        poolStatus,
        oracleReady: dualOracleReadyForExec,
        collateralXlm7: col0Underlying,
        debtUsdc7: debt1Underlying,
        xlmPrice14,
        usdcPrice14,
        cFactor7: r0.cFactor7,
        lFactor7: r1.lFactor7,
        collateralAssetsCount: countMapKeys(pos?.collateral),
        debtAssetsCount: countMapKeys(pos?.liabilities),
        idleUsdcReserve7: 0n,
      }),
    );
  }

  return {
    network: "mainnet",
    readOnly: true,
    signingDisabled: true,
    rpcUrl,
    latestLedger: latest.sequence,
    protocolVersion: latest.protocolVersion ?? null,
    pool: {
      poolId: cfg.blendV2_1.fixedPool,
      poolExists,
      poolName,
      poolStatus,
      poolOracle,
      maxPositions,
      reserves,
      cometId: cfg.blendV2_1.cometV1_1,
      cometExists,
      cometSymbol,
      cometTotalSupply7,
    },
    oracles: {
      reflectorId: cfg.oracles.reflectorExternalCexDex,
      reflectorXlm14,
      reflectorUsdc14,
      reflectorTsSecs,
      redstoneId: cfg.oracles.redstoneSep40,
      redstoneValidStrkey,
      redstoneStatus,
      poolOracleId: poolOracle,
      poolOracleXlm14,
      dualOracleReadyForExec,
    },
    accounts,
  };
}

export function formatMainnetShadowLine(d: MainnetShadowAccountDecision): string {
  const hf = d.hf7 !== null ? (Number(d.hf7) / Number(SCALAR_7)).toFixed(3) : "INF";
  return `[MAINNET-SHADOW READ-ONLY] account=${d.account} hf=${hf} poolStatus=${String(d.poolStatus)} oracleReady=${String(d.oracleReady)} wouldHaveDone=${d.wouldHaveDone} stage1=${d.stage1RepayUsdc7.toString()} stage2=${d.stage2SellXlm7.toString()} signed=false`;
}
