# Kyroos Finance — Testnet MVP & UX Excellence Agent Runbook

**Objective:** Turn `Kyroos-develop` into a rock-solid, live **Stellar Testnet MVP** that feels noticeably cleaner, faster, and more trustworthy than any competing Blend/Stellar leverage tool (Turbolong, Untangled Loop, Hatom).

**Philosophy:** Build for real borrowers first—zero fluff, airtight core safety (`K-01`, `K-02`), and a risk-first UI/UX that makes liquidation defense effortless to understand and trust.

---

## 0. Hard Rules & Boundaries

* **Stay Focused on Core Safety + UX:** Do not get sidetracked into mainnet ops, native mobile/Capacitor wrappers, or venue SDK adapters yet. Ship an extraordinary web + Testnet protocol experience first.
* **No Windows-Pinned Scripts:** Never run root `pnpm contracts:*` scripts on Linux/macOS/CI (they pin `+stable-x86_64-pc-windows-gnu --offline`). Always use plain `cargo`.
* **Two-Failure Rule:** If two consecutive fixes for the same root cause fail, stop and re-verify your hypothesis before making further edits.
* **Secret Hygiene:** Never commit `.env`, private keys, or seed phrases. Never send mainnet assets to testnet contracts.

---

## 1. Task 1 — Establish a Green Local Baseline

Verify the local toolchain and run all existing checks before modifying any contract or UI code.

### Environment Setup

1. Confirm toolchain: Rust `1.91.1+` with target `wasm32v1-none`, Stellar CLI `26+`, Node `20+`, `pnpm 12.29`.
2. Ensure `.npmrc` includes:
   ```ini
   @jsr:registry=https://npm.jsr.io
   ```
3. Copy `.env.example` to `.env` and set `KEEPER_EXECUTE=false` (shadow mode).

### Verification Commands

```bash
# Rust checks & WASM build
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2=1 RUSTFLAGS="-D warnings" \
  cargo build --release --target wasm32v1-none \
  -p kyroos-policy -p kyroos-protector -p dual-oracle-guard \
  -p redstone-sep40-adapter -p swap-adapter

# TypeScript checks, web build, tests, and simulation lab (Scenarios A-G)
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm test && pnpm lab:run-all
```

**Gate:** Do not move to Task 2 until `cargo test` and `pnpm build` (including `apps/web`) pass cleanly.

---

## 2. Task 2 — Fix `K-01` (HIGH): Policy-Bound Execution

**Target Files:**
* `contracts/kyroos-policy/src/lib.rs` (`enforce()`, lines ~150–260)
* `contracts/lab-mocks/src/tests.rs`

**Why It Matters:**
Because the keeper path uses zero-signer auth, any transaction passing `enforce()` can be submitted by anyone. `ActiveExecution` is written in `begin_execution` but never read in `enforce()`, leaving a user's idle USDC reserve exposed to top-level swap sandwiching or unauthorized transfers/withdrawals.

### Step 2.1 — Write 3 Proof-of-Exploit Tests First (Must Fail Before Fix)

Add real-auth tests in `contracts/lab-mocks/src/tests.rs` using a smart account funded with idle USDC:
1. Top-level zero-signer auth call to `swap_exact_in(account, USDC, XLM, full_idle_balance, min_out = 0)` → **expect rejection**.
2. Top-level zero-signer auth call to `usdc.transfer(account, swap_adapter, amount)` → **expect rejection**.
3. Top-level zero-signer auth call to `pool.submit(account, account, account, [WithdrawCollateral, all])` → **expect rejection**.

Run `cargo test --workspace` to confirm these tests reproduce the issue today.

### Step 2.2 — Tighten `enforce()` in `contracts/kyroos-policy/src/lib.rs`

* If `contract == protector && fn == "protect"`: check cooldown / paused state only and return.
* For **every other call**:
  * Require temporary `ActiveExecution(account) == current_ledger` (set by `begin_execution`).
  * `swap_adapter`: require exact `fn_name == "swap_exact_in"`, `user == account`, token pair in `{(col, debt), (debt, col)}`, `amount_in <= remaining_cap_units`, and `min_out >= oracle_floor`.
  * `token.transfer`: require destination in `{pool, adapter}`, token in `{col, debt}`, and `amount <= per_action_cap`.
  * `pool.submit`: require `from == spender == to == account`; each request must be `Repay(debt)`, `WithdrawCollateral(col)`, or rollback `SupplyCollateral(col)` (for `K-02`), all within action caps.

### Step 2.3 — Verify

Run `cargo test --workspace`. Confirm all 3 exploit tests are rejected **and** normal 5-context `protect()` flows still pass.

---

## 3. Task 3 — Fix `K-02` (HIGH): Safe Thin-Pool Rollback & Persistent Refusal Events

**Target Files:**
* `contracts/kyroos-protector/src/lib.rs` (lines ~494–530)
* `contracts/lab-mocks/src/tests.rs`

**Why It Matters:**
If a swap fails after `WithdrawCollateral`, the collateral is not re-deposited, and returning an error drops the `ProtectionRefused` event so the keeper and UI lose visibility.

### Step 3.1 — Implement Safe Handling

Choose and implement one of these two patterns:
* **Option A (Preferred):** Quote the swap *before* calling `WithdrawCollateral`. If estimated cost exceeds `max_cost_bps`, refuse immediately without withdrawing.
* **Option B:** On swap failure, re-supply the exact withdrawn collateral via `SupplyCollateral(col)` (allowed by the `K-01` rollback rule).

### Step 3.2 — Persist Refusal Visibility

Return a structured non-error result (e.g., `refused = true`) on refusal so `ProtectionRefused` events persist on-chain for the keeper and Activity Feed.

### Step 3.3 — Add Regression Test

Add a forced round-2 swap-failure test in `contracts/lab-mocks/src/tests.rs` proving:
1. Collateral and debt balances stay unchanged after the failed swap.
2. The refusal outcome/event is visible to the caller/keeper.

---

## 4. Task 4 — Beat Competitors on UI/UX Craft (`apps/web`)

Most DeFi leverage dashboards (Turbolong, Untangled Loop, Hatom) overwhelm users with raw leverage sliders and hide what happens during a crash. Make Kyroos feel calm, transparent, and unmistakably superior:

1. **Zero-Friction Pre-Wallet Experience (`PreWalletHook.tsx`, `CrashLab.tsx`):**
   * Let visitors test the interactive **Crash Lab** (comparing **Stage 1: Reserve-First USDC** vs. swap-only whipsaw) *before* connecting a wallet so the value is obvious in 10 seconds.
2. **Crystal-Clear Cost of Safety (`CostOfSafety.tsx`, `ArmShieldCard.tsx`):**
   * Show exact numbers side-by-side: **0% upfront fee**, **0% DEX slippage on Stage 1 Reserve-First**, and transparent **idle USDC opportunity cost** alongside worst-case Stage 2 swap caps (`max_cost_bps`).
   * Keep the **Arm Shield** flow to a single, calm card with sensible presets (Balanced default: `trigger_hf = 1.15`, `target_hf = 1.30`) and clear `TxPreviewModal` human-readable breakdowns.
3. **Live Trust Signals (`ShieldCommandCenter.tsx`, `HealthMeter.tsx`, `ActivityFeed.tsx`):**
   * Make **Dual-Oracle Guard** status (Reflector + RedStone agreement/freshness) and **Blend `On Ice` resilience** immediately visible without clutter.
   * Ensure the Activity Feed surfaces structured outcomes clearly (Reserve Repay, Swap Fallback, Refused due to thin pool, Oracle Halt) with direct **Stellar Expert Testnet** links.
4. **Ecosystem & Copy Hygiene (`wallet.ts`, `i18n.ts`, `README.md`):**
   * Update wallet picker label from `Freighter` to **`Varial (formerly Freighter)`**.
   * Ensure `EN | বাংলা | हिन्दी` translations stay clean and natural across all updated labels.
   * Keep all risk copy honest and precise: say **"reduces liquidation risk"**, never promise guaranteed protection.
5. **Safe Keeper Default (`.env.example`, `apps/keeper/src/index.ts`):**
   * Default `KEEPER_EXECUTE=false` so local runs always start in safe shadow mode unless explicitly enabled.

---

## 5. Task 5 — Live Stellar Testnet E2E Verification

1. Rebuild the updated WASM contracts:
   ```bash
   SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2=1 RUSTFLAGS="-D warnings" \
     cargo build --release --target wasm32v1-none \
     -p kyroos-policy -p kyroos-protector -p dual-oracle-guard \
     -p redstone-sep40-adapter -p swap-adapter
   ```
2. Redeploy updated contracts to Stellar Testnet if needed:
   ```bash
   node scripts/deploy-testnet.mjs
   ```
3. Run the live end-to-end verification script:
   ```bash
   node scripts/verify-live-testnet-e2e.mjs
   ```
4. Sync any updated contract addresses in `packages/math-vectors/networks.json` and confirm the web app (`pnpm dev:web`) + shadow keeper (`KEEPER_EXECUTE=false pnpm dev:keeper`) run smoothly end-to-end against live Testnet.

---

## 6. Final Definition of Done

Run all commands below and confirm green output:

```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
SOROBAN_SDK_BUILD_SYSTEM_SUPPORTS_SPEC_SHAKING_V2=1 RUSTFLAGS="-D warnings" \
  cargo build --release --target wasm32v1-none \
  -p kyroos-policy -p kyroos-protector -p dual-oracle-guard \
  -p redstone-sep40-adapter -p swap-adapter
pnpm typecheck && pnpm test && pnpm build && pnpm lab:run-all
```

**Expected Output Summary from Agent:**
* `K-01` (3 real-auth exploit tests + `enforce()` fix) and `K-02` (round-2 swap-failure rollback/quote + persistent refusal event) passing.
* `apps/web` UI/UX polish complete (pre-wallet Crash Lab clarity, transparent Cost of Safety, `Varial (formerly Freighter)` label, `EN | বাংলা | हिन्दी` intact, `KEEPER_EXECUTE=false` default).
* Live Stellar Testnet contract addresses and verified E2E transaction hashes.