# Kyroos Finance — Mentor Demo Runbook

## 10-Line Talk Track
1. Kyroos Finance is a non-custodial liquidation protection layer on Stellar Smart Accounts (`stellar-accounts v0.8.0`) — not a lender or yield vault.
2. User XLM collateral and idle USDC buffers never leave the user's own `C...` Smart Account; `KyroosProtector` is stateless and constrained by `KyroosPolicy`.
3. `DualOracleGuard` validates a 6-tick trimmed Reflector TWAP against RedStone SEP-40 on every call and fails closed if feeds go stale or diverge past the band.
4. Stage 1 (`Reserve-First`) repays debt directly from idle Blend USDC inside the Smart Account with zero DEX swap slippage.
5. Stage 2 (`Mode B`) is designed to unwind collateral iteratively via `SoroswapRouterDirect` (`WithdrawCollateral -> Swap -> Repay`) without flash loans.
6. Our keeper runs in `DRY_RUN` (`KEEPER_EXECUTE=false`) by default, exposing shadow logs, Bearer-auth APIs, and REST/SSE telemetry with SQLite WAL persistence.
7. Default UI views target the active Real Blend Testnet Pool (`CCEBVD...`) using `tokens.blendUsdc`, clearly marking its `$0.42` mock oracle as `skewed`.
8. In our live real-pool Stage 1 demo (`CCEBVD...`), the skewed pool oracle allows borrowing safely on Blend while the guard sees HF below trigger and executes Stage 1 rescue.
9. Isolated `kUSDC`, `KyroosDemoPool` (`CCSPLV...`), and `DemoOracleA/B` live inside `Crash Lab (simulation)` to test full Stage 2 swaps and `#1105` sudden-drop halts safely.
10. Fee collection does not exist on chain yet (`fee: TODO`); Kyroos targets protection fees and B2B SDK SLAs with legal review owned by the project team.

## Commands
- **Full live Testnet rehearsal (< 15 min):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/mentor-demo.ps1
  ```
- **Quick offline/cached walkthrough (`-Quick`):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/mentor-demo.ps1 -Quick
  ```

## What Is Real vs. Simulated

| Component | Status | Verification Scope |
| :--- | :--- | :--- |
| **DualOracleGuard + RedStone SEP-40 Adapter** | **Real On-Chain** | Deployed on Testnet (`CCHRNP...`, `CCV3CL...`), reads live Reflector + RedStone feeds. |
| **Real Blend Pool Stage 1 (`CCEBVD...`)** | **Real On-Chain** | Live Stage 1 Reserve-First repay executed on Testnet (`652d5376...`, `1ee1d543...`) using a Trigger-test threshold (not a live XLM crash). |
| **`DEMO_USER_SECRET` XLM → Blend USDC Swap** | **Real On-Chain** | Swapped `50 XLM -> 11.0085496 Blend USDC` via Soroswap pair `CBR76WMT...` (`50b1b845...`). |
| **Demo Pool E2E (`CCSPLV...`, `kUSDC`, `DemoOracleA/B`)** | **Controlled Simulation (On-Chain Testnet)** | Uses Kyroos mock pool & controlled demo oracles (`Crash Lab (simulation)`) to replay gradual crashes, Stage 2 Mode B unwind, and `#1105` guard halt. |
| **Lab Scenarios A–H** | **Simulated (Off-Chain TS)** | Deterministic `BigInt` + SQLite simulation in `lab/`. |

## Honest Limits
1. **Real Blend Pool `mockOracle` Skew:** `CCEBVD...` prices XLM at `$0.42` externally vs. guard `~$0.1173`, so the real-pool run tests a Trigger-test threshold rather than a live price crash, and Stage 2 Mode B has **not** run on `CCEBVD...`.
2. **Mode B on Blend Status 3 (`On Ice`):** Design intent verified only in local deterministic mock tests (`lab-mocks` & `lab` Scenario D); **not tested on a real Blend V2 pool in Status 3 or On Ice**.
3. **Own Pool Activation Gap (`CBAIM3...`):** Remains parked in status `6` (`0` backstop LP vs `41,786.53` Comet LP / `~337,197.50 BLND + ~24,752.13 Blend USDC` needed; public `blendUsdc/BLND` pair holds `2,261 BLND`).
4. **No On-Chain Fee Collection / No Signed Partners:** Fees and penalty-avoided discount percentages are `TODO` / `Unavailable`; B2B integrations are target apps only with zero signed partners.
5. **Mainnet Disabled:** `KEEPER_EXECUTE=false` default; Mainnet transactions and `SoroswapAggregatorV3` swaps remain disabled and unverified.
6. **Persistent Archival Recovery:** Contract 30-day TTL extensions are tested; end-to-end expired archival `RestoreFootprintOp` recovery remains `PARTIAL` (`docs/SECURITY.md` §1.6).
