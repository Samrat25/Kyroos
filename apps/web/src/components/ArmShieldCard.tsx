import { useEffect, useMemo, useState } from "react";
import { Address } from "@stellar/stellar-sdk";
import { ChevronDown, ChevronUp, ExternalLink, FileCheck2, KeyRound, Sliders } from "lucide-react";
import {
  computePositionThresholds,
  encodeKyroosAccountParams,
  formatFixed7,
  getTestnetConfig,
  validatePolicyDraft,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  buildVaultPreflightSteps,
  estimateVaultCallFee,
  getActiveSmartAccountAddress,
  registerAccountWithKeeper,
  stellarExpertTxUrl,
  submitSessionContractCall,
  type ActiveSession,
} from "@/wallet";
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
      setTriggerHf("1.10");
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
    const xlmP = snapshot?.xlmPrice.pMin14 ?? null;
    const usdcP = snapshot?.usdcPrice.pMax14 ?? null;
    if (xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) return null;
    const cFactor7 = snapshot?.xlmReserve.cFactor7 ?? 9_000_000n;
    const lFactor7 = snapshot?.usdcReserve.lFactor7 ?? 9_500_000n;
    return computePositionThresholds({
      collateralXlm7: snapshot?.collateralXlm7 ?? 0n,
      debtUsdc7: snapshot?.debtUsdc7 ?? 0n,
      xlmPrice14: xlmP,
      usdcPrice14: usdcP,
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
          : "Stage 2 Disabled (1 bps strict guard — Reserve-First USDC only)",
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

  const presets: Array<{ id: Preset; title: string; sub: string; badge: string }> = [
    { id: "chill", title: "Chill (Early Cushion)", sub: "Trigger 1.25 -> Target 1.45", badge: "Conservative" },
    { id: "balanced", title: "Balanced (Default)", sub: "Trigger 1.15 -> Target 1.30", badge: "Recommended" },
    { id: "tight", title: "Tight (Max Capital)", sub: "Trigger 1.10 -> Target 1.21", badge: "Tight" },
  ];

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card py-5">
        <CardHeader className="px-5 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-zinc-100">
                <Sliders className="size-4 text-zinc-400" />
                {title}: Safety Presets &amp; Gate
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs text-zinc-500">
                Choose a guardrail profile or fine-tune trigger bounds enforced by KyroosPolicy
              </CardDescription>
            </div>
            <Badge variant="outline" className="border-zinc-700 bg-zinc-900 text-[11px] text-zinc-300">
              <KeyRound className="mr-1 size-3 text-zinc-400" /> Self-Custody Vault
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 px-5">
          <div className="grid gap-3 md:grid-cols-3">
            {presets.map((p) => {
              const selected = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={
                    selected
                      ? "flex flex-col items-start gap-1.5 rounded-lg border border-zinc-500 bg-[#222227] p-3.5 text-left transition-colors"
                      : "flex flex-col items-start gap-1.5 rounded-lg border border-zinc-800 bg-[#141416] p-3.5 text-left transition-colors hover:border-zinc-700"
                  }
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-zinc-100">{p.title}</span>
                    <Badge
                      variant="outline"
                      className={
                        selected
                          ? "border-zinc-600 bg-zinc-800 text-[10px] text-zinc-100"
                          : "border-zinc-800 bg-zinc-900 text-[10px] text-zinc-500"
                      }
                    >
                      {p.badge}
                    </Badge>
                  </div>
                  <span className="text-xs text-zinc-400">{p.sub}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#141416] px-3.5 py-2.5 text-xs">
            <span className="text-zinc-400">
              <strong className="text-zinc-200">Blend Live Safety Gate:</strong> c_factor{" "}
              {snapshot ? (Number(snapshot.xlmReserve.cFactor7) / 1e7).toFixed(2) : "0.90"} &times; l_factor{" "}
              {snapshot ? (Number(snapshot.usdcReserve.lFactor7) / 1e7).toFixed(2) : "0.95"} &rarr;{" "}
              <strong className="text-zinc-100">
                {safetyGate ? `${safetyGate.maxSafeLtvPct.toFixed(1)}% Max LTV` : "Unavailable"}
              </strong>
            </span>
            <Badge variant="outline" className="border-zinc-700 bg-zinc-900 text-[11px] text-zinc-200">
              Safe Leverage at {triggerHf} HF: {safetyGate ? `${safetyGate.maxSafeLeverageX.toFixed(2)}x` : "—"}
            </Badge>
          </div>

          <Collapsible open={showAdvanced} onOpenChange={setShowAdvanced}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="border-zinc-800 bg-[#141416] text-xs text-zinc-300 hover:bg-zinc-900"
              >
                {showAdvanced ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                Customize Exact Trigger &amp; Cooldown Inputs
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-3 grid gap-3 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="trigger-hf" className="text-xs text-zinc-400">
                  Trigger Safety Score (HF)
                </Label>
                <Input
                  id="trigger-hf"
                  value={triggerHf}
                  onChange={(e) => setTriggerHf(e.target.value)}
                  className="border-zinc-800 bg-[#141416] font-mono text-zinc-100"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="target-hf" className="text-xs text-zinc-400">
                  Target Restore Score (HF)
                </Label>
                <Input
                  id="target-hf"
                  value={targetHf}
                  onChange={(e) => setTargetHf(e.target.value)}
                  className="border-zinc-800 bg-[#141416] font-mono text-zinc-100"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cooldown-ledgers" className="text-xs text-zinc-400">
                  Cooldown (ledgers, 12 &approx; 60s)
                </Label>
                <Input
                  id="cooldown-ledgers"
                  value={cooldownLedgers}
                  onChange={(e) => setCooldownLedgers(e.target.value)}
                  className="border-zinc-800 bg-[#141416] font-mono text-zinc-100"
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
        </CardContent>
      </Card>

      <Card className="border-border bg-card py-5">
        <CardHeader className="px-5 pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base font-semibold text-zinc-100">Two-Stage Defense Order</CardTitle>
            <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-[11px] text-emerald-400">
              Reserve-First Always Active
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 px-5">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
              <div className="text-sm font-semibold text-emerald-300">
                Stage 1: USDC Emergency Cash Buffer
              </div>
              <div className="mt-1.5 text-xs text-zinc-300">
                Available in vault:{" "}
                <strong className="text-emerald-400">
                  ${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "0.00"} Blend USDC
                </strong>
              </div>
              <p className="mt-1 text-xs text-zinc-500">
                0% DEX slippage · 0% forced collateral sale · 0% upfront fee.
              </p>
            </div>

            <div className="space-y-3 rounded-lg border border-zinc-800 bg-[#141416] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-zinc-100">Stage 2: Mode B Swap Unwind</span>
                <div className="flex items-center gap-2">
                  <Label htmlFor="stage2-switch" className="text-[11px] text-zinc-400">
                    {stage2Enabled ? "Enabled" : "Disabled"}
                  </Label>
                  <Switch id="stage2-switch" checked={stage2Enabled} onCheckedChange={setStage2Enabled} />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="max-cost-bps" className="text-[11px] text-zinc-500">
                    Max Cost (bps)
                  </Label>
                  <Input
                    id="max-cost-bps"
                    value={maxCostBps}
                    disabled={!stage2Enabled}
                    onChange={(e) => setMaxCostBps(e.target.value)}
                    className="h-8 border-zinc-800 bg-[#18181b] font-mono text-xs text-zinc-100"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="max-repay-usd" className="text-[11px] text-zinc-500">
                    Max / Action ($)
                  </Label>
                  <Input
                    id="max-repay-usd"
                    value={maxRepayUsd}
                    onChange={(e) => setMaxRepayUsd(e.target.value)}
                    className="h-8 border-zinc-800 bg-[#18181b] font-mono text-xs text-zinc-100"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="daily-cap-usd" className="text-[11px] text-zinc-500">
                    Daily Cap ($)
                  </Label>
                  <Input
                    id="daily-cap-usd"
                    value={dailyCapUsd}
                    onChange={(e) => setDailyCapUsd(e.target.value)}
                    className="h-8 border-zinc-800 bg-[#18181b] font-mono text-xs text-zinc-100"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="personal-vault" className="text-xs text-zinc-400">
              Personal Vault (OZ v0.8.0 Self-Custody)
            </Label>
            <Input
              id="personal-vault"
              value={smartAccount}
              placeholder="Auto-activated on first Arm or Open Position..."
              onChange={(e) => setSmartAccount(e.target.value)}
              className="border-zinc-800 bg-[#141416] font-mono text-xs text-zinc-200"
            />
          </div>

          {errors.length > 0 && (
            <Alert className="border-red-500/40 bg-red-500/10 py-2 text-zinc-100">
              <AlertDescription className="text-xs text-red-300">{errors.join(" · ")}</AlertDescription>
            </Alert>
          )}
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 px-5 pt-4">
          <span className="text-xs text-zinc-500">
            Review exact ScVal bounds in plain English before signing.
          </span>
          <Button
            className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
            disabled={errors.length > 0 || !session}
            onClick={handleArmWithPreview}
          >
            <FileCheck2 className="size-4" /> Preview &amp; Arm Shield ({signLabel})
          </Button>
        </CardFooter>

        {lastTxHash && (
          <div className="px-5 pt-2 text-xs text-zinc-400">
            Armed Tx Confirmed:{" "}
            <a
              href={stellarExpertTxUrl(lastTxHash)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-emerald-400 hover:underline"
            >
              {lastTxHash.slice(0, 14)}... <ExternalLink className="size-3" />
            </a>
          </div>
        )}
      </Card>
    </div>
  );
}
