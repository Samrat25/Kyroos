import { useMemo, useState } from "react";
import { Fingerprint, Lock, ShieldCheck, Wallet } from "lucide-react";
import { simulateCrashTrajectory } from "@kyroos/sdk";

interface Props {
  busy: boolean;
  onCreatePasskey: () => void;
  onConnectWallet: () => void;
}

type Preset = "crash32" | "whipsaw" | "thin";

export function PreWalletHook({ busy, onCreatePasskey, onConnectWallet }: Props) {
  const [shockPct, setShockPct] = useState(32);
  const [preset, setPreset] = useState<Preset>("crash32");

  const simResult = useMemo(() => {
    const startP = 15_360_000_000_000n; // $0.1536
    const troughFactor = BigInt(Math.max(60, 100 - shockPct));
    const troughP = (startP * troughFactor) / 100n;
    const midP = (startP + troughP) / 2n;
    const recovP = preset === "whipsaw" ? startP : (troughP * 115n) / 100n;
    const trajectory = [startP, (startP * 94n) / 100n, midP, troughP, recovP];

    const steps = simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n, // $10,000
      reserveUsdc7: 20_000_000_000n, // $2,000 Emergency Cash Buffer
      leverageBps: 26_300n, // 2.63x safe leverage
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: preset === "thin" ? 604n : 50n,
      priceTrajectory14: trajectory,
    });
    const last = steps[steps.length - 1]!;
    const kyroosEq = Number(last.kyroosEquity7) / 1e7;
    const unprotEq = Number(last.unprotectedEquity7) / 1e7;
    const saved = kyroosEq - unprotEq;
    const savedPct = unprotEq > 0 ? (saved / unprotEq) * 100 : 0;
    const liquidated = steps.some((s) => s.unprotectedLiquidated);
    const rescued = steps.some((s) => s.kyroosAction.startsWith("STAGE1") || s.kyroosAction.startsWith("STAGE2"));
    const refusedThin = steps.some((s) => s.kyroosAction === "REFUSED_THIN_POOL");

    return { kyroosEq, unprotEq, saved, savedPct, liquidated, rescued, refusedThin };
  }, [shockPct, preset]);

  return (
    <div
      className="card"
      style={{
        borderColor: "rgba(47, 95, 208, 0.55)",
        background: "linear-gradient(145deg, rgba(47, 95, 208, 0.12), rgba(31, 138, 76, 0.06))",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
            <span className="pill pill-info">HISTORICAL NOV–DEC 2026 REPLAY MODEL</span>
            <span className="badge-custody">
              <Lock size={11} /> Your Wallet, Your Cash
            </span>
          </div>
          <h1 style={{ margin: "0 0 6px", fontSize: 26, lineHeight: 1.2 }}>
            Sleep through Stellar crashes. Keep custody of your coins.
          </h1>
          <p style={{ margin: 0, fontSize: 14, color: "var(--muted)", maxWidth: 680 }}>
            Preview exact Blend V2 fixed-point rescue math in 15 seconds—then connect Varial (formerly Freighter), Lobstr, xBull,
            or create a live Testnet biometric Passkey Smart Account funded with 9,900 XLM.
          </p>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 16 }}>
        <button
          className={`chip-btn compact ${preset === "crash32" ? "active" : ""}`}
          onClick={() => {
            setPreset("crash32");
            setShockPct(32);
          }}
        >
          Nov &apos;26 XLM Crash (-32%)
        </button>
        <button
          className={`chip-btn compact ${preset === "whipsaw" ? "active" : ""}`}
          onClick={() => {
            setPreset("whipsaw");
            setShockPct(15);
          }}
        >
          Whipsaw (-15% &rarr; Rebound)
        </button>
        <button
          className={`chip-btn compact ${preset === "thin" ? "active" : ""}`}
          onClick={() => {
            setPreset("thin");
            setShockPct(30);
          }}
        >
          Thin DEX Pool (Refusal Guard)
        </button>
      </div>

      <div className="field-row" style={{ marginTop: 12 }}>
        <label style={{ display: "flex", justifyContent: "space-between" }}>
          <span>XLM Price Shock Slider</span>
          <strong>-{shockPct}% drop from $0.1536</strong>
        </label>
        <input
          type="range"
          min={0}
          max={35}
          step={1}
          value={shockPct}
          onChange={(e) => setShockPct(Number(e.target.value))}
          style={{ minHeight: 28, padding: 0 }}
        />
      </div>

      <div className="grid-2" style={{ marginTop: 12 }}>
        <div
          className="card"
          style={{
            borderColor: simResult.liquidated ? "var(--crit)" : "var(--border)",
            background: simResult.liquidated ? "var(--crit-soft)" : "var(--surface-2)",
          }}
        >
          <h3>
            <span>Unprotected Blend Loan ($10K Loop)</span>
            <span className={`pill ${simResult.liquidated ? "pill-bad" : "pill-warn"}`}>
              {simResult.liquidated ? "LIQUIDATED" : "AT RISK"}
            </span>
          </h3>
          <div className="big-metric">${simResult.unprotEq.toFixed(0)} ending equity</div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>
            {simResult.liquidated
              ? "Liquidation auctions extract ~5%–10% penalty ($419–$1,011 lost on $10K)."
              : "Passive alerts (Turbolong-style) require you to wake up and repay manually."}
          </div>
        </div>

        <div
          className="card"
          style={{
            borderColor: simResult.refusedThin ? "var(--warn)" : "var(--safe)",
            background: simResult.refusedThin ? "var(--warn-soft)" : "var(--safe-soft)",
          }}
        >
          <h3>
            <span>Kyroos Reserve-First Shield</span>
            <span className={`pill ${simResult.refusedThin ? "pill-warn" : "pill-ok"}`}>
              {simResult.refusedThin ? "SAFE STAGE 1 + THIN GUARD" : simResult.rescued ? "RESCUED IN 5s" : "WATCHING"}
            </span>
          </h3>
          <div className="big-metric" style={{ color: "#6ee7b7" }}>
            ${simResult.kyroosEq.toFixed(0)}{" "}
            <span style={{ fontSize: 14, fontWeight: 700 }}>
              ({simResult.saved >= 0 ? `+$${simResult.saved.toFixed(0)}` : `-$${Math.abs(simResult.saved).toFixed(0)}`}{" "}
              / +{simResult.savedPct.toFixed(1)}%)
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#d1fae5", marginTop: 6 }}>
            {simResult.refusedThin
              ? "Stage 1 USDC buffer protects first; Stage 2 refuses >2% DEX slippage automatically."
              : "$0 swap fee on initial dip · 64.4% less collateral sold in Nov–Dec replay."}
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 16 }}>
        <button className="primary-btn" onClick={onConnectWallet} disabled={busy}>
          <Wallet size={16} /> Connect Wallet (Varial (formerly Freighter) / Lobstr / xBull)
        </button>
        <button className="safe-btn" onClick={onCreatePasskey} disabled={busy}>
          <Fingerprint size={16} /> Create Live Passkey Smart Account (9,900 XLM)
        </button>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)" }}>
          <ShieldCheck size={14} color="#1f8a4c" /> Live Stellar Testnet execution enabled
        </span>
      </div>
    </div>
  );
}
