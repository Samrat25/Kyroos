import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, rpc, nativeToScVal } from "@stellar/stellar-sdk";
import {
  classifyOracleReportStatus,
  fetchLiveTestnetSnapshot,
  fetchTokenBalances7,
  parseChainlinkRound18,
  buildScheduleVdaCsv,
  computePositionThresholds,
  deriveKyroosAccountSalt,
  downscalePrice14To,
  encodeAuthPayloadV08,
  encodeBlendRequests,
  encodeKyroosAccountParams,
  encodeProtectParams,
  encodeSignerDelegated,
  estimateContractCallFeeXlm7,
  extractUncompressedP256FromSpki,
  getTestnetConfig,
  normalizePrice,
  normalizeTimestamp,
  predictCustomContractId,
  resolveOracleStatusFromPair,
  simulateProtectPermissionlessClient,
  syncTestnetSimulationOracle,
  buildDepositAssetToSmartAccountXdr,
  buildRestoreFootprintXdr,
} from "../dist/index.js";

test("getTestnetConfig loads pinned Kyroos Testnet deployment IDs", () => {
  const cfg = getTestnetConfig();
  assert.ok(cfg.kyroos.kyroosProtector.startsWith("C"));
  assert.ok(cfg.kyroos.kyroosPolicy.startsWith("C"));
  assert.ok(cfg.kyroos.dualOracleGuard.startsWith("C"));
  assert.ok(cfg.kyroos.redstoneSep40Adapter.startsWith("C"));
  assert.ok(cfg.kyroos.swapAdapter.startsWith("C"));
  assert.equal(cfg.blendV2.pool, "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF");
  assert.ok(cfg.kyroos.simulationOracleA?.startsWith("C"));
  assert.ok(cfg.kyroos.simulationOracleB?.startsWith("C"));
  assert.ok(cfg.kyroos.simulationDualOracleGuard?.startsWith("C"));
  assert.ok(cfg.kyroos.simulationPool?.startsWith("C"));
  assert.ok(cfg.kyroos.simulationSwapAdapter?.startsWith("C"));
  assert.ok(cfg.kyroos.simulationKyroosPolicy?.startsWith("C"));
  assert.ok(cfg.kyroos.simulationKyroosProtector?.startsWith("C"));
});

test("encodeKyroosAccountParams produces canonically sorted ScMap entries", () => {
  const cfg = getTestnetConfig();
  const sc = encodeKyroosAccountParams({
    protector: cfg.kyroos.kyroosProtector,
    blendPool: cfg.blendV2.pool,
    swapAdapter: cfg.kyroos.swapAdapter,
    collateralAsset: cfg.tokens.xlmSac,
    debtAsset: cfg.tokens.blendUsdc,
    triggerHf7: 11_500_000n,
    targetHf7: 13_000_000n,
    maxCostBps: 200n,
    maxRepayPerAction: 50_000_000_000n,
    dailyCap: 100_000_000_000n,
    cooldownLedgers: 12,
  });
  const mapEntries = sc.map();
  assert.equal(mapEntries.length, 11);
  const keys = mapEntries.map((e) => e.key().sym().toString());
  const sortedKeys = [...keys].sort();
  assert.deepEqual(keys, sortedKeys);
});

test("encodeProtectParams, encodeBlendRequests, and encodeAuthPayloadV08 serialize cleanly", () => {
  const p = encodeProtectParams({
    actionId32: new Uint8Array(32).fill(7),
    contextRuleId: 1,
    maxRounds: 5,
    estCostBps: 50n,
    swapDeadline: 1_750_000_300n,
  });
  assert.equal(p.map().length, 7);

  const reqs = encodeBlendRequests([
    { address: getTestnetConfig().tokens.xlmSac, amount7: 10_000_000_000n, requestType: 2 },
    { address: getTestnetConfig().tokens.blendUsdc, amount7: 500_000_000n, requestType: 4 },
  ]);
  assert.equal(reqs.vec().length, 2);

  const kp = Keypair.random();
  assert.ok(kp.publicKey().startsWith("G"));
  const authPayload = encodeAuthPayloadV08([0], []);
  assert.equal(authPayload.map().length, 2);
});

test("extractUncompressedP256FromSpki extracts 65-byte SEC1 key from 91-byte SPKI", () => {
  const mockSpki = new Uint8Array(91);
  mockSpki[26] = 0x04;
  mockSpki[27] = 0xab;
  mockSpki[90] = 0xcd;
  const extracted = extractUncompressedP256FromSpki(mockSpki);
  assert.equal(extracted.length, 65);
  assert.equal(extracted[0], 0x04);
  assert.equal(extracted[1], 0xab);
  assert.equal(extracted[64], 0xcd);
});

test("computePositionThresholds and buildScheduleVdaCsv derive real liquidation/trigger metrics", () => {
  const m = computePositionThresholds({
    collateralXlm7: 25_000_000_000n,
    debtUsdc7: 1_850_000_000n,
    xlmPrice14: 12_300_000_000_000n,
    usdcPrice14: 100_000_000_000_000n,
    cFactor7: 9_000_000n,
    lFactor7: 9_500_000n,
    triggerHf7: 11_500_000n,
  });
  assert.ok(m.liquidationXlmPrice14 > 0n);
  assert.ok(m.triggerXlmPrice14 > m.liquidationXlmPrice14);
  assert.ok(m.dropToLiquidationPct < 0);
  assert.ok(m.dropToRescuePct < 0);
  assert.ok(m.maxSafeLtvPct > 85 && m.maxSafeLtvPct < 86);

  // Underwater position (HF < 1.0) clamps drop percentages to 0 rather than positive numbers
  const underwater = computePositionThresholds({
    collateralXlm7: 10_000_000_000n,
    debtUsdc7: 2_000_000_000n,
    xlmPrice14: 12_300_000_000_000n,
    usdcPrice14: 100_000_000_000_000n,
    cFactor7: 9_000_000n,
    lFactor7: 9_500_000n,
    triggerHf7: 11_500_000n,
  });
  assert.equal(underwater.dropToRescuePct, 0);
  assert.equal(underwater.dropToLiquidationPct, 0);

  const csv = buildScheduleVdaCsv([
    {
      id: "ev1",
      ledger: 6205804,
      ledgerClosedAt: "2026-12-12T05:18:20Z",
      txHash: "a604ce2a",
      kind: "PROTECTED",
      smartAccount: "CBZ77",
      stage1Repaid7: 460_313_106n,
      stage2SwappedCol7: 0n,
      detail: "Rescued",
    },
  ]);
  assert.ok(csv.includes("Non-Swap Debt Repay (No VDA Swap Disposal)"));
  assert.ok(csv.includes("46.03"));
});

test("deriveKyroosAccountSalt, predictCustomContractId, and encodeSignerDelegated are deterministic", () => {
  const owner = Keypair.random().publicKey();
  const salt0 = deriveKyroosAccountSalt(owner, 0);
  const salt1 = deriveKyroosAccountSalt(owner, 1);
  assert.equal(salt0.length, 32);
  assert.equal(salt1.length, 32);
  assert.notDeepEqual(salt0, salt1);

  const predictedA = predictCustomContractId(owner, salt0);
  const predictedB = predictCustomContractId(owner, salt0);
  const predictedDiff = predictCustomContractId(owner, salt1);
  assert.ok(predictedA.startsWith("C"));
  assert.equal(predictedA, predictedB);
  assert.notEqual(predictedA, predictedDiff);

  const delegated = encodeSignerDelegated(owner);
  assert.equal(delegated.vec()[0].sym().toString(), "Delegated");
});

test("SDK exposes static client protect sim, fee estimator, asset deposit, and archival restore helpers", async () => {
  assert.equal(typeof estimateContractCallFeeXlm7, "function");
  assert.equal(typeof simulateProtectPermissionlessClient, "function");
  assert.equal(typeof buildRestoreFootprintXdr, "function");
  const cfg = getTestnetConfig();
  await assert.rejects(
    buildDepositAssetToSmartAccountXdr({
      ownerAddress: Keypair.random().publicKey(),
      smartAccountId: cfg.kyroos.kyroosProtector,
      assetContractId: cfg.tokens.blendUsdc,
      amount7: 0n,
    }),
    /positive/i,
  );
});

test("normalizePrice rescales decimals using exact BigInt math and rejects invalid inputs", () => {
  assert.equal(normalizePrice(11_804_634n, 8), 11_804_634_000_000n);
  assert.equal(normalizePrice(11_814_481_928_284n, 14), 11_814_481_928_284n);
  assert.equal(normalizePrice(4_200_000n, 7), 42_000_000_000_000n);
  assert.equal(normalizePrice("1000000000000000000", 18), 100_000_000_000_000n);
  assert.throws(() => normalizePrice(0n, 8));
  assert.throws(() => normalizePrice(-1n, 8));
  assert.throws(() => normalizePrice(100n, -1));
});

test("normalizeTimestamp handles seconds and milliseconds consistently", () => {
  assert.equal(normalizeTimestamp(1_797_491_200n), 1_797_491_200);
  assert.equal(normalizeTimestamp(1_797_491_200_000n), 1_797_491_200);
  assert.equal(normalizeTimestamp("1797488940000"), 1_797_488_940);
  assert.equal(normalizeTimestamp(0n), 0);
  assert.throws(() => normalizeTimestamp(-5));
});

test("missing oracle source returns UNAVAILABLE status and never OK", () => {
  assert.equal(resolveOracleStatusFromPair({ pRef14: null, pSec14: 11_800_000_000_000n }), "UNAVAILABLE");
  assert.equal(resolveOracleStatusFromPair({ pRef14: 11_800_000_000_000n, pSec14: null }), "UNAVAILABLE");
  assert.equal(resolveOracleStatusFromPair({ pRef14: null, pSec14: null }), "UNAVAILABLE");
  assert.equal(
    resolveOracleStatusFromPair({ pRef14: 11_800_000_000_000n, pSec14: 11_800_000_000_000n }, "Error(Contract, #1105)"),
    "HALT_DIVERGENCE",
  );
  assert.equal(
    resolveOracleStatusFromPair({ pRef14: 11_800_000_000_000n, pSec14: 11_800_000_000_000n }),
    "OK",
  );
});

test("downscalePrice14To converts DualOracleGuard 14-decimal p_min_14 to 7 decimals accurately", () => {
  assert.equal(downscalePrice14To(11_723_511_000_000n, 7), 1_172_351n);
  assert.equal(downscalePrice14To(99_979_546_482_038n, 7), 9_997_954n);
  assert.throws(() => downscalePrice14To(0n, 7));
  assert.throws(() => downscalePrice14To(100n, 7));
  assert.throws(() => downscalePrice14To(11_723_511_000_000n, 15));
});

test("syncTestnetSimulationOracle refuses shared mockOracle and halts cleanly when DualOracleGuard fails", async () => {
  const cfg = getTestnetConfig();
  const kp = Keypair.random();

  await assert.rejects(
    syncTestnetSimulationOracle({ signerKeypair: kp, simulationOracleId: cfg.blendV2.mockOracle }),
    /Refusing to write to shared Blend mockOracle/,
  );

  let wrotePrice = false;
  await assert.rejects(
    syncTestnetSimulationOracle(
      { signerKeypair: kp, simulationOracleId: cfg.kyroos.dualOracleGuard },
      {
        readGuardValidate: async () => {
          throw new Error("Error(Contract, #1105)");
        },
        readDecimals: async () => 7,
        submitSetPrices: async () => {
          wrotePrice = true;
          return "tx-should-not-run";
        },
      },
    ),
    /#1105/,
  );
  assert.equal(wrotePrice, false);

  const synced = await syncTestnetSimulationOracle(
    { signerKeypair: kp, simulationOracleId: cfg.kyroos.dualOracleGuard },
    {
      readGuardValidate: async (assetId) =>
        assetId === cfg.tokens.xlmSac
          ? { p_min_14: 11_723_511_000_000n }
          : { p_min_14: 99_979_546_482_038n },
      readDecimals: async () => 7,
      submitSetPrices: async (_id, xlm7, usdc7) => {
        wrotePrice = true;
        assert.equal(xlm7, 1_172_351n);
        assert.equal(usdc7, 9_997_954n);
        return "mock-tx-hash";
      },
    },
  );
  assert.equal(wrotePrice, true);
  assert.equal(synced.txHash, "mock-tx-hash");
});

test("failed balance reads never become zero balances", async (t) => {
  t.mock.method(rpc.Server.prototype, "simulateTransaction", async () => { throw new Error("RPC offline"); });
  await assert.rejects(fetchTokenBalances7(getTestnetConfig().tokens.xlmSac), /RPC offline/);
});

test("only a classic account without a USDC trustline has a known zero USDC balance", async (t) => {
  let calls = 0;
  t.mock.method(rpc.Server.prototype, "simulateTransaction", async () => {
    if (++calls % 2 === 0) return { error: "HostError: Error(Contract, #13)" };
    return { transactionData: {}, result: { retval: nativeToScVal(25n) } };
  });
  const classic = Keypair.random().publicKey();
  assert.deepEqual(await fetchTokenBalances7(classic), { xlm7: 25n, usdc7: 0n });
  await assert.rejects(fetchTokenBalances7(getTestnetConfig().tokens.xlmSac), /#13/);
});

test("missing pool status and guard thresholds never default to active or 300 bps", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ result: { sequence: 42 } }));
  let guardAvailable = true;
  t.mock.method(rpc.Server.prototype, "simulateTransaction", async () => {
    // A guard config can never stand in for a valid pool config.
    const retval = nativeToScVal(guardAvailable ? { max_dev_bps: 250n } : null);
    return { transactionData: {}, result: { retval } };
  });
  await assert.rejects(fetchLiveTestnetSnapshot(), /Pool status unavailable/);
  guardAvailable = false;
  await assert.rejects(fetchLiveTestnetSnapshot(), /Guard configuration unavailable/);
});

test("classifyOracleReportStatus maps #1101 and #1102 to STALE instead of UNAVAILABLE", () => {
  const base = { pA14: 100n, pB14: 100n, spreadBps: 0, maxDevBps: 300n };
  assert.equal(classifyOracleReportStatus({ ...base, guardErr: "HostError: Error(Contract, #1101)" }), "STALE");
  assert.equal(classifyOracleReportStatus({ ...base, guardErr: "HostError: Error(Contract, #1102)" }), "STALE");
  assert.equal(classifyOracleReportStatus({ ...base, guardErr: "HostError: Error(Contract, #1105)" }), "DIVERGENCE");
  assert.equal(classifyOracleReportStatus({ ...base, guardErr: null }), "OK");
  assert.equal(classifyOracleReportStatus({ ...base, pB14: null, guardErr: "HostError: Error(Contract, #1102)" }), "UNAVAILABLE");
});

test("parseChainlinkRound18 rescales 18-decimal answers to 14 decimals using integer math", () => {
  const parsed = parseChainlinkRound18(
    { answer: "999950585709853800", timestamp: "1797710609", round_id: "95" },
    1797776380,
  );
  assert.deepEqual(parsed, {
    price14: 99995058570985n,
    tsSecs: 1797710609,
    ageSecs: 65771,
    roundId: "95",
  });
  assert.equal(parseChainlinkRound18({ answer: "0", timestamp: "1797710609" }, 1797776380), null);
  assert.equal(parseChainlinkRound18(null, 1797776380), null);
});
