import test from "node:test";
import assert from "node:assert/strict";
import { StrKey } from "@stellar/stellar-sdk";
import {
  evaluateMainnetShadowDecision,
  formatMainnetShadowLine,
  getMainnetConfig,
} from "../dist/index.js";

test("Mainnet config contains valid fixedPool and cometV1_1 contracts and flags unverified redstone strkey safely", () => {
  const cfg = getMainnetConfig();
  assert.ok(StrKey.isValidContract(cfg.blendV2_1.fixedPool));
  assert.ok(StrKey.isValidContract(cfg.blendV2_1.cometV1_1));
  assert.ok(StrKey.isValidContract(cfg.oracles.reflectorExternalCexDex));
  assert.equal(StrKey.isValidContract(cfg.oracles.redstoneSep40), false);
});

test("Mainnet read-only shadow halts when secondary oracle is unverified or pool is frozen", () => {
  const halted = evaluateMainnetShadowDecision({
    account: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    poolStatus: 0,
    oracleReady: false,
    collateralXlm7: 25_000_000_000n,
    debtUsdc7: 1_500_000_000n,
    xlmPrice14: 12_000_000_000_000n,
    usdcPrice14: 100_000_000_000_000n,
    cFactor7: 7_500_000n,
    lFactor7: 9_500_000n,
  });
  assert.equal(halted.wouldHaveDone, "HALT_ORACLE_UNAVAILABLE");
  assert.equal(halted.signed, false);
  assert.equal(halted.submitted, false);
  assert.equal(halted.readOnly, true);

  const stage1 = evaluateMainnetShadowDecision({
    account: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    poolStatus: 0,
    oracleReady: true,
    collateralXlm7: 100_000_000_000n, // 10,000 XLM
    debtUsdc7: 9_000_000_000n, // $900 USDC
    xlmPrice14: 12_000_000_000_000n, // $0.12
    usdcPrice14: 100_000_000_000_000n,
    cFactor7: 7_500_000n,
    lFactor7: 9_500_000n,
    idleUsdcReserve7: 5_000_000_000n,
  });
  assert.equal(stage1.wouldHaveDone, "STAGE1_RESERVE_ONLY");
  assert.ok(stage1.stage1RepayUsdc7 > 0n);
  assert.match(formatMainnetShadowLine(stage1), /signed=false/);

  const onIce = evaluateMainnetShadowDecision({
    account: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    poolStatus: 3,
    oracleReady: true,
    collateralXlm7: 100_000_000_000n,
    debtUsdc7: 9_000_000_000n,
    xlmPrice14: 12_000_000_000_000n,
    usdcPrice14: 100_000_000_000_000n,
    cFactor7: 7_500_000n,
    lFactor7: 9_500_000n,
    idleUsdcReserve7: 0n,
  });
  assert.equal(onIce.wouldHaveDone, "POOL_ON_ICE_MODE_B_READY");
  assert.ok(onIce.stage2SellXlm7 > 0n);
});
