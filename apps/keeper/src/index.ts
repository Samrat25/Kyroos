import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  createTestnetRoundReader,
  fetchLiveTestnetSnapshot,
  getTestnetConfig,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { KeeperDb } from "./db.js";
import { TelegramAlerter } from "./alerts.js";
import { runContractTtlJob } from "./ttlJob.js";
import {
  discoverInstalledSmartAccounts,
  loadKeeperKeypair,
  simulateAndExecuteProtect,
} from "./executor.js";
import type { LiveOracleRead } from "./oracleFeed.js";
import { DualRpcPool, HttpSorobanRpcProvider } from "./rpcPool.js";
import { KeeperFeedServer, structuredLog, type KeeperStatusSnapshot } from "./server.js";
import { buildDeterministicActionId, evaluateVaultDecisions, reserveAllowance } from "./stateMachine.js";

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

// Retired switches must fail before opening the database or loading a signer.
export function assertMarketOnly(env: NodeJS.ProcessEnv): void {
  for (const [name, value] of Object.entries(env)) {
    if (/^KEEPER_(?:SYNC_.*ORACLE|.*(?:DEMO|MOCK|SIMULATION).*MODE)$/i.test(name)
      && !/^(?:false|0|off|no|)$/i.test(value?.trim() ?? "")) {
      throw new Error("Market-only keeper rejects " + name);
    }
  }
}

export const STALE_ROUND_WATCHDOG_MS = 90_000;

/**
 * Prevents a hung RPC call from leaving `pollInFlight` stuck forever.
 * When a round exceeds `maxRoundMs`, `begin()` cancels the stale generation
 * so a fresh round can start and late completions from the old round are ignored.
 */
export class RoundWatchdog {
  private readonly maxRoundMs: number;
  private inFlight = false;
  private startedAt = 0;
  private generation = 0;

  constructor(maxRoundMs = STALE_ROUND_WATCHDOG_MS) {
    this.maxRoundMs = maxRoundMs;
  }

  begin(now = Date.now()): { token: number; staleRecovered: boolean; staleMs: number } | null {
    if (this.inFlight) {
      const elapsed = now - this.startedAt;
      if (elapsed < this.maxRoundMs) return null;
      this.generation += 1;
      this.startedAt = now;
      return { token: this.generation, staleRecovered: true, staleMs: elapsed };
    }
    this.generation += 1;
    this.inFlight = true;
    this.startedAt = now;
    return { token: this.generation, staleRecovered: false, staleMs: 0 };
  }

  isCurrent(token: number): boolean {
    return this.inFlight && this.generation === token;
  }

  finish(token: number): boolean {
    if (this.generation !== token) return false;
    this.inFlight = false;
    return true;
  }
}

async function main() {
  assertMarketOnly(process.env);
  if ((process.env.STELLAR_NETWORK ?? "testnet") !== "testnet" ||
      (process.env.KYROOS_NETWORK ?? "testnet") !== "testnet") throw new Error("Testnet required");
  const cfg = getTestnetConfig();
  const dbPath = process.env.KYROOS_KEEPER_DB ?? "./kyroos-keeper.sqlite";
  const port = Number(process.env.KYROOS_KEEPER_PORT ?? process.env.PORT ?? "8787");
  const host = process.env.KYROOS_KEEPER_HOST ?? "127.0.0.1";
  // Accept both naming schemes: runtime (STELLAR_RPC_*) and .env.example / deploy script (SOROBAN_RPC_*)
  const primaryRpc = process.env.STELLAR_RPC_URL ?? process.env.SOROBAN_RPC_PRIMARY ?? cfg.sorobanRpc;
  const backupRpc =
    process.env.STELLAR_RPC_BACKUP_URL ?? process.env.SOROBAN_RPC_SECONDARY ?? primaryRpc;
  const dryRun = process.env.KEEPER_EXECUTE !== "true";
  const keeperKeypair = dryRun ? null : loadKeeperKeypair();
  if (!dryRun && !keeperKeypair) throw new Error("Execution requested without a configured keeper signer");
  const discoveryPolicy = cfg.kyroos.kyroosPolicy;
  if (!discoveryPolicy) throw new Error("Missing policy for the selected Testnet pool");

  const db = new KeeperDb(dbPath);
  const rpcPool = new DualRpcPool([
    new HttpSorobanRpcProvider("primary", primaryRpc),
    new HttpSorobanRpcProvider("backup", backupRpc),
  ]);

  const startedAt = Date.now();
  const alerter = new TelegramAlerter();
  const { redstoneSep40Adapter, dualOracleGuard, swapAdapter, kyroosPolicy, kyroosProtector } = cfg.kyroos;
  const definedContracts = { redstoneSep40Adapter, dualOracleGuard, swapAdapter, kyroosPolicy, kyroosProtector };
  const status: KeeperStatusSnapshot = {
    running: true,
    mode: dryRun ? "DRY_RUN" : "LIVE",
    latestLedger: 0,
    rpcEndpoint: primaryRpc,
    lastRoundMs: 0,
    uptimeSecs: 0,
    keeperPublicKey: keeperKeypair?.publicKey() ?? null,
    executionEnabled: Boolean(keeperKeypair && !dryRun),
    simulationMode: false,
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
      watchedCount: db.getWatchedAccounts().length,
      uptimeSecs: Math.floor((Date.now() - startedAt) / 1000),
    }),
    {
      registerAccount: async ({ smartAccount, ruleId, label }) => {
        if (!smartAccount || !smartAccount.startsWith("C")) {
          throw new Error("Expected a C... Smart Account address");
        }
        const snap = await fetchLiveTestnetSnapshot(smartAccount, status.rpcEndpoint);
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
        const snap = await fetchLiveTestnetSnapshot(smartAccount, status.rpcEndpoint);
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
        const allowance = reserveAllowance(snap.walletUsdcBalance7, snap.policyState, snap.ledgerSequence);
        if (allowance.reserveStop) throw new Error(allowance.reserveStop);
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
    },
  );

  const boundPort = await feedServer.listen(port, host);
  structuredLog(
    "info",
    "startup",
    "keeper.init",
    `MODE=${status.mode} (${dryRun ? "dry-run shadow default; set KEEPER_EXECUTE=true to submit tx" : "LIVE execution enabled"}) | SQLite WAL (${dbPath}) | http://127.0.0.1:${boundPort}`,
  );

  let lastLoggedLedger = 0;
  const discoveryKey = `discovery:${discoveryPolicy}`;
  let lastDiscoveryLedger = Number(db.getMeta(discoveryKey + ":ledger") ?? "0") || 0;
  let lastDiscoveryCursor = db.getMeta(discoveryKey + ":cursor");
  let ttlCheckCounter = 0;
  const roundWatchdog = new RoundWatchdog(STALE_ROUND_WATCHDOG_MS);

  const pollOnce = async () => {
    const t0 = Date.now();
    const lease = roundWatchdog.begin(t0);
    if (!lease) return;
    const roundReqId = `round-${randomBytes(4).toString("hex")}`;
    if (lease.staleRecovered) {
      const msg = `Previous keeper round stalled for ${lease.staleMs}ms (> ${STALE_ROUND_WATCHDOG_MS}ms); releasing lock`;
      structuredLog("warn", roundReqId, "keeper.watchdog", msg, { ledger: status.latestLedger });
      db.recordError({
        reqId: roundReqId,
        scope: "keeper.watchdog",
        message: msg,
        ledger: status.latestLedger,
        createdAt: t0,
      });
    }
    try {
      const { provider, latestLedger } = await rpcPool.pinForRound();
      if (!roundWatchdog.isCurrent(lease.token)) return;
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
        readAccount = await createTestnetRoundReader(provider.url);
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
              pRef14: snap.xlmPrice.pRef14?.toString() ?? "unavailable",
              pSec14: snap.xlmPrice.pSec14?.toString() ?? "unavailable",
              timestamp: Date.now(),
            });
            continue;
          }
          if (snap.hf7 === null || snap.debtUsdc7 === 0n) {
            db.upsertSnapshot({
              smartAccount: acct.smartAccount,
              ledger: latestLedger,
              hf7: "no debt",
              state: "WATCH",
              pRef14: lastOracle.xlmReflector14?.toString() ?? "unavailable",
              pSec14: lastOracle.xlmRedstone14?.toString() ?? "unavailable",
              timestamp: Date.now(),
            });
            continue;
          }
          vaultsForEval.push({
            smartAccount: acct.smartAccount,
            hf7: snap.hf7,
            guardOk: snap.oracleStatus === "OK" && lastOracle.status === "OK",
            ...reserveAllowance(snap.walletUsdcBalance7, snap.policyState, snap.ledgerSequence),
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
          pRef14: lastOracle.xlmReflector14?.toString() ?? "unavailable",
          pSec14: lastOracle.xlmRedstone14?.toString() ?? "unavailable",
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
          realPoolOnly: true,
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

      if (!roundWatchdog.isCurrent(lease.token)) return;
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
      if (roundWatchdog.finish(lease.token)) {
        status.lastRoundMs = Date.now() - t0;
      }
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
