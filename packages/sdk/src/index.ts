export * from "./preview.js";
export * from "./math.js";
export * from "./auth.js";
export * from "./passkey.js";
export * from "./testnet.js";
export * from "./mainnetShadow.js";

export interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly map = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.map.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.map.set(key, value);
  }
  async remove(key: string): Promise<void> {
    this.map.delete(key);
  }
}

import { validateReserveSettings, type ReserveSettings } from "./testnet.js";

export interface PolicyDraft extends Partial<ReserveSettings> {
  smartAccount: string;
  triggerHf7: bigint;
  targetHf7: bigint;
  maxCostBps: bigint;
  maxRepayPerAction7: bigint;
  dailyCap7: bigint;
  cooldownLedgers: number;
}

export function validatePolicyDraft(draft: PolicyDraft): string[] {
  const errs: string[] = [];
  try {
    validateReserveSettings(draft.minUsdcBalance, draft.reserveOnly);
  } catch {
    errs.push("Set a nonnegative USDC minimum and enable reserve-only to protect it.");
  }
  if (draft.triggerHf7 < 11_000_000n) errs.push("Trigger HF must be >= 1.10");
  if (draft.targetHf7 <= draft.triggerHf7) errs.push("Target HF must exceed Trigger HF");
  if (draft.targetHf7 > 20_000_000n) errs.push("Target HF must be <= 2.00");
  if (draft.maxCostBps <= 0n || draft.maxCostBps > 500n) errs.push("Max cost bps must be 1..500");
  if (draft.maxRepayPerAction7 <= 0n) errs.push("Max repay per action must be positive");
  if (draft.dailyCap7 < draft.maxRepayPerAction7) errs.push("Daily cap must be >= max repay per action");
  if (draft.cooldownLedgers < 1) errs.push("Cooldown ledgers must be >= 1");
  return errs;
}
