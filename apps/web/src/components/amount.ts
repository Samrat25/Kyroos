// Amounts are entered in whole tokens with up to seven decimal places.
// Invalid amounts must never be rounded into a different transaction.
export function parseFixed7(value: string): bigint {
  const text = value.trim();
  if (!/^(?:\d{1,32}(?:\.\d{0,7})?|\.\d{1,7})$/.test(text)) return 0n;
  const [whole, fraction = ""] = text.split(".");
  const amount = BigInt(whole || "0") * 10_000_000n + BigInt(fraction.padEnd(7, "0"));
  return amount < (1n << 127n) ? amount : 0n;
}

export function exactAmount(value: bigint) {
  return (value / 10_000_000n).toString() + ("." + (value % 10_000_000n).toString().padStart(7,"0")).replace(/\.?0+$/, "");
}

export function defaultLendTab(collateral?: bigint, debt?: bigint) {
  if (debt && debt > 0n) return "repay";
  return collateral && collateral > 0n ? "borrow" : "supply";
}
