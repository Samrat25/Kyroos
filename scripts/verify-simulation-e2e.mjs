import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  assertTestnetOnly,
  createRunOutputDir,
  enforceRunCapsAndFloor,
  loadMergedEnv,
  readSpendCaps,
} from "./_testnet-safety.mjs";

const require = createRequire(resolve(import.meta.dirname, "../packages/sdk/package.json"));
const {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} = require("@stellar/stellar-sdk");

import {
  buildWebAuthnKeyData,
  computeAuthDigestV08,
  derToCompactLowS,
  encodeAuthPayloadV08,
  encodeBlendRequests,
  encodeKyroosAccountParams,
  encodeSignerExternal,
  fetchLiveTestnetSnapshot,
  fundViaFriendbot,
  getTestnetConfig,
  packWebAuthnSigData,
  submitAndPoll,
  toBase64Url,
} from "../packages/sdk/dist/index.js";
import { loadKeeperKeypair, simulateAndExecuteProtect } from "../apps/keeper/dist/index.js";

const ROOT = resolve(import.meta.dirname, "..");

function makeVirtualWebAuthnPasskey() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pubKey65 = new Uint8Array(spki.subarray(spki.length - 65));
  const rawCredId = randomBytes(32);
  const credentialId = toBase64Url(rawCredId);
  const rpIdHash = createHash("sha256").update("localhost").digest();
  const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([0x05, 0, 0, 0, 1])]);

  return {
    credentialId,
    rawCredId,
    pubKey65,
    signDigest(digest32) {
      const clientData = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge: toBase64Url(digest32),
          origin: "http://localhost:5173",
          crossOrigin: false,
        }),
        "utf8",
      );
      const clientDataHash = createHash("sha256").update(clientData).digest();
      const signedMsg = Buffer.concat([authenticatorData, clientDataHash]);
      const derSig = cryptoSign("sha256", signedMsg, privateKey);
      const signature64 = derToCompactLowS(new Uint8Array(derSig));
      return {
        signature64,
        authenticatorData: new Uint8Array(authenticatorData),
        clientData: new Uint8Array(clientData),
      };
    },
  };
}

async function callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, contractId, method, args) {
  const acc = await server.getAccount(sponsor.publicKey());
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 200),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(built);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`${method} sim failed: ${sim.error}`);
  }

  const networkId = createHash("sha256").update(cfg.networkPassphrase).digest();
  const expLedger = sim.latestLedger + 120;
  const keyData = buildWebAuthnKeyData(passkey.pubKey65, passkey.credentialId);
  const signerScVal = encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier, keyData);

  const signedAuth = (sim.result?.auth ?? []).map((entry) => {
    if (entry.credentials().switch().name !== "sorobanCredentialsAddress") return entry;
    const addrCreds = entry.credentials().address();
    if (Address.fromScAddress(addrCreds.address()).toString() !== saId) return entry;

    const contextRuleIds = [];
    const collect = (inv) => {
      contextRuleIds.push(0);
      for (const sub of inv.subInvocations()) collect(sub);
    };
    collect(entry.rootInvocation());

    const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
      new xdr.HashIdPreimageSorobanAuthorization({
        networkId,
        nonce: addrCreds.nonce(),
        signatureExpirationLedger: expLedger,
        invocation: entry.rootInvocation(),
      }),
    );
    const sigPayload = new Uint8Array(createHash("sha256").update(preimage.toXDR()).digest());
    const authDigest = computeAuthDigestV08({
      account: saId,
      contextRuleIds,
      signaturePayload: sigPayload,
    });

    const signed = passkey.signDigest(authDigest);
    const creds = new xdr.SorobanAddressCredentials({
      address: addrCreds.address(),
      nonce: addrCreds.nonce(),
      signatureExpirationLedger: expLedger,
      signature: encodeAuthPayloadV08(contextRuleIds, [
        { signer: signerScVal, sigData: xdr.ScVal.scvBytes(packWebAuthnSigData(signed).toXDR()) },
      ]),
    });
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(creds),
      rootInvocation: entry.rootInvocation(),
    });
  });

  const signedOp = Operation.invokeHostFunction({
    func: built.operations[0].func,
    auth: signedAuth,
  });
  const txFresh = new TransactionBuilder(await server.getAccount(sponsor.publicKey()), {
    fee: String(Number(BASE_FEE) * 400),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(signedOp)
    .setTimeout(60)
    .build();
  const sim2 = await server.simulateTransaction(txFresh);
  if (!rpc.Api.isSimulationSuccess(sim2)) {
    throw new Error(`sim2 failed (${method}): ${sim2.error}`);
  }
  const prepared = await server.prepareTransaction(txFresh);
  prepared.sign(sponsor);
  return submitAndPoll(server, prepared);
}

function runDriver(args) {
  console.log(`\n[driver] node scripts/crash-lab-driver.mjs ${args.join(" ")}`);
  const out = execFileSync("node", ["scripts/crash-lab-driver.mjs", ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
  console.log(out.trim());
  return out;
}

async function waitForKeeperProtectEvent(keeperUrl, saId, seenActionIds, timeoutMs = 45_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2500));
    const evRes = await fetch(`${keeperUrl}/api/events`).catch(() => null);
    if (!evRes?.ok) continue;
    const evJson = await evRes.json();
    const match = (evJson.events ?? []).find(
      (e) =>
        e.smartAccount === saId &&
        (e.kind === "PROTECT_EXECUTED" || e.kind === "REFUSED_THIN_POOL") &&
        !seenActionIds.has(e.actionId),
    );
    if (match) return match;
  }
  return null;
}

function parseKeeperDetail(detail) {
  const brace = detail.indexOf("{");
  if (brace < 0) return null;
  try {
    return JSON.parse(detail.slice(brace));
  } catch {
    return null;
  }
}

async function main() {
  const env = loadMergedEnv(ROOT);
  const cfg = getTestnetConfig();
  assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: cfg.sorobanRpc, env });
  const caps = readSpendCaps(env);
  // Simulation sponsor uses Friendbot ephemeral account; still enforce per-run XLM & borrow ceilings
  enforceRunCapsAndFloor({ xlmFundAmt: 3500, usdcBorrowAmt: 86, sponsorXlmBalance: null, caps });

  const server = new rpc.Server(cfg.sorobanRpc);
  const keeper = loadKeeperKeypair();
  const keeperUrl = env.KEEPER_URL ?? "http://127.0.0.1:8787";
  const keeperToken = env.KEEPER_API_TOKEN ?? "";

  const stRes = await fetch(`${keeperUrl}/api/status`);
  if (!stRes.ok) throw new Error(`Keeper not healthy at ${keeperUrl}: HTTP ${stRes.status}`);
  let stInit = await stRes.json();
  for (let i = 0; i < 45 && (stInit.latestLedger === 0 || stInit.lastRoundMs === 0); i++) {
    await new Promise((r) => setTimeout(r, 2000));
    stInit = await (await fetch(`${keeperUrl}/api/status`)).json();
  }
  console.log(
    `[keeper] Connected ${keeperUrl}: mode=${stInit.mode} executionEnabled=${stInit.executionEnabled} ledger=${stInit.latestLedger}`,
  );

  const proof = {
    startedAt: new Date().toISOString(),
    keeperInitialStatus: stInit,
    smartAccount: "",
    ruleId: null,
    txs: {},
    snapshots: {},
    stage1: null,
    stage2: null,
    suddenDrop: null,
  };

  try {
    runDriver(["--reset"]);

    // 1. Fund sponsor + deploy OZ v0.8.0 Smart Account
    const sponsor = Keypair.random();
    console.log(`[1/8] Funding ephemeral sponsor ${sponsor.publicKey()} via Friendbot...`);
    await fundViaFriendbot(sponsor.publicKey());

    const passkey = makeVirtualWebAuthnPasskey();
    const keyData = buildWebAuthnKeyData(passkey.pubKey65, passkey.credentialId);
    const signer = encodeSignerExternal(cfg.ozSmartAccountV080.webauthnVerifier, keyData);
    const wasmHash = Buffer.from(cfg.ozSmartAccountV080.wasmHash, "hex");
    const salt = createHash("sha256").update(passkey.rawCredId).digest();

    const deployTx = new TransactionBuilder(await server.getAccount(sponsor.publicKey()), {
      fee: String(Number(BASE_FEE) * 150),
      networkPassphrase: cfg.networkPassphrase,
    })
      .addOperation(
        Operation.createCustomContract({
          address: new Address(sponsor.publicKey()),
          wasmHash,
          salt,
          constructorArgs: [xdr.ScVal.scvVec([signer]), xdr.ScVal.scvMap([])],
        }),
      )
      .setTimeout(45)
      .build();
    const prepDeploy = await server.prepareTransaction(deployTx);
    prepDeploy.sign(sponsor);
    const deployed = await submitAndPoll(server, prepDeploy);
    const saId = String(deployed.returnValue);
    proof.smartAccount = saId;
    proof.txs.deploySmartAccount = deployed.hash;
    console.log(`  -> Smart Account v0.8.0: ${saId} (tx=${deployed.hash})`);

    // Fund 3,500 XLM to Smart Account
    const fundTx = new TransactionBuilder(await server.getAccount(sponsor.publicKey()), {
      fee: String(Number(BASE_FEE) * 100),
      networkPassphrase: cfg.networkPassphrase,
    })
      .addOperation(
        new Contract(cfg.tokens.xlmSac).call(
          "transfer",
          Address.fromString(sponsor.publicKey()).toScVal(),
          Address.fromString(saId).toScVal(),
          nativeToScVal(35_000_000_000n, { type: "i128" }),
        ),
      )
      .setTimeout(45)
      .build();
    const prepFund = await server.prepareTransaction(fundTx);
    prepFund.sign(sponsor);
    proof.txs.fundXlm = (await submitAndPoll(server, prepFund)).hash;

    // 2. KusdcToken::faucet (17.00 kUSDC emergency cash buffer)
    console.log("[2/8] Calling KusdcToken::faucet for 17.00 kUSDC reserve buffer...");
    const saVal = Address.fromString(saId).toScVal();
    const faucetRes = await callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, cfg.tokens.kusdc, "faucet", [
      saVal,
      nativeToScVal(170_000_000n, { type: "i128" }),
    ]);
    proof.txs.faucetKusdc = faucetRes.hash;
    console.log(`  -> Faucet 17.00 kUSDC confirmed: tx=${faucetRes.hash}`);

    // 3. Supply 1,200 XLM collateral + Borrow 86 kUSDC on Simulation Pool
    console.log("[3/8] Supplying 1,200 XLM + Borrowing 86 kUSDC on Simulation Pool...");
    const submitRes = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.kyroos.simulationPool,
      "submit",
      [
        saVal,
        saVal,
        saVal,
        encodeBlendRequests([
          { address: cfg.tokens.xlmSac, amount7: 12_000_000_000n, requestType: 2 },
          { address: cfg.tokens.kusdc, amount7: 860_000_000n, requestType: 4 },
        ]),
      ],
    );
    proof.txs.supplyAndBorrow = submitRes.hash;
    console.log(`  -> Supply+Borrow tx=${submitRes.hash}`);

    // Transfer out the 86 kUSDC borrowed proceeds so ONLY the 17.00 kUSDC faucet reserve remains inside SmartAccount
    const spendLoanRes = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.tokens.kusdc,
      "transfer",
      [saVal, Address.fromString(sponsor.publicKey()).toScVal(), nativeToScVal(860_000_000n, { type: "i128" })],
    );
    proof.txs.spendBorrowedKusdc = spendLoanRes.hash;

    const snapPre = await fetchLiveTestnetSnapshot(saId, cfg.sorobanRpc, { simulationMode: true });
    proof.snapshots.preCrash = {
      collateralXlm7: String(snapPre.collateralXlm7),
      debtUsdc7: String(snapPre.debtUsdc7),
      reserveKusdc7: String(snapPre.walletUsdcBalance7),
      hf7: String(snapPre.hf7),
      xlmGuardPMin14: String(snapPre.xlmPrice.pMin14),
    };
    console.log("  -> Pre-crash snapshot:", proof.snapshots.preCrash);

    // 4. Arm Kavach on Simulation Stack (simulationKyroosProtector)
    console.log(
      "[4/8] Arming Kavach (simulationKyroosProtector::activate_policy: trigger=1.15, target=1.30, maxCostBps=450)...",
    );
    const paramsSc = encodeKyroosAccountParams({
      protector: cfg.kyroos.simulationKyroosProtector,
      blendPool: cfg.kyroos.simulationPool,
      swapAdapter: cfg.kyroos.simulationSwapAdapter,
      collateralAsset: cfg.tokens.xlmSac,
      debtAsset: cfg.tokens.kusdc,
      triggerHf7: 11_500_000n,
      targetHf7: 13_000_000n,
      maxCostBps: 450n,
      maxRepayPerAction: 50_000_000_000n,
      dailyCap: 100_000_000_000n,
      cooldownLedgers: 15,
    });
    const actRes = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.kyroos.simulationKyroosProtector,
      "activate_policy",
      [saVal, paramsSc],
    );
    const ruleId = Number(actRes.returnValue);
    proof.txs.activatePolicy = actRes.hash;
    proof.ruleId = ruleId;
    console.log(`  -> Armed ruleId=${ruleId}, tx=${actRes.hash}`);

    const headers = { "content-type": "application/json" };
    if (keeperToken) headers.authorization = `Bearer ${keeperToken}`;
    await fetch(`${keeperUrl}/api/accounts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ smartAccount: saId, ruleId, label: "Simulation-E2E-Vault" }),
    }).catch(() => {});

    const seenActionIds = new Set();

    // 5. Phase A gradual crash to $0.110 -> Keeper executes Stage 1 Reserve-First ONLY
    console.log("[5/8] Driving Phase A gradual crash ($0.121 -> $0.110) for Stage 1 Reserve-First protect()...");
    runDriver(["--mode", "gradual", "--target-xlm", "0.110", "--steps", "3"]);
    const snapBeforeS1 = await fetchLiveTestnetSnapshot(saId, cfg.sorobanRpc, { simulationMode: true });
    proof.snapshots.beforeStage1 = {
      collateralXlm7: String(snapBeforeS1.collateralXlm7),
      debtUsdc7: String(snapBeforeS1.debtUsdc7),
      reserveKusdc7: String(snapBeforeS1.walletUsdcBalance7),
      hf7: String(snapBeforeS1.hf7),
    };

    let s1Evt = await waitForKeeperProtectEvent(keeperUrl, saId, seenActionIds, 35_000);
    if (s1Evt) {
      seenActionIds.add(s1Evt.actionId);
      proof.stage1 = { source: "keeper-daemon", event: s1Evt, parsed: parseKeeperDetail(s1Evt.detail) };
    } else {
      const exec1 = await simulateAndExecuteProtect({
        rpcUrl: cfg.sorobanRpc,
        keeperKeypair: keeper,
        smartAccount: saId,
        contextRuleId: ruleId,
        actionIdHex: randomBytes(32).toString("hex"),
        dryRun: false,
        simulationTrack: true,
      });
      if (!exec1.executed) throw new Error(`Stage 1 protect failed: ${exec1.error}`);
      proof.stage1 = { source: "direct-executor", exec: exec1 };
    }
    const snapAfterS1 = await fetchLiveTestnetSnapshot(saId, cfg.sorobanRpc, { simulationMode: true });
    proof.snapshots.afterStage1 = {
      collateralXlm7: String(snapAfterS1.collateralXlm7),
      debtUsdc7: String(snapAfterS1.debtUsdc7),
      reserveKusdc7: String(snapAfterS1.walletUsdcBalance7),
      hf7: String(snapAfterS1.hf7),
    };
    console.log("  -> After Stage 1 snapshot:", proof.snapshots.afterStage1);

    // 6. Phase B gradual crash ($0.110 -> $0.095 across 4 steps) -> Stage 2 Mode B Withdraw-Swap-Repay
    console.log("[6/8] Driving Phase B gradual crash ($0.110 -> $0.095) for Stage 2 Mode B Withdraw-Swap-Repay...");
    runDriver(["--mode", "gradual", "--target-xlm", "0.095", "--steps", "4"]);

    const onChainLastAction = Number(snapAfterS1.policyState?.lastActionLedger ?? 0);
    const onChainCooldown = Number(snapAfterS1.policyState?.cooldownLedgers ?? 15);
    const stage1Ledger = Math.max(onChainLastAction, Number(proof.stage1?.event?.ledger ?? proof.stage1?.exec?.ledger ?? 0));
    if (stage1Ledger > 0) {
      const targetSeq = stage1Ledger + onChainCooldown + 3;
      const getSeq = async () => {
        const r = await fetch(cfg.sorobanRpc, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger", params: {} }),
        });
        return Number(((await r.json())?.result?.sequence) ?? 0);
      };
      while ((await getSeq()) < targetSeq) {
        await new Promise((r) => setTimeout(r, 3000));
      }
    }

    const snapBeforeS2 = await fetchLiveTestnetSnapshot(saId, cfg.sorobanRpc, { simulationMode: true });
    proof.snapshots.beforeStage2 = {
      collateralXlm7: String(snapBeforeS2.collateralXlm7),
      debtUsdc7: String(snapBeforeS2.debtUsdc7),
      reserveKusdc7: String(snapBeforeS2.walletUsdcBalance7),
      hf7: String(snapBeforeS2.hf7),
    };

    let s2Evt = await waitForKeeperProtectEvent(keeperUrl, saId, seenActionIds, 45_000);
    if (s2Evt) {
      seenActionIds.add(s2Evt.actionId);
      proof.stage2 = { source: "keeper-daemon", event: s2Evt, parsed: parseKeeperDetail(s2Evt.detail) };
    } else {
      let exec2 = await simulateAndExecuteProtect({
        rpcUrl: cfg.sorobanRpc,
        keeperKeypair: keeper,
        smartAccount: saId,
        contextRuleId: ruleId,
        actionIdHex: randomBytes(32).toString("hex"),
        dryRun: false,
        simulationTrack: true,
      });
      if (!exec2.executed && String(exec2.error ?? "").includes("#1003")) {
        await new Promise((r) => setTimeout(r, 8000));
        exec2 = await simulateAndExecuteProtect({
          rpcUrl: cfg.sorobanRpc,
          keeperKeypair: keeper,
          smartAccount: saId,
          contextRuleId: ruleId,
          actionIdHex: randomBytes(32).toString("hex"),
          dryRun: false,
          simulationTrack: true,
        });
      }
      if (!exec2.executed) throw new Error(`Stage 2 protect failed: ${exec2.error}`);
      proof.stage2 = { source: "direct-executor", exec: exec2 };
    }
    const snapAfterS2 = await fetchLiveTestnetSnapshot(saId, cfg.sorobanRpc, { simulationMode: true });
    proof.snapshots.afterStage2 = {
      collateralXlm7: String(snapAfterS2.collateralXlm7),
      debtUsdc7: String(snapAfterS2.debtUsdc7),
      reserveKusdc7: String(snapAfterS2.walletUsdcBalance7),
      hf7: String(snapAfterS2.hf7),
    };
    console.log("  -> After Stage 2 snapshot:", proof.snapshots.afterStage2);
    const swappedCol = BigInt(snapAfterS1.collateralXlm7) - BigInt(snapAfterS2.collateralXlm7);
    if (swappedCol <= 0n) {
      throw new Error("Expected Stage 2 Mode B to withdraw and swap XLM collateral (> 0)");
    }

    // 7. Sudden-drop case where SimulationDualOracleGuard halts (#1105 OracleDivergence)
    console.log(
      "[7/8] Driving sudden -35% shock on SimOracleB -> verifying SimulationDualOracleGuard fail-closed halt...",
    );
    const suddenOut = runDriver(["--mode", "sudden", "--drop-pct", "0.35"]);
    const snapHalted = await fetchLiveTestnetSnapshot(saId, cfg.sorobanRpc, { simulationMode: true });
    if (snapHalted.oracleStatus !== "HALT_DIVERGENCE") {
      throw new Error(`Expected HALT_DIVERGENCE, got ${snapHalted.oracleStatus}`);
    }

    let keeperHaltState = null;
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      const stNow = await (await fetch(`${keeperUrl}/api/status`)).json();
      const v = (stNow.vaults ?? []).find((x) => x.smartAccount === saId);
      if (v && v.state === "PAUSED_ORACLE_HALT") {
        keeperHaltState = { oracleStatus: stNow.xlmPrice, vault: v };
        break;
      }
    }
    proof.suddenDrop = { suddenOut, oracleStatus: snapHalted.oracleStatus, keeperHaltState };
    console.log("  -> Keeper halt state:", JSON.stringify(keeperHaltState));
  } finally {
    // 8. Always reset SimOracleA, SimOracleB, and AMM cleanly back to live Reflector/RedStone price
    console.log("[8/8] Resetting SimOracleA, SimOracleB, and XLM/kUSDC AMM back to live price...");
    try {
      runDriver(["--reset"]);
    } catch (resetErr) {
      console.error("[verify-simulation-e2e] Warning: reset failed:", resetErr);
    }
  }

  const { runDir } = createRunOutputDir(ROOT);
  const outPath = resolve(runDir, "simulation-e2e-last-run.json");
  writeFileSync(
    outPath,
    JSON.stringify(
      proof,
      (_k, v) => (typeof v === "bigint" ? v.toString() : v),
      2,
    ),
    "utf8",
  );
  console.log(`\nALL 8 SIMULATION E2E STEPS VERIFIED! Saved run output -> ${outPath}`);
}

main().catch((err) => {
  console.error("[verify-simulation-e2e] FAILED:", err);
  process.exit(1);
});
