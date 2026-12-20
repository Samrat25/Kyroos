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

export function loadKeypairByEnvNames(envNames: string[]): Keypair | null {
  for (const name of envNames) {
    let secret = process.env[name]?.trim() ?? "";
    if (!secret) {
      for (const candidate of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
        if (!existsSync(candidate)) continue;
        for (const line of readFileSync(candidate, "utf8").split(/\r?\n/)) {
          const m = new RegExp(`^${name}=(.+)$`).exec(line.trim());
          if (m?.[1]?.trim()) {
            secret = m[1].trim().replace(/^["']|["']$/g, "");
            break;
          }
        }
        if (secret) break;
      }
    }
    if (secret) {
      try {
        return Keypair.fromSecret(secret);
      } catch {
        // try next var
      }
    }
  }
  return null;
}

export function loadKeeperKeypair(): Keypair | null {
  return loadKeypairByEnvNames(["KEEPER_SECRET"]);
}

export function loadSimulationOracleAdminKeypair(): Keypair | null {
  return loadKeypairByEnvNames(["SIMULATION_ORACLE_ADMIN_SECRET", "DEPLOYER_SECRET", "KEEPER_SECRET"]);
}

export interface ProtectSorobanResources {
  cpuInstructions: number;
  readEntries: number;
  writeEntries: number;
  readBytes: number;
  writeBytes: number;
  minResourceFee: string;
}

export interface ProtectExecutionResult {
  simulated: boolean;
  executed: boolean;
  txHash?: string;
  ledger?: number;
  error?: string;
  result?: unknown;
  resources?: ProtectSorobanResources;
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
  simulationTrack?: boolean;
  protectorContractId?: string;
  poolContractId?: string;
  swapAdapterContractId?: string;
  debtTokenContractId?: string;
}): Promise<ProtectExecutionResult> {
  const cfg = getTestnetConfig();
  const useSim = opts.simulationTrack ?? false;
  const protectorId =
    opts.protectorContractId ??
    (useSim && cfg.kyroos.simulationKyroosProtector
      ? cfg.kyroos.simulationKyroosProtector
      : cfg.kyroos.kyroosProtector);
  const poolId =
    opts.poolContractId ?? (useSim && cfg.kyroos.simulationPool ? cfg.kyroos.simulationPool : cfg.blendV2.pool);
  const swapAdapterId =
    opts.swapAdapterContractId ??
    (useSim && cfg.kyroos.simulationSwapAdapter ? cfg.kyroos.simulationSwapAdapter : cfg.kyroos.swapAdapter);
  const debtTokenId =
    opts.debtTokenContractId ??
    (useSim && cfg.tokens.kusdc ? cfg.tokens.kusdc : cfg.tokens.blendUsdc);

  const server = new rpc.Server(opts.rpcUrl);
  const actionBytes = new Uint8Array(
    createHash("sha256").update(opts.actionIdHex).digest(),
  );
  // Compute one deterministic swap deadline up front so sim1, sim2, and execution share identical args
  const swapDeadline = BigInt(Math.floor(Date.now() / 1000) + 300);

  const sourcePub = opts.keeperKeypair?.publicKey() ?? SIM_NULL_ACCOUNT;
  const buildProtectTx = async (stage1Hint7: bigint, stage2SellHint7: bigint) => {
    const protectArg = encodeProtectParams({
      actionId32: actionBytes,
      contextRuleId: opts.contextRuleId,
      maxRounds: opts.maxRounds ?? 5,
      estCostBps: opts.estCostBps ?? 50n,
      stage1Hint7,
      stage2SellHint7,
      swapDeadline,
    });
    const sourceAcc = opts.keeperKeypair
      ? await server.getAccount(sourcePub)
      : new Account(SIM_NULL_ACCOUNT, "0");
    const op = new Contract(protectorId).call(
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
      if (Address.fromScAddress(cf.contractAddress()).toString() === poolId && cf.functionName().toString() === "submit") {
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
    [protectorId, opts.contextRuleId],
    [poolId, opts.contextRuleId + 1],
    [swapAdapterId, opts.contextRuleId + 2],
    [cfg.tokens.xlmSac, opts.contextRuleId + 3],
    [debtTokenId, opts.contextRuleId + 4],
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

  const simTxData = finalSim.transactionData.build();
  const simRes = simTxData.resources();
  const simFoot = simRes.footprint();
  const resources: ProtectSorobanResources = {
    cpuInstructions: simRes.instructions(),
    readEntries: simFoot.readOnly().length,
    writeEntries: simFoot.readWrite().length,
    readBytes: simRes.diskReadBytes(),
    writeBytes: simRes.writeBytes(),
    minResourceFee: finalSim.minResourceFee ?? "0",
  };

  const retval = finalSim.result?.retval ? scValToNative(finalSim.result.retval) : undefined;
  if (!retval || typeof retval.hf_after_7 !== "bigint" || typeof retval.hf_before_7 !== "bigint") {
    return { simulated: false, executed: false, error: "Missing protect result", resources };
  }
  if (resources.cpuInstructions > 400_000_000 || rpc.Api.isSimulationRestore(finalSim)) {
    return { simulated: false, executed: false, error: "CPU limit exceeded or archival recovery required", resources };
  }
  if (opts.dryRun !== false || !opts.keeperKeypair) {
    return { simulated: true, executed: false, result: retval, resources };
  }

  const prepared = await server.prepareTransaction(txWithAuth);
  prepared.sign(opts.keeperKeypair);
  const res = await submitAndPoll(server, prepared);
  return {
    simulated: true,
    executed: true,
    txHash: res.hash,
    ledger: res.ledger,
    result: res.returnValue,
    resources,
  };
}

export interface DiscoveredAccountEvent {
  smartAccount: string;
  ruleId: number;
  ledger: number;
  kind: "installed" | "uninstalled";
}

export interface DiscoveryBatchResult {
  accounts: Array<{ smartAccount: string; ruleId: number }>;
  uninstalled: string[];
  nextCursor: string | null;
  latestLedger: number;
}

/**
 * Queries Soroban RPC `getEvents` with full cursor pagination across KyroosPolicy
 * `policy_installed` and `policy_uninstalled` events to maintain SQLite rule registries.
 */
export async function discoverInstalledSmartAccounts(
  rpcUrl: string,
  startLedger: number,
  opts?: {
    cursor?: string | null;
    policyIds?: string[];
    pageLimit?: number;
    maxPages?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<DiscoveryBatchResult> {
  const cfg = getTestnetConfig();
  if (startLedger <= 0 && !opts?.cursor) {
    return { accounts: [], uninstalled: [], nextCursor: null, latestLedger: 0 };
  }
  const policyIds = opts?.policyIds ?? [
    cfg.kyroos.kyroosPolicy,
    ...(cfg.kyroos.simulationKyroosPolicy ? [cfg.kyroos.simulationKyroosPolicy] : []),
  ];
  const limit = opts?.pageLimit ?? 100;
  const maxPages = opts?.maxPages ?? 20;
  const fetchFn = opts?.fetchImpl ?? fetch;

  const installedMap = new Map<string, number>();
  const uninstalledSet = new Set<string>();
  let cursor = opts?.cursor ?? undefined;
  let lastSeenCursor: string | null = opts?.cursor ?? null;
  let latestLedger = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const pagination = cursor ? { limit, cursor } : { limit };
    const params = cursor
      ? { filters: [{ type: "contract", contractIds: policyIds }], pagination }
      : { startLedger, filters: [{ type: "contract", contractIds: policyIds }], pagination };

    const res = await fetchFn(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: page + 1,
        method: "getEvents",
        params,
      }),
    });
    if (!res.ok) throw new Error("Policy event lookup failed");
    const payload = (await res.json()) as {
      result?: {
        latestLedger?: number;
        cursor?: string;
        events?: Array<{ ledger?: number; pagingToken?: string; topic?: string[]; value?: string }>;
      };
    };
    if (!Array.isArray(payload.result?.events)) throw new Error("Policy events unavailable");
    if (typeof payload.result?.latestLedger === "number") {
      latestLedger = payload.result.latestLedger;
    }
    const events = payload.result?.events ?? [];
    for (const ev of events) {
      if (ev.pagingToken) lastSeenCursor = ev.pagingToken;
      try {
        const topics = (ev.topic ?? []).map((t) => scValToNative(xdr.ScVal.fromXDR(t, "base64")));
        if (topics[0] === "policy_installed" && typeof topics[1] === "string") {
          const val = ev.value ? scValToNative(xdr.ScVal.fromXDR(ev.value, "base64")) : null;
          const ruleId = typeof val?.context_rule_id === "number" ? val.context_rule_id : 1;
          installedMap.set(topics[1], ruleId);
          uninstalledSet.delete(topics[1]);
        } else if (topics[0] === "policy_uninstalled" && typeof topics[1] === "string") {
          installedMap.delete(topics[1]);
          uninstalledSet.add(topics[1]);
        }
      } catch {
        // ignore unrelated/malformed events
      }
    }

    const next = payload.result?.cursor;
    if (next) lastSeenCursor = next;
    if (!next || events.length < limit || next === cursor) {
      break;
    }
    cursor = next;
  }

  return {
    accounts: Array.from(installedMap.entries()).map(([smartAccount, ruleId]) => ({
      smartAccount,
      ruleId,
    })),
    uninstalled: Array.from(uninstalledSet),
    nextCursor: lastSeenCursor,
    latestLedger,
  };
}
