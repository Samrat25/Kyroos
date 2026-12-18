import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export function loadMergedEnv(rootDir, baseEnv = process.env) {
  const out = { ...baseEnv };
  const envPath = resolve(rootDir, ".env");
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        const k = trimmed.slice(0, eq).trim();
        let v = trimmed.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1);
        }
        if (out[k] === undefined || out[k] === "") {
          out[k] = v;
        }
      }
    }
  }
  return out;
}

/**
 * Hard safety gate: refuses execution unless networkPassphrase is strictly Stellar Testnet
 * and no Mainnet secret key, network flag, or Mainnet RPC URL is configured.
 */
export function assertTestnetOnly(input) {
  const { networkPassphrase, rpcUrl = "", env = process.env } = input ?? {};
  if (networkPassphrase !== TESTNET_PASSPHRASE) {
    throw new Error(
      `TESTNET_ONLY_VIOLATION: expected networkPassphrase "${TESTNET_PASSPHRASE}", got "${String(networkPassphrase)}"`,
    );
  }

  const netFlag = String(env.KYROOS_NETWORK ?? env.STELLAR_NETWORK ?? "testnet").trim().toLowerCase();
  if (netFlag !== "" && netFlag !== "testnet") {
    throw new Error(`TESTNET_ONLY_VIOLATION: STELLAR_NETWORK/KYROOS_NETWORK must be testnet, got "${netFlag}"`);
  }

  const forbiddenEnvKeys = [
    "MAINNET_SECRET",
    "MAINNET_KEY",
    "MAINNET_DEPLOYER_SECRET",
    "MAINNET_KEEPER_SECRET",
    "MAINNET_RPC_URL",
    "PUBNET_SECRET",
    "PUBNET_RPC_URL",
  ];
  for (const key of forbiddenEnvKeys) {
    if (env[key] && String(env[key]).trim() !== "") {
      throw new Error(`TESTNET_ONLY_VIOLATION: Mainnet variable ${key} must not be set during presentation scripts`);
    }
  }

  const rpcCandidates = [
    rpcUrl,
    env.SOROBAN_RPC_PRIMARY ?? "",
    env.SOROBAN_RPC_SECONDARY ?? "",
    env.STELLAR_RPC_URL ?? "",
    env.STELLAR_RPC_BACKUP_URL ?? "",
  ];
  for (const candidate of rpcCandidates) {
    const low = String(candidate).toLowerCase();
    if (!low) continue;
    if (
      low.includes("mainnet") ||
      low.includes("pubnet") ||
      low.includes("pubglobal") ||
      low.includes("horizon.stellar.org") ||
      low.includes("soroban.stellar.org")
    ) {
      throw new Error(`TESTNET_ONLY_VIOLATION: Mainnet RPC detected (${candidate})`);
    }
  }
}

export function readSpendCaps(env = process.env) {
  const num = (key, fallback) => {
    const raw = env[key];
    if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) {
      throw new Error(`Invalid cap env ${key}=${raw}`);
    }
    return n;
  };
  return {
    maxRunXlmFund: num("MAX_RUN_XLM_FUND", 3500),
    maxRunUsdcBorrow: num("MAX_RUN_USDC_BORROW", 250),
    minAccountXlmFloor: num("MIN_ACCOUNT_XLM_FLOOR", 500),
  };
}

/**
 * Aborts before any funding/borrow transaction if planned run spend crosses env caps
 * or pushes an account below MIN_ACCOUNT_XLM_FLOOR.
 */
export function enforceRunCapsAndFloor({ xlmFundAmt, usdcBorrowAmt, sponsorXlmBalance, caps }) {
  if (xlmFundAmt > caps.maxRunXlmFund) {
    throw new Error(
      `SPEND_CAP_EXCEEDED: planned XLM fund ${xlmFundAmt} XLM > MAX_RUN_XLM_FUND=${caps.maxRunXlmFund} XLM`,
    );
  }
  if (usdcBorrowAmt > caps.maxRunUsdcBorrow) {
    throw new Error(
      `SPEND_CAP_EXCEEDED: planned borrow ${usdcBorrowAmt} USDC > MAX_RUN_USDC_BORROW=${caps.maxRunUsdcBorrow} USDC`,
    );
  }
  if (sponsorXlmBalance !== null && sponsorXlmBalance !== undefined) {
    const postBalance = sponsorXlmBalance - xlmFundAmt;
    if (postBalance < caps.minAccountXlmFloor) {
      throw new Error(
        `BALANCE_FLOOR_ABORT: funding ${xlmFundAmt} XLM from ${sponsorXlmBalance.toFixed(2)} XLM leaves ${postBalance.toFixed(2)} XLM < MIN_ACCOUNT_XLM_FLOOR=${caps.minAccountXlmFloor} XLM`,
      );
    }
  }
}

export function createRunOutputDir(rootDir, labelTs = new Date()) {
  const stamp = labelTs.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "Z");
  const runsRoot = resolve(rootDir, "docs/runs");
  const runDir = resolve(runsRoot, stamp);
  mkdirSync(runDir, { recursive: true });
  return { runId: stamp, runDir };
}

export function findLatestRunFile(rootDir, filename) {
  const runsRoot = resolve(rootDir, "docs/runs");
  if (!existsSync(runsRoot)) return null;
  const dirs = readdirSync(runsRoot)
    .map((name) => {
      const full = resolve(runsRoot, name);
      return { name, full, isDir: statSync(full).isDirectory() };
    })
    .filter((d) => d.isDir)
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const d of dirs) {
    const candidate = resolve(d.full, filename);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}
