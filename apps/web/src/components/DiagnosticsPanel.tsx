import { useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert } from "lucide-react";
import { getTestnetConfig, type LiveTestnetSnapshot, type OracleHistorySnapshot } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { TranslationDict } from "@/i18n";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

export interface KeeperDiagnosticError {
  id?: number;
  reqId: string;
  scope: string;
  message: string;
  detail?: string;
  ledger?: number | null;
  createdAt: number;
}

interface KeeperDiagnosticsPayload {
  running: boolean;
  mode?: "DRY_RUN" | "LIVE";
  executionEnabled?: boolean;
  latestLedger: number;
  rpcEndpoint: string;
  lastRoundMs: number;
  uptimeSecs: number;
  simulationCrashPaused?: boolean;
  recentErrors?: KeeperDiagnosticError[];
  errorCount20?: number;
}

interface Props {
  t: TranslationDict;
  realSnapshot: LiveTestnetSnapshot | null;
  oracleHistory: OracleHistorySnapshot | null;
  keeperOnline: boolean;
  onRefreshLive: () => void;
}

function StatusPill({ level }: { level: "PASS" | "WARN" | "FAIL" }) {
  const cls =
    level === "PASS"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
      : level === "WARN"
        ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400";
  return (
    <Badge variant="outline" className={`font-mono text-[10px] ${cls}`}>
      {level}
    </Badge>
  );
}

export function DiagnosticsPanel({ t, realSnapshot, oracleHistory, keeperOnline, onRefreshLive }: Props) {
  const cfg = getTestnetConfig();
  const [diag, setDiag] = useState<KeeperDiagnosticsPayload | null>(null);
  const [fetchErr, setFetchErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDiagnostics = useCallback(async () => {
    setBusy(true);
    try {
      const resp = await fetch(`${KEEPER_URL}/api/diagnostics`);
      if (!resp.ok) {
        setFetchErr(`Keeper diagnostics returned HTTP ${resp.status}`);
        setDiag(null);
      } else {
        const json = (await resp.json()) as KeeperDiagnosticsPayload;
        setDiag(json);
        setFetchErr(null);
      }
    } catch (err) {
      setFetchErr(err instanceof Error ? err.message : String(err));
      setDiag(null);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const xlmRep = oracleHistory?.assets.XLM;
  const usdcRep = oracleHistory?.assets.USDC;
  const simGuard = oracleHistory?.simulationGuardStatus;

  const checks: Array<{
    name: string;
    level: "PASS" | "WARN" | "FAIL";
    detail: string;
    fix?: string;
  }> = [
    {
      name: "Stellar Testnet RPC",
      level: realSnapshot && realSnapshot.ledgerSequence > 0 ? "PASS" : "FAIL",
      detail: realSnapshot
        ? `Ledger #${realSnapshot.ledgerSequence} reachable (${cfg.sorobanRpc})`
        : "Unable to read latest ledger from Testnet RPC",
      fix: "Check connectivity or SOROBAN_RPC_PRIMARY in .env",
    },
    {
      name: "Keeper Daemon & Safe Mode",
      level:
        keeperOnline && diag?.mode === "DRY_RUN" && !diag?.executionEnabled
          ? "PASS"
          : keeperOnline
            ? "WARN"
            : "FAIL",
      detail: diag
        ? `mode=${diag.mode ?? "UNKNOWN"} · executionEnabled=${String(diag.executionEnabled)} · uptime=${diag.uptimeSecs}s · round=${diag.lastRoundMs}ms`
        : fetchErr ?? "Keeper HTTP server unreachable at 127.0.0.1:8787",
      fix: "Start dry-run keeper: KEEPER_EXECUTE=false pnpm --filter @kyroos/keeper start",
    },
    {
      name: "Oracle check XLM (Reflector / RedStone)",
      level: xlmRep?.status === "OK" ? "PASS" : xlmRep?.status === "UNAVAILABLE" ? "FAIL" : "WARN",
      detail: xlmRep
        ? `status=${xlmRep.status} · age=${xlmRep.ageSecs ?? "—"}s · spread=${xlmRep.spreadBps ?? "—"} bps`
        : "Oracle snapshot unavailable",
      fix: "Inspect live feed staleness with: node scripts/check-oracles.mjs",
    },
    {
      name: "Oracle check USDC (Reflector / RedStone)",
      level: usdcRep?.status === "OK" ? "PASS" : usdcRep?.status === "UNAVAILABLE" ? "FAIL" : "WARN",
      detail: usdcRep
        ? `status=${usdcRep.status} · age=${usdcRep.ageSecs ?? "—"}s · spread=${usdcRep.spreadBps ?? "—"} bps`
        : "Oracle snapshot unavailable",
      fix: "Run node scripts/check-oracles.mjs",
    },
    {
      name: "Crash Lab Simulation Oracles",
      level: simGuard?.status === "OK" ? "PASS" : "WARN",
      detail: simGuard
        ? `status=${simGuard.status} · age=${simGuard.ageSecs ?? "—"}s · spread=${simGuard.spreadBps ?? "—"} bps`
        : "Simulation oracle status pending",
      fix: "Use Refresh Simulation Oracle Prices in Clutch → Crash Lab (simulation)",
    },
    {
      name: "Real Blend Pool (CCEBVD...)",
      level: realSnapshot && realSnapshot.poolStatus !== null ? (realSnapshot.poolStatus <= 1 ? "PASS" : "WARN") : "WARN",
      detail: realSnapshot
        ? `poolStatus=${realSnapshot.poolStatus ?? "unknown"} (${realSnapshot.poolStatus === 0 || realSnapshot.poolStatus === 1 ? "Active" : "Degraded/On Ice"})`
        : "Blend pool status not yet fetched",
    },
  ];

  const contractEntries: Array<[string, string | undefined]> = [
    ["DualOracleGuard (real)", cfg.kyroos.dualOracleGuard],
    ["RedStone SEP-40 Adapter", cfg.kyroos.redstoneSep40Adapter],
    ["SwapAdapter (real)", cfg.kyroos.swapAdapter],
    ["KyroosPolicy (real)", cfg.kyroos.kyroosPolicy],
    ["KyroosProtector (real)", cfg.kyroos.kyroosProtector],
    ["Real Blend Pool (Testnet)", cfg.blendV2.pool],
    ["Simulation Oracle A", cfg.kyroos.simulationOracleA],
    ["Simulation Oracle B", cfg.kyroos.simulationOracleB],
    ["Simulation price check", cfg.kyroos.simulationDualOracleGuard],
    ["Simulation Pool", cfg.kyroos.simulationPool],
    ["Simulation Policy", cfg.kyroos.simulationKyroosPolicy],
    ["Simulation Protector", cfg.kyroos.simulationKyroosProtector],
  ];

  const recentErrors = diag?.recentErrors ?? [];

  return (
    <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Activity className="size-4 text-emerald-600 dark:text-emerald-400" />
                {t.tabDiagnostics} &amp; Preflight Health
              </CardTitle>
              <CardDescription className="mt-1 text-xs text-muted-foreground">
                Live Testnet RPC, Keeper DRY_RUN guardrail, Oracle guard freshness, and last 20 structured keeper errors.
                Run <code className="rounded bg-muted px-1 py-0.5 text-foreground">pnpm preflight</code> for local .env
                and balance cap checks.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                onRefreshLive();
                void loadDiagnostics();
              }}
            >
              <RefreshCw className={`size-3.5 ${busy ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </CardHeader>

        <CardContent className="divide-y divide-border p-0">
          {checks.map((item) => (
            <div key={item.name} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-foreground">{item.name}</div>
                <div className="mt-0.5 text-[11px] text-muted-foreground">{item.detail}</div>
                {item.level !== "PASS" && item.fix && (
                  <div className="mt-1 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                    Fix: {item.fix}
                  </div>
                )}
              </div>
              <StatusPill level={item.level} />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              {recentErrors.length === 0 ? (
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="size-4 text-amber-600 dark:text-amber-400" />
              )}
              Last 20 Keeper Errors ({recentErrors.length})
            </CardTitle>
            <Badge variant="outline" className="text-[10px]">
              Structured reqId log
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {fetchErr && (
            <div className="flex items-center gap-2 p-4 text-xs text-amber-600 dark:text-amber-400">
              <AlertTriangle className="size-4 shrink-0" />
              <span>{fetchErr}</span>
            </div>
          )}
          {!fetchErr && recentErrors.length === 0 && (
            <div className="px-5 py-6 text-center text-xs text-muted-foreground">
              Zero keeper errors recorded in the last 20 bounded diagnostics slots.
            </div>
          )}
          {recentErrors.length > 0 && (
            <div className="divide-y divide-border">
              {recentErrors.map((err, idx) => (
                <div key={err.id ?? `${err.reqId}-${idx}`} className="px-5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {err.reqId}
                      </Badge>
                      <span className="font-mono text-[11px] font-medium text-foreground">{err.scope}</span>
                    </div>
                    <span className="tabular-nums text-[11px] text-muted-foreground">
                      {err.ledger ? `Ledger #${err.ledger} · ` : ""}
                      {new Date(err.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-red-600 dark:text-red-400">{err.message}</div>
                  {err.detail && (
                    <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{err.detail}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-3">
          <CardTitle className="text-sm font-semibold text-foreground">
            Configured Stellar Testnet Contracts ({contractEntries.filter((e) => Boolean(e[1])).length})
          </CardTitle>
        </CardHeader>
        <CardContent className="grid min-w-0 grid-cols-1 gap-2 p-4 sm:grid-cols-2">
          {contractEntries
            .filter((entry): entry is [string, string] => Boolean(entry[1]))
            .map(([label, id]) => (
              <div
                key={label}
                className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-muted/20 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-foreground">{label}</div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">{id}</div>
                </div>
                <a
                  href={`https://stellar.expert/explorer/testnet/contract/${id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  title="View on Stellar Expert"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              </div>
            ))}
        </CardContent>
      </Card>
    </div>
  );
}
