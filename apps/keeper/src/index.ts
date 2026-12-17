import { pathToFileURL } from "node:url";
import {
  fetchLiveTestnetSnapshot,
  getTestnetConfig,
  syncTestnetDemoOracle,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { KeeperDb } from "./db.js";
import {
  discoverInstalledSmartAccounts,
  loadKeeperKeypair,
  simulateAndExecuteProtect,
} from "./executor.js";
import { fetchLiveTestnetOraclePrices, type LiveOracleRead } from "./oracleFeed.js";
import { DualRpcPool, HttpSorobanRpcProvider } from "./rpcPool.js";
import { KeeperFeedServer, type KeeperStatusSnapshot } from "./server.js";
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
  const keeperKeypair = loadKeeperKeypair();

  const db = new KeeperDb(dbPath);
  const rpcPool = new DualRpcPool([
    new HttpSorobanRpcProvider("primary", primaryRpc),
    new HttpSorobanRpcProvider("backup", backupRpc),
  ]);

  const startedAt = Date.now();
  const status: KeeperStatusSnapshot = {
    running: true,
    latestLedger: 0,
    rpcEndpoint: primaryRpc,
    lastRoundMs: 0,
    uptimeSecs: 0,
    keeperPublicKey: keeperKeypair?.publicKey() ?? null,
    executionEnabled: Boolean(keeperKeypair && !dryRun),
    watchedCount: db.getWatchedAccounts().length,
    contracts: { ...cfg.kyroos },
    xlmPrice: { reflectorUsd: null, redstoneUsd: null, divergenceBps: null, status: "UNAVAILABLE" },
  };

  let lastOracle: LiveOracleRead = {
    xlmRedstone14: null,
    xlmReflector14: null,
    usdcRedstone14: null,
    usdcReflector14: null,
    redstoneTsSecs: null,
    reflectorTsSecs: null,
    status: "UNAVAILABLE",
    source: "unavailable",
  };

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
        const resolvedRule = ruleId ?? snap.protectorRuleId ?? null;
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
        const ruleId = snap.protectorRuleId ?? db.getWatchedAccounts().find((a) => a.smartAccount === smartAccount)?.ruleId;
        if (ruleId === null || ruleId === undefined) {
          throw new Error("KyroosPolicy is not yet activated on this Smart Account");
        }
        const actionId = buildDeterministicActionId(
          smartAccount,
          snap.ledgerSequence,
          snap.policyState?.cooldownLedgers ?? 12,
        );
        const res = await simulateAndExecuteProtect({
          rpcUrl: status.rpcEndpoint,
          keeperKeypair,
          smartAccount,
          contextRuleId: ruleId,
          actionIdHex: actionId,
          dryRun: reqDryRun || dryRun,
        });
        if (res.executed && res.txHash) {
          db.tryReserveAction(actionId, smartAccount, res.ledger ?? snap.ledgerSequence);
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
  console.log(
    `[kyroos-keeper] SQLite WAL (${dbPath}) + REST/SSE on http://127.0.0.1:${boundPort} (exec=${status.executionEnabled ? status.keeperPublicKey : "DRY_RUN"})`,
  );

  let lastLoggedLedger = 0;
  let lastDiscoveryLedger = 0;

  const pollOnce = async () => {
    const t0 = Date.now();
    try {
      const { provider, latestLedger } = await rpcPool.pinForRound();
      status.latestLedger = latestLedger;
      status.rpcEndpoint = provider.url;

      // Auto-discover newly installed Smart Accounts via KyroosPolicy events
      const startFrom = lastDiscoveryLedger > 0 ? lastDiscoveryLedger : Math.max(1, latestLedger - 2000);
      const discovered = await discoverInstalledSmartAccounts(provider.url, startFrom).catch(() => []);
      for (const item of discovered) {
        db.upsertWatchedAccount(item.smartAccount, item.ruleId, "Auto-discovered");
      }
      lastDiscoveryLedger = Math.max(latestLedger - 5, 1);

      let baseSnap: LiveTestnetSnapshot | null = null;
      try {
        baseSnap = await fetchLiveTestnetSnapshot(null, provider.url);
        const ok = baseSnap.xlmPrice.pRef14 !== null && baseSnap.xlmPrice.pSec14 !== null;
        lastOracle = {
          xlmReflector14: baseSnap.xlmPrice.pRef14,
          xlmRedstone14: baseSnap.xlmPrice.pSec14,
          usdcReflector14: baseSnap.usdcPrice.pRef14,
          usdcRedstone14: baseSnap.usdcPrice.pSec14,
          reflectorTsSecs: baseSnap.xlmPrice.tsRef !== null ? Number(baseSnap.xlmPrice.tsRef) : null,
          redstoneTsSecs: baseSnap.xlmPrice.tsSec !== null ? Number(baseSnap.xlmPrice.tsSec) : null,
          status: ok ? "OK" : "UNAVAILABLE",
          source: ok ? "live-testnet-rpc" : "unavailable",
        };
      } catch {
        try {
          lastOracle = await fetchLiveTestnetOraclePrices(provider.url);
        } catch {
          lastOracle = {
            xlmRedstone14: null,
            xlmReflector14: null,
            usdcRedstone14: null,
            usdcReflector14: null,
            redstoneTsSecs: null,
            reflectorTsSecs: null,
            status: "UNAVAILABLE",
            source: "unavailable",
          };
        }
      }

      if (process.env.KEEPER_SYNC_DEMO_ORACLE === "true" && keeperKeypair) {
        if (baseSnap?.oracleStatus !== "OK") {
          console.warn(
            `[kyroos-keeper] Testnet demo oracle sync HALTED (guard status=${baseSnap?.oracleStatus ?? "UNAVAILABLE"}; refusing to write price)`,
          );
        } else if (!baseSnap.blendPoolOracleSynced) {
          try {
            const syncRes = await syncTestnetDemoOracle({
              signerKeypair: keeperKeypair,
              rpcUrlOverride: provider.url,
            });
            console.log(
              `[kyroos-keeper] Testnet demo oracle (Kyroos-controlled) synced xlm7=${syncRes.xlmPrice7} usdc7=${syncRes.usdcPrice7} tx=${syncRes.txHash}`,
            );
          } catch (syncErr) {
            console.warn(
              "[kyroos-keeper] Testnet demo oracle sync halted:",
              syncErr instanceof Error ? syncErr.message : String(syncErr),
            );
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

      for (const acct of watched) {
        try {
          const snap = await fetchLiveTestnetSnapshot(acct.smartAccount, provider.url);
          if (snap.protectorRuleId !== null) {
            db.upsertWatchedAccount(acct.smartAccount, snap.protectorRuleId, acct.label);
            ruleByAccount.set(acct.smartAccount, snap.protectorRuleId);
          } else if (acct.ruleId !== null) {
            ruleByAccount.set(acct.smartAccount, acct.ruleId);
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
            triggerHf7: snap.policyState?.triggerHf7 ?? 11_500_000n,
            warnMargin7: 600_000n,
            lastActionLedger: snap.policyState?.lastActionLedger ?? 0,
            cooldownLedgers: snap.policyState?.cooldownLedgers ?? 12,
            paused: snap.policyState?.paused ?? false,
            estSwapCostBps: 50n,
            maxCostBps: snap.policyState?.maxCostBps ?? 200n,
          });
        } catch {
          // Skip transient per-account RPC failure in this round
        }
      }

      const nowSecs = Math.floor(Date.now() / 1000);
      const decisions = evaluateVaultDecisions(
        vaultsForEval,
        {
          pRef14: lastOracle.xlmReflector14,
          tsRef: lastOracle.reflectorTsSecs,
          pSec14: lastOracle.xlmRedstone14,
          tsSec: lastOracle.redstoneTsSecs,
          nowSecs,
          maxAgeSecs: 21_600,
          maxDevBps: 300n,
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

        if (dec.shouldAct && ruleByAccount.has(dec.smartAccount)) {
          if (db.tryReserveAction(dec.actionId, dec.smartAccount, latestLedger)) {
            const ruleId = ruleByAccount.get(dec.smartAccount)!;
            const execRes = await simulateAndExecuteProtect({
              rpcUrl: provider.url,
              keeperKeypair,
              smartAccount: dec.smartAccount,
              contextRuleId: ruleId,
              actionIdHex: dec.actionId,
              dryRun,
            });
            if (execRes.executed && execRes.txHash) {
              const refusedFlag = Boolean((execRes.result as { refused?: boolean } | undefined)?.refused);
              db.markAction(dec.actionId, "CONFIRMED", execRes.txHash);
              const evt = {
                actionId: dec.actionId,
                smartAccount: dec.smartAccount,
                ledger: execRes.ledger ?? latestLedger,
                kind: refusedFlag ? "REFUSED_THIN_POOL" : "PROTECT_EXECUTED",
                detail: refusedFlag
                  ? `Refused Stage 2 swap due to thin pool / slippage cap (collaterals intact): tx=${execRes.txHash}`
                  : `Executed KyroosProtector::protect() on Testnet: tx=${execRes.txHash}`,
                createdAt: Date.now(),
              };
              db.appendEvent(evt);
              feedServer.broadcast(evt);
            } else {
              db.markAction(dec.actionId, execRes.simulated ? "CONFIRMED" : "FAILED");
            }
          }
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
      console.error("[kyroos-keeper] round RPC error:", err instanceof Error ? err.message : err);
    } finally {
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
