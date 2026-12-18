# Kyroos Finance

**Non-Custodial Automated Liquidation Protection for Stellar Blend V2** — powered by **OpenZeppelin Smart Accounts (`stellar-accounts = "=0.8.0"`)**, **Dual Fail-Closed SEP-40 Oracles (Reflector + RedStone)**, **Reserve-First USDC Repayment**, and **Mode B Iterative Unwind**.

> **Scope:** Kyroos is a **non-custodial liquidation protection layer, not a lender** (`docs/BUSINESS_MODEL.md`). The shared Blend Testnet pool (`CCEBVD...`) is external infrastructure and Kyroos never writes to its mock oracle. For isolated Crash Lab Testnet simulations, Kyroos uses `contracts/kusdc-token` (`kUSDC`), `contracts/kyroos-demo-pool` (Blend-compatible simulation pool), `contracts/kyroos-demo-oracle` (**Testnet simulation oracle (Kyroos-controlled)**), and a second `dual_oracle_guard.wasm` instance (**simulation guard, controlled prices**), while the real guard remains strictly on **Reflector + RedStone**. Mainnet support (`pnpm shadow:mainnet`) is **strictly read-only shadow monitoring** against `blendV2_1.fixedPool` with zero deployment and zero transactions.  
> **Non-Custodial:** User collateral and USDC reserves never leave the user's OpenZeppelin Smart Account. Reduces liquidation risk within configured dual-oracle & slippage bounds (safe shadow mode `KEEPER_EXECUTE=false` by default).  
> **Wallets:** Supports **Varial (formerly Freighter)**, Lobstr, xBull, Hana, Albedo, Ledger & Browser WebAuthn Passkeys.

---

## Architecture

1. **Smart Account & Policy Tier (`contracts/kyroos-policy`, `contracts/kyroos-protector`)**
   - Users attach `KyroosPolicy` to `CallContract` context rules on their OpenZeppelin `v0.8.0` Smart Account.
   - `KyroosProtector::protect()` acts as a stateless coordinator enforcing 8 atomic checks (pause state, ledger cooldown, DualOracleGuard band, `HF <= trigger_hf`, per-action/daily caps, strict swap `min_out`, `HF_after > HF_before`, and strict destination locking).
   - **Stage 1 (Reserve-First):** Repays Blend debt directly from idle USDC inside the Smart Account (zero DEX swap fee).
   - **Stage 2 (Mode B Iterative Unwind):** Executes iterative `WithdrawCollateral -> Swap -> Repay` via `pool.submit(user, user, user, ...)` — remaining operational even when Blend pools enter **Status 3 ("On Ice")** where `flash_loan` is disabled.

2. **Oracle Validation Tier (`contracts/dual-oracle-guard`, `contracts/redstone-sep40-adapter`)**
   - Trimmed median/TWAP over Reflector SEP-40 `prices(asset, 6)` paired with `redstone-sep40-adapter` (normalizing RedStone Testnet's 8-decimal, ms-timestamp feed to 14-decimal SEP-40).
   - Fails closed on staleness (`> 21,600s` on Testnet guard / `< 6` Reflector ticks) or cross-feed divergence (`> 200 bps` real guard / `300 bps` simulation guard), with strictly pure getters (no persistent TTL mutation).

3. **Verified Swap Tier (`contracts/swap-adapter`)**
   - Supports Testnet-verified `SoroswapRouterDirect` (direct pair only via `router_pair_for`, `authorize_as_current_contract` token transfer authorization, `token_in != token_out` (`SameToken`), `min_out` enforced against `DualOracleGuard` floor, and post-swap balance deltas `>= min_out`).
   - `SoroswapAggregatorV3` returns `SwapAdapterError::Unsupported` (`1303`) until the Mainnet aggregator interface is verified. (`MockAmm` lives strictly inside `contracts/lab-mocks` for local tests/lab and is absent from `swap_adapter.wasm`.)

4. **Off-Chain SDK, 5s Open Keeper & Web Dashboard**
   - `@kyroos/sdk`: Bit-exact `BigInt` math matching `packages/math-vectors/vectors.json` + OpenZeppelin `v0.8.0` `AuthDigestPreimage` & canonical Low-S WebAuthn signer (`BrowserWebAuthnAdapter`).
   - `apps/keeper`: Open permissionless 5-second daemon (`KEEPER_EXECUTE=false` safe dry-run default) with dual-RPC round pinning, dynamic `getEvents` rule discovery + SQLite WAL registry, Bearer/CORS-protected endpoints, Telegram alerts, TTL extension job, and JSON/CSV shadow exports.
   - `apps/web`: Static React 18 + Vite 6 application with separate `/` Landing Page and `/app` Workspace (`ShieldCommandCenter` with What-If slider & Days-to-Liq estimate, `PortfolioPanel` + CSV export, `CrashLab` with Scenarios `B/C/D/E/G` + Crash button, `ArmShieldCard`, `ActivityFeed` with Stellar Expert tx links, and `en`/`bn`/`hi` localization).
   - `lab/`: Deterministic TypeScript/SQLite acceptance suite covering **Scenarios A–H**.

---

## Repository Structure

```text
├── AGENTS.md / CLAUDE.md          # Canonical engineering rules & invariants
├── docs/                          # Modular specs (ARCHITECTURE, BUSINESS_MODEL, CONTRACTS, KEEPER, WEB, SECURITY, TESTNET_LAB)
├── contracts/                     # Rust Soroban workspace (soroban-sdk 28.0.0, stellar-accounts =0.8.0)
├── packages/
│   ├── math-vectors/              # Shared golden test vectors (V1-V3, O1-O4) & pinned network IDs
│   └── sdk/                       # @kyroos/sdk (BigInt math + v0.8.0 WebAuthn signer)
├── apps/
│   ├── keeper/                    # 5-second open permissionless keeper (SQLite WAL + REST/SSE)
│   └── web/                       # Static React/Vite SPA & Crash Simulator
└── lab/                           # Deterministic Scenarios A-G runner
```

---

## Quick Verification

### Rust / Soroban Contracts
```bash
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

### TypeScript / Web / Keeper / Lab
```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test
pnpm lab:run-all
```

---

---

## What Is Tested / What Is Simulated / What Is Not Verified

| Category | Exact Coverage & Evidence |
| --- | --- |
| **Tested (Rust Host + TS Unit Suites + Live Stage 1)** | `contracts/` Soroban tests (`cargo test --workspace`) run in `soroban-env-host` using real `env.set_auths()` (including GHSA-jpg9-m7w4-c7wc `#3017`, YieldBlox 2-tick spike `#1105`, Blend Status 3 "On Ice", Comet `SameToken`, K2 `#44452` pure oracle getters, K-01..K-12, and `ProtectParams::swap_deadline` <= 600s window vs unbounded zero-signer `signature_expiration_ledger`). `@kyroos/sdk`, `@kyroos/keeper`, and `@kyroos/web` unit tests verify math bit-parity, `BigInt` scaling, Bearer/CORS auth, paginated `getEvents` discovery, route code-splitting (`K-16`), and UI oracle safety. Live Stage 1 Reserve-First `protect()` was verified directly on external Blend pool `CCEBVD...` with the real guard (`1ee1d543...`, zero oracle writes). |
| **Simulated (Deterministic TS & Controlled Crash Lab E2E)** | `lab/` Scenarios **A–H** run offline in Node/SQLite (`pnpm lab:run-all`). Live Simulation E2E (`scripts/verify-simulation-e2e.mjs`) executes on Stellar Testnet against Kyroos-controlled simulation infrastructure (`SimulationPool`, `KusdcToken`, **Testnet simulation oracle (Kyroos-controlled)** `SimOracleA`/`B`, and **simulation guard, controlled prices** `SimulationDualOracleGuard`)—detailed with tx hashes and Soroban `ConfigSetting` headroom percentages in [docs/TESTNET_PROOF.md](docs/TESTNET_PROOF.md). |
| **Not Verified** | **(1)** Stage 2 Mode B unwind on external Blend Testnet pool (`CCEBVD...`), whose `mockOracle` (`CAZOKR...`) is externally controlled (`$0.42/XLM`) and never written by Kyroos, and factory clones (`CCZCSAV...`/`CBAIM3...`) lacking `BLND:USDC` backstop liquidity (`#1204`). **(2)** Live Soroban persistent archival + `RestoreFootprintOp` recovery (`PARTIAL` in [docs/SECURITY.md](docs/SECURITY.md)). **(3)** Public-domain ACME TLS issuance in Caddy (`deploy/keeper` build, `keeper (healthy)`, `/api/health`, and `caddy` startup verified with `KEEPER_DOMAIN=localhost`). **(4)** Mainnet execution and Mainnet `SoroswapAggregatorV3` (returns `Unsupported` `#1303`; Mainnet support is read-only shadow mode only). |
