import { useEffect, useMemo, useState } from "react";
import { Download, ExternalLink, Layers, ShieldCheck, Wallet } from "lucide-react";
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
import {
  getActivePositionAddress,
  stellarExpertAccountUrl,
  stellarExpertTxUrl,
  type ActiveSession,
} from "@/wallet";

interface KeeperActionRow {
  actionId: string;
  smartAccount: string;
  ledger: number;
  status: string;
  txHash: string | null;
  createdAt: number;
}

import type { TranslationDict } from "@/i18n";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  recentEvents: OnChainKyroosEvent[];
  onGoArmRule: () => void;
  onGoPosition: () => void;
}

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

export function PortfolioPanel({
  t,
  session,
  snapshot,
  recentEvents,
  onGoArmRule,
  onGoPosition,
}: Props) {
  const activeAddr = getActivePositionAddress(session);
  const [actions, setActions] = useState<KeeperActionRow[]>([]);

  useEffect(() => {
    fetch(`${KEEPER_URL}/api/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { recentActions?: KeeperActionRow[] } | null) => {
        if (data?.recentActions) {
          setActions(
            activeAddr
              ? data.recentActions.filter((a) => a.smartAccount === activeAddr)
              : data.recentActions,
          );
        }
      })
      .catch(() => {});
  }, [activeAddr]);

  const xlmPriceUsd = snapshot?.xlmPrice.pMin14 ? Number(snapshot.xlmPrice.pMin14) / 1e14 : 0;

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

  const handleExportPortfolioCsv = () => {
    const hfStr = snapshot?.debtUsdc7 && snapshot.debtUsdc7 > 0n && snapshot.hf7
      ? formatFixed7(snapshot.hf7, 4)
      : "NO_DEBT";
    const row = [
      new Date().toISOString(),
      activeAddr ?? "NONE",
      snapshot?.ledgerSequence ?? 0,
      snapshot ? formatFixed7(snapshot.collateralXlm7, 7) : "0",
      metrics ? metrics.collateralUsd.toFixed(2) : "0.00",
      snapshot ? formatFixed7(snapshot.debtUsdc7, 7) : "0",
      metrics ? metrics.debtUsd.toFixed(2) : "0.00",
      snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 7) : "0",
      metrics ? metrics.netEquityUsd.toFixed(2) : "0.00",
      hfStr,
      xlmPriceUsd > 0 ? xlmPriceUsd.toFixed(6) : "UNAVAILABLE",
      metrics && snapshot?.debtUsdc7 ? (Number(metrics.triggerXlmPrice14) / 1e14).toFixed(6) : "N/A",
      metrics && snapshot?.debtUsdc7 ? (Number(metrics.liquidationXlmPrice14) / 1e14).toFixed(6) : "N/A",
      snapshot?.policyState ? `#${snapshot.policyState.ruleId} (${snapshot.policyState.paused ? "PAUSED" : "ARMED"})` : "UNARMED",
    ];
    const header = [
      "timestamp_utc",
      "vault_address",
      "ledger_sequence",
      "collateral_xlm",
      "collateral_usd",
      "debt_usdc",
      "debt_usd",
      "emergency_buffer_usdc",
      "net_equity_usd",
      "health_factor",
      "xlm_guard_price_usd",
      "trigger_price_usd",
      "liquidation_price_usd",
      "policy_status",
    ].join(",");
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
    const csv = buildScheduleVdaCsv(recentEvents, xlmPriceUsd);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-schedule-vda-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredChainEvents = activeAddr
    ? recentEvents.filter((e) => e.smartAccount === activeAddr)
    : recentEvents;

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card py-5">
        <CardHeader className="px-5 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                <Wallet className="size-4 text-zinc-400" />
                Vault Portfolio &amp; CSV Ledger
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs text-zinc-400">
                Non-custodial position summary on Stellar Testnet with position and VDA CSV exports.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                className="border-zinc-700 bg-[#1c1c20] text-zinc-100 hover:bg-zinc-800"
                onClick={handleExportPortfolioCsv}
              >
                <Download className="size-3.5" /> {t.exportPortfolioCsv}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
                onClick={handleExportVdaCsv}
              >
                <Download className="size-3.5" /> {t.exportVdaCsv}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#141416] px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <Layers className="size-3.5 text-zinc-400" />
              <span className="text-zinc-400">Active Vault:</span>
              {activeAddr ? (
                <a
                  href={stellarExpertAccountUrl(activeAddr)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-zinc-100 hover:underline"
                >
                  {activeAddr} <ExternalLink className="size-3" />
                </a>
              ) : (
                <span className="text-zinc-500">No session connected</span>
              )}
            </div>
            <Badge
              variant="outline"
              className={
                snapshot?.policyState && !snapshot.policyState.paused
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400"
              }
            >
              <ShieldCheck className="mr-1 size-3" />
              {snapshot?.policyState
                ? snapshot.policyState.paused
                  ? `Paused (#${snapshot.policyState.ruleId})`
                  : `Armed (#${snapshot.policyState.ruleId})`
                : "Not Armed"}
            </Badge>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
              <div className="text-[11px] text-zinc-500">Collateral Supplied</div>
              <div className="mt-0.5 text-lg font-semibold text-zinc-100 tabular-nums">
                {snapshot ? `${formatFixed7(snapshot.collateralXlm7, 2)} XLM` : "0.00 XLM"}
              </div>
              <div className="text-[11px] text-zinc-500">
                ${metrics ? metrics.collateralUsd.toFixed(2) : "0.00"} USD
              </div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
              <div className="text-[11px] text-zinc-500">Borrowed Debt</div>
              <div className="mt-0.5 text-lg font-semibold text-zinc-100 tabular-nums">
                ${snapshot ? formatFixed7(snapshot.debtUsdc7, 2) : "0.00"}
              </div>
              <div className="text-[11px] text-zinc-500">
                Trigger @ {metrics && snapshot?.debtUsdc7 ? `$${(Number(metrics.triggerXlmPrice14) / 1e14).toFixed(4)}` : "—"}
              </div>
            </div>
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
              <div className="text-[11px] text-emerald-400">Emergency Buffer</div>
              <div className="mt-0.5 text-lg font-semibold text-emerald-400 tabular-nums">
                ${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "0.00"}
              </div>
              <div className="text-[11px] text-zinc-500">Idle USDC inside Vault</div>
            </div>
            <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
              <div className="text-[11px] text-zinc-500">Net Equity / HF</div>
              <div className="mt-0.5 text-lg font-semibold text-zinc-100 tabular-nums">
                ${metrics ? metrics.netEquityUsd.toFixed(2) : "0.00"}
              </div>
              <div className="text-[11px] text-zinc-500">
                HF:{" "}
                {snapshot?.debtUsdc7 && snapshot.debtUsdc7 > 0n && snapshot.hf7
                  ? formatFixed7(snapshot.hf7, 2)
                  : "∞"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={onGoPosition}>
              Manage Position &amp; Buffer
            </Button>
            {!snapshot?.policyState && (
              <Button size="sm" variant="outline" onClick={onGoArmRule}>
                Arm Protection Rule
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-card py-4">
        <CardHeader className="px-5 pb-2">
          <CardTitle className="text-sm font-semibold text-zinc-100">
            Recent Protection &amp; Policy Transactions
          </CardTitle>
        </CardHeader>
        <CardContent className="px-5">
          {filteredChainEvents.length === 0 && actions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-800 bg-[#141416] p-5 text-center text-xs text-zinc-500">
              No on-chain protection or policy events recorded yet for this vault.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-zinc-800 text-[11px] text-zinc-500 uppercase">
                  <tr>
                    <th className="py-2 pr-3">Event</th>
                    <th className="py-2 pr-3">Ledger</th>
                    <th className="py-2 pr-3">Detail</th>
                    <th className="py-2 text-right">Tx</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {filteredChainEvents.slice(0, 12).map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 pr-3 font-medium text-zinc-200">{ev.kind}</td>
                      <td className="py-2 pr-3 font-mono text-zinc-400">#{ev.ledger}</td>
                      <td className="py-2 pr-3 text-zinc-400">{ev.detail}</td>
                      <td className="py-2 text-right">
                        {ev.txHash ? (
                          <a
                            href={stellarExpertTxUrl(ev.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:underline"
                          >
                            {ev.txHash.slice(0, 8)}... <ExternalLink className="size-3" />
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                  {actions.slice(0, 10).map((act) => (
                    <tr key={act.actionId}>
                      <td className="py-2 pr-3 font-medium text-zinc-300">{act.status}</td>
                      <td className="py-2 pr-3 font-mono text-zinc-400">#{act.ledger}</td>
                      <td className="py-2 pr-3 text-zinc-400">Keeper execution log</td>
                      <td className="py-2 text-right">
                        {act.txHash ? (
                          <a
                            href={stellarExpertTxUrl(act.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:underline"
                          >
                            {act.txHash.slice(0, 8)}... <ExternalLink className="size-3" />
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
