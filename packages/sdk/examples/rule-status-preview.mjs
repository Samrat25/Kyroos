// Read-only Testnet example for D3: queries live rule_status on the D2 protector
// and runs previewAction() locally before signing a Blend supply/borrow/repay/withdraw.
// Usage: node packages/sdk/examples/rule-status-preview.mjs [smartAccount]
import {
  formatFixed7,
  previewAction,
  readRuleStatus,
} from "../dist/index.js";

const DEFAULT_D3_ACCOUNT = "CC7H463XPOLE4JXD3QRUVRD5BFHITDVAI2AGBWPWIDJNN3HV4MUGNZPT";
const account = process.argv[2] ?? DEFAULT_D3_ACCOUNT;

const live = await readRuleStatus(account);
console.log("Live rule_status:", {
  account,
  spendableUsdc: formatFixed7(live.spendable7, 7),
  reason: live.reason,
});

// Pure local preview example (same integer rules as KyroosProtector.rule_status)
const samplePreview = previewAction(
  {
    collateralShares7: 160_000_0000000n,
    debtShares7: 14_000_0000000n,
    bRate12: 1_020_000_000_000n,
    dRate12: 1_050_000_000_000n,
    cFactor7: 7_500_000n,
    lFactor7: 9_500_000n,
    walletUsdcBalance7: 3_000_0000000n,
    ledgerSequence: 1_000,
    oracleStatus: "OK",
    guard: { xlm14: 13_800_000_000_000n, usdc14: 100_000_000_000_000n },
    poolComparison: { xlm14: 42_000_000_000_000n, usdc14: 100_000_000_000_000n },
  },
  {
    minUsdcBalance: 1_500_0000000n,
    reserveOnly: true,
    maxRepayPerAction: 300_0000000n,
    dailyCap: 600_0000000n,
    dailyRepaid: 0n,
    windowStartLedger: 1_000,
    lastActionLedger: 0,
    cooldownLedgers: 12,
    triggerHf7: 11_500_000n,
    enabled: true,
    paused: false,
  },
  "repay",
  500_0000000n,
);

console.log("Local previewAction (repay 500 USDC, keeping 1,500 USDC min):", {
  debtAfterUsdc: formatFixed7(samplePreview.debtUsdc7, 7),
  walletUsdcLeft: formatFixed7(samplePreview.walletUsdcBalance7, 7),
  ruleSpendableUsdc: formatFixed7(samplePreview.spendable7 ?? 0n, 7),
  guardHf: samplePreview.guardHf7 ? formatFixed7(samplePreview.guardHf7, 2) : null,
  poolComparisonHf: samplePreview.poolHf7 ? formatFixed7(samplePreview.poolHf7, 2) : null,
  reason: samplePreview.reason,
});
