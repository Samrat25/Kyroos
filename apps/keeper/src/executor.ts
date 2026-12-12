import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  SIM_NULL_ACCOUNT,
  encodeAuthPayloadV08,
  encodeProtectParams,
  getTestnetConfig,
  submitAndPoll,
} from "@kyroos/sdk";

export function loadKeeperKeypair(): Keypair | null {
  let secret = process.env.KEEPER_SECRET?.trim() ?? "";
  if (!secret) {
    for (const candidate of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
      if (!existsSync(candidate)) continue;
      for (const line of readFileSync(candidate, "utf8").split(/\r?\n/)) {
        const m = /^KEEPER_SECRET=(.+)$/.exec(line.trim());
        if (m?.[1]?.trim()) {
          secret = m[1].trim();
          break;
        }
      }
      if (secret) break;
    }
  }
  if (!secret) return null;
  try {
    return Keypair.fromSecret(secret);
  } catch {
    return null;
  }
}

export interface ProtectExecutionResult {
  simulated: boolean;
  executed: boolean;
  txHash?: string;
  ledger?: number;
  error?: string;
  result?: unknown;
}

/**
 * Simulates and optionally executes `KyroosProtector.protect(smart_account, params)` permissionlessly
 * on Stellar Testnet using a zero-signer CallContract `AuthPayload { context_rule_ids: [ruleId], signers: {} }`.
 */
export async function simulateAndExecuteProtect(opts: {
  rpcUrl: string;
  keeperKeypair: Keypair | null;
  smartAccount: string;
  contextRuleId: number;
  actionIdHex: string;
  maxRounds?: number;
  estCostBps?: bigint;
  dryRun?: boolean;
}): Promise<ProtectExecutionResult> {
  const cfg = getTestnetConfig();
  const server = new rpc.Server(opts.rpcUrl);
  const actionBytes = new Uint8Array(
    createHash("sha256").update(opts.actionIdHex).digest(),
  );

  const sourcePub = opts.keeperKeypair?.publicKey() ?? SIM_NULL_ACCOUNT;
  const buildProtectTx = async (stage1Hint7: bigint, stage2SellHint7: bigint) => {
    const protectArg = encodeProtectParams({
      actionId32: actionBytes,
      contextRuleId: opts.contextRuleId,
      maxRounds: opts.maxRounds ?? 5,
      estCostBps: opts.estCostBps ?? 50n,
      stage1Hint7,
      stage2SellHint7,
    });
    const sourceAcc = opts.keeperKeypair
      ? await server.getAccount(sourcePub)
      : new Account(SIM_NULL_ACCOUNT, "0");
    const op = new Contract(cfg.kyroos.kyroosProtector).call(
      "protect",
      Address.fromString(opts.smartAccount).toScVal(),
      protectArg,
    );
    return new TransactionBuilder(sourceAcc, {
      fee: String(Number(BASE_FEE) * 350),
      networkPassphrase: cfg.networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(60)
      .build();
  };

  const sim1 = await server.simulateTransaction(await buildProtectTx(0n, 0n));
  if (!rpc.Api.isSimulationSuccess(sim1)) {
    const errText = rpc.Api.isSimulationError(sim1) ? sim1.error : "Simulation failed";
    return { simulated: false, executed: false, error: errText };
  }

  // Extract simulated Stage 1 Repay / Stage 2 Withdraw amounts and freeze as deterministic hints
  let stage1Hint7 = 0n;
  let stage2SellHint7 = 0n;
  const extractHints = (inv: xdr.SorobanAuthorizedInvocation) => {
    const fn = inv.function();
    if (fn.switch().name === "sorobanAuthorizedFunctionTypeContractFn") {
      const cf = fn.contractFn();
      if (Address.fromScAddress(cf.contractAddress()).toString() === cfg.blendV2.pool && cf.functionName().toString() === "submit") {
        const reqs = scValToNative(cf.args()[3]!) as Array<{ request_type: number; amount: bigint | number | string }>;
        for (const r of reqs) {
          if (r.request_type === 5 && stage1Hint7 === 0n) stage1Hint7 = BigInt(r.amount);
          if (r.request_type === 3 && stage2SellHint7 === 0n) stage2SellHint7 = BigInt(r.amount);
        }
      }
    }
    for (const sub of inv.subInvocations()) extractHints(sub);
  };
  for (const e of sim1.result?.auth ?? []) extractHints(e.rootInvocation());

  const built = stage1Hint7 > 0n || stage2SellHint7 > 0n
    ? await buildProtectTx(stage1Hint7, stage2SellHint7)
    : await buildProtectTx(0n, 0n);
  const sim = stage1Hint7 > 0n || stage2SellHint7 > 0n
    ? await server.simulateTransaction(built)
    : sim1;
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errText = rpc.Api.isSimulationError(sim) ? sim.error : "Hinted simulation failed";
    return { simulated: false, executed: false, error: errText };
  }

  const ruleByContract = new Map<string, number>([
    [cfg.kyroos.kyroosProtector, opts.contextRuleId],
    [cfg.blendV2.pool, opts.contextRuleId + 1],
    [cfg.kyroos.swapAdapter, opts.contextRuleId + 2],
    [cfg.tokens.xlmSac, opts.contextRuleId + 3],
    [cfg.tokens.blendUsdc, opts.contextRuleId + 4],
  ]);

  // Zero-signer CallContract auth entry injection for smart_account sub-invocations
  const rawAuth = sim.result?.auth ?? [];
  const expLedger = sim.latestLedger + 60;
  const patchedAuth = rawAuth.map((entry) => {
    if (entry.credentials().switch().name !== "sorobanCredentialsAddress") {
      return entry;
    }
    const addrCreds = entry.credentials().address();
    const addrStr = Address.fromScAddress(addrCreds.address()).toString();
    if (addrStr !== opts.smartAccount) {
      return entry;
    }
    // Map each context invocation in the tree to its matching CallContract context_rule_id
    const ruleIds: number[] = [];
    const walk = (inv: xdr.SorobanAuthorizedInvocation) => {
      const fn = inv.function();
      if (fn.switch().name === "sorobanAuthorizedFunctionTypeContractFn") {
        const target = Address.fromScAddress(fn.contractFn().contractAddress()).toString();
        ruleIds.push(ruleByContract.get(target) ?? opts.contextRuleId);
      } else {
        ruleIds.push(opts.contextRuleId);
      }
      for (const sub of inv.subInvocations()) walk(sub);
    };
    walk(entry.rootInvocation());

    const updated = new xdr.SorobanAddressCredentials({
      address: addrCreds.address(),
      nonce: addrCreds.nonce(),
      signatureExpirationLedger: expLedger,
      signature: encodeAuthPayloadV08(ruleIds, []),
    });
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(updated),
      rootInvocation: entry.rootInvocation(),
    });
  });

  const rebuiltOp = Operation.invokeHostFunction({
    func: (built.operations[0] as Operation.InvokeHostFunction).func,
    auth: patchedAuth,
  });

  const simAcc = opts.keeperKeypair
    ? await server.getAccount(sourcePub)
    : new Account(SIM_NULL_ACCOUNT, "0");
  const txWithAuth = new TransactionBuilder(simAcc, {
    fee: String(Number(BASE_FEE) * 400),
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(rebuiltOp)
    .setTimeout(60)
    .build();

  const finalSim = await server.simulateTransaction(txWithAuth);
  if (!rpc.Api.isSimulationSuccess(finalSim)) {
    const errText = rpc.Api.isSimulationError(finalSim) ? finalSim.error : "Auth simulation failed";
    return { simulated: false, executed: false, error: errText };
  }

  const retval = finalSim.result?.retval ? scValToNative(finalSim.result.retval) : undefined;
  if (opts.dryRun || !opts.keeperKeypair) {
    return { simulated: true, executed: false, result: retval };
  }

  const prepared = await server.prepareTransaction(txWithAuth);
  prepared.sign(opts.keeperKeypair);
  const res = await submitAndPoll(server, prepared);
  return {
    simulated: true,
    executed: true,
    txHash: res.hash,
    ledger: res.ledger,
    result: res.returnValue ?? retval,
  };
}

export async function discoverInstalledSmartAccounts(
  rpcUrl: string,
  startLedger: number,
): Promise<Array<{ smartAccount: string; ruleId: number }>> {
  const cfg = getTestnetConfig();
  if (startLedger <= 0) return [];
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getEvents",
      params: {
        startLedger,
        filters: [
          {
            type: "contract",
            contractIds: [cfg.kyroos.kyroosPolicy],
          },
        ],
        pagination: { limit: 50 },
      },
    }),
  });
  if (!res.ok) return [];
  const payload = (await res.json()) as {
    result?: { events?: Array<{ topic?: string[]; value?: string }> };
  };
  const found: Array<{ smartAccount: string; ruleId: number }> = [];
  for (const ev of payload.result?.events ?? []) {
    try {
      const topics = (ev.topic ?? []).map((t) => scValToNative(xdr.ScVal.fromXDR(t, "base64")));
      if (topics[0] === "policy_installed" && typeof topics[1] === "string") {
        const val = ev.value ? scValToNative(xdr.ScVal.fromXDR(ev.value, "base64")) : null;
        const ruleId = typeof val?.context_rule_id === "number" ? val.context_rule_id : 1;
        found.push({ smartAccount: topics[1], ruleId });
      }
    } catch {
      // ignore unrelated/malformed events
    }
  }
  return found;
}
