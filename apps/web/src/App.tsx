import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Activity, ExternalLink, Flame, Layers, Shield, Sliders, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  fetchLiveTestnetSnapshot,
  fetchOnChainKyroosEvents,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { TRANSLATIONS, type Locale } from "./i18n";
import { AppSidebar, type NavView } from "./components/AppSidebar";
import { TopBar } from "./components/TopBar";
import { HeroBanner } from "./components/HeroBanner";
import { RightRail } from "./components/RightRail";
import { PreWalletHook } from "./components/PreWalletHook";
import { TxPreviewModal, type TxPreviewSpec } from "./components/TxPreviewModal";

const LandingPage = lazy(() => import("./components/LandingPage").then((m) => ({ default: m.LandingPage })));
const ShieldCommandCenter = lazy(() =>
  import("./components/ShieldCommandCenter").then((m) => ({ default: m.ShieldCommandCenter })),
);
const BlendPositionPanel = lazy(() =>
  import("./components/BlendPositionPanel").then((m) => ({ default: m.BlendPositionPanel })),
);
const PortfolioPanel = lazy(() =>
  import("./components/PortfolioPanel").then((m) => ({ default: m.PortfolioPanel })),
);
const ArmShieldCard = lazy(() => import("./components/ArmShieldCard").then((m) => ({ default: m.ArmShieldCard })));
const CrashLab = lazy(() => import("./components/CrashLab").then((m) => ({ default: m.CrashLab })));
const ContractRegistry = lazy(() =>
  import("./components/ContractRegistry").then((m) => ({ default: m.ContractRegistry })),
);
const ActivityFeed = lazy(() => import("./components/ActivityFeed").then((m) => ({ default: m.ActivityFeed })));
import {
  connectExternalStellarWallet,
  createAndFundPasskeyAccount,
  disconnectWallet,
  fetchHorizonNativeBalance7,
  fundSessionAccount,
  getActivePositionAddress,
  loadSavedSession,
  stellarExpertTxUrl,
  type ActiveSession,
} from "./wallet";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

function readRouteAppMode(): { inApp: boolean; initialView?: NavView } {
  if (typeof window === "undefined") return { inApp: false };
  const path = window.location.pathname;
  const viewParam = new URLSearchParams(window.location.search).get("view") as NavView | null;
  const validViews: NavView[] = ["shield", "position", "portfolio", "arm", "lab", "registry", "activity"];
  const safeView = viewParam && validViews.includes(viewParam) ? viewParam : undefined;
  return { inApp: path.startsWith("/app"), initialView: safeView };
}

export function App() {
  const initialRoute = readRouteAppMode();
  const [locale, setLocale] = useState<Locale>("en");
  const [inApp, setInApp] = useState<boolean>(initialRoute.inApp);
  const [view, setView] = useState<NavView>(initialRoute.initialView ?? "shield");
  const [session, setSession] = useState<ActiveSession>(() => loadSavedSession());
  const [snapshot, setSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [ownerWalletXlm7, setOwnerWalletXlm7] = useState<bigint | null>(null);
  const [recentEvents, setRecentEvents] = useState<OnChainKyroosEvent[]>([]);
  const [keeperOnline, setKeeperOnline] = useState(false);
  const [keeperRoundMs, setKeeperRoundMs] = useState(0);
  const [secsAgo, setSecsAgo] = useState(0);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [txPreview, setTxPreview] = useState<TxPreviewSpec | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showCrashPreview, setShowCrashPreview] = useState(() => !loadSavedSession());

  const t = TRANSLATIONS[locale]!;
  const activePositionAddr = getActivePositionAddress(session);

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
      const [snap, evs, extBal] = await Promise.all([
        fetchLiveTestnetSnapshot(activePositionAddr),
        fetchOnChainKyroosEvents(activePositionAddr).catch(() => []),
        session?.kind === "external" ? fetchHorizonNativeBalance7(session.address) : Promise.resolve(null),
      ]);
      setSnapshot(snap);
      setRecentEvents(evs);
      setOwnerWalletXlm7(extBal);
      setSecsAgo(0);
    } catch {
      // preserve last known snapshot on transient RPC failure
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
  }, [activePositionAddr, session?.kind, session?.address]);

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

  const launchApp = (targetView: NavView = "shield") => {
    setView(targetView);
    setInApp(true);
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", "/app");
    }
  };

  const handleCreatePasskeyVault = async () => {
    setBusyMsg("Creating Biometric Passkey + Deploying OZ v0.8.0 Smart Account on Testnet...");
    try {
      const res = await createAndFundPasskeyAccount("Kyroos Shield");
      setSession(res.session);
      setShowCrashPreview(false);
      notifySuccess("Passkey Smart Account deployed & funded with 9,900 Testnet XLM!", res.fundTxHash);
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
      setShowCrashPreview(false);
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
    setBusyMsg("Requesting 9,950 XLM from Stellar Testnet Friendbot...");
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
    toast.info("Disconnected session");
  };

  const copyAddr = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const xlmUsdNum = snapshot?.xlmPrice.pMin14 ? Number(snapshot.xlmPrice.pMin14) / 1e14 : 0;

  const mobileTabs: Array<{ id: NavView; label: string; icon: typeof Shield }> = [
    { id: "shield", label: t.tabShield, icon: Shield },
    { id: "position", label: "Position", icon: Layers },
    { id: "portfolio", label: "Portfolio", icon: Wallet },
    { id: "lab", label: t.tabCrashLab, icon: Flame },
    { id: "activity", label: t.tabActivity, icon: Activity },
  ];

  if (!inApp) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#101012] p-8 text-xs text-zinc-400">Loading Kyroos...</div>}>
        <LandingPage
          t={t}
          locale={locale}
          onLocaleChange={setLocale}
          snapshot={snapshot}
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
          session={session}
          snapshot={snapshot}
          ownerWalletXlm7={ownerWalletXlm7}
          recentEvents={recentEvents}
          keeperOnline={keeperOnline}
          keeperRoundMs={keeperRoundMs}
          secsAgo={secsAgo}
          busyMsg={busyMsg}
          copiedId={copiedId}
          onCopy={copyAddr}
          onConnectWallet={() => void handleConnectWallet()}
          onCreatePasskeyVault={() => void handleCreatePasskeyVault()}
        />

        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 p-4 pb-20 lg:p-6 lg:pb-8 xl:flex-row">
          {/* Primary Workspace Column */}
          <div className="min-w-0 flex-1 space-y-5">
            {busyMsg && (
              <Alert className="border-emerald-500/30 bg-emerald-500/10 text-zinc-100">
                <AlertDescription className="flex items-center justify-between text-xs text-emerald-300">
                  <span>{busyMsg}</span>
                  <ExternalLink className="size-3.5 opacity-60" />
                </AlertDescription>
              </Alert>
            )}

            <Suspense fallback={<div className="rounded-lg border border-zinc-800 bg-[#141416] p-6 text-xs text-zinc-400">Loading view...</div>}>
              {view === "shield" && (
                <div className="space-y-5">
                  <HeroBanner
                    session={session}
                    busy={Boolean(busyMsg)}
                    showCrashPreview={showCrashPreview}
                    onToggleCrashPreview={setShowCrashPreview}
                    onCreatePasskey={() => void handleCreatePasskeyVault()}
                    onGoArmRule={() => setView("arm")}
                    onGoPosition={() => setView("position")}
                  />

                  {showCrashPreview && (
                    <PreWalletHook
                      busy={Boolean(busyMsg)}
                      onCreatePasskey={() => void handleCreatePasskeyVault()}
                      onConnectWallet={() => void handleConnectWallet()}
                      showActions={!session}
                    />
                  )}

                  <ShieldCommandCenter
                    t={t}
                    session={session}
                    snapshot={snapshot}
                    recentEvents={recentEvents}
                    onGoArmRule={() => setView("arm")}
                    onSessionUpdated={setSession}
                    onProgress={setBusyMsg}
                    onRequestPreview={setTxPreview}
                    onTxSuccess={(msg, hash) => {
                      notifySuccess(msg, hash);
                      void refreshLive();
                    }}
                  />
                </div>
              )}

              {view === "position" && (
                <BlendPositionPanel
                  session={session}
                  snapshot={snapshot}
                  onSessionUpdated={setSession}
                  onProgress={setBusyMsg}
                  onRequestPreview={setTxPreview}
                  onTxSuccess={(msg, hash) => {
                    notifySuccess(msg, hash);
                    void refreshLive();
                  }}
                />
              )}

              {view === "portfolio" && (
                <PortfolioPanel
                  t={t}
                  session={session}
                  snapshot={snapshot}
                  recentEvents={recentEvents}
                  onGoArmRule={() => setView("arm")}
                  onGoPosition={() => setView("position")}
                />
              )}

              {view === "arm" && (
                <ArmShieldCard
                  title={t.wizardTitle}
                  signLabel={session?.kind === "external" ? "Wallet Popup" : t.signPasskey}
                  session={session}
                  snapshot={snapshot}
                  onSessionUpdated={setSession}
                  onProgress={setBusyMsg}
                  onRequestPreview={setTxPreview}
                  onTxSuccess={(msg, hash) => {
                    notifySuccess(msg, hash);
                    setView("shield");
                    void refreshLive();
                  }}
                />
              )}

              {view === "lab" && (
                <CrashLab
                  t={t}
                  session={session}
                  onTxSuccess={(msg, hash) => {
                    notifySuccess(msg, hash);
                    void refreshLive();
                  }}
                />
              )}

              {view === "registry" && <ContractRegistry />}

              {view === "activity" && (
                <ActivityFeed
                  title={t.feedTitle}
                  smartAccountFilter={activePositionAddr}
                  xlmUsdPrice={xlmUsdNum || null}
                />
              )}
            </Suspense>

            <footer className="rounded-lg border border-zinc-800/80 bg-[#141416] px-4 py-3 text-[11px] leading-relaxed text-zinc-500">
              {t.disclaimer}
            </footer>
          </div>

          {/* Right Contextual Rail matching CryptoGraphy layout */}
          <RightRail
            snapshot={snapshot}
            recentEvents={recentEvents}
            keeperOnline={keeperOnline}
            keeperRoundMs={keeperRoundMs}
          />
        </main>

        {/* Mobile Bottom Navigation */}
        <nav
          aria-label="Mobile Navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-[#141416] px-1 py-1.5 md:hidden"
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
                  active ? "text-zinc-100" : "text-zinc-500"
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
