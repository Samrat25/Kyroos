import { getTestnetConfig } from "@kyroos/sdk";
import {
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

export interface ContractTtlReportEntry {
  label: string;
  contractId: string;
  liveUntilLedger: number | null;
  remainingLedgers: number | null;
  needsExtend: boolean;
  action: "OK" | "DRY_RUN_WOULD_EXTEND" | "EXTENDED" | "MISSING_INSTANCE" | "ERROR";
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
    { label: "demoOracleA", contractId: cfg.kyroos.demoOracleA },
    { label: "demoOracleB", contractId: cfg.kyroos.demoOracleB },
    { label: "demoDualOracleGuard", contractId: cfg.kyroos.demoDualOracleGuard },
    { label: "demoPool", contractId: cfg.kyroos.demoPool },
    { label: "demoSwapAdapter", contractId: cfg.kyroos.demoSwapAdapter },
    { label: "demoKyroosPolicy", contractId: cfg.kyroos.demoKyroosPolicy },
    { label: "demoKyroosProtector", contractId: cfg.kyroos.demoKyroosProtector },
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

/**
 * Checks instance/persistent TTLs across all deployed Kyroos & demo contracts and extends
 * any instance expiring within `thresholdLedgers` up to `extendToLedgers`.
 * In `dryRun` mode (default), reports ledgers that would be added without submitting transactions.
 */
export async function runContractTtlJob(opts: {
  rpcUrl: string;
  latestLedger: number;
  keeperKeypair: Keypair | null;
  dryRun: boolean;
  thresholdLedgers?: number;
  extendToLedgers?: number;
  contracts?: Array<{ label: string; contractId: string }>;
  rpcAdapter?: {
    getInstanceTtl: (contractId: string) => Promise<number | null>;
    extendTtl?: (contractId: string, extendTo: number) => Promise<string>;
  };
}): Promise<ContractTtlReportEntry[]> {
  const cfg = getTestnetConfig();
  const threshold = opts.thresholdLedgers ?? DEFAULT_TTL_THRESHOLD_LEDGERS;
  const extendTo = opts.extendToLedgers ?? DEFAULT_TTL_EXTEND_LEDGERS;
  const contracts = opts.contracts ?? collectConfiguredContractIds();
  const server = opts.rpcAdapter ? null : new rpc.Server(opts.rpcUrl);
  const results: ContractTtlReportEntry[] = [];

  for (const item of contracts) {
    try {
      let liveUntilLedger: number | null = null;
      if (opts.rpcAdapter) {
        liveUntilLedger = await opts.rpcAdapter.getInstanceTtl(item.contractId);
      } else {
        const key = xdr.LedgerKey.contractData(
          new xdr.LedgerKeyContractData({
            contract: new Contract(item.contractId).address().toScAddress(),
            key: xdr.ScVal.scvLedgerKeyContractInstance(),
            durability: xdr.ContractDataDurability.persistent(),
          }),
        );
        const resp = await server!.getLedgerEntries(key);
        const entry = resp.entries?.[0];
        liveUntilLedger = entry?.liveUntilLedgerSeq ?? null;
      }

      if (liveUntilLedger === null) {
        results.push({
          label: item.label,
          contractId: item.contractId,
          liveUntilLedger: null,
          remainingLedgers: null,
          needsExtend: false,
          action: "MISSING_INSTANCE",
        });
        continue;
      }

      const remaining = liveUntilLedger - opts.latestLedger;
      const needsExtend = remaining <= threshold;
      if (!needsExtend) {
        results.push({
          label: item.label,
          contractId: item.contractId,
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
          liveUntilLedger,
          remainingLedgers: remaining,
          needsExtend: true,
          action: "DRY_RUN_WOULD_EXTEND",
        });
        continue;
      }

      if (opts.rpcAdapter?.extendTtl) {
        const txHash = await opts.rpcAdapter.extendTtl(item.contractId, extendTo);
        results.push({
          label: item.label,
          contractId: item.contractId,
          liveUntilLedger,
          remainingLedgers: remaining,
          needsExtend: true,
          action: "EXTENDED",
          txHash,
        });
        continue;
      }

      const ledgerKey = xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Contract(item.contractId).address().toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent(),
        }),
      );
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
      const sent = await server!.sendTransaction(prepared);
      results.push({
        label: item.label,
        contractId: item.contractId,
        liveUntilLedger,
        remainingLedgers: remaining,
        needsExtend: true,
        action: sent.status === "ERROR" ? "ERROR" : "EXTENDED",
        txHash: sent.hash,
      });
    } catch (err) {
      results.push({
        label: item.label,
        contractId: item.contractId,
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
