import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { contract, xdr } from "@stellar/stellar-sdk";

function extractFunctionsAndStructs(spec: contract.Spec): {
  functions: Map<string, { inputs: Array<{ name: string; type: string }>; outputs: string[] }>;
  structs: Map<string, Array<{ name: string; type: string }>>;
} {
  const functions = new Map<string, { inputs: Array<{ name: string; type: string }>; outputs: string[] }>();
  const structs = new Map<string, Array<{ name: string; type: string }>>();

  const formatType = (t: xdr.ScSpecTypeDef): string => {
    const sw = t.switch().name;
    if (sw === "scSpecTypeOption") return `Option<${formatType(t.option().valueType())}>`;
    if (sw === "scSpecTypeVec") return `Vec<${formatType(t.vec().elementType())}>`;
    if (sw === "scSpecTypeMap") return `Map<${formatType(t.map().keyType())},${formatType(t.map().valueType())}>`;
    if (sw === "scSpecTypeUdt") return `UDT:${t.udt().name().toString()}`;
    return sw.replace(/^scSpecType/, "").toLowerCase();
  };

  for (const entry of spec.entries) {
    if (entry.switch().name === "scSpecEntryFunctionV0") {
      const fn = entry.functionV0();
      functions.set(fn.name().toString(), {
        inputs: fn.inputs().map((i) => ({ name: i.name().toString(), type: formatType(i.type()) })),
        outputs: fn.outputs().map((o) => formatType(o)),
      });
    } else if (entry.switch().name === "scSpecEntryUdtStructV0") {
      const st = entry.udtStructV0();
      structs.set(
        st.name().toString(),
        st.fields().map((f) => ({ name: f.name().toString(), type: formatType(f.type()) })),
      );
    }
  }
  return { functions, structs };
}

test("kyroos_demo_pool.wasm functions and UDT types match live CCEBVD Blend pool interface", () => {
  const demoWasmPath = resolve(import.meta.dirname, "../../../target/wasm32v1-none/release/kyroos_demo_pool.wasm");
  const realSpecPath = resolve(import.meta.dirname, "./fixtures/ccebvd_contractspecv0.bin");

  const demoSpec = extractFunctionsAndStructs(contract.Spec.fromWasm(readFileSync(demoWasmPath)));
  const realSpec = extractFunctionsAndStructs(new contract.Spec(readFileSync(realSpecPath)));

  // Every function called by KyroosProtector / BlendPoolClient must match real CCEBVD... Blend pool bit-for-bit
  for (const fnName of ["get_config", "get_reserve_list", "get_reserve", "get_positions", "submit", "flash_loan"]) {
    assert.ok(realSpec.functions.has(fnName), `Real CCEBVD spec missing ${fnName}`);
    assert.deepEqual(
      demoSpec.functions.get(fnName),
      realSpec.functions.get(fnName),
      `Function signature mismatch for ${fnName} vs real CCEBVD Blend pool`,
    );
  }

  // Every UDT struct exchanged between KyroosProtector and Blend pool must match real CCEBVD... bit-for-bit
  for (const udtName of ["PoolConfig", "Positions", "Request", "Reserve", "ReserveConfig", "ReserveData", "FlashLoan"]) {
    assert.ok(realSpec.structs.has(udtName), `Real CCEBVD spec missing UDT ${udtName}`);
    assert.deepEqual(
      demoSpec.structs.get(udtName),
      realSpec.structs.get(udtName),
      `UDT struct mismatch for ${udtName} vs real CCEBVD Blend pool`,
    );
  }
});
