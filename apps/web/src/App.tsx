import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Coins,
  Copy,
  Database,
  ExternalLink,
  Fingerprint,
  Flame,
  Landmark,
  LogOut,
  Shield,
  Sliders,
  Wallet,
} from "lucide-react";
import {
  checkOracleBand,
  computeStage1Repay,
  fetchLiveTestnetSnapshot,
  formatFixed7,
  getTestnetConfig,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import { TRANSLATIONS, type Locale } from "./i18n";
import { HealthMeter } from "./components/HealthMeter";
import { PriceBar } from "./components/PriceBar";
import { CostOfSafety } from "./components/CostOfSafety";
import { PolicyWizard } from "./components/PolicyWizard";
import { CrashSimulator } from "./components/CrashSimulator";
import { ActivityFeed } from "./components/ActivityFeed";
import { BlendPositionPanel } from "./components/BlendPositionPanel";
import {
  connectExternalStellarWallet,
  createAndFundPasskeyAccount,
  disconnectWallet,
  fundSessionAccount,
  loadSavedSession,
  stellarExpertAccountUrl,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  type ActiveSession,
} from "./wallet";

type Tab = "dashboard" | "blend" | "wizard" | "simulator" | "activity" | "registry";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

export function App() {
  const cfg = getTestnetConfig();
  const [locale, setLocale] = useState<Locale>("en");
  const [tab, setTab] = useState<Tab>("dashboard");
  const [session, setSession] = useState<ActiveSession>(() => loadSavedSession());
  const [snapshot, setSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [keeperOnline, setKeeperOnline] = useState(false);
  const [keeperRoundMs, setKeeperRoundMs] = useState(0);
  const [keeperWatchedCount, setKeeperWatchedCount] = useState(0);
  const [keeperExecEnabled, setKeeperExecEnabled] = useState(false);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; txHash?: string; isError?: boolean } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const t = TRANSLATIONS[locale]!;

  const refreshLive = useCallback(async () => {
    try {
      const snap = await fetchLiveTestnetSnapshot(session?.address ?? null);
      setSnapshot(snap);
    } catch {
      // keep last known snapshot if transient RPC hiccup occurs
    }
    try {
      const r = await fetch(`${KEEPER_URL}/api/status`);
      if (r.ok) {
        const data = (await r.json()) as {
          lastRoundMs?: number;
          watchedCount?: number;
          executionEnabled?: boolean;
        };
        setKeeperOnline(true);
        setKeeperRoundMs(data.lastRoundMs ?? 0);
        setKeeperWatchedCount(data.watchedCount ?? 0);
        setKeeperExecEnabled(Boolean(data.executionEnabled));
      } else {
        setKeeperOnline(false);
      }
    } catch {
      setKeeperOnline(false);
    }
  }, [session?.address]);

  useEffect(() => {
    void refreshLive();
    const timer = setInterval(() => void refreshLive(), 6000);
    return () => clearInterval(timer);
  }, [refreshLive]);

  const handleCreatePasskeyVault = async () => {
    setBusyMsg("Creating Biometric Passkey + Deploying v0.8.0 Smart Account on Testnet...");
    setToast(null);
    try {
      const res = await createAndFundPasskeyAccount("Kyroos Vault");
      setSession(res.session);
      setToast({
        text: `Passkey Smart Account deployed & funded with 9,900 XLM!`,
        txHash: res.fundTxHash,
      });
      await refreshLive();
    } catch (err) {
      setToast({
        text: err instanceof Error ? err.message : String(err),
        isError: true,
      });
    } finally {
      setBusyMsg(null);
    }
  };

  const handleConnectWallet = async () => {
    setToast(null);
    try {
      const ext = await connectExternalStellarWallet();
      setSession(ext);
      setToast({ text: `Connected Stellar Wallet ${ext.address.slice(0, 6)}...${ext.address.slice(-4)}` });
      await refreshLive();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes("closed") && !msg.toLowerCase().includes("cancel")) {
        setToast({ text: msg, isError: true });
      }
    }
  };

  const handleFriendbotTopup = async () => {
    if (!session) return;
    setBusyMsg("Requesting 9,950 XLM from Stellar Testnet Friendbot...");
    setToast(null);
    try {
      const hash = await fundSessionAccount(session.address);
      setToast({ text: "Friendbot XLM funding confirmed!", txHash: hash.length > 20 ? hash : undefined });
      await refreshLive();
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err), isError: true });
    } finally {
      setBusyMsg(null);
    }
  };

  const handleDisconnect = async () => {
    await disconnectWallet();
    setSession(null);
    setToast(null);
  };

  const copyText = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const registryItems = useMemo(
    () => [
      {
        label: "KyroosProtector (Live Testnet)",
        id: cfg.kyroos.kyroosProtector,
        note: "Two-Stage Defense + atomic activate_policy() 5-rule installer",
      },
      {
        label: "KyroosPolicy (Live Testnet)",
        id: cfg.kyroos.kyroosPolicy,
        note: "OZ v0.8.0 Policy trait: cooldown, daily cap, allowlist & kill-switch",
      },
      {
        label: "DualOracleGuard (Live Testnet)",
        id: cfg.kyroos.dualOracleGuard,
        note: "Pure Reflector + RedStone divergence guard (no TTL griefing)",
      },
      {
        label: "RedStoneSep40Adapter (Live Testnet)",
        id: cfg.kyroos.redstoneSep40Adapter,
        note: "Bridges 8-dec RedStone Multi-Feed to 14-dec SEP-40",
      },
      {
        label: "SwapAdapter (Live Testnet)",
        id: cfg.kyroos.swapAdapter,
        note: "Soroswap Router adapter respecting KyroosPolicy destination allowlist",
      },
      {
        label: "Blend V2 Pool (TestnetV2)",
        id: cfg.blendV2.pool,
        note: "Live Blend V2 lending pool (XLM collateral / Blend USDC debt)",
      },
      {
        label: "Reflector SEP-40 (External CEX/DEX)",
        id: cfg.oracles.reflectorExternalCexDex,
        note: "Primary 14-decimal 5-min median oracle on Stellar Testnet",
      },
      {
        label: "RedStone Multi-Feed Adapter (Testnet)",
        id: cfg.oracles.redstoneMultiFeedAdapter,
        note: "Secondary cross-check feed (XLM, USDC, ETH, BTC)",
      },
      {
        label: "Soroswap Router (Testnet)",
        id: cfg.soroswap.router,
        note: "Live Testnet XLM/Blend-USDC AMM pool liquidity",
      },
      {
        label: "OZ Smart Account v0.8.0 WebAuthn Verifier",
        id: cfg.ozSmartAccountV080.webauthnVerifier,
        note: `WASM ${cfg.ozSmartAccountV080.wasmHash.slice(0, 14)}...`,
      },
    ],
    [cfg],
  );

  const pRef14 = snapshot?.xlmPrice.pRef14 ?? 12_000_000_000_000n;
  const pSec14 = snapshot?.xlmPrice.pSec14 ?? 12_000_000_000_000n;
  const pMin14 = pRef14 < pSec14 ? pRef14 : pSec14;
  const bandOk = checkOracleBand(pRef14, pSec14, 300n);

  const triggerHf7 = snapshot?.policyState?.triggerHf7 ?? 11_500_000n;
  const targetHf7 = snapshot?.policyState?.targetHf7 ?? 13_000_000n;
  const hasLivePosition = Boolean(snapshot && (snapshot.collateralXlm7 > 0n || snapshot.debtUsdc7 > 0n));

  const stage1Needed = useMemo(() => {
    if (!snapshot || snapshot.debtUsdc7 <= 0n) return 0n;
    return computeStage1Repay(
      snapshot.collateralXlm7,
      pMin14,
      snapshot.xlmReserve.cFactor7,
      snapshot.debtUsdc7,
      snapshot.usdcPrice.pMax14,
      snapshot.usdcReserve.lFactor7,
      targetHf7,
      snapshot.walletUsdcBalance7 > 0n ? snapshot.walletUsdcBalance7 : snapshot.debtUsdc7,
    );
  }, [snapshot, pMin14, targetHf7]);

  const step1Done = session?.kind === "smart-account";
  const step2Done = Boolean(snapshot && snapshot.collateralXlm7 > 0n && snapshot.debtUsdc7 > 0n);
  const step3Done = Boolean(snapshot?.policyState);
  const step4Done = Boolean(keeperOnline && snapshot?.policyState && !snapshot.policyState.paused);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Shield size={24} color="#38bdf8" />
            <strong style={{ fontSize: 20 }}>{t.brand}</strong>
            <span className="badge-testnet">{t.testnetBadge}</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{t.subtitle}</div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {!session ? (
            <>
              <button className="primary-btn" onClick={handleCreatePasskeyVault} disabled={Boolean(busyMsg)}>
                <Fingerprint size={15} /> Create Passkey Smart Account
              </button>
              <button className="chip-btn" onClick={handleConnectWallet} disabled={Boolean(busyMsg)}>
                <Wallet size={14} /> Connect Stellar Wallet
              </button>
            </>
          ) : (
            <>
              <div className="mono-row" style={{ padding: "5px 10px", gap: 8 }}>
                <span className={`pill ${session.kind === "smart-account" ? "pill-ok" : "pill-warn"}`}>
                  {session.kind === "smart-account" ? "v0.8.0 PASSKEY SA" : "WALLET"}
                </span>
                <a
                  href={stellarExpertAccountUrl(session.address)}
                  target="_blank"
                  rel="noreferrer"
                  className="mono-addr"
                  style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  {session.address.slice(0, 6)}…{session.address.slice(-4)} <ExternalLink size={11} />
                </a>
                <button className="chip-btn" style={{ padding: "2px 6px" }} onClick={() => copyText(session.address)}>
                  <Copy size={11} />
                </button>
              </div>
              <button className="chip-btn" onClick={handleFriendbotTopup} disabled={Boolean(busyMsg)}>
                <Coins size={13} /> +Friendbot XLM
              </button>
              <button className="chip-btn" onClick={handleDisconnect} title="Disconnect">
                <LogOut size={13} />
              </button>
            </>
          )}

          <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
            <option value="en">EN</option>
            <option value="hi">हिन्दी</option>
            <option value="bn">বাংলা</option>
          </select>
        </div>
      </header>

      <div className="live-strip">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className={`pill ${snapshot ? "pill-ok" : "pill-warn"}`}>
            {snapshot ? `TESTNET LEDGER #${snapshot.ledgerSequence}` : "CONNECTING TESTNET RPC..."}
          </span>
          <span className={`pill ${keeperOnline ? "pill-ok" : "pill-warn"}`}>
            {keeperOnline
              ? `5s KEEPER LIVE (${keeperRoundMs} ms · ${keeperWatchedCount} watched · ${keeperExecEnabled ? "AUTO-EXEC" : "DRY-RUN"})`
              : "5s KEEPER OFFLINE"}
          </span>
        </div>
        <div style={{ color: "var(--muted)", fontSize: 12 }}>
          Live XLM: Reflector <strong>${(Number(pRef14) / 1e14).toFixed(4)}</strong> · RedStone{" "}
          <strong>${(Number(pSec14) / 1e14).toFixed(4)}</strong> · Balance:{" "}
          <strong>{snapshot && session ? `${formatFixed7(snapshot.walletXlmBalance7, 1)} XLM` : "—"}</strong>
        </div>
      </div>

      {(busyMsg || toast) && (
        <div
          className="live-strip"
          style={{
            borderColor: toast?.isError ? "var(--rose)" : "var(--accent)",
            background: toast?.isError ? "rgba(244,63,94,0.1)" : "rgba(56,189,248,0.1)",
          }}
        >
          <span>{busyMsg ?? toast?.text}</span>
          {toast?.txHash && (
            <a
              href={stellarExpertTxUrl(toast.txHash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "var(--emerald)", display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}
            >
              Stellar Expert Tx <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      <div className="step-rail">
        <div className={`step-card ${step1Done ? "done" : ""}`} onClick={() => !step1Done && void handleCreatePasskeyVault()}>
          <span>1. v0.8.0 Passkey Smart Account</span>
          <span className={`pill ${step1Done ? "pill-ok" : "pill-warn"}`}>{step1Done ? "READY" : "CREATE"}</span>
        </div>
        <div className={`step-card ${step2Done ? "done" : ""}`} onClick={() => setTab("blend")}>
          <span>2. Blend V2 Supply & Borrow</span>
          <span className={`pill ${step2Done ? "pill-ok" : "pill-warn"}`}>{step2Done ? "OPEN" : "SETUP"}</span>
        </div>
        <div className={`step-card ${step3Done ? "done" : ""}`} onClick={() => setTab("wizard")}>
          <span>3. Activate Kyroos Guard</span>
          <span className={`pill ${step3Done ? "pill-ok" : "pill-warn"}`}>{step3Done ? `RULE #${snapshot?.protectorRuleId}` : "1-CLICK"}</span>
        </div>
        <div className={`step-card ${step4Done ? "done" : ""}`} onClick={() => setTab("activity")}>
          <span>4. 5s Open Keeper Watching</span>
          <span className={`pill ${step4Done ? "pill-ok" : "pill-warn"}`}>{step4Done ? "GUARDED" : "STANDBY"}</span>
        </div>
      </div>

      <nav className="nav-tabs">
        <button className={`tab-btn ${tab === "dashboard" ? "active" : ""}`} onClick={() => setTab("dashboard")}>
          <Shield size={15} /> {t.tabDashboard}
        </button>
        <button className={`tab-btn ${tab === "blend" ? "active" : ""}`} onClick={() => setTab("blend")}>
          <Landmark size={15} /> Blend V2 & Reserve
        </button>
        <button className={`tab-btn ${tab === "wizard" ? "active" : ""}`} onClick={() => setTab("wizard")}>
          <Sliders size={15} /> {t.tabWizard}
        </button>
        <button className={`tab-btn ${tab === "simulator" ? "active" : ""}`} onClick={() => setTab("simulator")}>
          <Flame size={15} /> {t.tabSimulator}
        </button>
        <button className={`tab-btn ${tab === "activity" ? "active" : ""}`} onClick={() => setTab("activity")}>
          <Activity size={15} /> {t.tabActivity}
        </button>
        <button className={`tab-btn ${tab === "registry" ? "active" : ""}`} onClick={() => setTab("registry")}>
          <Database size={15} /> {t.tabRegistry}
        </button>
      </nav>

      {tab === "dashboard" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {!session && (
            <div
              className="card"
              style={{
                borderColor: "rgba(56,189,248,0.45)",
                background: "linear-gradient(135deg, rgba(14,165,233,0.08), rgba(16,185,129,0.05))",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
                <div>
                  <strong style={{ fontSize: 16 }}>Launch Non-Custodial Protection on Live Stellar Testnet</strong>
                  <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
                    No dummy data: create a 1-click biometric Passkey Smart Account (auto-funded with 9,900 XLM), open a real Blend TestnetV2 loan, and enroll Kyroos Guard.
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="primary-btn" onClick={handleCreatePasskeyVault} disabled={Boolean(busyMsg)}>
                    <Fingerprint size={15} /> Create Passkey Vault
                  </button>
                  <button className="chip-btn" onClick={handleConnectWallet} disabled={Boolean(busyMsg)}>
                    <Wallet size={14} /> Connect Wallet
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="grid-3">
            <HealthMeter
              title={hasLivePosition ? `${t.healthMeterTitle} (Live Testnet)` : `${t.healthMeterTitle} (No Open Debt)`}
              hf7={snapshot?.hf7 ?? 999_000_000n}
              triggerHf7={triggerHf7}
              targetHf7={targetHf7}
              labels={{ trigger: t.triggerLabel, target: t.targetLabel, liquidation: t.liquidationLabel }}
            />
            <PriceBar
              title={`${t.oracleBarTitle} (On-Chain)`}
              pRef14={pRef14}
              pSec14={pSec14}
              maxDevBps={300n}
              bandOkLabel={t.bandOk}
              bandHaltLabel={t.bandHalted}
            />
            <CostOfSafety
              title={t.costSafetyTitle}
              reserveUsdc={Number(snapshot?.walletUsdcBalance7 ?? 0n) / 1e7}
              swapFeesSavedUsd={(Number(stage1Needed) / 1e7) * 0.005}
              vdaDisposalsAvoidedPct={
                stage1Needed > 0n && (snapshot?.walletUsdcBalance7 ?? 0n) >= stage1Needed
                  ? 100
                  : snapshot?.walletUsdcBalance7 && stage1Needed > 0n
                    ? Math.min(100, (Number(snapshot.walletUsdcBalance7) / Number(stage1Needed)) * 100)
                    : 0
              }
            />
          </div>

          <div className="grid-2">
            <div className="card">
              <h3>Live Blend TestnetV2 Reserves</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13 }}>
                <div className="mono-row">
                  <span>XLM Collateral Factor / bRate</span>
                  <strong>
                    {snapshot ? `${(Number(snapshot.xlmReserve.cFactor7) / 1e5).toFixed(0)}% · ${(Number(snapshot.xlmReserve.bRate12) / 1e12).toFixed(4)}` : "—"}
                  </strong>
                </div>
                <div className="mono-row">
                  <span>Blend USDC Liability Factor / dRate</span>
                  <strong>
                    {snapshot ? `${(Number(snapshot.usdcReserve.lFactor7) / 1e5).toFixed(0)}% · ${(Number(snapshot.usdcReserve.dRate12) / 1e12).toFixed(4)}` : "—"}
                  </strong>
                </div>
                <div className="mono-row">
                  <span>Account Position (XLM / USDC Debt / Reserve)</span>
                  <strong>
                    {snapshot && session
                      ? `${formatFixed7(snapshot.collateralXlm7, 1)} XLM · $${formatFixed7(snapshot.debtUsdc7, 2)} debt · $${formatFixed7(snapshot.walletUsdcBalance7, 2)} buf`
                      : "Connect account to read live position"}
                  </strong>
                </div>
              </div>
            </div>

            <div className="card">
              <h3>Protocol Safety Invariants</h3>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 13, color: "var(--muted)" }}>
                <div>• Custody: Collateral & USDC buffer remain in your <code>C...</code> Smart Account</div>
                <div>• DualOracleGuard: {bandOk ? "Reflector + RedStone band healthy on-chain" : "Fail-closed halt active"}</div>
                <div>• Stage 1 Zero-Swap: Uses idle Blend USDC reserve before any DEX trade</div>
                <div>• Stage 2 Mode B: Iterative unwind survives Blend Status 3 On-Ice pools</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "blend" && (
        <BlendPositionPanel
          session={session}
          snapshot={snapshot}
          onTxSuccess={(msg, hash) => {
            setToast({ text: msg, txHash: hash });
            void refreshLive();
          }}
        />
      )}

      {tab === "wizard" && (
        <PolicyWizard
          title={t.wizardTitle}
          signLabel={t.signPasskey}
          session={session}
          snapshot={snapshot}
          onTxSuccess={(msg, hash) => {
            setToast({ text: msg, txHash: hash });
            void refreshLive();
          }}
        />
      )}

      {tab === "simulator" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="live-strip">
            <span>
              <strong>Interactive Stress-Test Preview:</strong> Deterministic Nov–Dec 2026 XLM crash trajectory modeling Reserve-First vs Mode B vs Unprotected Blend (separate from your live Testnet balances).
            </span>
          </div>
          <CrashSimulator title={t.simTitle} />
        </div>
      )}

      {tab === "activity" && <ActivityFeed title={t.feedTitle} />}

      {tab === "registry" && (
        <div className="card">
          <h3>Live Testnet Deployment & Verified Addresses</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {registryItems.map((item) => (
              <div key={item.label} className="mono-row">
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{item.label}</div>
                  <div style={{ color: "var(--muted)", marginTop: 2 }}>{item.note}</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="mono-addr">{item.id}</span>
                  <a
                    href={stellarExpertContractUrl(item.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="chip-btn"
                    title="View on Stellar Expert"
                  >
                    <ExternalLink size={13} />
                  </a>
                  <button className="chip-btn" onClick={() => copyText(item.id)} title="Copy Contract ID">
                    {copiedId === item.id ? <CheckCircle2 size={14} color="#34d399" /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <footer className="disclaimer">{t.disclaimer}</footer>
    </div>
  );
}
