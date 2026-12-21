import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import networks from "../../math-vectors/networks.json" with { type: "json" };
import { computeAuthDigestV08, fromBase64Url, packWebAuthnSigData } from "./auth.js";
import {
  SCALAR_12,
  SCALAR_7,
  checkOracleBand,
  computeHealthFactor7,
  downscalePrice14To,
  mulDivCeil,
  mulDivFloor,
  normalizePrice,
  normalizeTimestamp,
} from "./math.js";
import { BrowserWebAuthnAdapter, buildWebAuthnKeyData } from "./passkey.js";

export const TESTNET_WETH = "CAZAQB3D7KSLSNOSQKYD2V4JP5V2Y3B4RDJZRLBFCCIXDCTE3WHSY3UE";
export const TESTNET_WBTC = "CAP5AMC2OHNVREO66DFIN6DHJMPOBAJ2KCDDIMFBR7WWJH5RZBFM3UEI";
export const SIM_NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const SDF_RELAYER_PROXY = "https://smart-account-relayer-proxy.sdf-ecosystem.workers.dev";

export interface TestnetConfig {
  networkPassphrase: string;
  sorobanRpc: string;
  horizon: string;
  friendbot: string;
  ozSmartAccountV080: {
    wasmHash: string;
    webauthnVerifier: string;
    ed25519Verifier: string;
  };
  blendV2: {
    pool: string;
    factory: string;
    backstop: string;
    mockOracle: string;
    blndToken: string;
  };
  tokens: {
    xlmSac: string;
    kusdc?: string;
    blendUsdc: string;
    circleUsdc: string;
    weth?: string;
    wbtc?: string;
  };
  oracles: {
    reflectorExternalCexDex: string;
    redstoneMultiFeedAdapter: string;
    chainlinkProxy?: string;
  };
  soroswap: {
    router: string;
    factory: string;
    aggregatorV3: string;
    pairs: {
      xlmBlendUsdc: string;
      xlmCircleUsdc?: string;
      xlmKusdc?: string;
    };
  };
  kyroos: {
    redstoneSep40Adapter: string;
    dualOracleGuard: string;
    swapAdapter: string;
    kyroosPolicy: string;
    kyroosProtector: string;
    keeperPublicKey: string;
    simulationOracle?: string;
    simulationOracleA?: string;
    simulationOracleB?: string;
    simulationDualOracleGuard?: string;
    simulationPool?: string;
    simulationSwapAdapter?: string;
    simulationKyroosPolicy?: string;
    simulationKyroosProtector?: string;
  };
}

export function getTestnetConfig(): TestnetConfig {
  return networks.testnet as unknown as TestnetConfig;
}

export interface KyroosAccountParamsInput {
  protector: string;
  blendPool: string;
  swapAdapter: string;
  collateralAsset: string;
  debtAsset: string;
  triggerHf7: bigint;
  targetHf7: bigint;
  maxCostBps: bigint;
  maxRepayPerAction: bigint;
  dailyCap: bigint;
  cooldownLedgers: number;
}

export interface ProtectParamsInput {
  actionId32: Uint8Array;
  contextRuleId: number;
  maxRounds: number;
  estCostBps: bigint;
  stage1Hint7?: bigint;
  stage2SellHint7?: bigint;
  swapDeadline?: bigint;
}

export interface BlendRequestInput {
  address: string;
  amount7: bigint;
  requestType: 0 | 1 | 2 | 3 | 4 | 5;
}

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

function compareScValKeys(a: xdr.ScVal, b: xdr.ScVal): number {
  const ta = a.switch().value;
  const tb = b.switch().value;
  if (ta !== tb) return ta - tb;
  if (a.switch().name === "scvSymbol" && b.switch().name === "scvSymbol") {
    const sa = a.sym().toString();
    const sb = b.sym().toString();
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }
  return compareBytes(a.toXDR(), b.toXDR());
}

export function sortedScvMap(entries: Array<{ key: xdr.ScVal; val: xdr.ScVal }>): xdr.ScVal {
  const sorted = [...entries].sort((a, b) => compareScValKeys(a.key, b.key));
  return xdr.ScVal.scvMap(sorted.map((entry) => new xdr.ScMapEntry(entry)));
}

export function encodeSep40StellarAsset(assetId: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), Address.fromString(assetId).toScVal()]);
}

export function encodeSignerExternal(verifierAddress: string, keyData: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    Address.fromString(verifierAddress).toScVal(),
    xdr.ScVal.scvBytes(keyData),
  ]);
}

export function encodeSignerDelegated(accountAddress: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Delegated"), Address.fromString(accountAddress).toScVal()]);
}

export function encodeContextRuleTypeCallContract(contractAddress: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), Address.fromString(contractAddress).toScVal()]);
}

/**
 * Encodes `KyroosAccountParams` as a Soroban ScMap with alphabetically sorted keys.
 */
export function encodeKyroosAccountParams(p: KyroosAccountParamsInput): xdr.ScVal {
  return sortedScvMap([
    { key: xdr.ScVal.scvSymbol("blend_pool"), val: Address.fromString(p.blendPool).toScVal() },
    { key: xdr.ScVal.scvSymbol("collateral_asset"), val: Address.fromString(p.collateralAsset).toScVal() },
    { key: xdr.ScVal.scvSymbol("cooldown_ledgers"), val: xdr.ScVal.scvU32(p.cooldownLedgers) },
    { key: xdr.ScVal.scvSymbol("daily_cap"), val: nativeToScVal(p.dailyCap, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("debt_asset"), val: Address.fromString(p.debtAsset).toScVal() },
    { key: xdr.ScVal.scvSymbol("max_cost_bps"), val: nativeToScVal(p.maxCostBps, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("max_repay_per_action"), val: nativeToScVal(p.maxRepayPerAction, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("protector"), val: Address.fromString(p.protector).toScVal() },
    { key: xdr.ScVal.scvSymbol("swap_adapter"), val: Address.fromString(p.swapAdapter).toScVal() },
    { key: xdr.ScVal.scvSymbol("target_hf_7"), val: nativeToScVal(p.targetHf7, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("trigger_hf_7"), val: nativeToScVal(p.triggerHf7, { type: "i128" }) },
  ]);
}

export function encodeProtectParams(p: ProtectParamsInput): xdr.ScVal {
  if (p.actionId32.length !== 32) {
    throw new Error("actionId32 must be 32 bytes");
  }
  const swapDeadline = p.swapDeadline ?? BigInt(Math.floor(Date.now() / 1000) + 300);
  return sortedScvMap([
    { key: xdr.ScVal.scvSymbol("action_id"), val: xdr.ScVal.scvBytes(p.actionId32) },
    { key: xdr.ScVal.scvSymbol("context_rule_id"), val: xdr.ScVal.scvU32(p.contextRuleId) },
    { key: xdr.ScVal.scvSymbol("est_cost_bps"), val: nativeToScVal(p.estCostBps, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("max_rounds"), val: xdr.ScVal.scvU32(p.maxRounds) },
    { key: xdr.ScVal.scvSymbol("stage1_hint_7"), val: nativeToScVal(p.stage1Hint7 ?? 0n, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("stage2_sell_hint_7"), val: nativeToScVal(p.stage2SellHint7 ?? 0n, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("swap_deadline"), val: xdr.ScVal.scvU64(xdr.Uint64.fromString(swapDeadline.toString())) },
  ]);
}

export function encodeBlendRequests(requests: BlendRequestInput[]): xdr.ScVal {
  return xdr.ScVal.scvVec(
    requests.map((r) =>
      sortedScvMap([
        { key: xdr.ScVal.scvSymbol("address"), val: Address.fromString(r.address).toScVal() },
        { key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(r.amount7, { type: "i128" }) },
        { key: xdr.ScVal.scvSymbol("request_type"), val: xdr.ScVal.scvU32(r.requestType) },
      ]),
    ),
  );
}

/**
 * Encodes OZ `stellar-accounts v0.8.0` AuthPayload (`context_rule_ids`, `signers`).
 */
export function encodeAuthPayloadV08(
  contextRuleIds: number[],
  signers: Array<{ signer: xdr.ScVal; sigData: xdr.ScVal }>,
): xdr.ScVal {
  return sortedScvMap([
    {
      key: xdr.ScVal.scvSymbol("context_rule_ids"),
      val: xdr.ScVal.scvVec(contextRuleIds.map((id) => xdr.ScVal.scvU32(id))),
    },
    {
      key: xdr.ScVal.scvSymbol("signers"),
      val: sortedScvMap(signers.map((s) => ({ key: s.signer, val: s.sigData }))),
    },
  ]);
}

export interface LiveOraclePair {
  pRef14: bigint | null;
  pSec14: bigint | null;
  pMin14: bigint | null;
  pMax14: bigint | null;
  tsRef: bigint | null;
  tsSec: bigint | null;
  pRefSpot14: bigint | null;
  pSecSpot14: bigint | null;
  tsRefSpot: bigint | null;
  tsSecSpot: bigint | null;
  refAgeSecs: number | null;
  secAgeSecs: number | null;
}

export interface LiveBlendReserve {
  assetId: string;
  index: number;
  cFactor7: bigint;
  lFactor7: bigint;
  bRate12: bigint;
  dRate12: bigint;
  bSupply: bigint;
  dSupply: bigint;
}

export interface LivePolicyView {
  ruleId: number;
  protector: string;
  blendPool: string;
  swapAdapter: string;
  collateralAsset: string;
  debtAsset: string;
  triggerHf7: bigint;
  targetHf7: bigint;
  maxCostBps: bigint;
  maxRepayPerAction: bigint;
  dailyCap: bigint;
  cooldownLedgers: number;
  enabled: boolean;
  paused: boolean;
  lastActionLedger: number;
  dailyRepaid: bigint;
}

export type OracleStatusKind = "OK" | "HALT_DIVERGENCE" | "HALT_STALE" | "UNAVAILABLE";

export interface LiveTestnetSnapshot {
  ledgerSequence: number;
  poolStatus: number;
  oracleStatus: OracleStatusKind;
  oracleSpreadBps: number | null;
  oracleMaxDevBps: bigint;
  oracleMaxAgeSecs?: number | null;
  blendPoolOracleXlm14: bigint | null;
  blendPoolOracleUsdc14: bigint | null;
  blendPoolOracleSynced: boolean;
  xlmPrice: LiveOraclePair;
  usdcPrice: LiveOraclePair;
  xlmReserve: LiveBlendReserve;
  usdcReserve: LiveBlendReserve;
  accountAddress: string | null;
  accountKind: "smart-account" | "classic" | null;
  walletXlmBalance7: bigint;
  walletUsdcBalance7: bigint;
  collateralXlm7: bigint;
  debtUsdc7: bigint;
  hf7: bigint | null;
  protectorRuleId: number | null;
  policyState: LivePolicyView | null;
  fetchedAt: number;
}

export interface OnChainKyroosEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  kind: "PROTECTED" | "REFUSED" | "POLICY_INSTALLED" | "POLICY_COMMITTED" | "UNINSTALLED";
  smartAccount: string;
  hfBefore7?: bigint;
  hfAfter7?: bigint;
  stage1Repaid7?: bigint;
  stage2SwappedCol7?: bigint;
  stage2Repaid7?: bigint;
  reasonCode?: number;
  detail: string;
}

export interface PositionThresholdMetrics {
  liquidationXlmPrice14: bigint;
  triggerXlmPrice14: bigint;
  dropToLiquidationPct: number;
  dropToRescuePct: number;
  netEquityUsd: number;
  collateralUsd: number;
  debtUsd: number;
  maxSafeLtvPct: number;
  maxSafeLeverageX: number;
}

export function computePositionThresholds(input: {
  collateralXlm7: bigint;
  debtUsdc7: bigint;
  xlmPrice14: bigint;
  usdcPrice14: bigint;
  cFactor7: bigint;
  lFactor7: bigint;
  triggerHf7: bigint;
}): PositionThresholdMetrics {
  const colUsd = (Number(input.collateralXlm7) / 1e7) * (Number(input.xlmPrice14) / 1e14);
  const debtUsd = (Number(input.debtUsdc7) / 1e7) * (Number(input.usdcPrice14) / 1e14);
  const c = Number(input.cFactor7) / 1e7;
  const l = Number(input.lFactor7) / 1e7;
  const maxSafeLtvPct = c * l * 100;
  const trig = Number(input.triggerHf7) / 1e7;
  const maxSafeLtvAtTrigger = (c * l) / Math.max(trig, 1.01);
  const maxSafeLeverageX = maxSafeLtvAtTrigger < 0.99 ? 1 / (1 - maxSafeLtvAtTrigger) : 1;

  let liquidationXlmPrice14 = 0n;
  let triggerXlmPrice14 = 0n;
  if (input.collateralXlm7 > 0n && input.debtUsdc7 > 0n && input.cFactor7 > 0n && input.lFactor7 > 0n) {
    // At HF = 1.0 (1e7): col * p_xlm * c = debt * p_usdc / l  =>  p_xlm = (debt * p_usdc * 1e7 * 1e7) / (col * c * l)
    const numBase = input.debtUsdc7 * input.usdcPrice14 * SCALAR_7 * SCALAR_7;
    const denomBase = input.collateralXlm7 * input.cFactor7 * input.lFactor7;
    if (denomBase > 0n) {
      liquidationXlmPrice14 = numBase / denomBase;
      triggerXlmPrice14 = (liquidationXlmPrice14 * input.triggerHf7) / SCALAR_7;
    }
  }

  const nowP = Number(input.xlmPrice14);
  const dropToLiq = nowP > 0 && liquidationXlmPrice14 > 0n
    ? Math.min(0, Math.max(-99, ((Number(liquidationXlmPrice14) - nowP) / nowP) * 100))
    : -100;
  const dropToRescue = nowP > 0 && triggerXlmPrice14 > 0n
    ? Math.min(0, ((Number(triggerXlmPrice14) - nowP) / nowP) * 100)
    : -100;

  return {
    liquidationXlmPrice14,
    triggerXlmPrice14,
    dropToLiquidationPct: dropToLiq,
    dropToRescuePct: dropToRescue,
    netEquityUsd: Math.max(0, colUsd - debtUsd),
    collateralUsd: colUsd,
    debtUsd,
    maxSafeLtvPct,
    maxSafeLeverageX,
  };
}

export async function simulateRead(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
  networkPassphrase = Networks.TESTNET,
): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(SIM_NULL_ACCOUNT, "0"), {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errText = rpc.Api.isSimulationError(sim) ? sim.error : "Simulation failed";
    throw new Error(`${method} simulation failed: ${errText}`);
  }
  return sim.result?.retval ? scValToNative(sim.result.retval) : null;
}

function parseOraclePair(raw: Record<string, unknown>, nowSecs: number): LiveOraclePair {
  const pRef14 = BigInt(raw.p_ref_14 as bigint | string | number);
  const pSec14 = BigInt(raw.p_sec_14 as bigint | string | number);
  const pMin14 = BigInt(raw.p_min_14 as bigint | string | number);
  const pMax14 = BigInt(raw.p_max_14 as bigint | string | number);
  const tsRefNum = normalizeTimestamp(raw.ts_ref as bigint | string | number);
  const tsSecNum = normalizeTimestamp(raw.ts_sec as bigint | string | number);
  return {
    pRef14,
    pSec14,
    pMin14,
    pMax14,
    tsRef: BigInt(tsRefNum),
    tsSec: BigInt(tsSecNum),
    pRefSpot14: null,
    pSecSpot14: null,
    tsRefSpot: null,
    tsSecSpot: null,
    refAgeSecs: tsRefNum > 0 ? Math.max(0, nowSecs - tsRefNum) : null,
    secAgeSecs: tsSecNum > 0 ? Math.max(0, nowSecs - tsSecNum) : null,
  };
}

function computeTrimmedTwapBigInt(
  ticks: Array<{ price: bigint | number | string; timestamp: bigint | number | string }>,
  decimals: number,
  minTicks = 6,
): { price14: bigint; tsSecs: number } | null {
  if (!Array.isArray(ticks) || ticks.length < minTicks || ticks.length === 0) return null;
  const slice = ticks.slice(0, 16);
  const vals: bigint[] = [];
  let latestTs = 0;
  for (const item of slice) {
    try {
      const scaled = normalizePrice(item.price, decimals);
      const ts = normalizeTimestamp(item.timestamp);
      vals.push(scaled);
      if (ts > latestTs) latestTs = ts;
    } catch {
      return null;
    }
  }
  vals.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const trim = vals.length >= 6 ? 2 : vals.length >= 4 ? 1 : 0;
  const kept = vals.slice(trim, vals.length - trim);
  if (kept.length === 0) return null;
  const sum = kept.reduce((acc, v) => acc + v, 0n);
  return { price14: sum / BigInt(kept.length), tsSecs: latestTs };
}

function normalizeSep40Tick(
  raw: unknown,
  decimals: number | null,
): { price14: bigint; tsSecs: number } | null {
  if (!raw || typeof raw !== "object" || decimals === null) return null;
  const obj = raw as { price?: bigint | number | string; timestamp?: bigint | number | string };
  if (obj.price === undefined || obj.price === null || obj.timestamp === undefined || obj.timestamp === null) {
    return null;
  }
  try {
    return {
      price14: normalizePrice(obj.price, decimals),
      tsSecs: normalizeTimestamp(obj.timestamp),
    };
  } catch {
    return null;
  }
}

export function resolveOracleStatusFromPair(
  pair: Pick<LiveOraclePair, "pRef14" | "pSec14">,
  guardErrMessage?: string,
): OracleStatusKind {
  if (pair.pRef14 === null || pair.pSec14 === null || pair.pRef14 <= 0n || pair.pSec14 <= 0n) {
    return "UNAVAILABLE";
  }
  if (!guardErrMessage) return "OK";
  if (guardErrMessage.includes("#1105")) return "HALT_DIVERGENCE";
  if (guardErrMessage.includes("#1103")) return "UNAVAILABLE";
  return "HALT_STALE";
}

function parseReserve(assetId: string, raw: Record<string, unknown>): LiveBlendReserve {
  const cfg = raw.config as Record<string, unknown>;
  const data = raw.data as Record<string, unknown>;
  return {
    assetId,
    index: Number(cfg.index),
    cFactor7: BigInt(cfg.c_factor as bigint | string | number),
    lFactor7: BigInt(cfg.l_factor as bigint | string | number),
    bRate12: BigInt(data.b_rate as bigint | string | number),
    dRate12: BigInt(data.d_rate as bigint | string | number),
    bSupply: BigInt(data.b_supply as bigint | string | number),
    dSupply: BigInt(data.d_supply as bigint | string | number),
  };
}

async function fetchLatestLedgerSeq(rpcUrl: string): Promise<number> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger", params: {} }),
  });
  if (!res.ok) throw new Error(`getLatestLedger HTTP ${res.status}`);
  const data = (await res.json()) as { result?: { sequence?: number } };
  const sequence = data.result?.sequence;
  if (!sequence || !Number.isSafeInteger(sequence) || sequence < 1) throw new Error("Latest ledger unavailable");
  return sequence;
}

function reflectorAsset(symbol: "XLM" | "USDC"): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);
}

function guardBand(raw: unknown): bigint {
  const band = (raw as { max_dev_bps?: unknown } | null)?.max_dev_bps;
  if (typeof band !== "bigint" || band < 0n) throw new Error("Guard configuration unavailable");
  return band;
}

function tokenBalance(raw: unknown): bigint {
  if (typeof raw !== "bigint" || raw < 0n) throw new Error("Token balance unavailable");
  return raw;
}

async function readBlendUsdcBalance(server: rpc.Server, account: string): Promise<unknown> {
  try {
    return await simulateRead(server, getTestnetConfig().tokens.blendUsdc, "balance", [
      Address.fromString(account).toScVal(),
    ]);
  } catch (err) {
    // Stellar Asset Contract error 13 means this classic account has no trustline.
    // It cannot hold this asset. Never turn an RPC failure or a custom token error into zero.
    if (account.startsWith("G") && err instanceof Error && /Error\(Contract, #13\)/.test(err.message)) {
      return 0n;
    }
    throw err;
  }
}

async function fetchDiagnosticOraclePair(
  server: rpc.Server,
  cfg: TestnetConfig,
  symbol: "XLM" | "USDC",
  assetId: string,
  refDecimals: number | null,
  secDecimals: number | null,
  nowSecs: number,
  primaryOracleId?: string,
  secondaryOracleId?: string,
  useStellarForPrimary = false,
): Promise<LiveOraclePair> {
  const otherArg = reflectorAsset(symbol);
  const stellarArg = encodeSep40StellarAsset(assetId);
  const primaryArg = useStellarForPrimary ? stellarArg : otherArg;
  const primaryId = primaryOracleId ?? cfg.oracles.reflectorExternalCexDex;
  const secondaryId = secondaryOracleId ?? cfg.kyroos.redstoneSep40Adapter;
  const [refPricesRaw, secPricesRaw, refSpotRaw, secSpotRaw] = await Promise.all([
    simulateRead(server, primaryId, "prices", [
      primaryArg,
      nativeToScVal(6, { type: "u32" }),
    ]).catch(() => null),
    simulateRead(server, secondaryId, "prices", [
      stellarArg,
      nativeToScVal(6, { type: "u32" }),
    ]).catch(() => null),
    simulateRead(server, primaryId, "lastprice", [primaryArg]).catch(() => null),
    simulateRead(server, secondaryId, "lastprice", [stellarArg]).catch(() => null),
  ]);

  const refSpot = normalizeSep40Tick(refSpotRaw, refDecimals);
  const secSpot = normalizeSep40Tick(secSpotRaw, secDecimals);

  const refTwap =
    refDecimals !== null && Array.isArray(refPricesRaw)
      ? computeTrimmedTwapBigInt(refPricesRaw as Array<{ price: bigint; timestamp: bigint }>, refDecimals, 6)
      : null;
  const secTwap =
    secDecimals !== null && Array.isArray(secPricesRaw)
      ? computeTrimmedTwapBigInt(secPricesRaw as Array<{ price: bigint; timestamp: bigint }>, secDecimals, 6)
      : null;

  const pRef14 = refTwap?.price14 ?? refSpot?.price14 ?? null;
  const pSec14 = secTwap?.price14 ?? secSpot?.price14 ?? null;
  const tsRefNum = refTwap?.tsSecs ?? refSpot?.tsSecs ?? null;
  const tsSecNum = secTwap?.tsSecs ?? secSpot?.tsSecs ?? null;
  const pMin14 = pRef14 !== null && pSec14 !== null ? (pRef14 < pSec14 ? pRef14 : pSec14) : null;
  const pMax14 = pRef14 !== null && pSec14 !== null ? (pRef14 > pSec14 ? pRef14 : pSec14) : null;

  return {
    pRef14,
    pSec14,
    pMin14,
    pMax14,
    tsRef: tsRefNum !== null ? BigInt(tsRefNum) : null,
    tsSec: tsSecNum !== null ? BigInt(tsSecNum) : null,
    pRefSpot14: refSpot?.price14 ?? null,
    pSecSpot14: secSpot?.price14 ?? null,
    tsRefSpot: refSpot ? BigInt(refSpot.tsSecs) : null,
    tsSecSpot: secSpot ? BigInt(secSpot.tsSecs) : null,
    refAgeSecs: tsRefNum !== null && tsRefNum > 0 ? Math.max(0, nowSecs - tsRefNum) : null,
    secAgeSecs: tsSecNum !== null && tsSecNum > 0 ? Math.max(0, nowSecs - tsSecNum) : null,
  };
}

export async function fetchLiveTestnetSnapshot(
  accountAddress: string | null = null,
  rpcUrlOverride?: string,
  options?: { simulationMode?: boolean },
): Promise<LiveTestnetSnapshot> {
  const read = await createTestnetRoundReader(rpcUrlOverride, options);
  return read(accountAddress);
}

/** A single pinned RPC and market read. Discard after the current keeper round. */
export async function createTestnetRoundReader(
  rpcUrlOverride?: string,
  options?: { simulationMode?: boolean },
): Promise<(address: string | null) => Promise<LiveTestnetSnapshot>> {
  const cfg = getTestnetConfig();
  const rpcUrl = rpcUrlOverride ?? cfg.sorobanRpc;
  const server = new rpc.Server(rpcUrl);
  const ledgerSequence = await fetchLatestLedgerSeq(rpcUrl);
  const nowSecs = Math.floor(Date.now() / 1000);
  const simulationMode = options?.simulationMode ?? false;

  const guardId =
    simulationMode && cfg.kyroos.simulationDualOracleGuard
      ? cfg.kyroos.simulationDualOracleGuard
      : cfg.kyroos.dualOracleGuard;
  const poolId = simulationMode && cfg.kyroos.simulationPool ? cfg.kyroos.simulationPool : cfg.blendV2.pool;
  const debtTokenId = simulationMode && cfg.tokens.kusdc ? cfg.tokens.kusdc : cfg.tokens.blendUsdc;
  const primaryOracleId =
    simulationMode && cfg.kyroos.simulationOracleA ? cfg.kyroos.simulationOracleA : cfg.oracles.reflectorExternalCexDex;
  const secondaryOracleId =
    simulationMode && cfg.kyroos.simulationOracleB ? cfg.kyroos.simulationOracleB : cfg.kyroos.redstoneSep40Adapter;
  const policyId =
    simulationMode && cfg.kyroos.simulationKyroosPolicy ? cfg.kyroos.simulationKyroosPolicy : cfg.kyroos.kyroosPolicy;
  const protectorId =
    simulationMode && cfg.kyroos.simulationKyroosProtector
      ? cfg.kyroos.simulationKyroosProtector
      : cfg.kyroos.kyroosProtector;
  const poolOracleId =
    simulationMode && cfg.kyroos.simulationOracleA ? cfg.kyroos.simulationOracleA : cfg.blendV2.mockOracle;

  const [
    guardCfgRaw,
    xlmPriceRes,
    usdcPriceRes,
    refDecRaw,
    secDecRaw,
    mockDecRaw,
    blendXlmMockRaw,
    blendUsdcMockRaw,
    xlmResRaw,
    usdcResRaw,
    poolCfgRaw,
  ] = await Promise.all([
    simulateRead(server, guardId, "get_config", []),
    simulateRead(server, guardId, "validate_price", [
      encodeSep40StellarAsset(cfg.tokens.xlmSac),
    ]).catch((e: Error) => e),
    simulateRead(server, guardId, "validate_price", [
      encodeSep40StellarAsset(debtTokenId),
    ]).catch((e: Error) => e),
    simulateRead(server, primaryOracleId, "decimals", []).catch(() => null),
    simulateRead(server, secondaryOracleId, "decimals", []).catch(() => null),
    simulateRead(server, poolOracleId, "decimals", []).catch(() => null),
    simulateRead(server, poolOracleId, "lastprice", [
      encodeSep40StellarAsset(cfg.tokens.xlmSac),
    ]).catch(() => null),
    simulateRead(server, poolOracleId, "lastprice", [
      encodeSep40StellarAsset(debtTokenId),
    ]).catch(() => null),
    simulateRead(server, poolId, "get_reserve", [
      Address.fromString(cfg.tokens.xlmSac).toScVal(),
    ]),
    simulateRead(server, poolId, "get_reserve", [
      Address.fromString(debtTokenId).toScVal(),
    ]),
    simulateRead(server, poolId, "get_config", []),
  ]);

  const refDecimals = refDecRaw !== null ? Number(refDecRaw) : null;
  const secDecimals = secDecRaw !== null ? Number(secDecRaw) : null;
  const mockDecimals = mockDecRaw !== null ? Number(mockDecRaw) : null;
  const oracleMaxDevBps = guardBand(guardCfgRaw);
  const ageLimit = Number((guardCfgRaw as { max_age_secs?: unknown } | null)?.max_age_secs);
  const poolStatus = (poolCfgRaw as { status?: number } | null)?.status;
  if (typeof poolStatus !== "number" || !Number.isSafeInteger(poolStatus) || poolStatus < 0) {
    throw new Error("Pool status unavailable");
  }

  const [xlmDiag, usdcDiag] = await Promise.all([
    fetchDiagnosticOraclePair(
      server,
      cfg,
      "XLM",
      cfg.tokens.xlmSac,
      refDecimals,
      secDecimals,
      nowSecs,
      primaryOracleId,
      secondaryOracleId,
      simulationMode,
    ),
    fetchDiagnosticOraclePair(
      server,
      cfg,
      "USDC",
      debtTokenId,
      refDecimals,
      secDecimals,
      nowSecs,
      primaryOracleId,
      secondaryOracleId,
      simulationMode,
    ),
  ]);

  let oracleStatus: OracleStatusKind = "OK";
  let xlmPrice: LiveOraclePair;
  if (xlmPriceRes instanceof Error) {
    xlmPrice = xlmDiag;
    oracleStatus = resolveOracleStatusFromPair(xlmPrice, xlmPriceRes.message);
  } else {
    const validated = parseOraclePair(xlmPriceRes as Record<string, unknown>, nowSecs);
    xlmPrice = {
      ...validated,
      pRefSpot14: xlmDiag.pRefSpot14,
      pSecSpot14: xlmDiag.pSecSpot14,
      tsRefSpot: xlmDiag.tsRefSpot,
      tsSecSpot: xlmDiag.tsSecSpot,
    };
  }

  let usdcPrice: LiveOraclePair;
  if (usdcPriceRes instanceof Error) {
    usdcPrice = usdcDiag;
    const usdcStatus = resolveOracleStatusFromPair(usdcPrice, usdcPriceRes.message);
    if (oracleStatus === "OK") {
      oracleStatus = usdcStatus;
    } else if (usdcStatus === "UNAVAILABLE") {
      oracleStatus = "UNAVAILABLE";
    }
  } else {
    const validated = parseOraclePair(usdcPriceRes as Record<string, unknown>, nowSecs);
    usdcPrice = {
      ...validated,
      pRefSpot14: usdcDiag.pRefSpot14,
      pSecSpot14: usdcDiag.pSecSpot14,
      tsRefSpot: usdcDiag.tsRefSpot,
      tsSecSpot: usdcDiag.tsSecSpot,
    };
  }

  const blendPoolOracleXlm14 = normalizeSep40Tick(blendXlmMockRaw, mockDecimals)?.price14 ?? null;
  const blendPoolOracleUsdc14 = normalizeSep40Tick(blendUsdcMockRaw, mockDecimals)?.price14 ?? null;
  const blendPoolOracleSynced =
    blendPoolOracleXlm14 !== null &&
    xlmPrice.pMin14 !== null &&
    checkOracleBand(blendPoolOracleXlm14, xlmPrice.pMin14, 50n);

  const oracleSpreadBps =
    xlmPrice.pMin14 !== null && xlmPrice.pMax14 !== null && xlmPrice.pMin14 > 0n
      ? Number(((xlmPrice.pMax14 - xlmPrice.pMin14) * 10_000n) / xlmPrice.pMin14)
      : null;
  const xlmReserve = parseReserve(cfg.tokens.xlmSac, xlmResRaw as Record<string, unknown>);
  const usdcReserve = parseReserve(debtTokenId, usdcResRaw as Record<string, unknown>);

  const fetchedAt = nowSecs * 1000;
  return async function readAccount(accountAddress: string | null): Promise<LiveTestnetSnapshot> {
    if (Date.now() - fetchedAt > 30_000) throw new Error("Expired Testnet market read");
    let walletXlmBalance7 = 0n;
    let walletUsdcBalance7 = 0n;
    let collateralXlm7 = 0n;
    let debtUsdc7 = 0n;
    let hf7: bigint | null = null;
    let protectorRuleId: number | null = null;
    let policyState: LivePolicyView | null = null;
    const accountKind = accountAddress ? (accountAddress.startsWith("C") ? "smart-account" : "classic") : null;

    if (accountAddress) {
      const addrVal = Address.fromString(accountAddress).toScVal();
      const [xlmBalRaw, usdcBalRaw, posRaw, ruleRaw] = await Promise.all([
        simulateRead(server, cfg.tokens.xlmSac, "balance", [addrVal]),
        debtTokenId === cfg.tokens.blendUsdc
          ? readBlendUsdcBalance(server, accountAddress)
          : simulateRead(server, debtTokenId, "balance", [addrVal]),
        simulateRead(server, poolId, "get_positions", [addrVal]),
        accountAddress.startsWith("C")
          ? simulateRead(server, protectorId, "get_protector_rule", [addrVal]).catch(() => null)
          : Promise.resolve(null),
      ]);

      walletXlmBalance7 = tokenBalance(xlmBalRaw);
      walletUsdcBalance7 = tokenBalance(usdcBalRaw);

      if (!posRaw || typeof posRaw !== "object") throw new Error("Pool positions unavailable");
      const posObj = posRaw as {
        collateral?: Record<number | string, bigint | string | number>;
        liabilities?: Record<number | string, bigint | string | number>;
      };
      for (const balances of [posObj.collateral, posObj.liabilities]) {
        if (!balances || typeof balances !== "object" || Array.isArray(balances)) {
          throw new Error("Incomplete pool positions");
        }
      }
      const bTokens = BigInt(posObj.collateral?.[xlmReserve.index] ?? 0);
      const dTokens = BigInt(posObj.liabilities?.[usdcReserve.index] ?? 0);
      collateralXlm7 = bTokens > 0n ? mulDivFloor(bTokens, xlmReserve.bRate12, SCALAR_12) : 0n;
      debtUsdc7 = dTokens > 0n ? mulDivCeil(dTokens, usdcReserve.dRate12, SCALAR_12) : 0n;

      if (debtUsdc7 > 0n) {
        if (xlmPrice.pMin14 !== null && usdcPrice.pMax14 !== null) {
          hf7 = computeHealthFactor7(
            collateralXlm7,
            xlmPrice.pMin14,
            xlmReserve.cFactor7,
            debtUsdc7,
            usdcPrice.pMax14,
            usdcReserve.lFactor7,
          );
        } else {
          hf7 = null;
        }
      } else if (collateralXlm7 > 0n) {
        hf7 = 999_000_000n;
      }

      if (typeof ruleRaw === "number") {
        protectorRuleId = ruleRaw;
        const psRaw = (await simulateRead(server, policyId, "get_policy_state", [
          addrVal,
          xdr.ScVal.scvU32(protectorRuleId),
        ]).catch(() => null)) as { params?: Record<string, unknown>; runtime?: Record<string, unknown> } | null;

        if (psRaw?.params && psRaw?.runtime) {
          const p = psRaw.params;
          const r = psRaw.runtime;
          policyState = {
            ruleId: protectorRuleId,
            protector: String(p.protector),
            blendPool: String(p.blend_pool),
            swapAdapter: String(p.swap_adapter),
            collateralAsset: String(p.collateral_asset),
            debtAsset: String(p.debt_asset),
            triggerHf7: BigInt(p.trigger_hf_7 as bigint),
            targetHf7: BigInt(p.target_hf_7 as bigint),
            maxCostBps: BigInt(p.max_cost_bps as bigint),
            maxRepayPerAction: BigInt(p.max_repay_per_action as bigint),
            dailyCap: BigInt(p.daily_cap as bigint),
            cooldownLedgers: Number(p.cooldown_ledgers),
            enabled: Boolean(r.enabled),
            paused: Boolean(r.paused),
            lastActionLedger: Number(r.last_action_ledger),
            dailyRepaid: BigInt(r.daily_repaid as bigint),
          };
        }
      }
    }

    const elapsed = Date.now() - fetchedAt;
    if (elapsed > 30_000) throw new Error("Expired Testnet market read");
    const expired = [xlmPrice, usdcPrice].some(pair =>
      [pair.refAgeSecs, pair.secAgeSecs].some(age => age !== null && age + Math.floor(elapsed/1000) > ageLimit));
    return {
      ledgerSequence,
      poolStatus,
      oracleStatus: oracleStatus === "OK" && expired ? "HALT_STALE" : oracleStatus,
      oracleSpreadBps,
      oracleMaxDevBps,
      oracleMaxAgeSecs: Number.isSafeInteger(ageLimit) && ageLimit > 0 ? ageLimit : null,
      blendPoolOracleXlm14,
      blendPoolOracleUsdc14,
      blendPoolOracleSynced,
      xlmPrice,
      usdcPrice,
      xlmReserve,
      usdcReserve,
      accountAddress,
      accountKind,
      walletXlmBalance7,
      walletUsdcBalance7,
      collateralXlm7,
      debtUsdc7,
      hf7,
      protectorRuleId,
      policyState,
      fetchedAt,
    };
  };
}

export type OracleAssetSymbol = "XLM" | "USDC" | "kUSDC";

export type OracleRowStatus = "OK" | "DIVERGENCE" | "STALE" | "UNAVAILABLE";

export interface OracleTickEntry {
  tsSecs: number;
  price14: bigint;
}

export interface OracleAssetReport {
  primaryAgeSecs?: number | null;
  secondaryAgeSecs?: number | null;
  asset: OracleAssetSymbol;
  assetId: string;
  primarySourceName: string;
  secondarySourceName: string;
  primaryPrice14: bigint | null;
  secondaryPrice14: bigint | null;
  guardPrice14: bigint | null;
  blendPoolOracle14: bigint | null;
  simulationPoolOracle14: bigint | null;
  tertiarySourceName?: string | null;
  tertiaryPrice14?: bigint | null;
  tertiaryAgeSecs?: number | null;
  tertiaryRoundId?: string | null;
  tertiaryStatus?: OracleRowStatus | null;
  ageSecs: number | null;
  spreadBps: number | null;
  status: OracleRowStatus;
  errorDetail: string | null;
  primaryTicks: OracleTickEntry[];
  secondaryTicks: OracleTickEntry[];
}

export interface SimulationGuardStatusSummary {
  status: OracleRowStatus;
  ageSecs: number | null;
  spreadBps: number | null;
  guardPrice14: bigint | null;
  errorDetail: string | null;
}

export interface OracleHistorySnapshot {
  maxAgeSecs?: number | null;
  ledgerSequence: number;
  maxDevBps: bigint;
  assets: Record<OracleAssetSymbol, OracleAssetReport>;
  simulationGuardStatus: SimulationGuardStatusSummary;
  fetchedAt: number;
}

export async function fetchTokenBalancesAll7(
  accountAddress: string,
  rpcUrl?: string,
): Promise<{ xlm7: bigint; usdc7: bigint; kusdc7: bigint }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(rpcUrl ?? cfg.sorobanRpc);
  const addrVal = Address.fromString(accountAddress).toScVal();
  const [xlmRaw, usdcRaw, kusdcRaw] = await Promise.all([
    simulateRead(server, cfg.tokens.xlmSac, "balance", [addrVal]),
    readBlendUsdcBalance(server, accountAddress),
    cfg.tokens.kusdc
      ? simulateRead(server, cfg.tokens.kusdc, "balance", [addrVal])
      : Promise.resolve(0n),
  ]);
  return {
    xlm7: tokenBalance(xlmRaw),
    usdc7: tokenBalance(usdcRaw),
    kusdc7: tokenBalance(kusdcRaw),
  };
}

function normalizeSep40TicksArray(raw: unknown, decimals: number | null): OracleTickEntry[] {
  if (!Array.isArray(raw) || decimals === null) return [];
  const out: OracleTickEntry[] = [];
  for (const entry of raw) {
    const norm = normalizeSep40Tick(entry, decimals);
    if (norm && norm.tsSecs > 0 && norm.price14 > 0n) {
      out.push({ tsSecs: norm.tsSecs, price14: norm.price14 });
    }
  }
  out.sort((a, b) => a.tsSecs - b.tsSecs);
  return out;
}

function computeSpreadBpsBigInt(a14: bigint | null, b14: bigint | null): number | null {
  if (a14 === null || b14 === null || a14 <= 0n || b14 <= 0n) return null;
  const diff = a14 >= b14 ? a14 - b14 : b14 - a14;
  const minP = a14 < b14 ? a14 : b14;
  return Number((diff * 10_000n) / minP);
}

// Verified live on Stellar Testnet against networks.json testnet.oracles.chainlinkProxy (latest_round(data_id, 18)).
const CHAINLINK_TESTNET_USDC_USD_FEED_ID =
  "01a80ff216000332000000000000000000000000000000000000000000000000";

export function parseChainlinkRound18(
  raw: unknown,
  nowSecs: number,
): { price14: bigint; tsSecs: number; ageSecs: number; roundId: string | null } | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { answer?: unknown; timestamp?: unknown; round_id?: unknown };
  if (
    typeof obj.answer !== "bigint" &&
    typeof obj.answer !== "number" &&
    typeof obj.answer !== "string"
  ) {
    return null;
  }
  const answer18 = BigInt(obj.answer);
  if (answer18 <= 0n) return null;
  const price14 = answer18 / 10_000n;
  if (price14 <= 0n) return null;
  if (
    typeof obj.timestamp !== "bigint" &&
    typeof obj.timestamp !== "number" &&
    typeof obj.timestamp !== "string"
  ) {
    return null;
  }
  const rawTs = BigInt(obj.timestamp);
  const tsSecs = Number(rawTs > 10_000_000_000n ? rawTs / 1000n : rawTs);
  if (!Number.isSafeInteger(tsSecs) || tsSecs <= 0) return null;
  const roundId =
    obj.round_id !== undefined && obj.round_id !== null ? String(obj.round_id) : null;
  return { price14, tsSecs, ageSecs: Math.max(0, nowSecs - tsSecs), roundId };
}

export function classifyOracleReportStatus(input: {
  pA14: bigint | null;
  pB14: bigint | null;
  spreadBps: number | null;
  maxDevBps: bigint;
  guardErr: string | null;
}): OracleRowStatus {
  if (input.pA14 === null || input.pB14 === null || input.pA14 <= 0n || input.pB14 <= 0n) {
    return "UNAVAILABLE";
  }
  if (input.guardErr) {
    const low = input.guardErr.toLowerCase();
    if (
      low.includes("#1101") ||
      low.includes("#1102") ||
      low.includes("#1103") ||
      low.includes("#1104") ||
      low.includes("stale") ||
      low.includes("ticks")
    ) {
      return "STALE";
    }
    if (low.includes("#1105") || low.includes("div") || low.includes("spread")) {
      return "DIVERGENCE";
    }
  }
  if (input.spreadBps !== null && BigInt(input.spreadBps) > input.maxDevBps) {
    return "DIVERGENCE";
  }
  return input.guardErr ? "UNAVAILABLE" : "OK";
}

/**
 * Fetches live SEP-40 tick histories and guard/pool statuses for XLM, USDC, and kUSDC
 * strictly from Testnet contracts without inventing or interpolating fallback prices.
 */
export async function fetchOracleTickHistory(rpcUrlOverride?: string): Promise<OracleHistorySnapshot> {
  const cfg = getTestnetConfig();
  const rpcUrl = rpcUrlOverride ?? cfg.sorobanRpc;
  const server = new rpc.Server(rpcUrl);
  const nowSecs = Math.floor(Date.now() / 1000);

  const xlmArg = encodeSep40StellarAsset(cfg.tokens.xlmSac);
  const usdcArg = encodeSep40StellarAsset(cfg.tokens.blendUsdc);
  const kusdcId = cfg.tokens.kusdc ?? cfg.tokens.blendUsdc;
  const kusdcArg = encodeSep40StellarAsset(kusdcId);

  const [
    latestLedger,
    guardConfigRaw,
    refDecRaw,
    secDecRaw,
    blendDecRaw,
    simADecRaw,
    simBDecRaw,
    refXlmTicksRaw,
    secXlmTicksRaw,
    refUsdcTicksRaw,
    secUsdcTicksRaw,
    simAXlmTicksRaw,
    simBXlmTicksRaw,
    simAKusdcTicksRaw,
    simBKusdcTicksRaw,
    refXlmLastRaw,
    secXlmLastRaw,
    refUsdcLastRaw,
    secUsdcLastRaw,
    blendXlmLastRaw,
    blendUsdcLastRaw,
    simAXlmLastRaw,
    simAKusdcLastRaw,
    simBKusdcLastRaw,
    chainlinkUsdcRaw,
  ] = await Promise.all([
    fetchLatestLedgerSeq(rpcUrl),
    simulateRead(server, cfg.kyroos.dualOracleGuard, "get_config"),
    simulateRead(server, cfg.oracles.reflectorExternalCexDex, "decimals").catch(() => null),
    simulateRead(server, cfg.kyroos.redstoneSep40Adapter, "decimals").catch(() => null),
    simulateRead(server, cfg.blendV2.mockOracle, "decimals").catch(() => null),
    cfg.kyroos.simulationOracleA ? simulateRead(server, cfg.kyroos.simulationOracleA, "decimals").catch(() => null) : Promise.resolve(null),
    cfg.kyroos.simulationOracleB ? simulateRead(server, cfg.kyroos.simulationOracleB, "decimals").catch(() => null) : Promise.resolve(null),
    simulateRead(server, cfg.oracles.reflectorExternalCexDex, "prices", [reflectorAsset("XLM"), xdr.ScVal.scvU32(6)]).catch(() => null),
    simulateRead(server, cfg.kyroos.redstoneSep40Adapter, "prices", [xlmArg, xdr.ScVal.scvU32(6)]).catch(() => null),
    simulateRead(server, cfg.oracles.reflectorExternalCexDex, "prices", [reflectorAsset("USDC"), xdr.ScVal.scvU32(6)]).catch(() => null),
    simulateRead(server, cfg.kyroos.redstoneSep40Adapter, "prices", [usdcArg, xdr.ScVal.scvU32(6)]).catch(() => null),
    cfg.kyroos.simulationOracleA
      ? simulateRead(server, cfg.kyroos.simulationOracleA, "prices", [xlmArg, xdr.ScVal.scvU32(6)]).catch(() => null)
      : Promise.resolve(null),
    cfg.kyroos.simulationOracleB
      ? simulateRead(server, cfg.kyroos.simulationOracleB, "prices", [xlmArg, xdr.ScVal.scvU32(6)]).catch(() => null)
      : Promise.resolve(null),
    cfg.kyroos.simulationOracleA && cfg.tokens.kusdc
      ? simulateRead(server, cfg.kyroos.simulationOracleA, "prices", [kusdcArg, xdr.ScVal.scvU32(6)]).catch(() => null)
      : Promise.resolve(null),
    cfg.kyroos.simulationOracleB && cfg.tokens.kusdc
      ? simulateRead(server, cfg.kyroos.simulationOracleB, "prices", [kusdcArg, xdr.ScVal.scvU32(6)]).catch(() => null)
      : Promise.resolve(null),
    simulateRead(server, cfg.oracles.reflectorExternalCexDex, "lastprice", [reflectorAsset("XLM")]).catch(() => null),
    simulateRead(server, cfg.kyroos.redstoneSep40Adapter, "lastprice", [xlmArg]).catch(() => null),
    simulateRead(server, cfg.oracles.reflectorExternalCexDex, "lastprice", [reflectorAsset("USDC")]).catch(() => null),
    simulateRead(server, cfg.kyroos.redstoneSep40Adapter, "lastprice", [usdcArg]).catch(() => null),
    simulateRead(server, cfg.blendV2.mockOracle, "lastprice", [xlmArg]).catch(() => null),
    simulateRead(server, cfg.blendV2.mockOracle, "lastprice", [usdcArg]).catch(() => null),
    cfg.kyroos.simulationOracleA
      ? simulateRead(server, cfg.kyroos.simulationOracleA, "lastprice", [xlmArg]).catch(() => null)
      : Promise.resolve(null),
    cfg.kyroos.simulationOracleA && cfg.tokens.kusdc
      ? simulateRead(server, cfg.kyroos.simulationOracleA, "lastprice", [kusdcArg]).catch(() => null)
      : Promise.resolve(null),
    cfg.kyroos.simulationOracleB && cfg.tokens.kusdc
      ? simulateRead(server, cfg.kyroos.simulationOracleB, "lastprice", [kusdcArg]).catch(() => null)
      : Promise.resolve(null),
    cfg.oracles.chainlinkProxy
      ? simulateRead(server, cfg.oracles.chainlinkProxy, "latest_round", [
          xdr.ScVal.scvBytes(hexToBytes(CHAINLINK_TESTNET_USDC_USD_FEED_ID)),
          xdr.ScVal.scvU32(18),
        ]).catch(() => null)
      : Promise.resolve(null),
  ]);

  let guardXlmRes: Record<string, unknown> | null = null;
  let guardXlmErr: string | null = null;
  let guardUsdcRes: Record<string, unknown> | null = null;
  let guardUsdcErr: string | null = null;
  let guardKusdcRes: Record<string, unknown> | null = null;
  let guardKusdcErr: string | null = null;
  let simGuardXlmRes: Record<string, unknown> | null = null;
  let simGuardXlmErr: string | null = null;

  await Promise.all([
    simulateRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [xlmArg])
      .then((res) => {
        guardXlmRes = (res as Record<string, unknown>) ?? null;
      })
      .catch((err) => {
        guardXlmErr = err instanceof Error ? err.message : String(err);
      }),
    simulateRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [usdcArg])
      .then((res) => {
        guardUsdcRes = (res as Record<string, unknown>) ?? null;
      })
      .catch((err) => {
        guardUsdcErr = err instanceof Error ? err.message : String(err);
      }),
    cfg.kyroos.simulationDualOracleGuard && cfg.tokens.kusdc
      ? simulateRead(server, cfg.kyroos.simulationDualOracleGuard, "validate_price", [kusdcArg])
          .then((res) => {
            guardKusdcRes = (res as Record<string, unknown>) ?? null;
          })
          .catch((err) => {
            guardKusdcErr = err instanceof Error ? err.message : String(err);
          })
      : Promise.resolve().then(() => {
          guardKusdcErr = "Simulation guard not configured";
        }),
    cfg.kyroos.simulationDualOracleGuard
      ? simulateRead(server, cfg.kyroos.simulationDualOracleGuard, "validate_price", [xlmArg])
          .then((res) => {
            simGuardXlmRes = (res as Record<string, unknown>) ?? null;
          })
          .catch((err) => {
            simGuardXlmErr = err instanceof Error ? err.message : String(err);
          })
      : Promise.resolve().then(() => {
          simGuardXlmErr = "Simulation guard not configured";
        }),
  ]);

  const maxDevBps = guardBand(guardConfigRaw);
  const rawMaxAge = (guardConfigRaw as { max_age_secs?: unknown } | null)?.max_age_secs;
  const maxAgeSecs =
    typeof rawMaxAge === "bigint" || typeof rawMaxAge === "number" || typeof rawMaxAge === "string"
      ? Number(rawMaxAge)
      : null;
  const chainlinkUsdc = parseChainlinkRound18(chainlinkUsdcRaw, nowSecs);
  const chainlinkUsdcStatus: OracleRowStatus = !chainlinkUsdc
    ? "UNAVAILABLE"
    : maxAgeSecs !== null && chainlinkUsdc.ageSecs > maxAgeSecs
      ? "STALE"
      : "OK";
  const refDec = refDecRaw !== null ? Number(refDecRaw) : null;
  const secDec = secDecRaw !== null ? Number(secDecRaw) : null;
  const blendDec = blendDecRaw !== null ? Number(blendDecRaw) : null;
  const simADec = simADecRaw !== null ? Number(simADecRaw) : null;
  const simBDec = simBDecRaw !== null ? Number(simBDecRaw) : null;

  const refXlmLast = normalizeSep40Tick(refXlmLastRaw, refDec);
  const secXlmLast = normalizeSep40Tick(secXlmLastRaw, secDec);
  const refUsdcLast = normalizeSep40Tick(refUsdcLastRaw, refDec);
  const secUsdcLast = normalizeSep40Tick(secUsdcLastRaw, secDec);
  const blendXlmLast = normalizeSep40Tick(blendXlmLastRaw, blendDec);
  const blendUsdcLast = normalizeSep40Tick(blendUsdcLastRaw, blendDec);
  const simAXlmLast = normalizeSep40Tick(simAXlmLastRaw, simADec);
  const simAKusdcLast = normalizeSep40Tick(simAKusdcLastRaw, simADec);
  const simBKusdcLast = normalizeSep40Tick(simBKusdcLastRaw, simBDec);

  const gXlm = guardXlmRes ? parseOraclePair(guardXlmRes, nowSecs) : null;
  const gUsdc = guardUsdcRes ? parseOraclePair(guardUsdcRes, nowSecs) : null;
  const gKusdc = guardKusdcRes ? parseOraclePair(guardKusdcRes, nowSecs) : null;

  const xlmPrimTicks = normalizeSep40TicksArray(refXlmTicksRaw, refDec);
  const xlmSecTicks = normalizeSep40TicksArray(secXlmTicksRaw, secDec);
  const usdcPrimTicks = normalizeSep40TicksArray(refUsdcTicksRaw, refDec);
  const usdcSecTicks = normalizeSep40TicksArray(secUsdcTicksRaw, secDec);
  const simXlmTicksA = normalizeSep40TicksArray(simAXlmTicksRaw, simADec);
  const simXlmTicksB = normalizeSep40TicksArray(simBXlmTicksRaw, simBDec);
  const kusdcPrimTicks = normalizeSep40TicksArray(simAKusdcTicksRaw, simADec);
  const kusdcSecTicks = normalizeSep40TicksArray(simBKusdcTicksRaw, simBDec);

  const buildReport = (params: {
    asset: OracleAssetSymbol;
    assetId: string;
    primarySourceName: string;
    secondarySourceName: string;
    guardPair: LiveOraclePair | null;
    guardErr: string | null;
    primLast: { price14: bigint; tsSecs: number } | null;
    secLast: { price14: bigint; tsSecs: number } | null;
    blendPoolOracle14: bigint | null;
    simulationPoolOracle14: bigint | null;
    tertiarySourceName?: string | null;
    tertiaryPrice14?: bigint | null;
    tertiaryAgeSecs?: number | null;
    tertiaryRoundId?: string | null;
    tertiaryStatus?: OracleRowStatus | null;
    primaryTicks: OracleTickEntry[];
    secondaryTicks: OracleTickEntry[];
  }): OracleAssetReport => {
    const pPrim = params.guardPair?.pRef14 ?? params.primLast?.price14 ?? null;
    const pSec = params.guardPair?.pSec14 ?? params.secLast?.price14 ?? null;
    const guardPrice14 = params.guardPair?.pMin14 ?? null;
    const spreadBps = computeSpreadBpsBigInt(pPrim, pSec);
    const tsRef = params.guardPair ? Number(params.guardPair.tsRef ?? 0n) : (params.primLast?.tsSecs ?? 0);
    const tsSec = params.guardPair ? Number(params.guardPair.tsSec ?? 0n) : (params.secLast?.tsSecs ?? 0);
    const ageCandidates = [tsRef, tsSec].filter((v) => v > 0).map((ts) => Math.max(0, nowSecs - ts));
    const ageSecs = ageCandidates.length > 0 ? Math.max(...ageCandidates) : null;
    return {
      asset: params.asset,
      assetId: params.assetId,
      primarySourceName: params.primarySourceName,
      secondarySourceName: params.secondarySourceName,
      primaryAgeSecs: tsRef > 0 ? Math.max(0, nowSecs - tsRef) : null,
      secondaryAgeSecs: tsSec > 0 ? Math.max(0, nowSecs - tsSec) : null,
      primaryPrice14: pPrim,
      secondaryPrice14: pSec,
      guardPrice14,
      blendPoolOracle14: params.blendPoolOracle14,
      simulationPoolOracle14: params.simulationPoolOracle14,
      tertiarySourceName: params.tertiarySourceName ?? null,
      tertiaryPrice14: params.tertiaryPrice14 ?? null,
      tertiaryAgeSecs: params.tertiaryAgeSecs ?? null,
      tertiaryRoundId: params.tertiaryRoundId ?? null,
      tertiaryStatus: params.tertiaryStatus ?? null,
      ageSecs,
      spreadBps,
      status: !params.guardPair && !params.guardErr ? "UNAVAILABLE" : classifyOracleReportStatus({
        pA14: pPrim,
        pB14: pSec,
        spreadBps,
        maxDevBps,
        guardErr: params.guardErr,
      }),
      errorDetail: params.guardErr,
      primaryTicks: params.primaryTicks,
      secondaryTicks: params.secondaryTicks,
    };
  };

  const simGXlm = simGuardXlmRes ? parseOraclePair(simGuardXlmRes, nowSecs) : null;
  const simXlmReport = buildReport({
    asset: "XLM",
    assetId: cfg.tokens.xlmSac,
    primarySourceName: "SimOracleA (controlled)",
    secondarySourceName: "SimOracleB (controlled)",
    guardPair: simGXlm,
    guardErr: simGuardXlmErr,
    primLast: simAXlmLast,
    secLast: null,
    blendPoolOracle14: null,
    simulationPoolOracle14: simAXlmLast?.price14 ?? null,
    primaryTicks: simXlmTicksA,
    secondaryTicks: simXlmTicksB,
  });

  return {
    ledgerSequence: latestLedger,
    maxDevBps,
    maxAgeSecs,
    simulationGuardStatus: {
      status: simXlmReport.status,
      ageSecs: simXlmReport.ageSecs,
      spreadBps: simXlmReport.spreadBps,
      guardPrice14: simXlmReport.guardPrice14,
      errorDetail: simGuardXlmErr,
    },
    assets: {
      XLM: buildReport({
        asset: "XLM",
        assetId: cfg.tokens.xlmSac,
        primarySourceName: "Reflector CEX/DEX",
        secondarySourceName: "RedStone SEP-40",
        guardPair: gXlm,
        guardErr: guardXlmErr,
        primLast: refXlmLast,
        secLast: secXlmLast,
        blendPoolOracle14: blendXlmLast?.price14 ?? null,
        simulationPoolOracle14: simAXlmLast?.price14 ?? null,
        primaryTicks: xlmPrimTicks,
        secondaryTicks: xlmSecTicks,
      }),
      USDC: buildReport({
        asset: "USDC",
        assetId: cfg.tokens.blendUsdc,
        primarySourceName: "Reflector CEX/DEX",
        secondarySourceName: "RedStone SEP-40",
        guardPair: gUsdc,
        guardErr: guardUsdcErr,
        primLast: refUsdcLast,
        secLast: secUsdcLast,
        blendPoolOracle14: blendUsdcLast?.price14 ?? null,
        simulationPoolOracle14: null,
        tertiarySourceName: cfg.oracles.chainlinkProxy ? "Chainlink Proxy (read-only)" : null,
        tertiaryPrice14: chainlinkUsdc?.price14 ?? null,
        tertiaryAgeSecs: chainlinkUsdc?.ageSecs ?? null,
        tertiaryRoundId: chainlinkUsdc?.roundId ?? null,
        tertiaryStatus: chainlinkUsdcStatus,
        primaryTicks: usdcPrimTicks,
        secondaryTicks: usdcSecTicks,
      }),
      kUSDC: buildReport({
        asset: "kUSDC",
        assetId: kusdcId,
        primarySourceName: "SimOracleA (controlled prices)",
        secondarySourceName: "SimOracleB (controlled prices)",
        guardPair: gKusdc,
        guardErr: guardKusdcErr,
        primLast: simAKusdcLast,
        secLast: simBKusdcLast,
        blendPoolOracle14: null,
        simulationPoolOracle14: simAKusdcLast?.price14 ?? null,
        primaryTicks: kusdcPrimTicks,
        secondaryTicks: kusdcSecTicks,
      }),
    },
    fetchedAt: Date.now(),
  };
}

/**
 * Syncs Kyroos's own Testnet simulation oracle (`contracts/kyroos-demo-oracle`) to DualOracleGuard
 * `validate_price` (`p_min_14`, downscaled 14 -> targetDecimals via `downscalePrice14To`).
 * Fails closed: if DualOracleGuard returns an error, no price write transaction is sent.
 * Refuses to write to the shared Blend mockOracle (`CAZOKR...`).
 */
export async function syncTestnetSimulationOracle(
  input: {
    signerKeypair: Keypair;
    simulationOracleId?: string;
    rpcUrlOverride?: string;
  },
  deps?: {
    readGuardValidate?: (assetId: string) => Promise<{ p_min_14?: bigint | string | number } | null>;
    readDecimals?: (oracleId: string) => Promise<number>;
    submitSetPrices?: (oracleId: string, xlm7: bigint, usdc7: bigint) => Promise<string>;
  },
): Promise<{ txHash: string; xlmPrice7: bigint; usdcPrice7: bigint }> {
  const cfg = getTestnetConfig();
  const simulationOracleId =
    input.simulationOracleId ?? cfg.kyroos.simulationOracleA ?? cfg.kyroos.simulationOracle;
  if (!simulationOracleId) {
    throw new Error("Missing Testnet simulation oracle contract ID (kyroos.simulationOracle)");
  }
  if (simulationOracleId === cfg.blendV2.mockOracle) {
    throw new Error(`Refusing to write to shared Blend mockOracle (${cfg.blendV2.mockOracle})`);
  }

  const rpcUrl = input.rpcUrlOverride ?? cfg.sorobanRpc;
  const server = deps?.readGuardValidate && deps?.readDecimals && deps?.submitSetPrices ? null : new rpc.Server(rpcUrl);

  const readValidate =
    deps?.readGuardValidate ??
    (async (assetId: string) =>
      (await simulateRead(server!, cfg.kyroos.dualOracleGuard, "validate_price", [
        encodeSep40StellarAsset(assetId),
      ])) as { p_min_14?: bigint | string | number } | null);

  const readDecimals =
    deps?.readDecimals ??
    (async (oracleId: string) => Number((await simulateRead(server!, oracleId, "decimals", [])) ?? 7));

  // Fail closed: read DualOracleGuard validate_price directly; if either errors, do not write.
  const [xlmRaw, usdcRaw, targetDecimals] = await Promise.all([
    readValidate(cfg.tokens.xlmSac),
    readValidate(cfg.tokens.blendUsdc),
    readDecimals(simulationOracleId),
  ]);

  const xlmMin14 = BigInt(xlmRaw?.p_min_14 ?? 0);
  const usdcMin14 = BigInt(usdcRaw?.p_min_14 ?? 0);
  if (xlmMin14 <= 0n || usdcMin14 <= 0n) {
    throw new Error("DualOracleGuard returned non-positive p_min_14; halted simulation oracle sync");
  }

  const xlmPrice7 = downscalePrice14To(xlmMin14, targetDecimals);
  const usdcPrice7 = downscalePrice14To(usdcMin14, targetDecimals);

  if (deps?.submitSetPrices) {
    const txHash = await deps.submitSetPrices(simulationOracleId, xlmPrice7, usdcPrice7);
    return { txHash, xlmPrice7, usdcPrice7 };
  }

  const contract = new Contract(simulationOracleId);
  const account = await server!.getAccount(input.signerKeypair.publicKey());
  const built = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      contract.call(
        "set_prices",
        nativeToScVal(xlmPrice7, { type: "i128" }),
        nativeToScVal(usdcPrice7, { type: "i128" }),
      ),
    )
    .setTimeout(30)
    .build();
  const prepared = await server!.prepareTransaction(built);
  prepared.sign(input.signerKeypair);
  const sendRes = await server!.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`simulation-oracle.set_prices rejected: ${sendRes.status}`);
  }
  const txHash = sendRes.hash;
  for (let i = 0; i < 15; i += 1) {
    const polled = await server!.getTransaction(txHash);
    if (polled.status === "SUCCESS") {
      return { txHash, xlmPrice7, usdcPrice7 };
    }
    if (polled.status === "FAILED") {
      throw new Error(`simulation-oracle.set_prices failed: ${txHash}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { txHash, xlmPrice7, usdcPrice7 };
}

/**
 * Testnet-only helper that refreshes both controlled simulation oracles (`simulationOracleA` & `simulationOracleB`)
 * with 6 fresh SEP-40 ticks at the live `DualOracleGuard` validated price (`p_min_14` downscaled to 7 decimals).
 * Refuses Mainnet network passphrases and refuses shared Blend `mockOracle` (`CAZOKR...`).
 */
export async function refreshSimulationOracleTicks(input: {
  signerKeypair: Keypair;
  rpcUrlOverride?: string;
}): Promise<{ xlmPrice7: bigint; usdcPrice7: bigint; txA: string; txB: string }> {
  const cfg = getTestnetConfig();
  if (!cfg.networkPassphrase.includes("Test SDF")) {
    throw new Error("Refusing to refresh simulation oracles outside Stellar Testnet");
  }
  const simA = cfg.kyroos.simulationOracleA;
  const simB = cfg.kyroos.simulationOracleB;
  if (!simA || !simB) {
    throw new Error("Missing simulationOracleA or simulationOracleB contract ID in networks.json");
  }
  if (simA === cfg.blendV2.mockOracle || simB === cfg.blendV2.mockOracle) {
    throw new Error(`Refusing to write to shared Blend mockOracle (${cfg.blendV2.mockOracle})`);
  }

  const rpcUrl = input.rpcUrlOverride ?? cfg.sorobanRpc;
  const server = new rpc.Server(rpcUrl);

  const [xlmRaw, usdcRaw, decA, decB] = await Promise.all([
    simulateRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [
      encodeSep40StellarAsset(cfg.tokens.xlmSac),
    ]) as Promise<{ p_min_14?: bigint | string | number } | null>,
    simulateRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [
      encodeSep40StellarAsset(cfg.tokens.blendUsdc),
    ]) as Promise<{ p_min_14?: bigint | string | number } | null>,
    simulateRead(server, simA, "decimals", []).then((v) => Number(v ?? 7)),
    simulateRead(server, simB, "decimals", []).then((v) => Number(v ?? 7)),
  ]);

  const xlmMin14 = BigInt(xlmRaw?.p_min_14 ?? 0);
  const usdcMin14 = BigInt(usdcRaw?.p_min_14 ?? 0);
  if (xlmMin14 <= 0n || usdcMin14 <= 0n) {
    throw new Error("Real DualOracleGuard unavailable or non-positive; halted simulation oracle refresh");
  }

  const xlmA7 = downscalePrice14To(xlmMin14, decA);
  const usdcA7 = downscalePrice14To(usdcMin14, decA);
  const xlmB7 = downscalePrice14To(xlmMin14, decB);
  const usdcB7 = downscalePrice14To(usdcMin14, decB);

  const seed = async (oracleId: string, xlmVal: bigint, usdcVal: bigint) => {
    const acc = await server.getAccount(input.signerKeypair.publicKey());
    const built = new TransactionBuilder(acc, {
      fee: String(Number(BASE_FEE) * 200),
      networkPassphrase: cfg.networkPassphrase,
    })
      .addOperation(
        new Contract(oracleId).call(
          "seed_ticks",
          nativeToScVal(xlmVal, { type: "i128" }),
          nativeToScVal(usdcVal, { type: "i128" }),
          xdr.ScVal.scvU32(6),
        ),
      )
      .setTimeout(60)
      .build();
    const prepared = await server.prepareTransaction(built);
    prepared.sign(input.signerKeypair);
    const res = await submitAndPoll(server, prepared);
    return res.hash;
  };

  const txA = await seed(simA, xlmA7, usdcA7);
  const txB = await seed(simB, xlmB7, usdcB7);
  return { xlmPrice7: xlmA7, usdcPrice7: usdcA7, txA, txB };
}

export async function fundViaFriendbot(address: string): Promise<string> {
  const cfg = getTestnetConfig();
  if (address.startsWith("G")) {
    const resp = await fetch(`${cfg.friendbot}/?addr=${encodeURIComponent(address)}`);
    if (!resp.ok) {
      throw new Error(`Friendbot failed: ${resp.status} ${await resp.text()}`);
    }
    const json = (await resp.json().catch(() => ({}))) as { hash?: string };
    return json.hash ?? "funded";
  }

  // Friendbot cannot directly fund C... smart contract addresses; bridge 9,950 XLM via an ephemeral G... keypair.
  const server = new rpc.Server(cfg.sorobanRpc);
  const bridge = Keypair.random();
  await fundViaFriendbot(bridge.publicKey());
  const acc = await server.getAccount(bridge.publicKey());
  const op = new Contract(cfg.tokens.xlmSac).call(
    "transfer",
    Address.fromString(bridge.publicKey()).toScVal(),
    Address.fromString(address).toScVal(),
    nativeToScVal(99_500_000_000n, { type: "i128" }),
  );
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(45)
    .build();
  const prepared = await server.prepareTransaction(built);
  prepared.sign(bridge);
  const res = await submitAndPoll(server, prepared);
  return res.hash;
}

export async function submitAndPoll(
  server: rpc.Server,
  signedTx: Transaction,
): Promise<{ hash: string; ledger?: number; returnValue?: unknown }> {
  const sent = await server.sendTransaction(signedTx);
  if (sent.status === "ERROR") {
    throw new Error(`Transaction rejected: ${JSON.stringify(sent.errorResult ?? sent)}`);
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await server.getTransaction(sent.hash);
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash: sent.hash,
        ledger: status.ledger,
        returnValue: status.returnValue ? scValToNative(status.returnValue) : undefined,
      };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed on-chain: ${sent.hash}`);
    }
  }
  throw new Error(`Transaction polling timed out: ${sent.hash}`);
}

export interface BootstrappedPasskeyAccount {
  contractId: string;
  deployTxHash: string;
  fundTxHash: string;
  credentialId: string;
  publicKeyHex: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function deployAndFundPasskeySmartAccount(params: {
  credentialId: string;
  publicKey65: Uint8Array;
  rpcUrl?: string;
}): Promise<BootstrappedPasskeyAccount> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const sponsor = Keypair.random();
  await fundViaFriendbot(sponsor.publicKey());

  const keyData = buildWebAuthnKeyData(params.publicKey65, params.credentialId);
  const signer = encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier, keyData);
  const credBytes = fromBase64Url(params.credentialId);
  const salt = new Uint8Array(hash(credBytes as never));
  const wasmHash = hexToBytes(cfg.ozSmartAccountV080.wasmHash);

  const deployOp = Operation.createCustomContract({
    address: new Address(sponsor.publicKey()),
    wasmHash: wasmHash as never,
    salt: salt as never,
    constructorArgs: [xdr.ScVal.scvVec([signer]), xdr.ScVal.scvMap([])],
  });

  const acc = await server.getAccount(sponsor.publicKey());
  const deployTx = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 150),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(deployOp)
    .setTimeout(45)
    .build();
  const preparedDeploy = await server.prepareTransaction(deployTx);
  preparedDeploy.sign(sponsor);
  const deployed = await submitAndPoll(server, preparedDeploy);
  const contractId = String(deployed.returnValue);

  // Transfer 9,900 XLM from the Friendbot sponsor to the newly deployed v0.8.0 Smart Account
  const acc2 = await server.getAccount(sponsor.publicKey());
  const fundOp = new Contract(cfg.tokens.xlmSac).call(
    "transfer",
    Address.fromString(sponsor.publicKey()).toScVal(),
    Address.fromString(contractId).toScVal(),
    nativeToScVal(99_000_000_000n, { type: "i128" }),
  );
  const fundTx = new TransactionBuilder(acc2, {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(fundOp)
    .setTimeout(45)
    .build();
  const preparedFund = await server.prepareTransaction(fundTx);
  preparedFund.sign(sponsor);
  const funded = await submitAndPoll(server, preparedFund);

  return {
    contractId,
    deployTxHash: deployed.hash,
    fundTxHash: funded.hash,
    credentialId: params.credentialId,
    publicKeyHex: bytesToHex(params.publicKey65),
  };
}

/**
 * Executes a contract invocation requiring authorization from an OpenZeppelin v0.8.0 WebAuthn
 * Smart Account: discovers Soroban auth entries, computes v0.8.0 AuthDigestPreimage, collects
 * one browser Passkey assertion, packs AuthPayload, re-simulates resources, and submits on-chain.
 */
export async function executeSmartAccountContractCall(params: {
  smartAccountId: string;
  credentialId: string;
  publicKey65: Uint8Array;
  rpId: string;
  contractId: string;
  method: string;
  args: xdr.ScVal[];
  contextRuleId?: number;
  rpcUrl?: string;
}): Promise<{ hash: string; ledger?: number; returnValue?: unknown }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const sponsor = Keypair.random();
  await fundViaFriendbot(sponsor.publicKey());

  const acc = await server.getAccount(sponsor.publicKey());
  const op = new Contract(params.contractId).call(params.method, ...params.args);
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 200),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(op)
    .setTimeout(90)
    .build();

  const sim = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errText = rpc.Api.isSimulationError(sim) ? sim.error : "Simulation failed";
    throw new Error(`${params.method} simulation failed: ${errText}`);
  }

  const ruleId = params.contextRuleId ?? 0;
  const rawAuth = sim.result?.auth ?? [];
  const networkId = new Uint8Array(hash(new TextEncoder().encode(cfg.networkPassphrase) as never));
  const expLedger = sim.latestLedger + 120;
  const webauthn = new BrowserWebAuthnAdapter();
  const keyData = buildWebAuthnKeyData(params.publicKey65, params.credentialId);
  const signerScVal = encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier, keyData);

  const signedAuth: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of rawAuth) {
    if (entry.credentials().switch().name !== "sorobanCredentialsAddress") {
      signedAuth.push(entry);
      continue;
    }
    const addrCreds = entry.credentials().address();
    const addrStr = Address.fromScAddress(addrCreds.address()).toString();
    if (addrStr !== params.smartAccountId) {
      signedAuth.push(entry);
      continue;
    }

    const updatedCreds = new xdr.SorobanAddressCredentials({
      address: addrCreds.address(),
      nonce: addrCreds.nonce(),
      signatureExpirationLedger: expLedger,
      signature: xdr.ScVal.scvVoid(),
    });

    const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId: networkId as never,
        nonce: addrCreds.nonce(),
        signatureExpirationLedger: expLedger,
        invocation: entry.rootInvocation(),
      }),
    );
    const sigPayload = new Uint8Array(hash(preimage.toXDR()));

    // Count leaf Contract contexts authorized under this root tree for context_rule_ids
    const contextRuleIds: number[] = [];
    const collectContexts = (inv: xdr.SorobanAuthorizedInvocation) => {
      contextRuleIds.push(ruleId);
      for (const sub of inv.subInvocations()) {
        collectContexts(sub);
      }
    };
    collectContexts(entry.rootInvocation());

    const authDigest = computeAuthDigestV08({
      account: params.smartAccountId,
      contextRuleIds,
      signaturePayload: sigPayload,
    });
    const assertion = await webauthn.authenticate(authDigest, params.rpId, params.credentialId);
    updatedCreds.signature(
      encodeAuthPayloadV08(contextRuleIds, [
        { signer: signerScVal, sigData: xdr.ScVal.scvBytes(assertion.packedScValXdr) },
      ]),
    );

    signedAuth.push(
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(updatedCreds),
        rootInvocation: entry.rootInvocation(),
      }),
    );
  }

  // Rebuild operation carrying the signed SorobanAuthorizationEntry array and re-simulate footprint/CPU
  const signedOp = Operation.invokeHostFunction({
    func: (built.operations[0] as Operation.InvokeHostFunction).func,
    auth: signedAuth,
  });
  const accFresh = await server.getAccount(sponsor.publicKey());
  const txWithAuth = new TransactionBuilder(accFresh, {
    fee: String(Number(BASE_FEE) * 300),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(signedOp)
    .setTimeout(90)
    .build();

  const prepared = await server.prepareTransaction(txWithAuth);
  prepared.sign(sponsor);
  return submitAndPoll(server, prepared);
}

/**
 * Builds an unsigned XDR transaction for an external wallet (`G...`) connected via Stellar Wallets Kit.
 */
export async function buildExternalContractTxXdr(params: {
  sourceAccount: string;
  contractId: string;
  method: string;
  args: xdr.ScVal[];
  rpcUrl?: string;
}): Promise<string> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const acc = await server.getAccount(params.sourceAccount);
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 200),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(new Contract(params.contractId).call(params.method, ...params.args))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(built);
  return prepared.toXDR();
}

/**
 * Derives a deterministic 32-byte deploy salt from a connected Stellar wallet (`G...`)
 * so Kyroos can deterministically compute & rediscover the user's v0.8.0 Smart Account (`C...`).
 */
export function deriveKyroosAccountSalt(ownerAddress: string, nonceIndex = 0): Uint8Array {
  const input = new TextEncoder().encode(`kyroos-sa-v08:${ownerAddress}:${nonceIndex}`);
  return new Uint8Array(hash(input as never));
}

/**
 * Predicts the deterministic Soroban contract ID (`C...`) for `Operation.createCustomContract`.
 */
export function predictCustomContractId(
  deployerAddress: string,
  salt32: Uint8Array,
  networkPassphrase = getTestnetConfig().networkPassphrase,
): string {
  if (salt32.length !== 32) {
    throw new Error("salt32 must be 32 bytes");
  }
  const networkId = new Uint8Array(hash(new TextEncoder().encode(networkPassphrase) as never));
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: networkId as never,
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(deployerAddress).toScAddress(),
          salt: salt32 as never,
        }),
      ),
    }),
  );
  const contractHash = new Uint8Array(hash(preimage.toXDR()));
  return StrKey.encodeContract(contractHash as never);
}

/**
 * Checks whether a Soroban contract instance (`C...`) exists on-chain.
 */
export async function isContractDeployed(contractId: string, rpcUrl?: string): Promise<boolean> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(rpcUrl ?? cfg.sorobanRpc);
  try {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: Address.fromString(contractId).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent(),
      }),
    );
    const res = await server.getLedgerEntries(key);
    return Array.isArray(res.entries) && res.entries.length > 0;
  } catch {
    return false;
  }
}

/**
 * Fetches live native XLM SAC and Blend USDC balances (7-decimal fixed-point) for any `G...` or `C...` address.
 */
export async function fetchTokenBalances7(
  accountAddress: string,
  rpcUrl?: string,
): Promise<{ xlm7: bigint; usdc7: bigint }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(rpcUrl ?? cfg.sorobanRpc);
  const addrVal = Address.fromString(accountAddress).toScVal();
  const [xlmRaw, usdcRaw] = await Promise.all([
    simulateRead(server, cfg.tokens.xlmSac, "balance", [addrVal]),
    readBlendUsdcBalance(server, accountAddress),
  ]);
  return {
    xlm7: tokenBalance(xlmRaw),
    usdc7: tokenBalance(usdcRaw),
  };
}

/**
 * Rediscovers a user's previously deployed Kyroos v0.8.0 Delegated Smart Account (`C...`) on Testnet.
 */
export async function discoverDelegatedSmartAccount(
  ownerAddress: string,
  rpcUrl?: string,
): Promise<string | null> {
  for (let i = 0; i < 3; i++) {
    const salt = deriveKyroosAccountSalt(ownerAddress, i);
    const predicted = predictCustomContractId(ownerAddress, salt);
    if (await isContractDeployed(predicted, rpcUrl)) {
      return predicted;
    }
  }
  return null;
}

/**
 * Builds an unsigned `createCustomContract` XDR deploying an OpenZeppelin `stellar-accounts v0.8.0`
 * Smart Account (`C...`) authorized by `Signer::Delegated(ownerAddress)` (and optionally an extra Passkey).
 * Signing this once in Freighter/Varial/Lobstr deducts real XLM fees from `ownerAddress`.
 */
export async function buildDelegatedSmartAccountDeployXdr(params: {
  ownerAddress: string;
  extraPasskey?: { publicKey65: Uint8Array; credentialId: string };
  saltBytes?: Uint8Array;
  nonceIndex?: number;
  rpcUrl?: string;
}): Promise<{ xdr: string; predictedContractId: string; estimatedFeeXlm7: bigint }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const salt = params.saltBytes ?? deriveKyroosAccountSalt(params.ownerAddress, params.nonceIndex ?? 0);
  const predictedContractId = predictCustomContractId(params.ownerAddress, salt, cfg.networkPassphrase);
  const wasmHash = hexToBytes(cfg.ozSmartAccountV080.wasmHash);

  const signers: xdr.ScVal[] = [encodeSignerDelegated(params.ownerAddress)];
  if (params.extraPasskey) {
    const keyData = buildWebAuthnKeyData(params.extraPasskey.publicKey65, params.extraPasskey.credentialId);
    signers.push(encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier, keyData));
  }

  const acc = await server.getAccount(params.ownerAddress);
  const deployTx = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 200),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      Operation.createCustomContract({
        address: new Address(params.ownerAddress),
        wasmHash: wasmHash as never,
        salt: salt as never,
        constructorArgs: [xdr.ScVal.scvVec(signers), xdr.ScVal.scvMap([])],
      }),
    )
    .setTimeout(90)
    .build();

  const prepared = await server.prepareTransaction(deployTx);
  return {
    xdr: prepared.toXDR(),
    predictedContractId,
    estimatedFeeXlm7: BigInt(prepared.fee),
  };
}

/**
 * Builds an unsigned SAC `transfer` XDR moving XLM or USDC from `ownerAddress` (`G...`)
 * into `smartAccountId` (`C...`), deducting both token amount and network fee on wallet approval.
 */
export async function buildDepositAssetToSmartAccountXdr(params: {
  ownerAddress: string;
  smartAccountId: string;
  assetContractId: string;
  amount7: bigint;
  rpcUrl?: string;
}): Promise<{ xdr: string; estimatedFeeXlm7: bigint }> {
  if (params.amount7 <= 0n) {
    throw new Error("Deposit amount must be positive");
  }
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const acc = await server.getAccount(params.ownerAddress);
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 150),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      new Contract(params.assetContractId).call(
        "transfer",
        Address.fromString(params.ownerAddress).toScVal(),
        Address.fromString(params.smartAccountId).toScVal(),
        nativeToScVal(params.amount7, { type: "i128" }),
      ),
    )
    .setTimeout(90)
    .build();

  const prepared = await server.prepareTransaction(built);
  return {
    xdr: prepared.toXDR(),
    estimatedFeeXlm7: BigInt(prepared.fee),
  };
}

/**
 * Builds an unsigned XLM SAC `transfer` XDR moving real XLM from `ownerAddress` (`G...`)
 * into `smartAccountId` (`C...`), deducting both the XLM amount and network fee on wallet approval.
 */
export async function buildDepositXlmToSmartAccountXdr(params: {
  ownerAddress: string;
  smartAccountId: string;
  amountXlm7: bigint;
  rpcUrl?: string;
}): Promise<{ xdr: string; estimatedFeeXlm7: bigint }> {
  const cfg = getTestnetConfig();
  return buildDepositAssetToSmartAccountXdr({
    ownerAddress: params.ownerAddress,
    smartAccountId: params.smartAccountId,
    assetContractId: cfg.tokens.xlmSac,
    amount7: params.amountXlm7,
    rpcUrl: params.rpcUrl,
  });
}

/**
 * Builds a single-popup unsigned XDR calling `contractId::method(args)` where `smartAccountId` (`C...`)
 * authorizes via `Signer::Delegated(ownerAddress)` + `SorobanCredentials::SourceAccount` on `__check_auth(preimage)`.
 * One `StellarWalletsKit.signTransaction()` signs the transaction and deducts real XLM fees from `ownerAddress`.
 */
export async function buildDelegatedSmartAccountCallXdr(params: {
  ownerAddress: string;
  smartAccountId: string;
  contractId: string;
  method: string;
  args: xdr.ScVal[];
  contextRuleId?: number;
  rpcUrl?: string;
}): Promise<{ xdr: string; estimatedFeeXlm7: bigint }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const acc = await server.getAccount(params.ownerAddress);
  const callOp = new Contract(params.contractId).call(params.method, ...params.args);
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 350),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(callOp)
    .setTimeout(90)
    .build();

  const sim = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errText = rpc.Api.isSimulationError(sim) ? sim.error : "Simulation failed";
    throw new Error(`${params.method} simulation failed: ${errText}`);
  }

  const ruleId = params.contextRuleId ?? 0;
  const networkId = new Uint8Array(hash(new TextEncoder().encode(cfg.networkPassphrase) as never));
  const expLedger = sim.latestLedger + 120;
  const delegatedSigner = encodeSignerDelegated(params.ownerAddress);
  const rawAuth = sim.result?.auth ?? [];
  const finalAuth: xdr.SorobanAuthorizationEntry[] = [];
  const extraSrcEntries: xdr.SorobanAuthorizationEntry[] = [];

  for (const entry of rawAuth) {
    if (entry.credentials().switch().name !== "sorobanCredentialsAddress") {
      finalAuth.push(entry);
      continue;
    }
    const addrCreds = entry.credentials().address();
    const addrStr = Address.fromScAddress(addrCreds.address()).toString();
    if (addrStr !== params.smartAccountId) {
      finalAuth.push(entry);
      continue;
    }

    const ruleIds: number[] = [];
    const walk = (inv: xdr.SorobanAuthorizedInvocation) => {
      ruleIds.push(ruleId);
      for (const sub of inv.subInvocations()) {
        walk(sub);
      }
    };
    walk(entry.rootInvocation());

    const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId: networkId as never,
        nonce: addrCreds.nonce(),
        signatureExpirationLedger: expLedger,
        invocation: entry.rootInvocation(),
      }),
    );
    const sigPayload = new Uint8Array(hash(preimage.toXDR()));

    const authDigestPreimageSc = sortedScvMap([
      { key: xdr.ScVal.scvSymbol("account"), val: Address.fromString(params.smartAccountId).toScVal() },
      {
        key: xdr.ScVal.scvSymbol("context_rule_ids"),
        val: xdr.ScVal.scvVec(ruleIds.map((id) => xdr.ScVal.scvU32(id))),
      },
      { key: xdr.ScVal.scvSymbol("signature_payload"), val: xdr.ScVal.scvBytes(sigPayload) },
    ]);

    const updatedCreds = new xdr.SorobanAddressCredentials({
      address: addrCreds.address(),
      nonce: addrCreds.nonce(),
      signatureExpirationLedger: expLedger,
      signature: encodeAuthPayloadV08(ruleIds, [
        { signer: delegatedSigner, sigData: xdr.ScVal.scvBytes(new Uint8Array(0)) },
      ]),
    });

    finalAuth.push(
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(updatedCreds),
        rootInvocation: entry.rootInvocation(),
      }),
    );

    extraSrcEntries.push(
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            new xdr.InvokeContractArgs({
              contractAddress: Address.fromString(params.smartAccountId).toScAddress(),
              functionName: "__check_auth",
              args: [authDigestPreimageSc],
            }),
          ),
          subInvocations: [],
        }),
      }),
    );
  }

  finalAuth.push(...extraSrcEntries);

  const func = (built.operations[0] as Operation.InvokeHostFunction).func;
  const txWithAuth = new TransactionBuilder(await server.getAccount(params.ownerAddress), {
    fee: String(Number(BASE_FEE) * 450),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth: finalAuth }))
    .setTimeout(90)
    .build();

  const prepared = await server.prepareTransaction(txWithAuth);
  return {
    xdr: prepared.toXDR(),
    estimatedFeeXlm7: BigInt(prepared.fee),
  };
}

/**
 * Estimates exact Soroban network fee (`minResourceFee + BASE_FEE` in 7-decimal stroops)
 * via RPC simulation so `TxPreviewModal` shows real simulated fees before signing.
 */
export async function estimateContractCallFeeXlm7(params: {
  contractId: string;
  method: string;
  args: xdr.ScVal[];
  sourceAccount?: string;
  rpcUrl?: string;
}): Promise<{ feeXlm7: bigint; needsRestore: boolean }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const simAccount = new Account(params.sourceAccount ?? SIM_NULL_ACCOUNT, "0");
  const tx = new TransactionBuilder(simAccount, {
    fee: BASE_FEE,
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(new Contract(params.contractId).call(params.method, ...params.args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationRestore(sim)) {
    const restoreFee = BigInt(sim.restorePreamble.minResourceFee) + BigInt(BASE_FEE);
    const callFee = BigInt(sim.minResourceFee ?? "0") + BigInt(BASE_FEE);
    return { feeXlm7: restoreFee + callFee, needsRestore: true };
  }
  if (!rpc.Api.isSimulationSuccess(sim)) {
    return { feeXlm7: 300_000n, needsRestore: false };
  }
  return {
    feeXlm7: BigInt(sim.minResourceFee) + BigInt(BASE_FEE),
    needsRestore: false,
  };
}

/**
 * Builds an unsigned `RestoreFootprintOp` transaction when Soroban reports archived persistent state.
 */
export async function buildRestoreFootprintXdr(params: {
  sourceAccount: string;
  restorePreamble: { minResourceFee: string; transactionData: xdr.SorobanTransactionData };
  rpcUrl?: string;
}): Promise<{ xdr: string; estimatedFeeXlm7: bigint }> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(params.rpcUrl ?? cfg.sorobanRpc);
  const acc = await server.getAccount(params.sourceAccount);
  const built = new TransactionBuilder(acc, {
    fee: String(BigInt(BASE_FEE) + BigInt(params.restorePreamble.minResourceFee)),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(Operation.restoreFootprint({}))
    .setSorobanData(params.restorePreamble.transactionData)
    .setTimeout(60)
    .build();
  return {
    xdr: built.toXDR(),
    estimatedFeeXlm7: BigInt(built.fee),
  };
}

export interface ClientProtectSimulationResult {
  simulated: boolean;
  refused?: boolean;
  healthy?: boolean;
  hfBefore7?: bigint;
  hfAfter7?: bigint;
  stage1Repaid7?: bigint;
  stage2Repaid7?: bigint;
  stage2SwappedCol7?: bigint;
  estimatedFeeXlm7?: bigint;
  error?: string;
}

/**
 * Simulates permissionless `KyroosProtector::protect()` directly from browser/client -> Soroban RPC
 * using `SIM_NULL_ACCOUNT` so static deployments (GitHub Pages / Cloudflare Pages) work even offline from localhost Keeper.
 */
export async function simulateProtectPermissionlessClient(params: {
  smartAccount: string;
  contextRuleId?: number;
  rpcUrl?: string;
}): Promise<ClientProtectSimulationResult> {
  const cfg = getTestnetConfig();
  const rpcUrl = params.rpcUrl ?? cfg.sorobanRpc;
  const server = new rpc.Server(rpcUrl);

  let ruleId = params.contextRuleId;
  if (ruleId === undefined) {
    const rawRule = await simulateRead(server, cfg.kyroos.kyroosProtector, "get_protector_rule", [
      Address.fromString(params.smartAccount).toScVal(),
    ]);
    if (typeof rawRule !== "number") {
      return { simulated: false, error: "KyroosPolicy is not yet armed on this Personal Vault" };
    }
    ruleId = rawRule;
  }

  const actionId32 = new Uint8Array(hash(new TextEncoder().encode(`sim:${params.smartAccount}:${Date.now()}`) as never));
  const protectArg = encodeProtectParams({
    actionId32,
    contextRuleId: ruleId,
    maxRounds: 5,
    estCostBps: 50n,
  });

  const built = new TransactionBuilder(new Account(SIM_NULL_ACCOUNT, "0"), {
    fee: String(Number(BASE_FEE) * 350),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      new Contract(cfg.kyroos.kyroosProtector).call(
        "protect",
        Address.fromString(params.smartAccount).toScVal(),
        protectArg,
      ),
    )
    .setTimeout(60)
    .build();

  const sim1 = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim1)) {
    const errText = rpc.Api.isSimulationError(sim1) ? sim1.error : "Simulation failed";
    return {
      simulated: false,
      healthy: errText.includes("#1205"),
      error: errText,
    };
  }

  const ruleByContract = new Map<string, number>([
    [cfg.kyroos.kyroosProtector, ruleId],
    [cfg.blendV2.pool, ruleId + 1],
    [cfg.kyroos.swapAdapter, ruleId + 2],
    [cfg.tokens.xlmSac, ruleId + 3],
    [cfg.tokens.blendUsdc, ruleId + 4],
  ]);

  const expLedger = sim1.latestLedger + 60;
  const patchedAuth = (sim1.result?.auth ?? []).map((entry) => {
    if (entry.credentials().switch().name !== "sorobanCredentialsAddress") return entry;
    const addrCreds = entry.credentials().address();
    if (Address.fromScAddress(addrCreds.address()).toString() !== params.smartAccount) return entry;

    const ruleIds: number[] = [];
    const walk = (inv: xdr.SorobanAuthorizedInvocation) => {
      const fn = inv.function();
      if (fn.switch().name === "sorobanAuthorizedFunctionTypeContractFn") {
        const target = Address.fromScAddress(fn.contractFn().contractAddress()).toString();
        ruleIds.push(ruleByContract.get(target) ?? ruleId);
      } else {
        ruleIds.push(ruleId);
      }
      for (const sub of inv.subInvocations()) walk(sub);
    };
    walk(entry.rootInvocation());

    const updated = new xdr.SorobanAddressCredentials({
      address: addrCreds.address(),
      nonce: addrCreds.nonce(),
      signatureExpirationLedger: expLedger,
      signature: encodeAuthPayloadV08(ruleIds, []),
    });
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(updated),
      rootInvocation: entry.rootInvocation(),
    });
  });

  const rebuilt = new TransactionBuilder(new Account(SIM_NULL_ACCOUNT, "0"), {
    fee: String(Number(BASE_FEE) * 400),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: (built.operations[0] as Operation.InvokeHostFunction).func,
        auth: patchedAuth,
      }),
    )
    .setTimeout(60)
    .build();

  const sim2 = await server.simulateTransaction(rebuilt);
  if (!rpc.Api.isSimulationSuccess(sim2)) {
    const errText = rpc.Api.isSimulationError(sim2) ? sim2.error : "Auth simulation failed";
    return { simulated: false, error: errText };
  }

  if (!sim2.result?.retval) return { simulated: false, error: "Missing protect result" };
  const retval = scValToNative(sim2.result.retval) as Record<string, unknown> | null;
  if (typeof retval?.hf_before_7 !== "bigint" || typeof retval.hf_after_7 !== "bigint") {
    return { simulated: false, error: "Incomplete protect result" };
  }
  return {
    simulated: true,
    refused: Boolean(retval?.refused),
    hfBefore7: retval?.hf_before_7 !== undefined ? BigInt(retval.hf_before_7 as bigint | string | number) : undefined,
    hfAfter7: retval?.hf_after_7 !== undefined ? BigInt(retval.hf_after_7 as bigint | string | number) : undefined,
    stage1Repaid7:
      retval?.stage1_repaid !== undefined ? BigInt(retval.stage1_repaid as bigint | string | number) : undefined,
    stage2Repaid7:
      retval?.stage2_repaid !== undefined ? BigInt(retval.stage2_repaid as bigint | string | number) : undefined,
    stage2SwappedCol7:
      retval?.stage2_swapped_col !== undefined
        ? BigInt(retval.stage2_swapped_col as bigint | string | number)
        : undefined,
    estimatedFeeXlm7: BigInt(sim2.minResourceFee) + BigInt(BASE_FEE),
  };
}

/**
 * Fetches live Soroban on-chain contract events from KyroosProtector and KyroosPolicy
 * over the recent Testnet ledger window.
 */
export async function fetchOnChainKyroosEvents(
  smartAccountFilter?: string | null,
  rpcUrlOverride?: string,
  lookbackLedgers = 15_000,
  scope: "all" | "blend" = "all",
): Promise<OnChainKyroosEvent[]> {
  const cfg = getTestnetConfig();
  const rpcUrl = rpcUrlOverride ?? cfg.sorobanRpc;
  const latest = await fetchLatestLedgerSeq(rpcUrl);
  const startLedger = Math.max(1, latest - lookbackLedgers);

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getEvents",
      params: {
        startLedger,
        filters: [
          {
            type: "contract",
            contractIds: [
              cfg.kyroos.kyroosProtector,
              cfg.kyroos.kyroosPolicy,
              ...(scope === "all" && cfg.kyroos.simulationKyroosProtector ? [cfg.kyroos.simulationKyroosProtector] : []),
              ...(scope === "all" && cfg.kyroos.simulationKyroosPolicy ? [cfg.kyroos.simulationKyroosPolicy] : []),
            ],
          },
        ],
        pagination: { limit: 100 },
      },
    }),
  });
  if (!res.ok && scope === "blend") throw new Error("Testnet event history unavailable");
  if (!res.ok) return [];
  const json = (await res.json()) as {
    result?: {
      events?: Array<{
        id: string;
        ledger: number;
        ledgerClosedAt?: string;
        txHash?: string;
        topic?: string[];
        value?: string;
      }>;
    };
  };

  if (scope === "blend" && !json.result?.events) throw new Error("Testnet events missing");
  const out: OnChainKyroosEvent[] = [];
  for (const ev of json.result?.events ?? []) {
    try {
      const topics = (ev.topic ?? []).map((t) => scValToNative(xdr.ScVal.fromXDR(t, "base64")));
      const eventName = String(topics[0] ?? "");
      const account = typeof topics[1] === "string" ? topics[1] : "";
      if (smartAccountFilter && account && account !== smartAccountFilter) continue;
      const val = (ev.value ? scValToNative(xdr.ScVal.fromXDR(ev.value, "base64")) : {}) as Record<string, unknown>;

      if (eventName === "protection_executed") {
        const s1 = BigInt((val.stage1_repaid as bigint) ?? 0n);
        const s2Col = BigInt((val.stage2_swapped_col as bigint) ?? 0n);
        const s2Rep = BigInt((val.stage2_repaid as bigint) ?? 0n);
        const hfB = BigInt((val.hf_before_7 as bigint) ?? 0n);
        const hfA = BigInt((val.hf_after_7 as bigint) ?? 0n);
        out.push({
          id: ev.id,
          ledger: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt ?? "",
          txHash: ev.txHash ?? "",
          kind: "PROTECTED",
          smartAccount: account,
          hfBefore7: hfB,
          hfAfter7: hfA,
          stage1Repaid7: s1,
          stage2SwappedCol7: s2Col,
          stage2Repaid7: s2Rep,
          detail: `Rescued HF ${(Number(hfB) / 1e7).toFixed(2)} -> ${(Number(hfA) / 1e7).toFixed(2)} (Stage 1 Reserve: $${(Number(s1) / 1e7).toFixed(2)}, Stage 2 Collateral Swap: ${(Number(s2Col) / 1e7).toFixed(2)} XLM)`,
        });
      } else if (eventName === "protection_refused") {
        const code = Number(val.reason_code ?? 0);
        out.push({
          id: ev.id,
          ledger: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt ?? "",
          txHash: ev.txHash ?? "",
          kind: "REFUSED",
          smartAccount: account,
          reasonCode: code,
          detail: `Refused protection (code #${code}) to protect collateral from thin liquidity / slippage.`,
        });
      } else if (eventName === "policy_installed") {
        out.push({
          id: ev.id,
          ledger: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt ?? "",
          txHash: ev.txHash ?? "",
          kind: "POLICY_INSTALLED",
          smartAccount: account,
          detail: `Armed KyroosPolicy (rule #${String(val.context_rule_id ?? "")}, trigger ${(Number(val.trigger_hf_7 ?? 11_500_000) / 1e7).toFixed(2)}, target ${(Number(val.target_hf_7 ?? 13_000_000) / 1e7).toFixed(2)})`,
        });
      } else if (eventName === "policy_action_committed") {
        const rep = BigInt((val.repaid_amount as bigint) ?? 0n);
        out.push({
          id: ev.id,
          ledger: ev.ledger,
          ledgerClosedAt: ev.ledgerClosedAt ?? "",
          txHash: ev.txHash ?? "",
          kind: "POLICY_COMMITTED",
          smartAccount: account,
          stage1Repaid7: rep,
          detail: `Committed $${(Number(rep) / 1e7).toFixed(2)} USDC repayment under policy caps.`,
        });
      }
    } catch {
      // skip malformed/non-matching event
    }
  }
  return out.reverse();
}

/**
 * Generates an RFC-4180 CSV aligned with India Income-tax Act Schedule VDA columns
 * logging non-swap Reserve-First repayments vs taxable collateral swaps line-by-line.
 */
export function buildScheduleVdaCsv(events: OnChainKyroosEvent[], xlmUsdPrice = 0.12): string {
  const header = [
    "Ledger",
    "Closed At (UTC)",
    "Event",
    "Smart Account",
    "Collateral Sold (XLM)",
    "VDA Cost / Disposal Consideration (USD)",
    "Non-Swap Reserve Repaid (USDC)",
    "Classification (ITA 2025 Sec 194/393)",
    "Tx Hash",
  ].join(",");

  const rows = events.map((e) => {
    const colSold = e.stage2SwappedCol7 ? Number(e.stage2SwappedCol7) / 1e7 : 0;
    const reserveUsd = e.stage1Repaid7 ? Number(e.stage1Repaid7) / 1e7 : 0;
    const considerationUsd = colSold * xlmUsdPrice;
    const classification =
      e.kind === "PROTECTED" && colSold === 0
        ? "Non-Swap Debt Repay (No VDA Swap Disposal)"
        : colSold > 0
          ? "Stage 2 Collateral VDA Disposal"
          : e.kind;
    return [
      e.ledger,
      e.ledgerClosedAt || new Date().toISOString(),
      e.kind,
      e.smartAccount,
      colSold.toFixed(7),
      considerationUsd.toFixed(2),
      reserveUsd.toFixed(2),
      `"${classification}"`,
      e.txHash,
    ].join(",");
  });

  return [header, ...rows].join("\n");
}
