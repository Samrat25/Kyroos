# ARCHITECTURE.md — Kyroos Finance System Topology & ADRs

## 1. System Topology
Kyroos Finance is a **protection layer, not a lender**. We do not run production lending pools, supply protocol USDC, or earn lender yield; Blend Testnet pools deployed by `scripts/deploy-simulation-pool.mjs` are **Testnet simulation pool** environments only, and Mainnet (`blendV2_1.fixedPool`) is monitored strictly via **read-only shadow mode** (`pnpm shadow:mainnet`). Custody, policy authorization, price validation, and execution are separated across four strict tiers:
1. **Client & Trigger Tier:**
   - Static Web SPA / PWA (`apps/web`) using OpenZeppelin Smart Account `v0.8.0` WebAuthn P-256 passkeys to configure `KyroosPolicy` once.
   - Open Permissionless 5-Second Keeper (`apps/keeper`) monitoring Blend V2 positions and submitting `KyroosProtector::protect()` transactions.
2. **Smart Account & Policy Authorization Tier:**
   - **User OpenZeppelin Smart Account (`v0.8.0`):** Holds idle USDC reserve buffer + Blend collateral/debt identity. Authorizes `KyroosProtector` via `ContextRuleType::CallContract(...)` rules bound to `KyroosPolicy`.
   - **`KyroosPolicy`:** Enforces policy enabled/unpaused state, ledger cooldown (`>= 12` ledgers), trigger/target Health Factor bounds, max repay per action, daily repay cap, destination locking, and zero-signer `ActiveExecution` scoping (`swap_deadline` enforced on-chain by `KyroosProtector` within a `600s` window).
   - **`KyroosProtector`:** Stateless coordinator computing directed-rounding deleverage sizes and executing Stage 1 / Stage 2 actions.
3. **Oracle Validation Tier:**
   - **`DualOracleGuard`:** Reads Reflector SEP-40 (`prices(asset, 6)` trimmed median/TWAP) and `redstone-sep40-adapter` (SEP-40 facade over RedStone Multi-Feed Adapter). Fails closed if either feed is stale (`max_age_secs = 21600`, `min_ticks = 6` in Testnet deploy), non-positive, or diverges beyond `max_dev_bps` (`200 bps` on real guard; `300 bps` on isolated simulation guard). Pure getters (anti-TTL-griefing K2 #44452).
4. **DeFi Settlement Tier:**
   - **Stage 1:** Reserve-First USDC repay via `pool.submit(user, user, user, [Repay])` (zero swap, zero flash loan).
   - **Stage 2:** Mode B Iterative Withdraw-Swap-Repay via `SwapAdapter` (`SoroswapRouterDirect` verified on Testnet; `SoroswapAggregatorV3` returns `Unsupported` (`1303`) until Mainnet aggregator ABI is verified).

## 2. Architectural Decision Records
- **ADR-001 (OpenZeppelin v0.8.0 Smart Account Policy over Custodial Vaults):** User funds remain 100% self-custodied in their own Smart Account. `stellar-accounts = "=0.8.0"` patches GHSA-jpg9-m7w4-c7wc (`DelegatedSignerIsContextContract`) and binds `AuthDigestPreimage` (`sha256(XDR)`).
- **ADR-002 (Two-Stage Reserve-First USDC Repay + Mode B Iterative Unwind):** Stage 1 eliminates DEX fees and reduces taxable VDA swap disposals; Mode B iterative unwind remains operational when Blend pools enter Status 3 ("On Ice") where `flash_loan` is blocked.
- **ADR-003 (Dual SEP-40 Fail-Closed Oracles + RedStone Testnet Facade):** Prevents single-oracle manipulation (YieldBlox Feb 2026 lesson) and normalizes RedStone Testnet `CBIHT4H...` (8 decimals, ms timestamps) to SEP-40 (14 decimals, s timestamps).
- **ADR-004 (Verified Direct-Pair Swap Adapter):** Executes Stage 2 unwinding through `SwapAdapter` using the verified Soroswap Testnet Direct Router (`SoroswapRouterDirect`, direct pair only, oracle-floor `min_out` validation, zero external API key dependencies). Unverified `SoroswapAggregatorV3` returns `SwapAdapterError::Unsupported` (`1303`), and `MockAmm` is confined strictly to `contracts/lab-mocks`.
- **ADR-005 (Zero-SaaS State Management):** Combines direct Soroban RPC `getLedgerEntries`/`getEvents` with local SQLite WAL persistence (handling RPC's ~7-day / 120,960-ledger retention window) and static Web/PWA hosting.

## Acceptance Checklist
- [x] Four-tier custody isolation diagrammed and enforced
- [x] ADR-001 through ADR-005 documented with rationale
