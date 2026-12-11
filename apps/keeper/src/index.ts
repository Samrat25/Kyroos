import { pathToFileURL } from "node:url";
import { computeHealthFactor7, networks } from "@kyroos/sdk";
import { KeeperDb } from "./db.js";
import { fetchLiveTestnetOraclePrices, type LiveOracleRead } from "./oracleFeed.js";
import { DualRpcPool, HttpSorobanRpcProvider } from "./rpcPool.js";
import { KeeperFeedServer, type KeeperStatusSnapshot } from "./server.js";
import { evaluateVaultDecisions } from "./stateMachine.js";

export * from "./db.js";
export * from "./oracleFeed.js";
export * from "./rpcPool.js";
export * from "./stateMachine.js";
export * from "./server.js";

const DEMO_VAULT_ACCOUNT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

async function main() {
  const dbPath = process.env.KYROOS_KEEPER_DB ?? "./kyroos-keeper.sqlite";
  const port = Number(process.env.KYROOS_KEEPER_PORT ?? "8787");
  const primaryRpc = process.env.STELLAR_RPC_URL ?? networks.testnet.sorobanRpc;
  const backupRpc = process.env.STELLAR_RPC_BACKUP_URL ?? primaryRpc;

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
  };

  let lastOracle: LiveOracleRead = {
    xlmRedstone14: 11_968_558_000_000n,
    xlmReflector14: 11_980_000_000_000n,
    usdcRedstone14: 99_988_451_000_000n,
    redstoneTsSecs: Math.floor(Date.now() / 1000),
    reflectorTsSecs: Math.floor(Date.now() / 1000),
    source: "fallback",
  };

  const server = new KeeperFeedServer(db, () => ({
    ...status,
    uptimeSecs: Math.floor((Date.now() - startedAt) / 1000),
  }));
  const boundPort = await server.listen(port);
  console.log(
    `[kyroos-keeper] SQLite WAL (${dbPath}) + REST/SSE listening on http://127.0.0.1:${boundPort}`,
  );

  let lastLoggedLedger = 0;

  const pollOnce = async () => {
    const t0 = Date.now();
    try {
      const { provider, latestLedger } = await rpcPool.pinForRound();
      status.latestLedger = latestLedger;
      status.rpcEndpoint = provider.url;

      try {
        lastOracle = await fetchLiveTestnetOraclePrices(provider.url);
      } catch {
        // Retain last verified price read if transient simulation timeout occurs
      }

      const pMin =
        lastOracle.xlmReflector14 < lastOracle.xlmRedstone14
          ? lastOracle.xlmReflector14
          : lastOracle.xlmRedstone14;

      const hf7 = computeHealthFactor7(
        1_632_000_000_000n,
        pMin,
        7_500_000n,
        120_000_000_000n,
        100_000_000_000_000n,
        9_500_000n,
      );

      const nowSecs = Math.floor(Date.now() / 1000);
      const decisions = evaluateVaultDecisions(
        [
          {
            smartAccount: DEMO_VAULT_ACCOUNT,
            hf7,
            triggerHf7: 11_500_000n,
            warnMargin7: 600_000n,
            lastActionLedger: 0,
            cooldownLedgers: 12,
            paused: false,
            estSwapCostBps: 50n,
            maxCostBps: 200n,
          },
        ],
        {
          pRef14: lastOracle.xlmReflector14,
          tsRef: lastOracle.reflectorTsSecs,
          pSec14: lastOracle.xlmRedstone14,
          tsSec: lastOracle.redstoneTsSecs,
          nowSecs,
          maxAgeSecs: 86_400, // Testnet RedStone push heartbeat tolerance
          maxDevBps: 200n,
        },
        latestLedger,
      );

      const dec = decisions[0]!;
      db.upsertSnapshot({
        smartAccount: DEMO_VAULT_ACCOUNT,
        ledger: latestLedger,
        hf7: hf7.toString(),
        state: dec.nextState,
        pRef14: lastOracle.xlmReflector14.toString(),
        pSec14: lastOracle.xlmRedstone14.toString(),
        timestamp: Date.now(),
      });

      if (latestLedger !== lastLoggedLedger) {
        lastLoggedLedger = latestLedger;
        const evt = {
          actionId: dec.actionId,
          smartAccount: DEMO_VAULT_ACCOUNT,
          ledger: latestLedger,
          kind: dec.nextState,
          detail: `${dec.reason} · Reflector $${(Number(lastOracle.xlmReflector14) / 1e14).toFixed(4)} / RedStone $${(Number(lastOracle.xlmRedstone14) / 1e14).toFixed(4)} (${lastOracle.source})`,
          createdAt: Date.now(),
        };
        db.appendEvent(evt);
        server.broadcast(evt);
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
    await server.close();
    db.close();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
