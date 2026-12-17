import assert from "node:assert/strict";
import test from "node:test";
import { runAllLabScenarios } from "../src/scenarios.ts";

test("All deterministic lab scenarios A-H pass", () => {
  const results = runAllLabScenarios();
  assert.equal(results.length, 8);
  for (const r of results) {
    assert.equal(r.passed, true, `Scenario ${r.id} failed`);
  }
});
