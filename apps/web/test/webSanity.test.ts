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

test("Web SPA includes en/hi/bn translations and static .well-known passkey manifests", () => {
  assert.ok(TRANSLATIONS.en.brand);
  assert.ok(TRANSLATIONS.hi.brand);
  assert.ok(TRANSLATIONS.bn.brand);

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
