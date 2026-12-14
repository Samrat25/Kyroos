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
} from "../wallet";
import type { TxPreviewSpec } from "./TxPreviewModal";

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
  if (snapshot.xlmPrice.pMin14 <= 0n || snapshot.usdcPrice.pMax14 <= 0n) return 0n;
  const totalCol7 = snapshot.collateralXlm7 + addCol7;
  const num = totalCol7 * snapshot.xlmPrice.pMin14 * snapshot.xlmReserve.cFactor7 * snapshot.usdcReserve.lFactor7;
  const den = snapshot.usdcPrice.pMax14 * 10_000_000n * targetHf7;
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
    return computeHealthFactor7(
      totalCol7,
      snapshot.xlmPrice.pMin14,
      snapshot.xlmReserve.cFactor7,
      totalDebt7,
      snapshot.usdcPrice.pMax14,
      snapshot.usdcReserve.lFactor7,
    );
  }, [snapshot, supplyXlm, borrowUsdc]);

  const MIN_INITIAL_HF7 = 10_500_000n;
  const RECOMMENDED_HF7 = 15_000_000n;
  const addCol7 = parseFixed7(supplyXlm);
  const parsedBorrow7 = parseFixed7(borrowUsdc);
  const borrowBelowMinHf = parsedBorrow7 > 0n && previewHf7 !== null && previewHf7 < MIN_INITIAL_HF7;

  const recommendedBorrow7 = useMemo(
    () => (snapshot ? computeMaxAdditionalBorrow7(snapshot, addCol7, RECOMMENDED_HF7) : null),
    [snapshot, addCol7],
  );
  const maxBorrow7 = useMemo(
    () => (snapshot ? computeMaxAdditionalBorrow7(snapshot, addCol7, MIN_INITIAL_HF7) : null),
    [snapshot, addCol7],
  );

  const applyPreset = (mode: "safe" | "trigger") => {
    if (!snapshot) return;
    const priceNum = Number(snapshot.xlmPrice.pMin14) / 1e14;
    const usdcPriceNum = Number(snapshot.usdcPrice.pMax14) / 1e14 || 1;
    const cFactor = Number(snapshot.xlmReserve.cFactor7) / 1e7 || 0.9;
    const lFactor = Number(snapshot.usdcReserve.lFactor7) / 1e7 || 0.95;
    const xlmAmt = 2500;
    const maxBorrowable = (xlmAmt * priceNum * cFactor * lFactor) / usdcPriceNum;
    const targetBorrow = mode === "safe" ? maxBorrowable / 1.55 : maxBorrowable / 1.18;
    setSupplyXlm(String(xlmAmt));
    setBorrowUsdc(Math.max(10, Math.floor(targetBorrow)).toString());
  };

  const handleOpenPosition = () => {
    if (!session || !targetAddr) return;
    const col7 = parseFixed7(supplyXlm);
    const debt7 = parseFixed7(borrowUsdc);
    if (col7 <= 0n && debt7 <= 0n) return;
    if (debt7 > 0n && previewHf7 !== null && previewHf7 < MIN_INITIAL_HF7) {
      setErrorMsg(
        `Borrow blocked: Projected Safety Score (${formatFixed7(previewHf7, 2)}) under live Reflector/RedStone prices must be at least 1.05 to avoid Blend Testnet mock-oracle mismatches.`,
      );
      return;
    }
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
      rawArgsJson: JSON.stringify({ vault: targetAddr, requests: reqs.map((r) => ({ ...r, amount7: r.amount7.toString() })) }, null, 2),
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
      rawArgsJson: JSON.stringify({ vault: targetAddr, token_in: "XLM", token_out: "Blend USDC", amount_in: in7.toString() }, null, 2),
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
    const repayAmt = snapshot.debtUsdc7 > 0n
      ? (snapshot.walletUsdcBalance7 >= snapshot.debtUsdc7 + 10_000n ? snapshot.debtUsdc7 + 10_000n : snapshot.walletUsdcBalance7)
      : 0n;
    if (repayAmt > 0n) {
      reqs.push({ address: cfg.tokens.blendUsdc, amount7: repayAmt, requestType: 5 });
    }
    const withdrawAmt = snapshot.debtUsdc7 <= repayAmt && snapshot.collateralXlm7 > 1_000_000n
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
        withdrawAmt > 0n ? `Withdraw ${(Number(withdrawAmt) / 1e7).toFixed(2)} XLM back to your account` : "Debt remains after partial repay; repay full debt to unlock all collateral",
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
    <div className="grid-2">
      <div className="card">
        <h3>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Landmark size={15} /> Live Blend TestnetV2 Position Builder
          </span>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="chip-btn compact" onClick={() => applyPreset("safe")} disabled={!snapshot}>
              Safe ~1.55
            </button>
            <button className="chip-btn compact" onClick={() => applyPreset("trigger")} disabled={!snapshot}>
              Trigger Test ~1.18
            </button>
          </div>
        </h3>
        <div className="grid-2">
          <div className="field-row">
            <label>Supply XLM Collateral</label>
            <input value={supplyXlm} onChange={(e) => setSupplyXlm(e.target.value)} />
          </div>
          <div className="field-row">
            <label>Borrow Blend USDC</label>
            <input value={borrowUsdc} onChange={(e) => setBorrowUsdc(e.target.value)} />
            {snapshot && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                <button
                  type="button"
                  className="chip-btn compact"
                  style={{ fontSize: 11 }}
                  onClick={() => setBorrowUsdc(formatBorrowInput7(recommendedBorrow7 ?? 0n))}
                >
                  Recommended (Safe ~1.50 HF): {formatFixed7(recommendedBorrow7 ?? 0n, 2)} USDC
                </button>
                <button
                  type="button"
                  className="chip-btn compact"
                  style={{ fontSize: 11 }}
                  onClick={() => setBorrowUsdc(formatBorrowInput7(maxBorrow7 ?? 0n))}
                >
                  Max (At Most ~1.05 HF): {formatFixed7(maxBorrow7 ?? 0n, 2)} USDC
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mono-row" style={{ marginBottom: 12 }}>
          <span>Projected Post-Tx Safety Score</span>
          <strong
            style={{
              color:
                previewHf7 !== null && previewHf7 < MIN_INITIAL_HF7
                  ? "#fca5a5"
                  : previewHf7 !== null && previewHf7 <= 11_500_000n
                    ? "#fcd34d"
                    : "#6ee7b7",
            }}
          >
            {previewHf7 !== null ? formatFixed7(previewHf7, 2) : "No Debt (∞)"}
          </strong>
        </div>

        {borrowBelowMinHf && previewHf7 !== null && (
          <div className="live-strip banner-crit" style={{ marginBottom: 12, fontSize: 12 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldAlert size={14} style={{ flexShrink: 0 }} />
              Borrow blocked: Projected Safety Score ({formatFixed7(previewHf7, 2)}) is below 1.05 at live Reflector/RedStone
              prices (prevents Testnet Blend mock-oracle divergence). Reduce Borrow USDC or add XLM collateral.
            </span>
          </div>
        )}

        <button
          className="primary-btn"
          style={{ width: "100%" }}
          onClick={handleOpenPosition}
          disabled={!session || borrowBelowMinHf}
        >
          Preview &amp; Open Protected Position
        </button>
      </div>

      <div className="card">
        <h3>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <ArrowRightLeft size={15} /> Buffer, Manual Repay &amp; Exit Hatch
          </span>
          <button
            className="danger-btn"
            style={{ minHeight: 32, padding: "4px 10px", fontSize: 12 }}
            onClick={handleExitNow}
            disabled={!session || !snapshot || (snapshot.debtUsdc7 === 0n && snapshot.collateralXlm7 === 0n)}
          >
            <LogOut size={12} /> Exit Now
          </button>
        </h3>

        <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 12 }}>
          <div className="field-row" style={{ flex: 1, margin: 0 }}>
            <label>Swap XLM &rarr; Emergency Cash Buffer (USDC)</label>
            <input value={swapXlm} onChange={(e) => setSwapXlm(e.target.value)} />
          </div>
          <button className="chip-btn" onClick={handleSwapXlmToUsdc} disabled={!session}>
            Top Up USDC
          </button>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 12 }}>
          <div className="field-row" style={{ flex: 1, margin: 0 }}>
            <label>Manual Repay Blend USDC Debt</label>
            <input value={repayUsdc} onChange={(e) => setRepayUsdc(e.target.value)} />
          </div>
          <button className="chip-btn" onClick={handleRepay} disabled={!session}>
            Repay
          </button>
        </div>

        {session?.kind === "external" && (
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 12 }}>
            <div className="field-row" style={{ flex: 1, margin: 0 }}>
              <label>Direct Deposit Blend USDC (Wallet &rarr; Vault)</label>
              <input value={depositUsdc} onChange={(e) => setDepositUsdc(e.target.value)} />
            </div>
            <button className="chip-btn" onClick={handleDepositUsdc}>
              Deposit USDC
            </button>
          </div>
        )}

        {activeSa && (
          <div
            style={{
              marginTop: 4,
              padding: 10,
              borderRadius: 8,
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <strong style={{ fontSize: 12 }}>Withdraw from Personal Vault &rarr; Wallet</strong>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  type="button"
                  className={`chip-btn compact ${withdrawAsset === "XLM" ? "active" : ""}`}
                  onClick={() => setWithdrawAsset("XLM")}
                >
                  XLM
                </button>
                <button
                  type="button"
                  className={`chip-btn compact ${withdrawAsset === "USDC" ? "active" : ""}`}
                  onClick={() => setWithdrawAsset("USDC")}
                >
                  USDC
                </button>
                {snapshot && (
                  <button
                    type="button"
                    className="chip-btn compact"
                    onClick={() => {
                      const raw = withdrawAsset === "XLM" ? snapshot.walletXlmBalance7 : snapshot.walletUsdcBalance7;
                      setWithdrawAmt((Number(raw) / 1e7).toFixed(4));
                    }}
                  >
                    Max
                  </button>
                )}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                style={{ width: 96 }}
                value={withdrawAmt}
                onChange={(e) => setWithdrawAmt(e.target.value)}
                aria-label="Withdraw amount"
              />
              <input
                style={{ flex: 1, minWidth: 140 }}
                value={withdrawDest}
                placeholder="Destination G... / C... address"
                onChange={(e) => setWithdrawDest(e.target.value)}
                aria-label="Withdraw destination address"
              />
              <button className="chip-btn compact" onClick={handleWithdrawToWallet}>
                Withdraw {withdrawAsset}
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="live-strip banner-crit" style={{ marginTop: 12, fontSize: 12 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldAlert size={14} /> {errorMsg}
            </span>
          </div>
        )}
        {lastTx && (
          <div style={{ marginTop: 12, fontSize: 12 }}>
            <strong>{lastTx.label}:</strong>{" "}
            <a
              href={stellarExpertTxUrl(lastTx.hash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "#93c5fd", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              {lastTx.hash.slice(0, 14)}... <ExternalLink size={12} />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
