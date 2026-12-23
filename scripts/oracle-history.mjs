// Diagnostic only. The deployed guard makes the execution decision.
import { normalizeTimestamp } from "../packages/sdk/dist/index.js";

export function assessHistory(records, now, depth, limit) {
  if (!Number.isSafeInteger(now) || now <= 0 || !Number.isSafeInteger(depth) || depth < 6 ||
      !Number.isSafeInteger(limit) || limit <= 0) throw new Error("Invalid ledger or guard configuration");
  const valid = records.filter(r => {
    if (!r || !(r.p14 > 0n) || !(r.ts > 0)) return false;
    const age = now - normalizeTimestamp(r.ts);
    return age >= 0 && age <= limit;
  });
  const distinct = new Set(valid.map(r => normalizeTimestamp(r.ts))).size;
  // Reflector can return more than requested. Check every returned observation.
  return { records, fresh: valid.length, distinct, meetsHistory: distinct >= depth && valid.length === records.length };
}
