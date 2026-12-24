import assert from "node:assert/strict";
import test from "node:test";
import { KeeperDb } from "../src/db.ts";
import { DualRpcPool } from "../src/rpcPool.ts";
import { KeeperFeedServer } from "../src/server.ts";
import { scValToNative, xdr, Keypair } from "@stellar/stellar-sdk";
import { discoverInstalledSmartAccounts } from "../src/executor.ts";
import { TelegramAlerter } from "../src/alerts.ts";
import {
  buildContractDataLedgerKey,
  collectConfiguredPersistentTargets,
  watchedAccountInstances,
  runContractTtlJob,
} from "../src/ttlJob.ts";
import {
  buildDeterministicActionId,
  computeStaggeredTrigger7,
  evaluateVaultDecisions,
  reserveAllowance,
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

  const [blocked] = evaluateVaultDecisions([{
    smartAccount: "acct", guardOk: false, hf7: 10_500_000n, triggerHf7: 11_500_000n,
    warnMargin7: 500_000n, lastActionLedger: 0, cooldownLedgers: 12, paused: false,
    estSwapCostBps: 50n, maxCostBps: 200n,
  }], baseOracle, 100);
  assert.equal(blocked?.nextState, "PAUSED_ORACLE_HALT");
  assert.equal(blocked?.shouldAct, false);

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

test("keeper preserves reserve repayment under a tight swap cap and waits for the owner's trigger", () => {
  const oracle = { pRef14: 100n, pSec14: 100n, tsRef: 100, tsSec: 100, nowSecs: 101, maxAgeSecs: 60, maxDevBps: 200n };
  const vault = {
    smartAccount: "acct", hf7: 11_500_000n, triggerHf7: 11_500_000n, guardOk: true,
    warnMargin7: 500_000n, lastActionLedger: 0, cooldownLedgers: 12, paused: false,
    reserveUsdc7: 20_000_000n, estSwapCostBps: 50n, maxCostBps: 1n,
  };
  assert.equal(evaluateVaultDecisions([vault], oracle, 100)[0]?.shouldAct, true);
  assert.equal(evaluateVaultDecisions([{ ...vault, hf7: vault.triggerHf7 + 1n }], oracle, 100)[0]?.nextState, "WARN");
  assert.equal(evaluateVaultDecisions([{ ...vault, reserveUsdc7: 0n }], oracle, 100)[0]?.nextState, "REFUSED_THIN_POOL");
});

test("manual protection defaults to preview and preserves exact integer amounts over HTTP", async () => {
  const db = new KeeperDb(":memory:");
  const seen: Array<boolean | undefined> = [];
  let live = false;
  const server = new KeeperFeedServer(db, () => ({
    running: true, latestLedger: 100, rpcEndpoint: "https://soroban-testnet.stellar.org",
    mode: live ? "LIVE" : "DRY_RUN", executionEnabled: live, lastRoundMs: 0, uptimeSecs: 1,
  }), { protectAccount: async ({ dryRun }) => {
    seen.push(dryRun);
    return { result: { stage1_repaid: 9007199254740993n } };
  } }, { apiToken: "test-only" });
  const port = await server.listen(0);
  try {
    for (const [enabled, dryRun] of [[false, false], [true, undefined], [true, null], [true, false]] as const) {
      live = enabled;
      const response = await fetch(`http://127.0.0.1:${port}/api/protect`, {
        method: "POST", headers: { authorization: "Bearer test-only", "content-type": "application/json" },
        body: JSON.stringify({ smartAccount: "test-account", dryRun }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { result: { stage1_repaid: "9007199254740993" } });
    }
    assert.deepEqual(seen, [true, true, true, false]);
  } finally {
    await server.close();
    db.close();
  }
});

test("KeeperDb SQLite idempotency + local REST feed server", async () => {
  const db = new KeeperDb(":memory:");
  const aid = buildDeterministicActionId("CUSER1", 100, 12);
  assert.equal(db.tryReserveAction(aid, "CUSER1", 100), true);
  assert.equal(db.tryReserveAction(aid, "CUSER1", 101), false); // blocks double-submit

  db.markAction(aid, "SIMULATED");
  assert.throws(() => db.markAction(aid, "CONFIRMED"), /transaction hash/);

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

test("KeeperFeedServer enforces Bearer auth, CORS allowlist, and exports shadow logs as JSON/CSV", async () => {
  const db = new KeeperDb(":memory:");
  db.recordShadowDecision({
    ledger: 12345,
    smartAccount: "CUSER_TEST_1",
    hf7: "11200000",
    triggerHf7: "11500000",
    wouldHaveDone: "PROTECT",
    reason: "HF <= trigger",
  });
  db.recordMainnetShadow({
    ledger: 66040810,
    poolId: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
    poolStatus: 0,
    oracleStatus: "OK",
    account: "POOL_HEARTBEAT",
    hf7: "NONE",
    wouldHaveDone: "WATCH",
    stage1RepayUsdc7: "0",
    stage2SellXlm7: "0",
    reason: "Read-only",
    createdAt: Date.now(),
  });

  const server = new KeeperFeedServer(
    db,
    () => ({
      running: true,
      mode: "DRY_RUN",
      latestLedger: 12345,
      rpcEndpoint: "https://soroban-testnet.stellar.org",
      lastRoundMs: 10,
      uptimeSecs: 1,
      executionEnabled: false,
    }),
    {},
    { apiToken: "super-secret-token", corsOrigins: ["http://localhost:5173"] },
  );

  // Unauthenticated POST rejected with 401
  const unauth = server.dispatch("POST", "/api/accounts", { origin: "http://localhost:5173" });
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers["access-control-allow-origin"], "http://localhost:5173");

  // Bad Bearer token rejected with 401
  const badAuth = server.dispatch("POST", "/api/protect", {
    authorization: "Bearer wrong",
    origin: "http://localhost:5173",
  });
  assert.equal(badAuth.status, 401);

  // Disallowed CORS origin rejected with 403 and no allow-origin header
  const badOrigin = server.dispatch("GET", "/api/status", { origin: "https://evil.example" });
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.headers["access-control-allow-origin"], undefined);

  // Valid Bearer passes auth check on dispatch and shadow log exports JSON + CSV
  assert.equal(server.isAuthorized("Bearer super-secret-token"), true);
  const jsonExport = server.dispatch("GET", "/api/shadow-logs?format=json");
  assert.equal(jsonExport.status, 200);
  const parsedJson = JSON.parse(jsonExport.body) as { testnetShadowLogs: unknown[]; mainnetShadowLogs: unknown[] };
  assert.equal(parsedJson.testnetShadowLogs.length, 1);
  assert.equal(parsedJson.mainnetShadowLogs.length, 1);

  const csvExport = server.dispatch("GET", "/api/shadow-logs?format=csv");
  assert.equal(csvExport.status, 200);
  assert.ok(csvExport.body.includes("kind,ledger,account,hf7,trigger_or_pool,would_have_done,reason,created_at"));
  assert.ok(csvExport.body.includes("testnet_shadow,12345,CUSER_TEST_1"));
  assert.ok(csvExport.body.includes("mainnet_shadow,66040810,POOL_HEARTBEAT"));
  db.close();
});

test("discoverInstalledSmartAccounts paginates getEvents and tracks rule ids", async () => {
  const mkInstalledEvent = (sa: string, ruleId: number, token: string) => ({
    ledger: 500,
    pagingToken: token,
    topic: [
      xdr.ScVal.scvSymbol("policy_installed").toXDR("base64"),
      xdr.ScVal.scvString(sa).toXDR("base64"),
    ],
    value: xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("context_rule_id"),
        val: xdr.ScVal.scvU32(ruleId),
      }),
    ]).toXDR("base64"),
  });

  let callCount = 0;
  const res = await discoverInstalledSmartAccounts("https://mock.rpc", 100, {
    pageLimit: 1,
    fetchImpl: (async () => {
      callCount += 1;
      const body =
        callCount === 1
          ? { result: { latestLedger: 510, cursor: "cur_1", events: [mkInstalledEvent("CSA_1", 3, "cur_1")] } }
          : { result: { latestLedger: 512, cursor: "cur_2", events: [mkInstalledEvent("CSA_2", 7, "cur_2")] } };
      // Second page has events.length === pageLimit (1), so let page 3 terminate cleanly
      if (callCount === 3) {
        return new Response(JSON.stringify({ result: { latestLedger: 512, cursor: "cur_2", events: [] } }), { status: 200 });
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(callCount, 3);
  assert.deepEqual(res.accounts, [
    { smartAccount: "CSA_1", ruleId: 3 },
    { smartAccount: "CSA_2", ruleId: 7 },
  ]);
  assert.equal(res.nextCursor, "cur_2");
  void scValToNative;
});

test("TelegramAlerter sends alerts with deduplication and TTL job computes dry-run extensions", async () => {
  const sentUrls: string[] = [];
  const alerter = new TelegramAlerter({
    botToken: "test-bot-token",
    chatId: "123456",
    dedupWindowMs: 60_000,
    fetchImpl: (async (url: string | URL | Request) => {
      sentUrls.push(String(url));
      return new Response("{}", { status: 200 });
    }) as typeof fetch,
  });

  const first = await alerter.send({ severity: "ORACLE_HALT", key: "CSA_1", message: "halted" });
  const dup = await alerter.send({ severity: "ORACLE_HALT", key: "CSA_1", message: "halted" });
  assert.equal(first.sent, true);
  assert.equal(dup.sent, false);
  assert.equal(dup.skippedReason, "deduped");
  assert.equal(sentUrls.length, 1);

  const ttlRes = await runContractTtlJob({
    rpcUrl: "https://mock.rpc",
    latestLedger: 1_000_000,
    keeperKeypair: Keypair.random(),
    dryRun: true,
    thresholdLedgers: 100_000,
    contracts: [
      { label: "expiring", contractId: "CEXPIRING" },
      { label: "healthy", contractId: "CHEALTHY" },
    ],
    rpcAdapter: {
      getInstanceTtl: async (id) => (id === "CEXPIRING" ? 1_050_000 : 1_500_000),
    },
  });
  assert.equal(ttlRes[0]?.action, "DRY_RUN_WOULD_EXTEND");
  assert.equal(ttlRes[0]?.needsExtend, true);
  assert.equal(ttlRes[1]?.action, "OK");

  // Persistent entries test: AccountParams, RuleBound, Runtime, AccountRule
  const sampleSa = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
  const persistentTargets = collectConfiguredPersistentTargets([
    { smartAccount: sampleSa, ruleId: 2 },
  ]);
  assert.ok(persistentTargets.some((t) => t.keyTag?.startsWith("AccountParams(") && t.storageKind === "persistent"));
  assert.ok(persistentTargets.some((t) => t.keyTag?.startsWith("RuleBound(") && t.storageKind === "persistent"));
  assert.ok(persistentTargets.some((t) => t.keyTag?.startsWith("AccountRule(") && t.storageKind === "persistent"));

  assert.ok(persistentTargets.every(t=>!/(simulation|kusdc)/i.test(t.label)));
  assert.ok(!persistentTargets.some(t=>t.keyTag?.startsWith("Allowed")));
  const instances=watchedAccountInstances([{smartAccount:sampleSa},{smartAccount:sampleSa}]);
  assert.equal(instances.length,1);
  assert.equal(instances[0]?.storageKind,"instance");
  assert.equal(instances[0]?.contractId,sampleSa);

  // Verify XDR LedgerKey builds for persistent entries
  const firstKey = buildContractDataLedgerKey(
    persistentTargets[0]!.contractId,
    "persistent",
    persistentTargets[0]!.persistentKey,
  );
  assert.equal(firstKey.switch().name, "contractData");

  const extendedTags: string[] = [];
  const persRes = await runContractTtlJob({
    rpcUrl: "https://mock.rpc",
    latestLedger: 1_000_000,
    keeperKeypair: Keypair.random(),
    dryRun: false,
    thresholdLedgers: 100_000,
    extendToLedgers: 518_400,
    contracts: persistentTargets.slice(0, 3),
    rpcAdapter: {
      getInstanceTtl: async () => null,
      getPersistentTtl: async (_id, _k, tag) => (tag === persistentTargets[0]!.keyTag ? 1_020_000 : 1_500_000),
      extendTtl: async (_id, _ext, kind, tag) => {
        extendedTags.push(`${kind}:${tag}`);
        return "tx_pers_extended";
      },
    },
  });
  assert.equal(persRes[0]?.storageKind, "persistent");
  assert.equal(persRes[0]?.action, "EXTENDED");
  assert.equal(persRes[0]?.txHash, "tx_pers_extended");
  assert.deepEqual(extendedTags, ["persistent:"+persistentTargets[0]!.keyTag]);
  assert.equal(persRes[1]?.action, "OK");
});

test("even authorized clients cannot write oracle prices through the keeper", async () => {
  const db = new KeeperDb(":memory:");
  const server = new KeeperFeedServer(db, () => ({
    running:true, mode:"DRY_RUN", latestLedger:200, rpcEndpoint:"https://soroban-testnet.stellar.org",
    lastRoundMs:5, uptimeSecs:1,
  }), {}, {apiToken:"refresh-test-token"});
  const port = await server.listen(0);
  try {
    for (const url of ["/api/simulation/refresh-oracles","/api/simulation-oracle/pause"]) {
      const res = await fetch(`http://127.0.0.1:${port}${url}`, {
        method:"POST", headers:{authorization:"Bearer refresh-test-token"},
      });
      assert.equal(res.status,404);
    }
  } finally { await server.close(); db.close(); }
});

test("KeeperDb records bounded last-20 error diagnostics with request IDs", () => {
  const db = new KeeperDb(":memory:");
  try {
    for (let i = 1; i <= 25; i += 1) {
      db.recordError({
        reqId: `req-${i}`,
        scope: "keeper.round",
        message: `err-${i}`,
        ledger: 100 + i,
        createdAt: 1_700_000_000_000 + i,
      });
    }
    const last20 = db.getRecentErrors(20);
    assert.equal(last20.length, 20);
    assert.equal(last20[0]?.reqId, "req-25");
    assert.equal(last20[19]?.reqId, "req-6");
  } finally {
    db.close();
  }
});


const d1Rule = {
  reserveOnly: true, minUsdcBalance: 500n, maxRepayPerAction: 300n, dailyCap: 400n,
  dailyRepaid: 250n, windowStartLedger: 100,
};

test("reserve allowance preserves the signed minimum, both caps and the daily boundary", () => {
  assert.equal(reserveAllowance(501n, d1Rule, 100).reserveUsdc7, 1n);
  assert.equal(reserveAllowance(999n, d1Rule, 17379).reserveUsdc7, 150n);
  assert.equal(reserveAllowance(999n, d1Rule, 17380).reserveUsdc7, 300n);
  assert.equal(reserveAllowance(100n, { ...d1Rule, reserveOnly: false, minUsdcBalance: 0n }, 101).reserveUsdc7, 100n);
  const large = 2n ** 68n;
  assert.equal(reserveAllowance(large + 1n, { ...d1Rule, minUsdcBalance: large }, 101).reserveUsdc7, 1n);
});

test("reserve-only stop precedes swap decisions and never reserves a submission", () => {
  for (const [balance, dailyRepaid, reason] of [
    [500n, 0n, "MinimumBalance"], [499n, 0n, "MinimumBalance"], [600n, 400n, "DailyCapExhausted"],
  ] as const) {
    const budget = reserveAllowance(balance, { ...d1Rule, dailyRepaid }, 101);
    const [result] = evaluateVaultDecisions([{
      ...budget, smartAccount: "acct", hf7: 10_500_000n, triggerHf7: 11_500_000n,
      warnMargin7: 500_000n, lastActionLedger: 0, cooldownLedgers: 12, paused: false,
      estSwapCostBps: 500n, maxCostBps: 200n,
    }], { pRef14: 100n, pSec14: 100n, tsRef: 1000, tsSec: 1000,
      nowSecs: 1010, maxAgeSecs: 600, maxDevBps: 200n }, 101);
    assert.equal(result.reason, reason);
    assert.equal(result.shouldAct, false);
  }
});

test("RoundWatchdog blocks overlaps, recovers stalled rounds, and ignores stale finish()", async () => {
  const { RoundWatchdog } = await import("../dist/index.js");
  const wd = new RoundWatchdog(1000);
  const first = wd.begin(100);
  assert.deepEqual(first, { token: 1, staleRecovered: false, staleMs: 0 });
  assert.equal(wd.isCurrent(1), true);

  // Within window, overlapping round is skipped
  assert.equal(wd.begin(500), null);

  // Past window, lock is released for a new generation
  const second = wd.begin(1200);
  assert.deepEqual(second, { token: 2, staleRecovered: true, staleMs: 1100 });
  assert.equal(wd.isCurrent(1), false);
  assert.equal(wd.isCurrent(2), true);

  // Late finish() from stale round 1 must NOT release round 2
  assert.equal(wd.finish(1), false);
  assert.equal(wd.isCurrent(2), true);

  assert.equal(wd.finish(2), true);
  assert.equal(wd.isCurrent(2), false);
});

test("discoverInstalledSmartAccounts attaches an AbortSignal timeout to getEvents fetch", async () => {
  let receivedSignal: AbortSignal | null | undefined;
  const result = await discoverInstalledSmartAccounts("https://rpc.example", 100, {
    timeoutMs: 250,
    fetchImpl: (async (_url: unknown, init?: RequestInit) => {
      receivedSignal = init?.signal;
      return new Response(
        JSON.stringify({ result: { latestLedger: 105, events: [] } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch,
  });
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(result.latestLedger, 105);
});

test("KeeperFeedServer rejects oversized POST JSON bodies with HTTP 413", async () => {
  const db = new KeeperDb(":memory:");
  const server = new KeeperFeedServer(
    db,
    () => ({ running: true, latestLedger: 100, rpcEndpoint: "http://rpc", lastRoundMs: 0, uptimeSecs: 1 }),
    { registerAccount: async () => ({ registered: true }) },
    { apiToken: "test-token" },
  );
  const port = await server.listen(0, "127.0.0.1");
  try {
    const oversized = JSON.stringify({ smartAccount: "C" + "A".repeat(70_000) });
    const res = await fetch(`http://127.0.0.1:${port}/api/accounts`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-token",
        "content-type": "application/json",
      },
      body: oversized,
    });
    assert.equal(res.status, 413);
    const body = (await res.json()) as { error?: string };
    assert.match(body.error ?? "", /exceeds/i);
  } finally {
    await server.close();
    db.close();
  }
});
