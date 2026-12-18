import { ArrowRight, KeyRound, Layers, Lock, Moon, Radio, ShieldCheck, Sun } from "lucide-react";
import type { LiveTestnetSnapshot } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Locale, TranslationDict } from "@/i18n";
import type { NavView } from "./AppSidebar";

interface Props {
  t: TranslationDict;
  locale: Locale;
  onLocaleChange: (loc: Locale) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  snapshot: LiveTestnetSnapshot | null;
  keeperOnline: boolean;
  onLaunchApp: (initialView?: NavView) => void;
}

export function LandingPage({
  t,
  locale,
  onLocaleChange,
  theme,
  onToggleTheme,
  snapshot,
  keeperOnline,
  onLaunchApp,
}: Props) {
  const xlmUsd = snapshot?.xlmPrice.pMin14 ? Number(snapshot.xlmPrice.pMin14) / 1e14 : null;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-md border border-border bg-card text-emerald-600 dark:text-emerald-400">
              <ShieldCheck className="size-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-foreground">{t.brand}</div>
              <div className="text-[11px] text-muted-foreground">Liquidation Protection Layer · Stellar</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge variant="outline" className="hidden border-border bg-card text-[11px] text-muted-foreground sm:inline-flex tabular-nums">
              <span className={`mr-1.5 size-1.5 rounded-full ${keeperOnline ? "bg-emerald-500" : "bg-amber-500"}`} />
              {t.testnetBadge} {xlmUsd !== null ? `· XLM $${xlmUsd.toFixed(4)}` : ""}
            </Badge>

            <Button size="icon" variant="outline" className="size-8" onClick={onToggleTheme} aria-label="Toggle theme">
              {theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            </Button>

            <Select value={locale} onValueChange={(v) => onLocaleChange(v as Locale)}>
              <SelectTrigger aria-label="Language" className="h-8 w-[96px] bg-card text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="bn">বাংলা</SelectItem>
                <SelectItem value="hi">हिन्दी</SelectItem>
              </SelectContent>
            </Select>

            <Button
              size="sm"
              className="bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950"
              onClick={() => onLaunchApp("oracle")}
            >
              {t.launchAppLabel} <ArrowRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-12 sm:px-6">
        <section className="rounded-xl border border-border bg-card p-6 sm:p-10">
          <div className="max-w-2xl space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                OpenZeppelin Smart Accounts v0.8.0
              </Badge>
              <Badge variant="outline" className="text-muted-foreground">
                Protection Layer · Not a Lender
              </Badge>
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-foreground sm:text-4xl sm:leading-tight">
              Automated Liquidation Defense Without Giving Up Custody
            </h1>

            <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
              {t.subtitle}. Keep collateral and stable reserves inside your own Soroban Smart Account while bounded,
              permissionless keepers stabilize your Health Factor within dual-oracle guardrails.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                size="lg"
                className="bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950"
                onClick={() => onLaunchApp("oracle")}
              >
                {t.launchAppLabel} <ArrowRight className="size-4" />
              </Button>
              <Button size="lg" variant="outline" onClick={() => onLaunchApp("guard")}>
                Open Guard &amp; Crash Lab
              </Button>
              <Button size="lg" variant="ghost" onClick={() => onLaunchApp("portfolio")}>
                {t.tabPortfolio}
              </Button>
            </div>
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <Card className="border-border bg-card">
            <CardHeader>
              <KeyRound className="mb-1 size-5 text-emerald-600 dark:text-emerald-400" />
              <CardTitle className="text-sm text-foreground">Zero-Custody Bounds</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Assets stay inside your Personal Smart Account (v0.8.0). KyroosPolicy locks destinations, swap bounds,
                and short-window deadlines per call.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader>
              <Layers className="mb-1 size-5 text-emerald-600 dark:text-emerald-400" />
              <CardTitle className="text-sm text-foreground">Stage 1 Reserve-First + Mode B</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Repays debt from idle stablecoins first at 0% DEX slippage, then unwinds Blend collateral iteratively via
                SoroswapRouterDirect if needed.
              </CardDescription>
            </CardHeader>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader>
              <Radio className="mb-1 size-5 text-emerald-600 dark:text-emerald-400" />
              <CardTitle className="text-sm text-foreground">Fail-Closed Dual Oracles</CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Cross-checks Reflector SEP-40 TWAP against RedStone SEP-40. Halts automation on stale feeds or
                cross-feed divergence.
              </CardDescription>
            </CardHeader>
          </Card>
        </section>

        <Card className="border-border bg-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 text-xs text-muted-foreground">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                <strong className="text-foreground">Testnet Scope:</strong> Runs against both the shared Blend Testnet
                pool (skewed external oracle) and Kyroos&apos;s Testnet simulation pool (controlled prices). Mainnet
                execution stays disabled (<code className="text-foreground">KEEPER_EXECUTE=false</code>).
              </span>
            </div>
            <Button size="sm" variant="outline" onClick={() => onLaunchApp("lend")}>
              Open {t.tabLend} <ArrowRight className="size-3.5" />
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
