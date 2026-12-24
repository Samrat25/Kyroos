import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { ExternalLink, Fingerprint, Wallet } from "lucide-react";
import { toast } from "sonner";
import {
  fetchLiveTestnetSnapshot,
  fetchOnChainKyroosEvents,
  fetchOracleTickHistory,
  fetchWithTimeout,
  readPoolComparison,
  readRuleStatus,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
  type OracleHistorySnapshot,
  type PricePair,
  type RuleStatus,
} from "@kyroos/sdk";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Desk } from "./components/Desk";
import { setupState } from "./components/setupState";
import "./dashboard.css";
import { TRANSLATIONS, type Locale } from "./i18n";
import { SetupGuide } from "./components/SetupGuide";
import { journeyCopy } from "./components/journeyCopy";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./components/ui/dialog";
import { Button } from "./components/ui/button";
import "./setup.css";
import { Overview, DropSimulator, ActionTimeline, OraclePills, useAccountReads, WalletCard } from "./components/Overview";
import { TxToast } from "./components/TxToast";
import { ageSeconds,ttlThreshold } from "./components/health";
import "./meter.css";
import "./workspace.css";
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

import {
  connectExternalStellarWallet,
  createAndFundPasskeyAccount,
  disconnectWallet,
  fundSessionAccount,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  loadSavedSession,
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
  const [now,setNow]=useState(Date.now);
  const [eventError,setEventError]=useState(false);
  const [watching,setWatching]=useState(false);
  const [raw, setRealSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [ruleStatus, setRuleStatus] = useState<RuleStatus | null>(null);
  const [poolComparison, setPoolComparison] = useState<PricePair | null>(null);
  const [oracleHistory, setOracleHistory] = useState<OracleHistorySnapshot | null>(null);
  const [oracleLoading, setOracleLoading] = useState(true);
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
  // An explicit public Testnet contract can be inspected without creating a wallet session.
  const query = new URLSearchParams(window.location.search).get("inspect");
  const inspect = !session && view === "lend" && query && StrKey.isValidContract(query) ? query : null;
  const activePositionAddr = inspect ?? getActivePositionAddress(session);
  const activeSa = getActiveSmartAccountAddress(session);

  const ageLimit=raw?.oracleMaxAgeSecs??null;
  const age=raw ? ageSeconds(raw,now):null;
  const expired=!!raw && now-raw.fetchedAt>30000;
  const realSnapshot=expired || !raw || raw.accountAddress!==activePositionAddr ? null :
    raw.oracleStatus==="OK" && ageLimit!==null && age!==null && age>ageLimit ?
      {...raw, oracleStatus:"HALT_STALE" as const} : raw;
  const advanced=view==="diagnostics";
  useEffect(()=>{
    const clock=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(clock);
  },[]);

  const notifySuccess = TxToast.confirmed;

  // A slow poll must not restore an older account or a superseded guard result.
  const requests = useRef({ sent: 0, applied: 0 });
  const refreshInFlight = useRef(0);
  const refreshLive = useCallback(async (opts?: { skipIfInFlight?: boolean }) => {
    if (opts?.skipIfInFlight && refreshInFlight.current > 0) return;
    const request = ++requests.current.sent;
    refreshInFlight.current += 1;
    try {
      const [realSnap, hist, evs, liveStatus, poolCmp] = await Promise.all([
        fetchLiveTestnetSnapshot(activePositionAddr, undefined, { reserveRules: true }).catch(() => null),
        fetchOracleTickHistory().catch(() => null),
        activeSa ? fetchOnChainKyroosEvents(activeSa,undefined,15_000,"blend").catch(()=>null) : [],
        (inspect ?? activeSa) ? readRuleStatus((inspect ?? activeSa)!).catch(() => null) : Promise.resolve(null),
        readPoolComparison().catch(() => null),
      ]);
      if (request <= requests.current.applied) return;
      requests.current.applied = request;
      setRealSnapshot(realSnap);
      setRuleStatus(realSnap?.protectorRuleId !== null && realSnap?.protectorRuleId !== undefined ? liveStatus : null);
      setPoolComparison(poolCmp);
      setOracleHistory(hist);
      setOracleLoading(false);
      setEventError(evs===null);
      setRecentEvents(evs??[]);
    } catch {
      if (request <= requests.current.applied) return;
      requests.current.applied = request;
      setRealSnapshot(null);
      setRuleStatus(null);
      setPoolComparison(null);
      setOracleHistory(null);
      setRecentEvents([]);
      setOracleLoading(false);
    } finally {
      refreshInFlight.current = Math.max(0, refreshInFlight.current - 1);
    }

    try {
      const r = await fetchWithTimeout(`${KEEPER_URL}/api/status`);
      if (r.ok) {
        const data = (await r.json()) as { running?:boolean; latestLedger?:number; watchedAccounts?:{smartAccount:string}[]; lastRoundMs?: number; mode?: string; executionEnabled?: boolean; simulationMode?: boolean };
        if (request < requests.current.applied) return;
        setKeeperMode(data.simulationMode ? "Simulation pool" :
          data.mode === "LIVE" && data.executionEnabled ? "Testnet execution enabled" :
          data.mode === "DRY_RUN" ? "Dry run, no submissions" : "Execution status unknown");
        setWatching(!!activeSa && !!data.watchedAccounts?.some(w=>w.smartAccount===activeSa));
        setKeeperOnline(data.running===true && !!data.latestLedger && data.simulationMode===false);
        setKeeperRoundMs(data.lastRoundMs ?? 0);
      } else {
        setKeeperOnline(false);
      }
    } catch {
      setKeeperOnline(false);
    }
  }, [activePositionAddr, activeSa, inspect, advanced]);

  useEffect(() => {
    setOracleLoading(true);
    setRecentEvents([]);
    void refreshLive();
    const poll = setInterval(() => void refreshLive({ skipIfInFlight: true }), 5000);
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
  const reads=useAccountReads(session,realSnapshot?.protectorRuleId??null,KEEPER_URL,keeperOnline&&keeperMode.startsWith("Dry run"));
  const data={session, s:session?realSnapshot:null,events:recentEvents,online:keeperOnline,
    mode:!keeperOnline?"Keeper offline":keeperMode, live:keeperOnline && watching && keeperMode==="Testnet execution enabled",
    now,loading:oracleLoading,eventError,...reads};
  const desk = { locale, t, go: launchApp, connected: !!session, connect: () => setChooser(true), state };
  return (
    <Desk.Provider value={desk}>
      <div className="dash workspace" data-page={view} lang={locale}>
        <TopBar view={view} onLocaleChange={setLocale} theme={theme} onToggleTheme={toggleTheme}
          session={session} busyMsg={busyMsg} copiedId={copiedId} onCopy={copyAddr}
          onFriendbotTopup={() => void handleFriendbotTopup()} onDisconnect={() => void handleDisconnect()}/>
        <main className="dash-main">
          {!oracleLoading && !realSnapshot && <div role="alert" className="rpc-warning">
            {expired?"Last Testnet read expired.":"Testnet data unavailable. Check RPC connectivity."}
            <button onClick={()=>void refreshLive()}>{copy.refresh}</button>
          </div>}
          {view==="overview" && <Overview data={data}/>}
          {view==="activity" && <ActionTimeline data={data}/>}
          {view==="portfolio" && <div className="position-tabs">
            <button aria-pressed={false} onClick={()=>launchApp("lend")}>{t.tabLend}</button>
            <button aria-pressed={view==="portfolio"} onClick={()=>launchApp("portfolio")}>{t.tabPortfolio}</button>
          </div>}
          {view==="portfolio"&&<DropSimulator data={data}/>}
          {view==="oracle"&&<OraclePills s={realSnapshot} now={now}/>}
          {view==="vault"&&!!session&&<WalletCard {...data}/>}
          {view==="guard"&&realSnapshot?.oracleStatus!=="OK"&&<OraclePills s={realSnapshot} now={now}/>}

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
              <OraclePanel t={t} now={now} history={oracleHistory && now-oracleHistory.fetchedAt<=30000 ? oracleHistory : null} loading={oracleLoading} />
            )}

            {view === "portfolio" && (
              <PortfolioPanel
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                recentEvents={recentEvents}
                keeperStatus={keeperOnline ? keeperMode : "Offline"}
              />
            )}

            {view === "vault" && (
              <VaultPanel
                t={t}
                session={session}
                balances7={null}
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

            {(view === "guard" || advanced) && (
              <GuardPanel advanced={advanced}
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                ruleStatus={ruleStatus}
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
                key={activePositionAddr ?? "disconnected"}
                inspect={inspect}
                history={oracleHistory && now-oracleHistory.fetchedAt<=30000?oracleHistory:null}
                loading={oracleLoading}
                activity={<ActionTimeline data={data}/>}
                t={t}
                session={session}
                realSnapshot={realSnapshot}
                ruleStatus={ruleStatus}
                poolComparison={poolComparison}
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
              <>
              {activeSa && <section className="dash-card">
                <h2>Storage lifetime</h2>
                <p>{reads.ttl===null ? "Unable to verify every storage entry." :
                  "Shortest remaining lifetime across checked entries · "+reads.ttl+" ledgers."}</p>
                <p className="dash-note">Readiness requires more than {ttlThreshold} ledgers. If low, ask the keeper operator to extend the affected entries on Testnet. This screen is read-only.</p>
              </section>}
              <DiagnosticsPanel
                t={t}
                realSnapshot={realSnapshot}
                oracleHistory={oracleHistory}
                keeperOnline={keeperOnline}
                onRefreshLive={() => void refreshLive()}
              /></>
            )}
          </Suspense>

          {view !== "overview" && <footer className="dash-foot">
            <p>{t.disclaimer}</p>
            <button className="dash-link" onClick={()=>launchApp("diagnostics")}>
              {t.tabDiagnostics}<ExternalLink size={14}/>
            </button>
          </footer>}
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
