import { Activity, Coins, Database, Flame, KeyRound, Layers, LogOut, Shield, Sliders, Wallet } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { TranslationDict } from "@/i18n";
import type { ActiveSession } from "@/wallet";

export type NavView = "shield" | "position" | "portfolio" | "arm" | "lab" | "registry" | "activity";

interface Props {
  view: NavView;
  onSelectView: (view: NavView) => void;
  t: TranslationDict;
  session: ActiveSession;
  keeperOnline: boolean;
  busyMsg: string | null;
  onFriendbotTopup: () => void;
  onDisconnect: () => void;
}

export function AppSidebar({
  view,
  onSelectView,
  t,
  session,
  keeperOnline,
  busyMsg,
  onFriendbotTopup,
  onDisconnect,
}: Props) {
  const generalItems: Array<{ id: NavView; label: string; icon: typeof Shield }> = [
    { id: "shield", label: t.tabShield, icon: Shield },
    { id: "position", label: "Position & Buffer", icon: Layers },
    { id: "portfolio", label: "Portfolio & CSV", icon: Wallet },
  ];

  const protectionItems: Array<{ id: NavView; label: string; icon: typeof Sliders }> = [
    { id: "arm", label: t.tabArmRule, icon: Sliders },
    { id: "activity", label: t.tabActivity, icon: Activity },
  ];

  const exploreItems: Array<{ id: NavView; label: string; icon: typeof Flame }> = [
    { id: "lab", label: t.tabCrashLab, icon: Flame },
    { id: "registry", label: "Contract Registry", icon: Database },
  ];

  const renderGroup = (
    heading: string,
    items: Array<{ id: NavView; label: string; icon: typeof Shield }>,
  ) => (
    <SidebarGroup>
      <SidebarGroupLabel className="px-3 text-[11px] font-medium tracking-wider text-zinc-500 uppercase">
        {heading}
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-1 px-2">
          {items.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <SidebarMenuItem key={item.id}>
                <SidebarMenuButton
                  isActive={active}
                  onClick={() => onSelectView(item.id)}
                  className={
                    active
                      ? "h-10 rounded-lg border border-zinc-700/80 bg-[#222227] px-2.5 font-medium text-zinc-50 hover:bg-[#27272d]"
                      : "h-10 rounded-lg border border-transparent px-2.5 text-zinc-400 hover:bg-zinc-900/70 hover:text-zinc-100"
                  }
                >
                  <span
                    className={
                      active
                        ? "flex size-6 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-950"
                        : "flex size-6 shrink-0 items-center justify-center rounded-md bg-zinc-900 text-zinc-400"
                    }
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className="truncate text-[13px]">{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );

  return (
    <Sidebar className="border-r border-sidebar-border bg-sidebar">
      <SidebarHeader className="px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 text-zinc-100">
            <svg viewBox="0 0 24 24" className="size-4 stroke-current" fill="none" strokeWidth="1.75" aria-hidden="true">
              <polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5" />
              <polyline points="4 7.5 12 12 20 7.5" />
              <line x1="12" y1="12" x2="12" y2="21" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-zinc-100">{t.brand}</div>
            <div className="truncate text-[11px] text-zinc-500">Liquidation Shield · Blend V2</div>
          </div>
        </div>
      </SidebarHeader>

      <SidebarSeparator />

      <SidebarContent className="py-2">
        {renderGroup("General", generalItems)}
        {renderGroup("Protection", protectionItems)}
        {renderGroup("Simulation & Specs", exploreItems)}
      </SidebarContent>

      <SidebarSeparator />

      <SidebarFooter className="p-3">
        <div className="rounded-lg border border-zinc-800 bg-[#18181b] p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
              <KeyRound className="size-3.5 text-zinc-400" />
              <span>Non-Custodial</span>
            </div>
            <Badge
              variant="outline"
              className={
                keeperOnline
                  ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-400"
                  : "border-zinc-700 bg-zinc-900 text-[10px] text-zinc-400"
              }
            >
              {keeperOnline ? "Keeper Live" : "RPC Direct"}
            </Badge>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
            OZ Smart Account v0.8.0 bounds cap every automated action.
          </p>

          {session && (
            <div className="mt-2.5 flex items-center gap-1.5">
              {session.kind === "smart-account" && (
                <Button
                  size="xs"
                  variant="secondary"
                  className="flex-1 border border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                  onClick={onFriendbotTopup}
                  disabled={Boolean(busyMsg)}
                >
                  <Coins className="size-3" /> +Friendbot
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                className="border-zinc-800 bg-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                onClick={onDisconnect}
                title="Disconnect session"
              >
                <LogOut className="size-3" />
                {session.kind !== "smart-account" && <span className="ml-1">Disconnect</span>}
              </Button>
            </div>
          )}
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
