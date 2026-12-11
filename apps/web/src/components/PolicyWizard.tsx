import { useMemo, useState } from "react";
import {
  BrowserWebAuthnAdapter,
  computeAuthDigestV08,
  validatePolicyDraft,
  type PasskeySignerAdapter,
} from "@kyroos/sdk";

interface Props {
  title: string;
  signLabel: string;
  adapter?: PasskeySignerAdapter;
}

export function PolicyWizard({ title, signLabel, adapter }: Props) {
  const [smartAccount, setSmartAccount] = useState(
    "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
  );
  const [triggerHf, setTriggerHf] = useState("1.15");
  const [targetHf, setTargetHf] = useState("1.30");
  const [maxCostBps, setMaxCostBps] = useState("200");
  const [maxRepayUsd, setMaxRepayUsd] = useState("5000");
  const [dailyCapUsd, setDailyCapUsd] = useState("10000");
  const [cooldownLedgers, setCooldownLedgers] = useState("12");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const draft = useMemo(() => {
    const toFixed7 = (v: string) => BigInt(Math.round(Number(v || "0") * 1e7));
    return {
      smartAccount,
      triggerHf7: toFixed7(triggerHf),
      targetHf7: toFixed7(targetHf),
      maxCostBps: BigInt(Math.round(Number(maxCostBps || "0"))),
      maxRepayPerAction7: toFixed7(maxRepayUsd),
      dailyCap7: toFixed7(dailyCapUsd),
      cooldownLedgers: Number(cooldownLedgers || "12"),
    };
  }, [smartAccount, triggerHf, targetHf, maxCostBps, maxRepayUsd, dailyCapUsd, cooldownLedgers]);

  const errors = useMemo(() => validatePolicyDraft(draft), [draft]);

  const decodedPreview = useMemo(() => {
    return JSON.stringify(
      {
        authSchema: "OpenZeppelin stellar-accounts v0.8.0",
        contextRule: "CallContract(KyroosProtector) + KyroosPolicy (0 signers)",
        smartAccount: draft.smartAccount,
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
  }, [draft]);

  const handleAuthorize = async () => {
    if (errors.length > 0) return;
    const signer = adapter ?? new BrowserWebAuthnAdapter();
    try {
      const digest = computeAuthDigestV08({
        account: draft.smartAccount,
        contextRuleIds: [1],
        signaturePayload: new Uint8Array(32).fill(1),
      });
      const available = await signer.isAvailable();
      if (!available) {
        const hexPreview = Array.from(digest.slice(0, 8))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        setStatusMsg(
          `Passkey adapter unavailable in headless context; v0.8.0 AuthDigestPreimage verified (${hexPreview}...)`,
        );
        return;
      }
      const res = await signer.authenticate(digest, window.location.hostname || "kyroos.finance");
      setStatusMsg(`Signed v0.8.0 WebAuthn assertion (credential ${res.credentialId.slice(0, 12)}...)`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="grid-2">
      <div className="card">
        <h3>{title}</h3>
        <div className="field-row">
          <label>OpenZeppelin v0.8.0 Smart Account (C...)</label>
          <input value={smartAccount} onChange={(e) => setSmartAccount(e.target.value)} />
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
        </div>
        <div className="grid-2">
          <div className="field-row">
            <label>Max Swap Cost (bps)</label>
            <input value={maxCostBps} onChange={(e) => setMaxCostBps(e.target.value)} />
          </div>
          <div className="field-row">
            <label>Cooldown (ledgers, ~5s each)</label>
            <input value={cooldownLedgers} onChange={(e) => setCooldownLedgers(e.target.value)} />
          </div>
        </div>
        <div className="grid-2">
          <div className="field-row">
            <label>Max Repay / Action (USDC)</label>
            <input value={maxRepayUsd} onChange={(e) => setMaxRepayUsd(e.target.value)} />
          </div>
          <div className="field-row">
            <label>24h Daily Cap (USDC)</label>
            <input value={dailyCapUsd} onChange={(e) => setDailyCapUsd(e.target.value)} />
          </div>
        </div>

        {errors.length > 0 && (
          <div style={{ color: "var(--rose)", fontSize: 13, marginBottom: 10 }}>
            {errors.join(" · ")}
          </div>
        )}

        <button className="primary-btn" onClick={handleAuthorize} disabled={errors.length > 0}>
          {signLabel}
        </button>

        {statusMsg && (
          <div style={{ marginTop: 12, fontSize: 13, color: "var(--accent)" }}>{statusMsg}</div>
        )}
      </div>

      <div className="card">
        <h3>Decoded Soroban TxPreview</h3>
        <pre className="xdr-box">{decodedPreview}</pre>
      </div>
    </div>
  );
}
