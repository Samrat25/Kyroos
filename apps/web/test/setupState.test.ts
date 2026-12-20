import assert from "node:assert/strict";
import test from "node:test";
import { setupState } from "../src/components/setupState.ts";
import { journeyCopy } from "../src/components/journeyCopy.ts";

const loan = {
  accountAddress: "linked", debtUsdc7: 1n, walletUsdcBalance7: 1n, oracleStatus: "OK",
  policyState: { enabled: true, paused: false, ruleId: 0 }, protectorRuleId: 0,
} as const;

test("setup never promotes classic balances, old accounts or missing data", () => {
  assert.equal(setupState(false, null, loan).step, 0);
  assert.equal(setupState(true, null, loan).step, 1);
  assert.equal(setupState(true, "linked", null).waiting, true);
  assert.equal(setupState(true, "different", loan).waiting, true);
  assert.equal(setupState(true, "different", loan).signed, false);
});

test("a funded account without debt is not a loan and a loan needs a reserve", () => {
  assert.equal(setupState(true, "linked", { ...loan, debtUsdc7: 0n }).step, 1);
  assert.equal(setupState(true, "linked", { ...loan, walletUsdcBalance7: 0n }).step, 2);
  assert.equal(setupState(true, "linked", { ...loan, policyState: null }).step, 3);
  assert.deepEqual(setupState(true, "linked", loan).complete, [true,true,true,true]);
});

test("paused, disabled and mismatched rules have distinct setup states", () => {
  const policyState = { ...loan.policyState, paused: true };
  assert.equal(setupState(true, "linked", { ...loan, policyState }).paused, true);
  assert.equal(setupState(true, "linked", { ...loan, policyState: { ...policyState, enabled: false } }).signed, false);
  assert.equal(setupState(true, "linked", { ...loan, protectorRuleId: 1 }).signed, false);
});

test("each language includes all four steps, safety explanations and FAQs", () => {
  for (const copy of Object.values(journeyCopy)) {
    assert.equal(copy.steps.length, 4);
    assert.equal(copy.guide.length, 4);
    assert.equal(copy.rules.length, 3);
    assert.equal(copy.faq.length, 4);
    for (const text of [...copy.guide, ...copy.rules, ...copy.faq]) {
      assert.equal(text.length, 2);
      assert.ok(text.every(Boolean));
    }
  }
});
