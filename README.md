# Kyroos Finance

**Non-Custodial Automated Liquidation Protection for Stellar Blend V2** — powered by **OpenZeppelin Smart Accounts (`stellar-accounts = "=0.8.0"`)**, **Dual Fail-Closed SEP-40 Oracles (Reflector + RedStone)**, **Reserve-First USDC Repayment**, and **Mode B Iterative Unwind**.

> **Scope:** Kyroos is a **non-custodial liquidation protection layer, not a lender** (`docs/BUSINESS_MODEL.md`). The shared Blend Testnet pool (`CCEBVD...`) is external infrastructure and Kyroos never writes to its mock oracle. For isolated Testnet demos, Kyroos uses `contracts/kusdc-token` (`kUSDC`), `contracts/kyroos-demo-pool` (Blend-compatible demo pool), `contracts/kyroos-demo-oracle` (**Testnet demo oracle (Kyroos-controlled)**), and a second `dual_oracle_guard.wasm` instance (**demo guard, controlled prices**), while the real guard remains strictly on **Reflector + RedStone**. Mainnet support (`pnpm shadow:mainnet`) is **strictly read-only shadow monitoring** against `blendV2_1.fixedPool` with zero deployment and zero transactions.  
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
   - Fails closed on staleness (`> 600s`) or cross-feed divergence (`> 200 bps`), with strictly pure getters (no persistent TTL mutation).

3. **Verified Swap Tier (`contracts/swap-adapter`)**
   - Supports Testnet-verified `SoroswapRouterDirect` (direct pair only via `router_pair_for`, `authorize_as_current_contract` token transfer authorization, `token_in != token_out` (`SameToken`), `min_out` enforced against `DualOracleGuard` floor, and post-swap balance deltas `>= min_out`).
   - `SoroswapAggregatorV3` returns `SwapAdapterError::Unsupported` (`1303`) until the Mainnet aggregator interface is verified. (`MockAmm` lives strictly inside `contracts/lab-mocks` for local tests/lab and is absent from `swap_adapter.wasm`.)

4. **Off-Chain SDK, 5s Open Keeper & Web Dashboard**
   - `@kyroos/sdk`: Bit-exact `BigInt` math matching `packages/math-vectors/vectors.json` + OpenZeppelin `v0.8.0` `AuthDigestPreimage` & canonical Low-S WebAuthn signer (`BrowserWebAuthnAdapter`).
   - `apps/keeper`: Open permissionless 5-second daemon with dual-RPC round pinning, staggered trigger bands, `400M` CPU simulation checks, SQLite WAL persistence, and local REST/SSE telemetry.
   - `apps/web`: Static React 18 + Vite 6 dashboard featuring `HealthMeter`, `PriceBar`, `CostOfSafety`, Interactive Nov–Dec 2026 Crash Simulator, Policy Wizard with decoded XDR preview, Keeper Feed, and `en`/`hi`/`bn` localization.
   - `lab/`: Deterministic acceptance suite covering **Scenarios A–G**.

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

## Branch-by-Branch Review Workflow
This repository is organized into clean, reviewable branches off `main`:
1. `main` — Monorepo foundation, `AGENTS.md`, `docs/`, `packages/math-vectors`, CI, and `.coderabbit.yaml`
2. `feat/contracts` — Soroban smart contracts (`kyroos-common`, `kyroos-policy`, `kyroos-protector`, `dual-oracle-guard`, `redstone-sep40-adapter`, `swap-adapter`, `lab-mocks`) + real-auth & exploit regression suite
3. `feat/sdk-keeper` — `@kyroos/sdk` (`BigInt` math + `v0.8.0` WebAuthn passkey signer) + 5s open permissionless keeper (`apps/keeper`)
4. `feat/web-and-lab` — React/Vite Web SPA (`apps/web`) + Deterministic Lab Scenarios A–G (`lab/`)
