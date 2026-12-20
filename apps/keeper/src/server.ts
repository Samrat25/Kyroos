import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { KeeperDb, KeeperEventRecord } from "./db.js";

export interface KeeperStatusSnapshot {
  running: boolean;
  mode?: "DRY_RUN" | "LIVE";
  latestLedger: number;
  rpcEndpoint: string;
  lastRoundMs: number;
  uptimeSecs: number;
  keeperPublicKey?: string | null;
  executionEnabled?: boolean;
  simulationMode?: boolean;
  simulationCrashPaused?: boolean;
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
  setSimulationCrashPaused?: (paused: boolean) => Promise<{ simulationCrashPaused: boolean }>;
  refreshSimulationOracles?: () => Promise<{ xlmPrice7: string; usdcPrice7: string; txA: string; txB: string }>;
}

export function structuredLog(
  level: "info" | "warn" | "error",
  reqId: string,
  scope: string,
  message: string,
  extra?: Record<string, unknown>,
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    reqId,
    scope,
    message,
    ...(extra ?? {}),
  };
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export interface KeeperServerOptions {
  apiToken?: string;
  corsOrigins?: string[];
}

const DEFAULT_CORS_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"];

function safeBearerMatch(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader || !expectedToken) return false;
  const m = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!m?.[1]) return false;
  const actual = Buffer.from(m[1].trim(), "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export class KeeperFeedServer {
  private readonly db: KeeperDb;
  private readonly getStatus: () => KeeperStatusSnapshot;
  private readonly handlers: KeeperActionHandlers;
  private readonly apiToken: string;
  private readonly corsOrigins: Set<string>;
  private readonly clients = new Set<ServerResponse>();
  private server: Server | null = null;

  constructor(
    db: KeeperDb,
    getStatus: () => KeeperStatusSnapshot,
    handlers: KeeperActionHandlers = {},
    options: KeeperServerOptions = {},
  ) {
    this.db = db;
    this.getStatus = getStatus;
    this.handlers = handlers;
    this.apiToken =
      options.apiToken?.trim() ||
      process.env.KEEPER_API_TOKEN?.trim() ||
      randomBytes(24).toString("hex");
    const envOrigins = (process.env.KEEPER_CORS_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    this.corsOrigins = new Set(options.corsOrigins ?? (envOrigins.length > 0 ? envOrigins : DEFAULT_CORS_ORIGINS));
  }

  broadcast(evt: KeeperEventRecord): void {
    const line = `event: keeper\ndata: ${JSON.stringify(evt)}\n\n`;
    for (const res of this.clients) {
      res.write(line);
    }
  }

  resolveCorsHeaders(originHeader?: string): Record<string, string> {
    if (!originHeader || !this.corsOrigins.has(originHeader)) {
      return { vary: "Origin" };
    }
    return {
      "access-control-allow-origin": originHeader,
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
      vary: "Origin",
    };
  }

  isAuthorized(authHeader?: string): boolean {
    return safeBearerMatch(authHeader, this.apiToken);
  }

  dispatch(
    method: string,
    url: string,
    headers?: { authorization?: string; origin?: string; reqId?: string },
  ): { status: number; headers: Record<string, string>; body: string } {
    const reqId = headers?.reqId ?? `req-${randomBytes(4).toString("hex")}`;
    const cors = { ...this.resolveCorsHeaders(headers?.origin), "x-request-id": reqId };
    if (headers?.origin && !this.corsOrigins.has(headers.origin)) {
      return {
        status: 403,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({ error: "Origin not allowed by CORS policy", reqId }),
      };
    }
    if (method === "OPTIONS") {
      return { status: 204, headers: cors, body: "" };
    }
    if (method === "POST" && !this.isAuthorized(headers?.authorization)) {
      return {
        status: 401,
        headers: { ...cors, "content-type": "application/json", "www-authenticate": "Bearer" },
        body: JSON.stringify({ error: "Unauthorized: valid Bearer token required", reqId }),
      };
    }
    if (url === "/api/health" || url === "/api/status") {
      const recentErrors = this.db.getRecentErrors(20);
      return {
        status: 200,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({
          ...this.getStatus(),
          reqId,
          vaults: this.db.getSnapshots(),
          watchedAccounts: this.db.getWatchedAccounts(),
          recentActions: this.db.getRecentActions(20),
          recentErrors,
        }),
      };
    }
    if (url === "/api/diagnostics") {
      const recentErrors = this.db.getRecentErrors(20);
      return {
        status: 200,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({
          ...this.getStatus(),
          reqId,
          recentErrors,
          errorCount20: recentErrors.length,
        }),
      };
    }
    if (url.startsWith("/api/events")) {
      return {
        status: 200,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({ events: this.db.getRecentEvents(50) }),
      };
    }
    if (url.startsWith("/api/shadow-logs")) {
      const parsed = new URL(url, "http://127.0.0.1");
      const fmt = parsed.searchParams.get("format") ?? "json";
      if (fmt === "csv") {
        return {
          status: 200,
          headers: {
            ...cors,
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="kyroos-shadow-log.csv"',
          },
          body: this.db.exportShadowLogsCsv(500),
        };
      }
      return {
        status: 200,
        headers: { ...cors, "content-type": "application/json" },
        body: JSON.stringify({
          testnetShadowLogs: this.db.getShadowDecisions(500),
          mainnetShadowLogs: this.db.getMainnetShadowLogs(500),
        }),
      };
    }
    return {
      status: 404,
      headers: { ...cors, "content-type": "application/json" },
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
    const reqId = `http-${randomBytes(4).toString("hex")}`;
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    const auth = typeof req.headers.authorization === "string" ? req.headers.authorization : undefined;
    const cors = this.resolveCorsHeaders(origin);
    res.setHeader("x-request-id", reqId);
    for (const [k, v] of Object.entries(cors)) {
      res.setHeader(k, v);
    }

    if (origin && !this.corsOrigins.has(origin)) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Origin not allowed by CORS policy", reqId }));
      return;
    }

    const url = req.url ?? "/";
    if (url === "/api/stream") {
      res.writeHead(200, {
        ...cors,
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

    if (req.method === "POST" && !this.isAuthorized(auth)) {
      res.writeHead(401, {
        ...cors,
        "content-type": "application/json",
        "www-authenticate": "Bearer",
      });
      res.end(JSON.stringify({ error: "Unauthorized: valid Bearer token required", reqId }));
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
          structuredLog("info", reqId, "http.accounts", "Registered watched Smart Account", {
            smartAccount: String(body.smartAccount ?? ""),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          structuredLog("error", reqId, "http.accounts", msg);
          this.db.recordError({
            reqId,
            scope: "http.accounts",
            message: msg,
            ledger: this.getStatus().latestLedger,
            createdAt: Date.now(),
          });
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: msg, reqId }));
        }
      })();
      return;
    }

    if (req.method === "POST" && url === "/api/protect" && this.handlers.protectAccount) {
      void (async () => {
        try {
          const body = await this.readJsonBody(req);
          const state = this.getStatus();
          const dryRun = body.dryRun !== false || state.mode !== "LIVE" || state.executionEnabled !== true;
          const result = await this.handlers.protectAccount!({ smartAccount: String(body.smartAccount ?? ""), dryRun });
          const json = JSON.stringify(result, (_, value) => typeof value === "bigint" ? value.toString() : value);
          structuredLog("info", reqId, "http.protect", "Handled manual protect request", {
            smartAccount: String(body.smartAccount ?? ""),
            dryRun,
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(json);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          structuredLog("error", reqId, "http.protect", msg);
          this.db.recordError({
            reqId,
            scope: "http.protect",
            message: msg,
            ledger: this.getStatus().latestLedger,
            createdAt: Date.now(),
          });
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: msg, reqId }));
        }
      })();
      return;
    }

    if (req.method === "POST" && url === "/api/simulation-oracle/pause" && this.handlers.setSimulationCrashPaused) {
      void (async () => {
        try {
          const body = await this.readJsonBody(req);
          const result = await this.handlers.setSimulationCrashPaused!(Boolean(body.paused));
          structuredLog("info", reqId, "http.simulation.pause", "Updated simulation crash pause flag", {
            paused: Boolean(body.paused),
          });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          structuredLog("error", reqId, "http.simulation.pause", msg);
          this.db.recordError({
            reqId,
            scope: "http.simulation.pause",
            message: msg,
            ledger: this.getStatus().latestLedger,
            createdAt: Date.now(),
          });
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: msg, reqId }));
        }
      })();
      return;
    }

    if (req.method === "POST" && url === "/api/simulation/refresh-oracles") {
      const net = (process.env.KYROOS_NETWORK ?? process.env.STELLAR_NETWORK ?? "testnet").toLowerCase();
      if (net === "mainnet") {
        const msg = "Simulation oracle refresh endpoint is Testnet-only";
        structuredLog("warn", reqId, "http.simulation.refresh", msg);
        this.db.recordError({
          reqId,
          scope: "http.simulation.refresh",
          message: msg,
          ledger: this.getStatus().latestLedger,
          createdAt: Date.now(),
        });
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: msg, reqId }));
        return;
      }
      if (!this.handlers.refreshSimulationOracles) {
        res.writeHead(501, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Simulation oracle refresh handler not configured", reqId }));
        return;
      }
      void (async () => {
        try {
          const result = await this.handlers.refreshSimulationOracles!();
          structuredLog("info", reqId, "http.simulation.refresh", "Refreshed simulation oracle ticks");
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          structuredLog("error", reqId, "http.simulation.refresh", msg);
          this.db.recordError({
            reqId,
            scope: "http.simulation.refresh",
            message: msg,
            ledger: this.getStatus().latestLedger,
            createdAt: Date.now(),
          });
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: msg, reqId }));
        }
      })();
      return;
    }

    const out = this.dispatch(req.method ?? "GET", url, { authorization: auth, origin, reqId });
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
