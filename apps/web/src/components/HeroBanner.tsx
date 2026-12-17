import { ArrowUpRight, Fingerprint, Layers, Sliders } from "lucide-react";
import { GridPattern } from "@/components/ui/grid-pattern";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { ActiveSession } from "@/wallet";

interface Props {
  session: ActiveSession;
  busy: boolean;
  showCrashPreview: boolean;
  onToggleCrashPreview: (next: boolean) => void;
  onCreatePasskey: () => void;
  onGoArmRule: () => void;
  onGoPosition: () => void;
}

export function HeroBanner({
  session,
  busy,
  showCrashPreview,
  onToggleCrashPreview,
  onCreatePasskey,
  onGoArmRule,
  onGoPosition,
}: Props) {
  return (
    <div className="space-y-3">
      <Card className="relative overflow-hidden border-zinc-800 bg-[#161619] p-6">
        <div className="pointer-events-none absolute inset-y-0 right-0 w-1/2 overflow-hidden opacity-45">
          <GridPattern
            width={28}
            height={28}
            className="stroke-zinc-800/80 fill-zinc-800/20 [mask-image:linear-gradient(to_left,white,transparent)]"
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 260 180"
            className="absolute right-4 top-1/2 h-44 w-64 -translate-y-1/2 stroke-zinc-700/70"
            fill="none"
            strokeWidth="1.25"
          >
            <polygon points="150,24 202,54 202,114 150,144 98,114 98,54" />
            <polyline points="98,54 150,84 202,54" />
            <line x1="150" y1="84" x2="150" y2="144" />
            <polygon points="218,86 248,104 248,140 218,158 188,140 188,104" opacity="0.55" />
            <polyline points="188,104 218,122 248,104" opacity="0.55" />
            <line x1="218" y1="122" x2="218" y2="158" opacity="0.55" />
          </svg>
        </div>

        <div className="relative z-10 max-w-xl space-y-3">
          <h1 className="text-2xl font-bold tracking-tight text-zinc-50 sm:text-[26px] sm:leading-tight">
            Blend V2 Liquidation Protection
          </h1>

          <p className="max-w-lg text-sm leading-relaxed text-zinc-400">
            Non-custodial liquidation protection layer for Blend V2 borrowers — automated USDC buffer repayment and
            bounded XLM unwind inside your OpenZeppelin v0.8.0 smart account, gated by Reflector and RedStone feeds.
          </p>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {!session ? (
              <Button
                size="sm"
                className="border border-zinc-700 bg-[#222227] text-zinc-100 hover:bg-zinc-800"
                onClick={onCreatePasskey}
                disabled={busy}
              >
                <Fingerprint className="size-3.5" /> Create Passkey Vault
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  className="border border-zinc-700 bg-[#222227] text-zinc-100 hover:bg-zinc-800"
                  onClick={onGoArmRule}
                >
                  <Sliders className="size-3.5" /> Configure Policy Rules
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-zinc-800 bg-transparent text-zinc-300 hover:bg-zinc-900"
                  onClick={onGoPosition}
                >
                  <Layers className="size-3.5" /> Manage Blend Position
                </Button>
              </>
            )}
            <a
              href="https://docs.blend.capital/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2 text-xs text-zinc-400 hover:text-zinc-200"
            >
              Blend V2 Docs <ArrowUpRight className="size-3" />
            </a>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2.5">
          <Switch
            id="crash-preview-toggle"
            checked={showCrashPreview}
            onCheckedChange={onToggleCrashPreview}
          />
          <Label htmlFor="crash-preview-toggle" className="cursor-pointer text-xs font-medium text-zinc-300">
            Nov–Dec 2026 Crash Replay Simulator
          </Label>
        </div>

        <div className="text-xs text-zinc-500">
          {session ? "Policy checks run every 5s ledger close" : "Fixed-point simulation requires no wallet"}
        </div>
      </div>
    </div>
  );
}
