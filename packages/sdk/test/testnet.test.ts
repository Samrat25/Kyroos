import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import {
  encodeAuthPayloadV08,
  encodeBlendRequests,
  encodeKyroosAccountParams,
  encodeProtectParams,
  extractUncompressedP256FromSpki,
  getTestnetConfig,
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
