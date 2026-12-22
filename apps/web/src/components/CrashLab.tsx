import { useMemo, useState } from "react";
import { Flame, TrendingDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Slider } from "@/components/ui/slider";
import type { TranslationDict } from "@/i18n";
import { computeHealthFactor7, formatFixed7, type LiveTestnetSnapshot } from "@kyroos/sdk";
import { matchingRule } from "./health";
import { CrashSimulator, type SimulationScenarioId } from "./CrashSimulator";

interface Props {
  t: TranslationDict;
  realSnapshot: LiveTestnetSnapshot | null;
}

// Snapshot in, local projections out. This component has no signer or submission callbacks.
export function CrashLab({ t, realSnapshot }: Props) {
  const [scenario, setScenario] = useState<SimulationScenarioId>("B");
  const [replay, setReplay] = useState(0);
  const [whatIfDropPct, setWhatIfDropPct] = useState(0);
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

  return (
    <div className="space-y-4">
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
      <Button variant="outline" onClick={() => setReplay(value => value + 1)}>
        <Flame className="size-3.5" /> Reset scenario {scenario}
      </Button>
      <CrashSimulator key={replay} title={t.simTitle} activeScenario={scenario} onScenarioChange={setScenario} />
    </div>
  );
}
