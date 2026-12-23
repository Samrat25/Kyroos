import { Address, rpc } from "@stellar/stellar-sdk";
import {
  SCALAR_12, computeHealthFactor7, computePoolHf7, mulDivCeil, mulDivFloor, normalizePrice,
  underlyingCollateralFloor, underlyingDebtCeil,
} from "./math.js";
import { encodeSep40StellarAsset, getReserveConfig, simulateRead, validateReserveSettings,
  type LivePolicyView, type LiveTestnetSnapshot, type OracleStatusKind } from "./testnet.js";

export type BlendAction = "supply" | "borrow" | "repay" | "withdraw";
export const stopReasons = ["Paused", "Cooldown", "PriceUnavailable", "Divergent", "Healthy", "Minimum", "DailyCap", "Ready"] as const;
export type RuleReason = typeof stopReasons[number];
export interface PricePair { xlm14: bigint; usdc14: bigint }
export interface PreviewLoan {
  collateralShares7: bigint;
  debtShares7: bigint;
  bRate12: bigint;
  dRate12: bigint;
  cFactor7: bigint;
  lFactor7: bigint;
  walletUsdcBalance7: bigint;
  ledgerSequence: number;
  oracleStatus: OracleStatusKind;
  guard: PricePair | null;
  /** Informational only. Never used for eligibility or spending. */
  poolComparison: PricePair | null;
}
export type PreviewRule = Pick<LivePolicyView, "minUsdcBalance" | "reserveOnly" | "maxRepayPerAction" |
  "dailyCap" | "dailyRepaid" | "windowStartLedger" | "lastActionLedger" | "cooldownLedgers" |
  "triggerHf7" | "enabled" | "paused">;
export interface RuleStatus { spendable7: bigint; reason: RuleReason }
export interface ActionPreview {
  collateralXlm7: bigint;
  debtUsdc7: bigint;
  walletUsdcBalance7: bigint;
  guardHf7: bigint | null;
  poolHf7: bigint | null;
  spendable7: bigint | null;
  reason: RuleReason | null;
}
const positive = (pair: PricePair | null): pair is PricePair =>
  !!pair && pair.xlm14 > 0n && pair.usdc14 > 0n;
const min = (x: bigint,y: bigint) => x < y ? x : y;
const room = (balance: bigint, limit: bigint) => balance > limit ? balance-limit : 0n;

export function previewAction(loan: PreviewLoan, rule: PreviewRule | null, action: BlendAction, amount7: bigint): ActionPreview {
  const { bRate12, dRate12, cFactor7, lFactor7, ledgerSequence } = loan;
  let { collateralShares7, debtShares7, walletUsdcBalance7 } = loan;
  const checkAmount = (n: bigint) => {
    if (typeof n !== "bigint" || n < 0n || n >= (1n << 127n)) throw new RangeError("Invalid token amount");
  };
  [amount7, collateralShares7, debtShares7, walletUsdcBalance7].forEach(checkAmount);
  if (bRate12 <= 0n || dRate12 <= 0n || lFactor7 <= 0n || cFactor7 < 0n || !Number.isSafeInteger(ledgerSequence) || ledgerSequence < 0)
    throw new RangeError("Invalid loan state");
  // Blend mints collateral and burns debt down, and rounds the opposite operations up.
  switch (action) {
    case "supply":
      collateralShares7 += mulDivFloor(amount7, SCALAR_12, bRate12);
      break;
    case "withdraw":
      if (amount7 > underlyingCollateralFloor(collateralShares7,bRate12)) throw new RangeError("Withdrawal exceeds collateral");
      collateralShares7 -= mulDivCeil(amount7, SCALAR_12, bRate12);
      break;
    case "borrow":
      debtShares7 += mulDivCeil(amount7, SCALAR_12, dRate12);
      walletUsdcBalance7 += amount7;
      break;
    case "repay":
      if (amount7 > walletUsdcBalance7 || amount7 > underlyingDebtCeil(debtShares7,dRate12)) throw new RangeError("Repayment exceeds debt or balance");
      debtShares7 = room(debtShares7, mulDivFloor(amount7, SCALAR_12, dRate12));
      walletUsdcBalance7 -= amount7;
      break;
    default: throw new RangeError("Unknown Blend action");
  }
  const collateralXlm7 = underlyingCollateralFloor(collateralShares7,bRate12);
  const debtUsdc7 = underlyingDebtCeil(debtShares7,dRate12);
  [collateralXlm7,debtUsdc7,walletUsdcBalance7].forEach(checkAmount);
  const health = (p: PricePair | null) => !debtUsdc7 || !positive(p) ? null :
    computePoolHf7([{ colU:collateralXlm7, p14:p.xlm14, cFactor7 }],[{ debtU:debtUsdc7, p14:p.usdc14, lFactor7 }]);
  const guardHf7 = loan.oracleStatus === "OK" ? health(loan.guard) : null;
  // Blend's comparison uses the single-pair estimate from the Testnet proof.
  // Only the guard path rounds effective liabilities up before the final division.
  const poolHf7 = debtUsdc7 && positive(loan.poolComparison)
    ? computeHealthFactor7(collateralXlm7,loan.poolComparison.xlm14,cFactor7,debtUsdc7,loan.poolComparison.usdc14,lFactor7)
    : null;
  const after = { collateralXlm7, debtUsdc7, walletUsdcBalance7, guardHf7, poolHf7 };
  if (!rule) return { ...after, spendable7:null, reason:null };
  validateReserveSettings(rule.minUsdcBalance,rule.reserveOnly);
  [rule.maxRepayPerAction,rule.dailyCap,rule.dailyRepaid,rule.minUsdcBalance].forEach(checkAmount);
  if (!rule.maxRepayPerAction || rule.dailyCap<rule.maxRepayPerAction || rule.cooldownLedgers<1 ||
      ![rule.lastActionLedger,rule.windowStartLedger,rule.cooldownLedgers].every(n=>Number.isSafeInteger(n) && n>=0))
    throw new RangeError("Invalid repayment rule");
  const available = room(walletUsdcBalance7,rule.minUsdcBalance);
  const used = ledgerSequence-rule.windowStartLedger>=17280 ? 0n : rule.dailyRepaid;
  const daily = room(rule.dailyCap,used);
  const spendable7 = min(available,min(rule.maxRepayPerAction,daily));
  // Same order as KyroosProtector.rule_status. Room is a budget, not a promise to pay.
  const reason: RuleReason = !rule.enabled || rule.paused ? "Paused"
    : rule.lastActionLedger>0 && ledgerSequence<rule.lastActionLedger+rule.cooldownLedgers ? "Cooldown"
    : loan.oracleStatus==="HALT_DIVERGENCE" ? "Divergent"
    : loan.oracleStatus!=="OK" || !positive(loan.guard) ? "PriceUnavailable"
    : debtUsdc7===0n || (guardHf7!==null && guardHf7>rule.triggerHf7) ? "Healthy"
    : rule.reserveOnly && !available ? "Minimum"
    : !daily ? "DailyCap" : "Ready";
  return { ...after, spendable7, reason };
}

export function previewLoan(s: LiveTestnetSnapshot, poolComparison: PricePair | null): PreviewLoan {
  if (s.collateralShares7==null || s.debtShares7==null || s.otherAssets) throw new Error("Requires an XLM / USDC smart account position");
  return { collateralShares7:s.collateralShares7, debtShares7:s.debtShares7,
    walletUsdcBalance7:s.walletUsdcBalance7, ledgerSequence:s.ledgerSequence, oracleStatus:s.oracleStatus,
    bRate12:s.xlmReserve.bRate12, dRate12:s.usdcReserve.dRate12, cFactor7:s.xlmReserve.cFactor7, lFactor7:s.usdcReserve.lFactor7,
    guard:s.oracleStatus==="OK" && s.xlmPrice.pMin14 && s.usdcPrice.pMax14
      ? {xlm14:s.xlmPrice.pMin14, usdc14:s.usdcPrice.pMax14} : null, poolComparison };
}

export async function readRuleStatus(account: string): Promise<RuleStatus> {
  const cfg = getReserveConfig();
  const result = await simulateRead(new rpc.Server(cfg.sorobanRpc),cfg.kyroos.kyroosProtector,"rule_status",
    [Address.fromString(account).toScVal()]) as { spendable_7?: bigint; reason?: unknown };
  if (typeof result?.spendable_7!=="bigint" || result.spendable_7<0n || !Array.isArray(result.reason) ||
    result.reason.length!==1 || !stopReasons.includes(result.reason[0])) throw new Error("Invalid rule status");
  return { spendable7:result.spendable_7, reason:result.reason[0] };
}

// Resolve the external pool's own prices solely for the second, labelled display estimate.
// The keeper and the guard never call this helper.
export async function readPoolComparison(): Promise<PricePair> {
  const cfg=getReserveConfig(), server=new rpc.Server(cfg.sorobanRpc);
  const config=await simulateRead(server,cfg.blendV2.pool,"get_config",[]) as {oracle:string};
  const scale=await simulateRead(server,config.oracle,"decimals",[]);
  if (typeof scale!=="number") throw new Error("Pool price scale unavailable");
  async function quote(asset:string) {
    const tick=await simulateRead(server,config.oracle,"lastprice",[encodeSep40StellarAsset(asset)]) as {price:bigint};
    if(typeof tick?.price!=="bigint") throw new Error("Pool price unavailable");
    return normalizePrice(tick.price,scale as number);
  }
  const [xlm14,usdc14]=await Promise.all([quote(cfg.tokens.xlmSac),quote(cfg.tokens.blendUsdc)]);
  return {xlm14,usdc14};
}
