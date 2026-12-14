import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, ShieldCheck, X } from "lucide-react";
import { formatFixed7 } from "@kyroos/sdk";
import { stellarExpertContractUrl } from "../wallet";

export interface TxPreviewSpec {
  title: string;
  contractId: string;
  method: string;
  summaryLines: string[];
  bounds: string[];
  worstCaseCost: string;
  rawArgsJson: string;
  estimateFee?: () => Promise<{ feeXlm7: bigint; needsRestore?: boolean }>;
  onConfirm: () => Promise<void>;
}

interface Props {
  preview: TxPreviewSpec | null;
  busy: boolean;
  onClose: () => void;
}

export function TxPreviewModal({ preview, busy, onClose }: Props) {
  const [showRaw, setShowRaw] = useState(false);
  const [simFee, setSimFee] = useState<{ feeXlm7: bigint; needsRestore?: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    setSimFee(null);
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

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={preview.title}>
      <div className="modal-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ShieldCheck size={20} color="#1f8a4c" />
            <strong style={{ fontSize: 17 }}>{preview.title}</strong>
          </div>
          <button className="chip-btn compact" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={15} />
          </button>
        </div>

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
          <button className="chip-btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className="safe-btn" onClick={() => void preview.onConfirm()} disabled={busy}>
            {busy ? "Signing & Submitting..." : "Confirm & Sign Transaction"}
          </button>
        </div>
      </div>
    </div>
  );
}
