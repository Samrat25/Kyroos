import { simulateCrashTrajectory } from "../dist/lab.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  bTokensBurnedCeil,
  checkOracleBand,
  computeHealthFactor7,
  computeStage1Repay,
  computeStage2Swap,
  dTokensBurnedFloor,
  underlyingCollateralFloor,
  underlyingDebtCeil,
} from "../src/math.ts";

const vectorsPath = resolve(import.meta.dirname, "../../math-vectors/vectors.json");
const vectors = JSON.parse(readFileSync(vectorsPath, "utf8"));

test("Golden Vectors V1, V2, V3 and O1-O4 match bit-for-bit", () => {
  const bp = vectors.blendParams;
  const c = BigInt(bp.c_factor_7);
  const l = BigInt(bp.l_factor_7);
  const bRate = BigInt(bp.b_rate_12);
  const dRate = BigInt(bp.d_rate_12);

  // V1
  const v1 = vectors.healthVectors.V1_healthy_hf;
  const colU1 = underlyingCollateralFloor(BigInt(v1.col_bt_7), bRate);
  const debtU1 = underlyingDebtCeil(BigInt(v1.debt_dt_7), dRate);
  const hf1 = computeHealthFactor7(colU1, BigInt(v1.p_col_14), c, debtU1, BigInt(v1.p_debt_14), l);
  assert.equal(colU1, BigInt(v1.expected_col_u_7));
  assert.equal(debtU1, BigInt(v1.expected_debt_u_7));
  assert.equal(hf1, BigInt(v1.expected_hf_7));

  // V2
  const v2 = vectors.healthVectors.V2_stage1_reserve_repay;
  const colU2 = underlyingCollateralFloor(BigInt(v2.col_bt_7), bRate);
  const debtU2 = underlyingDebtCeil(BigInt(v2.debt_dt_7), dRate);
  const hfBefore = computeHealthFactor7(colU2, BigInt(v2.p_col_14), c, debtU2, BigInt(v2.p_debt_14), l);
  assert.equal(hfBefore, BigInt(v2.expected_hf_before_7));

  const repay2 = computeStage1Repay(
    colU2,
    BigInt(v2.p_col_14),
    c,
    debtU2,
    BigInt(v2.p_debt_14),
    l,
    BigInt(v2.target_hf_7),
    BigInt(v2.reserve_usdc_7),
  );
  assert.equal(repay2, BigInt(v2.expected_repay_usdc_7));

  const dBurned2 = dTokensBurnedFloor(repay2, dRate);
  assert.equal(dBurned2, BigInt(v2.expected_d_burned_7));

  const debtUAfter2 = underlyingDebtCeil(BigInt(v2.debt_dt_7) - dBurned2, dRate);
  const hfAfter2 = computeHealthFactor7(colU2, BigInt(v2.p_col_14), c, debtUAfter2, BigInt(v2.p_debt_14), l);
  assert.equal(hfAfter2, BigInt(v2.expected_hf_after_7));

  // V3
  const v3 = vectors.healthVectors.V3_hybrid_reserve_plus_swap;
  const colU3 = underlyingCollateralFloor(BigInt(v3.col_bt_7), bRate);
  const debtU3 = underlyingDebtCeil(BigInt(v3.debt_dt_7), dRate);
  const repayS1 = computeStage1Repay(
    colU3,
    BigInt(v3.p_col_14),
    c,
    debtU3,
    BigInt(v3.p_debt_14),
    l,
    BigInt(v3.target_hf_7),
    BigInt(v3.reserve_usdc_7),
  );
  const dBurnedS1 = dTokensBurnedFloor(repayS1, dRate);
  const debtDtMid = BigInt(v3.debt_dt_7) - dBurnedS1;
  const debtUMid = underlyingDebtCeil(debtDtMid, dRate);
  const midHf = computeHealthFactor7(colU3, BigInt(v3.p_col_14), c, debtUMid, BigInt(v3.p_debt_14), l);
  assert.equal(midHf, BigInt(v3.expected_mid_hf_7));

  const plan = computeStage2Swap(
    colU3,
    BigInt(v3.p_col_14),
    c,
    debtUMid,
    BigInt(v3.p_debt_14),
    l,
    BigInt(v3.target_hf_7),
    BigInt(v3.est_cost_bps),
    BigInt(v3.max_cost_bps),
  );
  assert.equal(plan.sellColU, BigInt(v3.expected_sell_xlm_7));
  assert.equal(plan.minOutU, BigInt(v3.expected_min_out_7));
  assert.equal(plan.expectedOutU, BigInt(v3.expected_actual_out_7));

  const bBurned = bTokensBurnedCeil(plan.sellColU, bRate);
  const colUAfter3 = underlyingCollateralFloor(BigInt(v3.col_bt_7) - bBurned, bRate);
  const dBurnedS2 = dTokensBurnedFloor(plan.expectedOutU, dRate);
  const debtUAfter3 = underlyingDebtCeil(debtDtMid - dBurnedS2, dRate);
  const hfAfter3 = computeHealthFactor7(colUAfter3, BigInt(v3.p_col_14), c, debtUAfter3, BigInt(v3.p_debt_14), l);
  assert.equal(hfAfter3, BigInt(v3.expected_hf_after_7));

  // O1-O4
  for (const ov of Object.values(vectors.oracleVectors) as Array<Record<string, unknown>>) {
    const now = BigInt(ov.now_secs as string);
    const maxAge = BigInt(ov.max_age_secs as string);
    const fresh =
      now - BigInt(ov.ts_ref as string) <= maxAge && now - BigInt(ov.ts_red as string) <= maxAge;
    const band = checkOracleBand(
      BigInt(ov.p_ref_14 as string),
      BigInt(ov.p_red_14 as string),
      BigInt(ov.max_dev_bps as string),
    );
    assert.equal(fresh && band, ov.expected_ok);
  }
});

test("Crash trajectory simulator shows Reserve-First outperforming Unprotected Blend", () => {
  const pts = simulateCrashTrajectory({
    totalCapitalUsd7: 100_000_000_000n,
    reserveUsdc7: 20_000_000_000n,
    leverageBps: 26_300n,
    cFactor7: 7_500_000n,
    lFactor7: 9_500_000n,
    triggerHf7: 11_500_000n,
    targetHf7: 13_000_000n,
    maxCostBps: 200n,
    estCostBps: 50n,
    priceTrajectory14: [
      15_360_000_000_000n,
      13_800_000_000_000n,
      12_200_000_000_000n,
      10_400_000_000_000n,
      12_000_000_000_000n,
    ],
  });
  const last = pts[pts.length - 1]!;
  assert.equal(last.unprotectedLiquidated, true);
  assert.ok(last.kyroosEquity7 > last.unprotectedEquity7);
  assert.ok(last.kyroosHf7 >= 11_500_000n);
});
