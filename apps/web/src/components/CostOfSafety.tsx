interface Props {
  title: string;
  reserveUsdc: number;
  swapFeesSavedUsd: number;
  vdaDisposalsAvoidedPct: number;
}

export function CostOfSafety({
  title,
  reserveUsdc,
  swapFeesSavedUsd,
  vdaDisposalsAvoidedPct,
}: Props) {
  return (
    <div className="card">
      <h3>
        <span>{title}</span>
        <span className="pill pill-ok">ON-ICE READY</span>
      </h3>
      <div className="big-num" style={{ color: "var(--accent)" }}>
        -${vdaDisposalsAvoidedPct.toFixed(1)}%{" "}
        <span style={{ fontSize: 14, color: "var(--muted)", fontWeight: 500 }}>VDA sold</span>
      </div>
      <div style={{ marginTop: 10, fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
        <div>Idle USDC Reserve Buffer: <strong>${reserveUsdc.toLocaleString()}</strong></div>
        <div>Modeled DEX Fee Savings: <strong>${swapFeesSavedUsd.toFixed(2)}</strong></div>
      </div>
    </div>
  );
}
