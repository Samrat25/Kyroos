import { useMemo, useState } from "react";
import { Address, xdr } from "@stellar/stellar-sdk";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flame,
  Pause,
  Play,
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
  simulateProtectPermissionlessClient,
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
import { exactAmount, parseFixed7 } from "./amount";
import { More, NextStep, Review, Row, useDesk } from "./Desk";
import type { TranslationDict } from "@/i18n";
import {
  buildVaultPreflightSteps,
  estimateVaultCallFee,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  registerAccountWithKeeper,
  stellarExpertTxUrl,
  submitSessionContractCall,
  uninstallShieldPolicy,
  type ActiveSession,
} from "@/wallet";
import { ContractRegistry } from "./ContractRegistry";
import { CrashLab } from "./CrashLab";
import type { TxPreviewSpec } from "./TxPreviewModal";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  realSnapshot: LiveTestnetSnapshot | null;
  simulationSnapshot: LiveTestnetSnapshot | null;
  simulationGuardStatus: SimulationGuardStatusSummary | null;
  kusdcBalance7: bigint | null;
  recentEvents: OnChainKyroosEvent[];
  keeperOnline: boolean;
  keeperMode: string;
  keeperRoundMs: number;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
  onRefreshLive: () => void;
  advanced?: boolean;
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
  keeperMode,
  keeperRoundMs,
  onSessionUpdated,
  onProgress: _onProgress,
  onRequestPreview,
  onTxSuccess,
  onRefreshLive, advanced,
}: Props) {
  const cfg = getTestnetConfig();
  const activeSa = getActiveSmartAccountAddress(session);
  const activeAddr = getActivePositionAddress(session);
  const {c, state, go, words} = useDesk();
  const [limits, setLimits] = useState(false);
  const [edits, setEdits] = useState<Record<string,string>>({});
  const edit = (key:string) => (value:string) => setEdits(prev => ({...prev,[key]:value}));
  const [showCrashLab, setShowCrashLab] = useState(false);
  const [showSpecs, setShowSpecs] = useState(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [keeperTokenInput, setKeeperTokenInput] = useState("");
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  const snapshot = realSnapshot;
  const current = activeSa && snapshot?.accountAddress === activeSa ? snapshot : null;
  const policy = current?.policyState ?? null;
  const ruleMatches = policy?.enabled && policy.ruleId === current?.protectorRuleId;

  const triggerHf = edits.trigger ?? (policy ? exactAmount(policy.triggerHf7) : "1.15");
  const targetHf = edits.target ?? (policy ? exactAmount(policy.targetHf7) : "1.30");
  const maxCostBps = edits.cost ?? (policy ? String(policy.maxCostBps) : "200");
  const dailyCapUsd = edits.daily ?? (policy ? exactAmount(policy.dailyCap) : "");
  const maxPerAction = edits.max ?? (policy ? exactAmount(policy.maxRepayPerAction) : "");
  const cooldownLedgers = edits.wait ?? (policy ? String(policy.cooldownLedgers) : "12");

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
      maxCostBps: /^\d+$/.test(maxCostBps.trim()) ? BigInt(maxCostBps.trim()) : 0n,
      maxRepayPerAction7: parseFixed7(maxPerAction),
      dailyCap7: parseFixed7(dailyCapUsd),
      cooldownLedgers: /^\d{1,9}$/.test(cooldownLedgers) ? Number(cooldownLedgers) : 0,
    }),
    [activeSa, targetProtector, triggerHf, targetHf, maxCostBps, dailyCapUsd, maxPerAction, cooldownLedgers],
  );

  const errors = useMemo(() => validatePolicyDraft(draft), [draft]);

  const timingError = errors.find(e=>e.startsWith("Trigger HF") || e.startsWith("Target HF"));
  const capError = state.waiting ? c.read : !maxPerAction || !dailyCapUsd ? "Enter both USDC limits before reviewing the rule." : errors[0];

  const handleArmOnce = () => {
    if (!session || state.waiting || errors.length > 0) return;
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
        ...(!activeSa ? ["This first creates a smart account. Existing wallet loans remain outside the rule."] : []),
        `Trigger HF ${triggerHf} → target HF ${targetHf}. Wait ${cooldownLedgers} ledgers between actions.`,
        `Use USDC first. Stage 2 may sell XLM collateral within the ${maxCostBps} bps cost limit.`,
        `Repayment limits: ${maxPerAction.trim()} USDC per action, ${dailyCapUsd.trim()} USDC per day`,
        `The protector ${targetProtector.slice(0, 6)}… receives limited permission to repay debt.`,
        `${t.feeStatusLabel} · ${t.keeperCostCapNote}`,
      ],
      bounds: [
        "Tokens can only move between your Smart Account, Blend V2 Pool, and SwapAdapter",
        "Dual-Oracle guard must pass before any keeper protect() call succeeds",
        "You keep sole Pause and Revoke control at all times",
      ],
      worstCaseCost: "Stellar network fees apply",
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
                label: t.signOnceArmLabel,
                detail: `Install Policy Rule (${triggerHf} -> ${targetHf})`,
                buttonText: "Confirm Policy (Wallet Popup)",
                run: async (readySession, vaultId) => {
                  const res = await submitSessionContractCall(readySession, targetProtector, "activate_policy", [
                    Address.fromString(vaultId).toScVal(),
                    encodedParams,
                  ]);
                  const warning = await registerAccountWithKeeper(vaultId, `Wallet Vault (${readySession.address.slice(0, 6)})`);
                  setEdits({}); setLimits(false);
                  onTxSuccess("Rule signed. "+(warning ?? "Check keeper status in Protection."), res.hash);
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
              const warning = await registerAccountWithKeeper(session.address, "WebAuthn Vault");
              setEdits({}); setLimits(false);
              onTxSuccess("Rule signed. "+(warning ?? "Check keeper status in Protection."), res.hash);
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
      worstCaseCost: "Stellar network fees apply",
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
      worstCaseCost: "Stellar network fees apply",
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
      const res = await simulateProtectPermissionlessClient({ smartAccount: activeSa });
      if (res.simulated) {
        setProbeMsg(
          res.refused
            ? "Simulated: Refused Stage 2 due to slippage guard."
            : `Simulated protect(): HF ${res.hfBefore7 !== undefined ? formatFixed7(res.hfBefore7, 2) : "—"} -> ${res.hfAfter7 !== undefined ? formatFixed7(res.hfAfter7, 2) : "—"}`,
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
            ? "Keeper returned 401 Unauthorized. Enter your configured keeper token and retry."
            : `Refresh failed (${resp.status}): ${body.error ?? "Unknown error"}`,
        );
        return;
      }
      setRefreshMsg(`Refreshed simulation oracle ticks (XLM=${body.xlmPrice7}): A=${body.txA?.slice(0, 8)}… B=${body.txB?.slice(0, 8)}…`);
      if (!body.txA || !body.txB) { setRefreshMsg("Missing simulation receipts. Check diagnostics."); return; }
      onTxSuccess("Simulation oracle A refreshed", body.txA);
      onTxSuccess("Simulation oracle B refreshed", body.txB);
      onRefreshLive();
    } catch (err) {
      setRefreshMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setKeeperTokenInput("");
      setRefreshBusy(false);
    }
  };

  const myEvents = useMemo(
    () => (activeAddr ? recentEvents.filter((e) => e.smartAccount === activeAddr) : []),
    [recentEvents, activeAddr],
  );

  const repaid7 = myEvents.filter(e=>e.kind === "PROTECTED")
    .reduce((sum,e)=>sum+(e.stage1Repaid7 ?? 0n)+(e.stage2Repaid7 ?? 0n),0n);
  const simulationGuardIsStale = Boolean(simulationGuardStatus && simulationGuardStatus.status !== "OK");

  return (
    <div className="dash-stack">
      {!advanced && <>
      <div className="dash-grid">
        <section className="dash-card">
          <div className="dash-tabs" role="group" aria-label="Rule setup">
            <button aria-pressed={!limits} onClick={()=>setLimits(false)}>1. {words.timing}</button>
            <button aria-pressed={limits} onClick={()=>setLimits(true)} disabled={!!timingError}>2. {words.limits}</button>
          </div>
          {!limits ? <>
            <h2>{words.when}</h2>
            <p className="dash-note">{words.choose}</p>
            <div className="dash-presets">
              {([[words.early,"1.25","1.45"],[words.balanced,"1.15","1.30"],[words.late,"1.10","1.21"]] as const).map(([name,start,end])=>
                <button key={name} aria-pressed={parseFixed7(triggerHf)===parseFixed7(start) && parseFixed7(targetHf)===parseFixed7(end)}
                  onClick={()=>setEdits(prev=>({...prev,trigger:start,target:end}))}>
                  {name}<small>{start} → {end}</small>
                </button>)}
            </div>
            <div className="dash-pair">
              <label className="dash-field">{t.triggerLabel} · {t.healthFactorSub}
                <input id="trigger" inputMode="decimal" value={triggerHf} onChange={e=>edit("trigger")(e.target.value)}/>
              </label>
              <label className="dash-field">{t.targetLabel} · {t.healthFactorSub}
                <input id="target" inputMode="decimal" value={targetHf} onChange={e=>edit("target")(e.target.value)}/>
              </label>
            </div>
            {timingError && <p role="alert" className="dash-warning">{timingError}</p>}
            <button className="dash-pill dash-submit" disabled={!!timingError} onClick={()=>setLimits(true)}>{words.setLimits} →</button>
          </> : <>
            <h2>{words.howMuch}</h2>
            <p className="dash-note">{words.maxima}</p>
            <div className="dash-pair">
              <label className="dash-field">{words.once} (USDC)
                <input id="per-action" inputMode="decimal" placeholder="0.00" value={maxPerAction} onChange={e=>edit("max")(e.target.value)}/>
              </label>
              <label className="dash-field">{words.day} (USDC)
                <input id="daily" inputMode="decimal" placeholder="0.00" value={dailyCapUsd} onChange={e=>edit("daily")(e.target.value)}/>
              </label>
              <label className="dash-field">{words.cost}
                <input id="cost" inputMode="numeric" value={maxCostBps} onChange={e=>edit("cost")(e.target.value)}/>
              </label>
              <label className="dash-field">{words.wait}
                <input id="cooldown" inputMode="numeric" value={cooldownLedgers} onChange={e=>edit("wait")(e.target.value)}/>
              </label>
            </div>
            <p className="dash-note">{words.ledger}</p>
            <Row label={t.triggerLabel+" → "+t.targetLabel}>{triggerHf} → {targetHf}</Row>
            <p className="dash-warning">{c.risk} A cost cap cannot disable collateral sales.</p>
            {session && !activeSa && <p className="dash-warning">You’ll first be asked to create a smart account. A rule will not protect loans in your wallet.</p>}
            <Review label={policy ? "Rule changes" : "Protection rule"} issue={capError} run={handleArmOnce}/>
          </>}
        </section>
        <aside className="dash-card">
          <div className="dash-head"><h2>{policy ? "Signed rule" : "How repayment works"}</h2><Shield size={22}/></div>
          {policy ? <>
            <div>
              <Row label="Rule status">{policy.paused ? "Paused" : ruleMatches ? "Signed" : "Check rule"}</Row>
              <Row label="Trigger → target">{exactAmount(policy.triggerHf7)} → {exactAmount(policy.targetHf7)}</Row>
              <Row label="Per repayment">{exactAmount(policy.maxRepayPerAction)} USDC</Row>
              <Row label="Per day">{exactAmount(policy.dailyCap)} USDC</Row>
              <Row label="Cost cap">{String(policy.maxCostBps)} bps</Row>
              <Row label="Wait">{policy.cooldownLedgers} ledgers</Row>
            </div>
            <div className="dash-actions">
              <button className="dash-link" onClick={handleTogglePause}>{policy.paused ? <Play size={15}/> : <Pause size={15}/>}{policy.paused ? "Resume" : "Pause"}</button>
              <button className="dash-link" onClick={handleRevoke}><ShieldOff size={15}/>Revoke</button>
            </div>
          </> : <>
            <ol className="dash-list">
              <li><strong>Check both prices</strong><p>Missing, stale or conflicting feeds stop repayment.</p></li>
              <li><strong>Use your USDC reserve</strong><p>{timingError ? "Choose a valid trigger and target." : "At "+triggerHf+", Clutch can repay toward a health factor of "+targetHf+"."}</p></li>
              <li><strong>Sell collateral only if needed</strong><p>If USDC runs short, Clutch may sell XLM within your signed limits.</p></li>
            </ol>
          </>}
          {state.pricesBlocked && <button className="dash-link" onClick={()=>go("oracle")}>{c.prices} →</button>}
          <p className="dash-note">{t.feeStatusLabel}. {t.keeperCostCapNote} A signed rule alone cannot guarantee repayment.</p>
          {activeSa && <Row label="Keeper">{keeperOnline ? keeperMode : "Offline"}</Row>}
          <NextStep view="guard"/>
          <More title="Contract permissions">
            <p>{t.vaultOwnerStatement}</p>
            <Row label="Protector">{targetProtector.slice(0,10)}…</Row>
            <Row label="Blend pool">{targetPool.slice(0,10)}…</Row>
            <Row label="Swap adapter">{targetAdapter.slice(0,10)}…</Row>
          </More>
        </aside>
      </div>
      {activeSa && <Card>
        <CardHeader>
          <div className="dash-head">
            <CardTitle>{t.feedTitle}</CardTitle>
            <Button variant="outline" onClick={handleLiveProbe} disabled={probeBusy}>
              <Zap size={15}/>{probeBusy ? "Checking…" : "Preview repayment (read-only)"}
            </Button>
          </div>
          <CardDescription>{keeperOnline ? keeperMode+" · "+keeperRoundMs+" ms" : "Keeper offline"}. Previews use Stellar Testnet.</CardDescription>
          {probeMsg && <p className="dash-note">{probeMsg}</p>}
        </CardHeader>
        <CardContent>
          {myEvents.length > 0 && <>
            <Row label="Repaid in recent actions">{formatFixed7(repaid7,2)} USDC</Row>
            <More title={t.estPenaltyAvoidedLabel}>Unavailable. The pool does not expose the discount needed to calculate total_repaid_usd × pool_liquidation_discount.</More>
          </>}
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
      </Card>}

      </>}
      {advanced && <>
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
                  Simulation price check Stale / Halted ({simulationGuardStatus?.status})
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
                  Simulation price check: {simulationGuardStatus?.status ?? t.unavailable}
                </Badge>
              </div>

              <div className="grid gap-3 sm:grid-cols-4 text-xs tabular-nums">
                <div className="rounded-md border border-border bg-card p-2.5">
                  <div className="text-[10px] text-muted-foreground">Simulation price check XLM</div>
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

            <CrashLab t={t} session={session} />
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
      </>}
    </div>
  );
}
