import { pathToFileURL } from "node:url";
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  assertTestnetOnly,
  createRunOutputDir,
  enforceRunCapsAndFloor,
  findLatestRunFile,
  loadMergedEnv,
  readSpendCaps,
} from "./_testnet-safety.mjs";

const ROOT = process.cwd();
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const { Account, scValToNative, Address, Asset, BASE_FEE, Contract, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, nativeToScVal, rpc, xdr } =
  require("@stellar/stellar-sdk");

import {
  buildWebAuthnKeyData,
  computeAuthDigestV08,
  computeHealthFactor7,
  derToCompactLowS,
  encodeAuthPayloadV08,
  encodeBlendRequests, encodeSep40StellarAsset, normalizePrice,
  encodeKyroosAccountParams,
  encodeSignerExternal,
  fetchLiveTestnetSnapshot,
  fetchTokenBalancesAll7,
  formatFixed7,
  getTestnetConfig,
  packWebAuthnSigData,
  submitAndPoll,
  toBase64Url,
} from "../packages/sdk/dist/index.js";
import { simulateAndExecuteProtect } from "../apps/keeper/dist/index.js";

function keypairFromMergedEnv(env, varName) {
  const secret = env[varName]?.trim() ?? "";
  return secret ? Keypair.fromSecret(secret) : null;
}

export function makeVirtualWebAuthnPasskey(saved) {
  const { publicKey, privateKey } = saved ?? generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pubKey65 = new Uint8Array(spki.subarray(spki.length - 65));
  const rawCredId = saved?.rawCredId ?? randomBytes(32);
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

export async function callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, contractId, method, args, submit) {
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
  const preparedRaw = await server.prepareTransaction(txFresh);
  // Pad Soroban resource bounds slightly so volatile DeFi state updates (like Blend reserve accrual) never trip ResourceLimitExceeded
  const rawSd = preparedRaw.toEnvelope().v1().tx().ext().sorobanData();
  const rawRes = rawSd.resources();
  const paddedSd = new SorobanDataBuilder(rawSd.toXDR())
    .setResources(
      rawRes.instructions() + 2_000_000,
      rawRes.diskReadBytes() + 2048,
      rawRes.writeBytes() + 2048,
    )
    .setResourceFee(BigInt(rawSd.resourceFee().toString()) + 200_000n)
    .build();
  const prepared = TransactionBuilder.cloneFrom(preparedRaw, {
    fee: String(BigInt(preparedRaw.fee) + 200_000n),
    sorobanData: paddedSd,
  }).build();
  if (submit) return submit(prepared,sponsor);
  prepared.sign(sponsor);
  return submitAndPoll(server, prepared);
}

// Read only the external pool for disclosure, never for sizing or triggering.
async function poolDiagnostics(server, cfg, snap) {
  const external = JSON.parse(readFileSync(resolve(ROOT,"packages/math-vectors/networks.json"),"utf8")).testnet;
  const contract = new Contract(external.blendV2.mockOracle);
  const read = async (method,...args) => {
    const source = new Account(cfg.kyroos.keeperPublicKey,"0");
    const tx = new TransactionBuilder(source,{fee:BASE_FEE,networkPassphrase:cfg.networkPassphrase})
      .addOperation(contract.call(method,...args)).setTimeout(30).build();
    const res = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(res) || !res.result) return null;
    return scValToNative(res.result.retval);
  };
  const decimals = await read("decimals");
  const quote = async token => {
    const quote = await read("lastprice",encodeSep40StellarAsset(token));
    return quote?.price && decimals != null ? normalizePrice(quote.price,decimals) : null;
  };
  const [xlm,usdc] = await Promise.all([quote(cfg.tokens.xlmSac),quote(cfg.tokens.blendUsdc)]);
  return {xlm, hf: computePoolOracleHf7({...snap,blendPoolOracleXlm14:xlm,blendPoolOracleUsdc14:usdc})};
}

function computePoolOracleHf7(snap) {
  if (!snap || snap.debtUsdc7 <= 0n || !snap.blendPoolOracleXlm14 || snap.blendPoolOracleXlm14 <= 0n) return null;
  const pDebt14 = snap.blendPoolOracleUsdc14;
  if (!pDebt14 || pDebt14 <= 0n) return null;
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

export async function sendTokenTransfer(server, cfg, signer, tokenId, fromPub, toAddr, amount7, submit) {
  const tx = new TransactionBuilder(await server.getAccount(signer.publicKey()), {
    fee: String(Number(BASE_FEE) * 150),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      new Contract(tokenId).call(
        "transfer",
        Address.fromString(fromPub).toScVal(),
        Address.fromString(toAddr).toScVal(),
        nativeToScVal(amount7, { type: "i128" }),
      ),
    )
    .setTimeout(60)
    .build();
  const prep = await server.prepareTransaction(tx);
  if (submit) return submit(prep,signer);
  prep.sign(signer);
  return submitAndPoll(server, prep);
}

export async function cleanupSmartAccount({ server, cfg, sponsor, dustHelper, saId, passkey, submitFor }) {
  const cleanupTxs = {};
  const saVal = Address.fromString(saId).toScVal();

  // 1. Repay any Blend USDC debt on CCEBVD...
  let snap = await fetchSnapshotWithRetry(saId);
  if (snap.debtUsdc7 > 0n) {
    // Allow small buffer (up to 0.50 USDC) for per-second accrued Blend interest
    const repayBuffer = 50_000n;
    const needed = snap.debtUsdc7 + repayBuffer;
    const saBals = await fetchTokenBalancesAll7(saId, cfg.sorobanRpc);
    if (saBals.usdc7 < needed) {
      const shortfall = needed - saBals.usdc7;
      if (shortfall > 5_000_000n) {
        throw new Error(
          `Cleanup shortfall ${formatFixed7(shortfall, 4)} USDC exceeds 0.50 USDC interest tolerance`,
        );
      }
      if (!dustHelper) {
        throw new Error("Need DEMO_USER_SECRET or sponsor Blend USDC to cover accrued Blend interest dust");
      }
      const topup = await sendTokenTransfer(
        server,
        cfg,
        dustHelper,
        cfg.tokens.blendUsdc,
        dustHelper.publicKey(),
        saId,
        shortfall,
        submitFor?.("cleanup-interest"),
      );
      cleanupTxs.usdcInterestDustTopup = { hash: topup.hash, url: expertTx(topup.hash) };
    }
    const repayRes = await callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, cfg.blendV2.pool, "submit", [
      saVal,
      saVal,
      saVal,
      encodeBlendRequests([{ address: cfg.tokens.blendUsdc, amount7: needed, requestType: 5 }]),
    ],submitFor?.("cleanup-repay"));
    cleanupTxs.repayDebt = { hash: repayRes.hash, url: expertTx(repayRes.hash) };
    snap = await fetchSnapshotWithRetry(saId);
  }

  // 2. Withdraw all XLM collateral back to Smart Account (+0.05 XLM headroom; Blend caps to 100% of bTokens)
  if (snap.collateralXlm7 > 0n) {
    const withdrawRes = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.blendV2.pool,
      "submit",
      [
        saVal,
        saVal,
        saVal,
        encodeBlendRequests([
          { address: cfg.tokens.xlmSac, amount7: snap.collateralXlm7 + 500_000n, requestType: 3 },
        ]),
      ],
      submitFor?.("cleanup-withdraw"),
    );
    cleanupTxs.withdrawCollateral = { hash: withdrawRes.hash, url: expertTx(withdrawRes.hash) };
  }

  // 3. Return residual Blend USDC dust to dustHelper (if any) and sweep remaining XLM back to sponsor
  const postBals = await fetchTokenBalancesAll7(saId, cfg.sorobanRpc);
  if (postBals.usdc7 > 0n && dustHelper) {
    const retUsdc = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.tokens.blendUsdc,
      "transfer",
      [saVal, Address.fromString(dustHelper.publicKey()).toScVal(), nativeToScVal(postBals.usdc7, { type: "i128" })],
      submitFor?.("cleanup-usdc"),
    );
    cleanupTxs.returnResidualUsdc = { hash: retUsdc.hash, url: expertTx(retUsdc.hash) };
  }
  if (postBals.xlm7 > 0n) {
    const sweepAmt = postBals.xlm7;
    const sweepRes = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.tokens.xlmSac,
      "transfer",
      [saVal, Address.fromString(sponsor.publicKey()).toScVal(), nativeToScVal(sweepAmt, { type: "i128" })],
      submitFor?.("cleanup-xlm"),
    );
    cleanupTxs.sweepXlm = { hash: sweepRes.hash, url: expertTx(sweepRes.hash), amountXlm: formatFixed7(sweepAmt, 4) };
  }

  const finalSnap = await fetchSnapshotWithRetry(saId);
  const finalBals = await fetchTokenBalancesAll7(saId, cfg.sorobanRpc);
  if (finalSnap.debtUsdc7 > 0n || finalSnap.collateralXlm7 > 0n || finalBals.usdc7 !== 0n || finalBals.xlm7 !== 0n) {
    throw new Error(
      `Cleanup incomplete on ${saId}: debtUsdc7=${finalSnap.debtUsdc7} collateralXlm7=${finalSnap.collateralXlm7}`,
    );
  }
  return {
    cleanedUp: true,
    cleanupTxs,
    residualSmartAccount: {
      collateralXlm: formatFixed7(finalSnap.collateralXlm7, 4),
      debtUsdc: formatFixed7(finalSnap.debtUsdc7, 4),
      xlm: formatFixed7(finalBals.xlm7, 4),
      usdc: formatFixed7(finalBals.usdc7, 4),
    },
  };
}

async function verifyLastRunCleanup(cfg) {
  const latestPath = findLatestRunFile(ROOT, "real-pool-stage1-last-run.json");
  if (!latestPath) {
    console.log("[cleanup] No prior real-pool-stage1-last-run.json under docs/runs/; nothing open to verify.");
    return;
  }
  const prev = JSON.parse(readFileSync(latestPath, "utf8"));
  if (!prev.smartAccount) {
    console.log(`[cleanup] Prior run ${latestPath} has no smartAccount; skipping.`);
    return;
  }
  const snap = await fetchSnapshotWithRetry(prev.smartAccount);
  const bals = await fetchTokenBalancesAll7(prev.smartAccount, cfg.sorobanRpc);
  console.log(
    `[cleanup] Latest run ${prev.smartAccount}: debt=${formatFixed7(snap.debtUsdc7, 4)} USDC, collateral=${formatFixed7(snap.collateralXlm7, 4)} XLM, saXlm=${formatFixed7(bals.xlm7, 4)} XLM`,
  );
  if (snap.debtUsdc7 > 0n || snap.collateralXlm7 > 0n) {
    throw new Error(
      `Unclosed real-pool position on ${prev.smartAccount}: debt=${snap.debtUsdc7} collateral=${snap.collateralXlm7}`,
    );
  }
  console.log("[cleanup] Confirmed last real-pool Smart Account has 0 debt & 0 collateral.");
}

async function main() {
  const env = loadMergedEnv(ROOT);
  const cfg = getTestnetConfig();
  assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: cfg.sorobanRpc, env });

  if (process.argv.includes("--cleanup")) {
    await verifyLastRunCleanup(cfg);
    return;
  }

  const caps = readSpendCaps(env);
  const server = new rpc.Server(cfg.sorobanRpc);
  const sponsor = keypairFromMergedEnv(env, "TEST_USER_SECRET");
  const dustHelper = keypairFromMergedEnv(env, "DEMO_USER_SECRET");
  const keeper = keypairFromMergedEnv(env, "KEEPER_SECRET");
  if (!sponsor || !keeper || !dustHelper || env.KEEPER_EXECUTE !== "false")
    throw new Error("Existing Testnet signers and a disabled keeper are required");
  if ((await server.getNetwork()).passphrase !== cfg.networkPassphrase) throw new Error("Network mismatch");
  const release = JSON.parse(readFileSync(resolve(ROOT,"docs/market-release.json"),"utf8"));
  if (release.addresses.KyroosProtector !== cfg.kyroos.kyroosProtector ||
      release.addresses.DualOracleGuard !== cfg.kyroos.dualOracleGuard)
    throw new Error("Market deployment has not been verified");
  const initial = await fetchSnapshotWithRetry(null);
  if (initial.oracleStatus !== "OK" || initial.poolStatus !== 0) throw new Error("No active market or valid guard");
  const interest = await fetchTokenBalancesAll7(dustHelper.publicKey(), cfg.sorobanRpc);
  if (interest.usdc7 < 5_000_000n) throw new Error("Insufficient existing USDC for interest");
  const beforeSponsorBals = await fetchTokenBalancesAll7(sponsor.publicKey(), cfg.sorobanRpc);
  const beforeSponsorXlmNum = Number(beforeSponsorBals.xlm7) / 1e7;

  const fundXlmAmt = 2600;
  const collateralXlm7 = 25_000_000_000n;
  // Target HF 1.19 at the observed market prices, bounded by the original proof cap.
  const xlm = initial.xlmPrice.pMin14;
  const usdc = initial.usdcPrice.pMax14;
  if (!xlm || !usdc) throw new Error("Both market prices required");
  const projected = collateralXlm7 * xlm * initial.xlmReserve.cFactor7 * initial.usdcReserve.lFactor7 /
    (usdc * 11_900_000n * 10_000_000n);
  const borrowUsdc7 = projected < 2_100_000_000n ? projected : 2_100_000_000n;
  const borrowUsdcAmt = Number((borrowUsdc7+9_999_999n)/10_000_000n);
  const expected = computeHealthFactor7(collateralXlm7,xlm,initial.xlmReserve.cFactor7,
    borrowUsdc7,usdc,initial.usdcReserve.lFactor7);
  if (expected < 11_000_000n || expected >= 13_500_000n) throw new Error("Outside trigger test window");

  enforceRunCapsAndFloor({
    xlmFundAmt: fundXlmAmt,
    usdcBorrowAmt: borrowUsdcAmt,
    sponsorXlmBalance: beforeSponsorXlmNum,
    caps,
  });

  const proof = {
    startedAt: new Date().toISOString(),
    poolId: cfg.blendV2.pool,
    note: "Demonstrates Kyroos guard + Stage 1 Reserve-First execution on real Blend Testnet pool CCEBVD using a Trigger-test setup (pool mockOracle is skewed vs guard price); NOT a live XLM price crash. Automatically cleans up borrowed USDC, withdraws XLM collateral, and sweeps unspent XLM back to sponsor.",
    sponsor: sponsor.publicKey(),
    caps,
    rule: {trigger:"1.35", target:"1.65", repaymentCap:formatFixed7(borrowUsdc7,7)},
    contracts:release.addresses,
    balancesBefore: {
      sponsorXlm: formatFixed7(beforeSponsorBals.xlm7, 4),
      sponsorUsdc: formatFixed7(beforeSponsorBals.usdc7, 4),
    },
    txs: {},
    before: {},
    after: {},
    cleanup: null,
    balancesAfter: null,
  };

  let saId = null;
  let passkey = null;
  let runErr = null;

  try {
    console.log(`[1/6] Deploying OZ v0.8.0 Smart Account sponsored by ${sponsor.publicKey()}...`);
    passkey = makeVirtualWebAuthnPasskey();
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
    saId = String(deployed.returnValue);
    proof.smartAccount = saId;
    proof.txs.deploySmartAccount = { hash: deployed.hash, url: expertTx(deployed.hash) };
    console.log(`  -> SA=${saId} tx=${deployed.hash}`);

    // Fund Smart Account with capped XLM amount
    const funded = await sendTokenTransfer(
      server,
      cfg,
      sponsor,
      cfg.tokens.xlmSac,
      sponsor.publicKey(),
      saId,
      BigInt(fundXlmAmt) * 10_000_000n,
    );
    proof.txs.fundSmartAccount = { hash: funded.hash, url: expertTx(funded.hash) };
    console.log(`  -> Funded ${fundXlmAmt} XLM tx=${funded.hash}`);

    console.log("[2/6] Supplying 2,500 XLM, borrowing",formatFixed7(borrowUsdc7,7),"Blend USDC");
    const saVal = Address.fromString(saId).toScVal();
    const blendRes = await callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, cfg.blendV2.pool, "submit", [
      saVal,
      saVal,
      saVal,
      encodeBlendRequests([
        { address: cfg.tokens.xlmSac, amount7: collateralXlm7, requestType: 2 },
        { address: cfg.tokens.blendUsdc, amount7: borrowUsdc7, requestType: 4 },
      ]),
    ]);
    proof.txs.supplyAndBorrow = { hash: blendRes.hash, url: expertTx(blendRes.hash) };
    console.log(`  -> Supply+Borrow tx=${blendRes.hash}`);

    const beforeSnap = await fetchSnapshotWithRetry(saId);
    const {hf:poolHfBefore7,xlm:poolXlm} = await poolDiagnostics(server,cfg,beforeSnap);
    proof.before = {
      collateralXlm: formatFixed7(beforeSnap.collateralXlm7, 2),
      debtUsdc: formatFixed7(beforeSnap.debtUsdc7, 2),
      reserveUsdc: formatFixed7(beforeSnap.walletUsdcBalance7, 2),
      guardXlmUsd: beforeSnap.xlmPrice.pMin14 ? (Number(beforeSnap.xlmPrice.pMin14) / 1e14).toFixed(4) : null,
      poolOracleXlmUsd: poolXlm
        ? (Number(poolXlm) / 1e14).toFixed(4)
        : null,
      guardHf: beforeSnap.hf7 ? formatFixed7(beforeSnap.hf7, 4) : null,
      poolOracleHf: poolHfBefore7 ? formatFixed7(poolHfBefore7, 4) : null,
    };
    console.log("  -> BEFORE protect:", proof.before);

    console.log("[3/6] Arming KyroosPolicy (Trigger-test setup: trigger=1.35, target=1.65)...");
    const paramsSc = encodeKyroosAccountParams({
      protector: cfg.kyroos.kyroosProtector,
      blendPool: cfg.blendV2.pool,
      swapAdapter: cfg.kyroos.swapAdapter,
      collateralAsset: cfg.tokens.xlmSac,
      debtAsset: cfg.tokens.blendUsdc,
      triggerHf7: 13_500_000n,
      targetHf7: 16_500_000n,
      maxCostBps: 200n,
      maxRepayPerAction: borrowUsdc7,
      dailyCap: borrowUsdc7,
      cooldownLedgers: 12,
    });
    const actRes = await callWithVirtualPasskey(
      server,
      sponsor,
      cfg,
      saId,
      passkey,
      cfg.kyroos.kyroosProtector,
      "activate_policy",
      [saVal, paramsSc],
    );
    const ruleId = Number(actRes.returnValue);
    proof.ruleId = ruleId;
    proof.txs.armPolicy = { hash: actRes.hash, url: expertTx(actRes.hash) };
    console.log(`  -> Armed rule_id=${ruleId} tx=${actRes.hash}`);

    console.log("[4/6] Running single Stage 1 protect() execution (execution enabled ONLY for this scripted call)...");
    if (beforeSnap.oracleStatus !== "OK" || !beforeSnap.hf7 || beforeSnap.hf7 >= 13_500_000n ||
        beforeSnap.walletUsdcBalance7 < borrowUsdc7) throw new Error("Stage 1 guard or reserve unavailable");
    let protRes;
    try {
      process.env.KEEPER_EXECUTE = "true";
      protRes = await simulateAndExecuteProtect({
        rpcUrl: cfg.sorobanRpc,
        keeperKeypair: keeper,
        smartAccount: saId,
        contextRuleId: ruleId,
        actionIdHex: randomBytes(32).toString("hex"),
        dryRun: false,
      });
    } finally {
      process.env.KEEPER_EXECUTE = "false";
    }
    if (!protRes.executed || !protRes.txHash) {
      throw new Error(`Stage 1 protect did not execute: ${protRes.error ?? JSON.stringify(protRes)}`);
    }
    proof.txs.stage1Protect = { hash: protRes.txHash, url: expertTx(protRes.txHash) };
    proof.resources = protRes.resources ?? null;
    if (protRes.result?.stage2_swapped_col !== 0n || protRes.result?.stage2_repaid !== 0n ||
        !(protRes.result?.stage1_repaid > 0n)) throw new Error("Unexpected protection outcome");
    console.log(`  -> Stage 1 protect confirmed! tx=${protRes.txHash}`);

    const afterSnap = await fetchSnapshotWithRetry(saId);
    const {hf:poolHfAfter7} = await poolDiagnostics(server,cfg,afterSnap);
    proof.after = {
      collateralXlm: formatFixed7(afterSnap.collateralXlm7, 2),
      debtUsdc: formatFixed7(afterSnap.debtUsdc7, 2),
      reserveUsdc: formatFixed7(afterSnap.walletUsdcBalance7, 2),
      guardHf: afterSnap.hf7 ? formatFixed7(afterSnap.hf7, 4) : null,
      poolOracleHf: poolHfAfter7 ? formatFixed7(poolHfAfter7, 4) : null,
    };
    console.log("[5/6] AFTER protect:", proof.after);

    if (!afterSnap.hf7 || !beforeSnap.hf7 || afterSnap.hf7 <= beforeSnap.hf7) {
      throw new Error("Expected guard HF to increase after Stage 1 protect");
    }
  } catch (err) {
    runErr = err;
  } finally {
    if (saId && passkey) {
      console.log("[6/6] Cleaning up real-pool position (repay USDC debt -> withdraw XLM -> sweep XLM to sponsor)...");
      try {
        proof.cleanup = await cleanupSmartAccount({ server, cfg, sponsor, dustHelper, saId, passkey });
        console.log("  -> Cleanup complete:", proof.cleanup.cleanupTxs);
      } catch (cleanupErr) {
        console.error("[verify-real-pool-stage1] Cleanup failed. Review the saved run.");
        proof.cleanup = { cleanedUp: false, error: "Cleanup failed. Check the public smart account before retrying." };
        if (!runErr) runErr = cleanupErr;
      }
    }
    if (process.env.KEEPER_EXECUTE === "true") throw new Error("Keeper still enabled");
    const afterSponsorBals = await fetchTokenBalancesAll7(sponsor.publicKey(), cfg.sorobanRpc).catch(() => null);
    if (afterSponsorBals) {
      const deltaXlm7 = afterSponsorBals.xlm7 - beforeSponsorBals.xlm7;
      proof.balancesAfter = {
        sponsorXlm: formatFixed7(afterSponsorBals.xlm7, 4),
        sponsorUsdc: formatFixed7(afterSponsorBals.usdc7, 4),
        netDeltaXlm: formatFixed7(deltaXlm7, 4),
      };
      console.log("  -> Sponsor net XLM change:", proof.balancesAfter.netDeltaXlm);
    }
    const { runDir } = createRunOutputDir(ROOT);
    const outPath = resolve(runDir, "real-pool-stage1-last-run.json");
    writeFileSync(outPath, JSON.stringify(proof, null, 2), "utf8");
    console.log(`Saved real-pool Stage 1 run output -> ${outPath}`);
  }

  if (runErr) throw runErr;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => {
  console.error("[verify-real-pool-stage1] FAILED:", String(e.message).split("\n")[0].replace(/S[A-Z2-7]{55}/g,"[redacted]"));
  process.exit(1);
});
