import test from "node:test";
import assert from "node:assert/strict";
import * as keeper from "../dist/index.js";

test("real keeper rejects demo and simulation sync or execution switches", () => {
  for (const flag of ["KEEPER_SYNC_DEMO_ORACLE", "KEEPER_SYNC_SIMULATION_ORACLE", "KEEPER_SYNC_MOCK_ORACLE", "KEEPER_SIMULATION_MODE", "KEEPER_DEMO_MODE"]) {
    assert.throws(() => keeper.assertMarketOnly({ [flag]: "true" }), /market-only/i);
    keeper.assertMarketOnly({ [flag]: "false" });
  }
  keeper.assertMarketOnly({});
});

test("keeper rejects a controlled target before accessing RPC", async () => {
  for (const override of [{simulationTrack:true}, {protectorContractId:"alternate"}]) {
    await assert.rejects(keeper.simulateAndExecuteProtect({
      rpcUrl:"", keeperKeypair:null, smartAccount:"", contextRuleId:0, actionIdHex:"", ...override,
    }), /refuses contract overrides/);
  }
});
