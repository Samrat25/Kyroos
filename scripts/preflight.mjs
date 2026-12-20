import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  fetchLiveTestnetSnapshot,
  fetchOracleTickHistory,
  fetchTokenBalancesAll7,
  formatFixed7,
  getTestnetConfig,
} from "../packages/sdk/dist/index.js";
import { assertTestnetOnly, findLatestRunFile, loadMergedEnv, readSpendCaps } from "./_testnet-safety.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const require = createRequire(resolve(ROOT, "packages/sdk/package.json"));
const { Contract, Keypair, xdr } = require("@stellar/stellar-sdk");

export function evaluateRpcCheck(latestLedger, rpcUrl, errorMsg = null) {
  if (errorMsg || !latestLedger || latestLedger <= 0) {
    return {
      name: "Stellar Testnet RPC",
      level: "FAIL",
      detail: errorMsg ?? `No ledger returned from ${rpcUrl}`,
      fix: "Verify SOROBAN_RPC_PRIMARY in .env and internet connectivity",
    };
  }
  return {
    name: "Stellar Testnet RPC",
    level: "PASS",
    detail: `Ledger #${latestLedger} reachable (${rpcUrl})`,
    fix: "",
  };
}

export function evaluateKeeperCheck(statusPayload, keeperUrl, errorMsg = null) {
  if (errorMsg || !statusPayload || !statusPayload.running) {
    return {
      name: "Keeper Daemon & DRY_RUN Mode",
      level: "FAIL",
      detail: errorMsg ?? `Keeper not responding at ${keeperUrl}`,
      fix: "Start dry-run keeper: $env:KEEPER_EXECUTE='false'; pnpm --filter @kyroos/keeper start",
    };
  }
  if (statusPayload.mode !== "DRY_RUN" || statusPayload.executionEnabled !== false) {
    return {
      name: "Keeper Daemon & DRY_RUN Mode",
      level: "FAIL",
      detail: `Unsafe keeper mode=${statusPayload.mode} executionEnabled=${String(statusPayload.executionEnabled)}`,
      fix: "Restart keeper with KEEPER_EXECUTE=false: $env:KEEPER_EXECUTE='false'; pnpm --filter @kyroos/keeper start",
    };
  }
  return {
    name: "Keeper Daemon & DRY_RUN Mode",
    level: "PASS",
    detail: `mode=${statusPayload.mode}, executionEnabled=false, ledger=#${statusPayload.latestLedger}, uptime=${statusPayload.uptimeSecs}s`,
    fix: "",
  };
}

export function evaluateWebCheck(httpStatus, webUrl, errorMsg = null) {
  if (errorMsg || httpStatus < 200 || httpStatus >= 400) {
    return {
      name: "Web Frontend Server",
      level: "FAIL",
      detail: errorMsg ?? `HTTP ${httpStatus} from ${webUrl}`,
      fix: "Start web server: pnpm --filter @kyroos/web dev -- --host 127.0.0.1 --port 5173",
    };
  }
  return {
    name: "Web Frontend Server",
    level: "PASS",
    detail: `Serving HTTP ${httpStatus} at ${webUrl}`,
    fix: "",
  };
}

export function evaluateOracleSourceCheck(label, report, isSimulation = false) {
  if (!report) {
    return {
      name: label,
      level: isSimulation ? "WARN" : "FAIL",
      detail: "Oracle status unreadable",
      fix: isSimulation ? "node scripts/crash-lab-driver.mjs --reset" : "node scripts/check-oracles.mjs",
    };
  }
  const summary = `status=${report.status}, age=${report.ageSecs ?? "—"}s, spread=${report.spreadBps ?? "—"} bps`;
  if (report.status === "OK") {
    return { name: label, level: "PASS", detail: summary, fix: "" };
  }
  if (report.status === "UNAVAILABLE" && !isSimulation) {
    return {
      name: label,
      level: "FAIL",
      detail: summary,
      fix: "node scripts/check-oracles.mjs",
    };
  }
  return {
    name: label,
    level: "WARN",
    detail: summary,
    fix: isSimulation ? "node scripts/crash-lab-driver.mjs --reset" : "node scripts/check-oracles.mjs",
  };
}

export function evaluateAccountBalanceCheck(name, pubKey, xlmBalance, requiredFloor) {
  if (!pubKey || xlmBalance === null || xlmBalance === undefined) {
    return {
      name: `Account Balance (${name})`,
      level: "FAIL",
      detail: `Missing key or unreadable balance for ${name}`,
      fix: `Ensure ${name} is configured in .env and funded via Testnet Friendbot`,
    };
  }
  const short = `${pubKey.slice(0, 6)}..${pubKey.slice(-4)}`;
  if (xlmBalance < 50) {
    return {
      name: `Account Balance (${name})`,
      level: "FAIL",
      detail: `${short}: ${xlmBalance.toFixed(2)} XLM < critical minimum 50 XLM`,
      fix: `Fund ${short} on Testnet Friendbot: curl "https://friendbot.stellar.org/?addr=${pubKey}"`,
    };
  }
  if (xlmBalance < requiredFloor) {
    return {
      name: `Account Balance (${name})`,
      level: "WARN",
      detail: `${short}: ${xlmBalance.toFixed(2)} XLM < recommended floor ${requiredFloor} XLM`,
      fix: `Top up ${short} via Friendbot or adjust MIN_ACCOUNT_XLM_FLOOR / MAX_RUN_XLM_FUND`,
    };
  }
  return {
    name: `Account Balance (${name})`,
    level: "PASS",
    detail: `${short}: ${xlmBalance.toFixed(2)} XLM (>= ${requiredFloor} XLM threshold)`,
    fix: "",
  };
}

export function evaluateLastRunCheck(latestRealRunJson, latestSimRunJson) {
  if (!latestRealRunJson && !latestSimRunJson) {
    return {
      name: "Last Session Run Result",
      level: "WARN",
      detail: "No prior runs recorded under docs/runs/ yet",
      fix: "pwsh scripts/mentor-session.ps1 -Rehearse",
    };
  }
  if (latestRealRunJson && latestRealRunJson.cleanup?.cleanedUp === false) {
    return {
      name: "Last Session Run Result",
      level: "FAIL",
      detail: `Last real-pool run (${latestRealRunJson.smartAccount ?? "unknown"}) failed cleanup: ${latestRealRunJson.cleanup?.error ?? "unknown"}`,
      fix: "pwsh scripts/mentor-session.ps1 -Cleanup",
    };
  }
  const halt = latestSimRunJson?.suddenDrop;
  const vault = halt?.keeperHaltState?.vault;
  const missing = [];
  if (latestRealRunJson && latestRealRunJson.cleanup?.cleanedUp !== true) {
    missing.push("real-pool cleanup");
  }
  if (latestSimRunJson && (
    halt?.oracleStatus !== "HALT_DIVERGENCE" ||
    vault?.state !== "PAUSED_ORACLE_HALT" ||
    !latestSimRunJson.smartAccount ||
    vault.smartAccount !== latestSimRunJson.smartAccount
  )) {
    missing.push("simulation guard and keeper halt for the same account");
  }
  if (missing.length) {
    return {
      name: "Last Session Run Result",
      level: "WARN",
      detail: `Missing evidence for ${missing.join(" and ")}`,
      fix: "Review the saved run and the keeper log before claiming success.",
    };
  }
  const realInfo = latestRealRunJson
    ? `real=${latestRealRunJson.smartAccount?.slice(0, 6) ?? "?"} (cleanedUp=${Boolean(latestRealRunJson.cleanup?.cleanedUp)})`
    : "real=none";
  const simInfo = latestSimRunJson
    ? `sim=${latestSimRunJson.smartAccount?.slice(0, 6) ?? "?"} (halt=${latestSimRunJson.suddenDrop?.oracleStatus ?? "?"})`
    : "sim=none";
  return {
    name: "Last Session Run Result",
    level: "PASS",
    detail: `${realInfo}; ${simInfo}`,
    fix: "",
  };
}

export function summarizePreflight(checks) {
  const passCount = checks.filter((c) => c.level === "PASS").length;
  const warnCount = checks.filter((c) => c.level === "WARN").length;
  const failCount = checks.filter((c) => c.level === "FAIL").length;
  return {
    ok: failCount === 0,
    passCount,
    warnCount,
    failCount,
  };
}

export function collectNetworksContractIds(testnetCfg) {
  const out = [];
  const walk = (prefix, obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const [k, v] of Object.entries(obj)) {
      const nextKey = prefix ? `${prefix}.${k}` : k;
      if (typeof v === "string" && /^C[A-Z2-7]{55}$/.test(v)) {
        out.push({ key: nextKey, id: v });
      } else if (v && typeof v === "object") {
        walk(nextKey, v);
      }
    }
  };
  walk("", testnetCfg);
  return out;
}

async function verifyContractsExistOnChain(rpcUrl, contractItems) {
  const keys = contractItems.map((item) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Contract(item.id).address().toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent(),
      }),
    ).toXDR("base64"),
  );
  const missing = [];
  // Batch in chunks of 20 to stay well within Soroban RPC getLedgerEntries limits
  for (let i = 0; i < keys.length; i += 20) {
    const chunkKeys = keys.slice(i, i + 20);
    const chunkItems = contractItems.slice(i, i + 20);
    const resp = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getLedgerEntries",
        params: { keys: chunkKeys },
      }),
    });
    const json = await resp.json();
    const foundKeys = new Set((json.result?.entries ?? []).map((e) => e.key));
    chunkKeys.forEach((k, idx) => {
      if (!foundKeys.has(k)) {
        missing.push(`${chunkItems[idx].key} (${chunkItems[idx].id})`);
      }
    });
  }
  return missing;
}

export async function runPreflight({ rootDir = ROOT } = {}) {
  const env = loadMergedEnv(rootDir);
  const cfg = getTestnetConfig();
  assertTestnetOnly({ networkPassphrase: cfg.networkPassphrase, rpcUrl: env.SOROBAN_RPC_PRIMARY ?? cfg.sorobanRpc, env });
  const rpcUrl = env.SOROBAN_RPC_PRIMARY || cfg.sorobanRpc;
  const keeperUrl = env.KEEPER_URL || "http://127.0.0.1:8787";
  const webUrl = env.WEB_URL || "http://127.0.0.1:5173";
  const caps = readSpendCaps(env);

  const checks = [];

  // 1. RPC reachability & latest ledger
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger", params: {} }),
    });
    const json = await res.json();
    checks.push(evaluateRpcCheck(Number(json.result?.sequence ?? 0), rpcUrl));
  } catch (err) {
    checks.push(evaluateRpcCheck(0, rpcUrl, err instanceof Error ? err.message : String(err)));
  }

  // 2. Keeper up + DRY_RUN + executionEnabled=false
  try {
    const r = await fetch(`${keeperUrl}/api/status`);
    const body = r.ok ? await r.json() : null;
    checks.push(evaluateKeeperCheck(body, keeperUrl, r.ok ? null : `HTTP ${r.status} from ${keeperUrl}`));
  } catch (err) {
    checks.push(evaluateKeeperCheck(null, keeperUrl, err instanceof Error ? err.message : String(err)));
  }

  // 3. Web server up
  try {
    const r = await fetch(webUrl);
    checks.push(evaluateWebCheck(r.status, webUrl));
  } catch (err) {
    checks.push(evaluateWebCheck(0, webUrl, err instanceof Error ? err.message : String(err)));
  }

  // 4 & 5. Guard status per source (real + simulation oracle freshness)
  try {
    const hist = await fetchOracleTickHistory(rpcUrl);
    checks.push(evaluateOracleSourceCheck("Real Guard XLM (Reflector/RedStone)", hist.assets.XLM, false));
    checks.push(evaluateOracleSourceCheck("Real Guard USDC (Reflector/RedStone)", hist.assets.USDC, false));
    checks.push(
      evaluateOracleSourceCheck("Simulation Oracles (SimOracleA/B)", hist.simulationGuardStatus, true),
    );
  } catch (err) {
    checks.push(
      evaluateOracleSourceCheck(
        "Real Guard Oracles",
        null,
        false,
      ),
    );
    checks[checks.length - 1].detail = err instanceof Error ? err.message : String(err);
  }

  // 6. Real Blend pool status
  try {
    const poolSnap = await fetchLiveTestnetSnapshot(null, rpcUrl, { simulationMode: false });
    const st = poolSnap.poolStatus;
    if (st === 0 || st === 1) {
      checks.push({
        name: "Real Blend Pool (CCEBVD...)",
        level: "PASS",
        detail: `poolStatus=${st} (Active), mockOracleXlm=$${poolSnap.blendPoolOracleXlm14 ? (Number(poolSnap.blendPoolOracleXlm14) / 1e14).toFixed(4) : "—"}`,
        fix: "",
      });
    } else {
      checks.push({
        name: "Real Blend Pool (CCEBVD...)",
        level: "WARN",
        detail: `poolStatus=${String(st)} (On Ice / Frozen)`,
        fix: "Check Blend Testnet shared pool CCEBVD... status",
      });
    }
  } catch (err) {
    checks.push({
      name: "Real Blend Pool (CCEBVD...)",
      level: "FAIL",
      detail: err instanceof Error ? err.message : String(err),
      fix: "Verify Soroban RPC connectivity",
    });
  }

  // 7. Balances of DEPLOYER, TEST_USER, DEMO_USER against spend caps & floor
  const accountsToCheck = [
    { name: "DEPLOYER_SECRET", floor: caps.minAccountXlmFloor },
    { name: "TEST_USER_SECRET", floor: caps.minAccountXlmFloor + 2600 },
    { name: "DEMO_USER_SECRET", floor: caps.minAccountXlmFloor },
  ];
  for (const item of accountsToCheck) {
    const secret = env[item.name]?.trim() ?? "";
    if (!secret) {
      checks.push(evaluateAccountBalanceCheck(item.name, null, null, item.floor));
      continue;
    }
    try {
      const pub = Keypair.fromSecret(secret).publicKey();
      const bals = await fetchTokenBalancesAll7(pub, rpcUrl);
      checks.push(evaluateAccountBalanceCheck(item.name, pub, Number(bals.xlm7) / 1e7, item.floor));
    } catch (err) {
      checks.push({
        name: `Account Balance (${item.name})`,
        level: "FAIL",
        detail: err instanceof Error ? err.message : String(err),
        fix: `Check ${item.name} in .env`,
      });
    }
  }

  // 8. All contract IDs in networks.json exist on Testnet
  try {
    const contractItems = collectNetworksContractIds(cfg);
    const missing = await verifyContractsExistOnChain(rpcUrl, contractItems);
    checks.push(
      missing.length === 0
        ? {
            name: "Networks Contract IDs On-Chain",
            level: "PASS",
            detail: `All ${contractItems.length} Testnet contracts exist in ledger`,
            fix: "",
          }
        : {
            name: "Networks Contract IDs On-Chain",
            level: "FAIL",
            detail: `Missing on Testnet: ${missing.join(", ")}`,
            fix: "Reconcile packages/math-vectors/networks.json against live Testnet",
          },
    );
  } catch (err) {
    checks.push({
      name: "Networks Contract IDs On-Chain",
      level: "FAIL",
      detail: err instanceof Error ? err.message : String(err),
      fix: "Check Soroban RPC getLedgerEntries availability",
    });
  }

  // 9. .env present and ignored by git
  const hasEnv = existsSync(resolve(rootDir, ".env"));
  let envIgnored = false;
  if (hasEnv) {
    try {
      execFileSync("git", ["check-ignore", "-q", ".env"], { cwd: rootDir });
      envIgnored = true;
    } catch {
      envIgnored = false;
    }
  }
  checks.push(
    hasEnv && envIgnored
      ? {
          name: ".env Presence & Git Ignore",
          level: "PASS",
          detail: ".env present on disk and ignored by git",
          fix: "",
        }
      : {
          name: ".env Presence & Git Ignore",
          level: "FAIL",
          detail: `hasEnv=${hasEnv}, gitIgnored=${envIgnored}`,
          fix: "Create .env from .env.example and verify '.env' is listed in .gitignore",
        },
  );

  // 10. Git working tree state
  try {
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: rootDir, encoding: "utf8" }).trim();
    const lines = dirty ? dirty.split(/\r?\n/).length : 0;
    checks.push(
      lines === 0
        ? { name: "Git Working Tree", level: "PASS", detail: "Clean working tree", fix: "" }
        : {
            name: "Git Working Tree",
            level: "WARN",
            detail: `${lines} uncommitted path(s) in working tree`,
            fix: "Inspect with `git status` and commit logical changes before session",
          },
    );
  } catch (err) {
    checks.push({
      name: "Git Working Tree",
      level: "WARN",
      detail: err instanceof Error ? err.message : String(err),
      fix: "Run git status",
    });
  }

  // 11. Last run result
  const latestRealPath = findLatestRunFile(rootDir, "real-pool-stage1-last-run.json");
  const latestSimPath = findLatestRunFile(rootDir, "simulation-e2e-last-run.json");
  const latestRealJson = latestRealPath ? JSON.parse(readFileSync(latestRealPath, "utf8")) : null;
  const latestSimJson = latestSimPath ? JSON.parse(readFileSync(latestSimPath, "utf8")) : null;
  checks.push(evaluateLastRunCheck(latestRealJson, latestSimJson));

  return {
    checkedAt: new Date().toISOString(),
    caps,
    checks,
    summary: summarizePreflight(checks),
  };
}

async function cli() {
  const jsonFlag = process.argv.includes("--json");
  const report = await runPreflight();
  if (jsonFlag) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("\n=== Kyroos Testnet Preflight ===");
    for (const c of report.checks) {
      const pad = `[${c.level}]`.padEnd(7);
      console.log(`${pad} ${c.name}: ${c.detail}`);
      if (c.level !== "PASS" && c.fix) {
        console.log(`        Fix: ${c.fix}`);
      }
    }
    console.log(
      `\nSummary: PASS=${report.summary.passCount} WARN=${report.summary.warnCount} FAIL=${report.summary.failCount}`,
    );
  }
  if (!report.summary.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((err) => {
    console.error("[preflight] FAILED:", err);
    process.exit(1);
  });
}
