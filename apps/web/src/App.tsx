import { useState } from "react";
import { Activity, Flame, Shield, Sliders } from "lucide-react";
import { TRANSLATIONS, type Locale } from "./i18n";
import { HealthMeter } from "./components/HealthMeter";
import { PriceBar } from "./components/PriceBar";
import { CostOfSafety } from "./components/CostOfSafety";
import { PolicyWizard } from "./components/PolicyWizard";
import { CrashSimulator } from "./components/CrashSimulator";
import { ActivityFeed } from "./components/ActivityFeed";

type Tab = "dashboard" | "simulator" | "wizard" | "activity";

export function App() {
  const [locale, setLocale] = useState<Locale>("en");
  const [tab, setTab] = useState<Tab>("dashboard");
  const t = TRANSLATIONS[locale]!;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Shield size={24} color="#38bdf8" />
            <h1 style={{ margin: 0, fontSize: 22 }}>{t.brand}</h1>
            <span className="badge-testnet">{t.testnetBadge}</span>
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
      </nav>

      {tab === "dashboard" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="grid-3">
            <HealthMeter
              title={t.healthMeterTitle}
              hf7={11_865_306n}
              triggerHf7={11_500_000n}
              targetHf7={13_000_000n}
              labels={{
                trigger: t.triggerLabel!,
                target: t.targetLabel!,
                liquidation: t.liquidationLabel!,
              }}
            />
            <PriceBar
              title={t.oracleBarTitle}
              pRef14={13_800_000_000_000n}
              pSec14={13_900_000_000_000n}
              maxDevBps={200n}
              bandOkLabel={t.bandOk!}
              bandHaltLabel={t.bandHalted!}
            />
            <CostOfSafety
              title={t.costSafetyTitle}
              reserveUsdc={2000}
              swapFeesSavedUsd={26.12}
              vdaDisposalsAvoidedPct={64.4}
            />
          </div>
          <CrashSimulator title={t.simTitle} />
        </div>
      )}

      {tab === "simulator" && <CrashSimulator title={t.simTitle} />}

      {tab === "wizard" && (
        <PolicyWizard title={t.wizardTitle} signLabel={t.signPasskey} />
      )}

      {tab === "activity" && <ActivityFeed title={t.feedTitle} />}

      <footer className="disclaimer">{t.disclaimer}</footer>
    </div>
  );
}
