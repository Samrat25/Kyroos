import { useEffect, useMemo, useState } from "react";
import { Address, xdr } from "@stellar/stellar-sdk";
import { ChevronDown, ChevronUp, ExternalLink, Lock, ShieldCheck, Sliders } from "lucide-react";
import {
  computePositionThresholds,
  encodeKyroosAccountParams,
  formatFixed7,
  getTestnetConfig,
  validatePolicyDraft,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import {
  buildVaultPreflightSteps,
  estimateVaultCallFee,
  getActiveSmartAccountAddress,
  registerAccountWithKeeper,
  stellarExpertTxUrl,
  submitSessionContractCall,
  type ActiveSession,
} from "../wallet";
import type { TxPreviewSpec } from "./TxPreviewModal";

function parseFixed7(value: string): bigint {
  const cleaned = value.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return 0n;
  const [whole = "0", frac = ""] = cleaned.split(".");
  const padded = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * 10_000_000n + BigInt(padded);
}

type Preset = "chill" | "balanced" | "tight";

interface Props {
  title: string;
  signLabel: string;
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function ArmShieldCard({
  title,
  signLabel,
  session,
  snapshot,
  onSessionUpdated,
  onProgress: _onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const activeSa = getActiveSmartAccountAddress(session);
  const [preset, setPreset] = useState<Preset>("balanced");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [smartAccount, setSmartAccount] = useState(activeSa ?? "");
  const [triggerHf, setTriggerHf] = useState("1.15");
  const [targetHf, setTargetHf] = useState("1.30");
  const [stage2Enabled, setStage2Enabled] = useState(true);
  const [maxCostBps, setMaxCostBps] = useState("200");
  const [maxRepayUsd, setMaxRepayUsd] = useState("5000");
  const [dailyCapUsd, setDailyCapUsd] = useState("10000");
  const [cooldownLedgers, setCooldownLedgers] = useState("12");
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);

  useEffect(() => {
    if (activeSa) {
      setSmartAccount(activeSa);
    }
  }, [activeSa]);

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (p === "chill") {
      setTriggerHf("1.25");
      setTargetHf("1.45");
    } else if (p === "balanced") {
      setTriggerHf("1.15");
      setTargetHf("1.30");
    } else {
      setTriggerHf("1.08");
      setTargetHf("1.21");
    }
  };

  const draft = useMemo(() => {
    return {
      smartAccount: smartAccount || cfg.kyroos.kyroosProtector,
      triggerHf7: parseFixed7(triggerHf),
      targetHf7: parseFixed7(targetHf),
      maxCostBps: stage2Enabled && /^\d+$/.test(maxCostBps.trim()) ? BigInt(maxCostBps.trim()) : 1n,
      maxRepayPerAction7: parseFixed7(maxRepayUsd),
      dailyCap7: parseFixed7(dailyCapUsd),
      cooldownLedgers: Number(cooldownLedgers || "12"),
    };
  }, [smartAccount, triggerHf, targetHf, stage2Enabled, maxCostBps, maxRepayUsd, dailyCapUsd, cooldownLedgers, cfg]);

  const errors = useMemo(() => validatePolicyDraft(draft), [draft]);

  const safetyGate = useMemo(() => {
    const cFactor7 = snapshot?.xlmReserve.cFactor7 ?? 9_000_000n;
    const lFactor7 = snapshot?.usdcReserve.lFactor7 ?? 9_500_000n;
    return computePositionThresholds({
      collateralXlm7: snapshot?.collateralXlm7 ?? 0n,
      debtUsdc7: snapshot?.debtUsdc7 ?? 0n,
      xlmPrice14: snapshot?.xlmPrice.pMin14 ?? 12_000_000_000_000n,
      usdcPrice14: snapshot?.usdcPrice.pMax14 ?? 100_000_000_000_000n,
      cFactor7,
      lFactor7,
      triggerHf7: draft.triggerHf7,
    });
  }, [snapshot, draft.triggerHf7]);

  const handleArmWithPreview = () => {
    if (!session || errors.length > 0) return;
    const displayVault = activeSa ?? "(Auto-activated Personal Vault C...)";

    const encodedParams = encodeKyroosAccountParams({
      protector: cfg.kyroos.kyroosProtector,
      blendPool: cfg.blendV2.pool,
      swapAdapter: cfg.kyroos.swapAdapter,
      collateralAsset: cfg.tokens.xlmSac,
      debtAsset: cfg.tokens.blendUsdc,
      triggerHf7: draft.triggerHf7,
      targetHf7: draft.targetHf7,
      maxCostBps: draft.maxCostBps,
      maxRepayPerAction: draft.maxRepayPerAction7,
      dailyCap: draft.dailyCap7,
      cooldownLedgers: draft.cooldownLedgers,
    });

    onRequestPreview({
      title: "Arm Kyroos Auto-Shield",
      contractId: cfg.kyroos.kyroosProtector,
      method: "activate_policy",
      summaryLines: [
        `Trigger when Safety Score reaches ${triggerHf} -> Restore to ${targetHf}`,
        `Stage 1: Repay from your $${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "0.00"} USDC Emergency Cash Buffer first (0% DEX swap fee)`,
        stage2Enabled
          ? `Stage 2 Backup: Iterative DEX unwind capped at ${maxCostBps} bps max cost & $${maxRepayUsd}/action`
          : `Stage 2 Disabled (1 bps strict guard — Reserve-First USDC only)`,
        `Cooldown: ${cooldownLedgers} ledgers (~${Number(cooldownLedgers) * 5}s) · Daily cap: $${dailyCapUsd}`,
      ],
      bounds: [
        "Cannot move tokens to any third-party wallet (only Blend V2 Pool, SwapAdapter, or your Vault)",
        "Requires Reflector + RedStone dual-oracle agreement before every execution",
        "0% upfront protocol fee · You keep sole Pause & Exit control",
      ],
      worstCaseCost:
        session.kind === "external"
          ? `~0.04 XLM gas deducted from Wallet ${session.address.slice(0, 6)}...${stage2Enabled ? ` + max ${(Number(draft.maxCostBps) / 100).toFixed(2)}% DEX slippage if Stage 2 fires` : ""}`
          : `~0.04 XLM network gas${stage2Enabled ? ` + max ${(Number(draft.maxCostBps) / 100).toFixed(2)}% DEX slippage if Stage 2 fires` : ""}`,
      estimateFee: activeSa
        ? () =>
            estimateVaultCallFee(session, cfg.kyroos.kyroosProtector, "activate_policy", [
              Address.fromString(activeSa).toScVal(),
              encodedParams,
            ])
        : undefined,
      rawArgsJson: JSON.stringify(
        {
          personal_vault: displayVault,
          signer: session.kind === "external" ? `Delegated(${session.address})` : "WebAuthn Passkey",
          protector: cfg.kyroos.kyroosProtector,
          blend_pool: cfg.blendV2.pool,
          swap_adapter: cfg.kyroos.swapAdapter,
          trigger_hf_7: draft.triggerHf7.toString(),
          target_hf_7: draft.targetHf7.toString(),
          max_cost_bps: draft.maxCostBps.toString(),
          max_repay_per_action: draft.maxRepayPerAction7.toString(),
          daily_cap: draft.dailyCap7.toString(),
          cooldown_ledgers: draft.cooldownLedgers,
        },
        null,
        2,
      ),
      steps:
        session.kind === "external"
          ? buildVaultPreflightSteps({
              session,
              requiredXlm7: 0n,
              currentVaultXlm7: snapshot?.walletXlmBalance7 ?? 0n,
              onSessionUpdated,
              finalStep: {
                id: "activate-policy",
                label: "Arm Kyroos Auto-Shield",
                detail: `Install 5 CallContract Policy Rules (${triggerHf} -> ${targetHf})`,
                buttonText: "Arm Auto-Shield (Wallet Popup)",
                run: async (readySession, vaultId) => {
                  const res = await submitSessionContractCall(
                    readySession,
                    cfg.kyroos.kyroosProtector,
                    "activate_policy",
                    [Address.fromString(vaultId).toScVal(), encodedParams],
                  );
                  await registerAccountWithKeeper(
                    vaultId,
                    `Wallet Vault (${readySession.address.slice(0, 6)})`,
                  );
                  setLastTxHash(res.hash);
                  onTxSuccess(`Kyroos Shield armed on-chain (Rule #${String(res.returnValue ?? "1")})`, res.hash);
                  return { hash: res.hash };
                },
              },
            })
          : undefined,
      onConfirm:
        session.kind === "smart-account"
          ? async () => {
              const res = await submitSessionContractCall(session, cfg.kyroos.kyroosProtector, "activate_policy", [
                Address.fromString(session.address).toScVal(),
                encodedParams,
              ]);
              await registerAccountWithKeeper(session.address, "WebAuthn Shield");
              setLastTxHash(res.hash);
              onTxSuccess(`Kyroos Shield armed on-chain (Rule #${String(res.returnValue ?? "1")})`, res.hash);
            }
          : undefined,
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <h3>
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sliders size={16} /> 1. Safety Presets & Dynamic Safety Gate
          </span>
          <span className="badge-custody">
            <Lock size={11} /> Your Wallet, Your Cash
          </span>
        </h3>

        <div className="grid-3">
          <button
            type="button"
            className={`chip-btn ${preset === "chill" ? "active" : ""}`}
            style={{ justifyContent: "space-between", height: "auto", padding: "12px 14px", textAlign: "left" }}
            onClick={() => applyPreset("chill")}
          >
            <div>
              <div style={{ fontWeight: 700 }}>Chill (Early Cushion)</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Trigger 1.25 &rarr; Target 1.45</div>
            </div>
          </button>
          <button
            type="button"
            className={`chip-btn ${preset === "balanced" ? "active" : ""}`}
            style={{ justifyContent: "space-between", height: "auto", padding: "12px 14px", textAlign: "left" }}
            onClick={() => applyPreset("balanced")}
          >
            <div>
              <div style={{ fontWeight: 700 }}>Balanced (Default)</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Trigger 1.15 &rarr; Target 1.30</div>
            </div>
          </button>
          <button
            type="button"
            className={`chip-btn ${preset === "tight" ? "active" : ""}`}
            style={{ justifyContent: "space-between", height: "auto", padding: "12px 14px", textAlign: "left" }}
            onClick={() => applyPreset("tight")}
          >
            <div>
              <div style={{ fontWeight: 700 }}>Tight (Max Efficiency)</div>
              <div style={{ fontSize: 12, color: "var(--muted)" }}>Trigger 1.08 &rarr; Target 1.21</div>
            </div>
          </button>
        </div>

        <div className="live-strip" style={{ marginTop: 14 }}>
          <span>
            <strong>Blend Live Safety Gate:</strong> Pool c_factor{" "}
            {snapshot ? (Number(snapshot.xlmReserve.cFactor7) / 1e7).toFixed(2) : "0.90"} &times; l_factor{" "}
            {snapshot ? (Number(snapshot.usdcReserve.lFactor7) / 1e7).toFixed(2) : "0.95"} &rarr;{" "}
            <strong>{safetyGate.maxSafeLtvPct.toFixed(1)}% Max LTV</strong>
          </span>
          <span className="pill pill-info">
            Safe Max Leverage at {triggerHf} HF: {safetyGate.maxSafeLeverageX.toFixed(2)}x
          </span>
        </div>

        <div style={{ marginTop: 12 }}>
          <button type="button" className="chip-btn compact" onClick={() => setShowAdvanced((s) => !s)}>
            {showAdvanced ? <ChevronUp size={13} /> : <ChevronDown size={13} />} Customize Exact Trigger & Cap Inputs
          </button>
          {showAdvanced && (
            <div className="grid-3" style={{ marginTop: 12 }}>
              <div className="field-row">
                <label>Trigger Safety Score (HF)</label>
                <input value={triggerHf} onChange={(e) => setTriggerHf(e.target.value)} />
              </div>
              <div className="field-row">
                <label>Target Restore Score (HF)</label>
                <input value={targetHf} onChange={(e) => setTargetHf(e.target.value)} />
              </div>
              <div className="field-row">
                <label>Cooldown (ledgers, 12 &approx; 60s)</label>
                <input value={cooldownLedgers} onChange={(e) => setCooldownLedgers(e.target.value)} />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <h3>
          <span>2. Two-Stage Defense Order</span>
          <span className="pill pill-ok">Reserve-First Always Active</span>
        </h3>
        <div className="grid-2">
          <div
            style={{
              padding: 14,
              borderRadius: 10,
              background: "var(--safe-soft)",
              border: "1px solid rgba(31, 138, 76, 0.45)",
            }}
          >
            <strong>Stage 1 &mdash; USDC Emergency Cash Buffer (Always First)</strong>
            <div style={{ fontSize: 13, color: "#d1fae5", marginTop: 6 }}>
              Available in your account:{" "}
              <strong>${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "0.00"} Blend USDC</strong>
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
              0% DEX slippage · 0% forced collateral sale · 0% upfront fee.
            </div>
          </div>

          <div
            style={{
              padding: 14,
              borderRadius: 10,
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <strong>Stage 2 &mdash; DEX Swap Backup (Mode B)</strong>
              <button
                type="button"
                className={`chip-btn compact ${stage2Enabled ? "active" : ""}`}
                onClick={() => setStage2Enabled((v) => !v)}
              >
                {stage2Enabled ? "ENABLED" : "DISABLED"}
              </button>
            </div>
            <div className="grid-3">
              <div className="field-row" style={{ margin: 0 }}>
                <label>Max Cost (bps)</label>
                <input value={maxCostBps} disabled={!stage2Enabled} onChange={(e) => setMaxCostBps(e.target.value)} />
              </div>
              <div className="field-row" style={{ margin: 0 }}>
                <label>Max / Action ($)</label>
                <input value={maxRepayUsd} onChange={(e) => setMaxRepayUsd(e.target.value)} />
              </div>
              <div className="field-row" style={{ margin: 0 }}>
                <label>Daily Cap ($)</label>
                <input value={dailyCapUsd} onChange={(e) => setDailyCapUsd(e.target.value)} />
              </div>
            </div>
          </div>
        </div>

        <div className="field-row" style={{ marginTop: 14 }}>
          <label>Personal Vault (OZ v0.8.0 Self-Custody)</label>
          <input
            value={smartAccount}
            placeholder="Auto-activated on first Arm or Open Position..."
            onChange={(e) => setSmartAccount(e.target.value)}
          />
        </div>

        {errors.length > 0 && (
          <div style={{ color: "#fca5a5", fontSize: 12, marginBottom: 10 }}>{errors.join(" · ")}</div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <span style={{ fontSize: 12, color: "var(--muted)" }}>
            Review exact XDR &amp; hard bounds in plain English before signing.
          </span>
          <button
            className="safe-btn"
            disabled={errors.length > 0 || !session}
            onClick={handleArmWithPreview}
          >
            <ShieldCheck size={16} /> Preview &amp; Arm Shield ({signLabel})
          </button>
        </div>
        {lastTxHash && (
          <div style={{ marginTop: 10, fontSize: 12 }}>
            Armed Tx Confirmed:{" "}
            <a
              href={stellarExpertTxUrl(lastTxHash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "#6ee7b7", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              {lastTxHash.slice(0, 14)}... <ExternalLink size={12} />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

// Keep unused xdr import reference minimal cleanly
void xdr;
