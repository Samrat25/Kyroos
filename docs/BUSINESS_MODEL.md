# BUSINESS_MODEL.md — Kyroos Finance Scope & Sustainability Model

## 1. Protocol Role & Scope Boundary
Kyroos Finance is a **non-custodial liquidation protection layer**, **not a lender, liquidity provider, or lending pool operator**:
- Kyroos does **not** supply its own USDC, operate production lending pools, earn lender yield, or take any share of Blend pool reserves.
- User collateral and USDC reserve buffers remain 100% self-custodied inside the borrower's OpenZeppelin Smart Account (`stellar-accounts = "=0.8.0"`).
- Any Blend pool deployed by scripts in this repo (see [scripts/deploy-demo-pool.mjs](file:///c:/Users/SAMRAT%20NATTA/OneDrive/Desktop/Kyroos/scripts/deploy-demo-pool.mjs)) is strictly a **Testnet demo pool** (`XLM` + `USDC` reserves, synced oracle, env-seeded demo USDC) for demonstration workflows—never a production Kyroos lending product.

## 2. Defensible Revenue & Sustainability Paths
We include only paths directly aligned with our protection-layer architecture:

### A. Execution Guard Fee (`TODO` for Owner)
- **Mechanism:** Optional protocol fee collected only when `KyroosProtector::protect()` successfully defends an eligible account (Stage 1 Reserve-First repay or Stage 2 Mode B unwind), constrained inside the user's on-chain `max_cost_bps` bound (`<= 500 bps` cap in `KyroosPolicy`).
- **Rate Status:** `TODO` — exact fee percentage left to owner/governance configuration before any Mainnet launch (`0%` in current Testnet MVP contracts). Zero projected revenue figures are claimed (`assumed`: per-rescue fee rate > 0% if enabled post-audit).

### B. B2B `@kyroos/sdk` Integration & Keeper SLA
- **Mechanism:** Licensing / hosted operational SLAs for Stellar wallets, DeFi frontends, and treasury desks integrating `@kyroos/sdk` policy wizards and dedicated 5-second (`~1 ledger` assumed cadence) keeper monitoring & alerting pipelines.
- **Pricing Status:** `TODO` / commercial terms to be set with integration partners (`assumed` operational baseline: one small VPS / Docker host + dual Soroban RPC endpoints; no revenue projections claimed without signed contracts).

### C. Ecosystem Grants
- **Mechanism:** Milestone-based public-goods & builder funding (e.g., Stellar Community Fund / ecosystem build grants) to fund independent smart-contract security audits, formal verification, and open-source Soroban borrower protection tooling.

## 3. Measurements vs. Assumed / Unverified Items
| Item | Status | Notes |
| --- | --- | --- |
| Contract guard & exploit tests (`42` Rust), SDK/keeper/web tests (`20+` TS), deterministic scenarios (`8` Lab) | **Measured** | Executed locally in workspace test gates |
| Mainnet `blendV2_1.fixedPool` (`CBAKAZ...`, `status=0`) and `cometV1_1` (`CASYAK...`) contract presence | **Measured (Read-Only RPC)** | Observed at Mainnet Ledger `66040810`; zero transactions submitted |
| Guard fee %, B2B SLA pricing, customer conversion, addressable TVL | **`TODO` / `assumed`** | Not measured; no revenue numbers claimed |
| Mainnet pool behaviour under live distress, pool-creator economics, Blend license terms | **Not verified** | Requires independent legal review and live-market governance/audit |
