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
