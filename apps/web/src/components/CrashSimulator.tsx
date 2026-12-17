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
import { formatFixed7, simulateCrashTrajectory } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

interface Props {
  title: string;
}

const NOV_DEC_2026_TRAJECTORY = [
  15_360_000_000_000n, // Day 0: $0.1536
  14_400_000_000_000n, // Day 1: $0.1440
  13_800_000_000_000n, // Day 2: $0.1380
  12_500_000_000_000n, // Day 3: $0.1250
  11_200_000_000_000n, // Day 4: $0.1120
  10_400_000_000_000n, // Day 5 Trough: $0.1040
  12_000_000_000_000n, // Day 6 Recovery: $0.1200
];

export function CrashSimulator({ title }: Props) {
  const [reserveUsd, setReserveUsd] = useState(2000);
  const [leverageX, setLeverageX] = useState(2.63);
  const [triggerHf, setTriggerHf] = useState(1.15);

  const sim = useMemo(() => {
    return simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n, // $10,000
      reserveUsdc7: BigInt(Math.round(reserveUsd * 1e7)),
      leverageBps: BigInt(Math.round(leverageX * 10_000)),
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: BigInt(Math.round(triggerHf * 1e7)),
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: 50n,
      priceTrajectory14: NOV_DEC_2026_TRAJECTORY,
    });
  }, [reserveUsd, leverageX, triggerHf]);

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
          <CardTitle className="text-sm font-semibold text-zinc-100">{title}</CardTitle>
          <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            +${edge.toFixed(0)} vs Unprotected
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-5 px-5">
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
