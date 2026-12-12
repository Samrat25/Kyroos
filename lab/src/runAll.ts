import { runAllLabScenarios } from "./scenarios.ts";

const results = runAllLabScenarios();
console.log("\n=== Kyroos Deterministic Lab Scenarios (A-G) ===");
for (const r of results) {
  console.log(`[${r.passed ? "PASS" : "FAIL"}] Scenario ${r.id} (${r.name}): ${r.summary}`);
}
if (results.some((r) => !r.passed)) {
  process.exit(1);
}
