import { useEffect, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import {
  buildScheduleVdaCsv,
  fetchOnChainKyroosEvents,
  fetchWithTimeout,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { stellarExpertAccountUrl, stellarExpertTxUrl } from "@/wallet";

interface KeeperEvt {
  actionId: string;
  smartAccount: string;
  ledger: number;
  kind: string;
  detail: string;
  createdAt: number;
}

interface RecentAction {
  actionId: string;
  smartAccount: string;
  ledger: number;
  status: string;
  txHash: string | null;
  createdAt: number;
}

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

function extractTxHash(detail: string): string | null {
  try {
    const parsed = JSON.parse(detail) as { txHash?: unknown };
    if (typeof parsed.txHash === "string" && /^[a-f0-9]{64}$/i.test(parsed.txHash)) {
      return parsed.txHash;
    }
  } catch {
    // fallback to plain-text regex extraction
  }
  const match = detail.match(/(?:txHash["':=\s]+|tx=)?([a-f0-9]{64})/i);
  return match ? match[1]! : null;
}

interface ParsedActionCost {
  stage1RepaidUsdc: string | null;
  stage2SwappedXlm: string | null;
  stage2RepaidUsdc: string | null;
  feeXlm: string | null;
  cpuInsns: number | null;
}

function parseActionCost(detail: string): ParsedActionCost | null {
  try {
    const start = detail.indexOf("{");
    if (start < 0) return null;
    const p = JSON.parse(detail.slice(start)) as Record<string, unknown>;
    const r = p.resources as Record<string, unknown> | undefined;
    const fmt7 = (v: unknown) =>
      typeof v === "string" || typeof v === "number" ? (Number(v) / 1e7).toFixed(2) : null;
    return {
      stage1RepaidUsdc: fmt7(p.stage1_repaid),
      stage2SwappedXlm: fmt7(p.stage2_swapped_col),
      stage2RepaidUsdc: fmt7(p.stage2_repaid),
      feeXlm:
        r && (typeof r.minResourceFee === "string" || typeof r.minResourceFee === "number")
          ? (Number(r.minResourceFee) / 1e7).toFixed(4)
          : null,
      cpuInsns: r && typeof r.cpuInstructions === "number" ? r.cpuInstructions : null,
    };
  } catch {
    return null;
  }
}

export function ActivityFeed({
  title,
  smartAccountFilter,
  xlmUsdPrice = null,
}: {
  title: string;
  smartAccountFilter?: string | null;
  xlmUsdPrice?: number | null;
}) {
  const [keeperEvents, setKeeperEvents] = useState<KeeperEvt[]>([]);
  const [chainEvents, setChainEvents] = useState<OnChainKyroosEvent[]>([]);
  const [actions, setActions] = useState<RecentAction[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const syncAll = () => {
      void fetchOnChainKyroosEvents(smartAccountFilter ?? null)
        .then((evs) => setChainEvents(evs))
        .catch(() => {});

      Promise.all([
        fetchWithTimeout(`${KEEPER_URL}/api/events`).then((r) => r.json()),
        fetchWithTimeout(`${KEEPER_URL}/api/status`).then((r) => r.json()),
      ])
        .then(([evData, stData]: [{ events?: KeeperEvt[] }, { recentActions?: RecentAction[] }]) => {
          if (evData.events) setKeeperEvents(evData.events);
          if (stData.recentActions) setActions(stData.recentActions);
          setConnected(true);
        })
        .catch(() => setConnected(false));
    };

    syncAll();
    const es = new EventSource(`${KEEPER_URL}/api/stream`);
    es.addEventListener("keeper", (msg) => {
      try {
        const parsed = JSON.parse((msg as MessageEvent).data) as KeeperEvt;
        setKeeperEvents((prev) => [parsed, ...prev].slice(0, 30));
        setConnected(true);
        syncAll();
      } catch {
        // ignore malformed frame
      }
    });
    es.onerror = () => setConnected(false);
    return () => es.close();
  }, [smartAccountFilter]);

  const handleExportCsv = () => {
    if (!xlmUsdPrice || xlmUsdPrice <= 0) return;
    const csv = buildScheduleVdaCsv(chainEvents, xlmUsdPrice);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kyroos-schedule-vda-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card className="border-border bg-card py-5">
      <CardHeader className="px-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base font-semibold text-zinc-100">{title}</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={
                connected
                  ? "border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-400"
              }
            >
              {connected ? "5s KEEPER SSE LIVE" : "KEEPER OFFLINE (RPC DIRECT)"}
            </Badge>
            <Button
              size="xs"
              variant="outline"
              className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
              disabled={!xlmUsdPrice || xlmUsdPrice <= 0}
              onClick={handleExportCsv}
            >
              <Download className="size-3" /> Export Schedule VDA CSV
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-5">
        <Tabs defaultValue="chain" className="w-full">
          <TabsList className="bg-[#121214]">
            <TabsTrigger value="chain" className="text-xs">
              On-Chain Soroban Events ({chainEvents.length})
            </TabsTrigger>
            <TabsTrigger value="keeper" className="text-xs">
              5s Keeper Stream ({keeperEvents.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="chain" className="mt-4">
            {chainEvents.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-800 bg-[#141416] p-6 text-center text-xs text-zinc-500">
                No recent KyroosProtector / KyroosPolicy contract events in recent Testnet ledgers.
              </div>
            ) : (
              <ScrollArea className="h-[420px] pr-2">
                <div className="space-y-2.5">
                  {chainEvents.slice(0, 20).map((ev) => (
                    <div key={ev.id} className="rounded-lg border border-zinc-800 bg-[#141416] p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          variant="outline"
                          className={
                            ev.kind === "PROTECTED"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-400"
                              : ev.kind === "REFUSED"
                                ? "border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-400"
                                : "border-zinc-700 bg-zinc-900 text-[10px] text-zinc-300"
                          }
                        >
                          {ev.kind}
                        </Badge>
                        <span className="font-mono text-zinc-500">Ledger #{ev.ledger}</span>
                      </div>
                      <p className="mt-1.5 text-zinc-300">{ev.detail}</p>
                      {(Boolean(ev.stage1Repaid7 && ev.stage1Repaid7 > 0n) ||
                        Boolean(ev.stage2SwappedCol7 && ev.stage2SwappedCol7 > 0n) ||
                        Boolean(ev.stage2Repaid7 && ev.stage2Repaid7 > 0n)) && (
                        <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-emerald-300">
                          {Boolean(ev.stage1Repaid7 && ev.stage1Repaid7 > 0n) && (
                            <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5">
                              Stage 1: {(Number(ev.stage1Repaid7!) / 1e7).toFixed(2)} USDC
                            </span>
                          )}
                          {Boolean(ev.stage2SwappedCol7 && ev.stage2SwappedCol7 > 0n) && (
                            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5">
                              Stage 2 Swap: {(Number(ev.stage2SwappedCol7!) / 1e7).toFixed(2)} XLM
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500">
                        <a
                          href={stellarExpertAccountUrl(ev.smartAccount)}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono hover:text-zinc-300"
                        >
                          {ev.smartAccount.slice(0, 6)}...{ev.smartAccount.slice(-4)}
                        </a>
                        {ev.txHash && (
                          <a
                            href={stellarExpertTxUrl(ev.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-zinc-300 hover:underline"
                          >
                            Stellar Expert <ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
          </TabsContent>

          <TabsContent value="keeper" className="mt-4 space-y-3">
            {actions.length > 0 && (
              <div className="space-y-2">
                {actions.map((act) => (
                  <div
                    key={act.actionId}
                    className="flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs"
                  >
                    <span className="text-zinc-200">
                      <strong>{act.status}</strong> · Ledger #{act.ledger}
                    </span>
                    {act.txHash && (
                      <a
                        href={stellarExpertTxUrl(act.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:underline"
                      >
                        {act.txHash.slice(0, 10)}... <ExternalLink className="size-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}

            <ScrollArea className="h-[380px] pr-2">
              {keeperEvents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-800 bg-[#141416] p-6 text-center text-xs text-zinc-500">
                  Start the local 5-second keeper daemon to inspect real-time SSE frames here.
                </div>
              ) : (
                <div className="space-y-2">
                  {keeperEvents.slice(0, 15).map((evt, idx) => {
                    const txHash = extractTxHash(evt.detail);
                    const cost = parseActionCost(evt.detail);
                    return (
                      <div
                        key={`${evt.actionId}-${evt.ledger}-${idx}`}
                        className="rounded-lg border border-zinc-800 bg-[#141416] p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <strong className="text-zinc-200">{evt.kind}</strong>
                          <div className="flex items-center gap-2.5">
                            {txHash && (
                              <a
                                href={stellarExpertTxUrl(txHash)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:underline"
                              >
                                {txHash.slice(0, 10)}... <ExternalLink className="size-3" />
                              </a>
                            )}
                            <span className="font-mono text-zinc-500">Ledger #{evt.ledger}</span>
                          </div>
                        </div>
                        {cost && (
                          <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-zinc-300">
                            {cost.stage1RepaidUsdc && <span>S1 Repaid: ${cost.stage1RepaidUsdc}</span>}
                            {cost.stage2SwappedXlm && <span>S2 Swapped: {cost.stage2SwappedXlm} XLM</span>}
                            {cost.feeXlm && <span className="text-emerald-400">Fee Cost: {cost.feeXlm} XLM</span>}
                            {cost.cpuInsns !== null && (
                              <span className="text-zinc-500">CPU: {cost.cpuInsns.toLocaleString()}</span>
                            )}
                          </div>
                        )}
                        <p className="mt-1 break-words text-zinc-400">{evt.detail}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </ScrollArea>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
