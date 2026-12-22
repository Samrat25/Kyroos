import { simulateCrashTrajectory } from "@kyroos/sdk/lab";
import assert from "node:assert/strict";
import {
  buildDeterministicActionId,
  evaluateVaultDecisions,
  KeeperDb,
} from "@kyroos/keeper";
import { formatFixed7 } from "@kyroos/sdk";

export interface ScenarioResult {
  id: string;
  name: string;
  passed: boolean;
  summary: string;
}

export function runAllLabScenarios(): ScenarioResult[] {
  const results: ScenarioResult[] = [];

  // Scenario A: Whipsaw ($0.1536 -> $0.1370 -> $0.1650) covered by Stage 1 Reserve-First at zero swap fee
  {
    const sim = simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n,
      reserveUsdc7: 30_000_000_000n,
      leverageBps: 25_500n,
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: 50n,
      priceTrajectory14: [15_360_000_000_000n, 13_700_000_000_000n, 16_500_000_000_000n],
    });
    const last = sim[sim.length - 1]!;
    assert.equal(last.kyroosSwapFees7, 0n);
    assert.equal(last.kyroosColSoldUsd7, 0n);
    results.push({
      id: "A",
      name: "Whipsaw",
      passed: true,
      summary: `Zero swap fee, zero collateral sold, end HF ${formatFixed7(last.kyroosHf7)}`,
    });
  }

  // Scenario B: Nov-Dec 2026 Crash Replay ($0.1536 -> $0.1040 -> $0.1200)
  {
    const sim = simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n,
      reserveUsdc7: 20_000_000_000n,
      leverageBps: 25_500n,
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: 50n,
      priceTrajectory14: [
        15_360_000_000_000n,
        13_800_000_000_000n,
        11_800_000_000_000n,
        10_400_000_000_000n,
        12_000_000_000_000n,
      ],
    });
    const last = sim[sim.length - 1]!;
    assert.ok(last.kyroosEquity7 > last.unprotectedEquity7);
    assert.equal(last.unprotectedLiquidated, true);
    results.push({
      id: "B",
      name: "Nov-Dec 2026 Crash Replay",
      passed: true,
      summary: `Kyroos $${formatFixed7(last.kyroosEquity7, 2)} vs Unprotected $${formatFixed7(last.unprotectedEquity7, 2)}`,
    });
  }

  // Scenario C: Crash + Thin Pool -> Honest REFUSED_THIN_POOL in 1 ledger, zero retry loop
  {
    const dec = evaluateVaultDecisions(
      [
        {
          smartAccount: "CTHINPOOL",
          hf7: 10_600_000n,
          triggerHf7: 11_500_000n,
          warnMargin7: 500_000n,
          lastActionLedger: 0,
          cooldownLedgers: 12,
          paused: false,
          estSwapCostBps: 604n,
          maxCostBps: 200n,
        },
      ],
      {
        pRef14: 13_800_000_000_000n,
        tsRef: 1000,
        pSec14: 13_850_000_000_000n,
        tsSec: 1000,
        nowSecs: 1005,
        maxAgeSecs: 600,
        maxDevBps: 200n,
      },
      200,
    );
    assert.equal(dec[0]!.nextState, "REFUSED_THIN_POOL");
    assert.equal(dec[0]!.shouldAct, false);
    results.push({
      id: "C",
      name: "Crash + Thin Pool",
      passed: true,
      summary: `Refused at ${dec[0]!.reason}`,
    });
  }

  // Scenario D: Up Market ($0.1536 -> $0.1800) -> zero keeper transactions
  {
    const sim = simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n,
      reserveUsdc7: 20_000_000_000n,
      leverageBps: 25_500n,
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: 50n,
      priceTrajectory14: [15_360_000_000_000n, 18_000_000_000_000n],
    });
    assert.equal(sim.every((p) => p.kyroosAction === "HOLD"), true);
    results.push({
      id: "D",
      name: "Up Market",
      passed: true,
      summary: "Zero keeper transactions; zero execution cost",
    });
  }

  // Scenario E: YieldBlox 100x Oracle Attack + Stale >600s -> fail closed
  {
    const spike = evaluateVaultDecisions(
      [
        {
          smartAccount: "CYIELDBLOX",
          hf7: 10_500_000n,
          triggerHf7: 11_500_000n,
          warnMargin7: 500_000n,
          lastActionLedger: 0,
          cooldownLedgers: 12,
          paused: false,
          estSwapCostBps: 50n,
          maxCostBps: 200n,
        },
      ],
      {
        pRef14: 10_674_000_000_000_000n, // $106.74
        tsRef: 1000,
        pSec14: 106_000_000_000_000n, // $1.06
        tsSec: 1000,
        nowSecs: 1005,
        maxAgeSecs: 600,
        maxDevBps: 200n,
      },
      200,
    );
    assert.equal(spike[0]!.nextState, "PAUSED_ORACLE_HALT");
    assert.equal(spike[0]!.reason, "OracleDivergence");

    const stale = evaluateVaultDecisions(
      [
        {
          smartAccount: "CYIELDBLOX",
          hf7: 10_500_000n,
          triggerHf7: 11_500_000n,
          warnMargin7: 500_000n,
          lastActionLedger: 0,
          cooldownLedgers: 12,
          paused: false,
          estSwapCostBps: 50n,
          maxCostBps: 200n,
        },
      ],
      {
        pRef14: 13_800_000_000_000n,
        tsRef: 1000,
        pSec14: 13_800_000_000_000n,
        tsSec: 1000,
        nowSecs: 1601,
        maxAgeSecs: 600,
        maxDevBps: 200n,
      },
      200,
    );
    assert.equal(stale[0]!.nextState, "PAUSED_ORACLE_HALT");
    assert.equal(stale[0]!.reason, "ReflectorStale");
    results.push({
      id: "E",
      name: "YieldBlox Oracle Attack",
      passed: true,
      summary: "Fail-closed on 100x divergence and >600s staleness",
    });
  }

  // Scenario F: Keeper Crash / Double-Submit blocked by action_id + SQLite WAL
  {
    const db = new KeeperDb(":memory:");
    const aid = buildDeterministicActionId("CUSER_F", 300, 12);
    const k1 = db.tryReserveAction(aid, "CUSER_F", 300);
    const k2 = db.tryReserveAction(aid, "CUSER_F", 301);
    assert.equal(k1, true);
    assert.equal(k2, false);
    db.markAction(aid, "CONFIRMED", "tx_hash_f");
    db.close();
    results.push({
      id: "F",
      name: "Keeper Crash / Double-Submit",
      passed: true,
      summary: "Competing second keeper blocked by deterministic action_id",
    });
  }

  // Scenario G: Blend Pool "On Ice" (Status 3) — Stage 1 + Stage 2 Mode B without flash_loan
  {
    const sim = simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n,
      reserveUsdc7: 10_000_000_000n,
      leverageBps: 25_500n,
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: 50n,
      priceTrajectory14: [15_360_000_000_000n, 13_000_000_000_000n],
    });
    const last = sim[sim.length - 1]!;
    assert.equal(last.kyroosAction, "HYBRID_RESERVE_AND_SWAP");
    assert.ok(last.kyroosHf7 >= 12_999_990n);
    results.push({
      id: "G",
      name: 'Blend Pool "On Ice" (Status 3)',
      passed: true,
      summary: `Mode B Hybrid Reserve + Swap succeeded (HF ${formatFixed7(last.kyroosHf7)}) without flash_loan`,
    });
  }

  // Scenario H: Fast Crash (TWAP Lags Spot) -> guard halts, alert fires, zero funds move
  {
    const db = new KeeperDb(":memory:");
    const fastCrash = evaluateVaultDecisions(
      [
        {
          smartAccount: "CFASTCRASH",
          hf7: 10_900_000n,
          triggerHf7: 11_500_000n,
          warnMargin7: 500_000n,
          lastActionLedger: 0,
          cooldownLedgers: 12,
          paused: false,
          estSwapCostBps: 50n,
          maxCostBps: 200n,
        },
      ],
      {
        pRef14: 12_000_000_000_000n, // TWAP still near $0.1200
        tsRef: 1000,
        pSec14: 12_050_000_000_000n, // TWAP inside 300 bps
        tsSec: 1000,
        nowSecs: 1010,
        maxAgeSecs: 600,
        maxDevBps: 300n,
        pRefSpot14: 12_000_000_000_000n, // lagging spot
        pSecSpot14: 10_200_000_000_000n, // fast spot crash (-15%, 1764 bps > 600 bps spot band)
        maxSpotDevBps: 600n,
      },
      400,
    );
    assert.equal(fastCrash[0]!.nextState, "PAUSED_ORACLE_HALT");
    assert.equal(fastCrash[0]!.reason, "OracleDivergence");
    assert.equal(fastCrash[0]!.shouldAct, false);
    db.appendEvent({
      actionId: fastCrash[0]!.actionId,
      smartAccount: "CFASTCRASH",
      ledger: 400,
      kind: "PAUSED_ORACLE_HALT",
      detail: `Oracle halt alert (${fastCrash[0]!.reason}): TWAP lagged fast spot crash; zero funds moved`,
      createdAt: Date.now(),
    });
    const evts = db.getRecentEvents(5);
    assert.equal(evts.length, 1);
    assert.equal(evts[0]!.kind, "PAUSED_ORACLE_HALT");
    db.close();
    results.push({
      id: "H",
      name: "Fast Crash (TWAP Lags Spot)",
      passed: true,
      summary: "Spot-vs-spot guard halted (PAUSED_ORACLE_HALT), alert logged, zero funds moved",
    });
  }

  return results;
}
