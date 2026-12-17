import { ArrowRight, Flame, KeyRound, Lock, Radio, ShieldCheck, Layers } from "lucide-react";
import type { LiveTestnetSnapshot } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GridPattern } from "@/components/ui/grid-pattern";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Locale, TranslationDict } from "@/i18n";
import type { NavView } from "./AppSidebar";
import { PreWalletHook } from "./PreWalletHook";

interface Props {
  t: TranslationDict;
  locale: Locale;
  onLocaleChange: (loc: Locale) => void;
  snapshot: LiveTestnetSnapshot | null;
  keeperOnline: boolean;
  onLaunchApp: (initialView?: NavView) => void;
}

export function LandingPage({
  t,
  locale,
  onLocaleChange,
  snapshot,
  keeperOnline,
  onLaunchApp,
}: Props) {
  const xlmUsd = snapshot?.xlmPrice.pMin14 ? Number(snapshot.xlmPrice.pMin14) / 1e14 : null;

  return (
    <div className="min-h-screen bg-[#101012] text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-[#121214]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-zinc-100">
              <ShieldCheck className="size-4 text-emerald-400" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-zinc-100">{t.brand}</div>
              <div className="text-[11px] text-zinc-500">Liquidation Protection Layer · Stellar</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="outline" className="hidden border-zinc-700 bg-zinc-900 text-[11px] text-zinc-300 sm:inline-flex">
              <span className={`mr-1.5 size-1.5 rounded-full ${keeperOnline ? "bg-emerald-400" : "bg-amber-400"}`} />
              {t.testnetBadge} {xlmUsd !== null ? `· XLM $${xlmUsd.toFixed(4)}` : ""}
            </Badge>

            <Select value={locale} onValueChange={(v) => onLocaleChange(v as Locale)}>
              <SelectTrigger aria-label="Language" className="h-8 w-[104px] border-zinc-800 bg-[#18181b] text-xs text-zinc-200">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="border-zinc-800 bg-[#18181b] text-zinc-200">
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="bn">বাংলা</SelectItem>
                <SelectItem value="hi">हिन्दी</SelectItem>
              </SelectContent>
            </Select>

            <Button
              size="sm"
              className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
              onClick={() => onLaunchApp("shield")}
            >
              {t.launchAppLabel} <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
        <section className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-[#161619] p-6 sm:p-10">
          <div className="pointer-events-none absolute inset-y-0 right-0 w-1/2 overflow-hidden opacity-35">
            <GridPattern
              width={28}
              height={28}
              className="stroke-zinc-800/80 fill-zinc-800/20 [mask-image:linear-gradient(to_left,white,transparent)]"
            />
          </div>

          <div className="relative z-10 max-w-2xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                OpenZeppelin Smart Accounts v0.8.0
              </Badge>
              <Badge variant="outline" className="border-zinc-700 bg-zinc-900 text-zinc-300">
                Testnet Protection Layer · Not a Lender
              </Badge>
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-zinc-50 sm:text-4xl sm:leading-tight">
              Automated Liquidation Defense Without Giving Up Custody
            </h1>

            <p className="text-sm leading-relaxed text-zinc-300 sm:text-base">
              {t.subtitle}. Keep your collateral and emergency USDC reserve inside your own Soroban Smart Account while
              bounded, permissionless 5-second keepers stabilize your Health Factor during market drawdowns.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                size="lg"
                className="bg-zinc-100 text-zinc-950 hover:bg-zinc-200"
                onClick={() => onLaunchApp("shield")}
              >
                Launch Testnet Workspace <ArrowRight className="size-4" />
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="border-zinc-700 bg-[#1c1c20] text-zinc-100 hover:bg-zinc-800"
                onClick={() => onLaunchApp("lab")}
              >
                <Flame className="size-4 text-amber-400" /> Explore Crash Lab
              </Button>
              <Button
                size="lg"
                variant="ghost"
                className="text-zinc-300 hover:bg-zinc-900 hover:text-zinc-100"
                onClick={() => onLaunchApp("registry")}
              >
                Inspect Contracts
              </Button>
            </div>
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <Card className="border-zinc-800 bg-[#161619]">
            <CardHeader className="pb-2">
              <KeyRound className="mb-1 size-5 text-emerald-400" />
              <CardTitle className="text-sm text-zinc-100">Zero-Custody Bounds</CardTitle>
              <CardDescription className="text-xs text-zinc-400">
                Funds remain inside your Personal Smart Account (<code>v0.8.0</code>). <code>KyroosPolicy</code> locks
                destinations, swaps, and short-window <code>swap_deadline</code> (&lt;= 600s) per call.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card className="border-zinc-800 bg-[#161619]">
            <CardHeader className="pb-2">
              <Layers className="mb-1 size-5 text-amber-400" />
              <CardTitle className="text-sm text-zinc-100">Stage 1 Reserve-First + Mode B</CardTitle>
              <CardDescription className="text-xs text-zinc-400">
                Repays debt using idle USDC first at zero DEX slippage, then unwinds XLM iteratively via{" "}
                <code>SoroswapRouterDirect</code> — even if Blend freezes flash loans (<code>On Ice</code>).
              </CardDescription>
            </CardHeader>
          </Card>

          <Card className="border-zinc-800 bg-[#161619]">
            <CardHeader className="pb-2">
              <Radio className="mb-1 size-5 text-sky-400" />
              <CardTitle className="text-sm text-zinc-100">Fail-Closed Dual Oracles</CardTitle>
              <CardDescription className="text-xs text-zinc-400">
                Cross-checks Reflector SEP-40 TWAP against RedStone SEP-40 (<code>DualOracleGuard</code>). Halts
                automation on stale feeds or cross-feed divergence.
              </CardDescription>
            </CardHeader>
          </Card>
        </section>

        <section>
          <PreWalletHook
            busy={false}
            onCreatePasskey={() => onLaunchApp("shield")}
            onConnectWallet={() => onLaunchApp("shield")}
            showActions={false}
          />
        </section>

        <Card className="border-zinc-800 bg-[#141416]">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs text-zinc-400">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 size-4 shrink-0 text-zinc-400" />
              <span>
                <strong className="text-zinc-200">Honest Testnet Scope:</strong> Isolated Testnet demos run on{" "}
                <code>KyroosDemoPool</code> with Kyroos-controlled demo oracles, while the real guard reads Reflector
                + RedStone. Mainnet automation is disabled (`KEEPER_EXECUTE=false` default; read-only shadow only).
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="border-zinc-700 bg-[#1c1c20] text-zinc-100 hover:bg-zinc-800"
              onClick={() => onLaunchApp("portfolio")}
            >
              Open Portfolio &amp; CSV <ArrowRight className="size-3.5" />
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
