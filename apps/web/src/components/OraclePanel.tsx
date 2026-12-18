import { useMemo, useState } from "react";
import { Radio } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { OracleAssetReport, OracleAssetSymbol, OracleHistorySnapshot, OracleRowStatus } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { TranslationDict } from "@/i18n";

interface Props {
  t: TranslationDict;
  history: OracleHistorySnapshot | null;
  loading: boolean;
}

function fmtUsd14(p14: bigint | null | undefined, unavailableLabel: string): string {
  if (p14 === null || p14 === undefined || p14 <= 0n) return unavailableLabel;
  return `$${(Number(p14) / 1e14).toFixed(4)}`;
}

function statusBadgeStyle(status: OracleRowStatus): string {
  if (status === "OK") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
  }
  if (status === "DIVERGENCE" || status === "STALE") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400";
  }
  return "border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400";
}

function formatTickTime(tsSecs: number): string {
  if (!tsSecs) return "—";
  const d = new Date(tsSecs * 1000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export function OraclePanel({ t, history, loading }: Props) {
  const [selectedAsset, setSelectedAsset] = useState<OracleAssetSymbol>("XLM");
  const assets: OracleAssetSymbol[] = ["XLM", "USDC", "kUSDC"];

  const report: OracleAssetReport | null = history?.assets[selectedAsset] ?? null;
  const maxDevBps = history?.maxDevBps ?? 300n;

  const chartData = useMemo(() => {
    if (!report) return [];
    const byTs = new Map<number, { ts: number; time: string; primary?: number; secondary?: number }>();
    for (const pt of report.primaryTicks) {
      const existing = byTs.get(pt.tsSecs) ?? { ts: pt.tsSecs, time: formatTickTime(pt.tsSecs) };
      existing.primary = Number(pt.price14) / 1e14;
      byTs.set(pt.tsSecs, existing);
    }
    for (const pt of report.secondaryTicks) {
      const existing = byTs.get(pt.tsSecs) ?? { ts: pt.tsSecs, time: formatTickTime(pt.tsSecs) };
      existing.secondary = Number(pt.price14) / 1e14;
      byTs.set(pt.tsSecs, existing);
    }
    return Array.from(byTs.values()).sort((a, b) => a.ts - b.ts);
  }, [report]);

  const rows: Array<{
    source: string;
    tag?: string;
    price: string;
    age: string;
    spread: string;
    status: OracleRowStatus;
  }> = report
    ? [
        {
          source: selectedAsset === "kUSDC" ? "DemoDualOracleGuard" : "DualOracleGuard (Kyroos)",
          price: fmtUsd14(report.guardPrice14, t.unavailable),
          age: report.ageSecs !== null ? `${report.ageSecs}s` : t.unavailable,
          spread: report.spreadBps !== null ? `${report.spreadBps} bps` : t.unavailable,
          status: report.status,
        },
        {
          source: report.primarySourceName,
          price: fmtUsd14(report.primaryPrice14, t.unavailable),
          age: report.ageSecs !== null ? `${report.ageSecs}s` : t.unavailable,
          spread: "Reference",
          status: report.primaryPrice14 && report.primaryPrice14 > 0n ? "OK" : "UNAVAILABLE",
        },
        {
          source: report.secondarySourceName,
          price: fmtUsd14(report.secondaryPrice14, t.unavailable),
          age: report.ageSecs !== null ? `${report.ageSecs}s` : t.unavailable,
          spread: report.spreadBps !== null ? `${report.spreadBps} bps` : t.unavailable,
          status: report.secondaryPrice14 && report.secondaryPrice14 > 0n ? "OK" : "UNAVAILABLE",
        },
        {
          source: "Real Blend Pool Oracle",
          tag: t.skewedOracleLabel,
          price: fmtUsd14(report.blendPoolOracle14, t.unavailable),
          age: "—",
          spread: "External pool",
          status: report.blendPoolOracle14 && report.blendPoolOracle14 > 0n ? "OK" : "UNAVAILABLE",
        },
        {
          source: "Kyroos Demo Pool Oracle",
          tag: t.controlledPricesLabel,
          price: fmtUsd14(report.demoPoolOracle14, t.unavailable),
          age: "—",
          spread: "Demo sync",
          status: report.demoPoolOracle14 && report.demoPoolOracle14 > 0n ? "OK" : "UNAVAILABLE",
        },
      ]
    : [];

  return (
    <Card className="border-border bg-card">
      <CardHeader className="border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <Radio className="size-4 text-emerald-600 dark:text-emerald-400" />
              {t.oracleBarTitle}
            </CardTitle>
            <CardDescription className="mt-1 text-xs text-muted-foreground">
              Live SEP-40 tick history from Testnet feeds. Missing or halted feeds render as {t.unavailable} — never
              guessed.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-muted/50 p-0.5">
              {assets.map((asset) => {
                const active = selectedAsset === asset;
                return (
                  <Button
                    key={asset}
                    type="button"
                    size="xs"
                    variant={active ? "default" : "ghost"}
                    className={
                      active
                        ? "bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950"
                        : "text-muted-foreground hover:text-foreground"
                    }
                    onClick={() => setSelectedAsset(asset)}
                  >
                    {asset}
                  </Button>
                );
              })}
            </div>

            {report ? (
              <Badge variant="outline" className={statusBadgeStyle(report.status)}>
                {report.status}
              </Badge>
            ) : (
              <Badge variant="outline" className={statusBadgeStyle("UNAVAILABLE")}>
                {loading ? "LOADING" : "UNAVAILABLE"}
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 pt-5">
        {/* Top Metrics Strip */}
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <div className="text-[11px] text-muted-foreground">Guard Price ({selectedAsset})</div>
            <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
              {report ? fmtUsd14(report.guardPrice14, t.unavailable) : t.unavailable}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <div className="text-[11px] text-muted-foreground">Max Feed Age</div>
            <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
              {report?.ageSecs !== null && report?.ageSecs !== undefined ? `${report.ageSecs}s` : t.unavailable}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <div className="text-[11px] text-muted-foreground">Cross-Source Spread</div>
            <div className="mt-1 text-xl font-semibold text-foreground tabular-nums">
              {report?.spreadBps !== null && report?.spreadBps !== undefined
                ? `${report.spreadBps} bps`
                : t.unavailable}
            </div>
            <div className="text-[11px] text-muted-foreground tabular-nums">Band max: {maxDevBps.toString()} bps</div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <div className="text-[11px] text-muted-foreground">Gate Status</div>
            <div className="mt-1 text-xl font-semibold text-foreground">{report?.status ?? "UNAVAILABLE"}</div>
            {report?.errorDetail && report.status !== "OK" && (
              <div className="truncate text-[11px] text-amber-600 dark:text-amber-400" title={report.errorDetail}>
                Fail-closed guard active
              </div>
            )}
          </div>
        </div>

        {/* Real SEP-40 Tick History Chart */}
        <div className="rounded-lg border border-border bg-background p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">
              {selectedAsset} Real Tick History (UTC)
            </span>
            <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-emerald-500" />
                {report?.primarySourceName ?? "Primary"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-zinc-400" />
                {report?.secondarySourceName ?? "Secondary"}
              </span>
            </div>
          </div>

          {chartData.length > 0 ? (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" stroke="var(--muted-foreground)" tick={{ fontSize: 11 }} />
                  <YAxis
                    stroke="var(--muted-foreground)"
                    tick={{ fontSize: 11 }}
                    domain={["auto", "auto"]}
                    tickFormatter={(v: number) => `$${v.toFixed(4)}`}
                    width={68}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--card)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--foreground)",
                    }}
                    formatter={(val: unknown) => [
                      typeof val === "number" ? `$${val.toFixed(5)}` : t.unavailable,
                      "USD",
                    ]}
                  />
                  <Line
                    type="monotone"
                    dataKey="primary"
                    name={report?.primarySourceName ?? "Primary"}
                    stroke="#10b981"
                    strokeWidth={2}
                    dot={{ r: 3.5 }}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="secondary"
                    name={report?.secondarySourceName ?? "Secondary"}
                    stroke="#71717a"
                    strokeWidth={1.75}
                    dot={{ r: 3 }}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex h-44 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
              {loading ? "Loading verified Testnet ticks..." : `${t.unavailable} — no SEP-40 ticks returned for ${selectedAsset}`}
            </div>
          )}
        </div>

        {/* Feed & Pool Oracle Rows */}
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-2.5 py-2.5 font-medium sm:px-4">Oracle Source</th>
                <th className="px-2.5 py-2.5 font-medium sm:px-4">Price ({selectedAsset})</th>
                <th className="px-2.5 py-2.5 font-medium sm:px-4">Age</th>
                <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Spread / Role</th>
                <th className="px-2.5 py-2.5 text-right font-medium sm:px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {rows.length > 0 ? (
                rows.map((r) => (
                  <tr key={r.source} className="hover:bg-muted/20">
                    <td className="px-2.5 py-3 font-medium text-foreground sm:px-4">
                      <span>{r.source}</span>
                      {r.tag && (
                        <Badge variant="outline" className="ml-1.5 border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400">
                          {r.tag}
                        </Badge>
                      )}
                    </td>
                    <td className="px-2.5 py-3 font-mono text-foreground sm:px-4">{r.price}</td>
                    <td className="px-2.5 py-3 text-muted-foreground sm:px-4">{r.age}</td>
                    <td className="hidden px-4 py-3 text-muted-foreground sm:table-cell">{r.spread}</td>
                    <td className="px-2.5 py-3 text-right sm:px-4">
                      <Badge variant="outline" className={statusBadgeStyle(r.status)}>
                        {r.status}
                      </Badge>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                    {loading ? "Loading oracle feeds..." : t.unavailable}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
