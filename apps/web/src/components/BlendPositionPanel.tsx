import { blocksLendingAction } from "./oracleStatus";
import { useMemo, useState } from "react";
import { Address } from "@stellar/stellar-sdk";
import { MarketChart } from "./MarketChart";
import { panels } from "./panels";
import { ExternalLink } from "lucide-react";
import { defaultLendTab, parseFixed7 } from "./amount";
import { AmountField, More, NextStep, Review, Row, useDesk } from "./Desk";
import {
  computeHealthFactor7,
  encodeBlendRequests,
  formatFixed7,
  getTestnetConfig,
  previewAction,
  previewLoan,
  type BlendRequestInput,
  type LiveTestnetSnapshot,
  type OracleHistorySnapshot,
  type PreviewRule,
  type PricePair,
  type RuleStatus,
} from "@kyroos/sdk";
import type { TranslationDict } from "@/i18n";
import {
  buildVaultPreflightSteps,
  estimateVaultCallFee,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  stellarExpertTxUrl,
  submitSessionContractCall,
  type ActiveSession,
} from "@/wallet";
import type { TxPreviewSpec } from "./TxPreviewModal";

function resolveDefaultMinBorrowHf(): string {
  const raw = String((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_MIN_BORROW_HF ?? "1.25").trim();
  const parsed = parseFixed7(raw);
  if (parsed >= 10_500_000n && parsed <= 20_000_000n) {
    return formatBorrowInput7(parsed);
  }
  return "1.25";
}

function formatBorrowInput7(amount7: bigint): string {
  if (amount7 <= 0n) return "0";
  const whole = amount7 / 10_000_000n;
  const cents = (amount7 % 10_000_000n) / 100_000n;
  return cents === 0n ? whole.toString() : `${whole}.${cents.toString().padStart(2, "0")}`;
}

function computeMaxAdditionalBorrow7(snapshot: LiveTestnetSnapshot, addCol7: bigint, targetHf7: bigint): bigint {
  const xlmP = snapshot.xlmPrice.pMin14;
  const usdcP = snapshot.usdcPrice.pMax14;
  if (xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) return 0n;
  const totalCol7 = snapshot.collateralXlm7 + addCol7;
  const num = totalCol7 * xlmP * snapshot.xlmReserve.cFactor7 * snapshot.usdcReserve.lFactor7;
  const den = usdcP * 10_000_000n * targetHf7;
  if (den <= 0n) return 0n;
  const maxTotalDebt7 = num / den;
  const additional7 = maxTotalDebt7 > snapshot.debtUsdc7 ? maxTotalDebt7 - snapshot.debtUsdc7 : 0n;
  return (additional7 / 100_000n) * 100_000n;
}

type LendTab = "supply" | "borrow" | "repay" | "withdraw";

interface Props {
  history?: OracleHistorySnapshot | null;
  loading?: boolean;
  activity?: React.ReactNode;
  t: TranslationDict;
  session: ActiveSession;
  inspect?: string | null;
  realSnapshot: LiveTestnetSnapshot | null;
  ruleStatus?: RuleStatus | null;
  poolComparison?: PricePair | null;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function BlendPositionPanel({
  history=null, loading=false, activity,
  t,
  session,
  inspect = null,
  realSnapshot,
  ruleStatus = null,
  poolComparison = null,
  onSessionUpdated,
  onProgress: _onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const targetAddr = getActivePositionAddress(session);
  const activeSa = getActiveSmartAccountAddress(session);

  const {words, c, go, locale} = useDesk();
  const [detail,setDetail]=useState<"position"|"activity">("position");
  const position = session ? activeSa : inspect;
  const snapshot = position && realSnapshot?.accountAddress === position ? realSnapshot : null;
  const [selected, setTab] = useState<LendTab | null>(null);
  const tab = selected ?? defaultLendTab(snapshot?.collateralXlm7, snapshot?.debtUsdc7);
  const [supplyXlm, setSupplyXlm] = useState("");
  const [borrowAmt, setBorrowAmt] = useState("");
  const [repayAmt, setRepayAmt] = useState("");
  const [withdrawXlm, setWithdrawXlm] = useState("");
  const [minBorrowHfInput, setMinBorrowHfInput] = useState<string>(() => resolveDefaultMinBorrowHf());
  const [previewReserveOnly, setPreviewReserveOnly] = useState<boolean | null>(null);
  const [previewMinUsdc, setPreviewMinUsdc] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<{ action: LendTab; label: string; hash: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const targetPoolId = cfg.blendV2.pool;
  const debtAssetId = cfg.tokens.blendUsdc;
  const debtTicker = "USDC";

  const parsedMinHf7 = parseFixed7(minBorrowHfInput);
  const minInitialHf7 =
    parsedMinHf7 >= 10_500_000n && parsedMinHf7 <= 20_000_000n ? parsedMinHf7 : 12_500_000n;
  const addCol7 = tab === "supply" ? parseFixed7(supplyXlm) : 0n;
  const subCol7 = tab === "withdraw" ? parseFixed7(withdrawXlm) : 0n;
  const addDebt7 = tab === "borrow" ? parseFixed7(borrowAmt) : 0n;
  const subDebt7 = tab === "repay" ? parseFixed7(repayAmt) : 0n;

  const projectedHf7 = useMemo(() => {
    if (!snapshot || snapshot.oracleStatus !== "OK") return null;
    const totalCol7 =
      snapshot.collateralXlm7 + addCol7 > subCol7 ? snapshot.collateralXlm7 + addCol7 - subCol7 : 0n;
    const totalDebt7 =
      snapshot.debtUsdc7 + addDebt7 > subDebt7 ? snapshot.debtUsdc7 + addDebt7 - subDebt7 : 0n;
    if (totalDebt7 <= 0n) return null;
    const xlmP = snapshot.xlmPrice.pMin14;
    const usdcP = snapshot.usdcPrice.pMax14;
    if (xlmP === null || usdcP === null || xlmP <= 0n || usdcP <= 0n) return null;
    return computeHealthFactor7(
      totalCol7,
      xlmP,
      snapshot.xlmReserve.cFactor7,
      totalDebt7,
      usdcP,
      snapshot.usdcReserve.lFactor7,
    );
  }, [snapshot, addCol7, subCol7, addDebt7, subDebt7]);

  const noDebtAfter = snapshot !== null && snapshot.debtUsdc7 + addDebt7 <= subDebt7;
  const actionBlocked = blocksLendingAction(tab, snapshot?.debtUsdc7, projectedHf7 !== null);
  const borrowBelowCap =
    (tab === "borrow" && addDebt7 > 0n && projectedHf7 !== null && projectedHf7 < minInitialHf7) ||
    (tab === "withdraw" && snapshot !== null && snapshot.debtUsdc7 > 0n && projectedHf7 !== null && projectedHf7 < minInitialHf7);

  const recommendedBorrow7 = useMemo(
    () => (snapshot?.oracleStatus === "OK" ? computeMaxAdditionalBorrow7(snapshot, 0n, 15_000_000n) : null),
    [snapshot],
  );
  const maxBorrow7 = useMemo(
    () => (snapshot?.oracleStatus === "OK" ? computeMaxAdditionalBorrow7(snapshot, 0n, minInitialHf7) : null),
    [snapshot, minInitialHf7],
  );

  const inputs = {
    supply: [supplyXlm,setSupplyXlm,"XLM","lend-supply-xlm",words.supplyHint],
    borrow: [borrowAmt,setBorrowAmt,"USDC","lend-borrow-amt",words.borrowHint],
    repay: [repayAmt,setRepayAmt,"USDC","lend-repay-amt",words.repayHint],
    withdraw: [withdrawXlm,setWithdrawXlm,"XLM","lend-withdraw-xlm",words.withdrawHint],
  } as const;
  const [amount, setAmount, symbol, field, explanation] = inputs[tab];
  const entered = parseFixed7(amount);

  const effectiveReserveOnly = previewReserveOnly ?? snapshot?.policyState?.reserveOnly ?? true;
  const effectiveMinUsdc7 = effectiveReserveOnly
    ? previewMinUsdc !== null
      ? parseFixed7(previewMinUsdc)
      : (snapshot?.policyState?.minUsdcBalance ?? 0n)
    : 0n;

  const actionPreview = useMemo(() => {
    if (!snapshot || snapshot.collateralShares7 == null || snapshot.debtShares7 == null || snapshot.otherAssets) {
      return null;
    }
    try {
      const loan = previewLoan(snapshot, poolComparison);
      const basePolicy = snapshot.policyState;
      const rule: PreviewRule | null = basePolicy
        ? {
            minUsdcBalance: effectiveMinUsdc7,
            reserveOnly: effectiveReserveOnly,
            maxRepayPerAction: basePolicy.maxRepayPerAction,
            dailyCap: basePolicy.dailyCap,
            dailyRepaid: basePolicy.dailyRepaid,
            windowStartLedger: basePolicy.windowStartLedger,
            lastActionLedger: basePolicy.lastActionLedger,
            cooldownLedgers: basePolicy.cooldownLedgers,
            triggerHf7: basePolicy.triggerHf7,
            enabled: basePolicy.enabled,
            paused: basePolicy.paused,
          }
        : null;
      return previewAction(loan, rule, tab, entered);
    } catch {
      return null;
    }
  }, [snapshot, poolComparison, effectiveMinUsdc7, effectiveReserveOnly, tab, entered]);

  const checkHealth = tab === "borrow" || (tab === "withdraw" && !!snapshot?.debtUsdc7);
  const issue = amount && !entered ? "Use a positive amount with up to seven decimal places."
    : !session ? null
    : tab !== "supply" && !activeSa ? "Supply XLM to your smart account’s Blend position first."
    : activeSa && !snapshot ? c.read
    : tab === "borrow" && !snapshot?.collateralXlm7 ? "Supply XLM before borrowing USDC."
    : tab === "repay" && !snapshot?.debtUsdc7 ? "There is no debt to repay."
    : tab === "withdraw" && !snapshot?.collateralXlm7 ? "There is no XLM collateral to withdraw."
    : !entered ? "Enter an amount to continue."
    : tab === "supply" && session.kind === "smart-account" && snapshot && entered > snapshot.walletXlmBalance7 ? "This exceeds your available XLM."
    : tab === "withdraw" && snapshot && entered > snapshot.collateralXlm7 ? "This exceeds your supplied XLM."
    : tab === "repay" && snapshot && entered > snapshot.debtUsdc7 ? "This exceeds your debt."
    : tab === "repay" && snapshot && entered > snapshot.walletUsdcBalance7 ? "Add USDC in Vault before repaying this amount."
    : checkHealth && parsedMinHf7 !== minInitialHf7 ? "Set the minimum health factor between 1.05 and 2.00."
    : actionBlocked
      ? snapshot?.oracleStatus === "HALT_STALE"
        ? "Oracle feed is stale on Testnet — borrow paused until feeds refresh. You can still supply or repay."
        : "Waiting for valid prices. You can still supply or repay."
    : borrowBelowCap ? "This would put your loan below your minimum health factor. Try a smaller amount."
    : null;

  const submitBlendAction = () => {
    if (inspect || !session || !targetAddr || issue || !entered) return;
    setErrorMsg(null);
    if (actionBlocked) {
      setErrorMsg("Action blocked. A validated health factor is unavailable.");
      return;
    }
    if (borrowBelowCap && projectedHf7 !== null) {
      setErrorMsg(
        `Blocked: Projected Health Factor (${formatFixed7(projectedHf7, 2)}) is below ${formatFixed7(minInitialHf7, 2)} cap.`,
      );
      return;
    }

    const reqs: BlendRequestInput[] = [];
    let actionLabel = "";
    let requiredXlm7 = 0n;

    if (tab === "supply") {
      const amt7 = parseFixed7(supplyXlm);
      if (amt7 <= 0n) return;
      reqs.push({ address: cfg.tokens.xlmSac, amount7: amt7, requestType: 2 });
      actionLabel = `Supply ${supplyXlm} XLM to ${t.realBlendPoolLabel}`;
      requiredXlm7 = amt7;
    } else if (tab === "borrow") {
      const amt7 = parseFixed7(borrowAmt);
      if (amt7 <= 0n) return;
      reqs.push({ address: debtAssetId, amount7: amt7, requestType: 4 });
      actionLabel = `Borrow ${borrowAmt} Blend ${debtTicker}`;
    } else if (tab === "repay") {
      const amt7 = parseFixed7(repayAmt);
      if (amt7 <= 0n) return;
      reqs.push({ address: debtAssetId, amount7: amt7, requestType: 5 });
      actionLabel = `Repay ${repayAmt} Blend ${debtTicker}`;
    } else {
      const amt7 = parseFixed7(withdrawXlm);
      if (amt7 <= 0n) return;
      reqs.push({ address: cfg.tokens.xlmSac, amount7: amt7, requestType: 3 });
      actionLabel = `Withdraw ${withdrawXlm} XLM from ${t.realBlendPoolLabel}`;
    }

    onRequestPreview({
      title: actionLabel,
      contractId: targetPoolId,
      method: "submit",
      summaryLines: [
        actionLabel,
        ...(!activeSa ? ["First, activate a smart account. Existing wallet loans stay separate."] : []),
        `Pool contract: ${targetPoolId.slice(0, 8)}… (${t.realBlendPoolLabel})`,
        projectedHf7 !== null ? `Projected Health Factor: ${formatFixed7(projectedHf7, 2)}` : noDebtAfter ? "Zero remaining debt" : t.unavailable,
      ],
      bounds: ["Non-custodial pool.submit(account, account, account, requests) — Kyroos is a protection layer, not a lender"],
      worstCaseCost: requiredXlm7 > 0n ? supplyXlm+" XLM plus network fees" : "Stellar network fees apply",
      rawArgsJson: JSON.stringify(
        { pool: targetPoolId, account: activeSa ?? "(new smart account)", requests: reqs.map((r) => ({ ...r, amount7: r.amount7.toString() })) },
        null,
        2,
      ),
      estimateFee: activeSa
        ? () => {
            const v = Address.fromString(activeSa).toScVal();
            return estimateVaultCallFee(session, targetPoolId, "submit", [v, v, v, encodeBlendRequests(reqs)]);
          }
        : undefined,
      steps:
        session.kind === "external"
          ? buildVaultPreflightSteps({
              session,
              requiredXlm7,
              currentVaultXlm7: snapshot?.walletXlmBalance7 ?? 0n,
              onSessionUpdated,
              finalStep: {
                id: `blend-${tab}`,
                label: actionLabel,
                detail: targetPoolId,
                buttonText: `Confirm ${tab.toUpperCase()} (Wallet Popup)`,
                run: async (readySession, vaultId) => {
                  const v = Address.fromString(vaultId).toScVal();
                  const res = await submitSessionContractCall(readySession, targetPoolId, "submit", [
                    v,
                    v,
                    v,
                    encodeBlendRequests(reqs),
                  ]);
                  setLastTx({ action:tab, label: actionLabel, hash: res.hash });
                  setAmount(""); setTab(null);
                  onTxSuccess(actionLabel, res.hash);
                  return { hash: res.hash };
                },
              },
            })
          : undefined,
      onConfirm:
        session.kind === "smart-account"
          ? async () => {
              const v = Address.fromString(targetAddr).toScVal();
              const res = await submitSessionContractCall(session, targetPoolId, "submit", [
                v,
                v,
                v,
                encodeBlendRequests(reqs),
              ]);
              setLastTx({ action:tab, label: actionLabel, hash: res.hash });
              setAmount(""); setTab(null);
              onTxSuccess(actionLabel, res.hash);
            }
          : undefined,
    });
  };

  const health = !snapshot ? "—" : !snapshot.debtUsdc7 ? "No debt" :
    snapshot.oracleStatus === "OK" && snapshot.hf7 !== null ? formatFixed7(snapshot.hf7, 2) : t.unavailable;
  return <div className="market-workspace">
    <MarketChart history={history} market={realSnapshot} loading={loading}/>
    <section className="dash-card loan-ticket">
      {inspect && <div role="status" className="dash-note" style={{overflowWrap:"anywhere"}}>
        <strong>Read-only · Stellar Testnet</strong><br/>{inspect}
        {!snapshot && <p>Waiting for live position data.</p>}
      </div>}
      {lastTx && <div role="status" className="dash-stack">
        <a className="dash-link" target="_blank" rel="noreferrer" href={stellarExpertTxUrl(lastTx.hash)}>✓ {lastTx.label}<ExternalLink size={14}/></a>
        {lastTx.action === "borrow" && <button className="dash-forward" onClick={()=>go("vault")}>
          {t.tabVault} · {c.saved} →</button>}
        {lastTx.action === "supply" && <p className="dash-note">Collateral supplied. You can now check your borrowing limit.</p>}
      </div>}
      <div className="dash-tabs" role="group" aria-label={t.tabLend}>
        {(["supply","borrow","repay","withdraw"] as const).map(item =>
          <button key={item} aria-pressed={tab === item} onClick={()=>{ setTab(item); setErrorMsg(null); }}>{words[item]}</button>)}
      </div>
      <h2>{words[tab]} {symbol}</h2>
      <p className="dash-note">{explanation}</p>
      {session && !activeSa && <p className="dash-warning">Your first supply includes smart account setup. Existing wallet positions stay separate.</p>}
      <AmountField key={field} id={field} value={amount} set={v=>{setTab(tab);setAmount(v);setErrorMsg(null);}} symbol={symbol}/>
      {tab === "borrow" && recommendedBorrow7 !== null && maxBorrow7 !== null && maxBorrow7 > 0n &&
        <div className="dash-actions">
          {recommendedBorrow7 > 0n && recommendedBorrow7 < maxBorrow7 && <button onClick={()=>{setTab(tab);setBorrowAmt(formatBorrowInput7(recommendedBorrow7));}}>
            At 1.50 health · {formatFixed7(recommendedBorrow7,2)} USDC</button>}
          <button onClick={()=>{setTab(tab);setBorrowAmt(formatBorrowInput7(maxBorrow7));}}>Limit · {formatFixed7(maxBorrow7,2)} USDC</button>
        </div>}
      {checkHealth && <More title="Minimum health after this action">
        <label className="dash-field">Health factor (1.05 to 2.00)
          <input id="min-borrow-hf-cap" inputMode="decimal" value={minBorrowHfInput} onChange={e=>setMinBorrowHfInput(e.target.value)}/>
        </label>
      </More>}
      {snapshot && !!entered && <Row label="Health after this action">{noDebtAfter ? "No debt" : projectedHf7 !== null ? formatFixed7(projectedHf7,2) : t.unavailable}</Row>}
      {snapshot && actionPreview && (
        <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-1">
          <div className="font-semibold text-foreground">Preview after this {tab} (read-only)</div>
          <Row label="Debt after action">{formatFixed7(actionPreview.debtUsdc7, 2)} USDC</Row>
          <Row label="USDC left in Smart Account">{formatFixed7(actionPreview.walletUsdcBalance7, 2)} USDC</Row>
          <Row label="Rule can still spend">
            {actionPreview.spendable7 !== null ? `${formatFixed7(actionPreview.spendable7, 2)} USDC` : "Sign a rule in Protection"}
          </Row>
          <Row label="Health (Kyroos Guard)">
            {actionPreview.debtUsdc7 === 0n
              ? "No debt"
              : actionPreview.guardHf7 !== null
                ? formatFixed7(actionPreview.guardHf7, 2)
                : t.unavailable}
          </Row>
          <Row label="Health (Blend test oracle, display only)">
            {actionPreview.debtUsdc7 === 0n
              ? "No debt"
              : actionPreview.poolHf7 !== null
                ? formatFixed7(actionPreview.poolHf7, 2)
                : t.unavailable}
          </Row>
          <Row label="Rule stop reason">{actionPreview.reason ?? "No rule signed"}</Row>
        </div>
      )}
      <More title="Rule preview settings (min USDC &amp; reserve-only)">
        <div className="dash-pair">
          <label className="dash-field">
            <span>Reserve-only (no XLM sales)</span>
            <input
              id="preview-reserve-only"
              type="checkbox"
              checked={effectiveReserveOnly}
              onChange={(e) => {
                const next = e.target.checked;
                setPreviewReserveOnly(next);
                if (!next) setPreviewMinUsdc("0");
              }}
            />
          </label>
          <label className="dash-field">Minimum USDC balance
            <input
              id="preview-min-usdc"
              inputMode="decimal"
              placeholder="0.00"
              disabled={!effectiveReserveOnly}
              value={
                effectiveReserveOnly
                  ? (previewMinUsdc ?? (snapshot?.policyState ? formatFixed7(snapshot.policyState.minUsdcBalance, 2) : "0"))
                  : "0"
              }
              onChange={(e) => setPreviewMinUsdc(e.target.value)}
            />
          </label>
        </div>
        <p className="dash-note">Changing these values updates the preview above only. Sign changes in Protection.</p>
      </More>
      {errorMsg && <p className="dash-warning">{errorMsg}</p>}
      {inspect ? <p className="dash-note">Preview only. Signing is disabled for this address.</p>
        : <Review label={words[tab]+" "+symbol} issue={issue} run={submitBlendAction}/>}
      {!inspect && <div className="ticket-info">
        {snapshot && <Row label={t.healthFactorSub}>{health}</Row>}
        {snapshot && <Row label={c.saved}>{formatFixed7(snapshot.walletUsdcBalance7,2)} USDC</Row>}
        {!session ? <button className="dash-forward" onClick={()=>go("setup")}>{c.setup} <ExternalLink size={15}/></button> : <p className="dash-note">{effectiveReserveOnly ? c.riskReserveOnly : c.risk}</p>}
        <NextStep view="lend"/>
      </div>}
    </section>
    <aside className="position-ledger">
      <div className="position-tabs">
        <button aria-pressed={detail==="position"} onClick={()=>setDetail("position")}>{words.position}</button>
        {activity && <button aria-pressed={detail==="activity"} onClick={()=>setDetail("activity")}>{panels[locale].activity}</button>}
        <button onClick={()=>go("vault")}>{panels[locale].vault}</button>
        <button onClick={()=>go("guard")}>{panels[locale].guard}</button>
        <button onClick={()=>go("portfolio")}>{t.tabPortfolio} ↗</button>
      </div>
      {detail==="activity" ? activity : <div className="position-content">
      {snapshot ? <div className="position-values">
        <Row label={words.collateral}><span data-truth="collateral">{formatFixed7(snapshot.collateralXlm7,7)}</span> XLM</Row>
        <Row label={c.debt}><span data-truth="debt">{formatFixed7(snapshot.debtUsdc7,7)}</span> USDC</Row>
        <Row label={t.healthFactorSub}>{health}</Row>
        <Row label={c.saved}>{formatFixed7(snapshot.walletUsdcBalance7,2)} USDC</Row>
        {ruleStatus && (
          <>
            <Row label="Rule spendable now">{formatFixed7(ruleStatus.spendable7, 2)} USDC</Row>
            <Row label="Live stop reason">{ruleStatus.reason}</Row>
          </>
        )}
      </div> : <ol className="dash-list">
        {c.guide.slice(1).map(([title,description])=><li key={title}><strong>{title}</strong><p>{description}</p></li>)}
      </ol>}
      <div className="market-details">
      <More title="Pool details">
        <Row label="Blend V2">{targetPoolId.slice(0,7)}…{targetPoolId.slice(-5)}</Row>
        <Row label="Pool status">{snapshot ? snapshot.poolStatus === 0 ? "Active" : String(snapshot.poolStatus) : t.unavailable}</Row>
        <Row label="Collateral / liability factors">{snapshot ? formatFixed7(snapshot.xlmReserve.cFactor7,2)+" / "+formatFixed7(snapshot.usdcReserve.lFactor7,2) : "—"}</Row>
        <p className="dash-note">Blend uses a separate Testnet price for its pool rules. Kyroos uses only Reflector and RedStone.</p>
      </More>
      <button className="dash-link" onClick={()=>go("oracle")}>{t.tabOracle} <ExternalLink size={14}/></button>
      </div></div>}
    </aside>
  </div>;
}
