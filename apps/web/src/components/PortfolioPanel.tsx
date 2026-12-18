import { useMemo, useState } from "react";
import { Download, ExternalLink, TrendingDown, Wallet } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  buildScheduleVdaCsv,
  computePositionThresholds,
  formatFixed7,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import type { TranslationDict } from "@/i18n";
import { getActivePositionAddress, stellarExpertAccountUrl, type ActiveSession } from "@/wallet";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  realSnapshot: LiveTestnetSnapshot | null;
  demoSnapshot: LiveTestnetSnapshot | null;
  recentEvents: OnChainKyroosEvent[];
}

function PoolMetricSummary({
  label,
  tag,
  snapshot,
  t,
}: {
  label: string;
  tag: string;
  snapshot: LiveTestnetSnapshot | null;
  t: TranslationDict;
}) {
  const metrics = useMemo(() => {
    const xlmP = snapshot?.xlmPrice.pMin14 ?? null;
    const usdcP = snapshot?.usdcPrice.pMax14 ?? null;
    if (!snapshot || xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) return null;
    return computePositionThresholds({
      collateralXlm7: snapshot.collateralXlm7,
      debtUsdc7: snapshot.debtUsdc7,
      xlmPrice14: xlmP,
      usdcPrice14: usdcP,
      cFactor7: snapshot.xlmReserve.cFactor7,
      lFactor7: snapshot.usdcReserve.lFactor7,
      triggerHf7: snapshot.policyState?.triggerHf7 ?? 11_500_000n,
    });
  }, [snapshot]);

  const hfDisplay = !snapshot
    ? t.unavailable
    : snapshot.debtUsdc7 <= 0n
      ? "No Debt"
      : snapshot.hf7 !== null
        ? formatFixed7(snapshot.hf7, 2)
        : t.unavailable;

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-border">
        <span className="text-sm font-semibold text-foreground">{label}</span>
        <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400">
          {tag}
        </Badge>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 tabular-nums">
        <div>
          <div className="text-[11px] text-muted-foreground">{t.healthFactorSub}</div>
          <div className="mt-0.5 text-lg font-semibold text-foreground">{hfDisplay}</div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">{t.liqPriceLabel} (XLM)</div>
          <div className="mt-0.5 text-lg font-semibold text-foreground">
            {metrics && snapshot?.debtUsdc7 && snapshot.debtUsdc7 > 0n
              ? `$${(Number(metrics.liquidationXlmPrice14) / 1e14).toFixed(4)}`
              : "—"}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">{t.pnlLabel}</div>
          <div className="mt-0.5 text-sm font-medium text-muted-foreground">{t.unavailable}</div>
          <div className="text-[10px] text-muted-foreground">No on-chain entry basis</div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">{t.borrowRateLabel}</div>
          <div className="mt-0.5 text-sm font-medium text-muted-foreground">{t.unavailable}</div>
          <div className="text-[10px] text-muted-foreground">
            {snapshot ? `d_rate index: ${formatFixed7(snapshot.usdcReserve.dRate12 / 100_000n, 4)}` : "RPC syncing"}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">Supplied Collateral</div>
          <div className="mt-0.5 text-sm font-semibold text-foreground">
            {snapshot ? `${formatFixed7(snapshot.collateralXlm7, 2)} XLM` : t.unavailable}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-muted-foreground">Debt Balance</div>
          <div className="mt-0.5 text-sm font-semibold text-foreground">
            {snapshot ? `$${formatFixed7(snapshot.debtUsdc7, 2)}` : t.unavailable}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PortfolioPanel({ t, session, realSnapshot, demoSnapshot, recentEvents }: Props) {
  const activeAddr = getActivePositionAddress(session);
  const [whatIfDropPct, setWhatIfDropPct] = useState(15);

  const primarySnap =
    (demoSnapshot && demoSnapshot.debtUsdc7 > 0n ? demoSnapshot : null) ?? realSnapshot ?? demoSnapshot;

  const whatIf = useMemo(() => {
    const xlmP = primarySnap?.xlmPrice.pMin14 ?? null;
    const usdcP = primarySnap?.usdcPrice.pMax14 ?? null;
    if (!primarySnap || primarySnap.debtUsdc7 <= 0n || xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) {
      return null;
    }
    const shockedXlm14 = (xlmP * BigInt(100 - whatIfDropPct)) / 100n;
    const cFactor = primarySnap.xlmReserve.cFactor7;
    const lFactor = primarySnap.usdcReserve.lFactor7;
    const liabDenom = (primarySnap.debtUsdc7 * usdcP * 10_000_000n) / (lFactor > 0n ? lFactor : 10_000_000n);
    const projectedHf7 = liabDenom > 0n ? (primarySnap.collateralXlm7 * shockedXlm14 * cFactor) / liabDenom : 999_000_000n;
    const trigHf7 = primarySnap.policyState?.triggerHf7 ?? 11_500_000n;
    return {
      shockedUsd: (Number(shockedXlm14) / 1e14).toFixed(4),
      projectedHf7,
      breachesTrigger: projectedHf7 <= trigHf7,
      breachesLiq: projectedHf7 <= 10_000_000n,
    };
  }, [primarySnap, whatIfDropPct]);

  const historySeries = useMemo(() => {
    const filtered = activeAddr ? recentEvents.filter((e) => e.smartAccount === activeAddr) : recentEvents;
    const pts: Array<{ ledger: string; hfBefore: number | null; hfAfter: number | null }> = [];
    for (const ev of [...filtered].reverse()) {
      if (ev.hfBefore7 !== undefined || ev.hfAfter7 !== undefined) {
        pts.push({
          ledger: `#${ev.ledger}`,
          hfBefore: ev.hfBefore7 !== undefined ? Number(ev.hfBefore7) / 1e7 : null,
          hfAfter: ev.hfAfter7 !== undefined ? Number(ev.hfAfter7) / 1e7 : null,
        });
      }
    }
    return pts;
  }, [recentEvents, activeAddr]);

  const exportCsvRow = (poolLabel: string, snap: LiveTestnetSnapshot | null) => {
    const xlmP = snap?.xlmPrice.pMin14 ?? null;
    const usdcP = snap?.usdcPrice.pMax14 ?? null;
    const m =
      snap && xlmP && usdcP && xlmP > 0n && usdcP > 0n
        ? computePositionThresholds({
            collateralXlm7: snap.collateralXlm7,
            debtUsdc7: snap.debtUsdc7,
            xlmPrice14: xlmP,
            usdcPrice14: usdcP,
            cFactor7: snap.xlmReserve.cFactor7,
            lFactor7: snap.usdcReserve.lFactor7,
            triggerHf7: snap.policyState?.triggerHf7 ?? 11_500_000n,
          })
        : null;
    const hf = snap?.debtUsdc7 && snap.debtUsdc7 > 0n && snap.hf7 ? formatFixed7(snap.hf7, 4) : "NO_DEBT";
    return [
      new Date().toISOString(),
      poolLabel,
      activeAddr ?? "NONE",
      snap?.ledgerSequence ?? 0,
      snap ? formatFixed7(snap.collateralXlm7, 7) : "0",
      snap ? formatFixed7(snap.debtUsdc7, 7) : "0",
      snap ? formatFixed7(snap.walletUsdcBalance7, 7) : "0",
      hf,
      m && snap?.debtUsdc7 ? (Number(m.liquidationXlmPrice14) / 1e14).toFixed(6) : "UNAVAILABLE",
      "UNAVAILABLE",
    ];
  };

  const handleExportPortfolioCsv = () => {
    const header = [
      "timestamp_utc",
      "pool",
      "account_address",
      "ledger",
      "collateral_xlm",
      "debt",
      "vault_stable_buffer",
      "health_factor",
      "liquidation_price_usd",
      "pnl_usd",
    ].join(",");
    const rows = [exportCsvRow("Real Blend Pool", realSnapshot), exportCsvRow("Testnet demo pool", demoSnapshot)];
    const csv = `${header}\n${rows.map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\n")}\n`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportVdaCsv = () => {
    const xlmP = realSnapshot?.xlmPrice.pMin14 ? Number(realSnapshot.xlmPrice.pMin14) / 1e14 : 0;
    const csv = buildScheduleVdaCsv(recentEvents, xlmP);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-schedule-vda-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <Card className="border-border bg-card">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Wallet className="size-4 text-emerald-600 dark:text-emerald-400" />
                {t.tabPortfolio}
              </CardTitle>
              <CardDescription className="mt-1 text-xs text-muted-foreground">
                Live Testnet positions across Blend V2 and Testnet demo pool. Uncomputed metrics are marked{" "}
                {t.unavailable}.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={handleExportPortfolioCsv}>
                <Download className="size-3.5" /> {t.exportPortfolioCsv}
              </Button>
              <Button size="sm" variant="outline" onClick={handleExportVdaCsv}>
                <Download className="size-3.5" /> {t.exportVdaCsv}
              </Button>
            </div>
          </div>
          {activeAddr && (
            <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
              <span>Account:</span>
              <a
                href={stellarExpertAccountUrl(activeAddr)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-foreground hover:underline"
              >
                {activeAddr} <ExternalLink className="size-3" />
              </a>
            </div>
          )}
        </CardHeader>
      </Card>

      {/* Per-Pool Comparison Grid */}
      <div className="grid gap-4 lg:grid-cols-2">
        <PoolMetricSummary
          label={t.realBlendPoolLabel}
          tag={`${t.skewedOracleLabel} oracle`}
          snapshot={realSnapshot}
          t={t}
        />
        <PoolMetricSummary
          label={t.demoPoolLabel}
          tag={t.controlledPricesLabel}
          snapshot={demoSnapshot}
          t={t}
        />
      </div>

      {/* Position History Chart + What-If Slider */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="border-border bg-card lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">On-Chain Position History</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Plotted strictly from emitted on-chain protection events (`hf_before` / `hf_after`).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {historySeries.length > 0 ? (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={historySeries}>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="ledger" stroke="var(--muted-foreground)" tick={{ fontSize: 11 }} />
                    <YAxis stroke="var(--muted-foreground)" tick={{ fontSize: 11 }} domain={[0.8, "auto"]} width={44} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--card)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <ReferenceLine y={1.0} stroke="#ef4444" strokeDasharray="3 3" />
                    <Line type="monotone" dataKey="hfBefore" name="HF Before" stroke="#71717a" strokeWidth={1.75} />
                    <Line type="monotone" dataKey="hfAfter" name="HF After" stroke="#10b981" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-44 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
                {t.unavailable} — no on-chain rescue events found for this ledger window
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <TrendingDown className="size-4 text-emerald-600 dark:text-emerald-400" />
              {t.whatIfDropLabel}
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Exact fixed-point projection from your active position
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="text-muted-foreground">Price Shock</span>
              <span className="font-semibold text-foreground">-{whatIfDropPct}% XLM</span>
            </div>
            <Slider
              value={[whatIfDropPct]}
              onValueChange={(vals) => setWhatIfDropPct(vals[0] ?? 0)}
              min={0}
              max={60}
              step={1}
            />
            {whatIf ? (
              <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Simulated XLM</span>
                  <span className="font-medium text-foreground">${whatIf.shockedUsd}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Projected HF</span>
                  <span
                    className={
                      whatIf.breachesLiq
                        ? "font-semibold text-red-600 dark:text-red-400"
                        : whatIf.breachesTrigger
                          ? "font-semibold text-amber-600 dark:text-amber-400"
                          : "font-semibold text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {formatFixed7(whatIf.projectedHf7, 2)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                Open a position with live oracle pricing to simulate XLM drops.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
