import { networks } from "@kyroos/sdk";
import { KeeperDb } from "./db.js";
import { DualRpcPool, HttpSorobanRpcProvider } from "./rpcPool.js";
import { KeeperFeedServer, type KeeperStatusSnapshot } from "./server.js";

export * from "./db.js";
export * from "./rpcPool.js";
export * from "./stateMachine.js";
export * from "./server.js";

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

  const server = new KeeperFeedServer(db, () => ({
    ...status,
    uptimeSecs: Math.floor((Date.now() - startedAt) / 1000),
  }));
  const boundPort = await server.listen(port);
  console.log(`[kyroos-keeper] SQLite WAL (${dbPath}) + REST/SSE listening on http://127.0.0.1:${boundPort}`);

  const pollOnce = async () => {
    const t0 = Date.now();
    try {
      const { provider, latestLedger } = await rpcPool.pinForRound();
      status.latestLedger = latestLedger;
      status.rpcEndpoint = provider.url;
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

if (import.meta.url === `file://${process.argv[1]}`) {
  void main();
}
