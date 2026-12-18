import { useMemo, useState } from "react";
import { Address, xdr } from "@stellar/stellar-sdk";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flame,
  KeyRound,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Shield,
  ShieldOff,
  Zap,
} from "lucide-react";
import {
  encodeKyroosAccountParams,
  formatFixed7,
  getTestnetConfig,
  validatePolicyDraft,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
  type SimulationGuardStatusSummary,
} from "@kyroos/sdk";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { TranslationDict } from "@/i18n";
import {
  buildVaultPreflightSteps,
  estimateVaultCallFee,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  registerAccountWithKeeper,
  stellarExpertTxUrl,
  submitSessionContractCall,
  triggerKeeperProtectCheck,
  uninstallShieldPolicy,
  type ActiveSession,
} from "@/wallet";
import { ContractRegistry } from "./ContractRegistry";
import { CrashLab } from "./CrashLab";
import type { TxPreviewSpec } from "./TxPreviewModal";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";
const ENV_KEEPER_TOKEN = (import.meta.env.VITE_KEEPER_API_TOKEN as string | undefined) ?? "";

function parseFixed7(value: string): bigint {
  const cleaned = value.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return 0n;
  const [whole = "0", frac = ""] = cleaned.split(".");
  const padded = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * 10_000_000n + BigInt(padded);
}

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  realSnapshot: LiveTestnetSnapshot | null;
  simulationSnapshot: LiveTestnetSnapshot | null;
  simulationGuardStatus: SimulationGuardStatusSummary | null;
  kusdcBalance7: bigint | null;
  recentEvents: OnChainKyroosEvent[];
  keeperOnline: boolean;
  keeperRoundMs: number;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
  onRefreshLive: () => void;
}

export function GuardPanel({
  t,
  session,
  realSnapshot,
  simulationSnapshot,
  simulationGuardStatus,
  kusdcBalance7,
  recentEvents,
  keeperOnline,
  keeperRoundMs,
  onSessionUpdated,
  onProgress: _onProgress,
  onRequestPreview,
  onTxSuccess,
  onRefreshLive,
}: Props) {
  const cfg = getTestnetConfig();
  const activeSa = getActiveSmartAccountAddress(session);
  const activeAddr = getActivePositionAddress(session);
  const [triggerHf, setTriggerHf] = useState("1.15");
  const [targetHf, setTargetHf] = useState("1.30");
  const [maxCostBps, setMaxCostBps] = useState("200");
  const [dailyCapUsd, setDailyCapUsd] = useState("10000");
  const [cooldownLedgers, setCooldownLedgers] = useState("12");
  const [stage2Enabled, setStage2Enabled] = useState(true);
  const [showCrashLab, setShowCrashLab] = useState(true);
  const [showSpecs, setShowSpecs] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [keeperTokenInput, setKeeperTokenInput] = useState(ENV_KEEPER_TOKEN);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  const snapshot = realSnapshot;
  const policy = snapshot?.policyState ?? null;

  const targetProtector = cfg.kyroos.kyroosProtector;
  const targetPolicy = cfg.kyroos.kyroosPolicy;
  const targetPool = cfg.blendV2.pool;
  const targetAdapter = cfg.kyroos.swapAdapter;
  const targetDebt = cfg.tokens.blendUsdc;

  const draft = useMemo(
    () => ({
      smartAccount: activeSa || targetProtector,
      triggerHf7: parseFixed7(triggerHf),
      targetHf7: parseFixed7(targetHf),
      maxCostBps: stage2Enabled && /^\d+$/.test(maxCostBps.trim()) ? BigInt(maxCostBps.trim()) : 1n,
      maxRepayPerAction7: 50_000_000_000n,
      dailyCap7: parseFixed7(dailyCapUsd),
      cooldownLedgers: Number(cooldownLedgers || "12"),
    }),
    [activeSa, targetProtector, triggerHf, targetHf, stage2Enabled, maxCostBps, dailyCapUsd, cooldownLedgers],
  );

  const errors = useMemo(() => validatePolicyDraft(draft), [draft]);

  const applyPreset = (p: "chill" | "balanced" | "tight") => {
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

  const handleArmOnce = () => {
    if (!session || errors.length > 0) return;
    const encodedParams = encodeKyroosAccountParams({
      protector: targetProtector,
      blendPool: targetPool,
      swapAdapter: targetAdapter,
      collateralAsset: cfg.tokens.xlmSac,
      debtAsset: targetDebt,
      triggerHf7: draft.triggerHf7,
      targetHf7: draft.targetHf7,
      maxCostBps: draft.maxCostBps,
      maxRepayPerAction: draft.maxRepayPerAction7,
      dailyCap: draft.dailyCap7,
      cooldownLedgers: draft.cooldownLedgers,
    });

    onRequestPreview({
      title: `${t.signOnceArmLabel} (${t.realBlendPoolLabel})`,
      contractId: targetProtector,
      method: "activate_policy",
      summaryLines: [
        `Trigger HF ${triggerHf} -> Restore Target HF ${targetHf}`,
        stage2Enabled
          ? `Stage 1 Stable Buffer + Stage 2 DEX unwind capped at ${maxCostBps} bps max cost`
          : "Stage 1 Stable Buffer only (1 bps max cost guard)",
        `Decoded permission: grants 5 bounded CallContract rules to Protector ${targetProtector.slice(0, 6)}...`,
        `${t.feeTodoLabel} · ${t.keeperCostCapNote} No fee collection exists on chain.`,
      ],
      bounds: [
        "Tokens can only move between your Smart Account, Blend V2 Pool, and SwapAdapter",
        "Dual-Oracle guard must pass before any keeper protect() call succeeds",
        "You keep sole Pause and Revoke control at all times",
      ],
      worstCaseCost:
        session.kind === "external"
          ? `~0.04 XLM Soroban fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.04 XLM Soroban network fee",
      estimateFee: activeSa
        ? () =>
            estimateVaultCallFee(session, targetProtector, "activate_policy", [
              Address.fromString(activeSa).toScVal(),
              encodedParams,
            ])
        : undefined,
      rawArgsJson: JSON.stringify(
        {
          smart_account: activeSa ?? "(auto-created)",
          pool: targetPool,
          protector: targetProtector,
          swap_adapter: targetAdapter,
          collateral_asset: cfg.tokens.xlmSac,
          debt_asset: targetDebt,
          trigger_hf_7: draft.triggerHf7.toString(),
          target_hf_7: draft.targetHf7.toString(),
          max_cost_bps: draft.maxCostBps.toString(),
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
                label: t.signOnceArmLabel,
                detail: `Install Policy Rule (${triggerHf} -> ${targetHf})`,
                buttonText: "Confirm Policy (Wallet Popup)",
                run: async (readySession, vaultId) => {
                  const res = await submitSessionContractCall(readySession, targetProtector, "activate_policy", [
                    Address.fromString(vaultId).toScVal(),
                    encodedParams,
                  ]);
                  await registerAccountWithKeeper(vaultId, `Wallet Vault (${readySession.address.slice(0, 6)})`);
                  onTxSuccess(`Protection armed on-chain (Rule #${String(res.returnValue ?? "1")})`, res.hash);
                  return { hash: res.hash };
                },
              },
            })
          : undefined,
      onConfirm:
        session.kind === "smart-account"
          ? async () => {
              const res = await submitSessionContractCall(session, targetProtector, "activate_policy", [
                Address.fromString(session.address).toScVal(),
                encodedParams,
              ]);
              await registerAccountWithKeeper(session.address, "WebAuthn Vault");
              onTxSuccess(`Protection armed on-chain (Rule #${String(res.returnValue ?? "1")})`, res.hash);
            }
          : undefined,
    });
  };

  const handleTogglePause = () => {
    if (!session || !activeSa || !policy) return;
    const nextPaused = !policy.paused;
    const callArgs = [Address.fromString(activeSa).toScVal(), xdr.ScVal.scvBool(nextPaused)];
    onRequestPreview({
      title: nextPaused ? "Pause Auto-Protection" : "Resume Auto-Protection",
      contractId: targetPolicy,
      method: "set_paused",
      summaryLines: [
        nextPaused
          ? "Immediately pauses keeper auto-protection on your Smart Account"
          : "Re-enables keeper protection under your saved caps",
      ],
      bounds: ["Owner-only emergency toggle (`KyroosPolicy::set_paused`)"],
      worstCaseCost: "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify({ smart_account: activeSa, paused: nextPaused }, null, 2),
      estimateFee: () => estimateVaultCallFee(session, targetPolicy, "set_paused", callArgs),
      onConfirm: async () => {
        const res = await submitSessionContractCall(session, targetPolicy, "set_paused", callArgs);
        onTxSuccess(`Protection ${nextPaused ? "paused" : "resumed"}`, res.hash);
      },
    });
  };

  const handleRevoke = () => {
    if (!session || !activeSa || !policy) return;
    onRequestPreview({
      title: "Revoke Protection Rule",
      contractId: activeSa,
      method: "remove_context_rule",
      summaryLines: [`Removes Context Rule #${policy.ruleId} from your Smart Account`],
      bounds: ["Keepers can no longer invoke protect() after revocation"],
      worstCaseCost: "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify({ smart_account: activeSa, rule_id: policy.ruleId }, null, 2),
      onConfirm: async () => {
        const res = await uninstallShieldPolicy(session, policy.ruleId);
        onTxSuccess(`Revoked protection rule #${policy.ruleId}`, res.hash);
      },
    });
  };

  const handleLiveProbe = async () => {
    if (!activeSa) {
      setProbeMsg("Connect a Smart Account first to simulate protect().");
      return;
    }
    setProbeBusy(true);
    setProbeMsg("Running protect() simulation...");
    try {
      const res = await triggerKeeperProtectCheck(activeSa, false);
      if (res.executed && res.txHash) {
        setProbeMsg(`Confirmed on Testnet: ${res.txHash}`);
        onTxSuccess("Live protection executed", res.txHash);
      } else if (res.simulated) {
        setProbeMsg(
          res.refused
            ? "Simulated: Refused Stage 2 due to slippage guard."
            : `Simulated protect(): HF ${res.hfBefore7 ? formatFixed7(res.hfBefore7, 2) : "—"} -> ${res.hfAfter7 ? formatFixed7(res.hfAfter7, 2) : "—"}`,
        );
      } else {
        setProbeMsg(res.healthy ? "HealthyPosition (#1205): HF above trigger." : (res.error ?? "Simulation finished."));
      }
    } catch (err) {
      setProbeMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setProbeBusy(false);
    }
  };

  const handleRefreshSimulationOracles = async () => {
    setRefreshBusy(true);
    setRefreshMsg("Refreshing SimOracleA and SimOracleB on Testnet via keeper...");
    try {
      const resp = await fetch(`${KEEPER_URL}/api/simulation/refresh-oracles`, {
        method: "POST",
        headers: {
          ...(keeperTokenInput.trim() ? { authorization: `Bearer ${keeperTokenInput.trim()}` } : {}),
        },
      });
      const body = (await resp.json().catch(() => ({}))) as {
        error?: string;
        xlmPrice7?: string;
        txA?: string;
        txB?: string;
      };
      if (!resp.ok) {
        setRefreshMsg(
          resp.status === 401
            ? "Keeper returned 401 Unauthorized — enter KEEPER_API_TOKEN (printed/set on keeper) and retry."
            : `Refresh failed (${resp.status}): ${body.error ?? "Unknown error"}`,
        );
        return;
      }
      setRefreshMsg(`Refreshed simulation oracle ticks (XLM=${body.xlmPrice7}): A=${body.txA?.slice(0, 8)}… B=${body.txB?.slice(0, 8)}…`);
      onTxSuccess("Refreshed SimOracleA & SimOracleB ticks", body.txA);
      onRefreshLive();
    } catch (err) {
      setRefreshMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshBusy(false);
    }
  };

  const myEvents = useMemo(
    () => (activeAddr ? recentEvents.filter((e) => e.smartAccount === activeAddr) : recentEvents),
    [recentEvents, activeAddr],
  );

  const rescuedUsdTotal = useMemo(
    () =>
      myEvents
        .filter((e) => e.kind === "PROTECTED")
        .reduce(
          (acc, e) => acc + Number((e.stage1Repaid7 ?? 0n) + (e.stage2Repaid7 ?? 0n)) / 1e7,
          0,
        ),
    [myEvents],
  );

  const simulationGuardIsStale = Boolean(simulationGuardStatus && simulationGuardStatus.status !== "OK");

  return (
    <div className="space-y-5">
      {/* Card 1: Single-Flow Arm Protection (Real Blend Pool Default) */}
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Shield className="size-4 text-emerald-600 dark:text-emerald-400" />
                {t.wizardTitle} — {t.realBlendPoolLabel}
              </CardTitle>
              <CardDescription className="mt-1 text-xs text-muted-foreground">
                Single policy signature authorizing bounded risk-reduction for <code className="text-foreground">tokens.blendUsdc</code>.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="border-border bg-muted/50 text-[11px] text-muted-foreground">
                {t.feeTodoLabel}
              </Badge>
              {policy ? (
                <Badge
                  variant="outline"
                  className={
                    policy.paused
                      ? "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  }
                >
                  {policy.paused ? `Paused (#${policy.ruleId})` : `Armed (#${policy.ruleId})`}
                </Badge>
              ) : (
                <Badge variant="outline" className="text-muted-foreground">
                  Unarmed
                </Badge>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-400">
              {t.realBlendPoolLabel} ({t.skewedOracleLabel}) · Blend USDC
            </Badge>

            <div className="flex gap-1.5">
              <Button type="button" size="xs" variant="outline" onClick={() => applyPreset("chill")}>
                Chill 1.25→1.45
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={() => applyPreset("balanced")}>
                Balanced 1.15→1.30
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={() => applyPreset("tight")}>
                Tight 1.10→1.21
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4 tabular-nums">
            <div>
              <Label className="text-xs text-muted-foreground">{t.triggerLabel} HF</Label>
              <Input value={triggerHf} onChange={(e) => setTriggerHf(e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">{t.targetLabel} HF</Label>
              <Input value={targetHf} onChange={(e) => setTargetHf(e.target.value)} className="mt-1" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Max Cost Cap (bps)</Label>
              <Input value={maxCostBps} onChange={(e) => setMaxCostBps(e.target.value)} className="mt-1" disabled={!stage2Enabled} />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Daily Cap (USD)</Label>
              <Input value={dailyCapUsd} onChange={(e) => setDailyCapUsd(e.target.value)} className="mt-1" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2.5">
              <Switch checked={stage2Enabled} onCheckedChange={setStage2Enabled} id="stage2-toggle" />
              <label htmlFor="stage2-toggle" className="font-medium text-foreground">
                Allow Stage 2 Mode B unwind when Blend USDC buffer is exhausted
              </label>
            </div>
            <span className="text-muted-foreground">Cooldown: {cooldownLedgers} ledgers</span>
          </div>

          {errors.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>{errors[0]}</AlertDescription>
            </Alert>
          )}

          <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs">
            <div className="font-medium text-foreground">Decoded Smart Account Permission (previewed before signing):</div>
            <div className="mt-1 grid gap-1 font-mono text-[11px] text-muted-foreground sm:grid-cols-2">
              <span>Protector: {targetProtector.slice(0, 10)}…</span>
              <span>Pool: {targetPool.slice(0, 10)}…</span>
              <span>SwapAdapter: {targetAdapter.slice(0, 10)}…</span>
              <span>{t.keeperCostCapNote} No fee collection exists on chain.</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              className="bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950"
              disabled={!session || errors.length > 0}
              onClick={handleArmOnce}
            >
              <KeyRound className="size-4" />
              {policy ? "Update & Re-Sign Rule" : t.signOnceArmLabel}
            </Button>
            {policy && (
              <>
                <Button variant="outline" onClick={handleTogglePause} disabled={!session}>
                  {policy.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
                  {policy.paused ? "Resume" : "Pause"}
                </Button>
                <Button variant="outline" className="text-red-600 dark:text-red-400" onClick={handleRevoke} disabled={!session}>
                  <ShieldOff className="size-4" /> Revoke
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Card 2: Keeper Status, Penalty Avoided (Unavailable + Formula) & Action Log */}
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Radio className={`size-4 ${keeperOnline ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`} />
                {t.feedTitle}
              </CardTitle>
              <CardDescription className="mt-1 text-xs text-muted-foreground">
                Keeper status: {keeperOnline ? `Online (round ${keeperRoundMs}ms)` : "Offline (RPC direct fallback)"} ·{" "}
                {t.keeperCostCapNote}
              </CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={handleLiveProbe} disabled={probeBusy}>
              <Zap className="size-3.5" /> {probeBusy ? "Checking..." : "Test Live protect()"}
            </Button>
          </div>
          {probeMsg && (
            <div className="mt-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground">
              {probeMsg}
            </div>
          )}
        </CardHeader>

        <CardContent className="space-y-4 pt-5">
          <div className="grid gap-3 sm:grid-cols-3 tabular-nums">
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-[11px] text-muted-foreground">On-Chain Actions</div>
              <div className="mt-1 text-lg font-semibold text-foreground">{myEvents.length}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="text-[11px] text-muted-foreground">Total Debt Repaid</div>
              <div className="mt-1 text-lg font-semibold text-foreground">${rescuedUsdTotal.toFixed(2)}</div>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{t.estPenaltyAvoidedLabel}</span>
                <Badge variant="outline" className="text-[9px]">
                  UNAVAILABLE
                </Badge>
              </div>
              <div className="mt-1 text-lg font-semibold text-muted-foreground">{t.unavailable}</div>
              <div className="mt-1 space-y-0.5 text-[10px] leading-relaxed text-muted-foreground">
                <div>Formula: total_repaid_usd × pool_liquidation_discount</div>
                <div>
                  Inputs: total_repaid_usd=${rescuedUsdTotal.toFixed(2)}; pool_liquidation_discount={t.unavailable}{" "}
                  (not exposed by Blend pool config)
                </div>
              </div>
            </div>
          </div>

          {myEvents.length > 0 ? (
            <div className="space-y-2">
              {myEvents.slice(0, 12).map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3.5 py-2.5 text-xs tabular-nums"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {ev.kind}
                    </Badge>
                    <span className="font-mono text-muted-foreground">Ledger #{ev.ledger}</span>
                    {ev.stage1Repaid7 !== undefined && ev.stage1Repaid7 > 0n && (
                      <span className="text-foreground">Stage 1: ${formatFixed7(ev.stage1Repaid7, 2)}</span>
                    )}
                    {ev.stage2Repaid7 !== undefined && ev.stage2Repaid7 > 0n && (
                      <span className="text-foreground">Stage 2: ${formatFixed7(ev.stage2Repaid7, 2)}</span>
                    )}
                  </div>
                  {ev.txHash && (
                    <a
                      href={stellarExpertTxUrl(ev.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-emerald-600 hover:underline dark:text-emerald-400"
                    >
                      {ev.txHash.slice(0, 8)}… <ExternalLink className="size-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">
              {t.unavailable} — no recent protection actions recorded in lookback window
            </div>
          )}
        </CardContent>
      </Card>

      {/* Isolated Crash Lab (simulation): Simulation Pool, kUSDC, Stale Banner & Oracle Refresh */}
      <Collapsible open={showCrashLab} onOpenChange={setShowCrashLab}>
        <Card className="border-border bg-card">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold text-foreground hover:bg-muted/20"
            >
              <span className="flex items-center gap-2">
                <Flame className="size-4 text-emerald-600 dark:text-emerald-400" />
                Crash Lab (simulation) — Simulation Pool, kUSDC &amp; Scenarios (B, C, D, E, G)
              </span>
              {showCrashLab ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-4 border-t border-border p-4">
            {simulationGuardIsStale && (
              <Alert className="border-amber-500/40 bg-amber-500/10">
                <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400" />
                <AlertTitle className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  Simulation Guard Stale / Halted ({simulationGuardStatus?.status})
                </AlertTitle>
                <AlertDescription className="text-xs text-muted-foreground">
                  SimulationDualOracleGuard (XLM) is currently {simulationGuardStatus?.status}
                  {simulationGuardStatus?.ageSecs !== null && simulationGuardStatus?.ageSecs !== undefined
                    ? ` (age ${simulationGuardStatus.ageSecs}s)`
                    : ""}
                  . Use &ldquo;Refresh Simulation Oracle Prices&rdquo; below to seed fresh SimOracleA/B ticks on Testnet.
                </AlertDescription>
              </Alert>
            )}

            <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-foreground">
                    {t.simulationPoolLabel} &amp; kUSDC ({t.controlledPricesLabel})
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Isolated simulation environment only — real views above use Real Blend Pool + Blend USDC.
                  </div>
                </div>
                <Badge variant="outline" className="text-[10px]">
                  Simulation Guard: {simulationGuardStatus?.status ?? t.unavailable}
                </Badge>
              </div>

              <div className="grid gap-3 sm:grid-cols-4 text-xs tabular-nums">
                <div className="rounded-md border border-border bg-card p-2.5">
                  <div className="text-[10px] text-muted-foreground">Simulation Guard XLM</div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {simulationGuardStatus?.guardPrice14
                      ? `$${(Number(simulationGuardStatus.guardPrice14) / 1e14).toFixed(4)}`
                      : t.unavailable}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-card p-2.5">
                  <div className="text-[10px] text-muted-foreground">Simulation Pool Collateral</div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {simulationSnapshot ? `${formatFixed7(simulationSnapshot.collateralXlm7, 2)} XLM` : t.unavailable}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-card p-2.5">
                  <div className="text-[10px] text-muted-foreground">Simulation Debt (kUSDC)</div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {simulationSnapshot ? `${formatFixed7(simulationSnapshot.debtUsdc7, 2)} kUSDC` : t.unavailable}
                  </div>
                </div>
                <div className="rounded-md border border-border bg-card p-2.5">
                  <div className="text-[10px] text-muted-foreground">Vault kUSDC Balance</div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {kusdcBalance7 !== null ? `${formatFixed7(kusdcBalance7, 2)} kUSDC` : t.unavailable}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Input
                  value={keeperTokenInput}
                  onChange={(e) => setKeeperTokenInput(e.target.value)}
                  type="password"
                  placeholder="Keeper Bearer token (if set)"
                  className="h-8 max-w-xs text-xs"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={refreshBusy}
                  onClick={handleRefreshSimulationOracles}
                >
                  <RefreshCw className={`size-3.5 ${refreshBusy ? "animate-spin" : ""}`} />
                  Refresh Simulation Oracle Prices
                </Button>
              </div>
              {refreshMsg && <div className="text-[11px] text-muted-foreground">{refreshMsg}</div>}
            </div>

            <CrashLab t={t} session={session} onTxSuccess={onTxSuccess} />
          </CollapsibleContent>
        </Card>
      </Collapsible>

      <Collapsible open={showSpecs} onOpenChange={setShowSpecs}>
        <Card className="border-border bg-card">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold text-foreground hover:bg-muted/20"
            >
              <span>Deployed Testnet Contract Addresses</span>
              {showSpecs ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="border-t border-border p-4">
            <ContractRegistry />
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </div>
  );
}
