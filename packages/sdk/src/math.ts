export const SCALAR_7 = 10_000_000n;
export const SCALAR_12 = 1_000_000_000_000n;
export const SCALAR_14 = 100_000_000_000_000n;
export const BPS_DENOM = 10_000n;

export function mulDivFloor(a: bigint, b: bigint, denom: bigint): bigint {
  if (a < 0n || b < 0n || denom <= 0n) {
    throw new RangeError("mulDivFloor requires non-negative operands and positive denominator");
  }
  return (a * b) / denom;
}

export function mulDivCeil(a: bigint, b: bigint, denom: bigint): bigint {
  if (a < 0n || b < 0n || denom <= 0n) {
    throw new RangeError("mulDivCeil requires non-negative operands and positive denominator");
  }
  const prod = a * b;
  return (prod + denom - 1n) / denom;
}

export function underlyingCollateralFloor(bTokens: bigint, bRate: bigint): bigint {
  return mulDivFloor(bTokens, bRate, SCALAR_12);
}

export function underlyingDebtCeil(dTokens: bigint, dRate: bigint): bigint {
  return mulDivCeil(dTokens, dRate, SCALAR_12);
}

export function dTokensBurnedFloor(repayU: bigint, dRate: bigint): bigint {
  return mulDivFloor(repayU, SCALAR_12, dRate);
}

export function bTokensBurnedCeil(withdrawU: bigint, bRate: bigint): bigint {
  return mulDivCeil(withdrawU, SCALAR_12, bRate);
}

export function computeHealthFactor7(
  colU: bigint,
  pCol14: bigint,
  cFactor7: bigint,
  debtU: bigint,
  pDebt14: bigint,
  lFactor7: bigint,
): bigint {
  if (debtU === 0n) {
    return 999_999_999n;
  }
  const num = colU * pCol14 * cFactor7 * lFactor7;
  const den = debtU * pDebt14 * SCALAR_7;
  return num / den;
}

export interface CollateralTerm {
  colU: bigint;
  p14: bigint;
  cFactor7: bigint;
}

export interface DebtTerm {
  debtU: bigint;
  p14: bigint;
  lFactor7: bigint;
}

export function computePoolHf7(colTerms: CollateralTerm[], debtTerms: DebtTerm[]): bigint {
  let effColSum = 0n;
  for (const t of colTerms) {
    effColSum += t.colU * t.p14 * t.cFactor7;
  }
  let effDebtSum = 0n;
  for (const d of debtTerms) {
    if (d.debtU === 0n) continue;
    effDebtSum += mulDivCeil(d.debtU * d.p14, SCALAR_7 * SCALAR_7, d.lFactor7);
  }
  if (effDebtSum === 0n) {
    return 999_999_999n;
  }
  return (effColSum * SCALAR_7) / effDebtSum;
}

export function computeStage1Repay(
  colU: bigint,
  pCol14: bigint,
  cFactor7: bigint,
  debtU: bigint,
  pDebt14: bigint,
  lFactor7: bigint,
  targetHf7: bigint,
  reserveUsdc: bigint,
): bigint {
  const num = colU * pCol14 * cFactor7 * lFactor7;
  const den = targetHf7 * pDebt14 * SCALAR_7;
  const targetDebtU = num / den;
  if (debtU <= targetDebtU) return 0n;
  const needed = debtU - targetDebtU;
  return needed < reserveUsdc ? needed : reserveUsdc;
}

export interface Stage2Plan {
  sellColU: bigint;
  minOutU: bigint;
  expectedOutU: bigint;
}

export function computeStage2Swap(
  colU: bigint,
  pCol14: bigint,
  cFactor7: bigint,
  debtU: bigint,
  pDebt14: bigint,
  lFactor7: bigint,
  targetHf7: bigint,
  estCostBps: bigint,
  maxCostBps: bigint,
): Stage2Plan {
  const termDebt = targetHf7 * debtU * pDebt14 * SCALAR_7;
  const termCol = colU * pCol14 * cFactor7 * lFactor7;
  if (termDebt <= termCol) {
    return { sellColU: 0n, minOutU: 0n, expectedOutU: 0n };
  }
  const gap = termDebt - termCol;
  const lhs18 = targetHf7 * (BPS_DENOM - estCostBps) * SCALAR_7;
  const rhs18 = cFactor7 * lFactor7 * BPS_DENOM;
  if (lhs18 <= rhs18) {
    throw new RangeError("Target HF and cost parameters yield non-positive deleverage slope");
  }
  const slope18 = lhs18 - rhs18;
  const num = gap * BPS_DENOM;
  const den = pCol14 * slope18;
  const sellColU = (num + den - 1n) / den;

  const outDen = pDebt14 * BPS_DENOM;
  const minOutU = (sellColU * pCol14 * (BPS_DENOM - maxCostBps)) / outDen;
  const expectedOutU = (sellColU * pCol14 * (BPS_DENOM - estCostBps)) / outDen;
  return { sellColU, minOutU, expectedOutU };
}

export function normalizePrice(raw: bigint | number | string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) {
    throw new RangeError(`normalizePrice invalid decimals: ${decimals}`);
  }
  const value = BigInt(raw);
  if (value <= 0n) {
    throw new RangeError("normalizePrice requires positive raw price");
  }
  if (decimals === 14) return value;
  if (decimals < 14) {
    return value * 10n ** BigInt(14 - decimals);
  }
  const scaled = value / 10n ** BigInt(decimals - 14);
  if (scaled <= 0n) {
    throw new RangeError("normalizePrice scaled to zero");
  }
  return scaled;
}

export function normalizeTimestamp(ts: bigint | number | string): number {
  const value = BigInt(ts);
  if (value < 0n) {
    throw new RangeError("normalizeTimestamp requires non-negative timestamp");
  }
  if (value === 0n) return 0;
  return value > 10_000_000_000n ? Number(value / 1000n) : Number(value);
}

/** Downscales a 14-decimal SEP-40 price (e.g. DualOracleGuard `p_min_14`) to `targetDecimals` (default 7). */
export function downscalePrice14To(p14: bigint | number | string, targetDecimals = 7): bigint {
  if (!Number.isInteger(targetDecimals) || targetDecimals < 0 || targetDecimals > 14) {
    throw new RangeError(`downscalePrice14To invalid decimals: ${targetDecimals}`);
  }
  const value = BigInt(p14);
  if (value <= 0n) {
    throw new RangeError("downscalePrice14To requires positive 14-decimal price");
  }
  if (targetDecimals === 14) return value;
  const scaled = value / 10n ** BigInt(14 - targetDecimals);
  if (scaled <= 0n) {
    throw new RangeError("downscalePrice14To scaled to zero");
  }
  return scaled;
}

export function checkOracleBand(pA: bigint, pB: bigint, maxDevBps: bigint): boolean {
  if (pA <= 0n || pB <= 0n || maxDevBps < 0n) return false;
  const diff = pA >= pB ? pA - pB : pB - pA;
  const minP = pA < pB ? pA : pB;
  return diff * BPS_DENOM <= maxDevBps * minP;
}

export function formatFixed7(val: bigint, decimals = 4): string {
  const neg = val < 0n;
  const abs = neg ? -val : val;
  const whole = abs / SCALAR_7;
  const frac = (abs % SCALAR_7).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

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
  const p0 = input.priceTrajectory14[0] ?? 15_360_000_000_000n;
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
