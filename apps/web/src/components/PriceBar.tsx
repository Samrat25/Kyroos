import { checkOracleBand } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

interface Props {
  title: string;
  pRef14: bigint;
  pSec14: bigint;
  maxDevBps: bigint;
  bandOkLabel: string;
  bandHaltLabel: string;
}

export function PriceBar({
  title,
  pRef14,
  pSec14,
  maxDevBps,
  bandOkLabel,
  bandHaltLabel,
}: Props) {
  const ok = checkOracleBand(pRef14, pSec14, maxDevBps);
  const diff = pRef14 >= pSec14 ? pRef14 - pSec14 : pSec14 - pRef14;
  const minP = pRef14 < pSec14 ? pRef14 : pSec14;
  const devBps = minP > 0n ? Number((diff * 10_000n) / minP) : 9999;
  const spreadPct = Math.min(100, Math.max(2, (devBps / Math.max(1, Number(maxDevBps))) * 100));

  return (
    <Card className="border-border bg-card py-4">
      <CardHeader className="px-4 pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold text-zinc-100">{title}</CardTitle>
          <Badge
            variant="outline"
            className={
              ok
                ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-400"
                : "border-red-500/30 bg-red-500/10 text-[10px] text-red-400"
            }
          >
            {ok ? bandOkLabel : bandHaltLabel}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="px-4 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="text-[11px] text-zinc-500">Reflector SEP-40 TWAP</div>
            <div className="mt-1 text-lg font-semibold text-zinc-100 tabular-nums">
              ${(Number(pRef14) / 1e14).toFixed(4)}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="text-[11px] text-zinc-500">RedStone Adapter</div>
            <div className="mt-1 text-lg font-semibold text-zinc-100 tabular-nums">
              ${(Number(pSec14) / 1e14).toFixed(4)}
            </div>
          </div>
        </div>

        <Progress
          value={spreadPct}
          className={`h-1.5 bg-zinc-800 ${ok ? "[&_[data-slot=progress-indicator]]:bg-emerald-500" : "[&_[data-slot=progress-indicator]]:bg-red-500"}`}
        />
      </CardContent>

      <CardFooter className="flex items-center justify-between px-4 text-xs text-zinc-400">
        <span>
          Spread: <strong className="text-zinc-200">{devBps} bps</strong>
        </span>
        <span>
          Max Guard Band: <strong className="text-zinc-200">{maxDevBps.toString()} bps</strong>
        </span>
      </CardFooter>
    </Card>
  );
}
