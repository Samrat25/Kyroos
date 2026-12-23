import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { checkStageOneResult } from "./verify-blend-receipt.mjs";
import { getTestnetConfig } from "../packages/sdk/dist/index.js";

test("reserve-only proof requires matching Blend USDC repayment and improved health", () => {
  const value = { stage1_repaid: 5n, stage2_repaid: 0n, stage2_swapped_col: 0n, hf_before_7: 1n, hf_after_7: 2n };
  const request = { address: getTestnetConfig().tokens.blendUsdc, request_type: 5, amount: 5n };
  checkStageOneResult(value, request);
  assert.throws(() => checkStageOneResult(value, { ...request, amount: 6n }));
  assert.throws(() => checkStageOneResult(value, { ...request, address: getTestnetConfig().tokens.xlmSac }));
  assert.throws(() => checkStageOneResult({ ...value, stage2_swapped_col: 1n }, request));
  assert.throws(() => checkStageOneResult({ ...value, hf_after_7: 1n }, request));
});
import {
  TESTNET_PASSPHRASE,
  assertTestnetOnly,
  createRunOutputDir,
  enforceRunCapsAndFloor,
  findLatestRunFile,
  readSpendCaps,
} from "./_testnet-safety.mjs";
import {
  collectNetworksContractIds,
  evaluateAccountBalanceCheck,
  evaluateKeeperCheck,
  evaluateLastRunCheck,
  evaluateOracleSourceCheck,
  evaluateRpcCheck,
  evaluateWebCheck,
  summarizePreflight,
} from "./preflight.mjs";

const ROOT = resolve(import.meta.dirname, "..");

test("Renamed presentation scripts and simulation proof files exist and old demo names do not", () => {
  const mustExist = [
    "scripts/mentor-session.ps1",
    "scripts/preflight.mjs",
    "docs/simulation-e2e-last-run.json",
  ];
  for (const rel of mustExist) {
    assert.ok(existsSync(resolve(ROOT, rel)), `Expected renamed path to exist: ${rel}`);
  }

  const mustNotExist = [
    "scripts/mentor-demo.ps1",
    "scripts/demo-crash-driver.mjs",
    "scripts/verify-demo-pool-e2e.mjs",
    "scripts/deploy-demo-pool.mjs",
    "scripts/deploy-demo-track.mjs",
    "scripts/crash-lab-driver.mjs",
    "scripts/verify-simulation-e2e.mjs",
    "scripts/deploy-simulation-pool.mjs",
    "scripts/deploy-simulation-track.mjs",
    "docs/demo-e2e-last-run.json",
  ];
  for (const rel of mustNotExist) {
    assert.equal(existsSync(resolve(ROOT, rel)), false, `Old path must not remain: ${rel}`);
  }

  const networks = JSON.parse(readFileSync(resolve(ROOT, "packages/math-vectors/networks.json"), "utf8"));
  for (const key of [
    "simulationOracleA",
    "simulationOracleB",
    "simulationDualOracleGuard",
    "simulationPool",
    "simulationSwapAdapter",
    "simulationKyroosPolicy",
    "simulationKyroosProtector",
  ]) {
    assert.ok(typeof networks.testnet.kyroos[key] === "string" && networks.testnet.kyroos[key].startsWith("C"), key);
    assert.equal(networks.testnet.kyroos[key.replace("simulation", "demo")], undefined);
  }
});

test("assertTestnetOnly refuses Mainnet passphrases, keys, and RPC URLs", () => {
  assert.doesNotThrow(() =>
    assertTestnetOnly({
      networkPassphrase: TESTNET_PASSPHRASE,
      rpcUrl: "https://soroban-testnet.stellar.org",
      env: { STELLAR_NETWORK: "testnet", SOROBAN_RPC_PRIMARY: "https://soroban-testnet.stellar.org" },
    }),
  );

  assert.throws(
    () =>
      assertTestnetOnly({
        networkPassphrase: "Public Global Stellar Network ; September 2015",
        rpcUrl: "https://soroban-testnet.stellar.org",
        env: {},
      }),
    /TESTNET_ONLY_VIOLATION/,
  );

  assert.throws(
    () =>
      assertTestnetOnly({
        networkPassphrase: TESTNET_PASSPHRASE,
        rpcUrl: "https://soroban-testnet.stellar.org",
        env: { STELLAR_NETWORK: "mainnet" },
      }),
    /TESTNET_ONLY_VIOLATION/,
  );

  assert.throws(
    () =>
      assertTestnetOnly({
        networkPassphrase: TESTNET_PASSPHRASE,
        rpcUrl: "https://soroban-testnet.stellar.org",
        env: { MAINNET_SECRET: "SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
      }),
    /TESTNET_ONLY_VIOLATION/,
  );

  assert.throws(
    () =>
      assertTestnetOnly({
        networkPassphrase: TESTNET_PASSPHRASE,
        rpcUrl: "https://horizon.stellar.org",
        env: {},
      }),
    /TESTNET_ONLY_VIOLATION/,
  );
});

test("enforceRunCapsAndFloor blocks overspend and balance floor violations", () => {
  const caps = readSpendCaps({
    MAX_RUN_XLM_FUND: "3500",
    MAX_RUN_USDC_BORROW: "250",
    MIN_ACCOUNT_XLM_FLOOR: "500",
  });
  assert.doesNotThrow(() =>
    enforceRunCapsAndFloor({ xlmFundAmt: 2600, usdcBorrowAmt: 210, sponsorXlmBalance: 5000, caps }),
  );
  assert.throws(
    () => enforceRunCapsAndFloor({ xlmFundAmt: 4000, usdcBorrowAmt: 100, sponsorXlmBalance: 9000, caps }),
    /SPEND_CAP_EXCEEDED/,
  );
  assert.throws(
    () => enforceRunCapsAndFloor({ xlmFundAmt: 1000, usdcBorrowAmt: 300, sponsorXlmBalance: 9000, caps }),
    /SPEND_CAP_EXCEEDED/,
  );
  assert.throws(
    () => enforceRunCapsAndFloor({ xlmFundAmt: 2600, usdcBorrowAmt: 210, sponsorXlmBalance: 2900, caps }),
    /BALANCE_FLOOR_ABORT/,
  );
});

test("createRunOutputDir and findLatestRunFile isolate runtime writes under docs/runs/<timestamp>", () => {
  const tmpRoot = mkdtempSync(resolve(tmpdir(), "kyroos-runs-test-"));
  try {
    const first = createRunOutputDir(tmpRoot, new Date("2026-12-18T08:00:00Z"));
    const second = createRunOutputDir(tmpRoot, new Date("2026-12-18T09:00:00Z"));
    writeFileSync(resolve(first.runDir, "sample.json"), JSON.stringify({ step: 1 }));
    mkdirSync(second.runDir, { recursive: true });
    writeFileSync(resolve(second.runDir, "sample.json"), JSON.stringify({ step: 2 }));

    const found = findLatestRunFile(tmpRoot, "sample.json");
    assert.ok(found?.endsWith("sample.json"));
    assert.equal(JSON.parse(readFileSync(found, "utf8")).step, 2);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("preflight evaluators classify PASS, WARN, and FAIL with fix commands cleanly", () => {
  assert.equal(evaluateRpcCheck(6311900, "https://soroban-testnet.stellar.org").level, "PASS");
  assert.equal(evaluateRpcCheck(0, "https://soroban-testnet.stellar.org").level, "FAIL");

  assert.equal(
    evaluateKeeperCheck({ running: true, mode: "DRY_RUN", executionEnabled: false, latestLedger: 1, uptimeSecs: 5 }, "http://127.0.0.1:8787").level,
    "PASS",
  );
  const liveFail = evaluateKeeperCheck(
    { running: true, mode: "LIVE", executionEnabled: true, latestLedger: 1, uptimeSecs: 5 },
    "http://127.0.0.1:8787",
  );
  assert.equal(liveFail.level, "FAIL");
  assert.ok(liveFail.fix.includes("KEEPER_EXECUTE=false"));

  assert.equal(evaluateWebCheck(200, "http://127.0.0.1:5173").level, "PASS");
  assert.equal(evaluateWebCheck(503, "http://127.0.0.1:5173").level, "FAIL");

  assert.equal(evaluateOracleSourceCheck("Real XLM", { status: "OK", ageSecs: 10, spreadBps: 5 }, false).level, "PASS");
  assert.equal(evaluateOracleSourceCheck("Real XLM", { status: "UNAVAILABLE", ageSecs: null, spreadBps: null }, false).level, "FAIL");
  for (const status of ["DIVERGENCE","STALE"]) {
    assert.equal(evaluateOracleSourceCheck("Real guard",{status},false).level,"FAIL");
  }
  assert.equal(evaluateOracleSourceCheck("Sim Oracles", { status: "STALE", ageSecs: 25000, spreadBps: 0 }, true).level, "WARN");

  assert.equal(evaluateAccountBalanceCheck("TEST_USER_SECRET", "GABC...WXYZ", 4000, 3100).level, "PASS");
  assert.equal(evaluateAccountBalanceCheck("TEST_USER_SECRET", "GABC...WXYZ", 1000, 3100).level, "WARN");
  assert.equal(evaluateAccountBalanceCheck("TEST_USER_SECRET", "GABC...WXYZ", 10, 3100).level, "FAIL");

  assert.equal(
    evaluateLastRunCheck({ smartAccount: "C123", cleanup: { cleanedUp: false, error: "tx timeout" } }, null).level,
    "FAIL",
  );

  const summary = summarizePreflight([
    { level: "PASS" },
    { level: "WARN" },
    { level: "PASS" },
  ]);
  assert.deepEqual(summary, { ok: true, passCount: 2, warnCount: 1, failCount: 0 });

  const networks = JSON.parse(readFileSync(resolve(ROOT, "packages/math-vectors/networks.json"), "utf8"));
  const ids = collectNetworksContractIds(networks.testnet);
  assert.ok(ids.length >= 20);
});

test("preflight distinguishes a guard rejection from an observed keeper halt", () => {
  const real = { smartAccount: "acct", cleanup: { cleanedUp: true } };
  const vault = { smartAccount: "acct", state: "PAUSED_ORACLE_HALT" };
  const suddenDrop = { oracleStatus: "HALT_DIVERGENCE", keeperHaltState: { vault } };
  const sim = { smartAccount: "acct", suddenDrop };
  assert.equal(evaluateLastRunCheck(real, sim).level, "PASS");
  assert.equal(evaluateLastRunCheck({}, sim).level, "WARN");
  assert.equal(evaluateLastRunCheck(real, { ...sim, smartAccount: "other" }).level, "WARN");
  assert.equal(evaluateLastRunCheck(real, { ...sim, suddenDrop: { ...suddenDrop, keeperHaltState: null } }).level, "WARN");
});


test("D2 Testnet deployment archive matches its signed transactions and role separation", async () => {
  const { createRequire } = await import("node:module");
  const { TransactionBuilder, Networks, xdr, scValToNative, hash, Keypair } =
    createRequire(new URL("../packages/sdk/package.json", import.meta.url))("@stellar/stellar-sdk");
  const load = file => JSON.parse(readFileSync(new URL("../docs/d2/"+file+".json", import.meta.url)));
  const r = load("release");
  const pins = JSON.parse(readFileSync(new URL("../packages/math-vectors/networks.json",import.meta.url))).testnet;
  assert.equal(new Set([r.keeper, r.admin, r.deployer]).size,3);
  assert.deepEqual(r.transactions,pins.d2.transactions);
  assert.equal(Object.keys(r.transactions).length,5);
  for (const [name,id] of Object.entries(r.transactions)) {
    const a=load(name);
    const tx=TransactionBuilder.fromXDR(a.envelopeXdr,Networks.TESTNET);
    assert.equal(tx.hash().toString("hex"),id);
    assert.equal(tx.source,r.deployer);
    assert.ok(Keypair.fromPublicKey(r.deployer).verify(tx.hash(),tx.signatures[0].signature()));
    assert.equal(xdr.TransactionResult.fromXDR(a.resultXdr,"base64").result().switch().name,"txSuccess");
    const m=xdr.TransactionMeta.fromXDR(a.resultMetaXdr,"base64").value();
    assert.deepEqual(m.diagnosticEvents().map(d=>d.toXDR("base64")),a.diagnosticEventsXdr);
    const op=tx.operations[0];
    const file=name.split("-")[1];
    if (name==="fund-keeper") {
      assert.equal(op.destination,r.keeper);
      assert.equal(op.startingBalance,"10.0000000");
    } else if(name.startsWith("upload-")) {
      assert.equal(hash(op.func.wasm()).toString("hex"),r.wasm[file]);
    } else {
      const create=op.func.createContractV2();
      const policy=file==="kyroos_policy";
      assert.equal(create.executable().wasmHash().toString("hex"),r.wasm[file]);
      assert.equal(scValToNative(m.sorobanMeta().returnValue()),policy?pins.d2.policy:pins.d2.protector);
      assert.deepEqual(create.constructorArgs().map(v=>scValToNative(v)),policy?
        [pins.kyroos.dualOracleGuard,pins.d2.admin,[pins.blendV2.pool],[pins.kyroos.swapAdapter]]:
        [pins.d2.policy,pins.kyroos.dualOracleGuard]);
    }
  }
});

test("historical oracle check counts distinct fresh timestamps and handles extra Reflector observations", async () => {
  const { assessHistory } = await import("./oracle-history.mjs");
  const sample = JSON.parse(readFileSync(new URL("../docs/d2/feeds-6396691.json", import.meta.url)));
  const now = Date.parse(sample.time) / 1000;
  const inspect = rows => assessHistory(rows, now, sample.guard.min_ticks, Number(sample.guard.max_age_secs));
  const ticks = rows => rows.map(t => ({ ts: t.timestamp, p14: BigInt(t.price) }));
  const r = ticks(sample.USDC.reflector);
  assert.ok(r.length > sample.guard.min_ticks);
  assert.equal(inspect(r).meetsHistory, true);
  const stale = ticks(sample.USDC.redstone);
  assert.equal(inspect(stale).fresh, 4);
  assert.equal(inspect(stale).meetsHistory, false);
  assert.equal(inspect([...r, stale[0]]).meetsHistory, false);
  assert.equal(inspect([...r, null]).meetsHistory, false);
  assert.equal(inspect(Array(6).fill(r[0])).meetsHistory, false);
  assert.equal(inspect(r.slice(0, 5)).meetsHistory, false);
  assert.equal(inspect([...r, { ...r[0], ts: now + 1 }]).meetsHistory, false);
});
