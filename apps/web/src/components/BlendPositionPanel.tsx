import { useMemo, useState } from "react";
import { ArrowRightLeft, ExternalLink, Landmark, RefreshCw, ShieldAlert } from "lucide-react";
import { Address, nativeToScVal } from "@stellar/stellar-sdk";
import {
  computeHealthFactor7,
  encodeBlendRequests,
  formatFixed7,
  getTestnetConfig,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { stellarExpertTxUrl, submitSessionContractCall, type ActiveSession } from "../wallet";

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
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function BlendPositionPanel({ session, snapshot, onTxSuccess }: Props) {
  const cfg = getTestnetConfig();
  const [supplyXlm, setSupplyXlm] = useState("2500");
  const [borrowUsdc, setBorrowUsdc] = useState("150");
  const [swapXlm, setSwapXlm] = useState("100");
  const [repayUsdc, setRepayUsdc] = useState("25");
  const [busy, setBusy] = useState<string | null>(null);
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
    const xlmAmt = 2000;
    const maxBorrowable = xlmAmt * priceNum * 0.9 * 0.95;
    const targetBorrow = mode === "safe" ? maxBorrowable / 1.55 : maxBorrowable / 1.18;
    setSupplyXlm(String(xlmAmt));
    setBorrowUsdc(Math.max(10, Math.floor(targetBorrow)).toString());
  };

  const handleOpenPosition = async () => {
    if (!session) return;
    const col7 = parseFixed7(supplyXlm);
    const debt7 = parseFixed7(borrowUsdc);
    if (col7 <= 0n && debt7 <= 0n) return;

    setBusy("Submitting Blend V2 Supply + Borrow...");
    setErrorMsg(null);
    try {
      const reqs: Array<{ address: string; amount7: bigint; requestType: 2 | 4 }> = [];
      if (col7 > 0n) {
        reqs.push({ address: cfg.tokens.xlmSac, amount7: col7, requestType: 2 });
      }
      if (debt7 > 0n) {
        reqs.push({ address: cfg.tokens.blendUsdc, amount7: debt7, requestType: 4 });
      }
      const userVal = Address.fromString(session.address).toScVal();
      const res = await submitSessionContractCall(session, cfg.blendV2.pool, "submit", [
        userVal,
        userVal,
        userVal,
        encodeBlendRequests(reqs),
      ]);
      setLastTx({ label: "Blend V2 Position Updated", hash: res.hash });
      onTxSuccess(`Blend V2 position confirmed (${supplyXlm} XLM / $${borrowUsdc} USDC)`, res.hash);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleRepay = async () => {
    if (!session) return;
    const amt7 = parseFixed7(repayUsdc);
    if (amt7 <= 0n) return;
    setBusy("Submitting Blend V2 Repay...");
    setErrorMsg(null);
    try {
      const userVal = Address.fromString(session.address).toScVal();
      const res = await submitSessionContractCall(session, cfg.blendV2.pool, "submit", [
        userVal,
        userVal,
        userVal,
        encodeBlendRequests([{ address: cfg.tokens.blendUsdc, amount7: amt7, requestType: 5 }]),
      ]);
      setLastTx({ label: "Blend V2 Repay Confirmed", hash: res.hash });
      onTxSuccess(`Repaid $${repayUsdc} USDC on Blend V2`, res.hash);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSwapXlmToUsdc = async () => {
    if (!session) return;
    const in7 = parseFixed7(swapXlm);
    if (in7 <= 0n) return;
    setBusy("Swapping XLM → Blend USDC via Soroswap Adapter...");
    setErrorMsg(null);
    try {
      const deadline = Math.floor(Date.now() / 1000) + 300;
      const res = await submitSessionContractCall(session, cfg.kyroos.swapAdapter, "swap_exact_in", [
        Address.fromString(session.address).toScVal(),
        Address.fromString(cfg.tokens.xlmSac).toScVal(),
        Address.fromString(cfg.tokens.blendUsdc).toScVal(),
        nativeToScVal(in7, { type: "i128" }),
        nativeToScVal(1n, { type: "i128" }),
        nativeToScVal(BigInt(deadline), { type: "u64" }),
      ]);
      setLastTx({ label: "Reserve USDC Swapped", hash: res.hash });
      onTxSuccess(`Swapped ${swapXlm} XLM into USDC Reserve Buffer`, res.hash);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="grid-4">
        <div className="card">
          <h3>Wallet XLM</h3>
          <div className="big-metric">{snapshot ? formatFixed7(snapshot.walletXlmBalance7, 2) : "—"} XLM</div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Gas & collateral source</div>
        </div>
        <div className="card">
          <h3>Stage 1 USDC Reserve</h3>
          <div className="big-metric" style={{ color: "var(--emerald)" }}>
            ${snapshot ? formatFixed7(snapshot.walletUsdcBalance7, 2) : "—"}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>Idle in account (0 bps fee)</div>
        </div>
        <div className="card">
          <h3>Blend V2 Collateral</h3>
          <div className="big-metric">{snapshot ? formatFixed7(snapshot.collateralXlm7, 2) : "—"} XLM</div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
            c_factor {snapshot ? (Number(snapshot.xlmReserve.cFactor7) / 1e7).toFixed(2) : "0.90"}
          </div>
        </div>
        <div className="card">
          <h3>Blend V2 Debt</h3>
          <div className="big-metric" style={{ color: snapshot && snapshot.debtUsdc7 > 0n ? "var(--amber)" : "var(--text)" }}>
            ${snapshot ? formatFixed7(snapshot.debtUsdc7, 2) : "—"}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
            l_factor {snapshot ? (Number(snapshot.usdcReserve.lFactor7) / 1e7).toFixed(2) : "0.95"}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Landmark size={15} /> Open / Top Up Blend TestnetV2 Position
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="chip-btn" onClick={() => applyPreset("safe")} disabled={!snapshot}>
                Safe ~1.55 HF
              </button>
              <button className="chip-btn" onClick={() => applyPreset("trigger")} disabled={!snapshot}>
                Trigger Test ~1.18 HF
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
            </div>
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              padding: "10px 12px",
              borderRadius: 10,
              background: "var(--surface-2)",
              margin: "10px 0 12px",
              fontSize: 13,
            }}
          >
            <span>Projected Post-Tx Health Factor</span>
            <strong
              style={{
                color:
                  previewHf7 === null
                    ? "var(--muted)"
                    : previewHf7 <= 11_500_000n
                      ? "var(--amber)"
                      : "var(--emerald)",
              }}
            >
              {previewHf7 !== null ? formatFixed7(previewHf7, 4) : "No Debt (∞)"}
            </strong>
          </div>

          <button
            className="primary-btn"
            style={{ width: "100%" }}
            onClick={handleOpenPosition}
            disabled={!session || Boolean(busy)}
          >
            {busy && busy.includes("Supply") ? <RefreshCw size={14} /> : null}{" "}
            Supply XLM + Borrow USDC (1 Atomic Blend Tx)
          </button>
          {!session && (
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
              Create a Passkey Smart Account or connect a Stellar wallet in the top bar first.
            </div>
          )}
        </div>

        <div className="card">
          <h3>
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <ArrowRightLeft size={15} /> Stage 1 Reserve Buffer & Debt Repay
            </span>
          </h3>
          <p style={{ marginTop: 0, fontSize: 13, color: "var(--muted)", lineHeight: 1.5 }}>
            Holding Blend USDC inside your account lets Kyroos defend your Health Factor in Stage 1 with{" "}
            <strong>0 bps DEX slippage</strong> and no collateral sale.
          </p>

          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", marginBottom: 14 }}>
            <div className="field-row" style={{ flex: 1, margin: 0 }}>
              <label>Swap XLM → Blend USDC (Soroswap)</label>
              <input value={swapXlm} onChange={(e) => setSwapXlm(e.target.value)} />
            </div>
            <button
              className="chip-btn"
              style={{ height: 38, padding: "0 14px" }}
              onClick={handleSwapXlmToUsdc}
              disabled={!session || Boolean(busy)}
            >
              Swap XLM → USDC
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
            <div className="field-row" style={{ flex: 1, margin: 0 }}>
              <label>Repay Blend USDC Debt</label>
              <input value={repayUsdc} onChange={(e) => setRepayUsdc(e.target.value)} />
            </div>
            <button
              className="chip-btn"
              style={{ height: 38, padding: "0 14px" }}
              onClick={handleRepay}
              disabled={!session || Boolean(busy)}
            >
              Repay USDC
            </button>
          </div>

          {busy && (
            <div style={{ marginTop: 12, fontSize: 12, color: "var(--accent)" }}>{busy}</div>
          )}
          {errorMsg && (
            <div
              style={{
                marginTop: 12,
                padding: "8px 10px",
                borderRadius: 8,
                background: "rgba(244,63,94,0.12)",
                color: "#fda4af",
                fontSize: 12,
                display: "flex",
                gap: 6,
                alignItems: "center",
              }}
            >
              <ShieldAlert size={14} /> {errorMsg}
            </div>
          )}
          {lastTx && (
            <div style={{ marginTop: 12, fontSize: 12 }}>
              <strong>{lastTx.label}:</strong>{" "}
              <a
                href={stellarExpertTxUrl(lastTx.hash)}
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                {lastTx.hash.slice(0, 12)}... <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
