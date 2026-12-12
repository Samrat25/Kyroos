import { formatFixed7 } from "@kyroos/sdk";

interface Props {
  title: string;
  hf7: bigint;
  triggerHf7: bigint;
  targetHf7: bigint;
  labels: { trigger: string; target: string; liquidation: string };
}

export function HealthMeter({ title, hf7, triggerHf7, targetHf7, labels }: Props) {
  const num = Number(hf7) / 1e7;
  const pct = Math.max(0, Math.min(100, ((num - 0.9) / 0.7) * 100));
  const color =
    hf7 <= 10_000_000n
      ? "var(--rose)"
      : hf7 <= triggerHf7
        ? "var(--amber)"
        : "var(--emerald)";

  return (
    <div className="card">
      <h3>
        <span>{title}</span>
        <span className={`pill ${hf7 > triggerHf7 ? "pill-ok" : "pill-warn"}`}>
          {hf7 > triggerHf7 ? "PROTECTED" : "TRIGGER ARMED"}
        </span>
      </h3>
      <div className="big-num" style={{ color }}>
        {formatFixed7(hf7, 4)}
      </div>
      <div className="meter-track">
        <div className="meter-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)" }}>
        <span>{labels.liquidation}: 1.0000</span>
        <span>
          {labels.trigger}: {formatFixed7(triggerHf7, 2)}
        </span>
        <span>
          {labels.target}: {formatFixed7(targetHf7, 2)}
        </span>
      </div>
    </div>
  );
}
