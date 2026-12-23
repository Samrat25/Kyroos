import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { TRANSLATIONS } from "../src/i18n.ts";
import { blocksLendingAction, derivePriceBarState } from "../src/components/oracleStatus.ts";

test("PriceBar missing oracle source renders UNAVAILABLE and never OK or $0.0000", () => {
  const missingRedstone = derivePriceBarState({
    pRef14: 11_800_000_000_000n,
    pSec14: null,
    maxDevBps: 300n,
    oracleStatus: "OK",
  });
  assert.equal(missingRedstone.statusLabel, "UNAVAILABLE");
  assert.equal(missingRedstone.isOk, false);
  assert.equal(missingRedstone.secDisplay, "Unavailable");
  assert.equal(missingRedstone.devBps, null);

  const missingBoth = derivePriceBarState({
    pRef14: null,
    pSec14: null,
    maxDevBps: 300n,
  });
  assert.equal(missingBoth.statusLabel, "UNAVAILABLE");
  assert.equal(missingBoth.isOk, false);
  assert.equal(missingBoth.refDisplay, "Unavailable");
  assert.equal(missingBoth.secDisplay, "Unavailable");
});

test("Web SPA has full en/hi/bn translation parity, 5 sidebar sections, Light+Dark CSS, and code-split routes", () => {
  const keys = Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>;
  for (const key of keys) {
    assert.ok(TRANSLATIONS.en[key], `Missing en key: ${String(key)}`);
    assert.ok(TRANSLATIONS.bn[key], `Missing bn key: ${String(key)}`);
    assert.ok(TRANSLATIONS.hi[key], `Missing hi key: ${String(key)}`);
  }
  assert.notEqual(TRANSLATIONS.bn.tabPortfolio, TRANSLATIONS.en.tabPortfolio);
  assert.notEqual(TRANSLATIONS.hi.tabPortfolio, TRANSLATIONS.en.tabPortfolio);
  assert.equal(TRANSLATIONS.en.simulationPoolLabel, "Testnet simulation pool");
  assert.equal(TRANSLATIONS.en.xlmReserveUnusedLabel, "reserve (not yet used by Kyroos)");
  assert.equal(TRANSLATIONS.en.feeStatusLabel, "fee: TODO (owner decides)");

  assert.equal(existsSync(resolve(import.meta.dirname, "../src/components/PreWalletHook.tsx")), false);
  assert.equal(existsSync(resolve(import.meta.dirname, "../src/components/CrashLab.tsx")), false);
  assert.equal(existsSync(resolve(import.meta.dirname, "../src/components/CrashSimulator.tsx")), false);
  const priceBar = readFileSync(resolve(import.meta.dirname, "../src/components/PriceBar.tsx"), "utf8");
  assert.ok(priceBar.includes('s.refSpotDisplay ?? "Unavailable"'));
  assert.ok(priceBar.includes('s.secSpotDisplay ?? "Unavailable"'));
  const appTsx = readFileSync(resolve(import.meta.dirname, "../src/App.tsx"), "utf8");
  assert.ok(appTsx.includes("lazy(() =>"));
  const sidebar = readFileSync(resolve(import.meta.dirname, "../src/components/AppSidebar.tsx"), "utf8");
  assert.ok(sidebar.includes('"oracle" | "portfolio" | "vault" | "guard" | "lend" | "diagnostics"'));
  const styles = readFileSync(resolve(import.meta.dirname, "../src/styles.css"), "utf8");
  assert.ok(styles.includes(".dark"));
  assert.ok(styles.includes(".light"));

  const assetlinks = JSON.parse(
    readFileSync(resolve(import.meta.dirname, "../public/.well-known/assetlinks.json"), "utf8"),
  );
  assert.equal(assetlinks[0].target.package_name, "finance.kyroos.app");

  const aasa = JSON.parse(
    readFileSync(
      resolve(import.meta.dirname, "../public/.well-known/apple-app-site-association"),
      "utf8",
    ),
  );
  assert.ok(Array.isArray(aasa.webcredentials.apps));
});

test("Default views use Real Blend Pool + blendUsdc while simulation/kUSDC live in Crash Lab (simulation)", () => {
  const panel = readFileSync(resolve(import.meta.dirname, "../src/components/BlendPositionPanel.tsx"), "utf8");
  const vault = readFileSync(resolve(import.meta.dirname, "../src/components/VaultPanel.tsx"), "utf8");
  const guard = readFileSync(resolve(import.meta.dirname, "../src/components/GuardPanel.tsx"), "utf8");
  const oracle = readFileSync(resolve(import.meta.dirname, "../src/components/OraclePanel.tsx"), "utf8");
  const shield = readFileSync(resolve(import.meta.dirname, "../src/components/ShieldCommandCenter.tsx"), "utf8");
  const registry = readFileSync(resolve(import.meta.dirname, "../src/components/ContractRegistry.tsx"), "utf8");
  const diag = readFileSync(resolve(import.meta.dirname, "../src/components/DiagnosticsPanel.tsx"), "utf8");

  assert.ok(panel.includes("VITE_MIN_BORROW_HF ?? \"1.25\""));
  assert.ok(panel.includes("12_500_000n"));
  assert.ok(panel.includes("tokens.blendUsdc"));
  assert.equal(panel.includes("kusdc"), false);
  assert.equal(vault.includes("kusdc"), false);
  assert.equal(oracle.includes("kUSDC"), false);
  assert.ok(registry.includes("Real Blend V2 pool (Testnet)"));
  assert.equal(registry.includes("Testnet simulation pool"), false);
  assert.equal(shield.includes("0.045"), false);
  assert.equal(shield.includes("0.05"), false);
  assert.ok(vault.includes("t.xlmReserveUnusedLabel"));
  assert.ok(vault.includes("t.yieldNotEnabledLine"));
  assert.ok(guard.includes("t.feeStatusLabel"));
  assert.ok(guard.includes("simulateProtectPermissionlessClient({"));
  assert.ok(guard.includes("reserveRules: !useLegacy"));
  assert.ok(guard.includes("min-usdc-balance"));
  assert.ok(guard.includes("reserve-only-toggle"));
  assert.ok(panel.includes("previewAction("));
  assert.ok(panel.includes("preview-min-usdc"));
  assert.ok(panel.includes("preview-reserve-only"));
  assert.equal(guard.includes("triggerKeeperProtectCheck"), false);
  assert.equal(guard.includes("VITE_KEEPER_API_TOKEN"), false);
  assert.equal(guard.includes("stage2Enabled"), false);
  assert.equal(guard.includes("Crash Lab (simulation)"), false);
  assert.equal(guard.includes("CrashLab"), false);
  assert.equal(guard.includes("refresh-oracles"), false);
  assert.ok(guard.includes("total_repaid_usd"));
  assert.equal(guard.includes("0.05"), false);
  assert.equal(guard.includes("5.0%"), false);
  assert.ok(oracle.includes("report.primaryRaw") && oracle.includes("report.secondaryRaw"));
  assert.equal(oracle.includes("blendPoolOracle"),false);
  assert.ok(diag.includes("/api/diagnostics"));
});

test("missing guard approval blocks borrowing and withdrawals against debt", () => {
  assert.equal(blocksLendingAction("borrow", 0n, false), true);
  assert.equal(blocksLendingAction("withdraw", undefined, false), true);
  assert.equal(blocksLendingAction("withdraw", 1n, false), true);
  assert.equal(blocksLendingAction("withdraw", 0n, false), false);
  assert.equal(blocksLendingAction("borrow", 1n, true), false);
  assert.equal(blocksLendingAction("repay", 1n, false), false);
  assert.equal(blocksLendingAction("supply", 1n, false), false);
});
