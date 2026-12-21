import { getTestnetConfig, submitAndPoll } from "@kyroos/sdk";
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";

const DAY_IN_LEDGERS = 17_280;
export const DEFAULT_TTL_THRESHOLD_LEDGERS = 15 * DAY_IN_LEDGERS;
export const DEFAULT_TTL_EXTEND_LEDGERS = 30 * DAY_IN_LEDGERS;

export type TtlStorageKind = "instance" | "persistent";

export interface TtlTarget {
  label: string;
  contractId: string;
  storageKind?: TtlStorageKind;
  persistentKey?: xdr.ScVal;
  keyTag?: string;
}

export interface ContractTtlReportEntry {
  label: string;
  contractId: string;
  storageKind: TtlStorageKind;
  keyTag?: string;
  liveUntilLedger: number | null;
  remainingLedgers: number | null;
  needsExtend: boolean;
  action: "OK" | "DRY_RUN_WOULD_EXTEND" | "EXTENDED" | "MISSING_INSTANCE" | "MISSING_ENTRY" | "ERROR";
  txHash?: string;
  error?: string;
}

export function collectConfiguredContractIds(): Array<{ label: string; contractId: string }> {
  const cfg = getTestnetConfig();
  const candidates: Array<{ label: string; contractId: string | undefined }> = [
    { label: "redstoneSep40Adapter", contractId: cfg.kyroos.redstoneSep40Adapter },
    { label: "dualOracleGuard", contractId: cfg.kyroos.dualOracleGuard },
    { label: "swapAdapter", contractId: cfg.kyroos.swapAdapter },
    { label: "kyroosPolicy", contractId: cfg.kyroos.kyroosPolicy },
    { label: "kyroosProtector", contractId: cfg.kyroos.kyroosProtector },
    { label: "kusdc", contractId: cfg.tokens.kusdc },
    { label: "simulationOracleA", contractId: cfg.kyroos.simulationOracleA },
    { label: "simulationOracleB", contractId: cfg.kyroos.simulationOracleB },
    { label: "simulationDualOracleGuard", contractId: cfg.kyroos.simulationDualOracleGuard },
    { label: "simulationPool", contractId: cfg.kyroos.simulationPool },
    { label: "simulationSwapAdapter", contractId: cfg.kyroos.simulationSwapAdapter },
    { label: "simulationKyroosPolicy", contractId: cfg.kyroos.simulationKyroosPolicy },
    { label: "simulationKyroosProtector", contractId: cfg.kyroos.simulationKyroosProtector },
  ];
  const seen = new Set<string>();
  const out: Array<{ label: string; contractId: string }> = [];
  for (const c of candidates) {
    if (c.contractId && !seen.has(c.contractId)) {
      seen.add(c.contractId);
      out.push({ label: c.label, contractId: c.contractId });
    }
  }
  return out;
}

export function scPersistentTarget(
  label: string,
  contractId: string,
  keyTag: string,
  persistentKey: xdr.ScVal,
): TtlTarget {
  return { label, contractId, storageKind: "persistent", keyTag, persistentKey };
}

export function collectConfiguredPersistentTargets(
  watchedAccounts: Array<{ smartAccount: string; ruleId?: number | null }> = [],
): TtlTarget[] {
  const cfg = getTestnetConfig();
  const targets: TtlTarget[] = [];
  const scSym = (s: string) => xdr.ScVal.scvSymbol(s);
  const scAddr = (a: string) => new Address(a).toScVal();

  // Simulation Pool Reserve & Token Balance persistent entries
  if (cfg.kyroos.simulationPool) {
    targets.push(
      scPersistentTarget(
        "simulationPool",
        cfg.kyroos.simulationPool,
        "Reserve(XLM)",
        xdr.ScVal.scvVec([scSym("Reserve"), scAddr(cfg.tokens.xlmSac)]),
      ),
    );
    if (cfg.tokens.kusdc) {
      targets.push(
        scPersistentTarget(
          "simulationPool",
          cfg.kyroos.simulationPool,
          "Reserve(kUSDC)",
          xdr.ScVal.scvVec([scSym("Reserve"), scAddr(cfg.tokens.kusdc)]),
        ),
      );
    }
  }
  if (cfg.tokens.kusdc) {
    if (cfg.kyroos.simulationPool) {
      targets.push(
        scPersistentTarget(
          "kusdc",
          cfg.tokens.kusdc,
          "Balance(simulationPool)",
          xdr.ScVal.scvVec([scSym("Balance"), scAddr(cfg.kyroos.simulationPool)]),
        ),
      );
    }
    if (cfg.soroswap.pairs.xlmKusdc) {
      targets.push(
        scPersistentTarget("kusdc", cfg.tokens.kusdc, "Balance(xlmKusdcPair)", xdr.ScVal.scvVec([scSym("Balance"), scAddr(cfg.soroswap.pairs.xlmKusdc)])),
      );
    }
  }

  // AllowedPool and AllowedAdapter live inside the policy instance, not separate entries.
  const policyContracts = [
    { label: "kyroosPolicy", id: cfg.kyroos.kyroosPolicy },
    { label: "simulationKyroosPolicy", id: cfg.kyroos.simulationKyroosPolicy },
  ];

  // Per-Smart-Account persistent entries (params, bound rules, runtime, protector rule, pool positions, kUSDC balance)
  for (const acc of watchedAccounts) {
    const sa = acc.smartAccount;
    const shortSa = `${sa.slice(0, 6)}..${sa.slice(-4)}`;
    for (const pol of policyContracts) {
      if (!pol.id) continue;
      targets.push(
        scPersistentTarget(pol.label, pol.id, `AccountParams(${shortSa})`, xdr.ScVal.scvVec([scSym("AccountParams"), scAddr(sa)])),
        scPersistentTarget(pol.label, pol.id, `InstalledRules(${shortSa})`, xdr.ScVal.scvVec([scSym("InstalledRules"), scAddr(sa)])),
        scPersistentTarget(pol.label, pol.id, `Runtime(${shortSa})`, xdr.ScVal.scvVec([scSym("Runtime"), scAddr(sa)])),
      );
      if (typeof acc.ruleId === "number") {
        targets.push(
          scPersistentTarget(
            pol.label,
            pol.id,
            `RuleBound(${shortSa},${acc.ruleId})`,
            xdr.ScVal.scvVec([scSym("RuleBound"), scAddr(sa), xdr.ScVal.scvU32(acc.ruleId)]),
          ),
        );
      }
    }
    for (const prot of [
      { label: "kyroosProtector", id: cfg.kyroos.kyroosProtector },
      { label: "simulationKyroosProtector", id: cfg.kyroos.simulationKyroosProtector },
    ]) {
      if (!prot.id) continue;
      targets.push(
        scPersistentTarget(prot.label, prot.id, `AccountRule(${shortSa})`, xdr.ScVal.scvVec([scSym("AccountRule"), scAddr(sa)])),
      );
    }
    if (cfg.kyroos.simulationPool) {
      targets.push(
        scPersistentTarget(
          "simulationPool",
          cfg.kyroos.simulationPool,
          `Positions(${shortSa})`,
          xdr.ScVal.scvVec([scSym("Positions"), scAddr(sa)]),
        ),
      );
    }
    if (cfg.tokens.kusdc) {
      targets.push(
        scPersistentTarget("kusdc", cfg.tokens.kusdc, `Balance(${shortSa})`, xdr.ScVal.scvVec([scSym("Balance"), scAddr(sa)])),
      );
    }
  }

  return targets;
}

export function watchedAccountInstances(accounts: Array<{smartAccount:string}>): TtlTarget[] {
  return [...new Set(accounts.map(a=>a.smartAccount))].map(contractId=>({
    label: "smartAccount", contractId, storageKind: "instance",
  }));
}

export function buildContractDataLedgerKey(
  contractId: string,
  storageKind: TtlStorageKind,
  persistentKey?: xdr.ScVal,
): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Contract(contractId).address().toScAddress(),
      key:
        storageKind === "persistent"
          ? (persistentKey ?? xdr.ScVal.scvLedgerKeyContractInstance())
          : xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

/**
 * Checks instance and persistent TTLs across all deployed Kyroos & simulation contracts and extends
 * any entry expiring within `thresholdLedgers` up to `extendToLedgers`.
 * In `dryRun` mode (default), reports ledgers that would be added without submitting transactions.
 */
export async function runContractTtlJob(opts: {
  rpcUrl: string;
  latestLedger: number;
  keeperKeypair: Keypair | null;
  dryRun: boolean;
  thresholdLedgers?: number;
  extendToLedgers?: number;
  contracts?: TtlTarget[];
  realPoolOnly?: boolean;
  watchedAccounts?: Array<{ smartAccount: string; ruleId?: number | null }>;
  rpcAdapter?: {
    getInstanceTtl: (contractId: string, keyTag?: string) => Promise<number | null>;
    getPersistentTtl?: (contractId: string, key: xdr.ScVal, keyTag?: string) => Promise<number | null>;
    extendTtl?: (contractId: string, extendTo: number, storageKind?: TtlStorageKind, keyTag?: string) => Promise<string>;
  };
}): Promise<ContractTtlReportEntry[]> {
  const cfg = getTestnetConfig();
  const threshold = opts.thresholdLedgers ?? DEFAULT_TTL_THRESHOLD_LEDGERS;
  const extendTo = opts.extendToLedgers ?? DEFAULT_TTL_EXTEND_LEDGERS;
  const contracts: TtlTarget[] =
    opts.contracts ?? [
      ...collectConfiguredContractIds().map((c) => ({ ...c, storageKind: "instance" as const })),
      ...watchedAccountInstances(opts.watchedAccounts ?? []),
      ...collectConfiguredPersistentTargets(opts.watchedAccounts ?? []),
    ].filter(t => !opts.realPoolOnly || (!t.label.startsWith("simulation") && t.label !== "kusdc"));
  const server = opts.rpcAdapter ? null : new rpc.Server(opts.rpcUrl);
  const results: ContractTtlReportEntry[] = [];

  // Bound the number of RPCs during the periodic check, including cold start.
  // Only a successful batch can prove a key is missing.
  const lifetime = new Map<string,number>();
  const failed = new Set<string>();
  if (server) {
    const keys=contracts.map(c=>buildContractDataLedgerKey(c.contractId,c.storageKind??"instance",c.persistentKey));
    for (let i=0; i<keys.length; i+=50) {
      const batch=keys.slice(i,i+50);
      try {
        const response=await server.getLedgerEntries(...batch);
        for (const entry of response.entries) {
          if (entry.liveUntilLedgerSeq!=null) lifetime.set(entry.key.toXDR("base64"),entry.liveUntilLedgerSeq);
        }
      } catch {
        for (const key of batch) failed.add(key.toXDR("base64"));
      }
    }
  }
  for (const item of contracts) {
    const storageKind: TtlStorageKind = item.storageKind ?? "instance";
    try {
      let liveUntilLedger: number | null = null;
      if (opts.rpcAdapter) {
        if (storageKind === "persistent" && opts.rpcAdapter.getPersistentTtl && item.persistentKey) {
          liveUntilLedger = await opts.rpcAdapter.getPersistentTtl(item.contractId, item.persistentKey, item.keyTag);
        } else {
          liveUntilLedger = await opts.rpcAdapter.getInstanceTtl(item.contractId, item.keyTag);
        }
      } else {
        const key = buildContractDataLedgerKey(item.contractId, storageKind, item.persistentKey);
        const id=key.toXDR("base64");
        if (failed.has(id)) throw new Error("TTL batch read unavailable");
        liveUntilLedger = lifetime.get(id) ?? null;
      }

      if (liveUntilLedger === null) {
        results.push({
          label: item.label,
          contractId: item.contractId,
          storageKind,
          ...(item.keyTag ? { keyTag: item.keyTag } : {}),
          liveUntilLedger: null,
          remainingLedgers: null,
          needsExtend: false,
          action: storageKind === "instance" ? "MISSING_INSTANCE" : "MISSING_ENTRY",
        });
        continue;
      }

      const remaining = liveUntilLedger - opts.latestLedger;
      const needsExtend = remaining <= threshold;
      if (!needsExtend) {
        results.push({
          label: item.label,
          contractId: item.contractId,
          storageKind,
          ...(item.keyTag ? { keyTag: item.keyTag } : {}),
          liveUntilLedger,
          remainingLedgers: remaining,
          needsExtend: false,
          action: "OK",
        });
        continue;
      }

      if (opts.dryRun || (!opts.keeperKeypair && !opts.rpcAdapter?.extendTtl)) {
        results.push({
          label: item.label,
          contractId: item.contractId,
          storageKind,
          ...(item.keyTag ? { keyTag: item.keyTag } : {}),
          liveUntilLedger,
          remainingLedgers: remaining,
          needsExtend: true,
          action: "DRY_RUN_WOULD_EXTEND",
        });
        continue;
      }

      if (opts.rpcAdapter?.extendTtl) {
        const txHash = await opts.rpcAdapter.extendTtl(item.contractId, extendTo, storageKind, item.keyTag);
        results.push({
          label: item.label,
          contractId: item.contractId,
          storageKind,
          ...(item.keyTag ? { keyTag: item.keyTag } : {}),
          liveUntilLedger,
          remainingLedgers: remaining,
          needsExtend: true,
          action: "EXTENDED",
          txHash,
        });
        continue;
      }

      const ledgerKey = buildContractDataLedgerKey(item.contractId, storageKind, item.persistentKey);
      const sourceAcc = await server!.getAccount(opts.keeperKeypair!.publicKey());
      const built = new TransactionBuilder(sourceAcc, {
        fee: String(Number(BASE_FEE) * 100),
        networkPassphrase: cfg.networkPassphrase,
      })
        .addOperation(Operation.extendFootprintTtl({ extendTo }))
        .setSorobanData(new SorobanDataBuilder().setReadOnly([ledgerKey]).build())
        .setTimeout(30)
        .build();
      const prepared = await server!.prepareTransaction(built);
      prepared.sign(opts.keeperKeypair!);
      const polled = await submitAndPoll(server!, prepared);
      results.push({
        label: item.label,
        contractId: item.contractId,
        storageKind,
        ...(item.keyTag ? { keyTag: item.keyTag } : {}),
        liveUntilLedger,
        remainingLedgers: remaining,
        needsExtend: true,
        action: "EXTENDED",
        txHash: polled.hash,
      });
    } catch (err) {
      results.push({
        label: item.label,
        contractId: item.contractId,
        storageKind,
        ...(item.keyTag ? { keyTag: item.keyTag } : {}),
        liveUntilLedger: null,
        remainingLedgers: null,
        needsExtend: false,
        action: "ERROR",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return results;
}
