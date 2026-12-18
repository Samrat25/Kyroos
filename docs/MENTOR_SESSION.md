# Kyroos Finance — Mentor Session Runbook

## Exact Run Order
1. **Run Preflight First:**
   ```powershell
   pnpm preflight
   ```
   Confirm `FAIL=0` (RPC reachable, Keeper in `DRY_RUN` with `executionEnabled=false`, Web SPA up on `:5173`, real guard sources `OK`, all 40 `networks.json` contract IDs exist on Testnet, `.env` ignored by git, and `TEST_USER_SECRET`/`DEPLOYER_SECRET`/`DEMO_USER_SECRET` satisfy spend caps and XLM balance floors). Also inspect `/app?view=diagnostics` in the browser.
2. **Run Full Rehearsed Mentor Session (< 15 min):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Rehearse
   ```
   Runs: Preflight -> Live Dual-Oracle check + Keeper CSV export -> Real Blend Pool (`CCEBVD...`) Stage 1 + auto-cleanup -> Crash Lab Simulation E2E (Stage 1 + Stage 2 Mode B + `#1105` sudden-drop halt + reset) -> Final check confirming primary keeper remains `DRY_RUN` with `executionEnabled=false`.
3. **Scoped Section Runs (Optional):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Only oracle
   powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Only real
   powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Only simulation
   ```
4. **Cleanup & Oracle Reset Check:**
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Cleanup
   ```
   Verifies the latest real-pool run left `0` USDC debt and `0` XLM collateral and resets `SimOracleA/B` + Soroswap `XLM/kUSDC` AMM to live price.
5. **Quick Offline / Saved-Run Walkthrough (`-Quick`):**
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Quick
   ```

## 10-Line Talk Track
1. Kyroos Finance is a non-custodial liquidation protection layer on Stellar Smart Accounts (`stellar-accounts v0.8.0`) — not a lender or yield vault.
2. User XLM collateral and idle USDC buffers never leave the user's own `C...` Smart Account; `KyroosProtector` is stateless and constrained by `KyroosPolicy`.
3. `DualOracleGuard` validates a 6-tick trimmed Reflector TWAP against RedStone SEP-40 on every call and fails closed if feeds go stale or diverge past the band.
4. Stage 1 (`Reserve-First`) repays debt directly from idle Blend USDC inside the Smart Account with zero DEX swap slippage.
5. Stage 2 (`Mode B`) unwinds collateral iteratively via `SoroswapRouterDirect` (`WithdrawCollateral -> Swap -> Repay`) without flash loans.
6. Our keeper runs in `DRY_RUN` (`KEEPER_EXECUTE=false`) by default, exposing structured `reqId` diagnostics, Bearer-auth APIs, and SQLite WAL shadow logs.
7. Default UI views target the active Real Blend Testnet Pool (`CCEBVD...`) using `tokens.blendUsdc`, clearly marking its `$0.42` mock oracle as `skewed`.
8. In our real-pool Stage 1 run (`CCEBVD...`), the skewed pool oracle lets `TEST_USER_SECRET` borrow safely while the guard triggers Stage 1, and auto-cleanup repays, withdraws collateral, and sweeps unspent XLM back.
9. Isolated `kUSDC`, `SimulationPool` (`CCSPLV...`), and `SimOracleA/B` live inside `Crash Lab (simulation)` to verify full Stage 2 swaps and `#1105` sudden-drop halts safely.
10. Fee collection does not exist on chain yet (`fee: TODO`); Kyroos targets protection fees and B2B SDK SLAs with legal review owned by the project team.

## What Is Real vs. Simulated

| Component | Status | Verification Scope |
| :--- | :--- | :--- |
| **DualOracleGuard + RedStone SEP-40 Adapter** | **Real On-Chain** | Deployed on Testnet (`CCHRNP...`, `CCV3CL...`), reads live Reflector + RedStone feeds. |
| **Real Blend Pool Stage 1 + Auto-Cleanup (`CCEBVD...`)** | **Real On-Chain** | Live Stage 1 Reserve-First repay executed on Testnet using Trigger-test thresholds, then repays accrued USDC debt, withdraws XLM collateral, and sweeps XLM back to `TEST_USER_SECRET`. |
| **`DEMO_USER_SECRET` XLM → Blend USDC Swap** | **Real On-Chain** | Swapped `50 XLM -> 11.0085496 Blend USDC` via Soroswap pair `CBR76WMT...` (`50b1b845...`). |
| **Crash Lab Simulation E2E (`CCSPLV...`, `kUSDC`, `SimOracleA/B`)** | **Controlled Simulation (On-Chain Testnet)** | Uses Kyroos mock pool & controlled simulation oracles to replay gradual crashes, Stage 2 Mode B unwind, and `#1105` guard halt, then resets feeds. |
| **Lab Scenarios A–H** | **Simulated (Off-Chain TS)** | Deterministic `BigInt` + SQLite simulation in `lab/`. |

## Honest Limits
1. **Real Blend Pool `mockOracle` Skew:** `CCEBVD...` prices XLM at `$0.42` externally vs. guard `~$0.1167`, so the real-pool run tests a Trigger-test threshold rather than a live price crash, and Stage 2 Mode B has **not** run on `CCEBVD...`.
2. **Mode B on Blend Status 3 (`On Ice`):** Design intent verified only in local deterministic mock tests (`lab-mocks` & `lab` Scenario D); **not tested on a real Blend V2 pool in Status 3 or On Ice**.
3. **Own Pool Activation Gap (`CBAIM3...`):** Remains parked in status `6` (`0` backstop LP vs `41,786.53` Comet LP / `~337,197.50 BLND + ~24,752.13 Blend USDC` needed; public `blendUsdc/BLND` pair holds `2,261 BLND`).
4. **No On-Chain Fee Collection / No Signed Partners:** Fees and penalty-avoided discount percentages are `TODO` / `Unavailable`; B2B integrations are target apps only with zero signed partners.
5. **Mainnet Disabled:** `KEEPER_EXECUTE=false` default; Mainnet transactions and `SoroswapAggregatorV3` swaps remain disabled and unverified.
6. **Persistent Archival Recovery:** Contract 30-day TTL extensions are tested; end-to-end expired archival `RestoreFootprintOp` recovery remains `PARTIAL` (`docs/SECURITY.md` §1.6).

## Slow-Network Fallback Plan
1. **If Testnet RPC is sluggish (>10s tx poll) or rate-limited:**
   - Switch primary RPC in `.env` (`SOROBAN_RPC_PRIMARY=https://soroban-rpc.testnet.stellar.gateway.fm`), restart keeper in `DRY_RUN`, and re-run `pnpm preflight`.
2. **If an individual section stalls during the call:**
   - Abort safely, run `powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Cleanup` to verify/reset simulation oracles and check last real-pool account state, then run only the needed piece (`-Only oracle`, `-Only real`, or `-Only simulation`).
3. **If Testnet RPC stays degraded past 5 minutes:**
   - Switch immediately to `-Quick`:
     ```powershell
     powershell -ExecutionPolicy Bypass -File scripts/mentor-session.ps1 -Quick
     ```
     `-Quick` prints preflight, latest saved real-pool + simulation E2E artifacts under `docs/runs/` (`docs/simulation-e2e-last-run.json` baseline), and confirms `DRY_RUN` without submitting live transactions.
4. **Interactive browser walkthrough fallback:**
   - Open `/app?view=oracle`, `/app?view=guard`, and `/app?view=diagnostics` (all read-only views work cleanly in browser without requiring wallet popups) and walk through `docs/UI_CLICKTHROUGH.md`.
