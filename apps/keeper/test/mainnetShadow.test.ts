import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { KeeperDb } from "../dist/db.js";

test("Mainnet shadow SQLite log records read-only entries and runner contains zero signing calls", () => {
  const src = readFileSync(resolve(import.meta.dirname, "../src/mainnetShadow.ts"), "utf8");
  assert.equal(src.includes("Keypair.fromSecret"), false);
  assert.equal(src.includes("sendTransaction"), false);

  const db = new KeeperDb(":memory:");
  db.recordMainnetShadow({
    ledger: 66040810,
    poolId: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
    poolStatus: 0,
    oracleStatus: "ref=$0.1180|sec=UNVERIFIED_INVALID_STRKEY|gate=HALT",
    account: "POOL_HEARTBEAT",
    hf7: "NONE",
    wouldHaveDone: "WATCH",
    stage1RepayUsdc7: "0",
    stage2SellXlm7: "0",
    reason: "Read-only pool heartbeat",
    createdAt: Date.now(),
  });
  const rows = db.getMainnetShadowLogs(5);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.ledger, 66040810);
  assert.equal(rows[0]!.poolStatus, 0);
  db.close();
});
