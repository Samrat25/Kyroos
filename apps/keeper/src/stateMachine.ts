import { createHash } from "node:crypto";
import { checkOracleBand, type LivePolicyView } from "@kyroos/sdk";
import type { KeeperState } from "./db.js";

export const MAX_CPU_INSTRUCTIONS = 400_000_000;
export const MAX_ACCOUNTS_PER_LEDGER = 2;

type RuleBudget = Pick<LivePolicyView, "reserveOnly" | "minUsdcBalance" | "maxRepayPerAction" |
  "dailyCap" | "dailyRepaid" | "windowStartLedger">;

// Mirror the policy window in ledgers. Only the signed rule can disable sales.
export function reserveAllowance(balance: bigint, rule: RuleBudget | null, ledger: number) {
  if (!rule?.reserveOnly) return { reserveUsdc7: balance };
  const minimum = rule.minUsdcBalance;
  const used = ledger - rule.windowStartLedger >= 17_280 ? 0n : rule.dailyRepaid;
  const daily = rule.dailyCap - used;
  const surplus = balance - minimum;
  const cap = daily < rule.maxRepayPerAction ? daily : rule.maxRepayPerAction;
  if (minimum < 0n || used < 0n || !Number.isSafeInteger(rule.windowStartLedger)) {
    return { reserveUsdc7: 0n, reserveStop: "InvalidReserveSettings" };
  }
  if (surplus <= 0n) return { reserveUsdc7: 0n, reserveStop: "MinimumBalance" };
  if (cap <= 0n) return { reserveUsdc7: 0n, reserveStop: "DailyCapExhausted" };
  return { reserveUsdc7: surplus < cap ? surplus : cap };
}

export interface MonitoredVault {
  reserveStop?: string;
  smartAccount: string;
  hf7: bigint;
  guardOk?: boolean;
  reserveUsdc7?: bigint;
  triggerHf7: bigint;
  warnMargin7: bigint;
  lastActionLedger: number;
  cooldownLedgers: number;
  paused: boolean;
  estSwapCostBps: bigint;
  maxCostBps: bigint;
}

export interface OracleSnapshot {
  pRef14: bigint | null;
  tsRef: number | null;
  pSec14: bigint | null;
  tsSec: number | null;
  nowSecs: number;
  maxAgeSecs: number;
  maxDevBps: bigint;
  pRefSpot14?: bigint | null;
  pSecSpot14?: bigint | null;
  maxSpotDevBps?: bigint;
}

export interface SimResult {
  ok: boolean;
  cpuInstructions: number;
  needsRestore: boolean;
  errorCode?: string;
}

export interface RoundDecision {
  smartAccount: string;
  nextState: KeeperState;
  effectiveTrigger7: bigint;
  shouldAct: boolean;
  actionId: string;
  reason: string;
}

/**
 * Computes deterministic staggered trigger band in [triggerHf7, triggerHf7 + 0.04]
 * to prevent multi-vault slippage crowding inside a single 5-second ledger.
 */
export function computeStaggeredTrigger7(smartAccount: string, baseTrigger7: bigint): bigint {
  const hash = createHash("sha256").update(smartAccount).digest();
  const bandIdx = hash[0]! % 5; // 5 bands: +0.00, +0.01, +0.02, +0.03, +0.04
  return baseTrigger7 + BigInt(bandIdx) * 100_000n;
}

export function buildDeterministicActionId(smartAccount: string, ledger: number, cooldown: number): string {
  const bucket = Math.floor(ledger / Math.max(cooldown, 1));
  return createHash("sha256").update(`${smartAccount}:${bucket}`).digest("hex");
}

export function evaluateOracleHealth(o: OracleSnapshot): { ok: boolean; reason: string } {
  if (
    o.pRef14 === null ||
    o.pSec14 === null ||
    o.tsRef === null ||
    o.tsSec === null ||
    o.tsSec > o.nowSecs || o.tsRef > o.nowSecs ||
    o.tsSec <= 0 || o.tsRef <= 0 ||
    o.pRef14 <= 0n ||
    o.pSec14 <= 0n
  ) {
    return { ok: false, reason: "OracleUnavailable" };
  }
  if (o.nowSecs - o.tsRef > o.maxAgeSecs) {
    return { ok: false, reason: "ReflectorStale" };
  }
  if (o.nowSecs - o.tsSec > o.maxAgeSecs) {
    return { ok: false, reason: "SecondaryStale" };
  }
  if (!checkOracleBand(o.pRef14, o.pSec14, o.maxDevBps)) {
    return { ok: false, reason: "OracleDivergence" };
  }
  if (
    o.pRefSpot14 !== undefined &&
    o.pSecSpot14 !== undefined &&
    o.pRefSpot14 !== null &&
    o.pSecSpot14 !== null
  ) {
    const spotBand = o.maxSpotDevBps ?? o.maxDevBps * 2n;
    if (!checkOracleBand(o.pRefSpot14, o.pSecSpot14, spotBand)) {
      return { ok: false, reason: "OracleDivergence" };
    }
  }
  return { ok: true, reason: "OK" };
}

export function evaluateVaultDecisions(
  vaults: MonitoredVault[],
  oracle: OracleSnapshot,
  currentLedger: number,
  simLookup?: (smartAccount: string) => SimResult,
): RoundDecision[] {
  const oracleCheck = evaluateOracleHealth(oracle);
  const decisions: RoundDecision[] = [];
  let actedThisLedger = 0;

  for (const v of vaults) {
    const effTrigger = computeStaggeredTrigger7(v.smartAccount, v.triggerHf7);
    const actionId = buildDeterministicActionId(v.smartAccount, currentLedger, v.cooldownLedgers);

    if (!oracleCheck.ok || v.guardOk === false) {
      decisions.push({
        smartAccount: v.smartAccount,
        nextState: "PAUSED_ORACLE_HALT",
        effectiveTrigger7: effTrigger,
        shouldAct: false,
        actionId,
        reason: oracleCheck.ok ? "GuardUnavailable" : oracleCheck.reason,
      });
      continue;
    }

    if (
      v.lastActionLedger > 0 &&
      currentLedger < v.lastActionLedger + v.cooldownLedgers
    ) {
      decisions.push({
        smartAccount: v.smartAccount,
        nextState: "COOLDOWN",
        effectiveTrigger7: effTrigger,
        shouldAct: false,
        actionId,
        reason: "CooldownActive",
      });
      continue;
    }

    if (v.paused) {
      decisions.push({
        smartAccount: v.smartAccount,
        nextState: "WATCH",
        effectiveTrigger7: effTrigger,
        shouldAct: false,
        actionId,
        reason: "PolicyPaused",
      });
      continue;
    }

    if (v.reserveStop && v.hf7 <= v.triggerHf7) {
      decisions.push({
        smartAccount: v.smartAccount, nextState: "WARN", effectiveTrigger7: effTrigger,
        shouldAct: false, actionId, reason: v.reserveStop,
      });
      continue;
    }

    // A swap limit must not prevent a reserve-first repayment.
    if (v.hf7 <= v.triggerHf7 && (v.reserveUsdc7 ?? 0n) === 0n && v.estSwapCostBps > v.maxCostBps) {
      decisions.push({
        smartAccount: v.smartAccount,
        nextState: "REFUSED_THIN_POOL",
        effectiveTrigger7: effTrigger,
        shouldAct: false,
        actionId,
        reason: `Est cost ${v.estSwapCostBps} bps exceeds cap ${v.maxCostBps} bps`,
      });
      continue;
    }

    // The staggered band gives early warning. Only the owner's actual trigger
    // permits execution, otherwise #1205 would consume the deduplication slot.
    if (v.hf7 <= v.triggerHf7) {
      if (actedThisLedger >= MAX_ACCOUNTS_PER_LEDGER) {
        decisions.push({
          smartAccount: v.smartAccount,
          nextState: "WARN",
          effectiveTrigger7: effTrigger,
          shouldAct: false,
          actionId,
          reason: "Deferred by per-ledger crowding cap",
        });
        continue;
      }

      if (simLookup) {
        const sim = simLookup(v.smartAccount);
        if (!sim.ok) {
          decisions.push({
            smartAccount: v.smartAccount,
            nextState: sim.errorCode === "ThinPoolRefusal" ? "REFUSED_THIN_POOL" : "WARN",
            effectiveTrigger7: effTrigger,
            shouldAct: false,
            actionId,
            reason: sim.errorCode ?? "SimulationFailed",
          });
          continue;
        }
        if (sim.cpuInstructions > MAX_CPU_INSTRUCTIONS) {
          decisions.push({
            smartAccount: v.smartAccount,
            nextState: "WARN",
            effectiveTrigger7: effTrigger,
            shouldAct: false,
            actionId,
            reason: `CPU ${sim.cpuInstructions} exceeds 400M budget`,
          });
          continue;
        }
      }

      actedThisLedger++;
      decisions.push({
        smartAccount: v.smartAccount,
        nextState: "ACT",
        effectiveTrigger7: effTrigger,
        shouldAct: true,
        actionId,
        reason: `HF ${v.hf7} <= policy trigger ${v.triggerHf7}`,
      });
      continue;
    }

    if (v.hf7 <= effTrigger + v.warnMargin7) {
      decisions.push({
        smartAccount: v.smartAccount,
        nextState: "WARN",
        effectiveTrigger7: effTrigger,
        shouldAct: false,
        actionId,
        reason: "Approaching trigger band",
      });
      continue;
    }

    decisions.push({
      smartAccount: v.smartAccount,
      nextState: "WATCH",
      effectiveTrigger7: effTrigger,
      shouldAct: false,
      actionId,
      reason: "Healthy",
    });
  }

  return decisions;
}
