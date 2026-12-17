import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { KeeperDb, KeeperEventRecord } from "./db.js";

export interface KeeperStatusSnapshot {
  running: boolean;
  latestLedger: number;
  rpcEndpoint: string;
  lastRoundMs: number;
  uptimeSecs: number;
  keeperPublicKey?: string | null;
  executionEnabled?: boolean;
  watchedCount?: number;
  contracts?: Record<string, string>;
  xlmPrice?: {
    reflectorUsd: string | null;
    redstoneUsd: string | null;
    divergenceBps: number | null;
    status?: "OK" | "UNAVAILABLE";
  };
}

export interface KeeperActionHandlers {
  registerAccount?: (payload: { smartAccount: string; ruleId?: number | null; label?: string }) => Promise<unknown>;
  protectAccount?: (payload: { smartAccount: string; dryRun?: boolean }) => Promise<unknown>;
}

export class KeeperFeedServer {
  private readonly db: KeeperDb;
  private readonly getStatus: () => KeeperStatusSnapshot;
  private readonly handlers: KeeperActionHandlers;
  private readonly clients = new Set<ServerResponse>();
  private server: Server | null = null;

  constructor(
    db: KeeperDb,
    getStatus: () => KeeperStatusSnapshot,
    handlers: KeeperActionHandlers = {},
  ) {
    this.db = db;
    this.getStatus = getStatus;
    this.handlers = handlers;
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
          watchedAccounts: this.db.getWatchedAccounts(),
          recentActions: this.db.getRecentActions(20),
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

  private async readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type");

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

    if (req.method === "POST" && url === "/api/accounts" && this.handlers.registerAccount) {
      void (async () => {
        try {
          const body = await this.readJsonBody(req);
          const result = await this.handlers.registerAccount!({
            smartAccount: String(body.smartAccount ?? ""),
            ruleId: typeof body.ruleId === "number" ? body.ruleId : null,
            label: typeof body.label === "string" ? body.label : "",
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      })();
      return;
    }

    if (req.method === "POST" && url === "/api/protect" && this.handlers.protectAccount) {
      void (async () => {
        try {
          const body = await this.readJsonBody(req);
          const result = await this.handlers.protectAccount!({
            smartAccount: String(body.smartAccount ?? ""),
            dryRun: Boolean(body.dryRun),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      })();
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
