import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import {
  buildScheduleVdaCsv,
  computePositionThresholds,
  deriveKyroosAccountSalt,
  encodeAuthPayloadV08,
  encodeBlendRequests,
  encodeKyroosAccountParams,
  encodeProtectParams,
  encodeSignerDelegated,
  estimateContractCallFeeXlm7,
  extractUncompressedP256FromSpki,
  getTestnetConfig,
  predictCustomContractId,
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
  });
  assert.equal(p.map().length, 6);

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
