import { checkOracleBand, type OracleStatusKind } from "@kyroos/sdk";

export interface PriceBarDerivedState {
  statusLabel: "OK" | "DIVERGENCE" | "STALE" | "UNAVAILABLE";
  isOk: boolean;
  refDisplay: string;
  secDisplay: string;
  refSpotDisplay: string | null;
  secSpotDisplay: string | null;
  blendDisplay: string;
  devBps: number | null;
  spreadPct: number;
}

function formatUsd14(val: bigint | null | undefined): string | null {
  if (val === null || val === undefined || val <= 0n) return null;
  return `$${(Number(val) / 1e14).toFixed(4)}`;
}

export function derivePriceBarState(input: {
  pRef14: bigint | null;
  pSec14: bigint | null;
  pRefSpot14?: bigint | null;
  pSecSpot14?: bigint | null;
  blendPoolOracle14?: bigint | null;
  oracleStatus?: OracleStatusKind;
  maxDevBps: bigint;
}): PriceBarDerivedState {
  const missingSource =
    input.pRef14 === null || input.pSec14 === null || input.pRef14 <= 0n || input.pSec14 <= 0n;

  if (missingSource || input.oracleStatus === "UNAVAILABLE") {
    return {
      statusLabel: "UNAVAILABLE",
      isOk: false,
      refDisplay: formatUsd14(input.pRef14) ?? "Unavailable",
      secDisplay: formatUsd14(input.pSec14) ?? "Unavailable",
      refSpotDisplay: formatUsd14(input.pRefSpot14),
      secSpotDisplay: formatUsd14(input.pSecSpot14),
      blendDisplay: formatUsd14(input.blendPoolOracle14) ?? "Unavailable",
      devBps: null,
      spreadPct: 100,
    };
  }

  const pRef = input.pRef14!;
  const pSec = input.pSec14!;
  const diff = pRef >= pSec ? pRef - pSec : pSec - pRef;
  const minP = pRef < pSec ? pRef : pSec;
  const devBps = minP > 0n ? Number((diff * 10_000n) / minP) : null;
  const bandOk = checkOracleBand(pRef, pSec, input.maxDevBps);

  let statusLabel: PriceBarDerivedState["statusLabel"] = "OK";
  if (input.oracleStatus === "HALT_DIVERGENCE" || !bandOk) {
    statusLabel = "DIVERGENCE";
  } else if (input.oracleStatus === "HALT_STALE") {
    statusLabel = "STALE";
  }

  const isOk = statusLabel === "OK";
  const spreadPct =
    devBps !== null ? Math.min(100, Math.max(2, (devBps / Math.max(1, Number(input.maxDevBps))) * 100)) : 100;

  return {
    statusLabel,
    isOk,
    refDisplay: formatUsd14(pRef)!,
    secDisplay: formatUsd14(pSec)!,
    refSpotDisplay: formatUsd14(input.pRefSpot14),
    secSpotDisplay: formatUsd14(input.pSecSpot14),
    blendDisplay: formatUsd14(input.blendPoolOracle14) ?? "Unavailable",
    devBps,
    spreadPct,
  };
}

/** Supply and repay remain available during a price halt. */
export function blocksLendingAction(
  action: "supply" | "borrow" | "repay" | "withdraw",
  debt7: bigint | undefined,
  hasValidatedProjection: boolean,
): boolean {
  if (action === "borrow") return !hasValidatedProjection;
  if (action === "withdraw") return debt7 === undefined || (debt7 > 0n && !hasValidatedProjection);
  return false;
}
