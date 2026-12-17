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
  buildVaultPreflightSteps,
  depositAssetToVaultWithWallet,
  estimateVaultCallFee,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  stellarExpertTxUrl,
  submitSessionContractCall,
  withdrawTokenFromVault,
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
  const activeSa = getActiveSmartAccountAddress(session);
  const [supplyXlm, setSupplyXlm] = useState("2500");
  const [borrowUsdc, setBorrowUsdc] = useState("150");
  const [minBorrowHfInput, setMinBorrowHfInput] = useState<string>(() => resolveDefaultMinBorrowHf());
  const [swapXlm, setSwapXlm] = useState("100");
  const [repayUsdc, setRepayUsdc] = useState("25");
  const [depositUsdc, setDepositUsdc] = useState("50");
  const [withdrawAsset, setWithdrawAsset] = useState<"XLM" | "USDC">("XLM");
  const [withdrawAmt, setWithdrawAmt] = useState("100");
  const [withdrawDest, setWithdrawDest] = useState(
    session?.kind === "external" ? session.address : "",
  );
  const [lastTx, setLastTx] = useState<{ label: string; hash: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const previewHf7 = useMemo(() => {
    if (!snapshot) return null;
    const addCol7 = parseFixed7(supplyXlm);
    const addDebt7 = parseFixed7(borrowUsdc);
    const totalCol7 = snapshot.collateralXlm7 + addCol7;
    const totalDebt7 = snapshot.debtUsdc7 + addDebt7;
    if (totalDebt7 <= 0n) return null;
    const xlmP = snapshot.xlmPrice.pMin14;
    const usdcP = snapshot.usdcPrice.pMax14;
    if (xlmP === null || usdcP === null) return null;
    return computeHealthFactor7(
      totalCol7,
      xlmP,
      snapshot.xlmReserve.cFactor7,
      totalDebt7,
      usdcP,
      snapshot.usdcReserve.lFactor7,
    );
  }, [snapshot, supplyXlm, borrowUsdc]);

  const parsedMinHf7 = parseFixed7(minBorrowHfInput);
  const minInitialHf7 =
    parsedMinHf7 >= 10_500_000n && parsedMinHf7 <= 20_000_000n ? parsedMinHf7 : 12_500_000n;
  const RECOMMENDED_HF7 = 15_000_000n;
  const addCol7 = parseFixed7(supplyXlm);
  const parsedBorrow7 = parseFixed7(borrowUsdc);
  const oracleUnavailableForBorrow =
    parsedBorrow7 > 0n &&
    (!snapshot || snapshot.xlmPrice.pMin14 === null || snapshot.usdcPrice.pMax14 === null);
  const borrowBelowMinHf = parsedBorrow7 > 0n && previewHf7 !== null && previewHf7 < minInitialHf7;

  const recommendedBorrow7 = useMemo(
    () => (snapshot ? computeMaxAdditionalBorrow7(snapshot, addCol7, RECOMMENDED_HF7) : null),
    [snapshot, addCol7],
  );
  const maxBorrow7 = useMemo(
    () => (snapshot ? computeMaxAdditionalBorrow7(snapshot, addCol7, minInitialHf7) : null),
    [snapshot, addCol7, minInitialHf7],
  );

  const applyPreset = (mode: "safe" | "buffer") => {
    if (!snapshot || snapshot.xlmPrice.pMin14 === null || snapshot.usdcPrice.pMax14 === null) return;
    const xlmAmt7 = 25_000_000_000n; // 2,500 XLM
    const targetHf7 = mode === "safe" ? 15_500_000n : Math.max(13_000_000, Number(minInitialHf7)) === 13_000_000 ? 13_000_000n : minInitialHf7 + 500_000n;
    const maxAdd = computeMaxAdditionalBorrow7(snapshot, xlmAmt7 - snapshot.collateralXlm7, BigInt(targetHf7));
    setSupplyXlm("2500");
    setBorrowUsdc(formatBorrowInput7(maxAdd));
  };

  const handleOpenPosition = () => {
    if (!session || !targetAddr) return;
    const col7 = parseFixed7(supplyXlm);
    const debt7 = parseFixed7(borrowUsdc);
    if (col7 <= 0n && debt7 <= 0n) return;
    if (oracleUnavailableForBorrow) {
      setErrorMsg("Borrow blocked: Dual-oracle price feeds are currently unavailable. Wait for live Reflector/RedStone telemetry.");
      return;
    }
    if (debt7 > 0n && previewHf7 !== null && previewHf7 < minInitialHf7) {
      setErrorMsg(
        `Borrow blocked: Projected Safety Score (${formatFixed7(previewHf7, 2)}) under live Reflector/RedStone prices must be at least ${formatFixed7(minInitialHf7, 2)}.`,
      );
      return;
    }
    setErrorMsg(null);

    const reqs: Array<{ address: string; amount7: bigint; requestType: 2 | 4 }> = [];
    if (col7 > 0n) reqs.push({ address: cfg.tokens.xlmSac, amount7: col7, requestType: 2 });
    if (debt7 > 0n) reqs.push({ address: cfg.tokens.blendUsdc, amount7: debt7, requestType: 4 });

    onRequestPreview({
      title: "Open Protected Position (Testnet demo pool)",
      contractId: cfg.blendV2.pool,
      method: "submit",
      summaryLines: [
        `Supply ${supplyXlm} XLM collateral to Testnet demo pool & borrow ${borrowUsdc} Blend USDC`,
        session.kind === "external"
          ? `Uses your non-custodial Personal Vault & moves needed ${supplyXlm} XLM from Wallet ${session.address.slice(0, 6)}...`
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
      estimateFee: activeSa
        ? () => {
            const v = Address.fromString(activeSa).toScVal();
            return estimateVaultCallFee(session, cfg.blendV2.pool, "submit", [v, v, v, encodeBlendRequests(reqs)]);
          }
        : undefined,
      steps:
        session.kind === "external"
          ? buildVaultPreflightSteps({
              session,
              requiredXlm7: col7,
              currentVaultXlm7: snapshot?.walletXlmBalance7 ?? 0n,
              onSessionUpdated,
              finalStep: {
                id: "blend-submit",
                label: "Open Position on Blend V2",
                detail: `Supply ${supplyXlm} XLM & Borrow $${borrowUsdc} USDC`,
                buttonText: "Open Blend Position (Wallet Popup)",
                run: async (readySession, vaultId) => {
                  const vaultVal = Address.fromString(vaultId).toScVal();
                  const res = await submitSessionContractCall(readySession, cfg.blendV2.pool, "submit", [
                    vaultVal,
                    vaultVal,
                    vaultVal,
                    encodeBlendRequests(reqs),
                  ]);
                  setLastTx({ label: "Protected Position Opened", hash: res.hash });
                  onTxSuccess(`Opened Blend V2 position (${supplyXlm} XLM / $${borrowUsdc} USDC)`, res.hash);
                  return { hash: res.hash };
                },
              },
            })
          : undefined,
      onConfirm:
        session.kind === "smart-account"
          ? async () => {
              try {
                const vaultVal = Address.fromString(targetAddr).toScVal();
                const res = await submitSessionContractCall(session, cfg.blendV2.pool, "submit", [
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
              }
            }
          : undefined,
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
      estimateFee: activeSa
        ? () =>
            estimateVaultCallFee(session, cfg.kyroos.swapAdapter, "swap_exact_in", [
              Address.fromString(activeSa).toScVal(),
              Address.fromString(cfg.tokens.xlmSac).toScVal(),
              Address.fromString(cfg.tokens.blendUsdc).toScVal(),
              nativeToScVal(in7, { type: "i128" }),
              nativeToScVal(1n, { type: "i128" }),
              nativeToScVal(BigInt(Math.floor(Date.now() / 1000) + 300), { type: "u64" }),
            ])
        : undefined,
      steps:
        session.kind === "external"
          ? buildVaultPreflightSteps({
              session,
              requiredXlm7: in7,
              currentVaultXlm7: snapshot?.walletXlmBalance7 ?? 0n,
              onSessionUpdated,
              finalStep: {
                id: "soroswap-topup",
                label: "Swap XLM -> Blend USDC",
                detail: "Soroswap Testnet Router -> Vault",
                buttonText: "Swap to USDC Reserve (Wallet Popup)",
                run: async (readySession, vaultId) => {
                  const deadline = Math.floor(Date.now() / 1000) + 300;
                  const res = await submitSessionContractCall(
                    readySession,
                    cfg.kyroos.swapAdapter,
                    "swap_exact_in",
                    [
                      Address.fromString(vaultId).toScVal(),
                      Address.fromString(cfg.tokens.xlmSac).toScVal(),
                      Address.fromString(cfg.tokens.blendUsdc).toScVal(),
                      nativeToScVal(in7, { type: "i128" }),
                      nativeToScVal(1n, { type: "i128" }),
                      nativeToScVal(BigInt(deadline), { type: "u64" }),
                    ],
                  );
                  setLastTx({ label: "Emergency Buffer Swapped", hash: res.hash });
                  onTxSuccess(`Added Blend USDC to Emergency Cash Buffer`, res.hash);
                  return { hash: res.hash };
                },
              },
            })
          : undefined,
      onConfirm:
        session.kind === "smart-account"
          ? async () => {
              const deadline = Math.floor(Date.now() / 1000) + 300;
              const res = await submitSessionContractCall(session, cfg.kyroos.swapAdapter, "swap_exact_in", [
                Address.fromString(targetAddr).toScVal(),
                Address.fromString(cfg.tokens.xlmSac).toScVal(),
                Address.fromString(cfg.tokens.blendUsdc).toScVal(),
                nativeToScVal(in7, { type: "i128" }),
                nativeToScVal(1n, { type: "i128" }),
                nativeToScVal(BigInt(deadline), { type: "u64" }),
              ]);
              setLastTx({ label: "Emergency Buffer Swapped", hash: res.hash });
              onTxSuccess(`Added Blend USDC to Emergency Cash Buffer`, res.hash);
            }
          : undefined,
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
      estimateFee: () =>
        estimateVaultCallFee(session, cfg.blendV2.pool, "submit", [
          userVal,
          userVal,
          userVal,
          encodeBlendRequests([{ address: cfg.tokens.blendUsdc, amount7: amt7, requestType: 5 }]),
        ]),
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
      estimateFee: () =>
        estimateVaultCallFee(session, cfg.blendV2.pool, "submit", [
          userVal,
          userVal,
          userVal,
          encodeBlendRequests(reqs),
        ]),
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

  const handleDepositUsdc = () => {
    if (!session || session.kind !== "external") return;
    const amt7 = parseFixed7(depositUsdc);
    if (amt7 <= 0n) return;
    setErrorMsg(null);
    onRequestPreview({
      title: "Deposit Blend USDC Reserve (Wallet -> Vault)",
      contractId: cfg.tokens.blendUsdc,
      method: "transfer",
      summaryLines: [
        `Transfers ${depositUsdc} Blend USDC directly from Wallet ${session.address.slice(0, 6)}... into your Personal Vault`,
        "Feeds Stage 1 Reserve-First defense with 0% DEX swap fee",
      ],
      bounds: ["Non-custodial: USDC stays inside your own isolated v0.8.0 Vault"],
      worstCaseCost: `${depositUsdc} USDC + ~0.02 XLM Soroban fee from Wallet ${session.address.slice(0, 6)}...`,
      rawArgsJson: JSON.stringify(
        { from: session.address, to_vault: activeSa ?? "auto", amount_usdc_7: amt7.toString() },
        null,
        2,
      ),
      onConfirm: async () => {
        try {
          const res = await depositAssetToVaultWithWallet(session, cfg.tokens.blendUsdc, amt7, onProgress);
          onSessionUpdated(res.session);
          setLastTx({ label: "USDC Reserve Deposited", hash: res.hash });
          onTxSuccess(`Deposited $${depositUsdc} Blend USDC to Personal Vault`, res.hash);
        } finally {
          onProgress(null);
        }
      },
    });
  };

  const handleWithdrawToWallet = () => {
    if (!session || !activeSa) return;
    const dest = (withdrawDest.trim() || (session.kind === "external" ? session.address : "")).trim();
    if (!dest.startsWith("G") && !dest.startsWith("C")) {
      setErrorMsg("Enter a valid destination Stellar address (G... or C...)");
      return;
    }
    const amt7 = parseFixed7(withdrawAmt);
    if (amt7 <= 0n) return;
    setErrorMsg(null);
    const assetId = withdrawAsset === "XLM" ? cfg.tokens.xlmSac : cfg.tokens.blendUsdc;
    const xferArgs = [
      Address.fromString(activeSa).toScVal(),
      Address.fromString(dest).toScVal(),
      nativeToScVal(amt7, { type: "i128" }),
    ];

    onRequestPreview({
      title: `Withdraw ${withdrawAmt} ${withdrawAsset} (Vault -> Wallet)`,
      contractId: assetId,
      method: "transfer",
      summaryLines: [
        `Sends ${withdrawAmt} ${withdrawAsset} from Personal Vault (${activeSa.slice(0, 6)}...) back to ${dest.slice(0, 6)}...${dest.slice(-4)}`,
        "Owner-only self-custody transfer — works anytime even if shield is armed",
      ],
      bounds: ["Requires owner signature (Wallet popup or Passkey); Keepers can NEVER call this"],
      worstCaseCost:
        session.kind === "external"
          ? `~0.02 XLM fee deducted from Wallet ${session.address.slice(0, 6)}...`
          : "~0.02 XLM network fee",
      rawArgsJson: JSON.stringify(
        { from_vault: activeSa, to: dest, asset: withdrawAsset, amount_7: amt7.toString() },
        null,
        2,
      ),
      estimateFee: () => estimateVaultCallFee(session, assetId, "transfer", xferArgs),
      onConfirm: async () => {
        const res = await withdrawTokenFromVault(session, assetId, dest, amt7);
        setLastTx({ label: `Withdrew ${withdrawAmt} ${withdrawAsset}`, hash: res.hash });
        onTxSuccess(`Withdrew ${withdrawAmt} ${withdrawAsset} back to ${dest.slice(0, 6)}...`, res.hash);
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
                Testnet demo pool Position Builder
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs text-zinc-500">
                Demo environment only — Kyroos is a protection layer, not a lender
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
                onClick={() => applyPreset("buffer")}
                disabled={!snapshot}
              >
                Buffer ~1.30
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
              {snapshot && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="h-auto border-zinc-800 bg-[#141416] px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                    onClick={() => setBorrowUsdc(formatBorrowInput7(recommendedBorrow7 ?? 0n))}
                  >
                    Recommended (Safe ~1.50 HF): {formatFixed7(recommendedBorrow7 ?? 0n, 2)} USDC
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className="h-auto border-zinc-800 bg-[#141416] px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                    onClick={() => setBorrowUsdc(formatBorrowInput7(maxBorrow7 ?? 0n))}
                  >
                    Max (At Most ~{formatFixed7(minInitialHf7, 2)} HF): {formatFixed7(maxBorrow7 ?? 0n, 2)} USDC
                  </Button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2 text-xs">
            <Label htmlFor="min-borrow-hf-cap" className="text-[11px] text-zinc-400">
              App Borrow Cap (min HF)
            </Label>
            <Input
              id="min-borrow-hf-cap"
              value={minBorrowHfInput}
              onChange={(e) => setMinBorrowHfInput(e.target.value)}
              className="h-7 w-20 border-zinc-800 bg-[#0e0e10] text-right font-mono text-xs text-zinc-100"
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2.5 text-xs">
            <span className="text-zinc-400">Projected Post-Tx Safety Score</span>
            <Badge
              variant="outline"
              className={
                previewHf7 !== null && previewHf7 < minInitialHf7
                  ? "border-red-500/30 bg-red-500/10 text-red-400"
                  : previewHf7 !== null && previewHf7 <= 13_000_000n
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
              }
            >
              {previewHf7 !== null
                ? formatFixed7(previewHf7, 2)
                : oracleUnavailableForBorrow
                  ? "Unavailable"
                  : "No Debt (∞)"}
            </Badge>
          </div>

          {oracleUnavailableForBorrow && (
            <Alert className="border-red-500/40 bg-red-500/10 py-2.5 text-zinc-100">
              <ShieldAlert className="size-4 text-red-400" />
              <AlertDescription className="text-xs text-red-300">
                Borrow blocked: Oracle price feeds are unavailable. Borrowing is disabled until Reflector and RedStone return live prices.
              </AlertDescription>
            </Alert>
          )}

          {borrowBelowMinHf && previewHf7 !== null && (
            <Alert className="border-red-500/40 bg-red-500/10 py-2.5 text-zinc-100">
              <ShieldAlert className="size-4 text-red-400" />
              <AlertDescription className="text-xs text-red-300">
                Borrow blocked: Projected Safety Score ({formatFixed7(previewHf7, 2)}) is below the{" "}
                {formatFixed7(minInitialHf7, 2)} app borrow cap at live Reflector/RedStone prices. Reduce Borrow USDC
                or add XLM collateral.
              </AlertDescription>
            </Alert>
          )}
        </CardContent>

        <CardFooter className="px-5">
          <Button
            className="w-full bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
            onClick={handleOpenPosition}
            disabled={!session || borrowBelowMinHf || oracleUnavailableForBorrow}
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

          {session?.kind === "external" && (
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="deposit-usdc" className="text-xs text-zinc-400">
                  Direct Deposit Blend USDC (Wallet &rarr; Vault)
                </Label>
                <Input
                  id="deposit-usdc"
                  value={depositUsdc}
                  onChange={(e) => setDepositUsdc(e.target.value)}
                  className="border-zinc-800 bg-[#141416] font-mono text-sm text-zinc-100"
                />
              </div>
              <Button
                variant="outline"
                className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
                onClick={handleDepositUsdc}
              >
                Deposit USDC
              </Button>
            </div>
          )}

          {activeSa && (
            <div className="space-y-2.5 rounded-lg border border-zinc-800 bg-[#141416] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">Withdraw from Personal Vault &rarr; Wallet</span>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className={
                      withdrawAsset === "XLM"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-zinc-800 bg-[#18181b] text-zinc-400 hover:bg-zinc-800"
                    }
                    onClick={() => setWithdrawAsset("XLM")}
                  >
                    XLM
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    className={
                      withdrawAsset === "USDC"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                        : "border-zinc-800 bg-[#18181b] text-zinc-400 hover:bg-zinc-800"
                    }
                    onClick={() => setWithdrawAsset("USDC")}
                  >
                    USDC
                  </Button>
                  {snapshot && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      className="border-zinc-800 bg-[#18181b] text-zinc-300 hover:bg-zinc-800"
                      onClick={() => {
                        const raw = withdrawAsset === "XLM" ? snapshot.walletXlmBalance7 : snapshot.walletUsdcBalance7;
                        setWithdrawAmt((Number(raw) / 1e7).toFixed(4));
                      }}
                    >
                      Max
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={withdrawAmt}
                  onChange={(e) => setWithdrawAmt(e.target.value)}
                  aria-label="Withdraw amount"
                  className="w-24 border-zinc-800 bg-[#18181b] font-mono text-xs text-zinc-100"
                />
                <Input
                  value={withdrawDest}
                  placeholder="Destination G... / C... address"
                  onChange={(e) => setWithdrawDest(e.target.value)}
                  aria-label="Withdraw destination address"
                  className="min-w-[140px] flex-1 border-zinc-800 bg-[#18181b] font-mono text-xs text-zinc-100"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
                  onClick={handleWithdrawToWallet}
                >
                  Withdraw {withdrawAsset}
                </Button>
              </div>
            </div>
          )}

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
