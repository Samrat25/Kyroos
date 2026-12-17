# SECURITY.md — STRIDE Threat Model & Exploit Regression Suite

## 1. Required Soroban Exploit Regression Tests
Every CI run must execute and pass explicit regression tests in `contracts/` reproducing and blocking:

1. **OpenZeppelin GHSA-jpg9-m7w4-c7wc (`#3017`):** Delegated signer matching an authorized context contract is rejected (`DelegatedSignerIsContextContract`).
   - **Passing Test:** `contracts/lab-mocks/src/tests.rs` -> `regression_ghsa_jpg9_m7w4_c7wc_delegated_context_contract_rejected`
2. **YieldBlox Feb 2026 2-Tick 100x Oracle Spike:** Two consecutive poisoned Reflector ticks ($106.74 vs $1.06 secondary) fail closed with `OracleDivergence` and zero funds moved.
   - **Passing Tests:** `contracts/dual-oracle-guard/src/lib.rs` -> `test_yieldblox_two_poisoned_ticks_fails_closed`; `contracts/lab-mocks/src/tests.rs` -> `regression_yieldblox_2tick_100x_spike_and_staleness_fail_closed`
3. **Blend Status 3 ("On Ice") Pool Freeze:** When `flash_loan` and `Borrow` are blocked, Stage 1 Reserve-First Repay and Stage 2 Mode B Iterative Unwind succeed atomically.
   - **Passing Test:** `contracts/lab-mocks/src/tests.rs` -> `regression_blend_on_ice_status3_mode_b_succeeds_while_flash_loan_reverts`
4. **Comet-Style Same-Asset Swap (`SameToken`):** Attempting to swap identical `token_in == token_out` reverts cleanly.
   - **Passing Tests:** `contracts/swap-adapter/src/lib.rs` -> `swap_adapter_same_token_reverts`; `contracts/lab-mocks/src/tests.rs` -> `regression_comet_same_asset_swap_reverts`
5. **K2 `#44452` Public-Getter TTL Griefing:** Read-only oracle getters never extend persistent storage TTL.
   - **Passing Tests:** `contracts/dual-oracle-guard/src/lib.rs` -> `test_getter_never_extends_persistent_or_instance_ttl`; `contracts/lab-mocks/src/tests.rs` -> `security_k2_44452_oracle_getters_never_extend_persistent_ttl`
6. **Soroban Persistent Entry Archival Recovery (`PARTIAL`):** Expired persistent policy/keeper entries are surfaced cleanly and recovered via `RestoreFootprintOp`.
   - **Covered:** On-chain 30-day persistent TTL extension verified (`contracts/lab-mocks/src/tests.rs` -> `security_persistent_policy_ttl_extended_30_days`) and TypeScript SDK `RestoreFootprintOp` recovery XDR builder exposed (`packages/sdk/test/testnet.test.ts` -> `SDK exposes static client protect sim, fee estimator, asset deposit, and archival restore helpers`).
   - **Not Covered:** End-to-end Soroban archival simulation expiring a persistent `KyroosPolicy` entry past its TTL and recovering it via `RestoreFootprintOp`.

## 2. Protocol Hardening Coverage (K-01..K-12)

| ID | Requirement | Enforced In | Passing Test(s) |
| --- | --- | --- | --- |
| **K-01** | `ActiveExecution` written in `enforce(protect)` / `begin_execution` and required in `enforce(subcall)` | `contracts/kyroos-policy/src/lib.rs` | `lab-mocks`: `k01_exploit1_toplevel_swap_passing_oracle_floor_outside_protect_rejected`, `k01_exploit2_toplevel_transfer_to_swap_adapter_rejected`, `k01_exploit3_toplevel_withdraw_all_collateral_rejected`, `oracle_floor_toplevel_swap_usdc_zero_min_out_rejected`; `kyroos-policy`: `policy_enforce_rejects_without_active_execution`, `policy_enforce_rejects_min_out_below_oracle_floor`, `policy_enforce_rejects_wrong_swap_pair`, `policy_enforce_rejects_transfer_to_non_allowed_address`, `policy_enforce_rejects_amount_over_cap` |
| **K-02** | Pre-check before withdraw + Option B collateral re-supply on swap fail + non-error `ProtectionRefused` | `contracts/kyroos-protector/src/lib.rs` | `lab-mocks`: `k02_thin_pool_refusal_keeps_balances_and_persists_event`, `k02_forced_round2_swap_failure_rolls_back_withdrawn_collateral` |
| **K-03** | Single canonical `AccountParams(Address)` per smart account | `contracts/kyroos-policy/src/lib.rs` | `kyroos-policy`: `k03_k12_canonical_params_and_bound_rule_enforced` |
| **K-04** | Hard bounds (`trigger >= 1.10`, `target <= 2.00`, `max_cost <= 500 bps`) + 24h (`86,400s`) timelocked allowlist for pools/adapters | `contracts/kyroos-policy/src/lib.rs` | `kyroos-policy`: `k04_bounds_and_timelocked_allowlist_enforced` |
| **K-05** | `SwapAdapter` direct-pair-only router execution (`SoroswapRouterDirect`), `DualOracleGuard` floor on `min_out`, `SameToken` check, `Unsupported` (`1303`) for `SoroswapAggregatorV3`, no `MockAmm` in deployed WASM | `contracts/swap-adapter/src/lib.rs` | `swap-adapter`: `swap_adapter_same_token_reverts`, `swap_adapter_router_direct_succeeds_with_10_xlm_to_usdc`, `swap_adapter_router_direct_thin_pool_insufficient_output_fails`, `swap_adapter_rejects_min_out_below_oracle_floor`, `swap_adapter_rejects_missing_direct_pair_bad_route`, `swap_adapter_aggregator_v3_returns_unsupported` |
| **K-07** | More than 8 collateral or debt positions returns `UnsupportedAsset` (`#1203`) | `contracts/kyroos-protector/src/lib.rs` | `kyroos-protector`: `k07_more_than_8_positions_returns_unsupported_asset` |
| **K-12** | `context_rule_id` stored & bound to the account (`AccountRule` in protector, `RuleBound` in policy) and `action_id` deduplicated | `contracts/kyroos-protector/src/lib.rs`, `contracts/kyroos-policy/src/lib.rs` | `kyroos-protector`: `k12_wrong_or_unbound_rule_id_rejected`, `protector_rejects_duplicate_action_id`; `kyroos-policy`: `k03_k12_canonical_params_and_bound_rule_enforced` |
| **Swap Deadline** | Zero-signer keeper rules cannot rely on `signature_expiration_ledger`; `KyroosProtector::protect` enforces `now <= swap_deadline <= now + 600` on-chain (`SwapDeadlineExpired` `#1210`, `SwapDeadlineTooFar` `#1211`) | `contracts/kyroos-protector/src/lib.rs` | `kyroos-protector`: `protect_enforces_swap_deadline_expired_too_far_and_valid`; `lab-mocks`: `real_auth_zero_signer_distant_expiration_ledger_accepted_by_sa_while_swap_deadline_enforced` |

## 3. Verification Pipeline
- `cargo fmt --check`
- `cargo clippy --workspace --all-targets -- -D warnings`
- `cargo test --workspace` (with real `env.set_auths()` and resource assertions)
- `cargo scout-audit` (when installed) & `cargo audit`

## 4. User Disclosures
- Non-custodial Smart Account policy execution; user retains custody at all times.
- Testnet MVP deployment—do not send Mainnet assets to Testnet contracts.
- Educational Reserve-First VDA overview is informational only and does not constitute tax or financial advice.
