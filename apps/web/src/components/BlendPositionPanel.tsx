import { useMemo, useState } from "react";
import { Address } from "@stellar/stellar-sdk";
import { ExternalLink, Landmark, ShieldAlert } from "lucide-react";
import {
  computeHealthFactor7,
  encodeBlendRequests,
  formatFixed7,
  getTestnetConfig,
  type BlendRequestInput,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

function parseFixed7(value: string): bigint {
  const cleaned = value.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return 0n;
  const [whole = "0", frac = ""] = cleaned.split(".");
  const padded = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * 10_000_000n + BigInt(padded);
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
  t: TranslationDict;
  session: ActiveSession;
  realSnapshot: LiveTestnetSnapshot | null;
  demoSnapshot: LiveTestnetSnapshot | null;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function BlendPositionPanel({
  t,
  session,
  realSnapshot,
  demoSnapshot,
  onSessionUpdated,
  onProgress: _onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const targetAddr = getActivePositionAddress(session);
  const activeSa = getActiveSmartAccountAddress(session);

  const [poolMode, setPoolMode] = useState<"real" | "demo">("real");
  const [tab, setTab] = useState<LendTab>("supply");
  const [supplyXlm, setSupplyXlm] = useState("2500");
  const [borrowAmt, setBorrowAmt] = useState("100");
  const [repayAmt, setRepayAmt] = useState("25");
  const [withdrawXlm, setWithdrawXlm] = useState("500");
  const [minBorrowHfInput, setMinBorrowHfInput] = useState<string>(() => resolveDefaultMinBorrowHf());
  const [lastTx, setLastTx] = useState<{ label: string; hash: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isDemo = poolMode === "demo" && Boolean(cfg.kyroos.demoPool && cfg.tokens.kusdc);
  const snapshot = isDemo ? demoSnapshot : realSnapshot;
  const targetPoolId = isDemo ? cfg.kyroos.demoPool! : cfg.blendV2.pool;
  const debtAssetId = isDemo ? cfg.tokens.kusdc! : cfg.tokens.blendUsdc;
  const debtTicker = isDemo ? "kUSDC" : "USDC";
  const poolTitle = isDemo
    ? `${t.demoPoolLabel} (${t.controlledPricesLabel})`
    : `${t.realBlendPoolLabel} (${t.skewedOracleLabel} oracle)`;

  const parsedMinHf7 = parseFixed7(minBorrowHfInput);
  const minInitialHf7 =
    parsedMinHf7 >= 10_500_000n && parsedMinHf7 <= 20_000_000n ? parsedMinHf7 : 12_500_000n;
  const addCol7 = tab === "supply" ? parseFixed7(supplyXlm) : 0n;
  const subCol7 = tab === "withdraw" ? parseFixed7(withdrawXlm) : 0n;
  const addDebt7 = tab === "borrow" ? parseFixed7(borrowAmt) : 0n;
  const subDebt7 = tab === "repay" ? parseFixed7(repayAmt) : 0n;

  const projectedHf7 = useMemo(() => {
    if (!snapshot) return null;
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

  const oracleUnavailableForBorrow =
    tab === "borrow" &&
    addDebt7 > 0n &&
    (!snapshot || snapshot.xlmPrice.pMin14 === null || snapshot.usdcPrice.pMax14 === null);
  const borrowBelowCap =
    (tab === "borrow" && addDebt7 > 0n && projectedHf7 !== null && projectedHf7 < minInitialHf7) ||
    (tab === "withdraw" && snapshot !== null && snapshot.debtUsdc7 > 0n && projectedHf7 !== null && projectedHf7 < minInitialHf7);

  const recommendedBorrow7 = useMemo(
    () => (snapshot ? computeMaxAdditionalBorrow7(snapshot, 0n, 15_000_000n) : null),
    [snapshot],
  );
  const maxBorrow7 = useMemo(
    () => (snapshot ? computeMaxAdditionalBorrow7(snapshot, 0n, minInitialHf7) : null),
    [snapshot, minInitialHf7],
  );

  const submitBlendAction = () => {
    if (!session || !targetAddr) return;
    setErrorMsg(null);
    if (oracleUnavailableForBorrow) {
      setErrorMsg("Borrow blocked: Dual-oracle feed is unavailable.");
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
      actionLabel = `Supply ${supplyXlm} XLM to ${poolTitle}`;
      requiredXlm7 = amt7;
    } else if (tab === "borrow") {
      const amt7 = parseFixed7(borrowAmt);
      if (amt7 <= 0n) return;
      reqs.push({ address: debtAssetId, amount7: amt7, requestType: 4 });
      actionLabel = `Borrow ${borrowAmt} ${debtTicker} from ${poolTitle}`;
    } else if (tab === "repay") {
      const amt7 = parseFixed7(repayAmt);
      if (amt7 <= 0n) return;
      reqs.push({ address: debtAssetId, amount7: amt7, requestType: 5 });
      actionLabel = `Repay ${repayAmt} ${debtTicker} to ${poolTitle}`;
    } else {
      const amt7 = parseFixed7(withdrawXlm);
      if (amt7 <= 0n) return;
      reqs.push({ address: cfg.tokens.xlmSac, amount7: amt7, requestType: 3 });
      actionLabel = `Withdraw ${withdrawXlm} XLM from ${poolTitle}`;
    }

    onRequestPreview({
      title: actionLabel,
      contractId: targetPoolId,
      method: "submit",
      summaryLines: [
        actionLabel,
        `Pool contract: ${targetPoolId.slice(0, 8)}… (${isDemo ? t.demoPoolLabel : t.realBlendPoolLabel})`,
        projectedHf7 !== null ? `Projected Health Factor: ${formatFixed7(projectedHf7, 2)}` : "Zero remaining debt",
      ],
      bounds: ["Non-custodial pool.submit(account, account, account, requests) — Kyroos is a protection layer, not a lender"],
      worstCaseCost:
        session.kind === "external"
          ? `${requiredXlm7 > 0n ? `${supplyXlm} XLM + ` : ""}~0.03 XLM Soroban fee from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify(
        { pool: targetPoolId, account: targetAddr, requests: reqs.map((r) => ({ ...r, amount7: r.amount7.toString() })) },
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
                  setLastTx({ label: actionLabel, hash: res.hash });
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
              setLastTx({ label: actionLabel, hash: res.hash });
              onTxSuccess(actionLabel, res.hash);
            }
          : undefined,
    });
  };

  return (
    <div className="space-y-5">
      {/* Pool Selector Header */}
      <Card className="border-border bg-card">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Landmark className="size-4 text-emerald-600 dark:text-emerald-400" />
                {t.tabLend}
              </CardTitle>
              <CardDescription className="mt-1 text-xs text-muted-foreground">
                Kyroos is a non-custodial protection layer, not a lender. Choose a pool below to manage collateral or debt.
              </CardDescription>
            </div>

            <div className="inline-flex rounded-lg border border-border bg-muted/50 p-1">
              <Button
                type="button"
                size="xs"
                variant={poolMode === "real" ? "default" : "ghost"}
                className={
                  poolMode === "real"
                    ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-zinc-950"
                    : "text-muted-foreground"
                }
                onClick={() => setPoolMode("real")}
              >
                {t.realBlendPoolLabel} · {t.skewedOracleLabel}
              </Button>
              {cfg.kyroos.demoPool && (
                <Button
                  type="button"
                  size="xs"
                  variant={poolMode === "demo" ? "default" : "ghost"}
                  className={
                    poolMode === "demo"
                      ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-zinc-950"
                      : "text-muted-foreground"
                  }
                  onClick={() => setPoolMode("demo")}
                >
                  {t.demoPoolLabel} · {t.controlledPricesLabel}
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
      </Card>

      {errorMsg && (
        <Alert variant="destructive">
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        {/* Main Action Card */}
        <Card className="border-border bg-card lg:col-span-2">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-foreground">{poolTitle}</span>
                <Badge variant="outline" className="font-mono text-[10px] text-muted-foreground">
                  {targetPoolId.slice(0, 6)}…{targetPoolId.slice(-4)}
                </Badge>
              </div>
              <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400">
                {isDemo ? t.controlledPricesLabel : `${t.skewedOracleLabel} oracle`}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-5">
            <div className="grid grid-cols-4 gap-1.5 rounded-lg border border-border bg-muted/40 p-1">
              {(["supply", "borrow", "repay", "withdraw"] as const).map((item) => (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={tab === item ? "default" : "ghost"}
                  className="capitalize"
                  onClick={() => setTab(item)}
                >
                  {item}
                </Button>
              ))}
            </div>

            {tab === "supply" && (
              <div className="space-y-2">
                <Label htmlFor="lend-supply-xlm" className="text-xs text-muted-foreground">
                  Supply XLM Collateral
                </Label>
                <Input
                  id="lend-supply-xlm"
                  value={supplyXlm}
                  onChange={(e) => setSupplyXlm(e.target.value)}
                  className="tabular-nums"
                />
              </div>
            )}

            {tab === "borrow" && (
              <div className="space-y-3">
                <div>
                  <Label htmlFor="lend-borrow-amt" className="text-xs text-muted-foreground">
                    Borrow {debtTicker}
                  </Label>
                  <Input
                    id="lend-borrow-amt"
                    value={borrowAmt}
                    onChange={(e) => setBorrowAmt(e.target.value)}
                    className="mt-1 tabular-nums"
                  />
                </div>
                {snapshot && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setBorrowAmt(formatBorrowInput7(recommendedBorrow7 ?? 0n))}
                    >
                      Safe ~1.50 HF: {formatFixed7(recommendedBorrow7 ?? 0n, 2)} {debtTicker}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => setBorrowAmt(formatBorrowInput7(maxBorrow7 ?? 0n))}
                    >
                      Max ~{formatFixed7(minInitialHf7, 2)} HF: {formatFixed7(maxBorrow7 ?? 0n, 2)} {debtTicker}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {tab === "repay" && (
              <div className="space-y-2">
                <Label htmlFor="lend-repay-amt" className="text-xs text-muted-foreground">
                  Repay {debtTicker} Debt
                </Label>
                <Input
                  id="lend-repay-amt"
                  value={repayAmt}
                  onChange={(e) => setRepayAmt(e.target.value)}
                  className="tabular-nums"
                />
              </div>
            )}

            {tab === "withdraw" && (
              <div className="space-y-2">
                <Label htmlFor="lend-withdraw-xlm" className="text-xs text-muted-foreground">
                  Withdraw XLM Collateral
                </Label>
                <Input
                  id="lend-withdraw-xlm"
                  value={withdrawXlm}
                  onChange={(e) => setWithdrawXlm(e.target.value)}
                  className="tabular-nums"
                />
              </div>
            )}

            {/* Borrow Cap Guard + Projected HF */}
            <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-3 text-xs sm:grid-cols-2 tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="min-borrow-hf-cap" className="text-muted-foreground">
                  Projected HF Cap (min {formatFixed7(minInitialHf7, 2)})
                </Label>
                <Input
                  id="min-borrow-hf-cap"
                  value={minBorrowHfInput}
                  onChange={(e) => setMinBorrowHfInput(e.target.value)}
                  className="h-7 w-20 text-right font-mono text-xs"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Projected Post-Tx HF</span>
                <span
                  className={
                    borrowBelowCap
                      ? "font-semibold text-red-600 dark:text-red-400"
                      : "font-semibold text-emerald-600 dark:text-emerald-400"
                  }
                >
                  {projectedHf7 !== null ? formatFixed7(projectedHf7, 2) : oracleUnavailableForBorrow ? t.unavailable : "∞"}
                </span>
              </div>
            </div>

            {borrowBelowCap && projectedHf7 !== null && (
              <Alert variant="destructive">
                <ShieldAlert className="size-4" />
                <AlertDescription className="text-xs">
                  Action blocked: Projected Health Factor ({formatFixed7(projectedHf7, 2)}) is below the{" "}
                  {formatFixed7(minInitialHf7, 2)} borrow cap.
                </AlertDescription>
              </Alert>
            )}

            <Button
              className="w-full bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950"
              disabled={!session || borrowBelowCap || oracleUnavailableForBorrow}
              onClick={submitBlendAction}
            >
              {tab === "supply"
                ? `Supply ${supplyXlm} XLM`
                : tab === "borrow"
                  ? `Borrow ${borrowAmt} ${debtTicker}`
                  : tab === "repay"
                    ? `Repay ${repayAmt} ${debtTicker}`
                    : `Withdraw ${withdrawXlm} XLM`}
            </Button>

            {lastTx && (
              <div className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-3 py-2 text-xs">
                <span className="text-foreground">{lastTx.label}</span>
                <a
                  href={stellarExpertTxUrl(lastTx.hash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-emerald-600 hover:underline dark:text-emerald-400"
                >
                  {lastTx.hash.slice(0, 8)}… <ExternalLink className="size-3" />
                </a>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Live Selected Pool State */}
        <Card className="border-border bg-card">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="text-sm font-semibold text-foreground">Selected Pool Snapshot</CardTitle>
            <CardDescription className="text-xs text-muted-foreground">{poolTitle}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 pt-4 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Collateral Supplied</span>
              <span className="font-medium text-foreground">
                {snapshot ? `${formatFixed7(snapshot.collateralXlm7, 2)} XLM` : t.unavailable}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Debt Borrowed</span>
              <span className="font-medium text-foreground">
                {snapshot ? `$${formatFixed7(snapshot.debtUsdc7, 2)} ${debtTicker}` : t.unavailable}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">{t.healthFactorSub}</span>
              <span className="font-semibold text-foreground">
                {snapshot
                  ? snapshot.debtUsdc7 > 0n && snapshot.hf7
                    ? formatFixed7(snapshot.hf7, 2)
                    : "No Debt"
                  : t.unavailable}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Reserve Factors (c / l)</span>
              <span className="font-mono text-foreground">
                {snapshot
                  ? `${formatFixed7(snapshot.xlmReserve.cFactor7, 2)} / ${formatFixed7(snapshot.usdcReserve.lFactor7, 2)}`
                  : "—"}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Pool Oracle XLM</span>
              <span className="font-mono text-foreground">
                {snapshot?.blendPoolOracleXlm14 ? `$${(Number(snapshot.blendPoolOracleXlm14) / 1e14).toFixed(4)}` : t.unavailable}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Pool Status</span>
              <span className="text-foreground">
                {snapshot ? (snapshot.poolStatus === 0 ? "Active (0)" : `Status ${snapshot.poolStatus}`) : t.unavailable}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
