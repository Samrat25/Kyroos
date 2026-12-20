import { DatabaseSync } from "node:sqlite";

export type KeeperState =
  | "WATCH"
  | "WARN"
  | "ACT"
  | "COOLDOWN"
  | "REFUSED_THIN_POOL"
  | "PAUSED_ORACLE_HALT";

export interface VaultSnapshotRecord {
  smartAccount: string;
  ledger: number;
  hf7: string;
  state: KeeperState;
  pRef14: string;
  pSec14: string;
  timestamp: number;
}

export interface KeeperEventRecord {
  id?: number;
  actionId: string;
  smartAccount: string;
  ledger: number;
  kind: string;
  detail: string;
  createdAt: number;
}

export interface MainnetShadowLogRecord {
  id?: number;
  ledger: number;
  poolId: string;
  poolStatus: number | null;
  oracleStatus: string;
  account: string;
  hf7: string;
  wouldHaveDone: string;
  stage1RepayUsdc7: string;
  stage2SellXlm7: string;
  reason: string;
  createdAt: number;
}

export interface KeeperErrorRecord {
  id?: number;
  reqId: string;
  scope: string;
  message: string;
  detail?: string;
  ledger?: number | null;
  createdAt: number;
}

export class KeeperDb {
  private readonly db: DatabaseSync;

  constructor(dbPath = ":memory:") {
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS snapshots (
        smart_account TEXT PRIMARY KEY,
        ledger INTEGER NOT NULL,
        hf7 TEXT NOT NULL,
        state TEXT NOT NULL,
        p_ref14 TEXT NOT NULL,
        p_sec14 TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS actions (
        action_id TEXT PRIMARY KEY,
        smart_account TEXT NOT NULL,
        ledger INTEGER NOT NULL,
        status TEXT NOT NULL,
        tx_hash TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action_id TEXT NOT NULL,
        smart_account TEXT NOT NULL,
        ledger INTEGER NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS watched_accounts (
        smart_account TEXT PRIMARY KEY,
        rule_id INTEGER,
        label TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS keeper_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS shadow_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ledger INTEGER NOT NULL,
        smart_account TEXT NOT NULL,
        hf7 TEXT NOT NULL,
        trigger_hf7 TEXT NOT NULL,
        would_have_done TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS keeper_errors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        req_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        message TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        ledger INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS mainnet_shadow_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ledger INTEGER NOT NULL,
        pool_id TEXT NOT NULL,
        pool_status INTEGER,
        oracle_status TEXT NOT NULL,
        account TEXT NOT NULL,
        hf7 TEXT NOT NULL,
        would_have_done TEXT NOT NULL,
        stage1_repay_usdc7 TEXT NOT NULL,
        stage2_sell_xlm7 TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  upsertWatchedAccount(smartAccount: string, ruleId: number | null, label = ""): void {
    const stmt = this.db.prepare(`
      INSERT INTO watched_accounts (smart_account, rule_id, label, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(smart_account) DO UPDATE SET
        rule_id = COALESCE(excluded.rule_id, watched_accounts.rule_id),
        label = CASE WHEN excluded.label != '' THEN excluded.label ELSE watched_accounts.label END
    `);
    stmt.run(smartAccount, ruleId, label, Date.now());
  }

  getWatchedAccounts(): Array<{ smartAccount: string; ruleId: number | null; label: string; createdAt: number }> {
    const rows = this.db
      .prepare("SELECT * FROM watched_accounts ORDER BY created_at DESC")
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      smartAccount: String(r.smart_account),
      ruleId: r.rule_id === null || r.rule_id === undefined ? null : Number(r.rule_id),
      label: String(r.label ?? ""),
      createdAt: Number(r.created_at),
    }));
  }

  removeWatchedAccount(smartAccount: string): void {
    this.db.prepare("DELETE FROM watched_accounts WHERE smart_account = ?").run(smartAccount);
  }

  getMeta(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM keeper_meta WHERE key = ?")
      .get(key) as { value?: unknown } | undefined;
    return row?.value !== undefined ? String(row.value) : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare("INSERT INTO keeper_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  getRecentActions(limit = 20): Array<{
    actionId: string;
    smartAccount: string;
    ledger: number;
    status: string;
    txHash: string | null;
    createdAt: number;
  }> {
    const rows = this.db
      .prepare("SELECT * FROM actions ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      actionId: String(r.action_id),
      smartAccount: String(r.smart_account),
      ledger: Number(r.ledger),
      status: String(r.status),
      txHash: r.tx_hash ? String(r.tx_hash) : null,
      createdAt: Number(r.created_at),
    }));
  }

  upsertSnapshot(rec: VaultSnapshotRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO snapshots (smart_account, ledger, hf7, state, p_ref14, p_sec14, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(smart_account) DO UPDATE SET
        ledger = excluded.ledger,
        hf7 = excluded.hf7,
        state = excluded.state,
        p_ref14 = excluded.p_ref14,
        p_sec14 = excluded.p_sec14,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      rec.smartAccount,
      rec.ledger,
      rec.hf7,
      rec.state,
      rec.pRef14,
      rec.pSec14,
      rec.timestamp,
    );
  }

  getSnapshots(): VaultSnapshotRecord[] {
    const rows = this.db.prepare("SELECT * FROM snapshots ORDER BY updated_at DESC").all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      smartAccount: String(r.smart_account),
      ledger: Number(r.ledger),
      hf7: String(r.hf7),
      state: String(r.state) as KeeperState,
      pRef14: String(r.p_ref14),
      pSec14: String(r.p_sec14),
      timestamp: Number(r.updated_at),
    }));
  }

  tryReserveAction(actionId: string, smartAccount: string, ledger: number): boolean {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO actions (action_id, smart_account, ledger, status, created_at)
      VALUES (?, ?, ?, 'PENDING', ?)
    `);
    const info = stmt.run(actionId, smartAccount, ledger, Date.now());
    return info.changes > 0;
  }

  markAction(actionId: string, status: "CONFIRMED" | "SIMULATED" | "FAILED" | "REFUSED" | "UNKNOWN", txHash?: string): void {
    if (status === "CONFIRMED" && !txHash) throw new Error("Confirmation requires a transaction hash");
    const stmt = this.db.prepare("UPDATE actions SET status = ?, tx_hash = ? WHERE action_id = ?");
    stmt.run(status, txHash ?? null, actionId);
  }

  appendEvent(evt: KeeperEventRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO events (action_id, smart_account, ledger, kind, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(evt.actionId, evt.smartAccount, evt.ledger, evt.kind, evt.detail, evt.createdAt);
  }

  getRecentEvents(limit = 50): KeeperEventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM events ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      actionId: String(r.action_id),
      smartAccount: String(r.smart_account),
      ledger: Number(r.ledger),
      kind: String(r.kind),
      detail: String(r.detail),
      createdAt: Number(r.created_at),
    }));
  }

  recordMainnetShadow(rec: MainnetShadowLogRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO mainnet_shadow_logs (
        ledger, pool_id, pool_status, oracle_status, account, hf7,
        would_have_done, stage1_repay_usdc7, stage2_sell_xlm7, reason, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      rec.ledger,
      rec.poolId,
      rec.poolStatus,
      rec.oracleStatus,
      rec.account,
      rec.hf7,
      rec.wouldHaveDone,
      rec.stage1RepayUsdc7,
      rec.stage2SellXlm7,
      rec.reason,
      rec.createdAt,
    );
  }

  getMainnetShadowLogs(limit = 50): MainnetShadowLogRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM mainnet_shadow_logs ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      ledger: Number(r.ledger),
      poolId: String(r.pool_id),
      poolStatus: r.pool_status === null || r.pool_status === undefined ? null : Number(r.pool_status),
      oracleStatus: String(r.oracle_status),
      account: String(r.account),
      hf7: String(r.hf7),
      wouldHaveDone: String(r.would_have_done),
      stage1RepayUsdc7: String(r.stage1_repay_usdc7),
      stage2SellXlm7: String(r.stage2_sell_xlm7),
      reason: String(r.reason),
      createdAt: Number(r.created_at),
    }));
  }

  recordShadowDecision(rec: {
    ledger: number;
    smartAccount: string;
    hf7: string;
    triggerHf7: string;
    wouldHaveDone: string;
    reason: string;
    createdAt?: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO shadow_logs (ledger, smart_account, hf7, trigger_hf7, would_have_done, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rec.ledger,
        rec.smartAccount,
        rec.hf7,
        rec.triggerHf7,
        rec.wouldHaveDone,
        rec.reason,
        rec.createdAt ?? Date.now(),
      );
  }

  getShadowDecisions(limit = 200): Array<{
    id: number;
    ledger: number;
    smartAccount: string;
    hf7: string;
    triggerHf7: string;
    wouldHaveDone: string;
    reason: string;
    createdAt: number;
  }> {
    const rows = this.db
      .prepare("SELECT * FROM shadow_logs ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      ledger: Number(r.ledger),
      smartAccount: String(r.smart_account),
      hf7: String(r.hf7),
      triggerHf7: String(r.trigger_hf7),
      wouldHaveDone: String(r.would_have_done),
      reason: String(r.reason),
      createdAt: Number(r.created_at),
    }));
  }

  exportShadowLogsCsv(limit = 500): string {
    const esc = (v: unknown) => {
      const s = String(v ?? "");
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = "kind,ledger,account,hf7,trigger_or_pool,would_have_done,reason,created_at";
    const testnetRows = this.getShadowDecisions(limit).map((r) =>
      [
        "testnet_shadow",
        r.ledger,
        r.smartAccount,
        r.hf7,
        r.triggerHf7,
        r.wouldHaveDone,
        r.reason,
        r.createdAt,
      ]
        .map(esc)
        .join(","),
    );
    const mainnetRows = this.getMainnetShadowLogs(limit).map((r) =>
      [
        "mainnet_shadow",
        r.ledger,
        r.account,
        r.hf7,
        r.poolId,
        r.wouldHaveDone,
        r.reason,
        r.createdAt,
      ]
        .map(esc)
        .join(","),
    );
    return [header, ...testnetRows, ...mainnetRows].join("\n");
  }

  recordError(err: KeeperErrorRecord): void {
    this.db
      .prepare(
        `INSERT INTO keeper_errors (req_id, scope, message, detail, ledger, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        err.reqId,
        err.scope,
        err.message,
        err.detail ?? "",
        err.ledger ?? null,
        err.createdAt,
      );
    // Keep table bounded to last 200 entries so long runs stay lightweight while always preserving latest 20+
    this.db.exec(
      `DELETE FROM keeper_errors WHERE id NOT IN (SELECT id FROM keeper_errors ORDER BY id DESC LIMIT 200)`,
    );
  }

  getRecentErrors(limit = 20): KeeperErrorRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM keeper_errors ORDER BY id DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      reqId: String(r.req_id),
      scope: String(r.scope),
      message: String(r.message),
      detail: String(r.detail ?? ""),
      ledger: r.ledger !== null && r.ledger !== undefined ? Number(r.ledger) : null,
      createdAt: Number(r.created_at),
    }));
  }

  close(): void {
    this.db.close();
  }
}
