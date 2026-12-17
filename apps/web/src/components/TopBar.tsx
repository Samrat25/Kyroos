import { Check, Copy, ExternalLink, Fingerprint, Radio, Scale, Wallet } from "lucide-react";
import { formatFixed7, type LiveTestnetSnapshot, type OnChainKyroosEvent } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SidebarTrigger } from "@/components/ui/sidebar";
import type { Locale, TranslationDict } from "@/i18n";
import {
  getActiveSmartAccountAddress,
  stellarExpertAccountUrl,
  stellarExpertTxUrl,
  type ActiveSession,
} from "@/wallet";

interface Props {
  t: TranslationDict;
  locale: Locale;
  onLocaleChange: (loc: Locale) => void;
  session: ActiveSession;
  snapshot: LiveTestnetSnapshot | null;
  ownerWalletXlm7: bigint | null;
  recentEvents: OnChainKyroosEvent[];
  keeperOnline: boolean;
  keeperRoundMs: number;
  secsAgo: number;
  busyMsg: string | null;
  copiedId: string | null;
  onCopy: (id: string) => void;
  onConnectWallet: () => void;
  onCreatePasskeyVault: () => void;
}

export function TopBar({
  t,
  locale,
  onLocaleChange,
  session,
  snapshot,
  ownerWalletXlm7,
  recentEvents,
  keeperOnline,
  keeperRoundMs,
  secsAgo,
  busyMsg,
  copiedId,
  onCopy,
  onConnectWallet,
  onCreatePasskeyVault,
}: Props) {
  const activeSa = getActiveSmartAccountAddress(session);
  const xlmUsdNum = snapshot?.xlmPrice.pMin14 ? Number(snapshot.xlmPrice.pMin14) / 1e14 : null;

  return (
    <header className="sticky top-0 z-30 w-full min-w-0 overflow-hidden border-b border-border bg-[#121214]">
      {/* Top Status & Action Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4 lg:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SidebarTrigger className="border border-zinc-800 bg-[#1a1a1e] text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100" />

          <div className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#18181b] px-2 text-[11px] font-medium text-zinc-200 sm:gap-2 sm:px-2.5 sm:text-xs">
            <span className="size-1.5 rounded-full bg-amber-400" />
            <span>{t.testnetBadge}</span>
          </div>

          <div className="hidden items-center gap-3 text-xs text-zinc-400 sm:flex">
            <span>
              XLM:{" "}
              <strong className="font-medium text-zinc-100">
                {xlmUsdNum !== null ? `$${xlmUsdNum.toFixed(4)}` : "Unavailable"}
              </strong>
            </span>
            <span className="text-zinc-700">|</span>
            <span className="inline-flex items-center gap-1.5">
              <Radio className={`size-3 ${keeperOnline ? "text-emerald-400" : "text-zinc-500"}`} />
              {snapshot ? `Ledger #${snapshot.ledgerSequence}` : "Syncing RPC..."}
              <span className="text-zinc-500">
                ({secsAgo}s{keeperOnline ? ` · ${keeperRoundMs}ms` : ""})
              </span>
            </span>
          </div>
        </div>

        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
          {!session ? (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-8 border-zinc-700 bg-[#1c1c20] px-2.5 text-xs text-zinc-100 hover:bg-zinc-800"
                onClick={onConnectWallet}
                disabled={Boolean(busyMsg)}
              >
                <Wallet className="size-3.5" />
                <span className="hidden sm:inline">Connect Wallet</span>
                <span className="sm:hidden">Wallet</span>
              </Button>
              <Button
                size="sm"
                className="h-8 bg-zinc-100 px-2.5 text-xs text-zinc-950 hover:bg-zinc-200"
                onClick={onCreatePasskeyVault}
                disabled={Boolean(busyMsg)}
              >
                <Fingerprint className="size-3.5" />
                <span className="hidden sm:inline">Instant Passkey Vault</span>
                <span className="sm:hidden">Passkey</span>
              </Button>
            </>
          ) : (
            <>
              <div className="flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#18181b] px-2.5 text-xs">
                <Badge
                  variant="outline"
                  className={
                    session.kind === "smart-account"
                      ? "h-5 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-400"
                      : "h-5 border-zinc-700 bg-zinc-900 px-1.5 text-[10px] text-zinc-300"
                  }
                >
                  {session.kind === "smart-account" ? "PASSKEY" : "WALLET"}
                </Badge>
                <a
                  href={stellarExpertAccountUrl(session.address)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-300 hover:text-zinc-100"
                >
                  {session.address.slice(0, 5)}…{session.address.slice(-4)}
                  <ExternalLink className="size-3 text-zinc-500" />
                </a>
                <button
                  type="button"
                  onClick={() => onCopy(session.address)}
                  className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  aria-label="Copy connected address"
                >
                  {copiedId === session.address ? (
                    <Check className="size-3 text-emerald-400" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                </button>
              </div>

              {session.kind === "external" && session.linkedSmartAccount && (
                <div className="hidden h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#18181b] px-2.5 text-xs md:flex">
                  <Badge
                    variant="outline"
                    className="h-5 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-400"
                  >
                    VAULT
                  </Badge>
                  <a
                    href={stellarExpertAccountUrl(session.linkedSmartAccount)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-300 hover:text-zinc-100"
                  >
                    {session.linkedSmartAccount.slice(0, 5)}…{session.linkedSmartAccount.slice(-4)}
                    <ExternalLink className="size-3 text-zinc-500" />
                  </a>
                </div>
              )}
            </>
          )}

          <Select value={locale} onValueChange={(v) => onLocaleChange(v as Locale)}>
            <SelectTrigger size="sm" className="w-[82px] border-zinc-800 bg-[#18181b] text-xs text-zinc-200">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-zinc-800 bg-[#18181b] text-zinc-100">
              <SelectItem value="en">EN</SelectItem>
              <SelectItem value="bn">বাংলা</SelectItem>
              <SelectItem value="hi">हिन्दी</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Live Telemetry & Event Pill Ticker Bar (CryptoGraphy reference style) */}
      <div className="min-w-0 max-w-full overflow-hidden border-t border-zinc-900 bg-[#141416] px-3 py-1.5 sm:px-4 lg:px-6">
        <ScrollArea className="w-full max-w-full whitespace-nowrap">
          <div className="flex items-center gap-2 text-[11px]">
            <div className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#1a1a1e] px-2.5 py-1 text-zinc-400">
              <Scale className="size-3 text-zinc-400" />
              <span>Reflector</span>
              <strong className="font-medium text-zinc-200">
                {snapshot?.xlmPrice.pRef14 ? `$${(Number(snapshot.xlmPrice.pRef14) / 1e14).toFixed(4)}` : "Unavailable"}
              </strong>
              <span className="text-zinc-600">vs</span>
              <span>RedStone</span>
              <strong className="font-medium text-zinc-200">
                {snapshot?.xlmPrice.pSec14 ? `$${(Number(snapshot.xlmPrice.pSec14) / 1e14).toFixed(4)}` : "Unavailable"}
              </strong>
              <span className="text-zinc-500">
                ({snapshot?.oracleSpreadBps !== null && snapshot?.oracleSpreadBps !== undefined ? `${snapshot.oracleSpreadBps} bps` : "—"})
              </span>
            </div>

            {session && snapshot && (
              <div className="inline-flex shrink-0 items-center gap-2 rounded-md border border-zinc-800 bg-[#1a1a1e] px-2.5 py-1 text-zinc-400">
                {session.kind === "external" && ownerWalletXlm7 !== null && (
                  <span>
                    Wallet <strong className="text-zinc-200">{formatFixed7(ownerWalletXlm7, 2)} XLM</strong>
                  </span>
                )}
                <span>
                  {activeSa ? "Vault" : "Acct"}{" "}
                  <strong className="text-zinc-200">{formatFixed7(snapshot.walletXlmBalance7, 2)} XLM</strong>
                </span>
                <span className="text-zinc-700">·</span>
                <strong className="text-emerald-400">${formatFixed7(snapshot.walletUsdcBalance7, 2)} USDC</strong>
              </div>
            )}

            {recentEvents.slice(0, 4).map((ev) => (
              <a
                key={ev.id}
                href={ev.txHash ? stellarExpertTxUrl(ev.txHash) : stellarExpertAccountUrl(ev.smartAccount)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#1a1a1e] px-2.5 py-1 text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
              >
                <span
                  className={
                    ev.kind === "PROTECTED"
                      ? "size-1.5 rounded-full bg-emerald-400"
                      : ev.kind === "REFUSED"
                        ? "size-1.5 rounded-full bg-amber-400"
                        : "size-1.5 rounded-full bg-zinc-400"
                  }
                />
                <span className="font-mono text-zinc-200">
                  {ev.smartAccount.slice(0, 5)}…{ev.smartAccount.slice(-4)}
                </span>
                <span>{ev.kind}</span>
                <span className="text-zinc-500">#{ev.ledger}</span>
              </a>
            ))}
          </div>
          <ScrollBar orientation="horizontal" className="h-1.5" />
        </ScrollArea>
      </div>
    </header>
  );
}
