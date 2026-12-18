import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const ROOT = process.cwd();
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const { Address, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } =
  require("@stellar/stellar-sdk");

import {
  buildWebAuthnKeyData,
  computeAuthDigestV08,
  computeHealthFactor7,
  derToCompactLowS,
  encodeAuthPayloadV08,
  encodeBlendRequests,
  encodeKyroosAccountParams,
  encodeSignerExternal,
  fetchLiveTestnetSnapshot,
  formatFixed7,
  fundViaFriendbot,
  getTestnetConfig,
  packWebAuthnSigData,
  submitAndPoll,
  toBase64Url,
} from "../packages/sdk/dist/index.js";
import { loadKeeperKeypair, simulateAndExecuteProtect } from "../apps/keeper/dist/index.js";

function loadSecretFromEnv(varName) {
  let secret = process.env[varName]?.trim() ?? "";
  if (!secret && existsSync(resolve(ROOT, ".env"))) {
    const txt = readFileSync(resolve(ROOT, ".env"), "utf8");
    const m = txt.match(new RegExp(`^${varName}=(.+)$`, "m"));
    if (m?.[1]?.trim()) secret = m[1].trim().replace(/^["']|["']$/g, "");
  }
  return secret ? Keypair.fromSecret(secret) : null;
}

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
      return {
        signature64: derToCompactLowS(new Uint8Array(derSig)),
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

function computePoolOracleHf7(snap) {
  if (!snap || snap.debtUsdc7 <= 0n || !snap.blendPoolOracleXlm14 || snap.blendPoolOracleXlm14 <= 0n) return null;
  const pDebt14 = snap.blendPoolOracleUsdc14 && snap.blendPoolOracleUsdc14 > 0n
    ? snap.blendPoolOracleUsdc14
    : 100_000_000_000_000n;
  return computeHealthFactor7(
    snap.collateralXlm7,
    snap.blendPoolOracleXlm14,
    snap.xlmReserve.cFactor7,
    snap.debtUsdc7,
    pDebt14,
    snap.usdcReserve.lFactor7,
  );
}

function expertTx(hash) {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

async function fetchSnapshotWithRetry(saId) {
  for (let i = 1; i <= 5; i += 1) {
    try {
      return await fetchLiveTestnetSnapshot(saId);
    } catch (err) {
      if (i === 5) throw err;
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

async function main() {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(cfg.sorobanRpc);
  const sponsor = loadSecretFromEnv("TEST_USER_SECRET") ?? Keypair.random();
  const keeper = loadKeeperKeypair() ?? sponsor;
  const proof = {
    poolId: cfg.blendV2.pool,
    note: "Demonstrates Kyroos guard + Stage 1 Reserve-First execution on real Blend Testnet pool CCEBVD using a Trigger-test setup (pool mockOracle is skewed vs guard price); NOT a live XLM price crash.",
    sponsor: sponsor.publicKey(),
    txs: {},
    before: {},
    after: {},
  };

  console.log(`[1/5] Ensuring sponsor (${sponsor.publicKey()}) funded & deploying OZ v0.8.0 Smart Account...`);
  const hRes = await fetch(`${cfg.horizon}/accounts/${sponsor.publicKey()}`);
  if (!hRes.ok) {
    await fundViaFriendbot(sponsor.publicKey());
  }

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
  proof.txs.deploySmartAccount = { hash: deployed.hash, url: expertTx(deployed.hash) };
  console.log(`  -> SA=${saId} tx=${deployed.hash}`);

  // Fund Smart Account with 3,000 XLM
  const fundTx = new TransactionBuilder(await server.getAccount(sponsor.publicKey()), {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      new Contract(cfg.tokens.xlmSac).call(
        "transfer",
        Address.fromString(sponsor.publicKey()).toScVal(),
        Address.fromString(saId).toScVal(),
        nativeToScVal(30_000_000_000n, { type: "i128" }),
      ),
    )
    .setTimeout(45)
    .build();
  const prepFund = await server.prepareTransaction(fundTx);
  prepFund.sign(sponsor);
  const funded = await submitAndPoll(server, prepFund);
  proof.txs.fundSmartAccount = { hash: funded.hash, url: expertTx(funded.hash) };
  console.log(`  -> Funded 3,000 XLM tx=${funded.hash}`);

  console.log("[2/5] Supplying 2,500 XLM + Borrowing 210 Blend USDC on real Blend pool CCEBVD...");
  const saVal = Address.fromString(saId).toScVal();
  const blendRes = await callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, cfg.blendV2.pool, "submit", [
    saVal,
    saVal,
    saVal,
    encodeBlendRequests([
      { address: cfg.tokens.xlmSac, amount7: 25_000_000_000n, requestType: 2 },
      { address: cfg.tokens.blendUsdc, amount7: 2_100_000_000n, requestType: 4 },
    ]),
  ]);
  proof.txs.supplyAndBorrow = { hash: blendRes.hash, url: expertTx(blendRes.hash) };
  console.log(`  -> Supply+Borrow tx=${blendRes.hash}`);

  const beforeSnap = await fetchSnapshotWithRetry(saId);
  const poolHfBefore7 = computePoolOracleHf7(beforeSnap);
  proof.before = {
    collateralXlm: formatFixed7(beforeSnap.collateralXlm7, 2),
    debtUsdc: formatFixed7(beforeSnap.debtUsdc7, 2),
    reserveUsdc: formatFixed7(beforeSnap.walletUsdcBalance7, 2),
    guardXlmUsd: beforeSnap.xlmPrice.pMin14 ? (Number(beforeSnap.xlmPrice.pMin14) / 1e14).toFixed(4) : null,
    poolOracleXlmUsd: beforeSnap.blendPoolOracleXlm14 ? (Number(beforeSnap.blendPoolOracleXlm14) / 1e14).toFixed(4) : null,
    guardHf: beforeSnap.hf7 ? formatFixed7(beforeSnap.hf7, 4) : null,
    poolOracleHf: poolHfBefore7 ? formatFixed7(poolHfBefore7, 4) : null,
  };
  console.log("  -> BEFORE protect:", proof.before);

  console.log("[3/5] Arming KyroosPolicy (Trigger-test setup: trigger=1.35, target=1.65)...");
  const paramsSc = encodeKyroosAccountParams({
    protector: cfg.kyroos.kyroosProtector,
    blendPool: cfg.blendV2.pool,
    swapAdapter: cfg.kyroos.swapAdapter,
    collateralAsset: cfg.tokens.xlmSac,
    debtAsset: cfg.tokens.blendUsdc,
    triggerHf7: 13_500_000n, // 1.35 trigger: guard sees position (~1.19) below trigger
    targetHf7: 16_500_000n,  // 1.65 target
    maxCostBps: 200n,
    maxRepayPerAction: 50_000_000_000n,
    dailyCap: 100_000_000_000n,
    cooldownLedgers: 12,
  });
  const actRes = await callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, cfg.kyroos.kyroosProtector, "activate_policy", [
    saVal,
    paramsSc,
  ]);
  const ruleId = Number(actRes.returnValue);
  proof.ruleId = ruleId;
  proof.txs.armPolicy = { hash: actRes.hash, url: expertTx(actRes.hash) };
  console.log(`  -> Armed rule_id=${ruleId} tx=${actRes.hash}`);

  console.log("[4/5] Running single Stage 1 protect() execution (execution enabled ONLY for this scripted call)...");
  const protRes = await simulateAndExecuteProtect({
    rpcUrl: cfg.sorobanRpc,
    keeperKeypair: keeper,
    smartAccount: saId,
    contextRuleId: ruleId,
    actionIdHex: randomBytes(32).toString("hex"),
    dryRun: false,
  });
  if (!protRes.executed || !protRes.txHash) {
    throw new Error(`Stage 1 protect did not execute: ${protRes.error ?? JSON.stringify(protRes)}`);
  }
  proof.txs.stage1Protect = { hash: protRes.txHash, url: expertTx(protRes.txHash) };
  proof.resources = protRes.resources ?? null;
  console.log(`  -> Stage 1 protect confirmed! tx=${protRes.txHash}`);

  const afterSnap = await fetchSnapshotWithRetry(saId);
  const poolHfAfter7 = computePoolOracleHf7(afterSnap);
  proof.after = {
    collateralXlm: formatFixed7(afterSnap.collateralXlm7, 2),
    debtUsdc: formatFixed7(afterSnap.debtUsdc7, 2),
    reserveUsdc: formatFixed7(afterSnap.walletUsdcBalance7, 2),
    guardHf: afterSnap.hf7 ? formatFixed7(afterSnap.hf7, 4) : null,
    poolOracleHf: poolHfAfter7 ? formatFixed7(poolHfAfter7, 4) : null,
  };
  console.log("[5/5] AFTER protect:", proof.after);

  if (!afterSnap.hf7 || !beforeSnap.hf7 || afterSnap.hf7 <= beforeSnap.hf7) {
    throw new Error("Expected guard HF to increase after Stage 1 protect");
  }

  writeFileSync(resolve(ROOT, "docs/real-pool-stage1-last-run.json"), JSON.stringify(proof, null, 2), "utf8");
  console.log("Saved real-pool Stage 1 proof -> docs/real-pool-stage1-last-run.json");
}

main().catch((e) => {
  console.error("[verify-real-pool-stage1] FAILED:", e);
  process.exit(1);
});
