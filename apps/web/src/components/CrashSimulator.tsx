import { simulateCrashTrajectory } from "@kyroos/sdk/lab";
import { useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatFixed7 } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

export type SimulationScenarioId = "B" | "C" | "D" | "E" | "G";

interface Props {
  title: string;
  activeScenario?: SimulationScenarioId;
  onScenarioChange?: (id: SimulationScenarioId) => void;
}

const SCENARIO_PRESETS: Record<
  SimulationScenarioId,
  {
    label: string;
    note: string;
    reserveUsd: number;
    leverageX: number;
    triggerHf: number;
    estCostBps: bigint;
    maxCostBps: bigint;
    trajectory: bigint[];
  }
> = {
  B: {
    label: "Scenario B · Reserve-First Crash",
    note: "Simulated drawdown with a configurable USDC reserve.",
    reserveUsd: 2000,
    leverageX: 2.63,
    triggerHf: 1.15,
    estCostBps: 50n,
    maxCostBps: 200n,
    trajectory: [
      15_360_000_000_000n,
      14_400_000_000_000n,
      13_800_000_000_000n,
      12_500_000_000_000n,
      11_200_000_000_000n,
      10_400_000_000_000n,
      12_000_000_000_000n,
    ],
  },
  C: {
    label: "Scenario C · Stage 2 Iterative Unwind",
    note: "Explore a reserve shortfall. Swap costs use the preset assumption.",
    reserveUsd: 0,
    leverageX: 2.63,
    triggerHf: 1.15,
    estCostBps: 75n,
    maxCostBps: 200n,
    trajectory: [
      15_360_000_000_000n,
      14_100_000_000_000n,
      12_900_000_000_000n,
      11_600_000_000_000n,
      10_500_000_000_000n,
      9_800_000_000_000n,
      11_200_000_000_000n,
    ],
  },
  D: {
    label: "Scenario D · Pool stress",
    note: "Price trajectory only. Pool restrictions and Status 3 execution are not modeled.",
    reserveUsd: 500,
    leverageX: 2.4,
    triggerHf: 1.15,
    estCostBps: 80n,
    maxCostBps: 200n,
    trajectory: [
      15_360_000_000_000n,
      13_900_000_000_000n,
      12_400_000_000_000n,
      11_000_000_000_000n,
      10_200_000_000_000n,
      10_800_000_000_000n,
      11_600_000_000_000n,
    ],
  },
  E: {
    label: "Scenario E · Thin DEX Slippage Refusal",
    note: "Simulated 604 bps impact exceeds the 200 bps cap.",
    reserveUsd: 250,
    leverageX: 2.6,
    triggerHf: 1.15,
    estCostBps: 604n,
    maxCostBps: 200n,
    trajectory: [
      15_360_000_000_000n,
      14_200_000_000_000n,
      12_700_000_000_000n,
      11_300_000_000_000n,
      10_600_000_000_000n,
      11_000_000_000_000n,
      11_800_000_000_000n,
    ],
  },
  G: {
    label: "Scenario G · Sudden price drop",
    note: "Single price path. This chart cannot verify divergence between two oracles.",
    reserveUsd: 1500,
    leverageX: 2.5,
    triggerHf: 1.18,
    estCostBps: 50n,
    maxCostBps: 200n,
    trajectory: [
      15_360_000_000_000n,
      15_100_000_000_000n,
      10_400_000_000_000n,
      10_400_000_000_000n,
      14_900_000_000_000n,
      15_200_000_000_000n,
      15_360_000_000_000n,
    ],
  },
};

export function CrashSimulator({ title, activeScenario, onScenarioChange }: Props) {
  const [internalScenario, setInternalScenario] = useState<SimulationScenarioId>("B");
  const scenarioId = activeScenario ?? internalScenario;
  const preset = SCENARIO_PRESETS[scenarioId];

  const [reserveUsd, setReserveUsd] = useState(preset.reserveUsd);
  const [leverageX, setLeverageX] = useState(preset.leverageX);
  const [triggerHf, setTriggerHf] = useState(preset.triggerHf);

  const selectScenario = (id: SimulationScenarioId) => {
    const next = SCENARIO_PRESETS[id];
    setInternalScenario(id);
    onScenarioChange?.(id);
    setReserveUsd(next.reserveUsd);
    setLeverageX(next.leverageX);
    setTriggerHf(next.triggerHf);
  };

  const sim = useMemo(() => {
    return simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n, // $10,000
      reserveUsdc7: BigInt(Math.round(reserveUsd * 1e7)),
      leverageBps: BigInt(Math.round(leverageX * 10_000)),
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: BigInt(Math.round(triggerHf * 1e7)),
      targetHf7: 13_000_000n,
      maxCostBps: preset.maxCostBps,
      estCostBps: preset.estCostBps,
      priceTrajectory14: preset.trajectory,
    });
  }, [reserveUsd, leverageX, triggerHf, preset]);

  const chartData = sim.map((pt) => ({
    day: `D${pt.step} ($${(Number(pt.price14) / 1e14).toFixed(3)})`,
    kyroosEquity: Number(pt.kyroosEquity7) / 1e7,
    unprotectedEquity: Number(pt.unprotectedEquity7) / 1e7,
    action: pt.kyroosAction,
  }));

  const last = sim[sim.length - 1]!;
  const edge = Number(last.kyroosEquity7 - last.unprotectedEquity7) / 1e7;

  return (
    <Card className="border-border bg-card py-5">
      <CardHeader className="px-5 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold text-zinc-100">Simulation · {title}</CardTitle>
          <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            {edge >= 0 ? "+" : "−"}${Math.abs(edge).toFixed(0)} vs Unprotected
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 px-5">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {(["B", "C", "D", "E", "G"] as SimulationScenarioId[]).map((id) => (
              <Button
                key={id}
                type="button"
                size="xs"
                variant={scenarioId === id ? "secondary" : "outline"}
                className={
                  scenarioId === id
                    ? "border-zinc-600 bg-[#25252a] text-zinc-100"
                    : "border-zinc-800 bg-[#141416] text-zinc-400 hover:text-zinc-100"
                }
                onClick={() => selectScenario(id)}
              >
                Scenario {id}
              </Button>
            ))}
          </div>
          <p className="text-xs text-zinc-400">
            <strong className="text-zinc-200">{preset.label}:</strong> {preset.note}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-2 rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="flex items-center justify-between text-xs">
              <Label className="text-zinc-400">Idle USDC Reserve</Label>
              <span className="font-semibold text-zinc-100">${reserveUsd}</span>
            </div>
            <Slider
              min={0}
              max={4000}
              step={250}
              value={[reserveUsd]}
              onValueChange={(v) => setReserveUsd(v[0] ?? 0)}
            />
          </div>

          <div className="space-y-2 rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="flex items-center justify-between text-xs">
              <Label className="text-zinc-400">Loop Leverage</Label>
              <span className="font-semibold text-zinc-100">{leverageX.toFixed(2)}x</span>
            </div>
            <Slider
              min={1.5}
              max={3.2}
              step={0.05}
              value={[leverageX]}
              onValueChange={(v) => setLeverageX(v[0] ?? 2.63)}
            />
          </div>

          <div className="space-y-2 rounded-lg border border-zinc-800 bg-[#141416] p-3">
            <div className="flex items-center justify-between text-xs">
              <Label className="text-zinc-400">Trigger HF</Label>
              <span className="font-semibold text-zinc-100">{triggerHf.toFixed(2)}</span>
            </div>
            <Slider
              min={1.05}
              max={1.25}
              step={0.01}
              value={[triggerHf]}
              onValueChange={(v) => setTriggerHf(v[0] ?? 1.15)}
            />
          </div>
        </div>

        <div className="h-[290px] w-full rounded-lg border border-zinc-800/80 bg-[#141416] p-3">
          <ResponsiveContainer>
            <LineChart data={chartData}>
              <CartesianGrid stroke="#27272a" strokeDasharray="3 3" />
              <XAxis dataKey="day" stroke="#71717a" fontSize={11} />
              <YAxis stroke="#71717a" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#18181b",
                  border: "1px solid #27272a",
                  borderRadius: "8px",
                  fontSize: "12px",
                  color: "#f4f4f5",
                }}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="kyroosEquity"
                name="Kyroos Reserve-First ($)"
                stroke="#22c55e"
                strokeWidth={2.5}
                dot={{ r: 3 }}
              />
              <Line
                type="monotone"
                dataKey="unprotectedEquity"
                name="Unprotected Blend ($)"
                stroke="#ef4444"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={{ r: 2.5 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </CardContent>

      <CardFooter className="grid grid-cols-2 gap-3 border-t border-zinc-800/80 px-5 pt-4 text-xs md:grid-cols-4">
        <div>
          <div className="text-zinc-500">End Kyroos Equity</div>
          <div className="mt-0.5 font-semibold text-emerald-400 tabular-nums">
            ${formatFixed7(last.kyroosEquity7, 2)}
          </div>
        </div>
        <div>
          <div className="text-zinc-500">End Unprotected</div>
          <div className="mt-0.5 font-semibold text-zinc-200 tabular-nums">
            ${formatFixed7(last.unprotectedEquity7, 2)}
          </div>
        </div>
        <div>
          <div className="text-zinc-500">Collateral Sold</div>
          <div className="mt-0.5 font-semibold text-zinc-200 tabular-nums">
            ${formatFixed7(last.kyroosColSoldUsd7, 2)}
          </div>
        </div>
        <div>
          <div className="text-zinc-500">DEX Fees</div>
          <div className="mt-0.5 font-semibold text-zinc-200 tabular-nums">
            ${formatFixed7(last.kyroosSwapFees7, 2)}
          </div>
        </div>
      </CardFooter>
    </Card>
  );
}
