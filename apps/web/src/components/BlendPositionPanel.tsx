import { useMemo, useState } from "react";
import { ArrowRightLeft, ExternalLink, Landmark, LogOut, ShieldAlert } from "lucide-react";
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import {
  computeHealthFactor7,
  encodeBlendRequests,
  formatFixed7,
  getTestnetConfig,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ensureProtectedVaultAndBalance,
  getActivePositionAddress,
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

interface Props {
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function BlendPositionPanel({
  session,
  snapshot,
  onSessionUpdated,
  onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const targetAddr = getActivePositionAddress(session);
  const [supplyXlm, setSupplyXlm] = useState("2500");
  const [borrowUsdc, setBorrowUsdc] = useState("150");
  const [swapXlm, setSwapXlm] = useState("100");
  const [repayUsdc, setRepayUsdc] = useState("25");
  const [lastTx, setLastTx] = useState<{ label: string; hash: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewHf7 = useMemo(() => {
    if (!snapshot) return null;
    const addCol7 = parseFixed7(supplyXlm);
    const addDebt7 = parseFixed7(borrowUsdc);
    const totalCol7 = snapshot.collateralXlm7 + addCol7;
    const totalDebt7 = snapshot.debtUsdc7 + addDebt7;
    if (totalDebt7 <= 0n) return null;
    return computeHealthFactor7(
      totalCol7,
      snapshot.xlmPrice.pMin14,
      snapshot.xlmReserve.cFactor7,
      totalDebt7,
      snapshot.usdcPrice.pMax14,
      snapshot.usdcReserve.lFactor7,
    );
  }, [snapshot, supplyXlm, borrowUsdc]);

  const applyPreset = (mode: "safe" | "trigger") => {
    if (!snapshot) return;
    const priceNum = Number(snapshot.xlmPrice.pMin14) / 1e14;
    const xlmAmt = 2500;
    const maxBorrowable = xlmAmt * priceNum * 0.9 * 0.95;
    const targetBorrow = mode === "safe" ? maxBorrowable / 1.55 : maxBorrowable / 1.18;
    setSupplyXlm(String(xlmAmt));
    setBorrowUsdc(Math.max(10, Math.floor(targetBorrow)).toString());
  };

  const handleOpenPosition = () => {
    if (!session || !targetAddr) return;
    const col7 = parseFixed7(supplyXlm);
    const debt7 = parseFixed7(borrowUsdc);
    if (col7 <= 0n && debt7 <= 0n) return;
    setErrorMsg(null);

    const reqs: Array<{ address: string; amount7: bigint; requestType: 2 | 4 }> = [];
    if (col7 > 0n) reqs.push({ address: cfg.tokens.xlmSac, amount7: col7, requestType: 2 });
    if (debt7 > 0n) reqs.push({ address: cfg.tokens.blendUsdc, amount7: debt7, requestType: 4 });

    onRequestPreview({
      title: "Open Protected Position (Blend TestnetV2)",
      contractId: cfg.blendV2.pool,
      method: "submit",
      summaryLines: [
        `Supply ${supplyXlm} XLM collateral to Blend TestnetV2 & borrow ${borrowUsdc} Blend USDC`,
        session.kind === "external"
          ? `Uses your non-custodial Personal Vault (auto-activated if first time) & transfers needed ${supplyXlm} XLM directly from Wallet ${session.address.slice(0, 6)}...`
          : `Collateral & borrowed USDC remain inside your biometric Smart Account (${targetAddr.slice(0, 6)}...)`,
        `Projected Safety Score after tx: ${previewHf7 ? formatFixed7(previewHf7, 2) : "∞"}`,
      ],
      bounds: [
        "Direct pool.submit(vault, vault, vault, requests) — 100% isolated non-custodial ownership",
        "Borrowed USDC acts as your Stage 1 zero-slippage Emergency Cash Buffer",
      ],
      worstCaseCost:
        session.kind === "external"
          ? `${supplyXlm} XLM (shortfall) + ~0.04 XLM Testnet fees deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM Soroban network fee",
      rawArgsJson: JSON.stringify(
        { vault: targetAddr, requests: reqs.map((r) => ({ ...r, amount7: r.amount7.toString() })) },
        null,
        2,
      ),
      onConfirm: async () => {
        try {
          let activeSession: ActiveSession = session;
          let vaultId = targetAddr;
          if (session.kind === "external") {
            const ensured = await ensureProtectedVaultAndBalance(session, col7, onProgress);
            activeSession = ensured.session;
            vaultId = ensured.vaultAddress;
            onSessionUpdated(ensured.session);
          }
          onProgress("Submitting Supply & Borrow on Blend TestnetV2 (approve wallet popup)...");
          const vaultVal = Address.fromString(vaultId).toScVal();
          const res = await submitSessionContractCall(activeSession, cfg.blendV2.pool, "submit", [
            vaultVal,
            vaultVal,
            vaultVal,
            encodeBlendRequests(reqs),
          ]);
          setLastTx({ label: "Protected Position Opened", hash: res.hash });
          onTxSuccess(`Opened Blend V2 position (${supplyXlm} XLM / $${borrowUsdc} USDC)`, res.hash);
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
          throw err;
        } finally {
          onProgress(null);
        }
      },
    });
  };

  const handleSwapXlmToUsdc = () => {
    if (!session || !targetAddr) return;
    const in7 = parseFixed7(swapXlm);
    if (in7 <= 0n) return;
    setErrorMsg(null);

    onRequestPreview({
      title: "Top Up Emergency Cash Buffer (Soroswap)",
      contractId: cfg.kyroos.swapAdapter,
      method: "swap_exact_in",
      summaryLines: [
        `Swap ${swapXlm} XLM into Blend USDC via Soroswap Testnet Router`,
        "USDC settles directly back into your own vault for 0-slippage Stage 1 protection",
      ],
      bounds: [
        "Enforces balance-delta output verification back to your vault",
        "Never grants unlimited allowance to third-party routers",
      ],
      worstCaseCost:
        session.kind === "external"
          ? `${swapXlm} XLM (shortfall) + ~0.02 XLM Soroban fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM Soroban network fee + AMM pool spread",
      rawArgsJson: JSON.stringify(
        { vault: targetAddr, token_in: "XLM", token_out: "Blend USDC", amount_in: in7.toString() },
        null,
        2,
      ),
      onConfirm: async () => {
        try {
          let activeSession: ActiveSession = session;
          let vaultId = targetAddr;
          if (session.kind === "external") {
            const ensured = await ensureProtectedVaultAndBalance(session, in7, onProgress);
            activeSession = ensured.session;
            vaultId = ensured.vaultAddress;
            onSessionUpdated(ensured.session);
          }
          onProgress("Swapping XLM -> Blend USDC via Soroswap (approve wallet popup)...");
          const deadline = Math.floor(Date.now() / 1000) + 300;
          const res = await submitSessionContractCall(activeSession, cfg.kyroos.swapAdapter, "swap_exact_in", [
            Address.fromString(vaultId).toScVal(),
            Address.fromString(cfg.tokens.xlmSac).toScVal(),
            Address.fromString(cfg.tokens.blendUsdc).toScVal(),
            nativeToScVal(in7, { type: "i128" }),
            nativeToScVal(1n, { type: "i128" }),
            nativeToScVal(BigInt(deadline), { type: "u64" }),
          ]);
          setLastTx({ label: "Emergency Buffer Swapped", hash: res.hash });
          onTxSuccess("Added Blend USDC to Emergency Cash Buffer", res.hash);
        } finally {
          onProgress(null);
        }
      },
    });
  };

  const handleRepay = () => {
    if (!session || !targetAddr) return;
    const amt7 = parseFixed7(repayUsdc);
    if (amt7 <= 0n) return;
    setErrorMsg(null);
    const userVal = Address.fromString(targetAddr).toScVal();

    onRequestPreview({
      title: "Manual Debt Repay on Blend V2",
      contractId: cfg.blendV2.pool,
      method: "submit",
      summaryLines: [`Repay ${repayUsdc} Blend USDC debt from ${targetAddr.slice(0, 6)}... Emergency Cash Buffer`],
      bounds: ["Direct owner escape action — works even if DualOracleGuard is halted or pool is On Ice"],
      worstCaseCost:
        session.kind === "external"
          ? `~0.02 XLM fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM network fee",
      rawArgsJson: JSON.stringify({ account: targetAddr, repay_usdc_7: amt7.toString() }, null, 2),
      onConfirm: async () => {
        const res = await submitSessionContractCall(session, cfg.blendV2.pool, "submit", [
          userVal,
          userVal,
          userVal,
          encodeBlendRequests([{ address: cfg.tokens.blendUsdc, amount7: amt7, requestType: 5 }]),
        ]);
        setLastTx({ label: "Manual Repay Confirmed", hash: res.hash });
        onTxSuccess(`Repaid $${repayUsdc} USDC on Blend V2`, res.hash);
      },
    });
  };

  const handleExitNow = () => {
    if (!session || !targetAddr || !snapshot || (snapshot.debtUsdc7 <= 0n && snapshot.collateralXlm7 <= 0n)) return;
    setErrorMsg(null);
    const reqs: Array<{ address: string; amount7: bigint; requestType: 3 | 5 }> = [];
    const repayAmt =
      snapshot.debtUsdc7 > 0n
        ? snapshot.walletUsdcBalance7 >= snapshot.debtUsdc7 + 10_000n
          ? snapshot.debtUsdc7 + 10_000n
          : snapshot.walletUsdcBalance7
        : 0n;
    if (repayAmt > 0n) {
      reqs.push({ address: cfg.tokens.blendUsdc, amount7: repayAmt, requestType: 5 });
    }
    const withdrawAmt =
      snapshot.debtUsdc7 <= repayAmt && snapshot.collateralXlm7 > 1_000_000n
        ? snapshot.collateralXlm7 - 500_000n
        : 0n;
    if (withdrawAmt > 0n) {
      reqs.push({ address: cfg.tokens.xlmSac, amount7: withdrawAmt, requestType: 3 });
    }
    if (reqs.length === 0) {
      setErrorMsg("Top up Emergency USDC Reserve to repay debt before withdrawing remaining XLM collateral.");
      return;
    }

    const userVal = Address.fromString(targetAddr).toScVal();
    onRequestPreview({
      title: "Owner Emergency Exit (Repay & Unwind)",
      contractId: cfg.blendV2.pool,
      method: "submit",
      summaryLines: [
        repayAmt > 0n ? `Repay ${(Number(repayAmt) / 1e7).toFixed(2)} USDC debt` : "No USDC repay queued",
        withdrawAmt > 0n
          ? `Withdraw ${(Number(withdrawAmt) / 1e7).toFixed(2)} XLM back to your account`
          : "Debt remains after partial repay; repay full debt to unlock all collateral",
      ],
      bounds: ["Bypasses keeper & oracle pauses — owner-only escape hatch always unlocked"],
      worstCaseCost:
        session.kind === "external"
          ? `~0.03 XLM fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.03 XLM network fee",
      rawArgsJson: JSON.stringify(reqs.map((r) => ({ ...r, amount7: r.amount7.toString() })), null, 2),
      onConfirm: async () => {
        const res = await submitSessionContractCall(session, cfg.blendV2.pool, "submit", [
          userVal,
          userVal,
          userVal,
          encodeBlendRequests(reqs),
        ]);
        setLastTx({ label: "Exit Executed", hash: res.hash });
        onTxSuccess("Emergency exit transaction confirmed on Blend V2", res.hash);
      },
    });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Position Builder Card */}
      <Card className="border-border bg-card py-5">
        <CardHeader className="px-5 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Landmark className="size-4 text-zinc-400" />
                Live Blend Position Builder
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs text-zinc-500">
                Supply XLM collateral &amp; borrow USDC on TestnetV2
              </CardDescription>
            </div>
            <div className="flex gap-1.5">
              <Button
                size="xs"
                variant="outline"
                className="border-zinc-800 bg-[#141416] text-zinc-300 hover:bg-zinc-800"
                onClick={() => applyPreset("safe")}
                disabled={!snapshot}
              >
                Safe ~1.55
              </Button>
              <Button
                size="xs"
                variant="outline"
                className="border-zinc-800 bg-[#141416] text-zinc-300 hover:bg-zinc-800"
                onClick={() => applyPreset("trigger")}
                disabled={!snapshot}
              >
                Trigger ~1.18
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 px-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="supply-xlm" className="text-xs text-zinc-400">
                Supply XLM Collateral
              </Label>
              <Input
                id="supply-xlm"
                value={supplyXlm}
                onChange={(e) => setSupplyXlm(e.target.value)}
                className="border-zinc-800 bg-[#141416] font-mono text-sm text-zinc-100"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="borrow-usdc" className="text-xs text-zinc-400">
                Borrow Blend USDC
              </Label>
              <Input
                id="borrow-usdc"
                value={borrowUsdc}
                onChange={(e) => setBorrowUsdc(e.target.value)}
                className="border-zinc-800 bg-[#141416] font-mono text-sm text-zinc-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2.5 text-xs">
            <span className="text-zinc-400">Projected Post-Tx Safety Score</span>
            <Badge
              variant="outline"
              className={
                previewHf7 !== null && previewHf7 <= 11_500_000n
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              }
            >
              {previewHf7 !== null ? formatFixed7(previewHf7, 2) : "No Debt (∞)"}
            </Badge>
          </div>
        </CardContent>

        <CardFooter className="px-5">
          <Button
            className="w-full bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
            onClick={handleOpenPosition}
            disabled={!session}
          >
            Preview &amp; Open Protected Position
          </Button>
        </CardFooter>
      </Card>

      {/* Buffer Top-Up & Exit Hatch Card */}
      <Card className="border-border bg-card py-5">
        <CardHeader className="px-5 pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <ArrowRightLeft className="size-4 text-zinc-400" />
                Buffer, Repay &amp; Exit Hatch
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs text-zinc-500">
                Owner-only controls — bypass keeper pauses
              </CardDescription>
            </div>
            <Button
              size="xs"
              variant="destructive"
              onClick={handleExitNow}
              disabled={!session || !snapshot || (snapshot.debtUsdc7 === 0n && snapshot.collateralXlm7 === 0n)}
            >
              <LogOut className="size-3" /> Exit Now
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 px-5">
          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="swap-xlm" className="text-xs text-zinc-400">
                Swap XLM &rarr; Emergency USDC Buffer
              </Label>
              <Input
                id="swap-xlm"
                value={swapXlm}
                onChange={(e) => setSwapXlm(e.target.value)}
                className="border-zinc-800 bg-[#141416] font-mono text-sm text-zinc-100"
              />
            </div>
            <Button
              variant="outline"
              className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
              onClick={handleSwapXlmToUsdc}
              disabled={!session}
            >
              Top Up USDC
            </Button>
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="repay-usdc" className="text-xs text-zinc-400">
                Manual Repay Blend USDC Debt
              </Label>
              <Input
                id="repay-usdc"
                value={repayUsdc}
                onChange={(e) => setRepayUsdc(e.target.value)}
                className="border-zinc-800 bg-[#141416] font-mono text-sm text-zinc-100"
              />
            </div>
            <Button
              variant="outline"
              className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
              onClick={handleRepay}
              disabled={!session}
            >
              Repay
            </Button>
          </div>

          {errorMsg && (
            <Alert className="border-red-500/40 bg-red-500/10 py-2.5 text-zinc-100">
              <ShieldAlert className="size-4 text-red-400" />
              <AlertDescription className="text-xs text-red-300">{errorMsg}</AlertDescription>
            </Alert>
          )}

          {lastTx && (
            <div className="flex items-center justify-between rounded-md border border-zinc-800 bg-[#141416] px-3 py-2 text-xs">
              <span className="font-medium text-zinc-300">{lastTx.label}</span>
              <a
                href={stellarExpertTxUrl(lastTx.hash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-zinc-400 hover:text-zinc-100"
              >
                {lastTx.hash.slice(0, 12)}... <ExternalLink className="size-3" />
              </a>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
