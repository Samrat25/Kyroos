import assert from "node:assert/strict";
import test from "node:test";
import { parseFixed7, exactAmount, defaultLendTab } from "../src/components/amount.ts";

test("Lend starts with supply, then borrowing, then managing existing debt", () => {
  assert.equal(defaultLendTab(), "supply");
  assert.equal(defaultLendTab(0n,0n), "supply");
  assert.equal(defaultLendTab(1n,0n), "borrow");
  assert.equal(defaultLendTab(1n,1n), "repay");
  assert.equal(defaultLendTab(0n,1n), "repay");
});

test("amounts round trip without losing signed precision", () => {
  for (const units of [0n, 1n, 100n, 10_000_000n, 123_000_001n, (1n<<127n)-1n]) {
    assert.equal(parseFixed7(exactAmount(units)), units);
  }
  assert.equal(parseFixed7(".5"), 5_000_000n);
  assert.equal(exactAmount(10_100_000n), "1.01");
  assert.equal(exactAmount(100_000_000n), "10");
});

test("invalid, over-precise and out-of-range amounts cannot enter a transaction", () => {
  for (const input of ["", "0", ".", "1e1", "1,2", "-1", "0x10", "1.12345678", exactAmount(1n<<127n)]) {
    assert.equal(parseFixed7(input), 0n);
  }
});
