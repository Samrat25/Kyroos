import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Fingerprint, Wallet } from "lucide-react";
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
import { Desk, PageTitle } from "./components/Desk";
import { setupState } from "./components/setupState";
import "./dashboard.css";
import { TRANSLATIONS, type Locale } from "./i18n";
import { SetupGuide } from "./components/SetupGuide";
import { journeyCopy } from "./components/journeyCopy";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { Button } from "./components/ui/button";
import "./setup.css";
import { type NavView } from "./components/AppSidebar";
import { TopBar } from "./components/TopBar";
import { TxPreviewModal, type TxPreviewSpec } from "./components/TxPreviewModal";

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
const ActivityFeed = lazy(() =>
  import("./components/ActivityFeed").then((m) => ({ default: m.ActivityFeed })),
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

interface WorkspaceProps {
  locale: Locale;
  setLocale: (v: Locale) => void;
  theme: "light" | "dark";
  toggleTheme: () => void;
  view: NavView;
  launchApp: (v: NavView) => void;
}

export function App({locale, setLocale, theme, toggleTheme, view, launchApp}: WorkspaceProps) {
  const [session, setSession] = useState<ActiveSession>(() => loadSavedSession());
  const [realSnapshot, setRealSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [simulationSnapshot, setSimulationSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [oracleHistory, setOracleHistory] = useState<OracleHistorySnapshot | null>(null);
  const [oracleLoading, setOracleLoading] = useState(true);
  const [balancesAll7, setBalancesAll7] = useState<{ xlm7: bigint; usdc7: bigint; kusdc7: bigint } | null>(null);
  const [recentEvents, setRecentEvents] = useState<OnChainKyroosEvent[]>([]);
  const [keeperOnline, setKeeperOnline] = useState(false);
  const [keeperMode, setKeeperMode] = useState("Unknown");
  const [keeperRoundMs, setKeeperRoundMs] = useState(0);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [txPreview, setTxPreview] = useState<TxPreviewSpec | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [chooser, setChooser] = useState(false);
  const [confirmPasskey, setConfirmPasskey] = useState(false);
  const copy = journeyCopy[locale];
  const t = TRANSLATIONS[locale]!;
  const activePositionAddr = getActivePositionAddress(session);
  const activeSa = getActiveSmartAccountAddress(session);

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

  // A slow poll must not restore an older account or a superseded guard result.
  const requests = useRef({ sent: 0, applied: 0 });
  const refreshLive = useCallback(async () => {
    const request = ++requests.current.sent;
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
      if (request <= requests.current.applied) return;
      requests.current.applied = request;
      setRealSnapshot(realSnap);
      setSimulationSnapshot(simSnap);
      setOracleHistory(hist);
      setOracleLoading(false);
      setRecentEvents(evs);
      setBalancesAll7(bals);
    } catch {
      if (request <= requests.current.applied) return;
      requests.current.applied = request;
      setRealSnapshot(null);
      setSimulationSnapshot(null);
      setOracleHistory(null);
      setBalancesAll7(null);
      setRecentEvents([]);
      setOracleLoading(false);
    }

    try {
      const r = await fetch(`${KEEPER_URL}/api/status`);
      if (r.ok) {
        const data = (await r.json()) as { lastRoundMs?: number; mode?: string; executionEnabled?: boolean; simulationMode?: boolean };
        if (request < requests.current.applied) return;
        setKeeperMode(data.simulationMode ? "Simulation pool" :
          data.mode === "LIVE" && data.executionEnabled ? "Testnet execution enabled" :
          data.mode === "DRY_RUN" ? "Dry run, no submissions" : "Execution status unknown");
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
    setRealSnapshot(null);
    setSimulationSnapshot(null);
    setBalancesAll7(null);
    setRecentEvents([]);
    void refreshLive();
    const poll = setInterval(() => void refreshLive(), 5000);
    return () => {
      requests.current.applied = requests.current.sent;
      clearInterval(poll);
    };
  }, [refreshLive]);

  const handleCreatePasskeyVault = async () => {
    setConfirmPasskey(false);
    setBusyMsg("Creating a passkey account on Stellar Testnet…");
    try {
      const res = await createAndFundPasskeyAccount("Kyroos Shield");
      setSession(res.session);
      notifySuccess("Passkey Smart Account deployed & funded on Testnet!", res.fundTxHash);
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
    setTxPreview(null);
    launchApp("setup");
    toast.info("Disconnected session");
  };

  const copyAddr = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const state = setupState(!!session, activeSa, realSnapshot);
  const desk = { locale, t, go: launchApp, connected: !!session, connect: () => setChooser(true), state };
  return (
    <Desk.Provider value={desk}>
      <div className="dash" lang={locale}>
        <TopBar view={view} onLocaleChange={setLocale} theme={theme} onToggleTheme={toggleTheme}
          session={session} busyMsg={busyMsg} copiedId={copiedId} onCopy={copyAddr}
          onFriendbotTopup={() => void handleFriendbotTopup()} onDisconnect={() => void handleDisconnect()}/>
        <main className="dash-main">
          {view !== "setup" && <PageTitle view={view}/>}
          {busyMsg && (
            <Alert className="border-emerald-500/30 bg-emerald-500/10">
              <AlertDescription className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300">
                <span>{busyMsg}</span>
                <ExternalLink className="size-3.5 opacity-60" />
              </AlertDescription>
            </Alert>
          )}

          {view === "setup" && (
            <SetupGuide locale={locale} connected={!!session} account={activeSa}
              snapshot={realSnapshot} busy={!!busyMsg} navigate={launchApp}
              connect={() => void handleConnectWallet()} passkey={() => setConfirmPasskey(true)}
              refresh={() => void refreshLive()} />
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

            {(view === "overview" || view === "portfolio") && (
              <PortfolioPanel
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                recentEvents={recentEvents}
                keeperStatus={keeperOnline ? keeperMode : "Offline"}
              />
            )}

            {view === "activity" && (
              <ActivityFeed
                title={t.feedTitle}
                smartAccountFilter={activeSa}
                xlmUsdPrice={
                  realSnapshot?.oracleStatus === "OK" && realSnapshot.xlmPrice.pMin14
                    ? Number(realSnapshot.xlmPrice.pMin14) / 1e14
                    : null
                }
              />
            )}

            {view === "vault" && (
              <VaultPanel
                t={t}
                session={session}
                balances7={activeSa && realSnapshot?.accountAddress === activeSa ? balancesAll7 : null}
                realSnapshot={activeSa && realSnapshot?.accountAddress === activeSa ? realSnapshot : null}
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
                keeperMode={keeperMode}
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

          <footer className="dash-foot">
            <p>{t.disclaimer}</p>
            <button className="dash-link" onClick={()=>launchApp("diagnostics")}>
              {t.tabDiagnostics}<ExternalLink size={14}/>
            </button>
          </footer>
        </main>

        <Dialog open={chooser} onOpenChange={setChooser}>
          <DialogContent className="dash-dialog">
            <DialogHeader><DialogTitle>{copy.guide[0]![0]}</DialogTitle>
              <DialogDescription>{copy.guide[0]![1]}</DialogDescription></DialogHeader>
            <button className="dash-pill" disabled={!!busyMsg} onClick={() => {setChooser(false); void handleConnectWallet();}}>
              <Wallet size={17}/>{copy.connect}
            </button>
            <button className="dash-pill" disabled={!!busyMsg} onClick={() => {setChooser(false); setConfirmPasskey(true);}}>
              <Fingerprint size={17}/>{copy.passkey}
            </button>
          </DialogContent>
        </Dialog>
        <Dialog open={confirmPasskey} onOpenChange={setConfirmPasskey}>
          <DialogContent className="dash-dialog">
            <DialogHeader><DialogTitle>{copy.passkey}</DialogTitle>
              <DialogDescription>{copy.confirm}</DialogDescription></DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmPasskey(false)}>{copy.cancel}</Button>
              <Button disabled={!!session || !!busyMsg} onClick={() => void handleCreatePasskeyVault()}>{copy.passkey}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <TxPreviewModal
          preview={txPreview}
          onClose={() => {
            setTxPreview(null);
            setBusyMsg(null);
          }}
          onAfterStep={() => void refreshLive()}
        />
      </div>
    </Desk.Provider>
  );
}
