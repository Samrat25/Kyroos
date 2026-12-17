import { useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, FileCheck2 } from "lucide-react";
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
import { stellarExpertContractUrl } from "@/wallet";

export interface TxPreviewSpec {
  title: string;
  contractId: string;
  method: string;
  summaryLines: string[];
  bounds: string[];
  worstCaseCost: string;
  rawArgsJson: string;
  onConfirm: () => Promise<void>;
}

interface Props {
  preview: TxPreviewSpec | null;
  busy: boolean;
  onClose: () => void;
}

export function TxPreviewModal({ preview, busy, onClose }: Props) {
  const [showRaw, setShowRaw] = useState(false);

  return (
    <Dialog open={Boolean(preview)} onOpenChange={(open) => !open && !busy && onClose()}>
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
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
                onClick={() => void preview.onConfirm()}
                disabled={busy}
              >
                {busy ? "Signing & Submitting..." : "Confirm & Sign Transaction"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
