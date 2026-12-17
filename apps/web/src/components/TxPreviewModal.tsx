import { useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, ExternalLink, FileCheck2, ShieldAlert } from "lucide-react";
import { formatFixed7 } from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatWalletError, stellarExpertContractUrl, stellarExpertTxUrl } from "@/wallet";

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

  const steps = preview?.steps;
  const isStepper = Boolean(steps && steps.length > 0);
  const activeStep = isStepper ? steps![stepIdx] : undefined;

  const handleRun = async () => {
    if (!preview || busy) return;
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
    <Dialog
      open={Boolean(preview)}
      onOpenChange={(open) => {
        if (!open) {
          setBusy(false);
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto border-zinc-800 bg-[#18181b] text-zinc-100 sm:max-w-lg">
        {preview && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base text-zinc-100">
                <FileCheck2 className="size-5 text-emerald-400" />
                {preview.title}
              </DialogTitle>
              <DialogDescription className="text-xs text-zinc-400">
                Verify exact contract invocation details and on-chain safety bounds before signing.
              </DialogDescription>
            </DialogHeader>

            {isStepper && steps && (
              <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-[#141416] p-3">
                <div className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                  Transaction Steps ({Math.min(stepIdx + 1, steps.length)} of {steps.length} &middot; 1 Wallet Popup Per Click)
                </div>
                {steps.map((s, idx) => {
                  const done = idx < stepIdx || Boolean(completedHashes[idx]);
                  const current = idx === stepIdx;
                  const hash = completedHashes[idx];
                  return (
                    <div
                      key={s.id}
                      className={`flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs ${
                        current
                          ? "bg-emerald-500/10 text-zinc-100"
                          : done
                            ? "text-emerald-400"
                            : "text-zinc-500"
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {done ? <CheckCircle2 className="size-3.5 text-emerald-400" /> : <span>{idx + 1}.</span>}
                        <strong className="font-medium">{s.label}</strong>
                        <span className="text-zinc-500">&mdash; {s.detail}</span>
                      </span>
                      {hash && (
                        <a
                          href={stellarExpertTxUrl(hash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400 hover:underline"
                        >
                          Tx <ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2">
                <span className="text-zinc-500">Contract</span>
                <a
                  href={stellarExpertContractUrl(preview.contractId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-zinc-200 hover:underline"
                >
                  {preview.contractId.slice(0, 8)}…{preview.contractId.slice(-6)}
                  <ExternalLink className="size-3 text-zinc-400" />
                </a>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2">
                <span className="text-zinc-500">Function</span>
                <code className="font-mono text-zinc-200">{preview.method}()</code>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2">
                <span className="text-zinc-500">Worst-Case Cost</span>
                <strong className="text-right text-zinc-100">{preview.worstCaseCost}</strong>
              </div>
              {simFee && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-[#141416] px-3 py-2">
                  <span className="text-zinc-500">Simulated Network Fee</span>
                  <strong className="text-right text-emerald-400">
                    {formatFixed7(simFee.feeXlm7, 4)} XLM
                    {simFee.needsRestore ? " (includes archival restore)" : ""}
                  </strong>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                Plain-English Summary
              </div>
              <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-zinc-300">
                {preview.summaryLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
              <div className="text-[11px] font-semibold tracking-wider text-emerald-400 uppercase">
                Hard On-Chain Bounds
              </div>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-relaxed text-zinc-300">
                {preview.bounds.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>

            {stepStatus && (
              <Alert className="border-sky-500/40 bg-sky-500/10 py-2 text-zinc-100">
                <AlertDescription className="text-xs text-sky-300">{stepStatus}</AlertDescription>
              </Alert>
            )}

            {stepError && (
              <Alert className="border-red-500/40 bg-red-500/10 py-2 text-zinc-100">
                <ShieldAlert className="size-4 text-red-400" />
                <AlertDescription className="text-xs text-red-300">{stepError}</AlertDescription>
              </Alert>
            )}

            <Collapsible open={showRaw} onOpenChange={setShowRaw}>
              <CollapsibleTrigger asChild>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="border-zinc-800 bg-[#141416] text-zinc-300 hover:bg-zinc-900"
                >
                  {showRaw ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                  Raw XDR / ScVal Args
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2">
                <pre className="max-h-48 overflow-auto rounded-lg border border-zinc-800 bg-[#111113] p-3 font-mono text-[11px] text-zinc-300">
                  {preview.rawArgsJson}
                </pre>
              </CollapsibleContent>
            </Collapsible>

            <DialogFooter className="gap-2 pt-2">
              <Button
                variant="outline"
                className="border-zinc-800 bg-[#141416] text-zinc-300 hover:bg-zinc-800"
                onClick={() => {
                  setBusy(false);
                  onClose();
                }}
              >
                {busy ? "Cancel / Close" : "Cancel"}
              </Button>
              <Button
                className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
                onClick={() => void handleRun()}
                disabled={busy}
              >
                {busy
                  ? "Waiting for Wallet / Testnet..."
                  : activeStep
                    ? activeStep.buttonText
                    : "Confirm & Sign Transaction"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
