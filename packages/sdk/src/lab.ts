// Explicit local-only entry point. No signer, RPC or production re-export.
import { BPS_DENOM, SCALAR_7, SCALAR_14, computeHealthFactor7, computeStage1Repay, computeStage2Swap } from "./math.js";

export interface CrashSimInput {
  totalCapitalUsd7: bigint; // e.g. 100_000_000_000 ($10,000)
  reserveUsdc7: bigint;     // e.g. 20_000_000_000 ($2,000)
  leverageBps: bigint;      // e.g. 26_300 (2.63x)
  cFactor7: bigint;
  lFactor7: bigint;
  triggerHf7: bigint;
  targetHf7: bigint;
  maxCostBps: bigint;
  estCostBps: bigint;
  priceTrajectory14: bigint[];
}

export interface CrashSimPoint {
  step: number;
  price14: bigint;
  kyroosEquity7: bigint;
  kyroosHf7: bigint;
  kyroosAction: string;
  kyroosSwapFees7: bigint;
  kyroosColSoldUsd7: bigint;
  unprotectedEquity7: bigint;
  unprotectedHf7: bigint;
  unprotectedLiquidated: boolean;
}

/**
 * Deterministic BigInt crash simulator comparing Kyroos Reserve-First + Mode B vs Unprotected Blend.
 */
export function simulateCrashTrajectory(input: CrashSimInput): CrashSimPoint[] {
  const p0 = input.priceTrajectory14[0];
  if (!p0 || p0 <= 0n) throw new Error("Provide a positive first scenario price");
  const pUsdc = SCALAR_14;
  const loopedEquityUsd7 = input.totalCapitalUsd7 - input.reserveUsdc7;
  const initColUsd7 = (loopedEquityUsd7 * input.leverageBps) / BPS_DENOM;
  const initDebt7 = initColUsd7 - loopedEquityUsd7;

  let kColU = (initColUsd7 * pUsdc) / p0;
  let kDebtU = initDebt7;
  let kReserve = input.reserveUsdc7;
  let kFees = 0n;
  let kSoldUsd = 0n;

  // Unprotected shadow twin deploys 100% of capital at same leverage (no idle reserve)
  const uInitColUsd7 = (input.totalCapitalUsd7 * input.leverageBps) / BPS_DENOM;
  let uColU = (uInitColUsd7 * pUsdc) / p0;
  let uDebtU = uInitColUsd7 - input.totalCapitalUsd7;
  let uLiquidated = false;

  const out: CrashSimPoint[] = [];

  for (let i = 0; i < input.priceTrajectory14.length; i++) {
    const p = input.priceTrajectory14[i]!;
    let action = "HOLD";

    const kHfBefore = computeHealthFactor7(
      kColU,
      p,
      input.cFactor7,
      kDebtU,
      pUsdc,
      input.lFactor7,
    );

    if (kHfBefore <= input.triggerHf7 && kDebtU > 0n) {
      const s1 = computeStage1Repay(
        kColU,
        p,
        input.cFactor7,
        kDebtU,
        pUsdc,
        input.lFactor7,
        input.targetHf7,
        kReserve,
      );
      if (s1 > 0n) {
        kReserve -= s1;
        kDebtU -= s1;
        action = "STAGE1_RESERVE_REPAY";
      }

      const kHfMid = computeHealthFactor7(
        kColU,
        p,
        input.cFactor7,
        kDebtU,
        pUsdc,
        input.lFactor7,
      );
      if (kHfMid < input.targetHf7 && kDebtU > 0n && kColU > 0n) {
        const plan = computeStage2Swap(
          kColU,
          p,
          input.cFactor7,
          kDebtU,
          pUsdc,
          input.lFactor7,
          input.targetHf7,
          input.estCostBps,
          input.maxCostBps,
        );
        const sell = plan.sellColU < kColU ? plan.sellColU : kColU;
        if (sell > 0n) {
          const grossUsd = (sell * p) / pUsdc;
          const netOut = plan.expectedOutU < kDebtU ? plan.expectedOutU : kDebtU;
          const fee = grossUsd > netOut ? grossUsd - netOut : 0n;
          kColU -= sell;
          kDebtU -= netOut;
          kFees += fee;
          kSoldUsd += grossUsd;
          action = s1 > 0n ? "HYBRID_RESERVE_AND_SWAP" : "STAGE2_MODE_B_SWAP";
        }
      }
    }

    const kHfAfter = computeHealthFactor7(kColU, p, input.cFactor7, kDebtU, pUsdc, input.lFactor7);
    const kEquity = (kColU * p) / pUsdc - kDebtU + kReserve;

    let uHf = computeHealthFactor7(uColU, p, input.cFactor7, uDebtU, pUsdc, input.lFactor7);
    if (!uLiquidated && uHf < SCALAR_7 && uDebtU > 0n) {
      // Blend auction liquidation ~5% penalty on seized collateral covering 50% of debt
      uLiquidated = true;
      const repay = uDebtU / 2n;
      const seizeUsd = (repay * 10_500n) / BPS_DENOM;
      const seizeCol = (seizeUsd * pUsdc) / p;
      uColU = uColU > seizeCol ? uColU - seizeCol : 0n;
      uDebtU -= repay;
      uHf = computeHealthFactor7(uColU, p, input.cFactor7, uDebtU, pUsdc, input.lFactor7);
    }
    const uEquity = (uColU * p) / pUsdc - uDebtU;

    out.push({
      step: i,
      price14: p,
      kyroosEquity7: kEquity,
      kyroosHf7: kHfAfter,
      kyroosAction: action,
      kyroosSwapFees7: kFees,
      kyroosColSoldUsd7: kSoldUsd,
      unprotectedEquity7: uEquity,
      unprotectedHf7: uHf,
      unprotectedLiquidated: uLiquidated,
    });
  }

  return out;
}
