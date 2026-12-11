import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { TRANSLATIONS } from "../src/i18n.ts";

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
