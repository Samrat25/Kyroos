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
    <div className="card">
      <h3>
        <span>{title}</span>
        <span className="pill pill-ok">
          +${edge.toFixed(0)} vs Unprotected
        </span>
      </h3>

      <div className="grid-3" style={{ marginBottom: 16 }}>
        <div className="field-row">
          <label>Idle USDC Reserve: ${reserveUsd}</label>
          <input
            type="range"
            min={0}
            max={4000}
            step={250}
            value={reserveUsd}
            onChange={(e) => setReserveUsd(Number(e.target.value))}
          />
        </div>
        <div className="field-row">
          <label>Loop Leverage: {leverageX.toFixed(2)}x (Safe Cap 2.63x)</label>
          <input
            type="range"
            min={1.5}
            max={3.2}
            step={0.05}
            value={leverageX}
            onChange={(e) => setLeverageX(Number(e.target.value))}
          />
        </div>
        <div className="field-row">
          <label>Trigger HF: {triggerHf.toFixed(2)}</label>
          <input
            type="range"
            min={1.05}
            max={1.25}
            step={0.01}
            value={triggerHf}
            onChange={(e) => setTriggerHf(Number(e.target.value))}
          />
        </div>
      </div>

      <div style={{ width: "100%", height: 290 }}>
        <ResponsiveContainer>
          <LineChart data={chartData}>
            <CartesianGrid stroke="#22314d" strokeDasharray="3 3" />
            <XAxis dataKey="day" stroke="#8ea2c0" fontSize={12} />
            <YAxis stroke="#8ea2c0" fontSize={12} />
            <Tooltip
              contentStyle={{ background: "#0f1726", border: "1px solid #22314d" }}
            />
            <Legend />
            <Line
              type="monotone"
              dataKey="kyroosEquity"
              name="Kyroos Reserve-First ($)"
              stroke="#38bdf8"
              strokeWidth={3}
            />
            <Line
              type="monotone"
              dataKey="unprotectedEquity"
              name="Unprotected Blend ($)"
              stroke="#f43f5e"
              strokeWidth={2}
              strokeDasharray="5 5"
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 18, marginTop: 12, fontSize: 13, color: "var(--muted)" }}>
        <span>End Kyroos Equity: <strong>${formatFixed7(last.kyroosEquity7, 2)}</strong></span>
        <span>End Unprotected: <strong>${formatFixed7(last.unprotectedEquity7, 2)}</strong></span>
        <span>Collateral Sold: <strong>${formatFixed7(last.kyroosColSoldUsd7, 2)}</strong></span>
        <span>DEX Fees: <strong>${formatFixed7(last.kyroosSwapFees7, 2)}</strong></span>
      </div>
    </div>
  );
}
