import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const {
  Address,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  hash,
  rpc,
  xdr,
} = require("@stellar/stellar-sdk");

const NETWORKS_PATH = resolve(ROOT, "packages/math-vectors/networks.json");
const ENV_PATH = resolve(ROOT, ".env");

function loadEnv() {
  const out = { ...process.env };
  if (existsSync(ENV_PATH)) {
    for (const line of readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq > 0) {
        const k = t.slice(0, eq).trim();
        let v = t.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1);
        }
        if (!out[k]) out[k] = v;
      }
    }
  }
  return out;
}

async function sendOp(server, kp, op) {
  const acc = await server.getAccount(kp.publicKey());
  const built = new TransactionBuilder(acc, {
    fee: String(Number(BASE_FEE) * 250),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(built);
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult)}`);
  }
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const res = await server.getTransaction(sent.hash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { hash: sent.hash, res };
    }
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction FAILED (${sent.hash})`);
    }
  }
  throw new Error(`Timeout waiting for tx ${sent.hash}`);
}

async function deployCustom(server, kp, label, wasmHashBuf, constructorArgs) {
  const salt = randomBytes(32);
  const networkId = hash(Buffer.from(Networks.TESTNET));
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId,
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: new Address(kp.publicKey()).toScAddress(),
          salt,
        }),
      ),
    }),
  );
  const contractId = StrKey.encodeContract(hash(preimage.toXDR()));
  const op = Operation.createCustomContract({
    address: new Address(kp.publicKey()),
    wasmHash: wasmHashBuf,
    salt,
    constructorArgs,
  });
  const tx = await sendOp(server, kp, op);
  console.log(`[deploy] ${label} -> ${contractId} (tx=${tx.hash})`);
  return { contractId, txHash: tx.hash };
}

async function main() {
  const env = loadEnv();
  if (!env.DEPLOYER_SECRET) throw new Error("DEPLOYER_SECRET required in .env");
  const deployer = Keypair.fromSecret(env.DEPLOYER_SECRET);
  const networks = JSON.parse(readFileSync(NETWORKS_PATH, "utf8"));
  const t = networks.testnet;
  const server = new rpc.Server(t.sorobanRpc);

  const wasmBytes = readFileSync(resolve(ROOT, "target/wasm32v1-none/release/kyroos_protector.wasm"));
  const wasmHashHex = createHash("sha256").update(wasmBytes).digest("hex");
  const wasmHashBuf = Buffer.from(wasmHashHex, "hex");
  const upTx = await sendOp(server, deployer, Operation.uploadContractWasm({ wasm: wasmBytes }));
  console.log(`[upload] kyroos_protector.wasm (${wasmBytes.length} B, sha256=${wasmHashHex}) tx=${upTx.hash}`);

  const realProtector = await deployCustom(server, deployer, "KyroosProtector (real guard)", wasmHashBuf, [
    new Address(t.kyroos.kyroosPolicy).toScVal(),
    new Address(t.kyroos.dualOracleGuard).toScVal(),
  ]);
  const simProtector = await deployCustom(server, deployer, "KyroosProtector (simulation guard)", wasmHashBuf, [
    new Address(t.kyroos.simulationKyroosPolicy).toScVal(),
    new Address(t.kyroos.simulationDualOracleGuard).toScVal(),
  ]);

  t.kyroos.kyroosProtector = realProtector.contractId;
  t.kyroos.simulationKyroosProtector = simProtector.contractId;
  t.kyroos.deployedAt = new Date().toISOString();
  t.kyroos.txHashes.kyroosProtectorUpload = upTx.hash;
  t.kyroos.txHashes.kyroosProtector = realProtector.txHash;
  t.kyroos.txHashes.simulationKyroosProtector = simProtector.txHash;

  writeFileSync(NETWORKS_PATH, `${JSON.stringify(networks, null, 2)}\n`, "utf8");
  console.log("[done] Updated kyroosProtector & simulationKyroosProtector in packages/math-vectors/networks.json");
}

main().catch((err) => {
  console.error("[redeploy-protector] FAILED:", err);
  process.exit(1);
});
