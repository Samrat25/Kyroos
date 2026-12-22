import { simulateCrashTrajectory } from "@kyroos/sdk/lab";
import { useMemo, useState } from "react";
import { Fingerprint, KeyRound, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";

interface Props {
  busy: boolean;
  onCreatePasskey: () => void;
  onConnectWallet: () => void;
  showActions?: boolean;
}

type Preset = "B" | "C" | "D" | "E" | "G";

const PREVIEW_SCENARIOS: Record<
  Preset,
  { label: string; shock: number; reserve: bigint; estCost: bigint; troughScale: number; recovScale: number }
> = {
  B: {
    label: "Scenario B · Reserve-First (-32%)",
    shock: 32,
    reserve: 20_000_000_000n,
    estCost: 50n,
    troughScale: 100,
    recovScale: 115,
  },
  C: {
    label: "Scenario C · Stage 2 Unwind ($0 Res.)",
    shock: 32,
    reserve: 0n,
    estCost: 75n,
    troughScale: 100,
    recovScale: 112,
  },
  D: {
    label: "Scenario D · Pool On Ice Survival",
    shock: 28,
    reserve: 5_000_000_000n,
    estCost: 80n,
    troughScale: 100,
    recovScale: 110,
  },
  E: {
    label: "Scenario E · Thin DEX Slippage Refusal",
    shock: 30,
    reserve: 2_500_000_000n,
    estCost: 604n,
    troughScale: 100,
    recovScale: 112,
  },
  G: {
    label: "Scenario G · Dual-Oracle Halt",
    shock: 35,
    reserve: 15_000_000_000n,
    estCost: 50n,
    troughScale: 100,
    recovScale: 120,
  },
};

export function PreWalletHook({
  busy,
  onCreatePasskey,
  onConnectWallet,
  showActions = true,
}: Props) {
  const [shockPct, setShockPct] = useState(32);
  const [preset, setPreset] = useState<Preset>("B");

  const simResult = useMemo(() => {
    const sc = PREVIEW_SCENARIOS[preset];
    const startP = 15_360_000_000_000n; // $0.1536
    const troughFactor = BigInt(Math.max(60, 100 - shockPct));
    const troughP = (startP * troughFactor) / 100n;
    const midP = (startP + troughP) / 2n;
    const recovP = (troughP * BigInt(sc.recovScale)) / 100n;
    const trajectory = [startP, (startP * 94n) / 100n, midP, troughP, recovP];

    const steps = simulateCrashTrajectory({
      totalCapitalUsd7: 100_000_000_000n, // $10,000
      reserveUsdc7: sc.reserve,
      leverageBps: 26_300n, // 2.63x safe leverage
      cFactor7: 7_500_000n,
      lFactor7: 9_500_000n,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 200n,
      estCostBps: sc.estCost,
      priceTrajectory14: trajectory,
    });
    const last = steps[steps.length - 1]!;
    const kyroosEq = Number(last.kyroosEquity7) / 1e7;
    const unprotEq = Number(last.unprotectedEquity7) / 1e7;
    const saved = kyroosEq - unprotEq;
    const savedPct = unprotEq > 0 ? (saved / unprotEq) * 100 : 0;
    const liquidated = steps.some((s) => s.unprotectedLiquidated);
    const rescued = steps.some((s) => s.kyroosAction.startsWith("STAGE1") || s.kyroosAction.startsWith("STAGE2"));
    const refusedThin = steps.some((s) => s.kyroosAction === "REFUSED_THIN_POOL");
    const colSoldUsd = Number(last.kyroosColSoldUsd7) / 1e7;
    const swapFeesUsd = Number(last.kyroosSwapFees7) / 1e7;

    return { kyroosEq, unprotEq, saved, savedPct, liquidated, rescued, refusedThin, colSoldUsd, swapFeesUsd };
  }, [shockPct, preset]);

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <CardTitle className="text-base font-semibold text-zinc-100">
              Nov–Dec 2026 Crash Model ($10,000 Loop)
            </CardTitle>
            <CardDescription className="mt-1 text-xs text-zinc-400">
              Fixed-point integer simulation across Scenarios B, C, D, E, G using 2.63x leverage.
            </CardDescription>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400">
            <KeyRound className="size-3.5 text-zinc-400" /> Non-custodial smart account
          </span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {(["B", "C", "D", "E", "G"] as Preset[]).map((id) => (
            <Button
              key={id}
              size="sm"
              variant={preset === id ? "secondary" : "outline"}
              className={
                preset === id
                  ? "border-zinc-600 bg-[#25252a] text-zinc-100"
                  : "border-zinc-800 bg-[#141416] text-zinc-400 hover:text-zinc-100"
              }
              onClick={() => {
                setPreset(id);
                setShockPct(PREVIEW_SCENARIOS[id].shock);
              }}
            >
              {PREVIEW_SCENARIOS[id].label}
            </Button>
          ))}
        </div>

        <div className="space-y-2.5 border-t border-zinc-800/80 pt-3.5">
          <div className="flex items-center justify-between text-xs">
            <Label className="text-zinc-400">XLM Price Shock Slider</Label>
            <span className="font-semibold text-zinc-100 tabular-nums">-{shockPct}% drop from $0.1536</span>
          </div>
          <Slider
            min={0}
            max={35}
            step={1}
            value={[shockPct]}
            onValueChange={(vals) => setShockPct(vals[0] ?? 0)}
          />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <Card className="border-zinc-800 bg-[#141416] py-4">
            <CardHeader className="px-4 pb-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 items-center justify-center rounded-md border border-zinc-800 bg-[#1c1c20] text-red-400">
                    <TrendingDown className="size-4" />
                  </div>
                  <div>
                    <CardTitle className="text-sm font-semibold text-zinc-100">Unprotected Blend</CardTitle>
                    <CardDescription className="text-[11px] text-zinc-500">Manual monitoring only</CardDescription>
                  </div>
                </div>
                <Badge
                  variant="outline"
                  className={
                    simResult.liquidated
                      ? "border-red-500/30 bg-red-500/10 text-[10px] text-red-400"
                      : "border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-400"
                  }
                >
                  {simResult.liquidated ? "LIQUIDATED" : "AT RISK"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-1.5 px-4">
              <div className="text-2xl font-bold tracking-tight text-zinc-100 tabular-nums">
                ${Math.round(simResult.unprotEq).toLocaleString()}
                <span className="ml-1.5 text-xs font-normal text-zinc-500">ending equity</span>
              </div>
              <p className="text-xs leading-relaxed text-zinc-400">
                {simResult.liquidated
                  ? "Auction unwind triggers forced collateral selloff without reserve buffer protection."
                  : "Passive alert models leave borrowers exposed to manual reaction delays."}
              </p>
            </CardContent>
          </Card>

          <Card className="border-zinc-800 bg-[#141416] py-4">
            <CardHeader className="px-4 pb-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 items-center justify-center rounded-md border border-zinc-800 bg-[#1c1c20] text-emerald-400">
                    <TrendingUp className="size-4" />
                  </div>
                  <div>
                    <CardTitle className="text-sm font-semibold text-zinc-100">Kyroos Protected</CardTitle>
                    <CardDescription className="text-[11px] text-zinc-500">Stage 1 USDC + Mode B</CardDescription>
                  </div>
                </div>
                <Badge
                  variant="outline"
                  className={
                    simResult.refusedThin
                      ? "border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-400"
                      : "border-zinc-700 bg-zinc-900 text-[10px] text-zinc-200"
                  }
                >
                  {simResult.refusedThin ? "THIN GUARD" : simResult.rescued ? "RESCUED IN 5S" : "WATCHING"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-1.5 px-4">
              <div className="flex items-baseline gap-2 text-2xl font-bold tracking-tight text-zinc-100 tabular-nums">
                <span>${Math.round(simResult.kyroosEq).toLocaleString()}</span>
                <span className="text-xs font-semibold text-emerald-400">
                  ({simResult.saved >= 0 ? `+$${simResult.saved.toFixed(0)}` : `-$${Math.abs(simResult.saved).toFixed(0)}`}{" "}
                  / +{simResult.savedPct.toFixed(1)}%)
                </span>
              </div>
              <p className="text-xs leading-relaxed text-zinc-400">
                {simResult.refusedThin
                  ? "Stage 1 USDC buffer protects first; Stage 2 refuses >2% DEX slippage automatically."
                  : `$0 swap fee on Stage 1 reserve repay · $${simResult.colSoldUsd.toFixed(0)} collateral unwound · $${simResult.swapFeesUsd.toFixed(2)} est. DEX fee.`}
              </p>
            </CardContent>
          </Card>
        </div>
      </CardContent>

      {showActions && (
        <CardFooter className="flex flex-wrap items-center gap-2.5 border-t border-zinc-800/80 pt-4">
          <Button
            size="sm"
            variant="outline"
            className="border-zinc-700 bg-[#1c1c20] text-zinc-100 hover:bg-zinc-800"
            onClick={onConnectWallet}
            disabled={busy}
          >
            <Wallet className="size-3.5" /> Connect Wallet (Varial / Lobstr / xBull)
          </Button>
          <Button
            size="sm"
            className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
            onClick={onCreatePasskey}
            disabled={busy}
          >
            <Fingerprint className="size-3.5" /> Create Passkey Vault (9,900 Testnet XLM)
          </Button>
          <span className="text-xs text-zinc-500">Live Stellar Testnet execution</span>
        </CardFooter>
      )}
    </Card>
  );
}
