import { useMemo, useState } from "react";
import { Address } from "@stellar/stellar-sdk";
import { ArrowDownLeft, ArrowUpRight, Info, ShieldCheck, Vault } from "lucide-react";
import {
  computeStage1Repay,
  encodeBlendRequests,
  formatFixed7,
  getTestnetConfig,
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
  depositAssetToVaultWithWallet,
  estimateVaultCallFee,
  getActiveSmartAccountAddress,
  submitSessionContractCall,
  withdrawTokenFromVault,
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

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  balancesAll7: { xlm7: bigint; usdc7: bigint; kusdc7: bigint } | null;
  realSnapshot: LiveTestnetSnapshot | null;
  demoSnapshot: LiveTestnetSnapshot | null;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function VaultPanel({
  t,
  session,
  balancesAll7,
  realSnapshot,
  demoSnapshot,
  onSessionUpdated,
  onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const activeSa = getActiveSmartAccountAddress(session);
  const [stableKind, setStableKind] = useState<"USDC" | "kUSDC">("USDC");
  const [stableAction, setStableAction] = useState<"deposit" | "withdraw" | "repay">("deposit");
  const [stableAmount, setStableAmount] = useState("50");
  const [xlmAction, setXlmAction] = useState<"deposit" | "withdraw">("deposit");
  const [xlmAmount, setXlmAmount] = useState("100");
  const [withdrawDest, setWithdrawDest] = useState(session?.kind === "external" ? session.address : "");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedTokenId =
    stableKind === "kUSDC" && cfg.tokens.kusdc ? cfg.tokens.kusdc : cfg.tokens.blendUsdc;
  const selectedPoolId =
    stableKind === "kUSDC" && cfg.kyroos.demoPool ? cfg.kyroos.demoPool : cfg.blendV2.pool;
  const activeSnap = stableKind === "kUSDC" ? demoSnapshot : realSnapshot;

  const stableBalance7 =
    balancesAll7 !== null
      ? stableKind === "kUSDC"
        ? balancesAll7.kusdc7
        : balancesAll7.usdc7
      : activeSnap?.walletUsdcBalance7 ?? null;
  const xlmBalance7 = balancesAll7?.xlm7 ?? realSnapshot?.walletXlmBalance7 ?? null;

  const repayCapacity7 = useMemo(() => {
    if (!activeSnap || stableBalance7 === null || stableBalance7 <= 0n) return 0n;
    const pCol = activeSnap.xlmPrice.pMin14;
    const pDebt = activeSnap.usdcPrice.pMax14;
    if (activeSnap.debtUsdc7 <= 0n || !pCol || !pDebt || pCol <= 0n || pDebt <= 0n) {
      return stableBalance7;
    }
    return computeStage1Repay(
      activeSnap.collateralXlm7,
      pCol,
      activeSnap.xlmReserve.cFactor7,
      activeSnap.debtUsdc7,
      pDebt,
      activeSnap.usdcReserve.lFactor7,
      activeSnap.policyState?.targetHf7 ?? 13_000_000n,
      stableBalance7,
    );
  }, [activeSnap, stableBalance7]);

  const handleStableSubmit = () => {
    if (!session) return;
    const amt7 = parseFixed7(stableAmount);
    if (amt7 <= 0n) {
      setErrorMsg("Enter a positive stablecoin amount.");
      return;
    }
    setErrorMsg(null);

    if (stableAction === "deposit") {
      if (session.kind !== "external") {
        setErrorMsg("Connect a G... Stellar wallet or send directly to your Passkey Vault C... address.");
        return;
      }
      onRequestPreview({
        title: `Deposit ${stableAmount} ${stableKind} to Smart Account`,
        contractId: selectedTokenId,
        method: "transfer",
        summaryLines: [
          `Moves ${stableAmount} ${stableKind} from your wallet into your own Smart Account`,
          "Zero yield or lockup: funds stay idle for 0%-slippage Stage 1 debt repayment",
        ],
        bounds: ["Non-custodial: only your signature or bounded policy can act on these funds"],
        worstCaseCost: `${stableAmount} ${stableKind} + ~0.02 XLM Soroban fee`,
        rawArgsJson: JSON.stringify({ from: session.address, to: activeSa ?? "auto", amount_7: amt7.toString() }, null, 2),
        onConfirm: async () => {
          try {
            const res = await depositAssetToVaultWithWallet(session, selectedTokenId, amt7, onProgress);
            onSessionUpdated(res.session);
            onTxSuccess(`Deposited ${stableAmount} ${stableKind} to Smart Account`, res.hash);
          } finally {
            onProgress(null);
          }
        },
      });
      return;
    }

    if (!activeSa) {
      setErrorMsg("Activate your Smart Account before withdrawing or repaying.");
      return;
    }

    if (stableAction === "repay") {
      const saVal = Address.fromString(activeSa).toScVal();
      const reqs = encodeBlendRequests([{ address: selectedTokenId, amount7: amt7, requestType: 5 }]);
      onRequestPreview({
        title: `Repay ${stableAmount} ${stableKind} from Smart Account`,
        contractId: selectedPoolId,
        method: "submit",
        summaryLines: [
          `Repays ${stableAmount} ${stableKind} debt on ${stableKind === "kUSDC" ? t.demoPoolLabel : t.realBlendPoolLabel}`,
          "Direct owner action: executes immediately from your Smart Account buffer",
        ],
        bounds: ["Direct owner transaction via BlendPool::submit(Repay) from your Smart Account"],
        worstCaseCost: "~0.02 XLM Soroban network fee",
        rawArgsJson: JSON.stringify({ account: activeSa, pool: selectedPoolId, repay_7: amt7.toString() }, null, 2),
        estimateFee: () => estimateVaultCallFee(session, selectedPoolId, "submit", [saVal, saVal, saVal, reqs]),
        onConfirm: async () => {
          const res = await submitSessionContractCall(session, selectedPoolId, "submit", [saVal, saVal, saVal, reqs]);
          onTxSuccess(`Repaid ${stableAmount} ${stableKind} from vault`, res.hash);
        },
      });
      return;
    }

    const dest = (withdrawDest.trim() || (session.kind === "external" ? session.address : "")).trim();
    if (!dest.startsWith("G") && !dest.startsWith("C")) {
      setErrorMsg("Enter a valid destination Stellar address (G... or C...).");
      return;
    }
    const xferArgs = [
      Address.fromString(activeSa).toScVal(),
      Address.fromString(dest).toScVal(),
      Address.fromString(dest).toScVal(),
    ];
    void xferArgs;
    onRequestPreview({
      title: `Withdraw ${stableAmount} ${stableKind} from Smart Account`,
      contractId: selectedTokenId,
      method: "transfer",
      summaryLines: [`Transfers ${stableAmount} ${stableKind} from your Smart Account back to ${dest.slice(0, 6)}...`],
      bounds: ["Requires owner Wallet/Passkey authorization; keepers can NEVER withdraw"],
      worstCaseCost: "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify({ from: activeSa, to: dest, amount_7: amt7.toString() }, null, 2),
      onConfirm: async () => {
        const res = await withdrawTokenFromVault(session, selectedTokenId, dest, amt7);
        onTxSuccess(`Withdrew ${stableAmount} ${stableKind}`, res.hash);
      },
    });
  };

  const handleXlmSubmit = () => {
    if (!session) return;
    const amt7 = parseFixed7(xlmAmount);
    if (amt7 <= 0n) {
      setErrorMsg("Enter a positive XLM amount.");
      return;
    }
    setErrorMsg(null);

    if (xlmAction === "deposit") {
      if (session.kind !== "external") {
        setErrorMsg("Send XLM directly or use +Friendbot for Passkey accounts.");
        return;
      }
      onRequestPreview({
        title: `Deposit ${xlmAmount} XLM to Smart Account`,
        contractId: cfg.tokens.xlmSac,
        method: "transfer",
        summaryLines: [
          `Moves ${xlmAmount} XLM into your Smart Account reserve`,
          "Labeled: reserve (not yet used by Kyroos) during Stage 2 defense",
        ],
        bounds: ["Owner custody only"],
        worstCaseCost: `${xlmAmount} XLM + ~0.02 XLM Soroban fee`,
        rawArgsJson: JSON.stringify({ from: session.address, to: activeSa ?? "auto", amount_7: amt7.toString() }, null, 2),
        onConfirm: async () => {
          try {
            const res = await depositAssetToVaultWithWallet(session, cfg.tokens.xlmSac, amt7, onProgress);
            onSessionUpdated(res.session);
            onTxSuccess(`Deposited ${xlmAmount} XLM to Smart Account`, res.hash);
          } finally {
            onProgress(null);
          }
        },
      });
      return;
    }

    if (!activeSa) {
      setErrorMsg("Activate your Smart Account before withdrawing XLM.");
      return;
    }
    const dest = (withdrawDest.trim() || (session.kind === "external" ? session.address : "")).trim();
    if (!dest.startsWith("G") && !dest.startsWith("C")) {
      setErrorMsg("Enter a valid destination Stellar address (G... or C...).");
      return;
    }
    onRequestPreview({
      title: `Withdraw ${xlmAmount} XLM from Smart Account`,
      contractId: cfg.tokens.xlmSac,
      method: "transfer",
      summaryLines: [`Withdraws ${xlmAmount} XLM from your Smart Account to ${dest.slice(0, 6)}...`],
      bounds: ["Requires owner authorization; zero keeper withdrawal rights"],
      worstCaseCost: "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify({ from: activeSa, to: dest, amount_7: amt7.toString() }, null, 2),
      onConfirm: async () => {
        const res = await withdrawTokenFromVault(session, cfg.tokens.xlmSac, dest, amt7);
        onTxSuccess(`Withdrew ${xlmAmount} XLM`, res.hash);
      },
    });
  };

  return (
    <div className="space-y-5">
      {/* Upshift-style Clear Ownership Header (No Yield, No APY, No Share Token) */}
      <Card className="border-border bg-card">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
                <Vault className="size-4 text-emerald-600 dark:text-emerald-400" />
                {t.tabVault} — Non-Custodial Smart Account
              </CardTitle>
              <CardDescription className="mt-1 text-xs text-muted-foreground">
                {t.vaultOwnerStatement}
              </CardDescription>
            </div>
            <Badge variant="outline" className="border-border bg-muted/50 text-[11px] text-muted-foreground">
              No share token · Zero protocol custody
            </Badge>
          </div>
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <Info className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{t.yieldNotEnabledLine}</span>
          </div>
        </CardHeader>
      </Card>

      {errorMsg && (
        <Alert variant="destructive">
          <AlertDescription>{errorMsg}</AlertDescription>
        </Alert>
      )}

      {/* Two Clear Buckets */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Bucket 1: Stable Buffer (USDC / kUSDC) */}
        <Card className="border-border bg-card">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold text-foreground">{t.emergencyBuffer}</CardTitle>
                <CardDescription className="mt-0.5 text-xs text-muted-foreground">
                  Idle stablecoin held inside your Smart Account for Stage 1 defense
                </CardDescription>
              </div>
              <div className="inline-flex rounded-md border border-border bg-muted/50 p-0.5">
                {(["USDC", "kUSDC"] as const).map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    size="xs"
                    variant={stableKind === kind ? "default" : "ghost"}
                    className={
                      stableKind === kind
                        ? "bg-emerald-600 text-white dark:bg-emerald-500 dark:text-zinc-950"
                        : "text-muted-foreground"
                    }
                    onClick={() => setStableKind(kind)}
                  >
                    {kind}
                  </Button>
                ))}
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-5">
            <div className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="text-[11px] text-muted-foreground">Vault Balance ({stableKind})</div>
                <div className="mt-1 text-xl font-semibold text-foreground">
                  {stableBalance7 !== null ? `$${formatFixed7(stableBalance7, 2)}` : t.unavailable}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="text-[11px] text-muted-foreground">Stage 1 Repay Capacity</div>
                <div className="mt-1 text-xl font-semibold text-emerald-600 dark:text-emerald-400">
                  {stableBalance7 !== null ? `$${formatFixed7(repayCapacity7, 2)}` : t.unavailable}
                </div>
                <div className="text-[10px] text-muted-foreground">At current oracle price (0% slippage)</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-border bg-muted/40 p-1">
              <Button
                type="button"
                size="xs"
                variant={stableAction === "deposit" ? "default" : "ghost"}
                onClick={() => setStableAction("deposit")}
              >
                <ArrowDownLeft className="size-3" /> {t.depositLabel}
              </Button>
              <Button
                type="button"
                size="xs"
                variant={stableAction === "withdraw" ? "default" : "ghost"}
                onClick={() => setStableAction("withdraw")}
              >
                <ArrowUpRight className="size-3" /> {t.withdrawLabel}
              </Button>
              <Button
                type="button"
                size="xs"
                variant={stableAction === "repay" ? "default" : "ghost"}
                onClick={() => setStableAction("repay")}
              >
                <ShieldCheck className="size-3" /> {t.repayFromVault}
              </Button>
            </div>

            <div className="space-y-3">
              <div>
                <Label className="text-xs text-muted-foreground">Amount ({stableKind})</Label>
                <Input
                  value={stableAmount}
                  onChange={(e) => setStableAmount(e.target.value)}
                  className="mt-1 tabular-nums"
                  placeholder="50"
                />
              </div>
              {stableAction === "withdraw" && (
                <div>
                  <Label className="text-xs text-muted-foreground">Destination (G… or C…)</Label>
                  <Input
                    value={withdrawDest}
                    onChange={(e) => setWithdrawDest(e.target.value)}
                    className="mt-1 font-mono text-xs"
                    placeholder="G..."
                  />
                </div>
              )}
              <Button
                className="w-full bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950"
                disabled={!session}
                onClick={handleStableSubmit}
              >
                {stableAction === "deposit"
                  ? `${t.depositLabel} ${stableKind}`
                  : stableAction === "repay"
                    ? t.repayFromVault
                    : `${t.withdrawLabel} ${stableKind}`}
              </Button>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3 text-[11px] leading-relaxed text-muted-foreground">
              <strong className="text-foreground">Withdrawals depend on:</strong> owner signature (Wallet popup or
              Passkey), unencumbered Smart Account balance, and zero active <code className="text-foreground">protect()</code>{" "}
              execution lock.
            </div>
          </CardContent>
        </Card>

        {/* Bucket 2: XLM Reserve */}
        <Card className="border-border bg-card">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-semibold text-foreground">XLM Reserve</CardTitle>
                <CardDescription className="mt-0.5 text-xs text-muted-foreground">
                  Idle XLM inside your Smart Account outside Blend pools
                </CardDescription>
              </div>
              <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-600 dark:text-amber-400">
                {t.xlmReserveUnusedLabel}
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-5">
            <div className="rounded-lg border border-border bg-muted/30 p-3 tabular-nums">
              <div className="text-[11px] text-muted-foreground">Idle Smart Account XLM</div>
              <div className="mt-1 text-xl font-semibold text-foreground">
                {xlmBalance7 !== null ? `${formatFixed7(xlmBalance7, 2)} XLM` : t.unavailable}
              </div>
              <div className="text-[10px] text-muted-foreground">
                Stage 2 unwinds in-pool Blend collateral; idle Smart Account XLM is not sold or auto-supplied yet.
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-border bg-muted/40 p-1">
              <Button
                type="button"
                size="xs"
                variant={xlmAction === "deposit" ? "default" : "ghost"}
                onClick={() => setXlmAction("deposit")}
              >
                <ArrowDownLeft className="size-3" /> {t.depositLabel} XLM
              </Button>
              <Button
                type="button"
                size="xs"
                variant={xlmAction === "withdraw" ? "default" : "ghost"}
                onClick={() => setXlmAction("withdraw")}
              >
                <ArrowUpRight className="size-3" /> {t.withdrawLabel} XLM
              </Button>
            </div>

            <div className="space-y-3">
              <div>
                <Label className="text-xs text-muted-foreground">Amount (XLM)</Label>
                <Input
                  value={xlmAmount}
                  onChange={(e) => setXlmAmount(e.target.value)}
                  className="mt-1 tabular-nums"
                  placeholder="100"
                />
              </div>
              {xlmAction === "withdraw" && (
                <div>
                  <Label className="text-xs text-muted-foreground">Destination (G… or C…)</Label>
                  <Input
                    value={withdrawDest}
                    onChange={(e) => setWithdrawDest(e.target.value)}
                    className="mt-1 font-mono text-xs"
                    placeholder="G..."
                  />
                </div>
              )}
              <Button variant="outline" className="w-full" disabled={!session} onClick={handleXlmSubmit}>
                {xlmAction === "deposit" ? `${t.depositLabel} XLM` : `${t.withdrawLabel} XLM`}
              </Button>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3 text-[11px] leading-relaxed text-muted-foreground">
              <strong className="text-foreground">Withdrawals depend on:</strong> owner authorization, Soroban fee XLM,
              and normal Smart Account state (keepers have no transfer permission on idle XLM).
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
