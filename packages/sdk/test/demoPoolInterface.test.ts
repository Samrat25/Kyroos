import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { contract, xdr } from "@stellar/stellar-sdk";

function decodeWasmContractSpec(wasmPath: string): {
  functions: Map<string, { inputs: Array<{ name: string; type: string }>; outputs: string[] }>;
  structs: Map<string, Array<{ name: string; type: string }>>;
} {
  const bytes = readFileSync(wasmPath);
  const spec = contract.Spec.fromWasm(bytes);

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

test("kyroos_demo_pool.wasm functions and UDT types match Blend V2 pool interface called by KyroosProtector", () => {
  const wasmPath = resolve(import.meta.dirname, "../../../target/wasm32v1-none/release/kyroos_demo_pool.wasm");
  const spec = decodeWasmContractSpec(wasmPath);

  // Verify every function signature called by KyroosProtector / BlendPoolClient against CCEBVD... Blend ABI
  assert.deepEqual(spec.functions.get("get_config"), {
    inputs: [],
    outputs: ["UDT:PoolConfig"],
  });
  assert.deepEqual(spec.functions.get("get_reserve_list"), {
    inputs: [],
    outputs: ["Vec<address>"],
  });
  assert.deepEqual(spec.functions.get("get_reserve"), {
    inputs: [{ name: "asset", type: "address" }],
    outputs: ["UDT:Reserve"],
  });
  assert.deepEqual(spec.functions.get("get_positions"), {
    inputs: [{ name: "address", type: "address" }],
    outputs: ["UDT:Positions"],
  });
  assert.deepEqual(spec.functions.get("submit"), {
    inputs: [
      { name: "from", type: "address" },
      { name: "spender", type: "address" },
      { name: "to", type: "address" },
      { name: "requests", type: "Vec<UDT:Request>" },
    ],
    outputs: ["UDT:Positions"],
  });
  assert.deepEqual(spec.functions.get("flash_loan"), {
    inputs: [
      { name: "from", type: "address" },
      { name: "flash_loan", type: "UDT:FlashLoan" },
      { name: "requests", type: "Vec<UDT:Request>" },
    ],
    outputs: ["UDT:Positions"],
  });

  // Verify exact Blend V2 struct field names & types (CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF)
  assert.deepEqual(spec.structs.get("PoolConfig"), [
    { name: "bstop_rate", type: "u32" },
    { name: "max_positions", type: "u32" },
    { name: "min_collateral", type: "i128" },
    { name: "oracle", type: "address" },
    { name: "status", type: "u32" },
  ]);
  assert.deepEqual(spec.structs.get("Positions"), [
    { name: "collateral", type: "Map<u32,i128>" },
    { name: "liabilities", type: "Map<u32,i128>" },
    { name: "supply", type: "Map<u32,i128>" },
  ]);
  assert.deepEqual(spec.structs.get("Request"), [
    { name: "address", type: "address" },
    { name: "amount", type: "i128" },
    { name: "request_type", type: "u32" },
  ]);
  assert.deepEqual(spec.structs.get("Reserve"), [
    { name: "asset", type: "address" },
    { name: "config", type: "UDT:ReserveConfig" },
    { name: "data", type: "UDT:ReserveData" },
    { name: "scalar", type: "i128" },
  ]);
  assert.deepEqual(spec.structs.get("ReserveConfig"), [
    { name: "c_factor", type: "u32" },
    { name: "decimals", type: "u32" },
    { name: "enabled", type: "bool" },
    { name: "index", type: "u32" },
    { name: "l_factor", type: "u32" },
    { name: "max_util", type: "u32" },
    { name: "r_base", type: "u32" },
    { name: "r_one", type: "u32" },
    { name: "r_three", type: "u32" },
    { name: "r_two", type: "u32" },
    { name: "reactivity", type: "u32" },
    { name: "supply_cap", type: "i128" },
    { name: "util", type: "u32" },
  ]);
  assert.deepEqual(spec.structs.get("ReserveData"), [
    { name: "b_rate", type: "i128" },
    { name: "b_supply", type: "i128" },
    { name: "backstop_credit", type: "i128" },
    { name: "d_rate", type: "i128" },
    { name: "d_supply", type: "i128" },
    { name: "ir_mod", type: "i128" },
    { name: "last_time", type: "u64" },
  ]);
  assert.deepEqual(spec.structs.get("FlashLoan"), [
    { name: "amount", type: "i128" },
    { name: "asset", type: "address" },
    { name: "contract", type: "address" },
  ]);
});
