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
