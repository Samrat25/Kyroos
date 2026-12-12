import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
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
import { SCALAR_12, SCALAR_7, computeHealthFactor7, mulDivFloor, mulDivCeil } from "./math.js";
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
    blendUsdc: string;
    circleUsdc: string;
    weth?: string;
    wbtc?: string;
  };
  oracles: {
    reflectorExternalCexDex: string;
    redstoneMultiFeedAdapter: string;
  };
  soroswap: {
    router: string;
    factory: string;
    aggregatorV3: string;
    pairs: {
      xlmBlendUsdc: string;
    };
  };
  kyroos: {
    redstoneSep40Adapter: string;
    dualOracleGuard: string;
    swapAdapter: string;
    kyroosPolicy: string;
    kyroosProtector: string;
    keeperPublicKey: string;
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
  return sortedScvMap([
    { key: xdr.ScVal.scvSymbol("action_id"), val: xdr.ScVal.scvBytes(p.actionId32) },
    { key: xdr.ScVal.scvSymbol("context_rule_id"), val: xdr.ScVal.scvU32(p.contextRuleId) },
    { key: xdr.ScVal.scvSymbol("est_cost_bps"), val: nativeToScVal(p.estCostBps, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("max_rounds"), val: xdr.ScVal.scvU32(p.maxRounds) },
    { key: xdr.ScVal.scvSymbol("stage1_hint_7"), val: nativeToScVal(p.stage1Hint7 ?? 0n, { type: "i128" }) },
    { key: xdr.ScVal.scvSymbol("stage2_sell_hint_7"), val: nativeToScVal(p.stage2SellHint7 ?? 0n, { type: "i128" }) },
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
  pRef14: bigint;
  pSec14: bigint;
  pMin14: bigint;
  pMax14: bigint;
  tsRef: bigint;
  tsSec: bigint;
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

export interface LiveTestnetSnapshot {
  ledgerSequence: number;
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

function parseOraclePair(raw: Record<string, unknown>): LiveOraclePair {
  return {
    pRef14: BigInt(raw.p_ref_14 as bigint | string | number),
    pSec14: BigInt(raw.p_sec_14 as bigint | string | number),
    pMin14: BigInt(raw.p_min_14 as bigint | string | number),
    pMax14: BigInt(raw.p_max_14 as bigint | string | number),
    tsRef: BigInt(raw.ts_ref as bigint | string | number),
    tsSec: BigInt(raw.ts_sec as bigint | string | number),
  };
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
  return data.result?.sequence ?? 0;
}

export async function fetchLiveTestnetSnapshot(
  accountAddress: string | null = null,
  rpcUrlOverride?: string,
): Promise<LiveTestnetSnapshot> {
  const cfg = getTestnetConfig();
  const rpcUrl = rpcUrlOverride ?? cfg.sorobanRpc;
  const server = new rpc.Server(rpcUrl);
  const ledgerSequence = await fetchLatestLedgerSeq(rpcUrl);

  const [xlmPriceRaw, usdcPriceRaw, xlmResRaw, usdcResRaw] = await Promise.all([
    simulateRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [
      encodeSep40StellarAsset(cfg.tokens.xlmSac),
    ]),
    simulateRead(server, cfg.kyroos.dualOracleGuard, "validate_price", [
      encodeSep40StellarAsset(cfg.tokens.blendUsdc),
    ]),
    simulateRead(server, cfg.blendV2.pool, "get_reserve", [
      Address.fromString(cfg.tokens.xlmSac).toScVal(),
    ]),
    simulateRead(server, cfg.blendV2.pool, "get_reserve", [
      Address.fromString(cfg.tokens.blendUsdc).toScVal(),
    ]),
  ]);

  const xlmPrice = parseOraclePair(xlmPriceRaw as Record<string, unknown>);
  const usdcPrice = parseOraclePair(usdcPriceRaw as Record<string, unknown>);
  const xlmReserve = parseReserve(cfg.tokens.xlmSac, xlmResRaw as Record<string, unknown>);
  const usdcReserve = parseReserve(cfg.tokens.blendUsdc, usdcResRaw as Record<string, unknown>);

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
      simulateRead(server, cfg.tokens.xlmSac, "balance", [addrVal]).catch(() => 0n),
      simulateRead(server, cfg.tokens.blendUsdc, "balance", [addrVal]).catch(() => 0n),
      simulateRead(server, cfg.blendV2.pool, "get_positions", [addrVal]).catch(() => null),
      accountAddress.startsWith("C")
        ? simulateRead(server, cfg.kyroos.kyroosProtector, "get_protector_rule", [addrVal]).catch(() => null)
        : Promise.resolve(null),
    ]);

    walletXlmBalance7 = BigInt((xlmBalRaw as bigint | number | string) ?? 0n);
    walletUsdcBalance7 = BigInt((usdcBalRaw as bigint | number | string) ?? 0n);

    if (posRaw && typeof posRaw === "object") {
      const posObj = posRaw as {
        collateral?: Record<number | string, bigint | string | number>;
        liabilities?: Record<number | string, bigint | string | number>;
      };
      const bTokens = BigInt(posObj.collateral?.[xlmReserve.index] ?? 0);
      const dTokens = BigInt(posObj.liabilities?.[usdcReserve.index] ?? 0);
      collateralXlm7 = bTokens > 0n ? mulDivFloor(bTokens, xlmReserve.bRate12, SCALAR_12) : 0n;
      debtUsdc7 = dTokens > 0n ? mulDivCeil(dTokens, usdcReserve.dRate12, SCALAR_12) : 0n;

      if (debtUsdc7 > 0n) {
        hf7 = computeHealthFactor7(
          collateralXlm7,
          xlmPrice.pMin14,
          xlmReserve.cFactor7,
          debtUsdc7,
          usdcPrice.pMax14,
          usdcReserve.lFactor7,
        );
      } else if (collateralXlm7 > 0n) {
        hf7 = 999_000_000n;
      }
    }

    if (typeof ruleRaw === "number") {
      protectorRuleId = ruleRaw;
      const psRaw = (await simulateRead(server, cfg.kyroos.kyroosPolicy, "get_policy_state", [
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

  return {
    ledgerSequence,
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
    fetchedAt: Date.now(),
  };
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
