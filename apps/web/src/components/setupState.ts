import type { LiveTestnetSnapshot } from "@kyroos/sdk";

type SetupSnapshot = Pick<LiveTestnetSnapshot,
  "accountAddress" | "debtUsdc7" | "walletUsdcBalance7" | "oracleStatus" | "protectorRuleId"
> & { policyState: Pick<NonNullable<LiveTestnetSnapshot["policyState"]>, "enabled" | "paused" | "ruleId"> | null };

// Only a snapshot for this smart account can advance a protection step.
// Neither a classic wallet balance nor a keeper heartbeat establishes coverage.
export function setupState(connected: boolean, account: string | null, snapshot: SetupSnapshot | null) {
  const current = connected && account && snapshot?.accountAddress === account ? snapshot : null;
  const rule = current?.policyState;
  const signed = Boolean(rule?.enabled && rule.ruleId === current?.protectorRuleId);
  const loan = !!current && current.debtUsdc7 > 0n;
  const reserve = !!current && current.walletUsdcBalance7 > 0n;
  const waiting = connected && !!account && !current;
  const step = !connected ? 0 : !loan ? 1 : !reserve ? 2 : 3;
  return {
    step, waiting, signed, paused: signed && !!rule?.paused,
    complete: [connected, loan, reserve, signed],
    pricesBlocked: !!current && current.oracleStatus !== "OK",
  };
}
