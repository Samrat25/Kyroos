import { Activity, Coins, Landmark, LogOut, Radio, Shield, Vault, Wallet } from "lucide-react";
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

export type NavView = "oracle" | "portfolio" | "vault" | "guard" | "lend" | "diagnostics";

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
  const navItems: Array<{ id: NavView; label: string; icon: typeof Radio }> = [
    { id: "oracle", label: t.tabOracle, icon: Radio },
    { id: "portfolio", label: t.tabPortfolio, icon: Wallet },
    { id: "vault", label: t.tabVault, icon: Vault },
    { id: "guard", label: t.tabGuard, icon: Shield },
    { id: "lend", label: t.tabLend, icon: Landmark },
  ];

  return (
    <Sidebar className="border-r border-sidebar-border bg-sidebar">
      <SidebarHeader className="px-4 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-emerald-600 dark:text-emerald-400">
            <svg viewBox="0 0 24 24" className="size-4 stroke-current" fill="none" strokeWidth="1.75" aria-hidden="true">
              <polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5" />
              <polyline points="4 7.5 12 12 20 7.5" />
              <line x1="12" y1="12" x2="12" y2="21" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-foreground">{t.brand}</div>
            <div className="truncate text-[11px] text-muted-foreground">Blend V2 Risk Layer</div>
          </div>
        </div>
      </SidebarHeader>

      <SidebarSeparator />

      <SidebarContent className="py-3">
        <SidebarGroup>
          <SidebarGroupLabel className="px-3 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
            Workspace
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1 px-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = view === item.id;
                return (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      isActive={active}
                      onClick={() => onSelectView(item.id)}
                      className={
                        active
                          ? "h-10 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 font-medium text-foreground"
                          : "h-10 rounded-lg border border-transparent px-2.5 text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                      }
                    >
                      <span
                        className={
                          active
                            ? "flex size-6 shrink-0 items-center justify-center rounded-md bg-emerald-600 text-white dark:bg-emerald-500 dark:text-zinc-950"
                            : "flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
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
      </SidebarContent>

      <SidebarSeparator />

      <SidebarFooter className="p-3">
        <div className="rounded-lg border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">Non-Custodial</span>
            <Badge
              variant="outline"
              className={
                keeperOnline
                  ? "border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-600 dark:text-emerald-400"
                  : "border-border bg-muted text-[10px] text-muted-foreground"
              }
            >
              {keeperOnline ? "Keeper Live" : "RPC Direct"}
            </Badge>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
            OpenZeppelin Smart Account v0.8.0 bounds cap every keeper action.
          </p>

          <Button
            size="xs"
            variant={view === "diagnostics" ? "secondary" : "ghost"}
            className="mt-2 w-full justify-start text-[11px]"
            onClick={() => onSelectView("diagnostics")}
          >
            <Activity className="size-3" /> {t.tabDiagnostics}
          </Button>

          {session && (
            <div className="mt-2.5 flex items-center gap-1.5">
              {session.kind === "smart-account" && (
                <Button
                  size="xs"
                  variant="secondary"
                  className="flex-1"
                  onClick={onFriendbotTopup}
                  disabled={Boolean(busyMsg)}
                >
                  <Coins className="size-3" /> +Friendbot
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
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
