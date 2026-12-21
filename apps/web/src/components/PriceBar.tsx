import { type OracleStatusKind } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { derivePriceBarState, type PriceBarDerivedState } from "./oracleStatus";

export { derivePriceBarState, type PriceBarDerivedState };

interface Props {
  title: string;
  pRef14: bigint | null;
  pSec14: bigint | null;
  pRefSpot14?: bigint | null;
  pSecSpot14?: bigint | null;
  refAgeSecs?: number | null;
  secAgeSecs?: number | null;
  blendPoolOracle14?: bigint | null;
  blendPoolOracleSynced?: boolean;
  oracleStatus?: OracleStatusKind;
  maxDevBps: bigint;
  bandOkLabel: string;
  bandHaltLabel: string;
}

export function PriceBar({
  title,
  pRef14,
  pSec14,
  pRefSpot14,
  pSecSpot14,
  refAgeSecs,
  secAgeSecs,
  blendPoolOracle14,
  blendPoolOracleSynced,
  oracleStatus,
  maxDevBps,
  bandOkLabel,
  bandHaltLabel,
}: Props) {
  const s = derivePriceBarState({
    pRef14,
    pSec14,
    pRefSpot14,
    pSecSpot14,
    blendPoolOracle14,
    oracleStatus,
    maxDevBps,
  });

  return (
    <Card className="border-border bg-card py-4">
      <CardHeader className="px-4 pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold text-zinc-100">{title}</CardTitle>
          <Badge
            variant="outline"
            className={
              s.isOk
                ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-400"
                : "border-red-500/30 bg-red-500/10 text-[10px] text-red-400"
            }
          >
            {s.isOk ? bandOkLabel : `${s.statusLabel} · ${bandHaltLabel}`}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 px-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>Reflector TWAP</span>
              <span>{refAgeSecs !== null && refAgeSecs !== undefined ? `${refAgeSecs}s ago` : "Unavailable"}</span>
            </div>
            <div
              className={`mt-1 text-lg font-semibold tabular-nums ${
                s.refDisplay === "Unavailable" ? "text-red-400" : "text-zinc-100"
              }`}
            >
              {s.refDisplay}
            </div>
            <div
              className={`mt-0.5 text-[10px] tabular-nums ${
                s.refSpotDisplay ? "text-zinc-500" : "text-red-400"
              }`}
            >
              Spot: {s.refSpotDisplay ?? "Unavailable"}
              {refAgeSecs !== null && refAgeSecs !== undefined ? ` (${refAgeSecs}s)` : ""}
            </div>
          </div>
          <div className="rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-500">
              <span>RedStone TWAP</span>
              <span>{secAgeSecs !== null && secAgeSecs !== undefined ? `${secAgeSecs}s ago` : "Unavailable"}</span>
            </div>
            <div
              className={`mt-1 text-lg font-semibold tabular-nums ${
                s.secDisplay === "Unavailable" ? "text-red-400" : "text-zinc-100"
              }`}
            >
              {s.secDisplay}
            </div>
            <div
              className={`mt-0.5 text-[10px] tabular-nums ${
                s.secSpotDisplay ? "text-zinc-500" : "text-red-400"
              }`}
            >
              Spot: {s.secSpotDisplay ?? "Unavailable"}
              {secAgeSecs !== null && secAgeSecs !== undefined ? ` (${secAgeSecs}s)` : ""}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2 text-xs">
          <span className="text-zinc-400">
            Blend Pool Oracle ({blendPoolOracleSynced ? "synced · simulation" : "unsynced · static"})
          </span>
          <strong
            className={`tabular-nums ${
              s.blendDisplay === "Unavailable"
                ? "text-red-400"
                : blendPoolOracleSynced
                  ? "text-emerald-400"
                  : "text-amber-400"
            }`}
          >
            {s.blendDisplay}
          </strong>
        </div>

        <Progress
          value={s.spreadPct}
          className={`h-1.5 bg-zinc-800 ${s.isOk ? "[&_[data-slot=progress-indicator]]:bg-emerald-500" : "[&_[data-slot=progress-indicator]]:bg-red-500"}`}
        />
      </CardContent>

      <CardFooter className="flex items-center justify-between px-4 text-xs text-zinc-400">
        <span>
          Spread: <strong className="text-zinc-200">{s.devBps !== null ? `${s.devBps} bps` : "Unavailable"}</strong>
        </span>
        <span>
          Max price difference: <strong className="text-zinc-200">{maxDevBps.toString()} bps</strong>
        </span>
      </CardFooter>
    </Card>
  );
}
