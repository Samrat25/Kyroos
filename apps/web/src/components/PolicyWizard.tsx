import { useEffect, useMemo, useState } from "react";
import { Address, xdr } from "@stellar/stellar-sdk";
import { ExternalLink, Pause, Play, ShieldCheck, Zap } from "lucide-react";
import {
  encodeKyroosAccountParams,
  formatFixed7,
  getTestnetConfig,
  validatePolicyDraft,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import {
  registerAccountWithKeeper,
  stellarExpertTxUrl,
  submitSessionContractCall,
  triggerKeeperProtectCheck,
  type ActiveSession,
} from "../wallet";

function parseFixed7(value: string): bigint {
  const cleaned = value.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return 0n;
  const [whole = "0", frac = ""] = cleaned.split(".");
  const padded = (frac + "0000000").slice(0, 7);
  return BigInt(whole) * 10_000_000n + BigInt(padded);
}

interface Props {
  title: string;
  signLabel: string;
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function PolicyWizard({ title, signLabel, session, snapshot, onTxSuccess }: Props) {
  const cfg = getTestnetConfig();
  const [smartAccount, setSmartAccount] = useState(
    session?.kind === "smart-account" ? session.address : "",
  );
  const [triggerHf, setTriggerHf] = useState("1.15");
  const [targetHf, setTargetHf] = useState("1.30");
  const [maxCostBps, setMaxCostBps] = useState("200");
  const [maxRepayUsd, setMaxRepayUsd] = useState("5000");
  const [dailyCapUsd, setDailyCapUsd] = useState("10000");
  const [cooldownLedgers, setCooldownLedgers] = useState("12");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (session?.kind === "smart-account") {
      setSmartAccount(session.address);
    }
  }, [session]);

  const draft = useMemo(() => {
    return {
      smartAccount: smartAccount || cfg.kyroos.kyroosProtector,
      triggerHf7: parseFixed7(triggerHf),
      targetHf7: parseFixed7(targetHf),
      maxCostBps: /^\d+$/.test(maxCostBps.trim()) ? BigInt(maxCostBps.trim()) : 0n,
      maxRepayPerAction7: parseFixed7(maxRepayUsd),
      dailyCap7: parseFixed7(dailyCapUsd),
      cooldownLedgers: Number(cooldownLedgers || "12"),
    };
  }, [smartAccount, triggerHf, targetHf, maxCostBps, maxRepayUsd, dailyCapUsd, cooldownLedgers, cfg]);

  const errors = useMemo(() => validatePolicyDraft(draft), [draft]);
  const livePolicy = snapshot?.policyState ?? null;

  const decodedPreview = useMemo(() => {
    return JSON.stringify(
      {
        authSchema: "OpenZeppelin stellar-accounts v0.8.0",
        atomicCall: "KyroosProtector::activate_policy (installs 5 CallContract zero-signer rules)",
        smartAccount: smartAccount || "(create Passkey Smart Account first)",
        protector: cfg.kyroos.kyroosProtector,
        blend_pool: cfg.blendV2.pool,
        swap_adapter: cfg.kyroos.swapAdapter,
        trigger_hf_7: draft.triggerHf7.toString(),
        target_hf_7: draft.targetHf7.toString(),
        max_cost_bps: draft.maxCostBps.toString(),
        max_repay_per_action: draft.maxRepayPerAction7.toString(),
        daily_cap: draft.dailyCap7.toString(),
        cooldown_ledgers: draft.cooldownLedgers,
      },
      null,
      2,
    );
  }, [draft, smartAccount, cfg]);

  const handleActivateOnChain = async () => {
    if (!session || session.kind !== "smart-account") {
      setStatusMsg("Create or connect a Passkey Smart Account (v0.8.0) in the top bar first.");
      return;
    }
    if (errors.length > 0) return;

    setBusy(true);
    setStatusMsg("Building atomic 5-rule CallContract transaction & requesting WebAuthn Passkey signature...");
    setTxHash(null);
    try {
      const encodedParams = encodeKyroosAccountParams({
        protector: cfg.kyroos.kyroosProtector,
        blendPool: cfg.blendV2.pool,
        swapAdapter: cfg.kyroos.swapAdapter,
        collateralAsset: cfg.tokens.xlmSac,
        debtAsset: cfg.tokens.blendUsdc,
        triggerHf7: draft.triggerHf7,
        targetHf7: draft.targetHf7,
        maxCostBps: draft.maxCostBps,
        maxRepayPerAction: draft.maxRepayPerAction7,
        dailyCap: draft.dailyCap7,
        cooldownLedgers: draft.cooldownLedgers,
      });

      const res = await submitSessionContractCall(session, cfg.kyroos.kyroosProtector, "activate_policy", [
        Address.fromString(session.address).toScVal(),
        encodedParams,
      ]);
      await registerAccountWithKeeper(session.address, "WebAuthn Passkey Vault");
      setTxHash(res.hash);
      setStatusMsg(
        `Activated Kyroos Policy on-chain (protector rule #${String(res.returnValue ?? "1")}) and enrolled with 5s Keeper!`,
      );
      onTxSuccess("Kyroos Policy activated on Stellar Testnet!", res.hash);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePause = async () => {
    if (!session || session.kind !== "smart-account" || !livePolicy) return;
    setBusy(true);
    setStatusMsg(`${livePolicy.paused ? "Resuming" : "Pausing"} KyroosPolicy on-chain...`);
    try {
      const res = await submitSessionContractCall(session, cfg.kyroos.kyroosPolicy, "set_paused", [
        Address.fromString(session.address).toScVal(),
        nativeBool(!livePolicy.paused),
      ]);
      setTxHash(res.hash);
      setStatusMsg(`Policy ${!livePolicy.paused ? "paused" : "resumed"} on-chain.`);
      onTxSuccess("KyroosPolicy state updated", res.hash);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleProtectNow = async () => {
    if (!smartAccount.startsWith("C")) return;
    setBusy(true);
    setStatusMsg("Asking 5s Keeper to simulate & execute KyroosProtector::protect() on Testnet...");
    try {
      const res = await triggerKeeperProtectCheck(smartAccount, false);
      if (res.executed && res.txHash) {
        setTxHash(res.txHash);
        setStatusMsg(`Protection executed on Testnet! Tx confirmed.`);
        onTxSuccess("Live Testnet protection executed!", res.txHash);
      } else {
        setStatusMsg(
          res.error
            ? `Contract check: ${res.error}`
            : `Simulation checked: ${res.simulated ? "ready (position currently healthy above trigger)" : "not triggered"}`,
        );
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {livePolicy && (
        <div
          className="card"
          style={{
            borderColor: livePolicy.paused ? "var(--amber)" : "var(--emerald)",
            background: "rgba(16, 185, 129, 0.06)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <ShieldCheck size={20} color={livePolicy.paused ? "#f59e0b" : "#10b981"} />
              <div>
                <strong>
                  On-Chain Protection {livePolicy.paused ? "PAUSED" : "ACTIVE"} (Rule #{livePolicy.ruleId})
                </strong>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                  Trigger HF {formatFixed7(livePolicy.triggerHf7, 2)} · Target HF {formatFixed7(livePolicy.targetHf7, 2)} · Daily Repaid{" "}
                  ${formatFixed7(livePolicy.dailyRepaid, 2)} / ${formatFixed7(livePolicy.dailyCap, 2)} · Cooldown {livePolicy.cooldownLedgers} ledgers
                </div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="chip-btn" onClick={handleTogglePause} disabled={busy}>
                {livePolicy.paused ? <Play size={13} /> : <Pause size={13} />}{" "}
                {livePolicy.paused ? "Resume Guard" : "Pause Guard"}
              </button>
              <button className="primary-btn" onClick={handleProtectNow} disabled={busy}>
                <Zap size={13} /> Run Protect Now
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid-2">
        <div className="card">
          <h3>{title}</h3>
          <div className="field-row">
            <label>OpenZeppelin v0.8.0 Smart Account (C...)</label>
            <input
              value={smartAccount}
              placeholder="Deploy Passkey Smart Account in top bar..."
              onChange={(e) => setSmartAccount(e.target.value)}
            />
          </div>
          <div className="grid-2">
            <div className="field-row">
              <label>Trigger HF</label>
              <input value={triggerHf} onChange={(e) => setTriggerHf(e.target.value)} />
            </div>
            <div className="field-row">
              <label>Target HF</label>
              <input value={targetHf} onChange={(e) => setTargetHf(e.target.value)} />
            </div>
            <div className="field-row">
              <label>Max Swap Cost (bps)</label>
              <input value={maxCostBps} onChange={(e) => setMaxCostBps(e.target.value)} />
            </div>
            <div className="field-row">
              <label>Cooldown (ledgers)</label>
              <input value={cooldownLedgers} onChange={(e) => setCooldownLedgers(e.target.value)} />
            </div>
            <div className="field-row">
              <label>Max Repay / Action (USDC)</label>
              <input value={maxRepayUsd} onChange={(e) => setMaxRepayUsd(e.target.value)} />
            </div>
            <div className="field-row">
              <label>Daily Cap (USDC)</label>
              <input value={dailyCapUsd} onChange={(e) => setDailyCapUsd(e.target.value)} />
            </div>
          </div>

          {errors.length > 0 && (
            <div style={{ color: "var(--rose)", fontSize: 12, marginTop: 10 }}>
              {errors.join(" · ")}
            </div>
          )}

          <div style={{ marginTop: 14, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button
              className="primary-btn"
              disabled={errors.length > 0 || busy || session?.kind !== "smart-account"}
              onClick={handleActivateOnChain}
            >
              {busy ? "Signing & Submitting..." : `${signLabel} · Activate On-Chain`}
            </button>
          </div>
          {statusMsg && (
            <div style={{ marginTop: 10, fontSize: 12, color: "var(--accent)" }}>{statusMsg}</div>
          )}
          {txHash && (
            <div style={{ marginTop: 6, fontSize: 12 }}>
              <a
                href={stellarExpertTxUrl(txHash)}
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--emerald)", display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                View on Stellar Expert: {txHash.slice(0, 14)}... <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Live On-Chain Call & Policy Preview</h3>
          <p style={{ marginTop: 0, fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
            1 signature authorizes <code>KyroosProtector::activate_policy</code>, installing scoped zero-signer{" "}
            <code>CallContract</code> rules for Protector, Blend V2, SwapAdapter, XLM, and Blend USDC on your Smart Account.
          </p>
          <pre
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 10,
              background: "#080e1a",
              border: "1px solid var(--border)",
              color: "#bae6fd",
              fontSize: 12,
              overflowX: "auto",
            }}
          >
            {decodedPreview}
          </pre>
        </div>
      </div>
    </div>
  );
}

function nativeBool(v: boolean): xdr.ScVal {
  return xdr.ScVal.scvBool(v);
}
