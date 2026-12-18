import { useMemo, useState } from "react";
import { Check, Coins, Copy, Cpu, ExternalLink, Landmark, Radio, Search, Shield } from "lucide-react";
import { getTestnetConfig } from "@kyroos/sdk";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { stellarExpertContractUrl } from "@/wallet";

type RegistryCategory = "all" | "core" | "oracle" | "defi";

interface RegistryEntry {
  label: string;
  ticker: string;
  category: Exclude<RegistryCategory, "all">;
  id: string;
  role: string;
  tier: string;
  note: string;
  icon: typeof Shield;
}

export function ContractRegistry() {
  const cfg = getTestnetConfig();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<RegistryCategory>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const items: RegistryEntry[] = useMemo(
    () => [
      {
        label: "KYROOS PROTECTOR",
        ticker: "CORE",
        category: "core",
        id: cfg.kyroos.kyroosProtector,
        role: "Stage 1 + Mode B",
        tier: "Stateless",
        note: "Coordinates Reserve-First USDC repay & iterative Mode B unwind within policy bounds.",
        icon: Shield,
      },
      {
        label: "KYROOS POLICY",
        ticker: "AUTH",
        category: "core",
        id: cfg.kyroos.kyroosPolicy,
        role: "OZ v0.8.0 Policy",
        tier: "Account Bound",
        note: "Enforces trigger HF, cooldown ledgers, daily caps, destination lock & set_paused.",
        icon: Shield,
      },
      {
        label: "DUAL ORACLE GUARD",
        ticker: "ORACLE",
        category: "oracle",
        id: cfg.kyroos.dualOracleGuard,
        role: "Fail-Closed Band",
        tier: "Pure Getter",
        note: "Checks Reflector TWAP against RedStone SEP-40 feed; halts rescues on >200 bps spread.",
        icon: Radio,
      },
      {
        label: "REDSTONE ADAPTER",
        ticker: "FEED",
        category: "oracle",
        id: cfg.kyroos.redstoneSep40Adapter,
        role: "8 -> 14 Decimals",
        tier: "SEP-40 Facade",
        note: "Normalizes RedStone multi-feed 8-decimal prices and ms timestamps into Soroban SEP-40.",
        icon: Radio,
      },
      {
        label: "SWAP ADAPTER",
        ticker: "DEX",
        category: "defi",
        id: cfg.kyroos.swapAdapter,
        role: "Soroswap Router",
        tier: "Balance Delta",
        note: "Executes bounded Mode B swaps verifying exact vault balance deltas >= min_out.",
        icon: Cpu,
      },
      {
        label: "TESTNET BLEND POOL",
        ticker: "REAL",
        category: "defi",
        id: cfg.blendV2.pool,
        role: "Real Blend V2 pool (Testnet)",
        tier: "Testnet Real",
        note: "Shared Blend V2 Testnet pool (protection layer infrastructure only — Kyroos is not a lender).",
        icon: Landmark,
      },
      ...(cfg.kyroos.simulationOracleA || cfg.kyroos.simulationOracle
        ? [
            {
              label: "TESTNET SIMULATION ORACLE",
              ticker: "SIM",
              category: "oracle" as const,
              id: cfg.kyroos.simulationOracleA ?? cfg.kyroos.simulationOracle!,
              role: "Testnet simulation oracle (Kyroos-controlled)",
              tier: "Simulation Only",
              note: "Testnet simulation oracle (Kyroos-controlled, 7 decimals) synced from DualOracleGuard validate_price when healthy; Crash Lab infrastructure only.",
              icon: Radio,
            },
          ]
        : []),
      ...(cfg.kyroos.simulationDualOracleGuard
        ? [
            {
              label: "SIMULATION DUAL ORACLE GUARD",
              ticker: "SIM",
              category: "oracle" as const,
              id: cfg.kyroos.simulationDualOracleGuard,
              role: "simulation guard, controlled prices",
              tier: "Simulation Only",
              note: "Second instance of dual_oracle_guard.wasm fed by SimOracleA + SimOracleB for gradual crash & guard-halt simulations (real guard stays on Reflector + RedStone).",
              icon: Radio,
            },
          ]
        : []),
      ...(cfg.kyroos.simulationPool
        ? [
            {
              label: "KYROOS SIMULATION POOL",
              ticker: "SIM",
              category: "defi" as const,
              id: cfg.kyroos.simulationPool,
              role: "Blend-compatible Testnet simulation pool",
              tier: "Simulation Only",
              note: "Kyroos Blend V2-compatible Testnet simulation pool (XLM 0.75/0.85, kUSDC 0.90/0.95); Crash Lab infrastructure only, not a lender product.",
              icon: Landmark,
            },
          ]
        : []),
      ...(cfg.tokens.kusdc
        ? [
            {
              label: "KYROOS SIMULATION USD (kUSDC)",
              ticker: "TOKEN",
              category: "defi" as const,
              id: cfg.tokens.kusdc,
              role: "SEP-41 Testnet Simulation Token + Faucet",
              tier: "Simulation Only",
              note: "Bounded Testnet simulation USD token paired 1:1 with USD oracle feeds & seeded in Soroswap XLM/kUSDC.",
              icon: Coins,
            },
          ]
        : []),
      {
        label: "REFLECTOR SEP-40",
        ticker: "ORACLE",
        category: "oracle",
        id: cfg.oracles.reflectorExternalCexDex,
        role: "Primary TWAP",
        tier: "14 Decimals",
        note: "Primary CEX/DEX Reflector 5-minute tick oracle checked via trimmed TWAP.",
        icon: Radio,
      },
      {
        label: "WEBAUTHN VERIFIER",
        ticker: "OZ 0.8",
        category: "core",
        id: cfg.ozSmartAccountV080.webauthnVerifier,
        role: "Low-S secp256r1",
        tier: "Passkey",
        note: `OpenZeppelin v0.8.0 biometric verifier paired with WASM ${cfg.ozSmartAccountV080.wasmHash.slice(0, 10)}...`,
        icon: Shield,
      },
    ],
    [cfg],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (category !== "all" && it.category !== category) return false;
      if (!q) return true;
      return (
        it.label.toLowerCase().includes(q) ||
        it.ticker.toLowerCase().includes(q) ||
        it.id.toLowerCase().includes(q) ||
        it.note.toLowerCase().includes(q)
      );
    });
  }, [items, query, category]);

  const copyId = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="space-y-4">
      {/* Filter & Search Toolbar (modeled on screenshot Search + Sort bar) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-zinc-100">Verified Stellar Testnet Registry</h2>
          <p className="text-xs text-zinc-500">Live deployed contracts for Protocol 25+ / Blend Testnet pools</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-zinc-500" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contract or C..."
              className="h-8 border-zinc-800 bg-[#18181b] pl-8 text-xs text-zinc-100 placeholder:text-zinc-500"
            />
          </div>
          <Select value={category} onValueChange={(v) => setCategory(v as RegistryCategory)}>
            <SelectTrigger size="sm" className="w-[130px] border-zinc-800 bg-[#18181b] text-xs text-zinc-200">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="border-zinc-800 bg-[#18181b] text-zinc-100">
              <SelectItem value="all">All Contracts</SelectItem>
              <SelectItem value="core">Core &amp; Auth</SelectItem>
              <SelectItem value="oracle">Dual Oracles</SelectItem>
              <SelectItem value="defi">Blend &amp; DEX</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 2-Column Structured Card Grid matching NEXUSCOIN / RONNY88 layout */}
      <div className="grid gap-4 md:grid-cols-2">
        {filtered.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.id} className="border-border bg-card py-4 transition-colors hover:border-zinc-700">
              <CardHeader className="px-4 pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-200">
                      <Icon className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-semibold tracking-tight text-zinc-100">
                          {item.label}
                        </span>
                        <span className="text-[11px] font-medium text-zinc-500">{item.ticker}</span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">
                        {item.id.slice(0, 8)}…{item.id.slice(-6)}
                      </div>
                    </div>
                  </div>
                  <Badge variant="outline" className="shrink-0 border-zinc-800 bg-[#141416] text-[10px] text-amber-400">
                    Testnet
                  </Badge>
                </div>
              </CardHeader>

              <CardContent className="space-y-3 px-4">
                <div className="grid grid-cols-3 gap-2 border-y border-zinc-800/80 py-2.5 text-xs">
                  <div>
                    <div className="text-[11px] text-zinc-500">Role</div>
                    <div className="mt-0.5 truncate font-medium text-emerald-400">{item.role}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-zinc-500">Layer</div>
                    <div className="mt-0.5 truncate font-medium text-zinc-100">{item.tier}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-zinc-500">Chain</div>
                    <div className="mt-0.5 font-medium text-zinc-200">Soroban</div>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-zinc-500">Specification</div>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">{item.note}</p>
                </div>
              </CardContent>

              <CardFooter className="flex items-center justify-between gap-2 px-4 pt-1">
                <a
                  href={stellarExpertContractUrl(item.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#141416] px-2.5 text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-100"
                >
                  Inspect Explorer <ExternalLink className="size-3" />
                </a>
                <Button
                  size="xs"
                  variant="outline"
                  className="border-zinc-700 bg-[#1c1c20] text-zinc-200 hover:bg-zinc-800"
                  onClick={() => copyId(item.id)}
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="size-3 text-emerald-400" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" /> Copy Address
                    </>
                  )}
                </Button>
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
