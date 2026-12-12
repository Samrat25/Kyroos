import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Coins,
  Copy,
  ExternalLink,
  Fingerprint,
  Flame,
  LogOut,
  Shield,
  Sliders,
  Wallet,
} from "lucide-react";
import {
  fetchLiveTestnetSnapshot,
  fetchOnChainKyroosEvents,
  formatFixed7,
  type LiveTestnetSnapshot,
  type OnChainKyroosEvent,
} from "@kyroos/sdk";
import { TRANSLATIONS, type Locale } from "./i18n";
import { PreWalletHook } from "./components/PreWalletHook";
import { ShieldCommandCenter } from "./components/ShieldCommandCenter";
import { ArmShieldCard } from "./components/ArmShieldCard";
import { CrashLab } from "./components/CrashLab";
import { ActivityFeed } from "./components/ActivityFeed";
import { TxPreviewModal, type TxPreviewSpec } from "./components/TxPreviewModal";
import {
  connectExternalStellarWallet,
  createAndFundPasskeyAccount,
  deployLinkedSmartAccountWithWallet,
  depositXlmToSmartAccountWithWallet,
  disconnectWallet,
  fetchHorizonNativeBalance7,
  fundSessionAccount,
  getActivePositionAddress,
  getActiveSmartAccountAddress,
  loadSavedSession,
  stellarExpertAccountUrl,
  stellarExpertTxUrl,
  type ActiveSession,
} from "./wallet";

type NavView = "shield" | "arm" | "lab" | "activity";

const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

export function App() {
  const [locale, setLocale] = useState<Locale>("en");
  const [view, setView] = useState<NavView>("shield");
  const [session, setSession] = useState<ActiveSession>(() => loadSavedSession());
  const [snapshot, setSnapshot] = useState<LiveTestnetSnapshot | null>(null);
  const [ownerWalletXlm7, setOwnerWalletXlm7] = useState<bigint | null>(null);
  const [recentEvents, setRecentEvents] = useState<OnChainKyroosEvent[]>([]);
  const [keeperOnline, setKeeperOnline] = useState(false);
  const [keeperRoundMs, setKeeperRoundMs] = useState(0);
  const [secsAgo, setSecsAgo] = useState(0);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [txPreview, setTxPreview] = useState<TxPreviewSpec | null>(null);
  const [txBusy, setTxBusy] = useState(false);
  const [toast, setToast] = useState<{ text: string; txHash?: string; isError?: boolean } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const t = TRANSLATIONS[locale]!;

  const activePositionAddr = getActivePositionAddress(session);
  const activeSmartAccount = getActiveSmartAccountAddress(session);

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
    void refreshLive();
    const poll = setInterval(() => void refreshLive(), 5000);
    const tick = setInterval(() => setSecsAgo((s) => s + 1), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refreshLive]);

  const handleCreatePasskeyVault = async () => {
    setBusyMsg("Creating Biometric Passkey + Deploying OZ v0.8.0 Smart Account on Testnet...");
    setToast(null);
    try {
      const res = await createAndFundPasskeyAccount("Kyroos Shield");
      setSession(res.session);
      setToast({
        text: "Passkey Smart Account deployed & funded with 9,900 Testnet XLM!",
        txHash: res.fundTxHash,
      });
      await refreshLive();
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err), isError: true });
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

  const handleDeploySmartAccountWithWallet = () => {
    if (!session || session.kind !== "external") return;
    setTxPreview({
      title: "Deploy OpenZeppelin v0.8.0 Smart Account (Wallet Popup)",
      contractId: "Soroban Custom Contract Deploy",
      method: "create_custom_contract",
      summaryLines: [
        `Deploys your isolated Kyroos Smart Account (C...) controlled by ${session.address.slice(0, 6)}...${session.address.slice(-4)}`,
        "Authorizes Signer::Delegated(your wallet) so every future action uses your wallet extension popup",
      ],
      bounds: [
        "100% non-custodial: only your connected Stellar wallet owns this Smart Account",
        "Auto-registers C... with the 5s Keeper once armed",
      ],
      worstCaseCost: `Real XLM deploy & storage fee (~0.25–0.45 XLM) deducted from Wallet ${session.address.slice(0, 6)}...`,
      rawArgsJson: JSON.stringify(
        {
          owner_wallet: session.address,
          signer_variant: "Delegated(owner_wallet)",
          account_version: "stellar-accounts v0.8.0",
        },
        null,
        2,
      ),
      onConfirm: async () => {
        const res = await deployLinkedSmartAccountWithWallet(session);
        setSession(res.session);
        setToast({
          text: `Deployed v0.8.0 Smart Account ${res.contractId.slice(0, 6)}...${res.contractId.slice(-4)} (real XLM deducted)`,
          txHash: res.txHash !== "already-deployed" ? res.txHash : undefined,
        });
        await refreshLive();
      },
    });
  };

  const handleDepositXlmWithWallet = (amountXlmStr = "1000") => {
    if (!session || session.kind !== "external" || !session.linkedSmartAccount) return;
    const cleaned = amountXlmStr.trim();
    if (!/^\d+(\.\d+)?$/.test(cleaned)) return;
    const [w = "0", f = ""] = cleaned.split(".");
    const amountXlm7 = BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
    if (amountXlm7 <= 0n) return;
    const targetSa = session.linkedSmartAccount;

    setTxPreview({
      title: `Transfer ${amountXlmStr} XLM from Wallet -> Smart Account`,
      contractId: "native XLM SAC",
      method: "transfer",
      summaryLines: [
        `Transfers ${amountXlmStr} real Testnet XLM from your wallet (${session.address.slice(0, 6)}...) into your Smart Account (${targetSa.slice(0, 6)}...)`,
        "Deducts both the XLM amount and Soroban network fee directly from your connected wallet",
      ],
      bounds: [
        "Tokens remain inside your own deployed OZ v0.8.0 Smart Account",
        "Withdraw back to your wallet anytime",
      ],
      worstCaseCost: `${amountXlmStr} XLM + ~0.02 XLM Soroban fee deducted from Wallet ${session.address.slice(0, 6)}...`,
      rawArgsJson: JSON.stringify(
        {
          from_wallet: session.address,
          to_smart_account: targetSa,
          amount_xlm_7: amountXlm7.toString(),
        },
        null,
        2,
      ),
      onConfirm: async () => {
        const res = await depositXlmToSmartAccountWithWallet(session.address, targetSa, amountXlm7);
        setToast({
          text: `Deposited ${amountXlmStr} XLM from Wallet to Smart Account!`,
          txHash: res.hash,
        });
        await refreshLive();
      },
    });
  };

  const handleDisconnect = async () => {
    await disconnectWallet();
    setSession(null);
    setToast(null);
  };

  const handlePreviewConfirm = async () => {
    if (!txPreview) return;
    setTxBusy(true);
    try {
      const fn = txPreview.onConfirm;
      setTxPreview({
        ...txPreview,
        onConfirm: async () => {},
      });
      await fn();
      setTxPreview(null);
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : String(err), isError: true });
      setTxPreview(null);
    } finally {
      setTxBusy(false);
    }
  };

  const wrappedPreview: TxPreviewSpec | null = txPreview
    ? {
        ...txPreview,
        onConfirm: handlePreviewConfirm,
      }
    : null;

  const copyAddr = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const xlmUsdNum = snapshot ? Number(snapshot.xlmPrice.pMin14) / 1e14 : 0.12;

  return (
    <div className="app-shell">
      {/* Persistent Topbar */}
      <header className="topbar">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Shield size={24} color="#1f8a4c" />
            <strong style={{ fontSize: 20 }}>{t.brand}</strong>
            <span className="badge-testnet">{t.testnetBadge}</span>
            <span className={`pill ${keeperOnline ? "pill-ok" : "pill-info"}`}>
              Live: {secsAgo}s ago {keeperOnline ? `· Keeper ${keeperRoundMs}ms` : ""}
            </span>
          </div>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{t.subtitle}</div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {!session ? (
            <>
              <button className="primary-btn" onClick={() => void handleConnectWallet()} disabled={Boolean(busyMsg)}>
                <Wallet size={15} /> Connect Wallet
              </button>
              <button className="safe-btn" onClick={() => void handleCreatePasskeyVault()} disabled={Boolean(busyMsg)}>
                <Fingerprint size={15} /> Instant Passkey Vault
              </button>
            </>
          ) : (
            <>
              <div className="mono-row" style={{ padding: "5px 10px", gap: 8 }}>
                <span className={`pill ${session.kind === "smart-account" ? "pill-ok" : "pill-info"}`}>
                  {session.kind === "smart-account" ? "v0.8.0 PASSKEY" : "WALLET"}
                </span>
                <a
                  href={stellarExpertAccountUrl(session.address)}
                  target="_blank"
                  rel="noreferrer"
                  className="mono-addr"
                  style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  {session.address.slice(0, 5)}…{session.address.slice(-4)} <ExternalLink size={11} />
                </a>
                <button className="chip-btn compact" onClick={() => copyAddr(session.address)}>
                  <Copy size={11} /> {copiedId === session.address ? "✓" : ""}
                </button>
              </div>
              {session.kind === "external" && !session.linkedSmartAccount && (
                <button
                  className="safe-btn"
                  style={{ minHeight: 34, padding: "4px 12px", fontSize: 12 }}
                  onClick={handleDeploySmartAccountWithWallet}
                  disabled={Boolean(busyMsg)}
                >
                  + Deploy Smart Account (Popup)
                </button>
              )}
              {session.kind === "external" && session.linkedSmartAccount && (
                <div className="mono-row" style={{ padding: "5px 10px", gap: 6 }}>
                  <span className="pill pill-ok">SA</span>
                  <a
                    href={stellarExpertAccountUrl(session.linkedSmartAccount)}
                    target="_blank"
                    rel="noreferrer"
                    className="mono-addr"
                    style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
                  >
                    {session.linkedSmartAccount.slice(0, 5)}…{session.linkedSmartAccount.slice(-4)}{" "}
                    <ExternalLink size={11} />
                  </a>
                  <button className="chip-btn compact" onClick={() => copyAddr(session.linkedSmartAccount!)}>
                    <Copy size={11} /> {copiedId === session.linkedSmartAccount ? "✓" : ""}
                  </button>
                </div>
              )}
              {session.kind === "smart-account" && (
                <button className="chip-btn compact" onClick={() => void handleFriendbotTopup()} disabled={Boolean(busyMsg)}>
                  <Coins size={13} /> +Friendbot XLM
                </button>
              )}
              {session.kind === "external" && session.linkedSmartAccount && (
                <button
                  className="chip-btn compact"
                  onClick={() => handleDepositXlmWithWallet("500")}
                  disabled={Boolean(busyMsg)}
                  title="Transfer 500 XLM from your connected wallet to your Smart Account via wallet popup"
                >
                  <Coins size={13} /> Deposit 500 XLM
                </button>
              )}
              <button className="chip-btn compact" onClick={() => void handleDisconnect()} title="Disconnect">
                <LogOut size={13} />
              </button>
            </>
          )}

          <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)} aria-label="Language">
            <option value="en">EN</option>
            <option value="bn">বাংলা</option>
            <option value="hi">हिन्दी</option>
          </select>
        </div>
      </header>

      {/* Telemetry pulse strip */}
      <div className="live-strip">
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <span className="pill pill-info">
            {snapshot ? `Ledger #${snapshot.ledgerSequence}` : "Syncing Stellar Testnet..."}
          </span>
          <span style={{ color: "var(--muted)" }}>
            XLM: <strong>${xlmUsdNum.toFixed(4)}</strong>{" "}
            {snapshot && `(Reflector $${(Number(snapshot.xlmPrice.pRef14) / 1e14).toFixed(4)} vs RedStone $${(Number(snapshot.xlmPrice.pSec14) / 1e14).toFixed(4)} · ${snapshot.oracleSpreadBps} bps)`}
          </span>
        </div>
        {session && snapshot && (
          <div style={{ color: "var(--muted)", display: "flex", gap: 10, flexWrap: "wrap" }}>
            {session.kind === "external" && ownerWalletXlm7 !== null && (
              <span>
                Wallet G…: <strong>{formatFixed7(ownerWalletXlm7, 2)} XLM</strong>
              </span>
            )}
            <span>
              {activeSmartAccount ? "Vault C…:" : "Balance:"}{" "}
              <strong>{formatFixed7(snapshot.walletXlmBalance7, 2)} XLM</strong> &middot;{" "}
              <strong style={{ color: "#6ee7b7" }}>${formatFixed7(snapshot.walletUsdcBalance7, 2)} USDC</strong>
            </span>
          </div>
        )}
      </div>

      {(busyMsg || toast) && (
        <div
          className={`live-strip ${toast?.isError ? "banner-crit" : "banner-safe"}`}
          style={{ alignItems: "center" }}
        >
          <span>{busyMsg ?? toast?.text}</span>
          {toast?.txHash && (
            <a
              href={stellarExpertTxUrl(toast.txHash)}
              target="_blank"
              rel="noreferrer"
              style={{ color: "#6ee7b7", display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}
            >
              Stellar Expert Tx <ExternalLink size={12} />
            </a>
          )}
        </div>
      )}

      {/* Minimal 4-View Desktop Tabs */}
      <nav className="nav-tabs" aria-label="Primary Views">
        <button className={`tab-btn ${view === "shield" ? "active" : ""}`} onClick={() => setView("shield")}>
          <Shield size={16} /> {t.tabShield}
        </button>
        <button className={`tab-btn ${view === "arm" ? "active" : ""}`} onClick={() => setView("arm")}>
          <Sliders size={16} /> {t.tabArmRule}
        </button>
        <button className={`tab-btn ${view === "lab" ? "active" : ""}`} onClick={() => setView("lab")}>
          <Flame size={16} /> {t.tabCrashLab}
        </button>
        <button className={`tab-btn ${view === "activity" ? "active" : ""}`} onClick={() => setView("activity")}>
          <Activity size={16} /> {t.tabActivity}
        </button>
      </nav>

      {/* Active View */}
      {view === "shield" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {!session && (
            <PreWalletHook
              busy={Boolean(busyMsg)}
              onCreatePasskey={() => void handleCreatePasskeyVault()}
              onConnectWallet={() => void handleConnectWallet()}
            />
          )}
          <ShieldCommandCenter
            t={t}
            session={session}
            snapshot={snapshot}
            recentEvents={recentEvents}
            onGoArmRule={() => setView("arm")}
            onDeploySmartAccount={handleDeploySmartAccountWithWallet}
            onDepositXlmFromWallet={handleDepositXlmWithWallet}
            onRequestPreview={setTxPreview}
            onTxSuccess={(msg, hash) => {
              setToast({ text: msg, txHash: hash });
              void refreshLive();
            }}
          />
        </div>
      )}

      {view === "arm" && (
        <ArmShieldCard
          title={t.wizardTitle}
          signLabel={session?.kind === "external" ? "Wallet Popup" : t.signPasskey}
          session={session}
          snapshot={snapshot}
          onDeploySmartAccount={handleDeploySmartAccountWithWallet}
          onRequestPreview={setTxPreview}
          onTxSuccess={(msg, hash) => {
            setToast({ text: msg, txHash: hash });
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
            setToast({ text: msg, txHash: hash });
            void refreshLive();
          }}
        />
      )}

      {view === "activity" && (
        <ActivityFeed
          title={t.feedTitle}
          smartAccountFilter={activePositionAddr}
          xlmUsdPrice={xlmUsdNum}
        />
      )}

      <footer className="disclaimer">{t.disclaimer}</footer>

      {/* Mobile Bottom 4-View Navigation Bar */}
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        <button className={view === "shield" ? "active" : ""} onClick={() => setView("shield")}>
          <Shield size={18} />
          <span>{t.tabShield}</span>
        </button>
        <button className={view === "arm" ? "active" : ""} onClick={() => setView("arm")}>
          <Sliders size={18} />
          <span>{t.tabArmRule}</span>
        </button>
        <button className={view === "lab" ? "active" : ""} onClick={() => setView("lab")}>
          <Flame size={18} />
          <span>{t.tabCrashLab}</span>
        </button>
        <button className={view === "activity" ? "active" : ""} onClick={() => setView("activity")}>
          <Activity size={18} />
          <span>{t.tabActivity}</span>
        </button>
      </nav>

      {/* Plain-English Transaction Preview Modal before Wallet / Passkey Prompt */}
      <TxPreviewModal
        preview={wrappedPreview}
        busy={txBusy}
        onClose={() => !txBusy && setTxPreview(null)}
      />
    </div>
  );
}
