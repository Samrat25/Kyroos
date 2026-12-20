import { useMemo, useState } from "react";
import { ArrowUpRight, Download, ExternalLink, Landmark, Shield, TrendingDown, Vault } from "lucide-react";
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
  computeHealthFactor7,
  formatFixed7,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import { matchingRule } from "./health";
import { NextStep, Row, useDesk } from "./Desk";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import type { TranslationDict } from "@/i18n";
import { getActiveSmartAccountAddress, getActivePositionAddress, stellarExpertAccountUrl, type ActiveSession } from "@/wallet";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  realSnapshot: LiveTestnetSnapshot | null;
  recentEvents: OnChainKyroosEvent[];
  keeperStatus: string;
}

export function PortfolioPanel({ t, session, realSnapshot: data, recentEvents: events, keeperStatus }: Props) {
  const activeAddr = getActivePositionAddress(session);
  const {c, words, state, connect, go} = useDesk();
  const smart = getActiveSmartAccountAddress(session);
  const realSnapshot = activeAddr && activeAddr === data?.accountAddress ? data : null;
  const recentEvents = useMemo(()=>smart ? events.filter(e=>e.smartAccount === smart) : [], [events,smart]);
  const [whatIfDropPct, setWhatIfDropPct] = useState(0);

  const metrics = useMemo(() => {
    const xlmP = realSnapshot?.xlmPrice.pMin14 ?? null;
    const usdcP = realSnapshot?.usdcPrice.pMax14 ?? null;
    if (realSnapshot?.oracleStatus !== "OK" || xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) return null;
    return computePositionThresholds({
      collateralXlm7: realSnapshot.collateralXlm7,
      debtUsdc7: realSnapshot.debtUsdc7,
      xlmPrice14: xlmP,
      usdcPrice14: usdcP,
      cFactor7: realSnapshot.xlmReserve.cFactor7,
      lFactor7: realSnapshot.usdcReserve.lFactor7,
      triggerHf7: matchingRule(realSnapshot)?.triggerHf7 ?? 10_000_000n,
    });
  }, [realSnapshot]);

  const whatIf = useMemo(() => {
    const xlmP = realSnapshot?.xlmPrice.pMin14 ?? null;
    const usdcP = realSnapshot?.usdcPrice.pMax14 ?? null;
    if (realSnapshot?.oracleStatus !== "OK" || realSnapshot.debtUsdc7 <= 0n || xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) {
      return null;
    }
    const shockedXlm14 = (xlmP * BigInt(100 - whatIfDropPct)) / 100n;
    const cFactor = realSnapshot.xlmReserve.cFactor7;
    const lFactor = realSnapshot.usdcReserve.lFactor7;
    if(cFactor<=0n || lFactor<=0n)return null;
    const projectedHf7 = computeHealthFactor7(realSnapshot.collateralXlm7,shockedXlm14,cFactor,realSnapshot.debtUsdc7,usdcP,lFactor);
    const rule=matchingRule(realSnapshot);
    return {
      shockedUsd: (Number(shockedXlm14) / 1e14).toFixed(4),
      projectedHf7,
      breachesTrigger: rule && !rule.paused && projectedHf7 <= rule.triggerHf7,
      breachesLiq: projectedHf7 <= 10_000_000n,
    };
  }, [realSnapshot, whatIfDropPct]);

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

  const hfDisplay = !realSnapshot
    ? t.unavailable
    : realSnapshot.debtUsdc7 <= 0n
      ? "No Debt"
      : realSnapshot.oracleStatus === "OK" && realSnapshot.hf7 !== null
        ? formatFixed7(realSnapshot.hf7, 2)
        : t.unavailable;

  const handleExportPortfolioCsv = () => {
    const header = [
      "timestamp_utc",
      "pool",
      "account_address",
      "ledger",
      "collateral_xlm",
      "debt_usdc",
      "vault_usdc_buffer",
      "health_factor",
      "liquidation_price_usd",
      "pnl_usd",
    ].join(",");
    const row = [
      new Date().toISOString(),
      "Real Blend Pool (Testnet)",
      activeAddr ?? "NONE",
      realSnapshot?.ledgerSequence ?? "UNAVAILABLE",
      realSnapshot ? formatFixed7(realSnapshot.collateralXlm7, 7) : "UNAVAILABLE",
      realSnapshot ? formatFixed7(realSnapshot.debtUsdc7, 7) : "UNAVAILABLE",
      realSnapshot && smart ? formatFixed7(realSnapshot.walletUsdcBalance7, 7) : "UNAVAILABLE",
      hfDisplay,
      metrics && realSnapshot?.debtUsdc7 ? (Number(metrics.liquidationXlmPrice14) / 1e14).toFixed(6) : "UNAVAILABLE",
      "UNAVAILABLE",
    ];
    const csv = `${header}\n${row.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")}\n`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportVdaCsv = () => {
    if(!metrics || !realSnapshot?.xlmPrice.pMin14) return;
    const xlmP = Number(realSnapshot.xlmPrice.pMin14) / 1e14;
    const csv = buildScheduleVdaCsv(recentEvents, xlmP);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-schedule-vda-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const shortcuts = [
    ["lend", Landmark, t.tabLend, "Supply collateral or manage debt"],
    ["vault", Vault, t.tabVault, "Manage your repayment reserve"],
    ["guard", Shield, t.tabGuard, "Review your protection limits"],
  ] as const;
  const rule = !smart ? "Smart account required" : !realSnapshot ? t.unavailable :
    state.paused ? "Paused" : state.signed ? "Rule signed" : realSnapshot.policyState ? "Check rule" : "No rule found";
  return (<div className="dash-stack">
    <div className="dash-grid">
      <section className="dash-card">
        {!activeAddr ? <>
          <div className="dash-head"><h2>{c.guide[0]![0]}</h2><span className="dash-spark" aria-hidden="true">✦</span></div>
          <p className="dash-note">{c.guide[0]![1]}</p>
          <p className="dash-note">Connecting lets you see your Blend balances. You review and sign each change separately.</p>
          <div className="dash-actions"><button className="dash-pill" onClick={connect}>{c.connect}<ArrowUpRight size={16}/></button>
            <button onClick={()=>go("setup")}>{c.setup}</button>
          </div>
        </> : <>
          <div className="dash-head"><h2>{words.position}</h2>
            <a className="dash-link" href={stellarExpertAccountUrl(activeAddr)} target="_blank" rel="noreferrer">
              {activeAddr.slice(0,6)}…{activeAddr.slice(-4)} <ExternalLink size={15}/>
            </a>
          </div>
          {!smart && <p className="dash-warning">This is your wallet position. Kyroos can only protect a loan in your smart account.</p>}
          {realSnapshot ? <>
            <div className="dash-pair">
              <div className="dash-stat"><span>{words.collateral}</span><strong>{formatFixed7(realSnapshot.collateralXlm7,2)} <small>XLM</small></strong></div>
              <div className="dash-stat"><span>{c.debt}</span><strong>{formatFixed7(realSnapshot.debtUsdc7,2)} <small>USDC</small></strong></div>
            </div>
            <div>
              <Row label={t.healthFactorSub}>{hfDisplay}</Row>
              {!!realSnapshot.debtUsdc7 && <Row label="Estimated liquidation price">{metrics ? "$"+(Number(metrics.liquidationXlmPrice14)/1e14).toFixed(4) : t.unavailable}</Row>}
              {smart && <Row label={c.saved}>{formatFixed7(realSnapshot.walletUsdcBalance7,2)} USDC</Row>}
              <Row label={t.tabGuard}>{rule}</Row>
              <Row label="Keeper">{keeperStatus}</Row>
            </div>
            {state.pricesBlocked && <button className="dash-link" onClick={()=>go("oracle")}>{c.prices}<ArrowUpRight size={16}/></button>}
            {realSnapshot.debtUsdc7 > 0n && <p className="dash-note">The guard’s estimate can differ from the Blend Testnet pool. A signed rule does not guarantee repayment.</p>}
          </> : <p className="dash-note">{c.read}</p>}
          {(!smart || realSnapshot) && <NextStep view="portfolio"/>}
        </>}
      </section>
      <aside className="dash-card">
        <h2>{words.quick}</h2>
        <div>{shortcuts.map(([id,Icon,title,hint])=>
          <button className="dash-shortcut" key={id} onClick={()=>go(id)}><Icon size={20}/><span>{title}<small>{hint}</small></span><ArrowUpRight size={17}/></button>)}
        </div>
      </aside>
    </div>
    {realSnapshot && <>
      {/* Position History Chart + What-If Slider */}
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <Card className="border-border bg-card min-w-0">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">On-Chain Position History</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Loan health before and after each recorded repayment.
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
                    <Line type="monotone" dataKey="hfAfter" name="HF After" stroke="var(--ice)" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-44 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground">
                No recent protection events to display.
              </div>
            )}
          </CardContent>
        </Card>

        <details className="dash-more"><summary>Price simulation without repayment</summary>
        <Card className="border-border bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <TrendingDown className="size-4 text-emerald-600 dark:text-emerald-400" />
              {t.whatIfDropLabel}
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              See how a lower XLM price would affect your loan.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="text-muted-foreground">Price Shock</span>
              <span className="font-semibold text-foreground">-{whatIfDropPct}% XLM</span>
            </div>
            <Slider
              disabled={!whatIf} aria-label="XLM price drop" value={[whatIfDropPct]}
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
        </Card></details>
      </div>
      <div className="dash-actions">
        <Button variant="outline" onClick={handleExportPortfolioCsv}><Download size={15}/>{t.exportPortfolioCsv}</Button>
        {recentEvents.length > 0 && metrics && <Button variant="outline" onClick={handleExportVdaCsv}><Download size={15}/>{t.exportVdaCsv}</Button>}
      </div>
    </>}
    </div>
  );
}
