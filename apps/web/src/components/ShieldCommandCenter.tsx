import { useMemo, useState } from "react";
import { Address, xdr } from "@stellar/stellar-sdk";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Gauge,
  KeyRound,
  Pause,
  Play,
  ShieldAlert,
  ShieldOff,
  TrendingDown,
} from "lucide-react";
import {
  computePositionThresholds,
  computeStage1Repay,
  formatFixed7,
  getTestnetConfig,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import type { TranslationDict } from "@/i18n";
import {
  estimateVaultCallFee,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  stellarExpertTxUrl,
  submitSessionContractCall,
  uninstallShieldPolicy,
  type ActiveSession,
} from "@/wallet";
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
  const [whatIfDropPct, setWhatIfDropPct] = useState(15);
  const triggerHf7 = policy?.triggerHf7 ?? 11_500_000n;
  const targetHf7 = policy?.targetHf7 ?? 13_000_000n;

  const whatIf = useMemo(() => {
    const xlmP = snapshot?.xlmPrice.pMin14 ?? null;
    const usdcP = snapshot?.usdcPrice.pMax14 ?? null;
    if (!snapshot || snapshot.debtUsdc7 <= 0n || xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) {
      return null;
    }
    const shockedXlm14 = (xlmP * BigInt(100 - whatIfDropPct)) / 100n;
    const cFactor = snapshot.xlmReserve.cFactor7;
    const lFactor = snapshot.usdcReserve.lFactor7;
    const liabDenom = (snapshot.debtUsdc7 * usdcP * 10_000_000n) / (lFactor > 0n ? lFactor : 10_000_000n);
    const projectedHf7 = liabDenom > 0n ? (snapshot.collateralXlm7 * shockedXlm14 * cFactor) / liabDenom : 999_000_000n;
    const thresholdsAtDrop = computePositionThresholds({
      collateralXlm7: snapshot.collateralXlm7,
      debtUsdc7: snapshot.debtUsdc7,
      xlmPrice14: shockedXlm14,
      usdcPrice14: usdcP,
      cFactor7: cFactor,
      lFactor7: lFactor,
      triggerHf7,
    });
    const stage1AtDrop7 = computeStage1Repay(
      snapshot.collateralXlm7,
      shockedXlm14,
      cFactor,
      snapshot.debtUsdc7,
      usdcP,
      lFactor,
      targetHf7,
      snapshot.walletUsdcBalance7 > 0n ? snapshot.walletUsdcBalance7 : snapshot.debtUsdc7,
    );
    return {
      shockedXlm14,
      projectedHf7,
      liqPrice14: thresholdsAtDrop.liquidationXlmPrice14,
      stage1AtDrop7,
    };
  }, [snapshot, whatIfDropPct, triggerHf7, targetHf7]);

  const daysToLiq = useMemo(() => {
    if (!snapshot || snapshot.debtUsdc7 <= 0n || !snapshot.hf7) return null;
    const hfVal = Number(snapshot.hf7) / 1e7;
    if (hfVal <= 1) return { days: 0, aprPct: 0, utilPct: 0 };
    const bSup = Number(snapshot.usdcReserve.bSupply);
    const dSup = Number(snapshot.usdcReserve.dSupply);
    const u = bSup > 0 ? Math.min(1, Math.max(0, dSup / bSup)) : 0;
    // Blend reserve kink model parameters from contracts/kyroos-demo-pool (r_base=1%, r1=4%, r2=6%, r3=15%)
    const apr =
      u <= 0.8
        ? 0.01 + 0.04 * (u / 0.8)
        : u <= 0.95
          ? 0.05 + 0.06 * ((u - 0.8) / 0.15)
          : 0.11 + 0.15 * ((u - 0.95) / 0.05);
    const dailyRate = apr / 365;
    const days = dailyRate > 0 ? Math.log(hfVal) / Math.log(1 + dailyRate) : 9999;
    return {
      days: Math.max(0, Math.round(days)),
      aprPct: apr * 100,
      utilPct: u * 100,
    };
  }, [snapshot]);

  const metrics = useMemo(() => {
    const xlmP = snapshot?.xlmPrice.pMin14 ?? null;
    const usdcP = snapshot?.usdcPrice.pMax14 ?? null;
    if (xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) return null;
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
    const xlmP = snapshot.xlmPrice.pMin14;
    const usdcP = snapshot.usdcPrice.pMax14;
    if (xlmP === null || usdcP === null) return null;
    return computeStage1Repay(
      snapshot.collateralXlm7,
      xlmP,
      snapshot.xlmReserve.cFactor7,
      snapshot.debtUsdc7,
      usdcP,
      snapshot.usdcReserve.lFactor7,
      targetHf7,
      snapshot.walletUsdcBalance7 > 0n ? snapshot.walletUsdcBalance7 : snapshot.debtUsdc7,
    );
  }, [snapshot, targetHf7]);

  const hf7 = snapshot?.hf7 ?? 999_000_000n;
  const hasDebt = Boolean(snapshot && snapshot.debtUsdc7 > 0n);
  const hfNum = Number(hf7) / 1e7;
  const meterPct = Math.max(0, Math.min(100, ((hfNum - 0.95) / 0.85) * 100));
  const hfHealthy = !hasDebt || hf7 > triggerHf7;
  const hfCritical = hasDebt && hf7 <= 10_000_000n;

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
  const avoidedPenaltyUsd = (hasDebt && metrics ? metrics.debtUsd * 0.05 : 0) + bufferUsedUsd * 0.05;

  return (
    <div className="space-y-4">
      {/* Honest System State Alerts */}
      {snapshot && snapshot.oracleStatus !== "OK" && (
        <Alert className="border-red-500/40 bg-red-500/10 text-zinc-100">
          <ShieldAlert className="size-4 text-red-400" />
          <AlertTitle className="text-red-300">
            {snapshot.oracleStatus === "UNAVAILABLE" ? "Oracle Feed Unavailable — Halted" : "Oracle Disagreement / Stale Halt"}
          </AlertTitle>
          <AlertDescription className="text-xs text-zinc-300">
            Reflector ({snapshot.xlmPrice.pRef14 ? `$${(Number(snapshot.xlmPrice.pRef14) / 1e14).toFixed(4)}` : "Unavailable"}) vs RedStone (
            {snapshot.xlmPrice.pSec14 ? `$${(Number(snapshot.xlmPrice.pSec14) / 1e14).toFixed(4)}` : "Unavailable"}, spread{" "}
            {snapshot.oracleSpreadBps !== null ? `${snapshot.oracleSpreadBps} bps` : "—"}). Auto-shield paused; manual Repay &amp; Exit remain unlocked.
          </AlertDescription>
        </Alert>
      )}

      {poolIsOnIce && (
        <Alert className="border-amber-500/40 bg-amber-500/10 text-zinc-100">
          <AlertTriangle className="size-4 text-amber-400" />
          <AlertTitle className="text-amber-300">Testnet demo pool &ldquo;On Ice&rdquo; (Status {snapshot?.poolStatus})</AlertTitle>
          <AlertDescription className="text-xs text-zinc-300">
            Borrowing &amp; flash loans are frozen by Blend, but Kyroos Reserve-First &amp; Iterative Mode B unwind remain active.
          </AlertDescription>
        </Alert>
      )}

      {latestRefusal && (
        <Alert className="border-amber-500/40 bg-amber-500/10 text-zinc-100">
          <AlertTriangle className="size-4 text-amber-400" />
          <AlertTitle className="flex items-center justify-between text-amber-300">
            <span>Thin Pool Refusal (Ledger #{latestRefusal.ledger})</span>
            {latestRefusal.txHash && (
              <a
                href={stellarExpertTxUrl(latestRefusal.txHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-normal text-amber-300 hover:underline"
              >
                Stellar Expert <ExternalLink className="size-3" />
              </a>
            )}
          </AlertTitle>
          <AlertDescription className="text-xs text-zinc-300">{latestRefusal.detail}</AlertDescription>
        </Alert>
      )}

      {latestRescue && (
        <Alert className="border-emerald-500/40 bg-emerald-500/10 text-zinc-100">
          <CheckCircle2 className="size-4 text-emerald-400" />
          <AlertTitle className="flex items-center justify-between text-emerald-300">
            <span>Rescued (Ledger #{latestRescue.ledger})</span>
            {latestRescue.txHash && (
              <a
                href={stellarExpertTxUrl(latestRescue.txHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-normal text-emerald-300 hover:underline"
              >
                Verify Tx <ExternalLink className="size-3" />
              </a>
            )}
          </AlertTitle>
          <AlertDescription className="text-xs text-zinc-300">{latestRescue.detail}</AlertDescription>
        </Alert>
      )}

      {/* Shield Status Control Strip */}
      <Card className="border-border bg-card py-3">
        <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={
                policy && !policy.paused
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-400"
              }
            >
              {policy ? (policy.paused ? "SHIELD: PAUSED" : `SHIELD: ARMED (#${policy.ruleId})`) : "SHIELD: NOT ARMED"}
            </Badge>
            <Badge
              variant="outline"
              className={
                poolIsOnIce
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                  : "border-zinc-700 bg-zinc-900 text-zinc-300"
              }
            >
              Testnet demo pool: {poolIsOnIce ? `On Ice (${snapshot?.poolStatus})` : "Active"}
            </Badge>
            <Badge variant="outline" className="border-zinc-800 bg-zinc-900 text-zinc-400">
              <KeyRound className="mr-1 size-3 text-zinc-400" /> {t.custodyBadge}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {policy ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
                  onClick={handleTogglePause}
                >
                  {policy.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                  {policy.paused ? "Resume Shield" : "Pause Shield"}
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={handleUninstallShield}
                  title="Remove CallContract authorization rule & uninstall KyroosPolicy"
                >
                  <ShieldOff className="size-3.5" /> Revoke Rule
                </Button>
              </>
            ) : (
              session && (
                <Button size="sm" className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200" onClick={onGoArmRule}>
                  Arm Shield Now
                </Button>
              )
            )}
          </div>
        </CardContent>
      </Card>

      {/* Main 2-Column CryptoGraphy-Style Cards: Safety Score & Oracle/Cost */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Card 1: Safety Score */}
        <Card className="border-border bg-card py-5">
          <CardHeader className="px-5 pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-md border border-zinc-800 bg-[#202024]">
                  <Gauge className={`size-5 ${hfCritical ? "text-red-400" : hfHealthy ? "text-emerald-400" : "text-amber-400"}`} />
                </div>
                <div>
                  <CardTitle className="text-sm font-semibold text-zinc-100">
                    {t.safetyScoreTitle}{" "}
                    <span className="font-normal text-zinc-500">({t.healthFactorSub})</span>
                  </CardTitle>
                  <CardDescription className="mt-0.5 text-xs text-zinc-500">
                    Trigger {formatFixed7(triggerHf7, 2)} &rarr; Target {formatFixed7(targetHf7, 2)}
                  </CardDescription>
                </div>
              </div>
              <Badge
                variant="outline"
                className={
                  hfHealthy
                    ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-400"
                    : "border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-400"
                }
              >
                {!hasDebt ? "NO DEBT" : hfHealthy ? "SAFE · ARMED" : "RESCUE ZONE"}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="px-5 space-y-4">
            {/* 4-Column KPI Header */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-zinc-500">Health Factor</div>
                <div
                  className={`mt-0.5 text-2xl font-bold tabular-nums ${
                    hfCritical ? "text-red-400" : hfHealthy ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  {hasDebt ? formatFixed7(hf7, 2) : "∞"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">{t.dropToRescue}</div>
                <div className="mt-0.5 text-lg font-semibold text-amber-400 tabular-nums">
                  {!hasDebt || !metrics
                    ? "—"
                    : hf7 <= triggerHf7
                      ? "0.0% (Triggered)"
                      : `${Math.min(0, metrics.dropToRescuePct).toFixed(1)}%`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">{t.dropToLiquidation}</div>
                <div className="mt-0.5 text-lg font-semibold text-red-400 tabular-nums">
                  {!hasDebt || !metrics
                    ? "—"
                    : hf7 <= 10_000_000n
                      ? "0.0% (In Rescue Zone)"
                      : `${Math.min(0, metrics.dropToLiquidationPct).toFixed(1)}%`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">{t.liqPriceLabel}</div>
                <div className="mt-0.5 text-lg font-semibold text-orange-400 tabular-nums">
                  {!hasDebt || !metrics ? "—" : `$${(Number(metrics.liquidationXlmPrice14) / 1e14).toFixed(4)}`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">{t.daysToLiqLabel}</div>
                <div
                  className="mt-0.5 text-lg font-semibold text-zinc-100 tabular-nums"
                  title={
                    daysToLiq
                      ? `Assumes constant XLM price at ${daysToLiq.aprPct.toFixed(2)}% borrow APR (${daysToLiq.utilPct.toFixed(1)}% util)`
                      : undefined
                  }
                >
                  {!hasDebt || !daysToLiq ? "∞" : `${daysToLiq.days.toLocaleString()}d`}
                </div>
                {hasDebt && daysToLiq && (
                  <div className="text-[10px] text-zinc-500 tabular-nums">
                    @{daysToLiq.aprPct.toFixed(1)}% APR
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>{t.riskBandLabel}</span>
                <span className="font-mono text-zinc-300">
                  {!hasDebt
                    ? "Green (No Debt)"
                    : hf7 <= 10_000_000n
                      ? "Red (Liquidation <= 1.00)"
                      : hf7 <= triggerHf7
                        ? "Orange (Rescue Zone)"
                        : hf7 < targetHf7
                          ? "Yellow (Watch Band)"
                          : "Green (Safe)"}
                </span>
              </div>
              <div className="grid h-2 w-full grid-cols-4 gap-0.5 overflow-hidden rounded-full bg-zinc-900">
                <div className={hfCritical || hasDebt ? "bg-red-500/80" : "bg-zinc-800"} />
                <div className={!hfCritical && hasDebt ? "bg-orange-500/80" : hfCritical ? "bg-zinc-800" : "bg-orange-500/20"} />
                <div className={hfHealthy ? "bg-yellow-500/80" : "bg-zinc-800"} />
                <div className={!hasDebt || hf7 >= targetHf7 ? "bg-emerald-500/90" : "bg-zinc-800"} />
              </div>
              <Progress
                value={hasDebt ? meterPct : 100}
                className={`h-1.5 bg-zinc-800 ${
                  hfCritical
                    ? "[&_[data-slot=progress-indicator]]:bg-red-500"
                    : hf7 <= triggerHf7
                      ? "[&_[data-slot=progress-indicator]]:bg-orange-500"
                      : hf7 < targetHf7
                        ? "[&_[data-slot=progress-indicator]]:bg-yellow-500"
                        : "[&_[data-slot=progress-indicator]]:bg-emerald-500"
                }`}
              />
              <div className="flex justify-between text-[11px] text-zinc-500">
                <span>{t.liquidationLabel} 1.00</span>
                <span>{t.triggerLabel} {formatFixed7(triggerHf7, 2)}</span>
                <span>{t.targetLabel} {formatFixed7(targetHf7, 2)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-y divide-zinc-800 overflow-hidden rounded-lg border border-zinc-800 bg-[#141416]">
              <div className="p-2.5">
                <div className="text-[11px] text-zinc-500">Net Equity</div>
                <div className="mt-0.5 text-sm font-semibold text-zinc-100 tabular-nums">
                  {metrics ? `$${metrics.netEquityUsd.toFixed(2)}` : hasDebt ? "Unavailable" : "$0.00"}
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[11px] text-zinc-500">Collateral</div>
                <div className="mt-0.5 text-sm font-semibold text-zinc-100 tabular-nums">
                  {snapshot ? `${formatFixed7(snapshot.collateralXlm7, 1)} XLM` : "—"}
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[11px] text-zinc-500">Loan Debt</div>
                <div className="mt-0.5 text-sm font-semibold text-zinc-100 tabular-nums">
                  ${snapshot ? formatFixed7(snapshot.debtUsdc7, 2) : "0.00"} USDC
                </div>
              </div>
              <div className="bg-emerald-500/5 p-2.5">
                <div className="text-[11px] text-emerald-400/90">{t.emergencyBuffer}</div>
                <div className="mt-0.5 text-sm font-semibold text-emerald-400 tabular-nums">
                  ${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "0.00"} USDC
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-zinc-800 bg-[#141416] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-zinc-300">{t.whatIfDropLabel}</span>
                <span className="font-mono text-zinc-400 tabular-nums">
                  -{whatIfDropPct}%{" "}
                  {whatIf
                    ? `($${(Number(whatIf.shockedXlm14) / 1e14).toFixed(4)} → HF ${formatFixed7(whatIf.projectedHf7, 2)} · Liq $${(Number(whatIf.liqPrice14) / 1e14).toFixed(4)})`
                    : "(Open a debt position to stress-test)"}
                </span>
              </div>
              <Slider
                min={0}
                max={40}
                step={1}
                value={[whatIfDropPct]}
                onValueChange={(v) => setWhatIfDropPct(v[0] ?? 0)}
              />
              {whatIf && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span
                    className={
                      whatIf.projectedHf7 <= 10_000_000n
                        ? "text-red-400"
                        : whatIf.projectedHf7 <= triggerHf7
                          ? "text-orange-400"
                          : whatIf.projectedHf7 < targetHf7
                            ? "text-yellow-400"
                            : "text-emerald-400"
                    }
                  >
                    {whatIf.projectedHf7 <= triggerHf7
                      ? `Triggers Shield (needs ~$${formatFixed7(whatIf.stage1AtDrop7, 2)} USDC Stage 1 repay)`
                      : "Above trigger threshold — no rescue required"}
                  </span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Oracles + Cost of Safety */}
        <div className="flex flex-col gap-4">
          <PriceBar
            title={t.oracleBarTitle}
            pRef14={snapshot?.xlmPrice.pRef14 ?? null}
            pSec14={snapshot?.xlmPrice.pSec14 ?? null}
            pRefSpot14={snapshot?.xlmPrice.pRefSpot14 ?? null}
            pSecSpot14={snapshot?.xlmPrice.pSecSpot14 ?? null}
            refAgeSecs={snapshot?.xlmPrice.refAgeSecs ?? null}
            secAgeSecs={snapshot?.xlmPrice.secAgeSecs ?? null}
            blendPoolOracle14={snapshot?.blendPoolOracleXlm14 ?? null}
            blendPoolOracleSynced={snapshot?.blendPoolOracleSynced ?? false}
            oracleStatus={snapshot?.oracleStatus ?? "UNAVAILABLE"}
            maxDevBps={snapshot?.oracleMaxDevBps ?? 300n}
            bandOkLabel={t.bandOk}
            bandHaltLabel={t.bandHalted}
          />

          <Card className="flex-1 border-border bg-card py-4">
            <CardHeader className="px-4 pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                  <TrendingDown className="size-4 text-zinc-400" />
                  {t.costSafetyTitle}
                </CardTitle>
                <Badge variant="outline" className="border-zinc-700 bg-zinc-900 text-[10px] text-zinc-300">
                  0% Upfront Fee
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="px-4">
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-lg border border-zinc-800 bg-[#141416] p-2.5">
                  <div className="text-[11px] text-zinc-500">Stage 1 Swap</div>
                  <div className="mt-0.5 font-semibold text-emerald-400">$0.00</div>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-[#141416] p-2.5">
                  <div className="text-[11px] text-zinc-500">Stage 2 Cap</div>
                  <div className="mt-0.5 font-semibold text-zinc-100">
                    {policy ? `${(Number(policy.maxCostBps) / 100).toFixed(2)}%` : "2.00%"}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-[#141416] p-2.5">
                  <div className="text-[11px] text-zinc-500">Custody Model</div>
                  <div className="mt-0.5 font-semibold text-zinc-100">
                    Protection Layer
                  </div>
                </div>
              </div>
            </CardContent>

            <CardFooter className="flex flex-wrap items-center justify-between gap-2 px-4 pt-1 text-xs text-zinc-400">
              <span>
                Next Stage 1 estimate:{" "}
                <strong className="text-zinc-200">
                  {stage1Needed7 !== null ? `$${formatFixed7(stage1Needed7, 2)} USDC` : "Unavailable"}
                </strong>
              </span>
              <span className="text-zinc-500">
                Liq Risk: ${avoidedPenaltyUsd.toFixed(2)} · Used: ${bufferUsedUsd.toFixed(2)}
              </span>
            </CardFooter>
          </Card>
        </div>
      </div>

      {/* Live Blend V2 Position Builder & Escape Hatch */}
      <BlendPositionPanel
        t={t}
        session={session}
        realSnapshot={snapshot}
        demoSnapshot={null}
        onSessionUpdated={onSessionUpdated}
        onProgress={onProgress}
        onRequestPreview={onRequestPreview}
        onTxSuccess={onTxSuccess}
      />
    </div>
  );
}
