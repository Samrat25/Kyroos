import { Check, Copy, ExternalLink, Fingerprint, Moon, Radio, Sun, Wallet } from "lucide-react";
import { type LiveTestnetSnapshot } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SidebarTrigger } from "@/components/ui/sidebar";
import type { Locale, TranslationDict } from "@/i18n";
import { stellarExpertAccountUrl, type ActiveSession } from "@/wallet";

interface Props {
  t: TranslationDict;
  locale: Locale;
  onLocaleChange: (loc: Locale) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  keeperOnline: boolean;
  keeperRoundMs: number;
  secsAgo: number;
  busyMsg: string | null;
  copiedId: string | null;
  onCopy: (id: string) => void;
  onConnectWallet: () => void;
  onCreatePasskeyVault: () => void;
  onOpenDiagnostics?: () => void;
}

export function TopBar({
  t,
  locale,
  onLocaleChange,
  theme,
  onToggleTheme,
  session,
  snapshot,
  keeperOnline,
  keeperRoundMs,
  secsAgo,
  busyMsg,
  copiedId,
  onCopy,
  onConnectWallet,
  onCreatePasskeyVault,
  onOpenDiagnostics,
}: Props) {
  const xlmUsdNum = snapshot?.xlmPrice.pMin14 ? Number(snapshot.xlmPrice.pMin14) / 1e14 : null;

  return (
    <header className="sticky top-0 z-30 w-full min-w-0 border-b border-border bg-background/95 backdrop-blur">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5 lg:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <SidebarTrigger className="border border-border bg-card text-muted-foreground hover:text-foreground" />

          <div className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[11px] font-medium text-foreground">
            <span className="size-1.5 rounded-full bg-amber-500" />
            <span>{t.testnetBadge}</span>
          </div>

          <div className="hidden items-center gap-3 text-xs text-muted-foreground sm:flex tabular-nums">
            <span>
              XLM Guard:{" "}
              <strong className="font-semibold text-foreground">
                {xlmUsdNum !== null ? `$${xlmUsdNum.toFixed(4)}` : t.unavailable}
              </strong>
            </span>
            <span className="text-border">|</span>
            <button
              type="button"
              onClick={onOpenDiagnostics}
              className="inline-flex items-center gap-1.5 hover:text-foreground"
              title="Open System Diagnostics"
            >
              <Radio className={`size-3 ${keeperOnline ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`} />
              {snapshot ? `Ledger #${snapshot.ledgerSequence}` : "Syncing RPC..."}
              <span className="text-muted-foreground">
                ({secsAgo}s{keeperOnline ? ` · ${keeperRoundMs}ms` : ""})
              </span>
            </button>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            size="icon"
            variant="outline"
            className="size-8"
            onClick={onToggleTheme}
            aria-label={theme === "dark" ? t.themeLight : t.themeDark}
            title={theme === "dark" ? t.themeLight : t.themeDark}
          >
            {theme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
          </Button>

          {!session ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-8 px-2.5 text-xs"
                onClick={onConnectWallet}
                disabled={Boolean(busyMsg)}
              >
                <Wallet className="size-3.5" />
                <span className="hidden sm:inline">Connect Wallet</span>
                <span className="sm:hidden">Wallet</span>
              </Button>
              <Button
                size="sm"
                className="h-8 bg-emerald-600 px-2.5 text-xs text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-zinc-950 dark:hover:bg-emerald-400"
                onClick={onCreatePasskeyVault}
                disabled={Boolean(busyMsg)}
              >
                <Fingerprint className="size-3.5" />
                <span className="hidden sm:inline">Passkey Account</span>
                <span className="sm:hidden">Passkey</span>
              </Button>
            </>
          ) : (
            <div className="flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs">
              <Badge
                variant="outline"
                className={
                  session.kind === "smart-account"
                    ? "h-5 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-400"
                    : "h-5 border-border bg-muted px-1.5 text-[10px] text-foreground"
                }
              >
                {session.kind === "smart-account" ? "PASSKEY" : "WALLET"}
              </Badge>
              <a
                href={stellarExpertAccountUrl(session.address)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground hover:underline"
              >
                {session.address.slice(0, 5)}…{session.address.slice(-4)}
                <ExternalLink className="size-3 text-muted-foreground" />
              </a>
              <button
                type="button"
                onClick={() => onCopy(session.address)}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Copy address"
              >
                {copiedId === session.address ? (
                  <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="size-3" />
                )}
              </button>
            </div>
          )}

          <Select value={locale} onValueChange={(v) => onLocaleChange(v as Locale)}>
            <SelectTrigger size="sm" className="w-[82px] bg-card text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="en">EN</SelectItem>
              <SelectItem value="bn">বাংলা</SelectItem>
              <SelectItem value="hi">हिन्दी</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </header>
  );
}
