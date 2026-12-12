import { checkOracleBand } from "@kyroos/sdk";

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

  return (
    <div className="card">
      <h3>
        <span>{title}</span>
        <span className={`pill ${ok ? "pill-ok" : "pill-bad"}`}>
          {ok ? bandOkLabel : bandHaltLabel}
        </span>
      </h3>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
        <div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>Reflector SEP-40 TWAP</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>${(Number(pRef14) / 1e14).toFixed(4)}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>RedStone SEP-40 Adapter</div>
          <div style={{ fontSize: 22, fontWeight: 700 }}>${(Number(pSec14) / 1e14).toFixed(4)}</div>
        </div>
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)" }}>
        Spread: <strong>{devBps} bps</strong> / Max Band: <strong>{maxDevBps.toString()} bps</strong>
      </div>
    </div>
  );
}
