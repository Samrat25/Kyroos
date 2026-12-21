import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  createTestnetRoundReader,
  fetchLiveTestnetSnapshot,
  getTestnetConfig,
  refreshSimulationOracleTicks,
  syncTestnetSimulationOracle,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { KeeperDb } from "./db.js";
import { TelegramAlerter } from "./alerts.js";
import { runContractTtlJob } from "./ttlJob.js";
import {
  discoverInstalledSmartAccounts,
  loadKeeperKeypair,
  loadSimulationOracleAdminKeypair,
  simulateAndExecuteProtect,
} from "./executor.js";
import type { LiveOracleRead } from "./oracleFeed.js";
import { DualRpcPool, HttpSorobanRpcProvider } from "./rpcPool.js";
import { KeeperFeedServer, structuredLog, type KeeperStatusSnapshot } from "./server.js";
import { buildDeterministicActionId, evaluateVaultDecisions } from "./stateMachine.js";

export * from "./db.js";
export * from "./executor.js";
export * from "./oracleFeed.js";
export * from "./rpcPool.js";
export * from "./stateMachine.js";
export * from "./server.js";

function oracleDivergenceBps(a: bigint, b: bigint): number {
  const min = a < b ? a : b;
  if (min <= 0n) return 0;
  const diff = a > b ? a - b : b - a;
  return Number((diff * 10_000n) / min);
}

async function main() {
  const cfg = getTestnetConfig();
  const dbPath = process.env.KYROOS_KEEPER_DB ?? "./kyroos-keeper.sqlite";
  const port = Number(process.env.KYROOS_KEEPER_PORT ?? process.env.PORT ?? "8787");
  const host = process.env.KYROOS_KEEPER_HOST ?? "127.0.0.1";
  // Accept both naming schemes: runtime (STELLAR_RPC_*) and .env.example / deploy script (SOROBAN_RPC_*)
  const primaryRpc = process.env.STELLAR_RPC_URL ?? process.env.SOROBAN_RPC_PRIMARY ?? cfg.sorobanRpc;
  const backupRpc =
    process.env.STELLAR_RPC_BACKUP_URL ?? process.env.SOROBAN_RPC_SECONDARY ?? primaryRpc;
  const dryRun = process.env.KEEPER_EXECUTE !== "true";
  const simulationMode = process.env.KEEPER_SIMULATION_MODE === "true";
  const keeperKeypair = dryRun ? null : loadKeeperKeypair();
  if (!dryRun && !keeperKeypair) throw new Error("Execution requested without a configured keeper signer");
  const discoveryPolicy = simulationMode ? cfg.kyroos.simulationKyroosPolicy : cfg.kyroos.kyroosPolicy;
  if (!discoveryPolicy) throw new Error("Missing policy for the selected Testnet pool");

  const db = new KeeperDb(dbPath);
  const rpcPool = new DualRpcPool([
    new HttpSorobanRpcProvider("primary", primaryRpc),
    new HttpSorobanRpcProvider("backup", backupRpc),
  ]);

  const startedAt = Date.now();
  const alerter = new TelegramAlerter();
  const crashPausedDefault = process.env.KEEPER_CRASH_LAB_PAUSED === "true";
  if (crashPausedDefault && db.getMeta("simulation_crash_paused") === null) {
    db.setMeta("simulation_crash_paused", "true");
  }
  const isSimulationCrashPaused = () =>
    process.env.KEEPER_CRASH_LAB_PAUSED === "true" || db.getMeta("simulation_crash_paused") === "true";

  const definedContracts = Object.fromEntries(
    Object.entries(cfg.kyroos).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const status: KeeperStatusSnapshot = {
    running: true,
    mode: dryRun ? "DRY_RUN" : "LIVE",
    latestLedger: 0,
    rpcEndpoint: primaryRpc,
    lastRoundMs: 0,
    uptimeSecs: 0,
    keeperPublicKey: keeperKeypair?.publicKey() ?? null,
    executionEnabled: Boolean(keeperKeypair && !dryRun),
    simulationMode,
    simulationCrashPaused: isSimulationCrashPaused(),
    watchedCount: db.getWatchedAccounts().length,
    contracts: definedContracts,
    xlmPrice: { reflectorUsd: null, redstoneUsd: null, divergenceBps: null, status: "UNAVAILABLE" },
  };

  const unavailableOracle: LiveOracleRead = {
    xlmRedstone14: null,
    xlmReflector14: null,
    usdcRedstone14: null,
    usdcReflector14: null,
    redstoneTsSecs: null,
    reflectorTsSecs: null,
    status: "UNAVAILABLE",
    source: "unavailable",
  };

  let lastOracle = unavailableOracle;
  let feedServer: KeeperFeedServer;
  feedServer = new KeeperFeedServer(
    db,
    () => ({
      ...status,
      simulationCrashPaused: isSimulationCrashPaused(),
      watchedCount: db.getWatchedAccounts().length,
      uptimeSecs: Math.floor((Date.now() - startedAt) / 1000),
    }),
    {
      registerAccount: async ({ smartAccount, ruleId, label }) => {
        if (!smartAccount || !smartAccount.startsWith("C")) {
          throw new Error("Expected a C... Smart Account address");
        }
        const snap = await fetchLiveTestnetSnapshot(smartAccount, status.rpcEndpoint, { simulationMode });
        const resolvedRule = snap.protectorRuleId ?? null;
        if (ruleId != null && ruleId !== resolvedRule) throw new Error("Rule does not match the Testnet protector");
        db.upsertWatchedAccount(smartAccount, resolvedRule, label ?? "User Smart Account");
        const evt = {
          actionId: `register_${smartAccount.slice(0, 8)}_${snap.ledgerSequence}`,
          smartAccount,
          ledger: snap.ledgerSequence,
          kind: "ACCOUNT_REGISTERED",
          detail: `Registered Smart Account (rule=${resolvedRule ?? "pending"}, HF=${snap.hf7 ? (Number(snap.hf7) / 1e7).toFixed(3) : "none"})`,
          createdAt: Date.now(),
        };
        db.appendEvent(evt);
        feedServer.broadcast(evt);
        return {
          registered: true,
          smartAccount,
          ruleId: resolvedRule,
          hf7: snap.hf7?.toString() ?? null,
        };
      },
      protectAccount: async ({ smartAccount, dryRun: reqDryRun }) => {
        if (!smartAccount || !smartAccount.startsWith("C")) {
          throw new Error("Expected a C... Smart Account address");
        }
        const snap = await fetchLiveTestnetSnapshot(smartAccount, status.rpcEndpoint, { simulationMode });
        if (snap.oracleStatus !== "OK") throw new Error("Price guard unavailable");
        const ruleId = snap.protectorRuleId;
        if (ruleId === null || ruleId === undefined) {
          throw new Error("KyroosPolicy is not yet activated on this Smart Account");
        }
        const actionId = buildDeterministicActionId(
          smartAccount,
          snap.ledgerSequence,
          snap.policyState?.cooldownLedgers ?? 12,
        );
        const preview = dryRun || reqDryRun !== false;
        if (!preview && (!snap.policyState?.enabled || snap.policyState.paused)) {
          throw new Error("Active policy required");
        }
        if (!preview && !db.tryReserveAction(actionId, smartAccount, snap.ledgerSequence)) {
          throw new Error("Protection already requested for this cooldown window");
        }
        const res = await simulateAndExecuteProtect({
          rpcUrl: status.rpcEndpoint,
          keeperKeypair: preview ? null : keeperKeypair,
          smartAccount,
          contextRuleId: ruleId,
          actionIdHex: actionId,
          dryRun: preview,
          simulationTrack: simulationMode,
        }).catch((err) => {
          if (!preview) db.markAction(actionId, "UNKNOWN");
          throw err;
        });
        if (!preview && !res.executed) db.markAction(actionId, "FAILED");
        if (res.executed && res.txHash) {
          db.markAction(actionId, "CONFIRMED", res.txHash);
          const evt = {
            actionId,
            smartAccount,
            ledger: res.ledger ?? snap.ledgerSequence,
            kind: "PROTECT_EXECUTED",
            detail: `Live Testnet protection confirmed: tx=${res.txHash}`,
            createdAt: Date.now(),
          };
          db.appendEvent(evt);
          feedServer.broadcast(evt);
        }
        return res;
      },
      setSimulationCrashPaused: async (paused) => {
        db.setMeta("simulation_crash_paused", paused ? "true" : "false");
        return { simulationCrashPaused: paused };
      },
      refreshSimulationOracles: async () => {
        if (!simulationMode || dryRun) throw new Error("Oracle writes are disabled for this keeper");
        const net = (process.env.KYROOS_NETWORK ?? process.env.STELLAR_NETWORK ?? "testnet").toLowerCase();
        if (net === "mainnet") {
          throw new Error("Simulation oracle refresh is strictly restricted to Stellar Testnet");
        }
        const adminKp = loadSimulationOracleAdminKeypair();
        if (!adminKp) {
          throw new Error("Missing DEPLOYER_SECRET or SIMULATION_ORACLE_ADMIN_SECRET for simulation oracle refresh");
        }
        const refreshed = await refreshSimulationOracleTicks({
          signerKeypair: adminKp,
          rpcUrlOverride: status.rpcEndpoint,
        });
        const evt = {
          actionId: `sim_refresh_${status.latestLedger}_${Date.now()}`,
          smartAccount: cfg.kyroos.simulationOracleA ?? cfg.kyroos.dualOracleGuard,
          ledger: status.latestLedger,
          kind: "SIMULATION_ORACLE_REFRESHED",
          detail: `Refreshed SimOracleA/B ticks: xlm7=${refreshed.xlmPrice7} usdc7=${refreshed.usdcPrice7} txA=${refreshed.txA} txB=${refreshed.txB}`,
          createdAt: Date.now(),
        };
        db.appendEvent(evt);
        feedServer.broadcast(evt);
        return {
          xlmPrice7: refreshed.xlmPrice7.toString(),
          usdcPrice7: refreshed.usdcPrice7.toString(),
          txA: refreshed.txA,
          txB: refreshed.txB,
        };
      },
    },
  );

  const boundPort = await feedServer.listen(port, host);
  structuredLog(
    "info",
    "startup",
    "keeper.init",
    `MODE=${status.mode} SIMULATION_MODE=${simulationMode} (${dryRun ? "dry-run shadow default; set KEEPER_EXECUTE=true to submit tx" : "LIVE execution enabled"}) | SQLite WAL (${dbPath}) | http://127.0.0.1:${boundPort}`,
  );

  let lastLoggedLedger = 0;
  const discoveryKey = `discovery:${discoveryPolicy}`;
  let lastDiscoveryLedger = Number(db.getMeta(discoveryKey + ":ledger") ?? "0") || 0;
  let lastDiscoveryCursor = db.getMeta(discoveryKey + ":cursor");
  let ttlCheckCounter = 0;
  let pollInFlight = false;

  const pollOnce = async () => {
    if (pollInFlight) return;
    pollInFlight = true;
    const t0 = Date.now();
    const roundReqId = `round-${randomBytes(4).toString("hex")}`;
    try {
      const { provider, latestLedger } = await rpcPool.pinForRound();
      status.latestLedger = latestLedger;
      status.rpcEndpoint = provider.url;

      // Auto-discover newly installed Smart Accounts + rule IDs via paginated getEvents -> SQLite WAL
      const startFrom = lastDiscoveryLedger > 0 ? lastDiscoveryLedger : Math.max(1, latestLedger - 2000);
      const discovery = await discoverInstalledSmartAccounts(provider.url, startFrom, {
        cursor: lastDiscoveryCursor,
        policyIds: [discoveryPolicy],
      }).catch(() => null);
      if (discovery) {
        for (const item of discovery.accounts) {
          db.upsertWatchedAccount(item.smartAccount, item.ruleId, "Auto-discovered");
        }
        for (const removed of discovery.uninstalled) {
          db.removeWatchedAccount(removed);
        }
        if (discovery.nextCursor) {
          lastDiscoveryCursor = discovery.nextCursor;
          db.setMeta(discoveryKey + ":cursor", discovery.nextCursor);
        }
        lastDiscoveryLedger = Math.max(latestLedger - 5, 1);
        db.setMeta(discoveryKey + ":ledger", String(lastDiscoveryLedger));
      }

      let baseSnap: LiveTestnetSnapshot | null = null;
      let readAccount: Awaited<ReturnType<typeof createTestnetRoundReader>> | undefined;
      try {
        readAccount = await createTestnetRoundReader(provider.url, { simulationMode });
        baseSnap = await readAccount(null);
        const ok =
          baseSnap.oracleStatus === "OK" &&
          baseSnap.xlmPrice.pRef14 !== null &&
          baseSnap.xlmPrice.pSec14 !== null;
        // If on-chain DualOracleGuard halted due to spot divergence while TWAP lags, expose spot pair so keeper halts cleanly
        const pRefForEval =
          baseSnap.oracleStatus === "HALT_DIVERGENCE" && baseSnap.xlmPrice.pRefSpot14 !== null
            ? baseSnap.xlmPrice.pRefSpot14
            : baseSnap.xlmPrice.pRef14;
        const pSecForEval =
          baseSnap.oracleStatus === "HALT_DIVERGENCE" && baseSnap.xlmPrice.pSecSpot14 !== null
            ? baseSnap.xlmPrice.pSecSpot14
            : baseSnap.xlmPrice.pSec14;
        lastOracle = {
          xlmReflector14: pRefForEval,
          xlmRedstone14: pSecForEval,
          usdcReflector14: baseSnap.usdcPrice.pRef14,
          usdcRedstone14: baseSnap.usdcPrice.pSec14,
          reflectorTsSecs: baseSnap.xlmPrice.tsRef !== null ? Number(baseSnap.xlmPrice.tsRef) : null,
          redstoneTsSecs: baseSnap.xlmPrice.tsSec !== null ? Number(baseSnap.xlmPrice.tsSec) : null,
          status: ok ? "OK" : "UNAVAILABLE",
          source: ok ? "live-testnet-rpc" : "unavailable",
        };
      } catch {
        // Raw spot prices cannot replace a failed guard validation.
        lastOracle = unavailableOracle;
        structuredLog("warn", roundReqId, "keeper.oracle", "Testnet snapshot unavailable", { ledger: latestLedger });
      }

      if (process.env.KEEPER_SYNC_SIMULATION_ORACLE === "true" && keeperKeypair) {
        if (isSimulationCrashPaused()) {
          structuredLog("info", roundReqId, "keeper.simOracle", "Simulation oracle sync PAUSED for crash simulation");
        } else if (baseSnap?.oracleStatus !== "OK") {
          structuredLog(
            "warn",
            roundReqId,
            "keeper.simOracle",
            `Testnet simulation oracle sync HALTED (guard status=${baseSnap?.oracleStatus ?? "UNAVAILABLE"}; refusing to write price)`,
            { ledger: latestLedger },
          );
        } else if (!baseSnap.blendPoolOracleSynced) {
          try {
            const syncRes = await syncTestnetSimulationOracle({
              signerKeypair: keeperKeypair,
              rpcUrlOverride: provider.url,
            });
            structuredLog(
              "info",
              roundReqId,
              "keeper.simOracle",
              `Testnet simulation oracle synced xlm7=${syncRes.xlmPrice7} usdc7=${syncRes.usdcPrice7} tx=${syncRes.txHash}`,
              { ledger: latestLedger },
            );
          } catch (syncErr) {
            const errMsg = syncErr instanceof Error ? syncErr.message : String(syncErr);
            structuredLog("warn", roundReqId, "keeper.simOracle", `Testnet simulation oracle sync halted: ${errMsg}`, {
              ledger: latestLedger,
            });
            db.recordError({
              reqId: roundReqId,
              scope: "keeper.simOracle",
              message: errMsg,
              ledger: latestLedger,
              createdAt: Date.now(),
            });
          }
        }
      }

      status.xlmPrice = {
        reflectorUsd:
          lastOracle.xlmReflector14 !== null ? (Number(lastOracle.xlmReflector14) / 1e14).toFixed(4) : null,
        redstoneUsd:
          lastOracle.xlmRedstone14 !== null ? (Number(lastOracle.xlmRedstone14) / 1e14).toFixed(4) : null,
        divergenceBps:
          lastOracle.xlmReflector14 !== null && lastOracle.xlmRedstone14 !== null
            ? oracleDivergenceBps(lastOracle.xlmReflector14, lastOracle.xlmRedstone14)
            : null,
        status: lastOracle.status,
      };

      const watched = db.getWatchedAccounts();
      const vaultsForEval: Parameters<typeof evaluateVaultDecisions>[0] = [];
      const ruleByAccount = new Map<string, number>();

      // Share one guarded market read, never balances or rules, within the pinned round.
      // Keep decisions and database updates in the original account order.
      const reads: PromiseSettledResult<LiveTestnetSnapshot>[] = [];
      if (readAccount && baseSnap) {
        const read = readAccount;
        for (let i=0; i<watched.length; i+=4) {
          reads.push(...await Promise.allSettled(watched.slice(i,i+4).map(a=>read(a.smartAccount))));
        }
      }
      for (const [index,acct] of watched.entries()) {
        try {
          const result = reads[index];
          if (result?.status !== "fulfilled") continue;
          const snap = result.value;
          if (snap.protectorRuleId !== null) {
            db.upsertWatchedAccount(acct.smartAccount, snap.protectorRuleId, acct.label);
            ruleByAccount.set(acct.smartAccount, snap.protectorRuleId);
          }
          if (snap.debtUsdc7 > 0n && snap.hf7 === null) {
            db.upsertSnapshot({
              smartAccount: acct.smartAccount,
              ledger: latestLedger,
              hf7: "unavailable",
              state: "PAUSED_ORACLE_HALT",
              pRef14: (snap.xlmPrice.pRef14 ?? 0n).toString(),
              pSec14: (snap.xlmPrice.pSec14 ?? 0n).toString(),
              timestamp: Date.now(),
            });
            continue;
          }
          if (snap.hf7 === null || snap.debtUsdc7 === 0n) {
            db.upsertSnapshot({
              smartAccount: acct.smartAccount,
              ledger: latestLedger,
              hf7: "999000000",
              state: "WATCH",
              pRef14: (lastOracle.xlmReflector14 ?? 0n).toString(),
              pSec14: (lastOracle.xlmRedstone14 ?? 0n).toString(),
              timestamp: Date.now(),
            });
            continue;
          }
          vaultsForEval.push({
            smartAccount: acct.smartAccount,
            hf7: snap.hf7,
            guardOk: snap.oracleStatus === "OK" && lastOracle.status === "OK",
            reserveUsdc7: snap.walletUsdcBalance7,
            triggerHf7: snap.policyState?.triggerHf7 ?? 11_500_000n,
            warnMargin7: 600_000n,
            lastActionLedger: snap.policyState?.lastActionLedger ?? 0,
            cooldownLedgers: snap.policyState?.cooldownLedgers ?? 12,
            paused: !snap.policyState?.enabled || snap.policyState.paused,
            estSwapCostBps: 50n,
            maxCostBps: snap.policyState?.maxCostBps ?? 200n,
          });
        } catch {
          // Skip transient per-account RPC failure in this round
        }
      }

      const nowSecs = Math.floor(Date.now() / 1000);
      const ageLimit = baseSnap?.oracleMaxAgeSecs;
      if (!baseSnap || !ageLimit || Date.now()-baseSnap.fetchedAt > 30_000 ||
          [baseSnap.xlmPrice,baseSnap.usdcPrice].some(pair =>
            [pair.tsRef,pair.tsSec].some(ts=>!ts || nowSecs-Number(ts)>ageLimit))) {
        for (const input of vaultsForEval) input.guardOk = false;
      }
      const decisions = evaluateVaultDecisions(
        vaultsForEval,
        {
          pRef14: lastOracle.xlmReflector14,
          tsRef: lastOracle.reflectorTsSecs,
          pSec14: lastOracle.xlmRedstone14,
          tsSec: lastOracle.redstoneTsSecs,
          nowSecs,
          maxAgeSecs: ageLimit ?? 0,
          maxDevBps: baseSnap?.oracleMaxDevBps ?? 0n,
        },
        latestLedger,
      );

      for (const dec of decisions) {
        const inp = vaultsForEval.find((v) => v.smartAccount === dec.smartAccount);
        db.upsertSnapshot({
          smartAccount: dec.smartAccount,
          ledger: latestLedger,
          hf7: (inp?.hf7 ?? 0n).toString(),
          state: dec.nextState,
          pRef14: (lastOracle.xlmReflector14 ?? 0n).toString(),
          pSec14: (lastOracle.xlmRedstone14 ?? 0n).toString(),
          timestamp: Date.now(),
        });

        db.recordShadowDecision({
          ledger: latestLedger,
          smartAccount: dec.smartAccount,
          hf7: (inp?.hf7 ?? 0n).toString(),
          triggerHf7: dec.effectiveTrigger7.toString(),
          wouldHaveDone: dec.shouldAct ? "PROTECT" : dec.nextState,
          reason: dec.reason,
        });

        if (dec.nextState === "PAUSED_ORACLE_HALT") {
          void alerter.send({
            severity: "ORACLE_HALT",
            key: dec.smartAccount,
            message: `${dec.smartAccount} halted at ledger #${latestLedger}: ${dec.reason}`,
          }).catch(() => {});
        } else if (dec.nextState === "REFUSED_THIN_POOL") {
          void alerter.send({
            severity: "THIN_POOL_REFUSAL",
            key: dec.smartAccount,
            message: `${dec.smartAccount} Stage 2 refused at ledger #${latestLedger}: ${dec.reason}`,
          }).catch(() => {});
        } else if (dec.nextState === "WARN" || dec.nextState === "ACT") {
          void alerter.send({
            severity: "LOW_HF_WARNING",
            key: dec.smartAccount,
            message: `${dec.smartAccount} state=${dec.nextState} HF=${((Number(inp?.hf7 ?? 0n)) / 1e7).toFixed(3)}`,
          }).catch(() => {});
        }

        if (dec.shouldAct && ruleByAccount.has(dec.smartAccount)) {
          const recordId = dryRun ? `preview:${dec.actionId}` : dec.actionId;
          if (db.tryReserveAction(recordId, dec.smartAccount, latestLedger)) {
            const ruleId = ruleByAccount.get(dec.smartAccount)!;
            const execRes = await simulateAndExecuteProtect({
              rpcUrl: provider.url,
              keeperKeypair,
              smartAccount: dec.smartAccount,
              contextRuleId: ruleId,
              actionIdHex: dec.actionId,
              dryRun,
              simulationTrack: simulationMode,
            }).catch((err) => {
              db.markAction(recordId, dryRun ? "FAILED" : "UNKNOWN");
              throw err;
            });
            if (execRes.executed && execRes.txHash) {
              const pRes = execRes.result as
                | {
                    refused?: boolean;
                    hf_before_7?: unknown;
                    hf_after_7?: unknown;
                    stage1_repaid?: unknown;
                    stage2_swapped_col?: unknown;
                    stage2_repaid?: unknown;
                  }
                | undefined;
              const refusedFlag = Boolean(pRes?.refused);
              const resJson = JSON.stringify({
                txHash: execRes.txHash,
                hf_before_7: pRes?.hf_before_7 !== undefined ? String(pRes.hf_before_7) : null,
                hf_after_7: pRes?.hf_after_7 !== undefined ? String(pRes.hf_after_7) : null,
                stage1_repaid: pRes?.stage1_repaid !== undefined ? String(pRes.stage1_repaid) : null,
                stage2_swapped_col: pRes?.stage2_swapped_col !== undefined ? String(pRes.stage2_swapped_col) : null,
                stage2_repaid: pRes?.stage2_repaid !== undefined ? String(pRes.stage2_repaid) : null,
                resources: execRes.resources ?? null,
              });
              db.markAction(dec.actionId, "CONFIRMED", execRes.txHash);
              const evt = {
                actionId: dec.actionId,
                smartAccount: dec.smartAccount,
                ledger: execRes.ledger ?? latestLedger,
                kind: refusedFlag ? "REFUSED_THIN_POOL" : "PROTECT_EXECUTED",
                detail: refusedFlag
                  ? `Refused Stage 2 swap due to thin pool / slippage cap (collaterals intact): ${resJson}`
                  : `Executed KyroosProtector::protect() on Testnet: ${resJson}`,
                createdAt: Date.now(),
              };
              console.log(`[kyroos-keeper] ${evt.kind}: ${evt.detail}`);
              db.appendEvent(evt);
              feedServer.broadcast(evt);
            } else {
              db.markAction(recordId, execRes.simulated ? "SIMULATED" : "FAILED");
            }
          }
        }
      }

      const shouldRunTtl = ttlCheckCounter % 120 === 0;
      ttlCheckCounter += 1;
      if (shouldRunTtl) {
        const ttlReport = await runContractTtlJob({
          realPoolOnly: !simulationMode,
          rpcUrl: provider.url,
          latestLedger,
          keeperKeypair,
          dryRun,
          watchedAccounts: db.getWatchedAccounts().map((a) => ({
            smartAccount: a.smartAccount,
            ruleId: a.ruleId,
          })),
        }).catch(() => []);
        const needing = ttlReport.filter((r) => r.needsExtend);
        if (needing.length > 0) {
          console.log(
            `[kyroos-keeper] TTL check (${ttlReport.length} contracts): ${needing.map((n) => `${n.label}:${n.action}`).join(", ")}`,
          );
        }
      }

      if (latestLedger !== lastLoggedLedger) {
        lastLoggedLedger = latestLedger;
        const evt = {
          actionId: `hb_${latestLedger}`,
          smartAccount: watched[0]?.smartAccount ?? cfg.kyroos.kyroosProtector,
          ledger: latestLedger,
          kind: watched.length > 0 ? "ROUND_OK" : "ORACLE_HEARTBEAT",
          detail: `Ledger #${latestLedger} · Reflector ${status.xlmPrice.reflectorUsd ? `$${status.xlmPrice.reflectorUsd}` : "UNAVAILABLE"} / RedStone ${status.xlmPrice.redstoneUsd ? `$${status.xlmPrice.redstoneUsd}` : "UNAVAILABLE"} (${status.xlmPrice.divergenceBps !== null ? `Δ ${status.xlmPrice.divergenceBps} bps` : "halted"} · ${watched.length} watched)`,
          createdAt: Date.now(),
        };
        db.appendEvent(evt);
        feedServer.broadcast(evt);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      structuredLog("error", roundReqId, "keeper.round", `round RPC error: ${msg}`, { ledger: status.latestLedger });
      db.recordError({
        reqId: roundReqId,
        scope: "keeper.round",
        message: msg,
        ledger: status.latestLedger,
        createdAt: Date.now(),
      });
    } finally {
      pollInFlight = false;
      status.lastRoundMs = Date.now() - t0;
    }
  };

  await pollOnce();
  const timer = setInterval(pollOnce, 5000);
  process.on("SIGINT", async () => {
    clearInterval(timer);
    await feedServer.close();
    db.close();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
