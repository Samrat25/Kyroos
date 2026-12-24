import { TxToast } from "./TxToast";
import { useEffect, useRef, useState } from "react";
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

const SLOW_TX_CANCEL_MS = 20_000;

export function TxPreviewModal({ preview, onClose, onAfterStep }: Props) {
  const [showRaw, setShowRaw] = useState(false);
  const [simFee, setSimFee] = useState<{ feeXlm7: bigint; needsRestore?: boolean } | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [slowWait, setSlowWait] = useState(false);
  const [stepStatus, setStepStatus] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [completedHashes, setCompletedHashes] = useState<Record<number, string>>({});
  const attemptRef = useRef(0);
  const noticeRef = useRef<string | number | null>(null);

  useEffect(() => {
    let active = true;
    attemptRef.current += 1;
    if (noticeRef.current !== null) {
      TxToast.dismiss(noticeRef.current);
      noticeRef.current = null;
    }
    setSimFee(null);
    setShowRaw(false);
    setStepIdx(0);
    setBusy(false);
    setSlowWait(false);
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

  useEffect(() => {
    if (!busy) {
      setSlowWait(false);
      return;
    }
    const timer = setTimeout(() => setSlowWait(true), SLOW_TX_CANCEL_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  const canDismiss = !busy || slowWait;
  const dismissModal = () => {
    if (!canDismiss) return;
    attemptRef.current += 1;
    if (noticeRef.current !== null) {
      TxToast.dismiss(noticeRef.current);
      noticeRef.current = null;
    }
    setBusy(false);
    setSlowWait(false);
    setStepStatus(null);
    onClose();
  };

  const steps = preview?.steps;
  const isStepper = Boolean(steps && steps.length > 0);
  const activeStep = isStepper ? steps![stepIdx] : undefined;

  const handleRun = async () => {
    if (!preview || busy) return;
    const myAttempt = ++attemptRef.current;
    setBusy(true);
    setSlowWait(false);
    const notice = TxToast.pending();
    noticeRef.current = notice;
    setStepError(null);
    setStepStatus("Check your wallet or passkey request, then wait for Testnet confirmation.");
    try {
      if (isStepper && activeStep) {
        const res = await activeStep.execute();
        if (attemptRef.current !== myAttempt) return;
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
        if (attemptRef.current !== myAttempt) return;
        onAfterStep?.();
        setStepStatus(null);
        onClose();
      }
    } catch (err) {
      if (attemptRef.current !== myAttempt) return;
      TxToast.failed(formatWalletError(err));
      setStepError(formatWalletError(err));
      setStepStatus(null);
    } finally {
      if (noticeRef.current === notice) {
        TxToast.dismiss(notice);
        noticeRef.current = null;
      }
      if (attemptRef.current === myAttempt) {
        setBusy(false);
        setSlowWait(false);
      }
    }
  };

  return (
    <Dialog
      open={Boolean(preview)}
      onOpenChange={(open) => {
        if (!open) dismissModal();
      }}
    >
      <DialogContent className="dash-dialog max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {preview && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl text-foreground">
                <FileCheck2 className="size-5 text-[var(--ice)]" />
                {preview.title}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Check the amounts and permissions before signing on Stellar Testnet.
              </DialogDescription>
            </DialogHeader>

            {isStepper && steps && (
              <div className="space-y-1.5 rounded-lg border border-border bg-background p-3">
                <div className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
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
                          ? "bg-indigo-400/10 text-foreground"
                          : done
                            ? "text-[var(--ice)]"
                            : "text-muted-foreground"
                      }`}
                    >
                      <span className="flex flex-wrap items-center gap-1.5 min-w-0">
                        {done ? <CheckCircle2 className="size-3.5 text-[var(--ice)]" /> : <span>{idx + 1}.</span>}
                        <strong className="font-medium">{s.label}</strong>
                        <span className="text-muted-foreground">&mdash; {s.detail}</span>
                      </span>
                      {hash && (
                        <a
                          href={stellarExpertTxUrl(hash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--ice)] hover:underline"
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
              <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                <span className="text-muted-foreground">Contract</span>
                <a
                  href={stellarExpertContractUrl(preview.contractId)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-foreground hover:underline"
                >
                  {preview.contractId.slice(0, 8)}…{preview.contractId.slice(-6)}
                  <ExternalLink className="size-3 text-muted-foreground" />
                </a>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2">
                <span className="text-muted-foreground">Function</span>
                <code className="font-mono text-foreground">{preview.method}()</code>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
                <span className="text-muted-foreground">Estimated cost</span>
                <strong className="text-right text-foreground">{preview.worstCaseCost}</strong>
              </div>
              {simFee && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2">
                  <span className="text-muted-foreground">Simulated Network Fee</span>
                  <strong className="text-right text-[var(--ice)]">
                    {formatFixed7(simFee.feeXlm7, 4)} XLM
                    {simFee.needsRestore ? " (includes archival restore)" : ""}
                  </strong>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                What will change
              </div>
              <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed text-foreground">
                {preview.summaryLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-indigo-400/30 bg-indigo-400/5 p-3">
              <div className="text-[11px] font-semibold tracking-wider text-[var(--ice)] uppercase">
                Permissions and limits
              </div>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-sm leading-relaxed text-foreground">
                {preview.bounds.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>

            {stepStatus && (
              <Alert className={slowWait ? "border-amber-500/40 bg-amber-500/10 py-2 text-foreground" : "border-sky-500/40 bg-sky-500/10 py-2 text-foreground"}>
                <AlertDescription className={slowWait ? "text-xs text-amber-300" : "text-xs text-sky-300"}>
                  {slowWait
                    ? "Wallet or Testnet RPC is taking longer than expected. If you closed the popup, you can cancel below and retry. If you already signed, check Stellar Expert before resubmitting."
                    : stepStatus}
                </AlertDescription>
              </Alert>
            )}

            {stepError && (
              <Alert className="border-red-500/40 bg-red-500/10 py-2 text-foreground">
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
                  className="border-border bg-background text-foreground hover:bg-muted"
                >
                  {showRaw ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                  Contract arguments
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2">
                <pre className="max-h-48 overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11px] text-foreground">
                  {preview.rawArgsJson}
                </pre>
              </CollapsibleContent>
            </Collapsible>

            <DialogFooter className="gap-2 pt-2">
              <Button
                variant="outline"
                className="border-border bg-background text-foreground hover:bg-muted"
                disabled={!canDismiss}
                onClick={dismissModal}
              >
                {slowWait ? "Cancel & Close" : "Cancel"}
              </Button>
              <Button
                className="bg-foreground text-background hover:bg-foreground/90"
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
