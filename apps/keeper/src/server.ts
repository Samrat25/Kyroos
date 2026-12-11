import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { KeeperDb, KeeperEventRecord } from "./db.js";

export interface KeeperStatusSnapshot {
  running: boolean;
  latestLedger: number;
  rpcEndpoint: string;
  lastRoundMs: number;
  uptimeSecs: number;
}

export class KeeperFeedServer {
  private readonly db: KeeperDb;
  private readonly getStatus: () => KeeperStatusSnapshot;
  private readonly clients = new Set<ServerResponse>();
  private server: Server | null = null;

  constructor(db: KeeperDb, getStatus: () => KeeperStatusSnapshot) {
    this.db = db;
    this.getStatus = getStatus;
  }

  broadcast(evt: KeeperEventRecord): void {
    const line = `event: keeper\ndata: ${JSON.stringify(evt)}\n\n`;
    for (const res of this.clients) {
      res.write(line);
    }
  }

  dispatch(method: string, url: string): { status: number; headers: Record<string, string>; body: string } {
    if (method === "OPTIONS") {
      return { status: 204, headers: {}, body: "" };
    }
    if (url === "/api/health" || url === "/api/status") {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...this.getStatus(),
          vaults: this.db.getSnapshots(),
        }),
      };
    }
    if (url.startsWith("/api/events")) {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: this.db.getRecentEvents(50) }),
      };
    }
    return {
      status: 404,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ error: "Not found" }),
    };
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET, OPTIONS");

    const url = req.url ?? "/";
    if (url === "/api/stream") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify(this.getStatus())}\n\n`);
      this.clients.add(res);
      req.on("close", () => {
        this.clients.delete(res);
      });
      return;
    }

    const out = this.dispatch(req.method ?? "GET", url);
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  }

  listen(port = 8787, host = "127.0.0.1"): Promise<number> {
    return new Promise((resolve) => {
      this.server = createServer((req, res) => this.handleRequest(req, res));
      this.server.listen(port, host, () => {
        const addr = this.server!.address();
        const actualPort = typeof addr === "object" && addr ? addr.port : port;
        resolve(actualPort);
      });
    });
  }

  async close(): Promise<void> {
    for (const c of this.clients) {
      c.end();
    }
    this.clients.clear();
    if (!this.server) return;
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = null;
  }
}
