import { useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, ExternalLink, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { formatFixed7 } from "@kyroos/sdk";
import { formatWalletError, stellarExpertContractUrl, stellarExpertTxUrl } from "../wallet";

export interface TxStepSpec {
  id: string;
  label: string;
  detail: string;
  buttonText: string;
  execute: () => Promise<{ hash?: string; message?: string }>;
}

export interface TxPreviewSpec {
  title: string;
  contractId: string;
  method: string;
  summaryLines: string[];
  bounds: string[];
  worstCaseCost: string;
  rawArgsJson: string;
  estimateFee?: () => Promise<{ feeXlm7: bigint; needsRestore?: boolean }>;
  onConfirm?: () => Promise<void>;
  steps?: TxStepSpec[];
}

interface Props {
  preview: TxPreviewSpec | null;
  onClose: () => void;
  onAfterStep?: () => void;
}

export function TxPreviewModal({ preview, onClose, onAfterStep }: Props) {
  const [showRaw, setShowRaw] = useState(false);
  const [simFee, setSimFee] = useState<{ feeXlm7: bigint; needsRestore?: boolean } | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [stepStatus, setStepStatus] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [completedHashes, setCompletedHashes] = useState<Record<number, string>>({});

  useEffect(() => {
    let active = true;
    setSimFee(null);
    setStepIdx(0);
    setBusy(false);
    setStepStatus(null);
    setStepError(null);
    setCompletedHashes({});
    if (preview?.estimateFee) {
      preview
        .estimateFee()
        .then((res) => {
          if (active) setSimFee(res);
        })
        .catch(() => {
          // keep worstCaseCost fallback cleanly
        });
    }
    return () => {
      active = false;
    };
  }, [preview]);

  if (!preview) return null;

  const steps = preview.steps;
  const isStepper = Boolean(steps && steps.length > 0);
  const activeStep = isStepper ? steps![stepIdx] : undefined;

  const handleRun = async () => {
    if (busy) return;
    setBusy(true);
    setStepError(null);
    setStepStatus("Check your wallet extension popup to sign, then wait ~5s for confirmation...");
    try {
      if (isStepper && activeStep) {
        const res = await activeStep.execute();
        if (res.hash) {
          setCompletedHashes((prev) => ({ ...prev, [stepIdx]: res.hash! }));
        }
        onAfterStep?.();
        if (stepIdx + 1 < steps!.length) {
          setStepIdx((i) => i + 1);
          setStepStatus(null);
        } else {
          setStepStatus(null);
          onClose();
        }
      } else if (preview.onConfirm) {
        await preview.onConfirm();
        onAfterStep?.();
        setStepStatus(null);
        onClose();
      }
    } catch (err) {
      setStepError(formatWalletError(err));
      setStepStatus(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={preview.title}>
      <div className="modal-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ShieldCheck size={20} color="#1f8a4c" />
            <strong style={{ fontSize: 17 }}>{preview.title}</strong>
          </div>
          <button
            className="chip-btn compact"
            onClick={() => {
              setBusy(false);
              onClose();
            }}
            aria-label="Close"
            title="Close preview"
          >
            <X size={15} />
          </button>
        </div>

        {isStepper && steps && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 6,
              marginBottom: 14,
              padding: 10,
              borderRadius: 10,
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
            }}
          >
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)" }}>
              TRANSACTION STEPS ({Math.min(stepIdx + 1, steps.length)} OF {steps.length} &middot; 1 WALLET POPUP PER CLICK)
            </div>
            {steps.map((s, idx) => {
              const done = idx < stepIdx || Boolean(completedHashes[idx]);
              const current = idx === stepIdx;
              const hash = completedHashes[idx];
              return (
                <div
                  key={s.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 12,
                    padding: "4px 6px",
                    borderRadius: 6,
                    background: current ? "rgba(47, 95, 208, 0.16)" : "transparent",
                    color: done ? "#6ee7b7" : current ? "#fff" : "var(--muted)",
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {done ? <CheckCircle2 size={14} color="#1f8a4c" /> : <span>{idx + 1}.</span>}
                    <strong>{s.label}</strong>
                    <span style={{ color: "var(--muted)", fontWeight: 400 }}>&mdash; {s.detail}</span>
                  </span>
                  {hash && (
                    <a
                      href={stellarExpertTxUrl(hash)}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "#6ee7b7", display: "inline-flex", alignItems: "center", gap: 3 }}
                    >
                      Tx <ExternalLink size={11} />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
          <div className="mono-row">
            <span style={{ color: "var(--muted)" }}>Contract</span>
            <a
              href={stellarExpertContractUrl(preview.contractId)}
              target="_blank"
              rel="noreferrer"
              className="mono-addr"
              style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              {preview.contractId.slice(0, 8)}…{preview.contractId.slice(-6)} <ExternalLink size={12} />
            </a>
          </div>
          <div className="mono-row">
            <span style={{ color: "var(--muted)" }}>Function</span>
            <code>{preview.method}()</code>
          </div>
          <div className="mono-row">
            <span style={{ color: "var(--muted)" }}>Worst-Case Cost</span>
            <strong>{preview.worstCaseCost}</strong>
          </div>
          {simFee && (
            <div className="mono-row">
              <span style={{ color: "var(--muted)" }}>Simulated Network Fee</span>
              <strong style={{ color: "#6ee7b7" }}>
                {formatFixed7(simFee.feeXlm7, 4)} XLM
                {simFee.needsRestore ? " (includes archival restore)" : ""}
              </strong>
            </div>
          )}
        </div>

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginBottom: 6 }}>
            PLAIN-ENGLISH SUMMARY
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6 }}>
            {preview.summaryLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>

        <div
          style={{
            marginTop: 14,
            padding: 12,
            borderRadius: 10,
            background: "var(--safe-soft)",
            border: "1px solid rgba(31, 138, 76, 0.45)",
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: "#6ee7b7", marginBottom: 4 }}>
            HARD ON-CHAIN BOUNDS
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "#d1fae5", lineHeight: 1.55 }}>
            {preview.bounds.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>

        {stepStatus && (
          <div className="live-strip banner-info" style={{ marginTop: 12, fontSize: 12 }}>
            <span>{stepStatus}</span>
          </div>
        )}

        {stepError && (
          <div className="live-strip banner-crit" style={{ marginTop: 12, fontSize: 12 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldAlert size={14} /> {stepError}
            </span>
          </div>
        )}

        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="chip-btn compact"
            onClick={() => setShowRaw((s) => !s)}
          >
            {showRaw ? <ChevronUp size={13} /> : <ChevronDown size={13} />} Raw XDR / ScVal Args
          </button>
          {showRaw && <pre className="xdr-box" style={{ marginTop: 8 }}>{preview.rawArgsJson}</pre>}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
          <button
            className="chip-btn"
            onClick={() => {
              setBusy(false);
              onClose();
            }}
          >
            {busy ? "Cancel / Close" : "Cancel"}
          </button>
          <button className="safe-btn" onClick={() => void handleRun()} disabled={busy}>
            {busy
              ? "Waiting for Wallet / Testnet..."
              : activeStep
                ? activeStep.buttonText
                : "Confirm & Sign Transaction"}
          </button>
        </div>
      </div>
    </div>
  );
}
