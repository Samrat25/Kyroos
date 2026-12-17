# CONTRACT_REVIEW.md — Kyroos Finance Soroban Contract Security Review

**Scope:** Read-only security audit of all six non-mock crates in `contracts/`:
`kyroos-common`, `dual-oracle-guard`, `redstone-sep40-adapter`, `kyroos-policy`, `kyroos-protector`, and `swap-adapter` (referencing `contracts/lab-mocks/` strictly for test coverage).  
**Target Network Constraints:** Stellar Testnet only; `[profile.release]` uses `overflow-checks = true`, `opt-level = "z"`, `lto = true` ([Cargo.toml](file:///c:/Users/SAMRAT%20NATTA/OneDrive/Desktop/Kyroos/Cargo.toml#L24-L32)).

---

## 1. Per-Contract Architecture, Auth, Storage & External Calls

### 1.1 `contracts/common` (`kyroos-common`)
- **Purpose:** Shared library crate (`#![no_std]`-compatible types + fixed-point math) with no deployed contract state or public entrypoints.
- **Modules:**
  - `math.rs`: `U256Limbs` 256-bit arithmetic (`SCALAR_7 = 1e7`, `SCALAR_12 = 1e12`, `SCALAR_14 = 1e14`, `BPS_DENOM = 10_000`), `mul_div_floor`, `mul_div_ceil`, `underlying_collateral_floor`, `underlying_debt_ceil`, `d_tokens_burned_floor`, `b_tokens_burned_ceil`, `compute_health_factor_7`, `compute_pool_hf_7`, `compute_stage1_repay`, `compute_stage2_swap`, `check_oracle_band`.
  - `blend.rs`: `RequestType` (`0..=9`), `Request`, `Positions`, `PoolConfig`, `ReserveConfig`, `ReserveData`, `Reserve`, `FlashLoan`, `BlendPoolClient`.
  - `sep40.rs`: `Asset`, `PriceData`, `Sep40Client`.
- **Storage / Auth / External Calls:** None (pure types and client traits).

---

### 1.2 `contracts/redstone-sep40-adapter` (`RedStoneSep40Adapter`)
- **Purpose:** Read-only SEP-40 `PriceFeedTrait` adapter over RedStone Testnet Multi-Feed (`CBIHT4H...`), rescaling 8-decimal prices to 14 decimals and converting millisecond timestamps (`> 10_000_000_000`) to seconds (`lib.rs:38-67`).
- **Public Functions & Auth:**
  - `__constructor(e, redstone, source_decimals, feeds)` (`:83-94`) — Deployer init once; sets `RedStone`, `SourceDecimals`, `Feeds`.
  - `base(_e) -> Asset` (`:96-98`) — Permissionless read-only (`Other("USD")`).
  - `assets(e) -> Vec<Asset>` (`:100-111`) — Permissionless read-only (`Feeds` keys).
  - `decimals(_e) -> u32` (`:113-115`) — Permissionless read-only (`14`).
  - `resolution(_e) -> u32` (`:117-119`) — Permissionless read-only (`300`).
  - `lastprice(e, asset) -> Option<Sep40PriceData>` (`:122-133`) — Permissionless read-only.
  - `prices(e, asset, records) -> Option<Vec<Sep40PriceData>>` (`:136-157`) — Permissionless read-only.
  - `price(e, asset, _timestamp) -> Option<Sep40PriceData>` (`:159-161`) — Permissionless read-only (delegates to `lastprice`).
- **Storage Keys & Tiers:**
  - `AdapterKey::RedStone` (`Address`), `SourceDecimals` (`u32`), `Feeds` (`Map<Address, String>`), `FeedList` (`Map<Symbol, String>`, currently never populated in `__constructor`): **`instance`** storage only. Zero writes/TTL extensions after construction.
- **External Calls:** Calls `RedStoneMultiFeedClient::{read_price_data_for_feed, read_price_history}` (`:131`, `:148`).

---

### 1.3 `contracts/dual-oracle-guard` (`DualOracleGuard`)
- **Purpose:** Fail-closed dual SEP-40 price validator comparing Reflector trimmed TWAP vs secondary (`RedStoneSep40Adapter`) trimmed TWAP within `max_dev_bps`, plus a wider spot-vs-spot check (`2 * max_dev_bps`).
- **Public Functions & Auth:**
  - `__constructor(e, reflector, secondary, max_age_secs, max_dev_bps, min_ticks, aliases)` (`:152-173`) — Deployer init once; panics if `!(6..=6).contains(&min_ticks)`.
  - `get_config(e) -> Result<OracleConfig, DualOracleError>` (`:175-180`) — Permissionless pure getter.
  - `get_aliases(e) -> Map<Address, Asset>` (`:182-187`) — Permissionless pure getter.
  - `validate_price(e, asset) -> Result<ValidatedPrice, DualOracleError>` (`:193-273`) — Permissionless pure getter (returns `p_min_14`, `p_max_14`, timestamps; never writes storage or extends TTL).
- **Storage Keys & Tiers:**
  - `GuardKey::Config` (`OracleConfig`), `GuardKey::Aliases` (`Map<Address, Asset>`): **`instance`** storage only. Zero writes/TTL extensions after construction.
- **External Calls:** Calls `Sep40Client::{decimals, prices, lastprice}` on `cfg.reflector` and `cfg.secondary` (`:207-263`).

---

### 1.4 `contracts/swap-adapter` (`SwapAdapter`)
- **Purpose:** Executes atomic direct-pair exact-in swaps back to `user` using Testnet-verified `SoroswapRouterDirect` (`0`), enforcing `token_in != token_out`, `min_out >= oracle_floor`, direct-pair `router_pair_for`, `authorize_as_current_contract`, and strict user balance delta `>= min_out`. `SoroswapAggregatorV3` (`1`) returns `Unsupported` (`1303`); `MockAmm` is absent.
- **Public Functions & Auth:**
  - `__constructor(e, backend, venue, oracle_guard, max_cost_bps)` (`:84-103`) — Deployer init once (`0 < max_cost_bps <= 500`).
  - `get_config(e) -> Result<AdapterConfig, SwapAdapterError>` (`:105-110`) — Permissionless pure getter.
  - `swap_exact_in(e, user, token_in, token_out, amount_in, min_out, deadline) -> Result<i128, SwapAdapterError>` (`:119-227`) — Calls **`user.require_auth()`** (`:128`).
- **Storage Keys & Tiers:**
  - `SwapKey::Config` (`AdapterConfig`): **`instance`** storage only. Zero writes/TTL extensions after construction.
- **External Calls:**
  - `OracleGuardViewClient::try_validate_price` on `cfg.oracle_guard` (`:145-152`).
  - `SoroswapRouterClient::try_router_pair_for` & `try_swap_exact_tokens_for_tokens` on `cfg.venue` (`:173-204`).
  - `TokenClient` `balance` / `transfer` on `token_in` and `token_out` (`:190-221`), with `e.authorize_as_current_contract` (`:199`).

---

### 1.5 `contracts/kyroos-policy` (`KyroosPolicy`)
- **Purpose:** OpenZeppelin `stellar_accounts::policies::Policy` implementation enforcing non-custodial borrower bounds (`trigger >= 1.10`, `target <= 2.00`, `max_cost <= 500 bps`), 24h timelocked pool/adapter allowlists, canonical per-account config (`K-03`), `context_rule_id` binding (`K-12`), active protector session (`K-01`), cooldown, daily/action caps, and destination locks.
- **Public Functions & Auth:**
  - `__constructor(e, oracle_guard, admin, initial_pools, initial_adapters)` (`:581-602`) — Deployer init.
  - `Policy::install(e, install_params, context_rule, smart_account)` (`:458-532`) — **`smart_account.require_auth()`**.
  - `Policy::uninstall(e, context_rule, smart_account)` (`:534-573`) — **`smart_account.require_auth()`**.
  - `Policy::enforce(e, context, _signers, context_rule, smart_account)` (`:226-456`) — **`smart_account.require_auth()`** (invoked by `SmartAccount::__check_auth`).
  - `is_pool_allowed`, `is_adapter_allowed`, `get_policy_state`, `get_canonical_params`, `is_rule_bound` — Permissionless read-only views.
  - `propose_pool`, `execute_pool`, `propose_adapter`, `execute_adapter` (`:618-689`) — **`admin.require_auth()`**.
  - `set_paused(e, smart_account, paused)` (`:711-716`) — **`smart_account.require_auth()`**.
  - `update_params(e, smart_account, context_rule_id, new_params)` (`:718-732`) — **`smart_account.require_auth()`**.
  - `begin_execution`, `set_execution_oracle_bounds`, `abort_execution`, `commit_execution` (`:734-848`) — **`params.protector.require_auth()`** (bound to `AccountParams(smart_account)` and `RuleBound(smart_account, context_rule_id)`).
- **Storage Keys & Tiers:**
  - **Instance:** `OracleGuard`, `Admin`, `AllowedPool(Address)`, `AllowedAdapter(Address)`, `PendingPool(Address)`, `PendingAdapter(Address)` — no self-TTL extension after write.
  - **Persistent:** `AccountParams(Address)`, `RuleBound(Address, u32)`, `InstalledRules(Address)`, `Runtime(Address)` — extended `POLICY_EXTEND_AMOUNT = 518_400` ledgers (30 days; threshold `501_120`) on `install` (`:490-511`), `update_params` (`:729-731`), and `save_runtime` (`:198-200`, called by `set_paused` and `commit_execution`). *(See Finding 8 below for non-extended persistent keys.)*
  - **Temporary:** `ActiveExecution(Address)` (`ExecutionBudget`) — created in `enforce(protect)` (`:302`) / `begin_execution` (`:769`), updated in `set_execution_oracle_bounds` (`:797`), removed in `abort_execution` (`:804`) / `commit_execution` (`:817`).
- **External Calls:** `OracleGuardViewClient::try_validate_price` inside `enforce(protect)` (`:285-290`) only.

---

### 1.6 `contracts/kyroos-protector` (`KyroosProtector`)
- **Purpose:** Stateless coordinator executing atomic Stage 1 Reserve-First USDC repayment and Stage 2 Mode B Iterative Withdraw-Swap-Repay (supporting Blend Status 3 "On Ice") under `KyroosPolicy` authorization.
- **Public Functions & Auth:**
  - `__constructor(e, policy_contract, oracle_guard)` (`:255-262`) — Deployer init.
  - `get_protector_rule(e, smart_account)`, `get_oracle_guard(e)` (`:264-275`) — Permissionless read-only views.
  - `activate_policy(e, smart_account, params)` (`:279-327`) — **`smart_account.require_auth()`** (`params.protector == self_addr`). Atomically installs 5 `CallContract` rules on `smart_account`.
  - `protect(e, smart_account, params)` (`:329-698`) — **`smart_account.require_auth()`** (via zero-signer `CallContract` rule verified by `KyroosPolicy`). Checks `AccountRule(smart_account) == params.context_rule_id` and `UsedAction(smart_account, action_id)` uniqueness.
- **Storage Keys & Tiers:**
  - **Instance:** `PolicyContract` (`Address`), `OracleGuard` (`Address`) — no self-TTL extension.
  - **Persistent:** `AccountRule(Address)` (extended 30 days on `activate_policy`, `:323-325`; NOT extended in `protect()`), `UsedAction(Address, BytesN<32>)` (extended `ACTION_EXTEND_AMOUNT = 518_400` ledgers / 30 days on refusal/commit at `:637-641`, `:669-673`).
- **External Calls:** `SmartAccountClient::add_context_rule`, `KyroosPolicyClient::{begin_execution, set_execution_oracle_bounds, abort_execution, commit_execution}`, `DualOracleGuardClient::validate_price`, `BlendPoolClient::{get_positions, get_reserve_list, get_reserve, submit}`, `SwapAdapterClient::try_swap_exact_in`, `TokenClient::balance`.

---

## 2. 12-Point Audit Checklist

| # | Audit Item | Verdict | Evidence & Findings |
| --- | --- | --- | --- |
| **1** | Auth & binding on state-changing calls | **FAIL** | Every state-changing entrypoint enforces `require_auth` on the right signer (`smart_account`, `admin`, `params.protector`, `user`) and validates `RuleBound`, `AccountRule`, canonical `AccountParams`, and bounded keeper hints (`protector:423-430, 532-538`). **Gap (`policy:308-452`):** `enforce()` reads `ActiveExecution` `ExecutionBudget` without decrementing/persisting remaining intra-tx spend, so repeated sub-calls in a single `protect()` tx are only checked individually against `max_repay_per_action` / `max_col_cap` rather than cumulatively (`commit_execution` still caps total `repaid_amount`, but extra `WithdrawCollateral`/`swap_exact_in` transfers within one tx are not capped cumulatively inside `enforce()`). |
| **2** | Checked arithmetic, no floats, `overflow-checks = true`, safe rounding | **FAIL** | Zero `f32`/`f64`, `overflow-checks = true` in `Cargo.toml:26`, `common/src/math.rs` rounds collateral/HF down and debt/sell-amount up via `U256Limbs`. **Gap:** `protector:542-543` uses unchecked `i128` `*` (`col_price.p_min_14 * (BPS_DENOM - cfg.max_cost_bps)` and `debt_price.p_max_14 * BPS_DENOM`), plus unchecked `+=`/`-=`/`+` at `protector:442, 556, 609-611, 632`; also `policy:402, 415` silently falls back to `.unwrap_or(0)` if `mul_div_floor` returns `None` on `oracle_floor`. |
| **3** | Reentrancy & `protect()` ordering / `ActiveExecution` cleanup | **PASS** | Soroban host forbids same-contract re-entry. Call order is `begin_execution` -> `evaluate_pool_hf` -> `set_execution_oracle_bounds` -> Stage 1 `Repay` -> Stage 2 `Withdraw` / `Swap` / `Repay` (or K-02 `SupplyCollateral` rollback) -> `hf_after > hf_before` -> `UsedAction` + `commit_execution`. `ActiveExecution` is cleared via `commit_execution`/`abort_execution` on all `Ok` paths and rolled back by Soroban on all `Err`/panic paths. |
| **4** | Non-custodial transfer confinement | **PASS** | `KyroosPolicy::enforce` restricts `pool.submit` (`:338-358`: `from == spender == to == smart_account`, `Repay`/`WithdrawCollateral`/`SupplyCollateral` only), `swap_exact_in` (`:380`: `user == smart_account`, pool asset pair only), and `token.transfer` (`:438-443`: `from == smart_account`, `to` strictly `params.blend_pool` or `params.swap_adapter`). `SwapAdapter` routes `self_addr -> pair_addr` and returns `out_received -> user` (`swap-adapter:190-221`). |
| **5** | Swap: `min_out` vs oracle floor, pair allowlist, same-token revert, decimals | **PASS** | Verified in `swap-adapter:128-226` (`SameToken`, `OracleFloorViolation` against `DualOracleGuard`, `BadRoute` via `router_pair_for`, `Unsupported` for V3, `InsufficientOutput` delta check) and `policy:362-421` (`min_out >= oracle_floor`, `(collateral, debt)` pair check, `max_cost_bps <= 500`). **Precondition:** Assumes 7-decimal Blend/SAC assets (`1e7 == 1e7`). |
| **6** | Oracle guard fail-closed, pure getter, 7-dec Blend mock conversion | **PASS** | `DualOracleGuard` trims 6-tick Reflector vs secondary TWAP + `2 * max_dev_bps` spot-vs-spot check, normalizes decimals (`rescale_to_14`) and `ms`/`s` timestamps, fails closed on stale/missing/divergent/<6 ticks, and leaves storage/TTL untouched (`validate_price`). `packages/sdk/src/testnet.ts` dynamically queries `mockOracle.decimals()` (`7`) for reads (`:597, 661-662`) and `syncTestnetBlendMockOracle()` (`14 -> 7` at `:799-809`). *(Minor hardening: `redstone-sep40-adapter:131,148` uses non-`try_` client calls.)* |
| **7** | Policy params, timelock, canonical params, `K-12`, halted-pool pause/revoke | **PASS** | Bounds & `86_400s` timelock enforced (`policy:139-164, 618-689`), canonical `AccountParams` (`K-03`), `RuleBound`/`AccountRule` (`K-12`). `set_paused` (`policy:711`) and `uninstall` (`policy:534`) never call `OracleGuard` or `BlendPool`, so owner pause/revoke succeeds even when guard or pool is halted. |
| **8** | Storage TTL & archival lifecycle | **FAIL** | `KyroosPolicy` extends persistent keys 30 days on `install`/`update_params`/`save_runtime`, and `KyroosProtector` extends `UsedAction` 30 days on execution (`:637, 669`). **Gaps:** (1) `AccountParams` & `RuleBound` are NOT extended during `commit_execution`, so after 30 days of active rescues `AccountParams`/`RuleBound` can archive even though `Runtime` stays live; (2) `KyroosProtector::AccountRule` is NOT extended inside `protect()`; (3) `uninstall` leaves `InstalledRules` un-extended when non-empty; (4) `instance()` keys across all contracts rely on external `ExtendFootprintTTLOp`/`RestoreFootprintOp`; (5) no archival-expiry + `RestoreFootprintOp` integration test exists (`SECURITY.md` item 6 `PARTIAL`). |
| **9** | Upgradeability & single-key admin powers | **PASS** | Zero WASM upgrade hooks exist. `DualOracleGuard`, `RedStoneSep40Adapter`, `SwapAdapter`, and `KyroosProtector` have no post-deploy admin key. `KyroosPolicy::Admin` (single address set at deploy) controls `propose_pool`/`execute_pool` & `propose_adapter`/`execute_adapter` (24h timelock); it cannot pause users, alter existing users' params, bypass oracle checks, or move user funds. `OracleGuard` in `KyroosPolicy` & `KyroosProtector` is immutable. |
| **10** | Error handling & unique documented error codes | **FAIL** | Rust error enums are non-overlapping (`KyroosPolicyError 1001..=1011`, `DualOracleError 1101..=1106`, `ProtectorError 1201..=1209`, `SwapAdapterError 3,5,7,1301..=1305`), **but `docs/CONTRACTS.md:23-27` is stale/incomplete** (`1008` mislabeled `HealthyPosition` instead of `AlreadyInstalled`, omits `1009..1011`, `1106`, `1205..1209`, and all of `SwapAdapterError`). Also `redstone-sep40-adapter:131,148` uses non-`try_` client calls. |
| **11** | Gas/CPU/Memory/Footprint of `protect()` vs Soroban limits | **NOT VERIFIED** | Existing tests call `e.cost_estimate().budget().reset_unlimited()` (`lab-mocks/src/tests.rs:57`) without measuring or asserting CPU instructions, memory bytes, or ledger footprint for Stage 1 or Stage 2 `protect()`. |
| **12** | Open K-items (`K-08`, `K-13`, `K-15`) | **PASS (Tracked)** | Verified: **K-08** `U256Limbs::div_rem` runs a 256-iteration software loop (`common/src/math.rs:109-123`; cost measured under #11 follow-up); **K-13** no `proptest`/`cargo-fuzz` harness in repo (deterministic vectors/unit tests only); **K-15** `lab/` runs TypeScript BigInt simulations rather than on-chain txs (on-chain behavior covered separately by `lab-mocks` + `verify-live-testnet-e2e.mjs`). |

---

## 3. Proposed Smallest Fixes & Verification Plan (For Items Marked `FAIL` / `NOT VERIFIED`)

1. **Fix #1 (Item 1 — Intra-tx cumulative cap in `KyroosPolicy::enforce`):**
   - **Fix:** Add `remaining_submit_debt: i128`, `remaining_xfer_debt: i128`, and `remaining_col_cap: i128` to `ExecutionBudget`, initialize to `remaining_debt_cap` / `max_col_cap` in `enforce(protect)`, `begin_execution`, and `set_execution_oracle_bounds`, decrement on each `Repay`/`WithdrawCollateral`/`swap_exact_in`/`transfer` sub-invocation inside `enforce()`, and persist updated `ExecutionBudget` in temporary storage.
   - **Failing-first test:** Submit two back-to-back authorized `usdc.transfer(sa, pool, max_repay_per_action)` calls inside one active `ActiveExecution` session (`enforce` succeeds on the first, must panic `DailyCapExceeded` on the second).
2. **Fix #2 (Item 2 — Checked arithmetic in `KyroosProtector::protect` & fail-closed `oracle_floor` in `KyroosPolicy`):**
   - **Fix:** Replace unchecked `*`, `+=`, `-=`, `+` in `contracts/kyroos-protector/src/lib.rs:442,542-543,556,609-611,632` with `checked_mul` / `checked_add` / `checked_sub` + clean `ProtectorError`, and replace `.unwrap_or(0)` in `kyroos-policy/src/lib.rs:402,415` with `.unwrap_or_else(|| panic_with_error!(e, KyroosPolicyError::InvalidConfig))`.
   - **Failing-first test:** Call `enforce(swap_exact_in)` with extreme synthetic `ExecutionBudget` price bounds that overflow `mul_div_floor` (`InvalidConfig` panic instead of `oracle_floor = 0`), plus large-price checked `min_out` test in `KyroosProtector`.
3. **Fix #3 (Item 8 — Persistent TTL sync on `commit_execution`, `protect`, and `uninstall`):**
   - **Fix:** Extend `AccountParams` and `RuleBound(smart_account, context_rule_id)` TTL (`30d`) inside `KyroosPolicy::commit_execution`, extend `InstalledRules` TTL on partial `uninstall`, and extend `AccountRule(smart_account)` TTL (`30d`) inside `KyroosProtector::protect`.
   - **Failing-first test:** Advance ledger by `18_000` ledgers (`> 1` day) and call `protect()`; verify `AccountParams`, `RuleBound`, `Runtime`, and `AccountRule` TTLs are all restored to `>= 518_400 - 1` ledgers (fail before fix, pass after).
4. **Fix #4 (Item 10 — Error docs alignment + `RedStoneSep40Adapter` `try_` calls):**
   - **Fix:** Update `docs/CONTRACTS.md` error table to match all implemented error variants and codes; switch `RedStoneMultiFeedClient` calls in `redstone-sep40-adapter` (`:131,148`) to `try_read_price_data_for_feed` / `try_read_price_history` returning `None` cleanly on upstream trap.
   - **Failing-first test:** In-crate test in `contracts/redstone-sep40-adapter/src/lib.rs` with a reverting stub RedStone contract confirming `lastprice` & `prices` return `None` cleanly without trapping.
5. **Measure #5 (Item 11 & K-08 — Soroban `protect()` Resource Usage):**
   - **Test:** Add resource-measurement test in `contracts/lab-mocks/src/tests.rs` resetting `e.cost_estimate().budget()` and printing exact `cpu_instruction_cost()`, `mem_byte_cost()`, and Stage 1 / Stage 2 Mode B resource consumption vs Soroban `100M` CPU / `40 MiB` memory limits, asserting both stay safely inside Soroban transaction limits.

---

## 4. Post-Report Resolution & Measured `protect()` Resources

After writing Sections 1–3 above, failing-first regression tests were added and minimal fixes applied:

1. **Fix #1 (Item 1 — Intra-Tx Budget Tracking in `KyroosPolicy`):**
   - Added channel-tracked budgets (`remaining_submit_debt`, `remaining_xfer_debt`, `remaining_withdraw_col`, `remaining_xfer_col`, `remaining_swap_col`, `remaining_swap_debt`) inside `ExecutionBudget`, decremented and saved back to temporary `ActiveExecution` storage in `enforce()`.
   - Failing-first test `enforce_rejects_cumulative_transfers_exceeding_per_action_cap`: failed pre-fix (`Ok(Ok(()))` on 2nd full-cap transfer) -> **PASS** post-fix (`DailyCapExceeded #1004`).
2. **Fix #2 (Item 2 — Checked Arithmetic & Fail-Closed `oracle_floor`):**
   - Replaced unchecked `i128` `*`, `+=`, `-=`, `+` in `contracts/kyroos-protector/src/lib.rs` with `checked_mul`, `checked_add`, `checked_sub`, and `saturating_add`.
   - Replaced `.unwrap_or(0)` fallback on `oracle_floor` in `contracts/kyroos-policy/src/lib.rs:402,415` with `panic_with_error!(e, KyroosPolicyError::InvalidConfig)`.
   - Regression test `enforce_rejects_oracle_floor_overflow_instead_of_zero`: **PASS** post-fix (`InvalidConfig #1005`).
3. **Fix #3 (Item 8 — Persistent TTL Sync):**
   - Extended `AccountParams` and `RuleBound(smart_account, context_rule_id)` 30-day TTL inside `KyroosPolicy::commit_execution`, `InstalledRules` on partial `uninstall`, and `AccountRule(smart_account)` inside `KyroosProtector::protect`.
   - Failing-first test `security_ttl_extended_for_params_rule_and_protector_after_protect`: failed pre-fix (`AccountParams TTL stale: 498400`) -> **PASS** post-fix (`>= 518,399` ledgers for all keys). *(Note: Soroban instance-storage TTLs and end-to-end archival/restore tests via `RestoreFootprintOp` remain tracked as `PARTIAL` in `SECURITY.md` item 6.)*
4. **Fix #4 (Item 10 — Error Docs & Non-Trapping RedStone Client):**
   - Updated [docs/CONTRACTS.md](file:///c:/Users/SAMRAT%20NATTA/OneDrive/Desktop/Kyroos/docs/CONTRACTS.md#L23-L27) to document every `KyroosPolicyError`, `DualOracleError`, `ProtectorError`, and `SwapAdapterError` variant.
   - Switched `RedStoneMultiFeedClient` calls in `contracts/redstone-sep40-adapter/src/lib.rs` to `try_read_price_data_for_feed` / `try_read_price_history`.
   - Failing-first test `redstone_adapter_returns_none_cleanly_when_upstream_reverts`: failed pre-fix (`HostError: Error(WasmVm, InvalidAction)`) -> **PASS** post-fix (`None`).
5. **Measured `protect()` Resource Budgets (`measure_protect_soroban_cpu_memory_and_footprint`, post-fix):**
   - **Stage 1 Reserve-First:** `cpu_insns = 3,414,090` (**3.41%** of 100M limit), `mem_bytes = 1,172,697` (**2.80%** of 40 MiB limit), `instructions = 2,932,247`, `read_entries = 0`, `write_entries = 7`, `read_bytes = 0`, `write_bytes = 1,280`.
   - **Stage 2 Mode B Withdraw-Swap-Repay:** `cpu_insns = 16,932,986` (**16.93%** of 100M limit), `mem_bytes = 4,047,728` (**9.65%** of 40 MiB limit), `instructions = 16,322,157`, `read_entries = 2`, `write_entries = 14`, `read_bytes = 184`, `write_bytes = 3,004`.
   - *(Note on test harness overhead: `lab-mocks` runs contract invocations inside Soroban Rust test host (`Env::default()`) with `TestSmartAccount`, `MockBlendPool`, `SwapAdapter`, `DualOracleGuard`, and `MockAmm`, which closely tracks WASM host resource accounting without on-chain WASM deserialization overhead.)*
