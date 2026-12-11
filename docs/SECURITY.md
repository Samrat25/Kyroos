# SECURITY.md — STRIDE Threat Model & Exploit Regression Suite

## 1. Required Soroban Exploit Regression Tests
Every CI run must execute and pass explicit regression tests in `contracts/` reproducing and blocking:
1. **OpenZeppelin GHSA-jpg9-m7w4-c7wc (`#3017`):** Delegated signer matching an authorized context contract is rejected (`DelegatedSignerIsContextContract`).
2. **YieldBlox Feb 2026 2-Tick 100x Oracle Spike:** Two consecutive poisoned Reflector ticks ($106.74 vs $1.06 secondary) fail closed with `OracleDivergence` and zero funds moved.
3. **Blend Status 3 ("On Ice") Pool Freeze:** When `flash_loan` and `Borrow` are blocked, Stage 1 Reserve-First Repay and Stage 2 Mode B Iterative Unwind succeed atomically.
4. **Comet-Style Same-Asset Swap (`SameToken`):** Attempting to swap identical `token_in == token_out` reverts cleanly.
5. **K2 `#44452` Public-Getter TTL Griefing:** Read-only oracle getters never extend persistent storage TTL.
6. **Soroban Persistent Entry Archival Recovery:** Expired persistent policy/keeper entries are surfaced cleanly and recovered via `RestoreFootprintOp`.

## 2. Verification Pipeline
- `cargo fmt --check`
- `cargo clippy --workspace --all-targets -- -D warnings`
- `cargo test --workspace` (with real `env.set_auths()` and resource assertions)
- `cargo scout-audit` (when installed) & `cargo audit`

## 3. User Disclosures
- Non-custodial Smart Account policy execution; user retains custody at all times.
- Testnet MVP deployment—do not send Mainnet assets to Testnet contracts.
- Educational Reserve-First VDA overview is informational only and does not constitute tax or financial advice.
