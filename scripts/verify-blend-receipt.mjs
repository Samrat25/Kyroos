// Public Testnet reads only. The saved file is a transaction locator, never proof of success.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  fetchLiveTestnetSnapshot,
  formatFixed7,
  getTestnetConfig,
  simulateProtectPermissionlessClient,
} from "../packages/sdk/dist/index.js";
import { assertTestnetOnly, findLatestRunFile } from "./_testnet-safety.mjs";

const { Address, rpc, scValToNative } = createRequire(new URL("../packages/sdk/package.json", import.meta.url))("@stellar/stellar-sdk");
const cfg = getTestnetConfig();
const root = fileURLToPath(new URL("../", import.meta.url));

class ProofError extends Error {}

function requireProof(condition, message) {
  if (!condition) throw new ProofError(message);
}

export function checkStageOneResult(value, request) {
  requireProof(
    request?.address === cfg.tokens.blendUsdc && request.request_type === 5 &&
    typeof request.amount === "bigint" && request.amount > 0n && value?.stage1_repaid === request.amount,
    "Blend USDC repayment does not match the protector result",
  );
  requireProof(value.stage2_repaid === 0n && value.stage2_swapped_col === 0n, "Not a reserve-only receipt");
  requireProof(
    typeof value.hf_before_7 === "bigint" && typeof value.hf_after_7 === "bigint" &&
    value.hf_after_7 > value.hf_before_7, "No verified health factor improvement",
  );
}

function matches(call, contract, method) {
  return Address.fromScAddress(call.contractAddress()).toString() === contract &&
    call.functionName().toString() === method;
}

async function main() {
  assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: cfg.sorobanRpc });
  const file = findLatestRunFile(root, "real-pool-stage1-last-run.json") ?? new URL("../docs/market-stage1.json", import.meta.url);
  const hash = process.argv[2] ?? (file && JSON.parse(readFileSync(file, "utf8")).txs?.stage1Protect?.hash);
  requireProof(typeof hash === "string" && /^[a-f0-9]{64}$/i.test(hash), "Provide a Testnet protect transaction hash");
  const server = new rpc.Server(cfg.sorobanRpc);
  const tx = await server.getTransaction(hash);
  requireProof(tx.status === "SUCCESS" && tx.returnValue, "Successful Testnet receipt unavailable. Check RPC retention");
  const ops = tx.envelopeXdr.v1().tx().operations();
  requireProof(ops.length === 1, "Expected one protection operation");
  const op = ops[0].body().invokeHostFunctionOp();
  const call = op.hostFunction().invokeContract();
  requireProof(matches(call, cfg.kyroos.kyroosProtector, "protect"), "Unexpected protector");
  const account = scValToNative(call.args()[0]);
  const auth = op.auth().find((entry) => entry.credentials().switch().name === "sorobanCredentialsAddress" &&
    Address.fromScAddress(entry.credentials().address().address()).toString() === account);
  const invocation = auth?.rootInvocation();
  requireProof(invocation && invocation.function().contractFn().toXDR().equals(call.toXDR()),
    "Missing matching smart account authorization");
  const children = invocation.subInvocations();
  requireProof(children.length === 1, "Expected one authorized pool invocation");
  const poolCall = children[0].function().contractFn();
  requireProof(matches(poolCall, cfg.blendV2.pool, "submit"), "Expected the shared Blend pool");
  const [from, spender, recipient, requests] = poolCall.args().map(arg => scValToNative(arg));
  requireProof([from, spender, recipient].every(address => address === account) && requests.length === 1,
    "Unexpected Blend repayment parties or request count");
  const result = scValToNative(tx.returnValue);
  checkStageOneResult(result, requests[0]);
  console.log("Verified historical Stage 1 on Stellar Testnet, ledger", tx.ledger);
  console.log("https://stellar.expert/explorer/testnet/tx/" + hash);
  console.log("Shared Blend pool", cfg.blendV2.pool);
  console.log("USDC repaid", formatFixed7(result.stage1_repaid, 7), "XLM sold", formatFixed7(result.stage2_swapped_col, 7));
  console.log("Guard health factor", formatFixed7(result.hf_before_7, 7), "->", formatFixed7(result.hf_after_7, 7));

  const snap = await fetchLiveTestnetSnapshot(account);
  console.log("Current read only, ledger", snap.ledgerSequence, "pool status", snap.poolStatus, "guard", snap.oracleStatus);
  console.log("Current debt (USDC)", formatFixed7(snap.debtUsdc7, 7), "collateral (XLM)", formatFixed7(snap.collateralXlm7, 7));
  console.log("The pool uses a separate test price feed. These results do not demonstrate a market crash.");
  requireProof(snap.oracleStatus === "OK", "Current guard unavailable or halted");
  if (snap.debtUsdc7 === 0n) {
    console.log("No debt remains. Skipping protection preview.");
    return;
  }
  if (snap.protectorRuleId === null || !snap.policyState?.enabled || snap.policyState.paused) {
    console.log("No active policy verified for the current account. Skipping preview.");
    return;
  }
  const preview = await simulateProtectPermissionlessClient({ smartAccount: account, contextRuleId: snap.protectorRuleId });
  requireProof(preview.simulated || preview.healthy, "Current unsigned protect preview did not pass");
  console.log(preview.healthy ? "Current preview: above trigger (#1205)." : "Current preview: simulated only.", "No transaction sent.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof ProofError ? error.message : "Check failed. Verify the Testnet connection and receipt format.");
    process.exitCode = 1;
  });
}
