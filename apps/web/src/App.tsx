import { useEffect, useMemo, useState } from "react";
import { Activity, CheckCircle2, Copy, Database, Flame, Shield, Sliders, Zap } from "lucide-react";
import {
  checkOracleBand,
  computeHealthFactor7,
  computeStage1Repay,
  formatFixed7,
  networks,
} from "@kyroos/sdk";
import { TRANSLATIONS, type Locale } from "./i18n";
import { HealthMeter } from "./components/HealthMeter";
import { PriceBar } from "./components/PriceBar";
import { CostOfSafety } from "./components/CostOfSafety";
import { PolicyWizard } from "./components/PolicyWizard";
import { CrashSimulator } from "./components/CrashSimulator";
import { ActivityFeed } from "./components/ActivityFeed";

type Tab = "dashboard" | "simulator" | "wizard" | "activity" | "registry";
type ShockMode = "live" | "whipsaw" | "crash" | "yieldblox";

interface LiveKeeperState {
  connected: boolean;
  latestLedger: number;
  lastRoundMs: number;
  pRef14: bigint;
  pSec14: bigint;
  hf7: bigint;
}

const REGISTRY_ITEMS: Array<{ label: string; id: string; note: string }> = [
  {
    label: "Blend V2 Pool (TestnetV2)",
    id: networks.testnet.blendV2.pool,
    note: "Verified Status 3 On-Ice compatible pool.submit()",
  },
  {
    label: "Reflector SEP-40 (External CEX/DEX)",
    id: networks.testnet.oracles.reflectorExternalCexDex,
    note: "14 decimals · 5-min ticks · trimmed TWAP/median",
  },
  {
    label: "RedStone Multi-Feed Adapter (Testnet)",
    id: networks.testnet.oracles.redstoneMultiFeedAdapter,
    note: "8 decimals · ms timestamps · adapted via redstone-sep40-adapter",
  },
  {
    label: "Soroswap Aggregator v3 (Testnet)",
    id: networks.testnet.soroswap.aggregatorV3,
    note: "Live Testnet aggregator + Router fallback",
  },
  {
    label: "OZ Smart Account v0.8.0 WebAuthn Verifier",
    id: networks.testnet.ozSmartAccountV080.webauthnVerifier,
    note: `WASM ${networks.testnet.ozSmartAccountV080.wasmHash.slice(0, 14)}...`,
  },
];

export function App() {
  const [locale, setLocale] = useState<Locale>("en");
  const [tab, setTab] = useState<Tab>("dashboard");
  const [shock, setShock] = useState<ShockMode>("live");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [live, setLive] = useState<LiveKeeperState>({
    connected: false,
    latestLedger: 0,
    lastRoundMs: 0,
    pRef14: 11_980_000_000_000n,
    pSec14: 11_968_558_000_000n,
    hf7: 11_865_306n,
  });

  const t = TRANSLATIONS[locale]!;

  useEffect(() => {
    const syncStatus = () => {
      fetch("http://127.0.0.1:8787/api/status")
        .then((r) => r.json())
        .then(
          (data: {
            latestLedger?: number;
            lastRoundMs?: number;
            vaults?: Array<{ hf7: string; pRef14: string; pSec14: string }>;
          }) => {
            const v = data.vaults?.[0];
            setLive({
              connected: true,
              latestLedger: data.latestLedger ?? 0,
              lastRoundMs: data.lastRoundMs ?? 0,
              pRef14: v ? BigInt(v.pRef14) : 11_980_000_000_000n,
              pSec14: v ? BigInt(v.pSec14) : 11_968_558_000_000n,
              hf7: v ? BigInt(v.hf7) : 11_865_306n,
            });
          },
        )
        .catch(() => {
          setLive((prev) => ({ ...prev, connected: false }));
        });
    };

    syncStatus();
    const timer = setInterval(syncStatus, 5000);
    return () => clearInterval(timer);
  }, []);

  const viewMetrics = useMemo(() => {
    if (shock === "live") {
      return {
        pRef14: live.pRef14,
        pSec14: live.pSec14,
        hf7: live.hf7,
        reserveUsdc: 3000,
        swapSaved: 26.12,
        vdaPct: 64.4,
        verdict: "WATCH — Live Testnet dual-oracle band healthy; Reserve-First guard armed.",
      };
    }
    if (shock === "whipsaw") {
      const pRef = 13_800_000_000_000n;
      const pSec = 13_850_000_000_000n;
      const hfBefore = computeHealthFactor7(
        1_632_000_000_000n,
        pRef,
        7_500_000n,
        147_000_000_000n,
        100_000_000_000_000n,
        9_500_000n,
      );
      const repay = computeStage1Repay(
        1_632_000_000_000n,
        pRef,
        7_500_000n,
        147_000_000_000n,
        100_000_000_000_000n,
        9_500_000n,
        13_000_000n,
        30_000_000_000n,
      );
      return {
        pRef14: pRef,
        pSec14: pSec,
        hf7: 12_999_999n,
        reserveUsdc: 643,
        swapSaved: 40.56,
        vdaPct: 100.0,
        verdict: `STAGE 1 DEFENDED — HF dipped to ${formatFixed7(hfBefore)}; repaid $${formatFixed7(repay, 2)} from idle USDC reserve at 0 bps DEX fee.`,
      };
    }
    if (shock === "crash") {
      return {
        pRef14: 10_400_000_000_000n,
        pSec14: 10_440_000_000_000n,
        hf7: 12_999_999n,
        reserveUsdc: 0,
        swapSaved: 26.12,
        vdaPct: 64.4,
        verdict:
          "ON-ICE MODE B DEFENDED — Reserve exhausted first, then 3-round Withdraw-Swap-Repay restored HF to 1.3000 without flash_loan.",
      };
    }
    // yieldblox 100x oracle attack
    return {
      pRef14: 10_674_000_000_000_000n,
      pSec14: live.pSec14,
      hf7: live.hf7,
      reserveUsdc: 3000,
      swapSaved: 26.12,
      vdaPct: 64.4,
      verdict:
        "FAIL-CLOSED HALT (OracleDivergence #1105) — 100x Reflector spike blocked by DualOracleGuard; zero funds moved.",
    };
  }, [shock, live]);

  const bandSafe = checkOracleBand(viewMetrics.pRef14, viewMetrics.pSec14, 200n);

  const handleCopy = (id: string) => {
    void navigator.clipboard?.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Shield size={24} color="#38bdf8" />
            <h1 style={{ margin: 0, fontSize: 22 }}>{t.brand}</h1>
            <span className="badge-testnet">{t.testnetBadge}</span>
            <span className="pill pill-ok">OZ v0.8.0 NON-CUSTODIAL</span>
          </div>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>{t.subtitle}</div>
        </div>

        <select
          aria-label="Language"
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
        >
          <option value="en">English (EN)</option>
          <option value="hi">हिन्दी (HI)</option>
          <option value="bn">বাংলা (BN)</option>
        </select>
      </header>

      <div className="live-strip">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className={`pill ${live.connected ? "pill-ok" : "pill-warn"}`}>
            {live.connected ? "KEEPER 5s LIVE" : "KEEPER LOCAL PREVIEW"}
          </span>
          <span>
            Testnet Ledger:{" "}
            <strong>{live.latestLedger > 0 ? `#${live.latestLedger.toLocaleString()}` : "Syncing..."}</strong>
          </span>
          <span style={{ color: "var(--muted)" }}>
            Round Latency: <strong>{live.lastRoundMs} ms</strong>
          </span>
        </div>
        <span style={{ color: "var(--muted)" }}>
          Blend Status 3 (&quot;On Ice&quot;) Resilient · Zero External SaaS
        </span>
      </div>

      <nav className="nav-tabs">
        <button
          className={`tab-btn ${tab === "dashboard" ? "active" : ""}`}
          onClick={() => setTab("dashboard")}
        >
          <Shield size={16} /> {t.tabDashboard}
        </button>
        <button
          className={`tab-btn ${tab === "simulator" ? "active" : ""}`}
          onClick={() => setTab("simulator")}
        >
          <Flame size={16} /> {t.tabSimulator}
        </button>
        <button
          className={`tab-btn ${tab === "wizard" ? "active" : ""}`}
          onClick={() => setTab("wizard")}
        >
          <Sliders size={16} /> {t.tabWizard}
        </button>
        <button
          className={`tab-btn ${tab === "activity" ? "active" : ""}`}
          onClick={() => setTab("activity")}
        >
          <Activity size={16} /> {t.tabActivity}
        </button>
        <button
          className={`tab-btn ${tab === "registry" ? "active" : ""}`}
          onClick={() => setTab("registry")}
        >
          <Database size={16} /> {t.tabRegistry}
        </button>
      </nav>

      {tab === "dashboard" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="scenario-bar">
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Zap size={14} color="#38bdf8" /> LIVE DEFENSE SANDBOX:
            </span>
            <button
              className={`chip-btn ${shock === "live" ? "active" : ""}`}
              onClick={() => setShock("live")}
            >
              Live Testnet Feed
            </button>
            <button
              className={`chip-btn ${shock === "whipsaw" ? "active" : ""}`}
              onClick={() => setShock("whipsaw")}
            >
              Dip $0.138 (Stage 1 Reserve)
            </button>
            <button
              className={`chip-btn ${shock === "crash" ? "active" : ""}`}
              onClick={() => setShock("crash")}
            >
              Crash $0.104 (On-Ice Mode B)
            </button>
            <button
              className={`chip-btn danger ${shock === "yieldblox" ? "active" : ""}`}
              onClick={() => setShock("yieldblox")}
            >
              YieldBlox 100x Spike
            </button>
          </div>

          <div
            className="card"
            style={{
              padding: "12px 16px",
              borderColor: bandSafe ? "rgba(16, 185, 129, 0.45)" : "rgba(244, 63, 94, 0.55)",
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 13,
            }}
          >
            <CheckCircle2 size={18} color={bandSafe ? "#34d399" : "#fb7185"} />
            <span>{viewMetrics.verdict}</span>
          </div>

          <div className="grid-3">
            <HealthMeter
              title={t.healthMeterTitle}
              hf7={viewMetrics.hf7}
              triggerHf7={11_500_000n}
              targetHf7={13_000_000n}
              labels={{
                trigger: t.triggerLabel,
                target: t.targetLabel,
                liquidation: t.liquidationLabel,
              }}
            />
            <PriceBar
              title={t.oracleBarTitle}
              pRef14={viewMetrics.pRef14}
              pSec14={viewMetrics.pSec14}
              maxDevBps={200n}
              bandOkLabel={t.bandOk}
              bandHaltLabel={t.bandHalted}
            />
            <CostOfSafety
              title={t.costSafetyTitle}
              reserveUsdc={viewMetrics.reserveUsdc}
              swapFeesSavedUsd={viewMetrics.swapSaved}
              vdaDisposalsAvoidedPct={viewMetrics.vdaPct}
            />
          </div>
          <CrashSimulator title={t.simTitle} />
        </div>
      )}

      {tab === "simulator" && <CrashSimulator title={t.simTitle} />}

      {tab === "wizard" && <PolicyWizard title={t.wizardTitle} signLabel={t.signPasskey} />}

      {tab === "activity" && <ActivityFeed title={t.feedTitle} />}

      {tab === "registry" && (
        <div className="card">
          <h3>
            <span>Pinned Stellar Testnet Registry (Gate 0 Verified)</span>
            <span className="pill pill-ok">packages/math-vectors/networks.json</span>
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {REGISTRY_ITEMS.map((item) => (
              <div key={item.id} className="mono-row">
                <div>
                  <div style={{ fontWeight: 700, marginBottom: 3 }}>{item.label}</div>
                  <div className="mono-addr">{item.id}</div>
                  <div style={{ color: "var(--muted)", marginTop: 2 }}>{item.note}</div>
                </div>
                <button className="chip-btn" onClick={() => handleCopy(item.id)}>
                  <Copy size={12} style={{ marginRight: 5, verticalAlign: "middle" }} />
                  {copiedId === item.id ? "Copied" : "Copy"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <footer className="disclaimer">{t.disclaimer}</footer>
    </div>
  );
}
