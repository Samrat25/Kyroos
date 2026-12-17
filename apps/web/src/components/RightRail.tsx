import { Activity, ExternalLink, Radio, Sliders } from "lucide-react";
import { formatFixed7, type LiveTestnetSnapshot, type OnChainKyroosEvent } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { stellarExpertAccountUrl, stellarExpertTxUrl } from "@/wallet";

interface Props {
  snapshot: LiveTestnetSnapshot | null;
  recentEvents: OnChainKyroosEvent[];
  keeperOnline: boolean;
  keeperRoundMs: number;
}

export function RightRail({ snapshot, recentEvents, keeperOnline, keeperRoundMs }: Props) {
  const policy = snapshot?.policyState ?? null;
  const poolOnIce = snapshot?.poolStatus === 3 || snapshot?.poolStatus === 2;

  const guardrailRows = [
    {
      label: "Shield Status",
      value: policy ? (policy.paused ? "Paused" : `Armed #${policy.ruleId}`) : "Not Armed",
      tone: policy && !policy.paused ? "text-emerald-400" : "text-amber-400",
    },
    {
      label: "Trigger HF",
      value: policy ? formatFixed7(policy.triggerHf7, 2) : "1.15",
      tone: "text-zinc-100",
    },
    {
      label: "Target HF",
      value: policy ? formatFixed7(policy.targetHf7, 2) : "1.30",
      tone: "text-zinc-100",
    },
    {
      label: "Max Cost Cap",
      value: policy ? `${(Number(policy.maxCostBps) / 100).toFixed(2)}%` : "2.00%",
      tone: "text-zinc-100",
    },
    {
      label: "Daily Cap",
      value: policy ? `$${formatFixed7(policy.dailyCap, 0)}` : "$10,000",
      tone: "text-zinc-100",
    },
    {
      label: "Cooldown",
      value: policy ? `${policy.cooldownLedgers} ledgers` : "12 ledgers",
      tone: "text-zinc-400",
    },
  ];

  const oracleRows = [
    {
      label: "Oracle Gate",
      value: snapshot?.oracleStatus ?? "UNAVAILABLE",
      tone: snapshot?.oracleStatus === "OK" ? "text-emerald-400" : "text-red-400",
    },
    {
      label: "Reflector TWAP",
      value: snapshot?.xlmPrice.pRef14 ? `$${(Number(snapshot.xlmPrice.pRef14) / 1e14).toFixed(4)}` : "Unavailable",
      tone: snapshot?.xlmPrice.pRef14 ? "text-zinc-100" : "text-red-400",
    },
    {
      label: "RedStone TWAP",
      value: snapshot?.xlmPrice.pSec14 ? `$${(Number(snapshot.xlmPrice.pSec14) / 1e14).toFixed(4)}` : "Unavailable",
      tone: snapshot?.xlmPrice.pSec14 ? "text-zinc-100" : "text-red-400",
    },
    {
      label: snapshot?.blendPoolOracleSynced ? "Testnet pool oracle (synced)" : "Blend Pool Oracle",
      value: snapshot?.blendPoolOracleXlm14
        ? `$${(Number(snapshot.blendPoolOracleXlm14) / 1e14).toFixed(4)}`
        : "Unavailable",
      tone: snapshot?.blendPoolOracleSynced ? "text-emerald-400" : "text-amber-400",
    },
    {
      label: "Spread",
      value:
        snapshot?.oracleSpreadBps !== null && snapshot?.oracleSpreadBps !== undefined
          ? `${snapshot.oracleSpreadBps} bps`
          : "—",
      tone: "text-zinc-100",
    },
    {
      label: "Testnet demo pool",
      value: poolOnIce ? `On Ice (${snapshot?.poolStatus})` : "Active (0)",
      tone: poolOnIce ? "text-amber-400" : "text-emerald-400",
    },
  ];

  return (
    <aside className="flex w-full shrink-0 flex-col gap-4 xl:w-80">
      {/* Top Card — Guardrails & Pool (modeled on Leaderboard panel) */}
      <Card className="border-border bg-card py-4">
        <CardHeader className="px-4 pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Sliders className="size-3.5 text-zinc-400" />
              Guardrails &amp; Oracles
            </CardTitle>
            <Badge variant="outline" className="border-zinc-800 bg-zinc-900 text-[10px] text-zinc-400">
              Protocol 25+
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="px-4">
          <Tabs defaultValue="policy" className="w-full">
            <TabsList className="grid w-full grid-cols-2 bg-[#121214]">
              <TabsTrigger value="policy" className="text-xs">
                Policy
              </TabsTrigger>
              <TabsTrigger value="oracles" className="text-xs">
                Oracles &amp; Pool
              </TabsTrigger>
            </TabsList>

            <TabsContent value="policy" className="mt-3 divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-[#141416]">
              {guardrailRows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <span className="text-zinc-400">{row.label}</span>
                  <span className={`font-medium tabular-nums ${row.tone}`}>{row.value}</span>
                </div>
              ))}
            </TabsContent>

            <TabsContent value="oracles" className="mt-3 divide-y divide-zinc-800/70 rounded-lg border border-zinc-800 bg-[#141416]">
              {oracleRows.map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between px-3 py-2 text-xs"
                >
                  <span className="text-zinc-400">{row.label}</span>
                  <span className={`font-medium tabular-nums ${row.tone}`}>{row.value}</span>
                </div>
              ))}
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      {/* Bottom Card — Live Feed (modeled on Token Live panel) */}
      <Card className="flex-1 border-border bg-card py-4">
        <CardHeader className="px-4 pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Activity className="size-3.5 text-zinc-400" />
              On-Chain Activity
            </CardTitle>
            <Badge
              variant="outline"
              className={
                keeperOnline
                  ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-400"
                  : "border-zinc-800 bg-zinc-900 text-[10px] text-zinc-400"
              }
            >
              {keeperOnline ? `Keeper ${keeperRoundMs}ms` : "RPC Polled"}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="px-4">
          <ScrollArea className="h-[300px] pr-2">
            {recentEvents.length === 0 ? (
              <div className="flex h-[240px] flex-col items-center justify-center rounded-lg border border-dashed border-zinc-800 bg-[#141416] p-4 text-center">
                <Radio className="mb-2 size-4 text-zinc-500" />
                <p className="text-xs font-medium text-zinc-300">No recent contract events</p>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                  Arm your policy rule or run a live protect probe in Crash Lab to inspect on-chain events here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentEvents.slice(0, 12).map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-lg border border-zinc-800 bg-[#141416] p-2.5 text-xs transition-colors hover:border-zinc-700"
                  >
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
                      <span className="font-mono text-[10px] text-zinc-500">Ledger #{ev.ledger}</span>
                    </div>

                    <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-zinc-300">{ev.detail}</p>

                    <div className="mt-2 flex items-center justify-between text-[10px] text-zinc-500">
                      <a
                        href={stellarExpertAccountUrl(ev.smartAccount)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono hover:text-zinc-300"
                      >
                        {ev.smartAccount.slice(0, 5)}…{ev.smartAccount.slice(-4)}
                      </a>
                      {ev.txHash && (
                        <a
                          href={stellarExpertTxUrl(ev.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100"
                        >
                          Tx <ExternalLink className="size-2.5" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
        </CardContent>
      </Card>
    </aside>
  );
}
