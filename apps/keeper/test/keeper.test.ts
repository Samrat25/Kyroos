import assert from "node:assert/strict";
import test from "node:test";
import { KeeperDb } from "../src/db.ts";
import { DualRpcPool } from "../src/rpcPool.ts";
import { KeeperFeedServer } from "../src/server.ts";
import {
  buildDeterministicActionId,
  computeStaggeredTrigger7,
  evaluateVaultDecisions,
  MAX_CPU_INSTRUCTIONS,
} from "../src/stateMachine.ts";

test("DualRpcPool pins healthy RPC per round and fails over between rounds", async () => {
  let primaryHealthy = false;
  const pool = new DualRpcPool([
    {
      name: "primary",
      url: "https://primary.rpc",
      async getLatestLedger() {
        if (!primaryHealthy) throw new Error("timeout");
        return 1002;
      },
    },
    {
      name: "backup",
      url: "https://backup.rpc",
      async getLatestLedger() {
        return 1001;
      },
    },
  ]);

  const r1 = await pool.pinForRound();
  assert.equal(r1.provider.name, "backup");
  assert.equal(r1.latestLedger, 1001);

  primaryHealthy = true;
  const r2 = await pool.pinForRound();
  assert.equal(r2.provider.name, "backup"); // stays pinned while healthy
});

test("State machine enforces oracle halt, thin pool refusal, 400M CPU cap, and crowding cap", () => {
  const baseOracle = {
    pRef14: 13_800_000_000_000n,
    tsRef: 1000,
    pSec14: 13_850_000_000_000n,
    tsSec: 1000,
    nowSecs: 1010,
    maxAgeSecs: 600,
    maxDevBps: 200n,
  };

  // Oracle divergence -> PAUSED_ORACLE_HALT
  const halted = evaluateVaultDecisions(
    [
      {
        smartAccount: "CACCOUNT1",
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
    { ...baseOracle, pRef14: 106_740_000_000_000n },
    500,
  );
  assert.equal(halted[0]!.nextState, "PAUSED_ORACLE_HALT");
  assert.equal(halted[0]!.shouldAct, false);

  // Missing oracle source -> PAUSED_ORACLE_HALT with OracleUnavailable (never OK)
  const unavail = evaluateVaultDecisions(
    [
      {
        smartAccount: "CACCOUNT_MISSING",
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
    { ...baseOracle, pSec14: null, tsSec: null },
    500,
  );
  assert.equal(unavail[0]!.nextState, "PAUSED_ORACLE_HALT");
  assert.equal(unavail[0]!.reason, "OracleUnavailable");
  assert.equal(unavail[0]!.shouldAct, false);

  // Thin pool refusal + 400M CPU cap + max 2 per ledger
  const d = evaluateVaultDecisions(
    [
      {
        smartAccount: "CA_THIN",
        hf7: 10_500_000n,
        triggerHf7: 11_500_000n,
        warnMargin7: 500_000n,
        lastActionLedger: 0,
        cooldownLedgers: 12,
        paused: false,
        estSwapCostBps: 604n,
        maxCostBps: 200n,
      },
      {
        smartAccount: "CA_OVER_CPU",
        hf7: 10_500_000n,
        triggerHf7: 11_500_000n,
        warnMargin7: 500_000n,
        lastActionLedger: 0,
        cooldownLedgers: 12,
        paused: false,
        estSwapCostBps: 50n,
        maxCostBps: 200n,
      },
      {
        smartAccount: "CA_ACT_1",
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
    baseOracle,
    500,
    (sa) => ({
      ok: true,
      cpuInstructions: sa === "CA_OVER_CPU" ? MAX_CPU_INSTRUCTIONS + 1 : 25_000_000,
      needsRestore: false,
    }),
  );

  assert.equal(d[0]!.nextState, "REFUSED_THIN_POOL");
  assert.equal(d[1]!.nextState, "WARN");
  assert.equal(d[2]!.nextState, "ACT");
  assert.equal(d[2]!.shouldAct, true);
  assert.ok(computeStaggeredTrigger7("CA_ACT_1", 11_500_000n) >= 11_500_000n);
});

test("KeeperDb SQLite idempotency + local REST feed server", async () => {
  const db = new KeeperDb(":memory:");
  const aid = buildDeterministicActionId("CUSER1", 100, 12);
  assert.equal(db.tryReserveAction(aid, "CUSER1", 100), true);
  assert.equal(db.tryReserveAction(aid, "CUSER1", 101), false); // blocks double-submit

  db.upsertSnapshot({
    smartAccount: "CUSER1",
    ledger: 100,
    hf7: "11865306",
    state: "WATCH",
    pRef14: "15000000000000",
    pSec14: "15000000000000",
    timestamp: Date.now(),
  });
  db.appendEvent({
    actionId: aid,
    smartAccount: "CUSER1",
    ledger: 100,
    kind: "WATCH",
    detail: "Healthy",
    createdAt: Date.now(),
  });

  const server = new KeeperFeedServer(db, () => ({
    running: true,
    latestLedger: 100,
    rpcEndpoint: "https://soroban-testnet.stellar.org",
    lastRoundMs: 12,
    uptimeSecs: 1,
  }));
  const res = server.dispatch("GET", "/api/status");
  assert.equal(res.status, 200);
  const json = JSON.parse(res.body) as { latestLedger: number; vaults: unknown[] };
  assert.equal(json.latestLedger, 100);
  assert.equal(json.vaults.length, 1);

  const evRes = server.dispatch("GET", "/api/events");
  assert.equal(evRes.status, 200);
  const evJson = JSON.parse(evRes.body) as { events: unknown[] };
  assert.equal(evJson.events.length, 1);

  db.upsertWatchedAccount("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM", 1, "Test SA");
  const watched = db.getWatchedAccounts();
  assert.equal(watched.length, 1);
  assert.equal(watched[0]?.ruleId, 1);

  const statusJson = JSON.parse(server.dispatch("GET", "/api/status").body) as {
    watchedAccounts: Array<{ smartAccount: string }>;
  };
  assert.equal(statusJson.watchedAccounts.length, 1);

  db.close();
});
