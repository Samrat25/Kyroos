import { useMemo } from "react";
import { Address, xdr } from "@stellar/stellar-sdk";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Lock,
  Pause,
  Play,
  Shield,
  ShieldAlert,
  ShieldOff,
} from "lucide-react";
import {
  computePositionThresholds,
  computeStage1Repay,
  formatFixed7,
  getTestnetConfig,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import type { TranslationDict } from "../i18n";
import {
  estimateVaultCallFee,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  stellarExpertTxUrl,
  submitSessionContractCall,
  uninstallShieldPolicy,
  type ActiveSession,
} from "../wallet";
import { BlendPositionPanel } from "./BlendPositionPanel";
import { PriceBar } from "./PriceBar";
import type { TxPreviewSpec } from "./TxPreviewModal";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  recentEvents: OnChainKyroosEvent[];
  onGoArmRule: () => void;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function ShieldCommandCenter({
  t,
  session,
  snapshot,
  recentEvents,
  onGoArmRule,
  onSessionUpdated,
  onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const activeSa = getActiveSmartAccountAddress(session);
  const activeAddr = getActivePositionAddress(session);
  const policy = snapshot?.policyState ?? null;
  const triggerHf7 = policy?.triggerHf7 ?? 11_500_000n;
  const targetHf7 = policy?.targetHf7 ?? 13_000_000n;

  const metrics = useMemo(() => {
    const xlmP = snapshot?.xlmPrice.pMin14 ?? 12_000_000_000_000n;
    const usdcP = snapshot?.usdcPrice.pMax14 ?? 100_000_000_000_000n;
    return computePositionThresholds({
      collateralXlm7: snapshot?.collateralXlm7 ?? 0n,
      debtUsdc7: snapshot?.debtUsdc7 ?? 0n,
      xlmPrice14: xlmP,
      usdcPrice14: usdcP,
      cFactor7: snapshot?.xlmReserve.cFactor7 ?? 9_000_000n,
      lFactor7: snapshot?.usdcReserve.lFactor7 ?? 9_500_000n,
      triggerHf7,
    });
  }, [snapshot, triggerHf7]);

  const stage1Needed7 = useMemo(() => {
    if (!snapshot || snapshot.debtUsdc7 <= 0n) return 0n;
    return computeStage1Repay(
      snapshot.collateralXlm7,
      snapshot.xlmPrice.pMin14,
      snapshot.xlmReserve.cFactor7,
      snapshot.debtUsdc7,
      snapshot.usdcPrice.pMax14,
      snapshot.usdcReserve.lFactor7,
      targetHf7,
      snapshot.walletUsdcBalance7 > 0n ? snapshot.walletUsdcBalance7 : snapshot.debtUsdc7,
    );
  }, [snapshot, targetHf7]);

  const hf7 = snapshot?.hf7 ?? 999_000_000n;
  const hasDebt = Boolean(snapshot && snapshot.debtUsdc7 > 0n);
  const hfNum = Number(hf7) / 1e7;
  const meterPct = Math.max(0, Math.min(100, ((hfNum - 0.95) / 0.85) * 100));
  const scoreColor = !hasDebt
    ? "#6ee7b7"
    : hf7 <= 10_000_000n
      ? "#fca5a5"
      : hf7 <= triggerHf7 + 500_000n
        ? "#fcd34d"
        : "#6ee7b7";

  const latestRescue = recentEvents.find(
    (e) => e.kind === "PROTECTED" && (!activeAddr || e.smartAccount === activeAddr),
  );
  const latestRefusal = recentEvents.find(
    (e) => e.kind === "REFUSED" && (!activeAddr || e.smartAccount === activeAddr),
  );

  const handleTogglePause = () => {
    if (!session || !activeSa || !policy) return;
    const nextPaused = !policy.paused;
    const callArgs = [Address.fromString(activeSa).toScVal(), xdr.ScVal.scvBool(nextPaused)];
    onRequestPreview({
      title: nextPaused ? "Pause Kyroos Auto-Shield" : "Resume Kyroos Auto-Shield",
      contractId: cfg.kyroos.kyroosPolicy,
      method: "set_paused",
      summaryLines: [
        nextPaused
          ? "Immediately pauses keeper auto-protection on your Smart Account"
          : "Re-enables 5-second keeper auto-protection under your saved bounds",
      ],
      bounds: ["Owner-only emergency control — bypasses keepers and oracle freezes"],
      worstCaseCost:
        session.kind === "external"
          ? `~0.02 XLM Soroban fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify({ smart_account: activeSa, paused: nextPaused }, null, 2),
      estimateFee: () => estimateVaultCallFee(session, cfg.kyroos.kyroosPolicy, "set_paused", callArgs),
      onConfirm: async () => {
        const res = await submitSessionContractCall(session, cfg.kyroos.kyroosPolicy, "set_paused", callArgs);
        onTxSuccess(`Shield ${nextPaused ? "paused" : "resumed"} on-chain`, res.hash);
      },
    });
  };

  const handleUninstallShield = () => {
    if (!session || !activeSa || !policy) return;
    onRequestPreview({
      title: "Revoke & Uninstall Auto-Shield Policy",
      contractId: activeSa,
      method: "remove_context_rule",
      summaryLines: [
        `Removes Keeper Context Rule #${policy.ruleId} & triggers KyroosPolicy::uninstall()`,
        "Your collateral and USDC stay 100% inside your Personal Vault; 5s Keepers can no longer act",
      ],
      bounds: ["Owner-only revocation — you can re-arm anytime from the Arm Rule tab"],
      worstCaseCost:
        session.kind === "external"
          ? `~0.02 XLM Soroban fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify({ smart_account: activeSa, context_rule_id: policy.ruleId }, null, 2),
      estimateFee: () =>
        estimateVaultCallFee(session, activeSa, "remove_context_rule", [xdr.ScVal.scvU32(policy.ruleId)]),
      onConfirm: async () => {
        const res = await uninstallShieldPolicy(session, policy.ruleId);
        onTxSuccess(`Auto-Shield policy rule #${policy.ruleId} revoked on-chain`, res.hash);
      },
    });
  };

  const poolIsOnIce = snapshot?.poolStatus === 3 || snapshot?.poolStatus === 2;
  const bufferUsedUsd = recentEvents
    .filter((e) => e.kind === "PROTECTED" && (!activeAddr || e.smartAccount === activeAddr))
    .reduce((acc, e) => acc + Number(e.stage1Repaid7 ?? 0n) / 1e7, 0);
  const avoidedPenaltyUsd = (hasDebt ? metrics.debtUsd * 0.05 : 0) + bufferUsedUsd * 0.05;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Screen 4: Honest Full-Width System State Banners */}
      {snapshot && snapshot.oracleStatus !== "OK" && (
        <div className="live-strip banner-crit">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <ShieldAlert size={18} color="#c8372d" />
            <div>
              <strong>Oracle Disagreement / Stale Halt:</strong>{" "}
              Reflector (${(Number(snapshot.xlmPrice.pRef14) / 1e14).toFixed(4)}) vs RedStone ($
              {(Number(snapshot.xlmPrice.pSec14) / 1e14).toFixed(4)}, spread {snapshot.oracleSpreadBps} bps). Auto-shield
              paused to block fake-price triggers. Manual Repay and Exit remain unlocked.
            </div>
          </div>
        </div>
      )}

      {poolIsOnIce && (
        <div className="live-strip banner-warn">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <AlertTriangle size={18} color="#b7791f" />
            <div>
              <strong>Blend Pool &ldquo;On Ice&rdquo; (Status {snapshot?.poolStatus}):</strong> Borrowing &amp; flash loans
              are frozen by Blend, but Kyroos Reserve-First &amp; Iterative Mode B unwind remain active.
            </div>
          </div>
        </div>
      )}

      {latestRefusal && (
        <div className="live-strip banner-warn">
          <div>
            <strong>Thin Pool Refusal (Ledger #{latestRefusal.ledger}):</strong> {latestRefusal.detail}
          </div>
          {latestRefusal.txHash && (
            <a href={stellarExpertTxUrl(latestRefusal.txHash)} target="_blank" rel="noreferrer" style={{ color: "#fcd34d" }}>
              Stellar Expert <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      {latestRescue && (
        <div className="live-strip banner-safe">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <CheckCircle2 size={18} color="#1f8a4c" />
            <span>
              <strong>Rescued (Ledger #{latestRescue.ledger}):</strong> {latestRescue.detail}
            </span>
          </div>
          {latestRescue.txHash && (
            <a
              href={stellarExpertTxUrl(latestRescue.txHash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "#6ee7b7", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              Verify Tx <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      {/* Screen 3: Shield Status Header */}
      <div className="live-strip">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className={`pill ${policy && !policy.paused ? "pill-ok" : "pill-warn"}`}>
            <Shield size={12} />
            {policy ? (policy.paused ? "SHIELD: PAUSED" : `SHIELD: ARMED (RULE #${policy.ruleId})`) : "SHIELD: NOT ARMED"}
          </span>
          <span className={`pill ${poolIsOnIce ? "pill-warn" : "pill-ok"}`}>
            Blend Pool: {poolIsOnIce ? `On Ice (Status ${snapshot?.poolStatus})` : "Active"}
          </span>
          <span className="badge-custody">
            <Lock size={11} /> {t.custodyBadge}
          </span>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {policy ? (
            <>
              <button className="chip-btn compact" onClick={handleTogglePause}>
                {policy.paused ? <Play size={13} /> : <Pause size={13} />}{" "}
                {policy.paused ? "Resume Shield" : "Pause Shield"}
              </button>
              <button
                className="danger-btn"
                style={{ minHeight: 34, padding: "4px 10px", fontSize: 12 }}
                onClick={handleUninstallShield}
                title="Remove CallContract authorization rule & uninstall KyroosPolicy"
              >
                <ShieldOff size={13} /> Revoke Rule
              </button>
            </>
          ) : (
            session && (
              <button className="safe-btn" style={{ minHeight: 34, padding: "4px 12px", fontSize: 12 }} onClick={onGoArmRule}>
                Arm Shield Now
              </button>
            )
          )}
        </div>
      </div>

      {/* Screen 3 Main Gauge + Portfolio + Price Bar */}
      <div className="grid-2">
        <div className="card">
          <h3>
            <span>
              {t.safetyScoreTitle}{" "}
              <span style={{ fontWeight: 400, fontSize: 12 }}>({t.healthFactorSub})</span>
            </span>
            <span className={`pill ${!hasDebt || hf7 > triggerHf7 ? "pill-ok" : "pill-warn"}`}>
              {!hasDebt ? "NO DEBT" : hf7 > triggerHf7 ? "SAFE - ARMED" : "RESCUE ZONE"}
            </span>
          </h3>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
            <div className="big-num" style={{ color: scoreColor }}>
              {hasDebt ? formatFixed7(hf7, 2) : "∞"}
            </div>
            <div style={{ textAlign: "right", fontSize: 12, color: "var(--muted)" }}>
              <div>
                {t.dropToRescue}:{" "}
                <strong style={{ color: "#fcd34d" }}>
                  {!hasDebt
                    ? "—"
                    : hf7 <= triggerHf7
                      ? "0.0% (Triggered)"
                      : `${Math.min(0, metrics.dropToRescuePct).toFixed(1)}%`}
                </strong>
              </div>
              <div>
                {t.dropToLiquidation}:{" "}
                <strong style={{ color: "#fca5a5" }}>
                  {!hasDebt
                    ? "—"
                    : hf7 <= 10_000_000n
                      ? "0.0% (In Rescue Zone)"
                      : `${Math.min(0, metrics.dropToLiquidationPct).toFixed(1)}%`}
                </strong>
              </div>
            </div>
          </div>

          <div className="meter-track">
            <div
              className="meter-fill"
              style={{
                width: `${hasDebt ? meterPct : 100}%`,
                background: !hasDebt || hf7 > triggerHf7 ? "var(--safe)" : hf7 <= 10_000_000n ? "var(--crit)" : "var(--warn)",
              }}
            />
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginBottom: 14 }}>
            <span>{t.liquidationLabel} 1.00</span>
            <span>{t.triggerLabel} {formatFixed7(triggerHf7, 2)}</span>
            <span>{t.targetLabel} {formatFixed7(targetHf7, 2)}</span>
          </div>

          <div className="grid-2" style={{ gap: 8 }}>
            <div className="mono-row">
              <span style={{ color: "var(--muted)" }}>Net Equity</span>
              <strong>${metrics.netEquityUsd.toFixed(2)}</strong>
            </div>
            <div className="mono-row">
              <span style={{ color: "var(--muted)" }}>Collateral</span>
              <strong>{snapshot ? `${formatFixed7(snapshot.collateralXlm7, 1)} XLM` : "—"}</strong>
            </div>
            <div className="mono-row">
              <span style={{ color: "var(--muted)" }}>Loan Debt</span>
              <strong>${snapshot ? formatFixed7(snapshot.debtUsdc7, 2) : "0.00"} USDC</strong>
            </div>
            <div className="mono-row" style={{ borderColor: "rgba(31, 138, 76, 0.45)" }}>
              <span style={{ color: "#6ee7b7" }}>{t.emergencyBuffer}</span>
              <strong style={{ color: "#6ee7b7" }}>
                ${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "0.00"} USDC
              </strong>
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <PriceBar
            title={t.oracleBarTitle}
            pRef14={snapshot?.xlmPrice.pRef14 ?? 12_000_000_000_000n}
            pSec14={snapshot?.xlmPrice.pSec14 ?? 12_000_000_000_000n}
            maxDevBps={300n}
            bandOkLabel={t.bandOk}
            bandHaltLabel={t.bandHalted}
          />

          <div className="card">
            <h3>
              <span>{t.costSafetyTitle}</span>
              <span className="pill pill-info">0% Upfront Fee</span>
            </h3>
            <div className="grid-2" style={{ gap: 8 }}>
              <div className="mono-row">
                <span>Stage 1 Swap Fee (Reserve)</span>
                <strong style={{ color: "#6ee7b7" }}>$0.00 (0% slip)</strong>
              </div>
              <div className="mono-row">
                <span>Idle USDC Opp. Cost (~4.5% APR)</span>
                <strong>
                  $
                  {(
                    (snapshot ? Number(snapshot.walletUsdcBalance7) / 1e7 : 0) *
                    0.045
                  ).toFixed(2)}
                  /yr
                </strong>
              </div>
              <div className="mono-row">
                <span>Stage 2 Max Swap Cap</span>
                <strong>
                  {policy ? `${(Number(policy.maxCostBps) / 100).toFixed(2)}% (${policy.maxCostBps.toString()} bps)` : "2.00% (200 bps)"}
                </strong>
              </div>
              <div className="mono-row">
                <span>Liq Penalty At Risk · Buffer Used</span>
                <strong>
                  ${avoidedPenaltyUsd.toFixed(2)} · ${bufferUsedUsd.toFixed(2)}
                </strong>
              </div>
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 10 }}>
              Estimated next Stage 1 repay needed to reach {formatFixed7(targetHf7, 2)}:{" "}
              <strong>${formatFixed7(stage1Needed7, 2)} USDC</strong> (reduces liquidation risk via non-custodial defense — not a guarantee under extreme liquidity gaps).
            </div>
          </div>
        </div>
      </div>

      {/* Real Blend V2 Actions directly below */}
      <BlendPositionPanel
        session={session}
        snapshot={snapshot}
        onSessionUpdated={onSessionUpdated}
        onProgress={onProgress}
        onRequestPreview={onRequestPreview}
        onTxSuccess={onTxSuccess}
      />
    </div>
  );
}
