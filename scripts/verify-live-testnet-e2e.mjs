import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(resolve(import.meta.dirname, "../packages/sdk/package.json"));
const { Address, BASE_FEE, Contract, Keypair, Operation, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } = require("@stellar/stellar-sdk");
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

function makeVirtualWebAuthnPasskey() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" });
  const pubKey65 = new Uint8Array(spki.subarray(spki.length - 65));
  if (pubKey65[0] !== 0x04) throw new Error("Expected uncompressed 65-byte P-256 key");

  const rawCredId = randomBytes(32);
  const credentialId = toBase64Url(rawCredId);
  const rpIdHash = createHash("sha256").update("localhost").digest();
  // flags = 0x05 (UP | UV), signCount = 1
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
    console.error("DETAILED SIM2 ERROR:", sim2.error);
    console.error("EVENTS:", JSON.stringify(sim2.events?.map((e) => e.toXDR("base64")), null, 2));
    throw new Error(`sim2 failed: ${sim2.error}`);
  }
  const prepared = await server.prepareTransaction(txFresh);
  prepared.sign(sponsor);
  return submitAndPoll(server, prepared);
}

async function main() {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(cfg.sorobanRpc);
  const sponsor = Keypair.random();
  const keeper = loadKeeperKeypair() ?? sponsor;
  console.log("[1/5] Funding ephemeral user sponsor & deploying OZ v0.8.0 Smart Account...");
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
  console.log(`  -> Deployed Smart Account v0.8.0: ${saId} (tx=${deployed.hash})`);

  // Fund Smart Account with 9,500 XLM
  const fundTx = new TransactionBuilder(await server.getAccount(sponsor.publicKey()), {
    fee: String(Number(BASE_FEE) * 100),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(
      new Contract(cfg.tokens.xlmSac).call(
        "transfer",
        Address.fromString(sponsor.publicKey()).toScVal(),
        Address.fromString(saId).toScVal(),
        nativeToScVal(95_000_000_000n, { type: "i128" }),
      ),
    )
    .setTimeout(45)
    .build();
  const prepFund = await server.prepareTransaction(fundTx);
  prepFund.sign(sponsor);
  const funded = await submitAndPoll(server, prepFund);
  console.log(`  -> Funded 9,500 XLM to Smart Account (tx=${funded.hash})`);

  console.log("[2/5] Supplying 2,500 XLM + Borrowing 185 Blend USDC on Blend TestnetV2...");
  const saVal = Address.fromString(saId).toScVal();
  const blendRes = await callWithVirtualPasskey(server, sponsor, cfg, saId, passkey, cfg.blendV2.pool, "submit", [
    saVal,
    saVal,
    saVal,
    encodeBlendRequests([
      { address: cfg.tokens.xlmSac, amount7: 25_000_000_000n, requestType: 2 },
      { address: cfg.tokens.blendUsdc, amount7: 1_850_000_000n, requestType: 4 },
    ]),
  ]);
  console.log(`  -> Blend V2 Supply+Borrow tx confirmed: ${blendRes.hash}`);

  const beforeSnap = await fetchLiveTestnetSnapshot(saId);
  console.log(
    `  -> On-Chain Position BEFORE protect: col=${Number(beforeSnap.collateralXlm7) / 1e7} XLM, debt=$${Number(beforeSnap.debtUsdc7) / 1e7}, reserve=$${Number(beforeSnap.walletUsdcBalance7) / 1e7}, HF=${Number(beforeSnap.hf7) / 1e7}`,
  );

  console.log("[3/5] Activating KyroosPolicy (5 CallContract rules in 1 tx)...");
  const paramsSc = encodeKyroosAccountParams({
    protector: cfg.kyroos.kyroosProtector,
    blendPool: cfg.blendV2.pool,
    swapAdapter: cfg.kyroos.swapAdapter,
    collateralAsset: cfg.tokens.xlmSac,
    debtAsset: cfg.tokens.blendUsdc,
    triggerHf7: 16_000_000n, // 1.60 trigger so current HF (~1.5x) immediately arms Stage 1 protect test
    targetHf7: 19_000_000n,  // 1.90 target HF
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
  console.log(`  -> KyroosPolicy activated (protector rule_id=${ruleId}, tx=${actRes.hash})`);

  console.log("[4/5] Executing permissionless Keeper KyroosProtector::protect() on Stellar Testnet...");
  const protRes = await simulateAndExecuteProtect({
    rpcUrl: cfg.sorobanRpc,
    keeperKeypair: keeper,
    smartAccount: saId,
    contextRuleId: ruleId,
    actionIdHex: randomBytes(32).toString("hex"),
    dryRun: false,
  });
  console.log("  -> Protect Execution Result:", protRes);

  const afterSnap = await fetchLiveTestnetSnapshot(saId);
  console.log(
    `[5/5] On-Chain Position AFTER protect: col=${Number(afterSnap.collateralXlm7) / 1e7} XLM, debt=$${Number(afterSnap.debtUsdc7) / 1e7}, reserve=$${Number(afterSnap.walletUsdcBalance7) / 1e7}, HF=${Number(afterSnap.hf7) / 1e7}`,
  );
  if (!protRes.executed || !afterSnap.hf7 || !beforeSnap.hf7 || afterSnap.hf7 <= beforeSnap.hf7) {
    throw new Error("Expected live Testnet protection execution to improve HF!");
  }
  console.log("\nALL 5 LIVE STELLAR TESTNET STEPS VERIFIED END-TO-END!");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
