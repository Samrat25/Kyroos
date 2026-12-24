import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, rpc, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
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
  decodeReserveSettings,
  validatePolicyDraft,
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
});

test("encodeKyroosAccountParams produces canonically sorted ScMap entries", () => {
  const cfg = getTestnetConfig();
  const legacy = {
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
  };
  const sc = encodeKyroosAccountParams(legacy);
  const mapEntries = sc.map();
  assert.equal(mapEntries.length, 11);
  const keys = mapEntries.map((e) => e.key().sym().toString());
  const sortedKeys = [...keys].sort();
  assert.deepEqual(keys, sortedKeys);
  assert.equal(decodeReserveSettings(scValToNative(sc)), null);
  for (const settings of [
    { minUsdcBalance: 99_999_999_999_999_999n, reserveOnly: true },
    { minUsdcBalance: 0n, reserveOnly: true },
    { minUsdcBalance: 0n, reserveOnly: false },
  ]) {
    const encoded = encodeKyroosAccountParams({ ...legacy, ...settings });
    const fields = encoded.map().map(entry => entry.key().sym().toString());
    assert.equal(fields.length, 13);
    assert.deepEqual(fields, [...fields].sort());
    assert.deepEqual(decodeReserveSettings(scValToNative(encoded)), settings);
  }
  for (const settings of [
    { reserveOnly: true }, { minUsdcBalance: 1n },
    { minUsdcBalance: 1n, reserveOnly: false },
    { minUsdcBalance: -1n, reserveOnly: true },
    { minUsdcBalance: 1n << 127n, reserveOnly: true },
  ]) assert.throws(() => encodeKyroosAccountParams({ ...legacy, ...settings }), /minimum/);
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

test("SDK has no controlled price writer", async () => {
  const sdk = await import("../dist/index.js");
  assert.equal("syncTestnetSimulationOracle" in sdk, false);
  assert.equal("refreshSimulationOracleTicks" in sdk, false);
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

test("market reads fail closed on substituted source or weakened limits", async () => {
  const { checkMarketSources, getTestnetConfig } = await import("../dist/index.js");
  const cfg = getTestnetConfig();
  const valid = {reflector:cfg.oracles.reflectorExternalCexDex, secondary:cfg.kyroos.redstoneSep40Adapter,
    min_ticks:6,max_age_secs:21600n,max_dev_bps:300n};
  checkMarketSources(valid);
  for (const change of [{secondary:cfg.blendV2.pool}, {reflector:cfg.blendV2.pool},
      {min_ticks:5},{max_age_secs:21601n},{max_dev_bps:301n}]) {
    assert.throws(() => checkMarketSources({...valid,...change}));
  }
});

test("signed minimum rejects incomplete or malformed policy reads and invalid drafts", () => {
  for (const raw of [
    { reserve_only: true }, { min_usdc_balance: 1n },
    { reserve_only: "true", min_usdc_balance: 0n },
    { reserve_only: false, min_usdc_balance: 5n },
    { reserve_only: true, min_usdc_balance: -1n },
  ]) assert.throws(() => decodeReserveSettings(raw), /minimum/);
  const draft = {
    smartAccount: "owner", triggerHf7: 11_500_000n, targetHf7: 13_000_000n,
    maxCostBps: 200n, dailyCap7: 200n, maxRepayPerAction7: 100n, cooldownLedgers: 12,
    minUsdcBalance: 50n, reserveOnly: true,
  };
  assert.deepEqual(validatePolicyDraft(draft), []);
  assert.ok(validatePolicyDraft({ ...draft, reserveOnly: false }).length);
});

test("fetchWithTimeout aborts stalled requests and passes fast responses through", async () => {
  const { fetchWithTimeout } = await import("../dist/index.js");
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason ?? new Error("aborted"));
        });
      });
    }) as typeof fetch;
    await assert.rejects(() => fetchWithTimeout("https://example.invalid/slow", {}, 30), /timed out/i);

    globalThis.fetch = (async () => new Response("ok", { status: 200 })) as typeof fetch;
    const res = await fetchWithTimeout("https://example.invalid/fast", {}, 500);
    assert.equal(await res.text(), "ok");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("submitAndPoll retries transient getTransaction errors and fails after consecutive cap", async () => {
  const { submitAndPoll } = await import("../dist/index.js");
  let calls = 0;
  const mockServer = {
    async sendTransaction() {
      return { status: "PENDING", hash: "abc123" };
    },
    async getTransaction() {
      calls += 1;
      if (calls <= 2) throw new Error("502 Bad Gateway");
      return { status: rpc.Api.GetTransactionStatus.SUCCESS, ledger: 42 };
    },
  } as unknown as rpc.Server;

  const ok = await submitAndPoll(mockServer, {} as never, {
    maxAttempts: 5,
    intervalMs: 0,
    maxConsecutiveErrors: 3,
  });
  assert.equal(ok.hash, "abc123");
  assert.equal(ok.ledger, 42);
  assert.equal(calls, 3);

  let failCalls = 0;
  const failingServer = {
    async sendTransaction() {
      return { status: "PENDING", hash: "def456" };
    },
    async getTransaction() {
      failCalls += 1;
      throw new Error("RPC down");
    },
  } as unknown as rpc.Server;

  await assert.rejects(
    () =>
      submitAndPoll(failingServer, {} as never, {
        maxAttempts: 10,
        intervalMs: 0,
        maxConsecutiveErrors: 3,
      }),
    /def456.*RPC down/,
  );
  assert.equal(failCalls, 3);
});
