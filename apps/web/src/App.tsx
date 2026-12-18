import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { ExternalLink, Landmark, Radio, Shield, Vault, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  fetchLiveTestnetSnapshot,
  fetchOnChainKyroosEvents,
  fetchOracleTickHistory,
  fetchTokenBalancesAll7,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
  type OracleHistorySnapshot,
} from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TRANSLATIONS, type Locale } from "./i18n";
import { AppSidebar, type NavView } from "./components/AppSidebar";
import { TopBar } from "./components/TopBar";
import { TxPreviewModal, type TxPreviewSpec } from "./components/TxPreviewModal";

const LandingPage = lazy(() => import("./components/LandingPage").then((m) => ({ default: m.LandingPage })));
const OraclePanel = lazy(() => import("./components/OraclePanel").then((m) => ({ default: m.OraclePanel })));
const PortfolioPanel = lazy(() => import("./components/PortfolioPanel").then((m) => ({ default: m.PortfolioPanel })));
const VaultPanel = lazy(() => import("./components/VaultPanel").then((m) => ({ default: m.VaultPanel })));
const GuardPanel = lazy(() => import("./components/GuardPanel").then((m) => ({ default: m.GuardPanel })));
const DiagnosticsPanel = lazy(() =>
  import("./components/DiagnosticsPanel").then((m) => ({ default: m.DiagnosticsPanel })),
);
const BlendPositionPanel = lazy(() =>
  import("./components/BlendPositionPanel").then((m) => ({ default: m.BlendPositionPanel })),
);

import {
  connectExternalStellarWallet,
  createAndFundPasskeyAccount,
  disconnectWallet,
  fundSessionAccount,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  loadSavedSession,
  stellarExpertTxUrl,
  type ActiveSession,
} from "./wallet";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

function loadInitialTheme(): "dark" | "light" {
  if (typeof window === "undefined") return "dark";
  return localStorage.getItem("kyroos.theme") === "light" ? "light" : "dark";
}

function readRouteAppMode(): { inApp: boolean; initialView?: NavView } {
  if (typeof window === "undefined") return { inApp: false };
  const path = window.location.pathname;
  const viewParam = new URLSearchParams(window.location.search).get("view") as NavView | null;
  const validViews: NavView[] = ["oracle", "portfolio", "vault", "guard", "lend", "diagnostics"];
  const safeView = viewParam && validViews.includes(viewParam) ? viewParam : undefined;
  return { inApp: path.startsWith("/app"), initialView: safeView };
}

export function App() {
  const initialRoute = readRouteAppMode();
  const [locale, setLocale] = useState<Locale>("en");
  const [theme, setTheme] = useState<"dark" | "light">(() => loadInitialTheme());
  const [inApp, setInApp] = useState<boolean>(initialRoute.inApp);
  const [view, setView] = useState<NavView>(initialRoute.initialView ?? "oracle");
  const [session, setSession] = useState<ActiveSession>(() => loadSavedSession());
  const [realSnapshot, setRealSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [simulationSnapshot, setSimulationSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [oracleHistory, setOracleHistory] = useState<OracleHistorySnapshot | null>(null);
  const [oracleLoading, setOracleLoading] = useState(true);
  const [balancesAll7, setBalancesAll7] = useState<{ xlm7: bigint; usdc7: bigint; kusdc7: bigint } | null>(null);
  const [recentEvents, setRecentEvents] = useState<OnChainKyroosEvent[]>([]);
  const [keeperOnline, setKeeperOnline] = useState(false);
  const [keeperRoundMs, setKeeperRoundMs] = useState(0);
  const [secsAgo, setSecsAgo] = useState(0);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [txPreview, setTxPreview] = useState<TxPreviewSpec | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const t = TRANSLATIONS[locale]!;
  const activePositionAddr = getActivePositionAddress(session);
  const activeSa = getActiveSmartAccountAddress(session);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
    localStorage.setItem("kyroos.theme", theme);
  }, [theme]);

  const toggleTheme = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

  const notifySuccess = (text: string, txHash?: string) => {
    toast.success(text, {
      action: txHash
        ? {
            label: "Stellar Expert",
            onClick: () => window.open(stellarExpertTxUrl(txHash), "_blank", "noreferrer"),
          }
        : undefined,
    });
  };

  const refreshLive = useCallback(async () => {
    try {
      const [realSnap, simSnap, hist, evs, bals] = await Promise.all([
        fetchLiveTestnetSnapshot(activePositionAddr, undefined, { simulationMode: false }).catch(() => null),
        fetchLiveTestnetSnapshot(activePositionAddr, undefined, { simulationMode: true }).catch(() => null),
        fetchOracleTickHistory().catch(() => null),
        fetchOnChainKyroosEvents(activePositionAddr).catch(() => []),
        activeSa || activePositionAddr
          ? fetchTokenBalancesAll7((activeSa ?? activePositionAddr)!).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (realSnap) setRealSnapshot(realSnap);
      if (simSnap) setSimulationSnapshot(simSnap);
      if (hist) setOracleHistory(hist);
      setOracleLoading(false);
      setRecentEvents(evs);
      if (bals) setBalancesAll7(bals);
      setSecsAgo(0);
    } catch {
      setOracleLoading(false);
    }

    try {
      const r = await fetch(`${KEEPER_URL}/api/status`);
      if (r.ok) {
        const data = (await r.json()) as { lastRoundMs?: number };
        setKeeperOnline(true);
        setKeeperRoundMs(data.lastRoundMs ?? 0);
      } else {
        setKeeperOnline(false);
      }
    } catch {
      setKeeperOnline(false);
    }
  }, [activePositionAddr, activeSa]);

  useEffect(() => {
    const onPopState = () => {
      const next = readRouteAppMode();
      setInApp(next.inApp);
      if (next.initialView) setView(next.initialView);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    void refreshLive();
    const poll = setInterval(() => void refreshLive(), 5000);
    const tick = setInterval(() => setSecsAgo((s) => s + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refreshLive]);

  const launchApp = (targetView: NavView = "oracle") => {
    setView(targetView);
    setInApp(true);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", `/app?view=${targetView}`);
    }
  };

  const handleCreatePasskeyVault = async () => {
    setBusyMsg("Creating Biometric Passkey & Deploying Smart Account v0.8.0...");
    try {
      const res = await createAndFundPasskeyAccount("Kyroos Shield");
      setSession(res.session);
      notifySuccess("Passkey Smart Account deployed & funded on Testnet!", res.fundTxHash);
      await refreshLive();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleConnectWallet = async () => {
    try {
      const ext = await connectExternalStellarWallet();
      setSession(ext);
      notifySuccess(`Connected Stellar Wallet ${ext.address.slice(0, 6)}...${ext.address.slice(-4)}`);
      await refreshLive();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes("closed") && !msg.toLowerCase().includes("cancel")) {
        toast.error(msg);
      }
    }
  };

  const handleFriendbotTopup = async () => {
    if (!session) return;
    setBusyMsg("Requesting Testnet XLM from Friendbot...");
    try {
      const hash = await fundSessionAccount(session.address);
      notifySuccess("Friendbot XLM funding confirmed!", hash.length > 20 ? hash : undefined);
      await refreshLive();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleDisconnect = async () => {
    await disconnectWallet();
    setSession(null);
    setBalancesAll7(null);
    toast.info("Disconnected session");
  };

  const copyAddr = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const mobileTabs: Array<{ id: NavView; label: string; icon: typeof Radio }> = [
    { id: "oracle", label: t.tabOracle, icon: Radio },
    { id: "portfolio", label: t.tabPortfolio, icon: Wallet },
    { id: "vault", label: t.tabVault, icon: Vault },
    { id: "guard", label: t.tabGuard, icon: Shield },
    { id: "lend", label: t.tabLend, icon: Landmark },
  ];

  if (!inApp) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-background p-8 text-xs text-muted-foreground">Loading...</div>}>
        <LandingPage
          t={t}
          locale={locale}
          onLocaleChange={setLocale}
          theme={theme}
          onToggleTheme={toggleTheme}
          snapshot={realSnapshot}
          keeperOnline={keeperOnline}
          onLaunchApp={launchApp}
        />
      </Suspense>
    );
  }

  return (
    <SidebarProvider>
      <AppSidebar
        view={view}
        onSelectView={setView}
        t={t}
        session={session}
        keeperOnline={keeperOnline}
        busyMsg={busyMsg}
        onFriendbotTopup={() => void handleFriendbotTopup()}
        onDisconnect={() => void handleDisconnect()}
      />

      <SidebarInset className="min-h-screen min-w-0 overflow-x-hidden bg-background">
        <TopBar
          t={t}
          locale={locale}
          onLocaleChange={setLocale}
          theme={theme}
          onToggleTheme={toggleTheme}
          session={session}
          snapshot={realSnapshot}
          keeperOnline={keeperOnline}
          keeperRoundMs={keeperRoundMs}
          secsAgo={secsAgo}
          busyMsg={busyMsg}
          copiedId={copiedId}
          onCopy={copyAddr}
          onConnectWallet={() => void handleConnectWallet()}
          onCreatePasskeyVault={() => void handleCreatePasskeyVault()}
          onOpenDiagnostics={() => setView("diagnostics")}
        />

        <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 p-4 pb-24 sm:p-6 lg:p-8 lg:pb-10">
          {busyMsg && (
            <Alert className="border-emerald-500/30 bg-emerald-500/10">
              <AlertDescription className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300">
                <span>{busyMsg}</span>
                <ExternalLink className="size-3.5 opacity-60" />
              </AlertDescription>
            </Alert>
          )}

          <Suspense
            fallback={
              <div className="rounded-lg border border-border bg-card p-6 text-xs text-muted-foreground">
                Loading view...
              </div>
            }
          >
            {view === "oracle" && (
              <OraclePanel t={t} history={oracleHistory} loading={oracleLoading} />
            )}

            {view === "portfolio" && (
              <PortfolioPanel
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                recentEvents={recentEvents}
              />
            )}

            {view === "vault" && (
              <VaultPanel
                t={t}
                session={session}
                balances7={balancesAll7}
                realSnapshot={realSnapshot}
                onSessionUpdated={setSession}
                onProgress={setBusyMsg}
                onRequestPreview={setTxPreview}
                onTxSuccess={(msg, hash) => {
                  notifySuccess(msg, hash);
                  void refreshLive();
                }}
              />
            )}

            {view === "guard" && (
              <GuardPanel
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                simulationSnapshot={simulationSnapshot}
                simulationGuardStatus={oracleHistory?.simulationGuardStatus ?? null}
                kusdcBalance7={balancesAll7?.kusdc7 ?? null}
                recentEvents={recentEvents}
                keeperOnline={keeperOnline}
                keeperRoundMs={keeperRoundMs}
                onSessionUpdated={setSession}
                onProgress={setBusyMsg}
                onRequestPreview={setTxPreview}
                onTxSuccess={(msg, hash) => {
                  notifySuccess(msg, hash);
                  void refreshLive();
                }}
                onRefreshLive={() => void refreshLive()}
              />
            )}

            {view === "lend" && (
              <BlendPositionPanel
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                onSessionUpdated={setSession}
                onProgress={setBusyMsg}
                onRequestPreview={setTxPreview}
                onTxSuccess={(msg, hash) => {
                  notifySuccess(msg, hash);
                  void refreshLive();
                }}
              />
            )}

            {view === "diagnostics" && (
              <DiagnosticsPanel
                t={t}
                realSnapshot={realSnapshot}
                oracleHistory={oracleHistory}
                keeperOnline={keeperOnline}
                onRefreshLive={() => void refreshLive()}
              />
            )}
          </Suspense>

          <footer className="rounded-lg border border-border bg-card px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
            {t.disclaimer}
          </footer>
        </main>

        {/* Mobile 5-Section Navigation */}
        <nav
          aria-label="Mobile Navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-card px-1 py-1.5 md:hidden"
        >
          {mobileTabs.map((item) => {
            const Icon = item.icon;
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-medium ${
                  active ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
                }`}
              >
                <Icon className="size-4" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <TxPreviewModal
          preview={txPreview}
          onClose={() => {
            setTxPreview(null);
            setBusyMsg(null);
          }}
          onAfterStep={() => void refreshLive()}
        />
      </SidebarInset>
    </SidebarProvider>
  );
}
