import { useState } from "react";
import { CheckCircle2, Copy, Database, ExternalLink, Zap } from "lucide-react";
import { getTestnetConfig } from "@kyroos/sdk";
import type { TranslationDict } from "../i18n";
import {
  getActiveSmartAccountAddress,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  triggerKeeperProtectCheck,
  type ActiveSession,
} from "../wallet";
import { CrashSimulator } from "./CrashSimulator";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function CrashLab({ t, session, onTxSuccess }: Props) {
  const cfg = getTestnetConfig();
  const [protectLog, setProtectLog] = useState<string | null>(null);
  const [protectTx, setProtectTx] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const runLiveProtectProbe = async () => {
    const activeSa = getActiveSmartAccountAddress(session);
    if (!activeSa) {
      setProtectLog("Open a Protected Position or Arm Shield first to activate your Personal Vault.");
      return;
    }
    setBusy(true);
    setProtectLog("Running live KyroosProtector::protect() simulation on Stellar Testnet...");
    setProtectTx(null);
    try {
      const res = await triggerKeeperProtectCheck(activeSa, false);
      const via = res.source === "static-rpc" ? "Direct Browser RPC Sim" : "5s Keeper";
      if (res.executed && res.txHash) {
        setProtectTx(res.txHash);
        setProtectLog(`[${via}] Confirmed on Stellar Testnet! Stage 1/2 protection executed.`);
        onTxSuccess("Live Testnet protection confirmed!", res.txHash);
      } else if (res.simulated) {
        if (res.refused) {
          setProtectLog(`[${via}] Refused Stage 2 swap due to thin-pool slippage guard (collateral kept intact).`);
        } else {
          const beforeStr = res.hfBefore7 ? (Number(res.hfBefore7) / 1e7).toFixed(2) : "—";
          const afterStr = res.hfAfter7 ? (Number(res.hfAfter7) / 1e7).toFixed(2) : "—";
          setProtectLog(`[${via}] Simulation succeeded: HF ${beforeStr} -> ${afterStr} ready for rescue!`);
        }
      } else {
        setProtectLog(
          res.healthy
            ? `[${via}] On-chain invariant #1205 HealthyPosition — Safety Score is above your Trigger HF.`
            : res.error
              ? `[${via}] On-chain response: ${res.error}`
              : `[${via}] Simulation completed.`,
        );
      }
    } catch (err) {
      setProtectLog(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const registryItems = [
    { label: "KyroosProtector (Live Testnet)", id: cfg.kyroos.kyroosProtector, note: "Stage 1 Reserve-First + Stage 2 Mode B + activate_policy()" },
    { label: "KyroosPolicy (Live Testnet)", id: cfg.kyroos.kyroosPolicy, note: "OZ v0.8.0 Policy (cooldown, daily cap, allowlist & set_paused)" },
    { label: "DualOracleGuard (Live Testnet)", id: cfg.kyroos.dualOracleGuard, note: "Reflector TWAP + RedStone agreement band (pure getter)" },
    { label: "RedStoneSep40Adapter (Live Testnet)", id: cfg.kyroos.redstoneSep40Adapter, note: "8-dec RedStone -> 14-dec SEP-40 facade" },
    { label: "SwapAdapter (Live Testnet)", id: cfg.kyroos.swapAdapter, note: "Soroswap Router adapter respecting policy destinations" },
    { label: "Blend V2 Pool (TestnetV2)", id: cfg.blendV2.pool, note: "Live Blend TestnetV2 pool (XLM & Blend USDC)" },
    { label: "Reflector SEP-40 (CEX/DEX)", id: cfg.oracles.reflectorExternalCexDex, note: "Primary 14-decimal 5-minute tick oracle" },
    { label: "OZ v0.8.0 WebAuthn Verifier", id: cfg.ozSmartAccountV080.webauthnVerifier, note: `WASM ${cfg.ozSmartAccountV080.wasmHash.slice(0, 14)}...` },
  ];

  const copyId = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="live-strip banner-info">
        <span>
          <strong>Public Crash Lab:</strong> Historical Nov–Dec 2026 trajectory simulator + direct live Testnet trigger
          probe (zero mock telemetry).
        </span>
        <button className="primary-btn" style={{ minHeight: 36, padding: "6px 12px" }} onClick={runLiveProtectProbe} disabled={busy}>
          <Zap size={14} /> {busy ? "Checking On-Chain..." : "Trigger Live Protect Check"}
        </button>
      </div>

      {protectLog && (
        <div className="live-strip">
          <span style={{ fontSize: 13 }}>{protectLog}</span>
          {protectTx && (
            <a href={stellarExpertTxUrl(protectTx)} target="_blank" rel="noreferrer" style={{ color: "#6ee7b7" }}>
              Stellar Expert Tx <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      <CrashSimulator title={t.simTitle} />

      <div className="card">
        <h3>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Database size={15} /> Verified Live Stellar Testnet Registry
          </span>
          <span className="pill pill-ok">On-Chain Protocol 25+</span>
        </h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {registryItems.map((item) => (
            <div key={item.label} className="mono-row">
              <div>
                <div style={{ fontWeight: 700 }}>{item.label}</div>
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{item.note}</div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="mono-addr" style={{ fontSize: 12 }}>{item.id}</span>
                <a
                  href={stellarExpertContractUrl(item.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="chip-btn compact"
                  title="Inspect on Stellar Expert"
                >
                  <ExternalLink size={13} />
                </a>
                <button className="chip-btn compact" onClick={() => copyId(item.id)} title="Copy ID">
                  {copiedId === item.id ? <CheckCircle2 size={13} color="#1f8a4c" /> : <Copy size={13} />}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
