import { pathToFileURL } from "node:url";
import {
  DEFAULT_MAINNET_RPC,
  formatMainnetShadowLine,
  getMainnetConfig,
  runMainnetReadOnlyShadowCheck,
  type MainnetShadowReport,
} from "@kyroos/sdk";
import { KeeperDb } from "./db.js";

/**
 * Kyroos Mainnet Read-Only Shadow Runner
 *
 * Strictly READ-ONLY:
 *  - No Keypair, no wallet signer, no transaction construction, and no submission.
 *  - Verifies `networks.mainnet.blendV2_1.fixedPool` and `cometV1_1` on-chain first.
 *  - Halts cleanly if either contract is missing or pool status is frozen/On Ice.
 *  - Logs what Kyroos would have done for watched Mainnet accounts into SQLite WAL.
 */
export async function executeMainnetShadowPass(options?: {
  rpcUrl?: string;
  watchAccounts?: string[];
  db?: KeeperDb;
}): Promise<MainnetShadowReport> {
  const report = await runMainnetReadOnlyShadowCheck({
    rpcUrl: options?.rpcUrl ?? process.env.MAINNET_RPC_URL ?? DEFAULT_MAINNET_RPC,
    watchAccounts: options?.watchAccounts ?? [],
  });

  if (!report.pool.poolExists || !report.pool.cometExists) {
    console.error(
      `[MAINNET-SHADOW HALT] Contract missing on Mainnet: fixedPool=${report.pool.poolExists}, cometV1_1=${report.pool.cometExists}`,
    );
    return report;
  }

  if (report.pool.poolStatus !== 0) {
    console.warn(
      `[MAINNET-SHADOW NOTICE] fixedPool (${report.pool.poolId}) status=${String(report.pool.poolStatus)} (frozen / On Ice — read-only shadow halting writes)`,
    );
  }

  const now = Date.now();
  const oracleTag = `ref=${report.oracles.reflectorXlm14 ? "$" + (Number(report.oracles.reflectorXlm14) / 1e14).toFixed(4) : "UNAVAILABLE"}|sec=${report.oracles.redstoneStatus}|gate=${report.oracles.dualOracleReadyForExec ? "OK" : "HALT"}`;

  console.log(
    `[MAINNET-SHADOW READ-ONLY] ledger=${report.latestLedger} pool=${report.pool.poolName ?? report.pool.poolId} status=${String(report.pool.poolStatus)} comet=${report.pool.cometSymbol ?? report.pool.cometId} ${oracleTag} accounts=${report.accounts.length}`,
  );

  if (options?.db) {
    if (report.accounts.length === 0) {
      options.db.recordMainnetShadow({
        ledger: report.latestLedger,
        poolId: report.pool.poolId,
        poolStatus: report.pool.poolStatus,
        oracleStatus: oracleTag,
        account: "POOL_HEARTBEAT",
        hf7: "NONE",
        wouldHaveDone: report.pool.poolStatus === 0 ? "WATCH" : "HALT_POOL_FROZEN",
        stage1RepayUsdc7: "0",
        stage2SellXlm7: "0",
        reason: `Read-only pool heartbeat (reserves=${report.pool.reserves.length}, redstone=${report.oracles.redstoneStatus})`,
        createdAt: now,
      });
    } else {
      for (const acc of report.accounts) {
        console.log(formatMainnetShadowLine(acc));
        options.db.recordMainnetShadow({
          ledger: report.latestLedger,
          poolId: report.pool.poolId,
          poolStatus: report.pool.poolStatus,
          oracleStatus: oracleTag,
          account: acc.account,
          hf7: acc.hf7?.toString() ?? "INF",
          wouldHaveDone: acc.wouldHaveDone,
          stage1RepayUsdc7: acc.stage1RepayUsdc7.toString(),
          stage2SellXlm7: acc.stage2SellXlm7.toString(),
          reason: acc.reason,
          createdAt: now,
        });
      }
    }
  }

  return report;
}

async function main() {
  const once = process.argv.includes("--once");
  const cfg = getMainnetConfig();
  const dbPath = process.env.KYROOS_MAINNET_SHADOW_DB ?? "./kyroos-mainnet-shadow.sqlite";
  const watchAccounts = (process.env.MAINNET_WATCH_ACCOUNTS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const db = new KeeperDb(dbPath);

  console.log(
    `[MAINNET-SHADOW] Starting strictly READ-ONLY monitor against fixedPool=${cfg.blendV2_1.fixedPool} (no signing, no tx)`,
  );

  await executeMainnetShadowPass({ watchAccounts, db });
  if (once) {
    db.close();
    return;
  }

  const intervalMs = Math.max(5000, Number(process.env.MAINNET_SHADOW_INTERVAL_MS ?? "15000"));
  const timer = setInterval(() => {
    void executeMainnetShadowPass({ watchAccounts, db }).catch((err) => {
      console.error("[MAINNET-SHADOW] RPC read error:", err instanceof Error ? err.message : err);
    });
  }, intervalMs);

  process.on("SIGINT", () => {
    clearInterval(timer);
    db.close();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
