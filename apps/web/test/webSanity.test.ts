import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { TRANSLATIONS } from "../src/i18n.ts";
import { derivePriceBarState } from "../src/components/oracleStatus.ts";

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

test("Web SPA includes full en/hi/bn translation parity, no whipsaw preset, and code-split routes", () => {
  const keys = Object.keys(TRANSLATIONS.en) as Array<keyof typeof TRANSLATIONS.en>;
  for (const key of keys) {
    assert.ok(TRANSLATIONS.en[key], `Missing en key: ${String(key)}`);
    assert.ok(TRANSLATIONS.bn[key], `Missing bn key: ${String(key)}`);
    assert.ok(TRANSLATIONS.hi[key], `Missing hi key: ${String(key)}`);
  }
  assert.notEqual(TRANSLATIONS.bn.tabPortfolio, TRANSLATIONS.en.tabPortfolio);
  assert.notEqual(TRANSLATIONS.hi.tabPortfolio, TRANSLATIONS.en.tabPortfolio);

  const preWallet = readFileSync(resolve(import.meta.dirname, "../src/components/PreWalletHook.tsx"), "utf8");
  assert.equal(preWallet.toLowerCase().includes("whipsaw"), false);
  const priceBar = readFileSync(resolve(import.meta.dirname, "../src/components/PriceBar.tsx"), "utf8");
  assert.ok(priceBar.includes('s.refSpotDisplay ?? "Unavailable"'));
  assert.ok(priceBar.includes('s.secSpotDisplay ?? "Unavailable"'));
  const appTsx = readFileSync(resolve(import.meta.dirname, "../src/App.tsx"), "utf8");
  assert.ok(appTsx.includes("lazy(() =>"));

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

test("BlendPositionPanel defaults borrow cap to 1.25 HF and labels pool as Testnet demo pool", () => {
  const panel = readFileSync(resolve(import.meta.dirname, "../src/components/BlendPositionPanel.tsx"), "utf8");
  const shield = readFileSync(resolve(import.meta.dirname, "../src/components/ShieldCommandCenter.tsx"), "utf8");
  const registry = readFileSync(resolve(import.meta.dirname, "../src/components/ContractRegistry.tsx"), "utf8");
  assert.ok(panel.includes("VITE_MIN_BORROW_HF ?? \"1.25\""));
  assert.ok(panel.includes("12_500_000n"));
  assert.ok(panel.includes("Testnet demo pool"));
  assert.ok(registry.includes("Testnet demo pool"));
  assert.equal(shield.includes("0.045"), false);
  assert.equal(panel.includes("15% Blend pool"), false);
});
